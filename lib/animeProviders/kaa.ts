import { getMedia, type AniListMedia } from "./anilist";
import { get as cacheGet, set as cacheSet, isFresh, SHOW_IDENTITY_TTL } from "./smartcache";
import {
  buildTitles,
  buildTitleSearchQueries,
  expectedCount,
  fetchWithTimeout,
  titleIdentityScore,
} from "./utils";
import type { ProviderEpisode, ProviderStream } from "./anizone";

const BASE = "https://kaa.lt";
const HLS_BASE = "https://hls.krussdomi.com/manifest";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36";

const H = {
  "User-Agent": UA,
  Referer: `${BASE}/`,
  Origin: BASE,
};

async function kaaSearch(query: string): Promise<any[]> {
  const res = await fetchWithTimeout(
    `${BASE}/api/search`,
    {
      method: "POST",
      headers: { ...H, "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
    },
    7500
  );
  if (!res.ok) throw new Error(`KAA search HTTP ${res.status}`);
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

async function kaaShowInfo(showSlug: string): Promise<any> {
  const res = await fetchWithTimeout(`${BASE}/api/show/${showSlug}`, { headers: H }, 7500);
  if (!res.ok) throw new Error(`KAA show info HTTP ${res.status}`);
  return res.json();
}

async function kaaEpisodePage(showSlug: string, startEp: number, lang: string = "ja-JP"): Promise<any> {
  const res = await fetchWithTimeout(
    `${BASE}/api/show/${showSlug}/episodes?ep=${startEp}&lang=${encodeURIComponent(lang)}`,
    { headers: H },
    7500
  );
  if (!res.ok) throw new Error(`KAA episodes HTTP ${res.status}`);
  return res.json();
}

async function kaaAllEpisodes(showSlug: string, lang: string = "ja-JP"): Promise<any[]> {
  const first = await kaaEpisodePage(showSlug, 1, lang);
  const pages = Array.isArray(first.pages) ? first.pages : [];
  const all = Array.isArray(first.result) ? [...first.result] : [];

  if (pages.length > 1) {
    const rest = await Promise.all(
      pages.slice(1).map(async (pg: any) => {
        const startEp = pg.eps?.[0];
        if (!startEp) return [];
        try {
          const d = await kaaEpisodePage(showSlug, startEp, lang);
          return Array.isArray(d.result) ? d.result : [];
        } catch {
          return [];
        }
      })
    );
    for (const batch of rest) all.push(...batch);
  }

  return all;
}

async function kaaEpisodeServers(showSlug: string, fullEpSlug: string): Promise<any> {
  const res = await fetchWithTimeout(
    `${BASE}/api/show/${showSlug}/episode/${fullEpSlug}`,
    { headers: H },
    7500
  );
  if (!res.ok) throw new Error(`KAA episode servers HTTP ${res.status}`);
  return res.json();
}

function buildKaaQueries(titles: string[]): string[] {
  const queries = new Set<string>();
  for (const title of titles.slice(0, 4)) {
    if (/[\u3000-\u9fff\u4e00-\u9faf]/.test(title)) continue;
    const clean = title.replace(/[^\w\s]/g, " ").replace(/\s+/g, " ").trim();
    if (!clean || clean.length < 3) continue;
    const words = clean.split(" ").filter(Boolean);
    if (words.length <= 3) {
      queries.add(clean);
    } else {
      queries.add(words.slice(0, 2).join(" "));
      queries.add(words.slice(0, 3).join(" "));
    }
  }
  return [...queries];
}

function scoreCandidate(
  candidate: any,
  titles: string[],
  seasonYear: number | null,
  anilistFormat: string | null
): number {
  const titleEn = candidate.title_en || "";
  const titleJp = candidate.title || "";
  const kaaYear = Number(candidate.year);
  const kaaType = (candidate.type || "").toLowerCase();

  const base = titleIdentityScore(titles, [titleEn, titleJp, candidate.slug]);

  let yearMult = 1.0;
  if (seasonYear && kaaYear) {
    const diff = Math.abs(Number(seasonYear) - kaaYear);
    if (diff === 0) yearMult = 1.2;
    else if (diff === 1) yearMult = 0.8;
    else yearMult = 0.5;
  }

  let typeMult = 1.0;
  const af = (anilistFormat || "").toUpperCase();
  if (af === "MOVIE" && kaaType !== "movie") typeMult = 0.25;
  else if (af !== "MOVIE" && kaaType === "movie") typeMult = 0.25;
  else if ((af === "OVA" || af === "ONA" || af === "SPECIAL") && kaaType === "tv") typeMult = 0.5;
  else if (af === "TV" && (kaaType === "ova" || kaaType === "special")) typeMult = 0.5;

  return Math.min(1, base * yearMult) * typeMult;
}

interface ResolvedKaaSeries {
  slug: string;
  title: string;
  locales: string[];
  score: number;
}

async function resolveSeries(anilistId: number | string, media: AniListMedia): Promise<ResolvedKaaSeries> {
  const cacheKey = `np:match2:kaa:${anilistId}`;
  const cached = cacheGet<ResolvedKaaSeries>(cacheKey);
  if (isFresh(cached)) return cached.data;

  const titles = buildTitles(media);
  const queries = [...new Set([...buildKaaQueries(titles), ...buildTitleSearchQueries(titles, 6)])].slice(0, 8);
  const seasonYear = media?.seasonYear ?? media?.startDate?.year ?? null;
  const format = media?.format ?? null;

  if (!queries.length) throw new Error(`KAA: no usable search queries for AniList ${anilistId}`);

  const allCandidates = new Map<string, any>();
  await Promise.all(
    queries.map(async (q) => {
      try {
        const results = await kaaSearch(q);
        for (const r of results) {
          if (!allCandidates.has(r.slug)) allCandidates.set(r.slug, r);
        }
      } catch {}
    })
  );

  if (!allCandidates.size) throw new Error(`KAA: no search results for AniList ${anilistId}`);

  const scored: ResolvedKaaSeries[] = [];
  for (const [, candidate] of allCandidates) {
    const score = scoreCandidate(candidate, titles, seasonYear, format);
    if (score >= 0.5) {
      scored.push({
        slug: candidate.slug,
        title: candidate.title_en || candidate.title,
        locales: Array.isArray(candidate.locales) ? candidate.locales : [],
        score,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (!best || best.score < 0.6) {
    throw new Error(`KAA: no confident match for AniList ${anilistId}`);
  }

  cacheSet(cacheKey, best, SHOW_IDENTITY_TTL);
  return best;
}

interface KaaEpItem {
  number: number;
  fullSlug: string;
  title?: string;
  duration?: number | null;
  sourceNumber?: number;
}

async function buildEpMap(showSlug: string, showInfo: any, lang: string): Promise<KaaEpItem[]> {
  if (showInfo?.type === "movie") {
    const m = String(showInfo.watch_uri || "").match(/\/(ep-(\d+)-([a-f0-9]+))$/i);
    if (m) return [{ number: 1, fullSlug: m[1] }];
    return [];
  }
  const episodes = await kaaAllEpisodes(showSlug, lang);
  return episodes.map((e: any) => ({
    number: e.episode_number,
    fullSlug: `ep-${e.episode_number}-${e.slug}`,
    title: e.title,
    duration: e.duration_ms ? Math.round(e.duration_ms / 1000) : null,
  }));
}

function titleOrdinal(value: unknown): number {
  const match = String(value || "")
    .toLowerCase()
    .match(/\b(?:part|special|chapter)\s*(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/);
  if (!match) return 0;
  const words: Record<string, number> = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  };
  return Number(match[1]) || words[match[1]] || 0;
}

function alignEpisodes(episodes: KaaEpItem[], media: AniListMedia, expected: number | null): KaaEpItem[] {
  if (!expected || episodes.length <= expected) return episodes;
  const titles = [media?.title?.english, media?.title?.romaji, media?.title?.native].filter(Boolean);
  const targetOrdinal = Math.max(0, ...titles.map(titleOrdinal));
  if (targetOrdinal < 2) return episodes;
  const start = episodes.findIndex((episode) => titleOrdinal(episode.title) === targetOrdinal);
  if (start < 0 || episodes.length - start < expected) return episodes;
  return episodes.slice(start, start + expected).map((episode, index) => ({
    ...episode,
    sourceNumber: episode.number,
    number: index + 1,
  }));
}

export async function getKaaEpisodes(anilistId: number | string) {
  const media = await getMedia(anilistId);
  const series = await resolveSeries(anilistId, media);
  const showInfo = await kaaShowInfo(series.slug);

  const locales: string[] = Array.isArray(showInfo.locales) ? showInfo.locales : series.locales;
  const hasDub = locales.includes("en-US");
  const expected = expectedCount(media);
  const epMap = alignEpisodes(await buildEpMap(series.slug, showInfo, "ja-JP"), media, expected);
  if (!epMap.length) throw new Error(`KAA: no episodes found for AniList ${anilistId}`);

  const sub: ProviderEpisode[] = [];
  const dub: ProviderEpisode[] = [];

  for (const ep of epMap) {
    const num = ep.number;
    if (!Number.isFinite(num) || num < 1) continue;
    if (expected && num > expected) continue;
    const base = {
      number: num,
      title: ep.title ?? `Episode ${num}`,
      duration: ep.duration ?? null,
      filler: false,
      uncensored: false,
      description: null,
      image: null,
      airDate: null,
      sourceNumber: ep.sourceNumber ?? ep.number,
    };
    sub.push({ id: `watch/kaa/${anilistId}/sub/kaa-${num}`, ...base, audio: "sub" });
    if (hasDub) {
      dub.push({ id: `watch/kaa/${anilistId}/dub/kaa-${num}`, ...base, audio: "dub" });
    }
  }

  return {
    meta: {
      id: series.slug,
      title: series.title,
      source: "kaa",
      matchScore: Number(series.score.toFixed(3)),
    },
    episodes: { sub, dub },
  };
}

export async function watchKaa(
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
  const showInfo = await kaaShowInfo(series.slug);

  const locales: string[] = Array.isArray(showInfo.locales) ? showInfo.locales : series.locales;
  if (audio === "dub" && !locales.includes("en-US")) {
    throw new Error(`KAA: no English dub for AniList ${anilistId}`);
  }

  const lang = audio === "dub" ? "en-US" : "ja-JP";
  const epMap = alignEpisodes(await buildEpMap(series.slug, showInfo, lang), media, expectedCount(media));
  const ep = epMap.find((e) => e.number === Number(epNum));
  if (!ep) {
    throw new Error(`KAA: episode ${epNum} not found for AniList ${anilistId}`);
  }

  const episodeData = await kaaEpisodeServers(series.slug, ep.fullSlug);
  const servers: any[] = Array.isArray(episodeData.servers) ? episodeData.servers : [];
  if (!servers.length) {
    throw new Error(`KAA: no streams for ${audio} episode ${epNum}`);
  }

  const streams: ProviderStream[] = [];
  for (const s of servers) {
    if (!s.src) continue;
    const m = String(s.src).match(/[?&]id=([^&]+)/);
    if (!m) continue;
    streams.push({
      url: `${HLS_BASE}/${m[1]}/master.m3u8`,
      type: "hls",
      server: s.name || "KAA",
      referer: "https://krussdomi.com/",
      headers: { Referer: "https://krussdomi.com/" },
      priority: 1,
      isActive: streams.length === 0,
    });
  }

  if (!streams.length) {
    throw new Error(`KAA: could not resolve stream for episode ${epNum}`);
  }

  return {
    anilistId: Number(anilistId),
    episode: Number(epNum),
    audio,
    streams,
  };
}
