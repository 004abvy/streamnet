import { getAniZoneEpisodes, watchAniZone, type ProviderStream, type ProviderSubtitle } from "./anizone";
import { getKaaEpisodes, watchKaa } from "./kaa";
import { getAnimeNoSubEpisodes, watchAnimeNoSub } from "./animenosub";
import { get, set, isFresh } from "./smartcache";

export type InProcessProviderName = "anizone" | "kaa" | "animenosub";

export interface NormalizedProviderWatchResult {
  provider: string;
  stream_url?: string;
  headers?: Record<string, string>;
  streams: ProviderStream[];
  subtitles: ProviderSubtitle[];
  embeds?: { url: string; type: "embed"; server: string; referer?: string }[];
}

const STREAM_CACHE_TTL = 20 * 60 * 1000;

function pickDirectStream(
  streams: ProviderStream[],
  preferAltIndex: number = 0
): ProviderStream | null {
  const direct = streams.filter(
    (s) => s.url && (s.type === "hls" || s.type === "mp4" || s.url.includes(".m3u8"))
  );
  if (direct.length === 0) return null;
  if (preferAltIndex > 0 && direct.length > preferAltIndex) {
    return direct[preferAltIndex];
  }
  return direct[0];
}

function normalizeProviderResponse(
  provider: string,
  streams: ProviderStream[],
  preferAltIndex: number = 0
): NormalizedProviderWatchResult | null {
  if (!streams || streams.length === 0) return null;

  const direct = pickDirectStream(streams, preferAltIndex);
  const allSubs: ProviderSubtitle[] = [];
  for (const s of streams) {
    if (Array.isArray(s.subtitles)) allSubs.push(...s.subtitles);
  }

  if (direct) {
    const referer = direct.referer || direct.headers?.Referer;
    const headers: Record<string, string> = direct.headers ? { ...direct.headers } : {};
    if (referer && !headers.Referer) headers.Referer = referer;
    return {
      provider,
      stream_url: direct.url,
      headers,
      streams,
      subtitles: allSubs,
    };
  }

  const embeds = streams
    .filter((s) => s.type === "embed" && s.url)
    .map((s) => ({
      url: s.url,
      type: "embed" as const,
      server: s.server,
      referer: s.referer,
    }));

  if (embeds.length === 0) return null;

  return {
    provider,
    streams,
    subtitles: allSubs,
    embeds,
  };
}

export async function resolveInProcessWatch(
  provider: InProcessProviderName,
  anilistId: number | string,
  audio: "sub" | "dub",
  epNum: number | string,
  preferAltIndex: number = 0
): Promise<NormalizedProviderWatchResult | null> {
  const cacheKey = `watch:${provider}:${anilistId}:${audio}:${epNum}:alt${preferAltIndex}`;
  const cached = get<NormalizedProviderWatchResult>(cacheKey);
  if (isFresh(cached)) return cached.data;

  try {
    let raw: { streams: ProviderStream[] };
    if (provider === "anizone") {
      raw = await watchAniZone(anilistId, audio, epNum);
    } else if (provider === "kaa") {
      raw = await watchKaa(anilistId, audio, epNum);
    } else {
      raw = await watchAnimeNoSub(anilistId, audio, epNum);
    }
    const normalized = normalizeProviderResponse(provider, raw.streams, preferAltIndex);
    if (normalized) {
      set(cacheKey, normalized, STREAM_CACHE_TTL);
    }
    return normalized;
  } catch {
    return null;
  }
}

export async function resolveWatchActionPath(
  epId: string
): Promise<NormalizedProviderWatchResult | null> {
  const match = epId.match(/^watch\/(anizone|kaa|animenosub)\/(\d+)\/(sub|dub)\/\1-(\d+)$/);
  if (!match) return null;
  const [, provider, anilistId, audio, epNum] = match;
  return resolveInProcessWatch(
    provider as InProcessProviderName,
    anilistId,
    audio as "sub" | "dub",
    epNum
  );
}

export async function fetchInProcessEpisodesInfo(mediaId: number | string) {
  const cacheKey = `epinfo:inproc:${mediaId}`;
  const cached = get<Record<string, any>>(cacheKey);
  if (isFresh(cached)) return cached.data;

  const [anizoneRes, kaaRes, animenosubRes] = await Promise.allSettled([
    getAniZoneEpisodes(mediaId),
    getKaaEpisodes(mediaId),
    getAnimeNoSubEpisodes(mediaId),
  ]);

  const result: Record<string, any> = {};
  if (anizoneRes.status === "fulfilled" && anizoneRes.value) result.anizone = anizoneRes.value;
  if (kaaRes.status === "fulfilled" && kaaRes.value) result.kaa = kaaRes.value;
  if (animenosubRes.status === "fulfilled" && animenosubRes.value) result.animenosub = animenosubRes.value;

  if (Object.keys(result).length > 0) {
    set(cacheKey, result, STREAM_CACHE_TTL);
  }
  return result;
}
