import { getMedia, type AniListMedia } from "./anilist";
import { get, set, isFresh, SHOW_IDENTITY_TTL } from "./smartcache";
import {
  buildTitles,
  buildTitleSearchQueries,
  decodeEntities,
  expectedCount,
  fetchWithTimeout,
  getPrequelOffset,
  titleIdentityScore,
} from "./utils";

const BASE = "https://anizone.to";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36";

export interface ProviderSubtitle {
  url: string;
  label: string;
  srclang: string;
  format: string;
  default: boolean;
}

export interface ProviderStream {
  url: string;
  type: "hls" | "mp4" | "embed";
  server: string;
  referer?: string;
  headers?: Record<string, string>;
  subtitles?: ProviderSubtitle[];
  priority: number;
  isActive: boolean;
}

export interface ProviderEpisode {
  id: string;
  number: number;
  title: string;
  duration: number | null;
  filler: boolean;
  uncensored: boolean;
  description: string | null;
  image: string | null;
  airDate: string | null;
  sourceNumber: number;
  audio: "sub" | "dub";
}

function normalizeUrl(value: unknown): string {
  const s = String(value ?? "").trim();
  if (!s) return "";
  if (s.startsWith("//")) return `https:${s}`;
  if (s.startsWith("/")) return `${BASE}${s}`;
  if (s.startsWith("http://anizone.to")) return s.replace("http://", "https://");
  return s;
}

function decodeJsStringLiteral(singleQuotedInner: string): string {
  // Convert JS single-quoted literal content into valid JSON string literal and parse once
  const asJsonInner = singleQuotedInner
    .replace(/\\'/g, "'")
    .replace(/(?<!\\)"/g, '\\"');
  try {
    return JSON.parse(`"${asJsonInner}"`) as string;
  } catch {
    return singleQuotedInner
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\\//g, "/")
      .replace(/\\'/g, "'")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
}

function extractJsonParseArg(html: string, prefixPattern: RegExp): any {
  const m = html.match(prefixPattern);
  if (!m || !m[1]) return null;
  const decoded = decodeEntities(decodeJsStringLiteral(m[1]));
  try {
    return JSON.parse(decoded);
  } catch {
    return null;
  }
}

function responseCookies(response: Response): string[] {
  const hdrs = response.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof hdrs.getSetCookie === "function") return hdrs.getSetCookie();
  const value = response.headers.get("set-cookie");
  return value ? [value] : [];
}

function mergeCookies(jar: Map<string, string>, values: string[]): Map<string, string> {
  for (const value of values) {
    const match = String(value).match(/^\s*([^=;\s]+)=([^;]*)/);
    if (match) jar.set(match[1], match[2]);
  }
  return jar;
}

function cookieHeader(jar: Map<string, string>): string {
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function request(url: string, options: RequestInit = {}): Promise<{ raw: string; cookies: string[] }> {
  const response = await fetchWithTimeout(
    url,
    {
      ...options,
      headers: {
        "User-Agent": UA,
        "Accept-Language": "en-US,en;q=0.9",
        ...options.headers,
      },
    },
    8500
  );
  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`AniZone HTTP ${response.status}: ${url}`);
  }
  return { raw, cookies: responseCookies(response) };
}

async function fetchPage(path: string) {
  return request(`${BASE}${path}`, {
    headers: {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      Referer: `${BASE}/`,
    },
  });
}

function pickTitle(titles: Record<string, string> | undefined): string {
  return titles?.["1"] || titles?.["5"] || titles?.["8"] || Object.values(titles || {})[0] || "";
}

function titleValues(item: any): string[] {
  return [...new Set([item?.main_title, ...Object.values(item?.title_list || {})].filter(Boolean))];
}

function formatName(value: unknown): string {
  const type = String(value || "").toLowerCase();
  if (type.includes("special")) return "special";
  if (type.includes("movie")) return "movie";
  if (type.includes("ova")) return "ova";
  if (type.includes("web") || type.includes("ona")) return "ona";
  if (type.includes("tv")) return "tv";
  return "";
}

function expectedFormat(value: unknown): string {
  const format = String(value || "").toUpperCase();
  if (format === "TV" || format === "TV_SHORT") return "tv";
  if (format === "MOVIE") return "movie";
  if (format === "OVA") return "ova";
  if (format === "ONA") return "ona";
  if (format === "SPECIAL") return "special";
  return "";
}

interface SearchCandidate {
  slug: string;
  title: string;
  titles: string[];
  type: string;
  year: number | null;
  episodeCount: number;
}

function parseSearchItems(html: string): SearchCandidate[] {
  const items = extractJsonParseArg(html, /items\s*:\s*JSON\.parse\(\s*'((?:\\'|[^'])*)'\s*\)/i);
  if (!Array.isArray(items)) return [];
  return items
    .filter((item: any) => /^[a-z0-9-]+$/i.test(String(item?.slug || "")))
    .map((item: any) => ({
      slug: String(item.slug),
      title: pickTitle(item.title_list) || item.main_title || "",
      titles: titleValues(item),
      type: formatName(item.type),
      year: Number(item.start_year) || null,
      episodeCount: Number(item.episode_count) || 0,
    }))
    .filter((item) => Boolean(item.title));
}

async function search(query: string): Promise<SearchCandidate[]> {
  const { raw } = await fetchPage(`/anime?search=${encodeURIComponent(query)}`);
  return parseSearchItems(raw);
}

function ordinal(value: unknown): number {
  const match = String(value || "")
    .toLowerCase()
    .match(/\b(?:part|special|chapter)\s*(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/);
  if (!match) return 0;
  const words: Record<string, number> = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  };
  return Number(match[1]) || words[match[1]] || 0;
}

function coverageScore(candidate: SearchCandidate, expected: number | null, status: string | null | undefined): number {
  if (!expected || expected < 1) return 0.5;
  if (candidate.episodeCount < 1) return 0;
  if (status !== "FINISHED") return 1;
  if (expected < 6) return 1;
  const needed = Math.ceil(expected * 0.8);
  return Math.min(1, candidate.episodeCount / needed);
}

function validateCandidate(
  candidate: SearchCandidate,
  media: AniListMedia,
  titles: string[],
  expected: number | null
) {
  const titleScore = titleIdentityScore(titles, [...candidate.titles, candidate.slug.replace(/-/g, " ")]);
  const format = expectedFormat(media?.format);
  const year = Number(media?.startDate?.year ?? media?.seasonYear ?? 0) || null;
  const primaryTitles = [media?.title?.english, media?.title?.romaji, media?.title?.native].filter(
    (v): v is string => Boolean(v)
  );
  const partOrdinal = Math.max(0, ...primaryTitles.map(ordinal));
  const partMapping =
    expected === 1 &&
    format === "special" &&
    candidate.type === "special" &&
    year !== null &&
    candidate.year === year &&
    partOrdinal >= 2 &&
    candidate.episodeCount === partOrdinal &&
    titleScore >= 0.65;

  if (titleScore < 0.68 && !partMapping) return null;
  if (format && candidate.type && format !== candidate.type) return null;
  if (year && candidate.year && year !== candidate.year) return null;

  const coverage = coverageScore(candidate, expected, media?.status);
  if (expected && expected >= 6 && coverage < 0.8) return null;

  const score =
    titleScore * 0.72 +
    (format && candidate.type === format ? 0.14 : 0.07) +
    (year && candidate.year === year ? 0.1 : 0.04) +
    coverage * 0.04;
  const exactEpisodeCount = expected !== null && expected > 0 && candidate.episodeCount === expected;

  return {
    ...candidate,
    titleScore,
    coverage,
    score,
    exactEpisodeCount,
    partOrdinal: partMapping ? partOrdinal : 0,
  };
}

interface ResolvedAniZoneSeries {
  slug: string;
  title: string;
  matchScore: number;
  score: number;
  type: string;
  year: number | null;
  episodeCount: number;
  partOrdinal: number;
}

async function resolveSeries(anilistId: number | string, media: AniListMedia): Promise<ResolvedAniZoneSeries> {
  const cacheKey = `np:match2:anizone:${anilistId}`;
  const cached = get<ResolvedAniZoneSeries>(cacheKey);
  if (isFresh(cached)) return cached.data;

  const titles = buildTitles(media);
  const expected = expectedCount(media);
  const queries = buildTitleSearchQueries(titles, 6);
  const discovered = new Map<string, SearchCandidate>();

  await Promise.all(
    queries.map(async (query) => {
      try {
        for (const candidate of await search(query)) {
          if (!discovered.has(candidate.slug)) discovered.set(candidate.slug, candidate);
        }
      } catch {}
    })
  );

  const valid = [...discovered.values()]
    .map((candidate) => validateCandidate(candidate, media, titles, expected))
    .filter((v): v is NonNullable<typeof v> => Boolean(v))
    .sort((left, right) => right.score - left.score || Number(right.exactEpisodeCount) - Number(left.exactEpisodeCount));

  const selected = valid[0];
  const runnerUp = valid[1];
  const exactCountResolvesTie =
    Boolean(selected?.exactEpisodeCount) &&
    Boolean(runnerUp) &&
    !runnerUp!.exactEpisodeCount &&
    selected!.titleScore >= runnerUp!.titleScore - 0.02;

  if (
    !selected ||
    (selected.score < 0.82 && !selected.partOrdinal) ||
    (runnerUp && selected.score - runnerUp.score < 0.08 && !exactCountResolvesTie)
  ) {
    throw new Error(`AniZone match not confident for AniList ${anilistId}`);
  }

  const data: ResolvedAniZoneSeries = {
    slug: selected.slug,
    title: selected.title,
    matchScore: selected.titleScore,
    score: selected.score,
    type: selected.type,
    year: selected.year,
    episodeCount: selected.episodeCount,
    partOrdinal: selected.partOrdinal,
  };
  set(cacheKey, data, SHOW_IDENTITY_TTL);
  return data;
}

function snapshot(html: string): string {
  const match = [...String(html).matchAll(/wire:snapshot="([^"]*)"/gi)].find((item) =>
    item[1].includes("pages.anime-detail")
  );
  return match ? decodeEntities(match[1]) : "";
}

function cursor(html: string): string | null {
  return String(html).match(/nextCursor:\s*'([^']+)'/i)?.[1] || null;
}

function hasMore(html: string): boolean {
  return /hasMore:\s*true/i.test(String(html));
}

function csrf(html: string): string {
  return String(html).match(/csrf-token"\s+content="([^"]+)"/i)?.[1] || "";
}

function seconds(value: unknown): number | null {
  const parts = String(value || "").match(/^(\d+):(\d{1,2})$/);
  if (!parts) return null;
  return Number(parts[1]) * 60 + Number(parts[2]);
}

function episodeNumber(item: any): number | null {
  const direct = Number(item?.slug);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const fromUrl = normalizeUrl(item?.url).match(/\/(\d+)\/?$/)?.[1];
  const number = Number(fromUrl);
  return Number.isFinite(number) && number > 0 ? number : null;
}

interface ParsedEpisode {
  number: number;
  sourceNumber: number;
  title: string;
  duration: number | null;
  description: string | null;
  image: string | null;
  airDate: string | null;
  hasSub: boolean;
  hasDub: boolean;
}

function parseEpisodes(items: any[]): ParsedEpisode[] {
  const seen = new Set<number>();
  return items
    .map((item) => {
      const number = episodeNumber(item);
      if (!number || seen.has(number)) return null;
      seen.add(number);
      return {
        number,
        sourceNumber: number,
        title: pickTitle(item.title_list) || `Episode ${number}`,
        duration: seconds(item.duration),
        description: item.summary || null,
        image: normalizeUrl(item.snapshot) || null,
        airDate: item.air_date || null,
        hasSub: Number(item.videos_count) > 0,
        hasDub: false,
      };
    })
    .filter((v): v is ParsedEpisode => Boolean(v))
    .sort((left, right) => left.number - right.number);
}

interface LivewireState {
  items: any[];
  snapshot: string;
  cursor: string | null;
  hasMore: boolean;
  csrf: string;
  cookies: Map<string, string>;
}

function initialPage(html: string, cookies: string[]): LivewireState {
  const items = extractJsonParseArg(html, /items\s*:\s*JSON\.parse\(\s*'((?:\\'|[^'])*)'\s*\)/i);
  const data: LivewireState = {
    items: Array.isArray(items) ? items : [],
    snapshot: snapshot(html),
    cursor: cursor(html),
    hasMore: hasMore(html),
    csrf: csrf(html),
    cookies: mergeCookies(new Map(), cookies),
  };
  if (!data.items.length || !data.snapshot || !data.csrf) {
    throw new Error("AniZone page payload not found");
  }
  return data;
}

async function loadPage(state: LivewireState, slug: string): Promise<LivewireState> {
  const response = await request(`${BASE}/livewire/update`, {
    method: "POST",
    headers: {
      Accept: "application/json, text/plain, */*",
      "Content-Type": "application/json",
      "X-Livewire": "",
      "X-CSRF-TOKEN": state.csrf,
      "X-Requested-With": "XMLHttpRequest",
      Origin: BASE,
      Referer: `${BASE}/anime/${slug}`,
      Cookie: cookieHeader(state.cookies),
    },
    body: JSON.stringify({
      components: [
        {
          snapshot: state.snapshot,
          updates: {},
          calls: [{ path: "", method: "loadPage", params: [state.cursor] }],
        },
      ],
    }),
  });
  const payload = JSON.parse(response.raw);
  const component = payload?.components?.[0];
  const dispatch = component?.effects?.dispatches?.find((item: any) => item?.name === "items-loaded");
  if (!component?.snapshot || !dispatch?.params || !Array.isArray(dispatch.params.items)) {
    throw new Error("AniZone page continuation payload not found");
  }
  return {
    items: dispatch.params.items,
    snapshot: component.snapshot,
    cursor: dispatch.params.nextCursor || null,
    hasMore: Boolean(dispatch.params.hasMore),
    csrf: state.csrf,
    cookies: mergeCookies(state.cookies, response.cookies),
  };
}

async function scrapeSeries(slug: string, limit: number, maxPages: number): Promise<ParsedEpisode[]> {
  const initial = await fetchPage(`/anime/${slug}`);
  let state = initialPage(initial.raw, initial.cookies);
  const items = [...state.items];
  let pages = 1;
  while (state.hasMore && state.cursor && items.length < limit && pages < maxPages) {
    state = await loadPage(state, slug);
    items.push(...state.items);
    pages++;
  }
  const episodes = parseEpisodes(items);
  if (!episodes.length) throw new Error(`AniZone has no episodes for ${slug}`);
  return episodes;
}

function chooseMode(episodes: ParsedEpisode[], expected: number | null, offset: number): "local" | "offset" {
  if (!expected || !offset) return "local";
  const local = episodes.filter((episode) => episode.number >= 1 && episode.number <= expected).length;
  const shifted = episodes.filter(
    (episode) => episode.number > offset && episode.number <= offset + expected
  ).length;
  return shifted > local ? "offset" : "local";
}

function alignEpisodes(
  episodes: ParsedEpisode[],
  media: AniListMedia,
  expected: number | null,
  series: ResolvedAniZoneSeries
): ParsedEpisode[] {
  if (!expected || episodes.length <= expected) return episodes;
  const titles = [media?.title?.english, media?.title?.romaji, media?.title?.native].filter(Boolean);
  const target = Math.max(0, ...titles.map(ordinal));
  if (target < 2) return episodes;
  let start = episodes.findIndex((episode) => ordinal(episode.title) === target);
  if (start < 0 && series?.partOrdinal === target && episodes.length === target) start = target - 1;
  if (start < 0 || episodes.length - start < expected) return episodes;
  return episodes.slice(start, start + expected).map((episode, index) => ({
    ...episode,
    number: index + 1,
  }));
}

async function seriesEpisodes(anilistId: number | string, maxPages: number = 10) {
  const media = await getMedia(anilistId);
  const [series, offset] = await Promise.all([
    resolveSeries(anilistId, media),
    getPrequelOffset(anilistId).catch(() => 0),
  ]);
  const expected = expectedCount(media);
  const limit = expected ? Math.max(expected, series.partOrdinal || 0) + offset : 120;
  const rawEpisodes = await scrapeSeries(series.slug, limit, maxPages);
  const mode = chooseMode(rawEpisodes, expected, offset);
  return {
    media,
    series,
    offset,
    expected,
    mode,
    episodes: alignEpisodes(rawEpisodes, media, expected, series),
  };
}

export async function getAniZoneEpisodes(anilistId: number | string) {
  const data = await seriesEpisodes(anilistId, 10);
  const sub: ProviderEpisode[] = [];
  const dub: ProviderEpisode[] = [];
  for (const source of data.episodes) {
    const number = data.mode === "offset" ? source.number - data.offset : source.number;
    if (number < 1 || (data.expected && number > data.expected)) continue;
    const base = {
      number,
      title: source.title ?? `Episode ${number}`,
      duration: source.duration,
      filler: false,
      uncensored: false,
      description: source.description,
      image: source.image,
      airDate: source.airDate,
      sourceNumber: source.sourceNumber,
    };
    if (source.hasSub) {
      sub.push({ id: `watch/anizone/${anilistId}/sub/anizone-${number}`, ...base, audio: "sub" });
    }
    if (source.hasDub) {
      dub.push({ id: `watch/anizone/${anilistId}/dub/anizone-${number}`, ...base, audio: "dub" });
    }
  }
  return {
    meta: {
      id: data.series.slug,
      title: data.series.title,
      source: "anizone",
      matchScore: Number(data.series.matchScore.toFixed(3)),
    },
    episodes: { sub, dub },
  };
}

async function scrapeWatch(slug: string, episode: number) {
  const { raw } = await fetchPage(`/anime/${slug}/${episode}`);
  const player = extractJsonParseArg(raw, /vidstackPlayer\(\s*JSON\.parse\(\s*'((?:\\'|[^'])*)'\s*\)\s*\)/i);
  if (!player?.src) {
    throw new Error(`AniZone player payload not found for episode ${episode}`);
  }
  const subtitles: ProviderSubtitle[] = (Array.isArray(player.subtitles) ? player.subtitles : [])
    .filter((subtitle: any) => Boolean(subtitle?.file))
    .map((subtitle: any) => ({
      url: normalizeUrl(subtitle.file),
      label: subtitle.title || "English",
      srclang: subtitle.language || "en",
      format: subtitle.format || "vtt",
      default: Boolean(subtitle.default),
    }));

  return {
    hls: normalizeUrl(player.src),
    subtitles,
    storyboard: normalizeUrl(player.storyboard) || null,
    chapters: normalizeUrl(player.chapter) || null,
  };
}

export async function watchAniZone(
  anilistId: number | string,
  audio: "sub" | "dub",
  epNum: number | string
): Promise<{
  anilistId: number;
  episode: number;
  audio: "sub" | "dub";
  streams: ProviderStream[];
}> {
  if (audio === "dub") {
    throw new Error(`AniZone provides subbed/multi-audio HLS tracks; requested dub not indexed separately`);
  }
  const data = await seriesEpisodes(anilistId, 12);
  const episode = data.episodes.find((item) => {
    const number = data.mode === "offset" ? item.number - data.offset : item.number;
    return number === Number(epNum);
  });
  if (!episode || !episode.hasSub) {
    throw new Error(`AniZone sub episode ${epNum} not found`);
  }
  const watch = await scrapeWatch(data.series.slug, episode.sourceNumber);
  return {
    anilistId: Number(anilistId),
    episode: Number(epNum),
    audio,
    streams: [
      {
        url: watch.hls,
        type: "hls",
        server: "AniZone",
        referer: `${BASE}/`,
        headers: { Referer: `${BASE}/` },
        subtitles: watch.subtitles,
        priority: 1,
        isActive: true,
      },
    ],
  };
}
