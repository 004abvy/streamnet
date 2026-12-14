import { getMedia, type AniListMedia } from "./anilist";
import { findVideoExtractor } from "./extractors";
import { get, set, isFresh, SHOW_IDENTITY_TTL } from "./smartcache";
import {
  attr,
  buildTitles,
  expectedCount,
  fetchHtml,
  findTopSlugs,
  getPrequelOffset,
  selectSeries,
  stripTags,
  type SearchCandidate,
} from "./utils";
import type { ProviderEpisode, ProviderStream } from "./anizone";

const BASE = "https://animenosub.to";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36";

async function search(query: string): Promise<SearchCandidate[]> {
  const html = await fetchHtml(`${BASE}/?s=${encodeURIComponent(query)}`, { Referer: `${BASE}/` }, 8500);
  const results: SearchCandidate[] = [];
  for (const m of html.matchAll(/<article\b[^>]*>[\s\S]*?<\/article>/gi)) {
    const linkMatch = m[0].match(/<a\b[^>]*href=["']([^"']*\/anime\/([^/"']+)\/?)["'][^>]*>/i);
    if (!linkMatch) continue;
    const slug = linkMatch[2];
    const titleAttr = attr(linkMatch[0], "title");
    const h2 = m[0].match(/<div\b[^>]*class=["'][^"']*\btt\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1];
    const title = titleAttr || (h2 ? stripTags(h2) : slug.replace(/-/g, " "));
    if (slug && title) {
      results.push({ slug, text: title });
    }
  }
  return results;
}

interface ParsedNoSubEpisode {
  number: number;
  title: string;
  epUrl: string;
  hasSub: boolean;
  hasDub: boolean;
}

async function scrapeSeries(slug: string): Promise<ParsedNoSubEpisode[]> {
  const html = await fetchHtml(`${BASE}/anime/${slug}/`, { Referer: `${BASE}/` }, 8500);
  const episodes: ParsedNoSubEpisode[] = [];
  const listSection = html.match(/<div\b[^>]*class=["'][^"']*eplister[^"']*["'][^>]*>[\s\S]*?<\/ul>/i)?.[0] ?? html;

  for (const m of listSection.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
    const block = m[1];
    const linkTag = block.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*>/i);
    if (!linkMatchUrl(linkTag?.[1])) continue;
    const epUrl = linkTag![1];
    const numRaw = stripTags(
      block.match(/<div\b[^>]*class=["'][^"']*epl-num[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? ""
    );
    const label = stripTags(
      block.match(/<div\b[^>]*class=["'][^"']*epl-title[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? ""
    );
    const subTag = stripTags(
      block.match(/<div\b[^>]*class=["'][^"']*epl-sub[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? ""
    );

    const parsedNum = /^movie$/i.test(numRaw) ? 1 : parseInt(numRaw.match(/\d+/)?.[0] ?? "", 10);
    if (!Number.isFinite(parsedNum) || parsedNum < 1) continue;

    const isDub = /\bdub\b/i.test(`${numRaw} ${label} ${subTag} ${epUrl}`);
    episodes.push({
      number: parsedNum,
      title: /^movie$/i.test(label) ? "Movie" : label || `Episode ${parsedNum}`,
      epUrl,
      hasSub: !isDub,
      hasDub: isDub,
    });
  }

  episodes.sort((a, b) => a.number - b.number);
  return episodes;
}

function linkMatchUrl(url: string | undefined): boolean {
  return Boolean(url && url.startsWith("http"));
}

async function scrapeEmbeds(epUrl: string): Promise<ProviderStream[]> {
  const html = await fetchHtml(epUrl, { Referer: `${BASE}/` }, 8500);
  const streams: ProviderStream[] = [];
  for (const m of html.matchAll(/<option\s+value="([A-Za-z0-9+/=]+)"\s+data-index="\d+"[^>]*>([^<]+)<\/option>/gi)) {
    const b64 = m[1];
    const serverName = m[2].trim();
    if (!serverName || /select video server/i.test(serverName)) continue;
    let embedUrl: string | null = null;
    try {
      const decoded = Buffer.from(b64, "base64").toString("utf8");
      embedUrl = decoded.match(/src=["']([^"']+)["']/i)?.[1] ?? null;
    } catch {
      continue;
    }
    if (!embedUrl) continue;
    const normalizedEmbed = embedUrl.startsWith("//") ? `https:${embedUrl}` : embedUrl;
    const embedOrigin = (() => {
      try {
        const u = new URL(normalizedEmbed);
        return `${u.protocol}//${u.host}/`;
      } catch {
        return epUrl;
      }
    })();
    streams.push({
      url: normalizedEmbed,
      type: "embed",
      server: serverName,
      referer: embedOrigin,
      headers: { Referer: embedOrigin },
      priority: streams.length === 0 ? 2 : 1,
      isActive: streams.length === 0,
    });
  }

  if (streams.length === 0) {
    for (const m of html.matchAll(/<iframe[^>]+src=["']([^"']+)["'][^>]*>/gi)) {
      const src = m[1].startsWith("//") ? `https:${m[1]}` : m[1];
      if (/vidmoly|vtbe|streamtape|dood|filemoon|upn\.one|bysesa/i.test(src)) {
        const embedOrigin = (() => {
          try {
            const u = new URL(src);
            return `${u.protocol}//${u.host}/`;
          } catch {
            return epUrl;
          }
        })();
        streams.push({
          url: src,
          type: "embed",
          server: "Direct",
          referer: embedOrigin,
          headers: { Referer: embedOrigin },
          priority: 2,
          isActive: true,
        });
        break;
      }
    }
  }
  return streams;
}

interface ResolvedNoSubSeries {
  slug: string;
  title: string;
  mode: "local" | "offset";
  offset: number;
  score: number;
}

async function resolveSeries(anilistId: number | string, media: AniListMedia): Promise<ResolvedNoSubSeries> {
  const cacheKey = `np:match2:animenosub:${anilistId}`;
  const cached = get<ResolvedNoSubSeries>(cacheKey);
  if (isFresh(cached)) return cached.data;

  const titles = buildTitles(media);
  const candidates = await findTopSlugs(titles, search, 5);
  const expected = expectedCount(media);
  const offset = await getPrequelOffset(anilistId).catch(() => 0);
  const selected = await selectSeries(candidates, scrapeSeries, expected, media?.status, offset);
  if (!selected) throw new Error(`AnimeNoSub match not found for AniList ${anilistId}`);

  const data: ResolvedNoSubSeries = {
    slug: selected.slug,
    title: selected.title,
    mode: selected.mode,
    offset,
    score: selected.score,
  };
  set(cacheKey, data, SHOW_IDENTITY_TTL);
  return data;
}

export async function getAnimeNoSubEpisodes(anilistId: number | string) {
  const media = await getMedia(anilistId);
  const series = await resolveSeries(anilistId, media);
  const providerEpisodes = await scrapeSeries(series.slug);
  const expected = expectedCount(media);

  const sub: ProviderEpisode[] = [];
  const dub: ProviderEpisode[] = [];

  for (const src of providerEpisodes) {
    const number = series.mode === "offset" ? src.number - series.offset : src.number;
    if (number < 1) continue;
    if (expected && number > expected) continue;
    const base = {
      number,
      title: src.title ?? `Episode ${number}`,
      duration: null,
      filler: false,
      uncensored: false,
      description: null,
      image: null,
      airDate: null,
      sourceNumber: src.number,
    };
    if (src.hasSub) {
      sub.push({ ...base, id: `watch/animenosub/${anilistId}/sub/animenosub-${number}`, audio: "sub" });
    }
    if (src.hasDub) {
      dub.push({ ...base, id: `watch/animenosub/${anilistId}/dub/animenosub-${number}`, audio: "dub" });
    }
  }

  return {
    meta: {
      id: series.slug,
      title: series.title,
      source: "animenosub",
      matchScore: Number(series.score.toFixed(3)),
    },
    episodes: { sub, dub },
  };
}

async function withRetry<T>(fn: () => Promise<T>, attempts: number = 2): Promise<T | null> {
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch {
      if (i === attempts - 1) return null;
    }
  }
  return null;
}

export async function watchAnimeNoSub(
  anilistId: number | string,
  audio: "sub" | "dub",
  epNum: number | string
): Promise<{
  anilistId: number;
  episode: number;
  audio: "sub" | "dub";
  streams: ProviderStream[];
}> {
  const media = await getMedia(anilistId);
  const series = await resolveSeries(anilistId, media);
  const providerEp = series.mode === "offset" ? Number(epNum) + series.offset : Number(epNum);
  const episodes = await scrapeSeries(series.slug);

  const ep =
    episodes.find((e) => e.number === providerEp && (audio === "dub" ? e.hasDub : e.hasSub)) ??
    (audio === "sub" ? episodes.find((e) => e.number === providerEp) : undefined);

  if (!ep) throw new Error(`AnimeNoSub ${audio} episode ${providerEp} not found`);

  const embeds = await scrapeEmbeds(ep.epUrl);
  if (!embeds.length) throw new Error(`AnimeNoSub has no embeds for episode ${providerEp}`);

  const resolvable = embeds
    .map((stream) => ({ stream, extractor: findVideoExtractor(stream.url) }))
    .filter((item): item is { stream: ProviderStream; extractor: NonNullable<ReturnType<typeof findVideoExtractor>> } =>
      Boolean(item.extractor)
    );

  const resolvedList = await Promise.all(
    resolvable.map(({ stream, extractor }) =>
      withRetry(() => extractor.extract(stream.url, { userAgent: UA, referer: `${BASE}/` }))
    )
  );

  const resolvedMap = new Map<string, { extractor: NonNullable<ReturnType<typeof findVideoExtractor>>; urls: NonNullable<(typeof resolvedList)[number]> }>();
  resolvable.forEach(({ stream, extractor }, index) => {
    const urls = resolvedList[index];
    if (urls && urls.length > 0) {
      resolvedMap.set(stream.url, { extractor, urls });
    }
  });

  const streams: ProviderStream[] = [];
  for (const stream of embeds) {
    const resolved = resolvedMap.get(stream.url);
    if (resolved) {
      const referer =
        resolved.extractor.name === "vidmoly"
          ? "https://vidmoly.biz/"
          : resolved.extractor.name === "nova"
            ? "https://nova.upn.one/"
            : "https://bysesayeveum.com/";
      for (const resolvedSource of resolved.urls) {
        const source =
          typeof resolvedSource === "string" ? { url: resolvedSource, type: "hls" as const } : resolvedSource;
        streams.push({
          url: source.url,
          type: source.type,
          server: stream.server,
          referer,
          headers: { Referer: referer },
          priority: stream.priority,
          isActive: streams.length === 0,
        });
      }
    }
  }

  for (const stream of embeds) {
    streams.push(stream);
  }

  return {
    anilistId: Number(anilistId),
    episode: Number(epNum),
    audio,
    streams,
  };
}
