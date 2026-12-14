import { get, set, isFresh, SHOW_IDENTITY_TTL } from "./smartcache";

export interface AniListMedia {
  id: number;
  idMal: number | null;
  status: string | null;
  title: {
    english?: string | null;
    romaji?: string | null;
    native?: string | null;
  };
  format: string | null;
  episodes: number | null;
  seasonYear: number | null;
  startDate: { year?: number | null; month?: number | null; day?: number | null } | null;
  genres: string[];
  nextAiringEpisode: { episode?: number | null } | null;
  synonyms: string[];
}

const ANILIST_QUERY = `
query ($id: Int) {
  Media(id: $id, type: ANIME) {
    id
    idMal
    status
    title {
      english
      romaji
      native
    }
    format
    episodes
    seasonYear
    startDate {
      year
      month
      day
    }
    genres
    nextAiringEpisode {
      episode
    }
    synonyms
  }
}`;

const inflight = new Map<number, Promise<AniListMedia>>();

export async function getMedia(anilistId: number | string): Promise<AniListMedia> {
  const id = Number(anilistId);
  if (!Number.isFinite(id) || id <= 0) {
    throw new Error(`Invalid AniList ID: ${anilistId}`);
  }

  const cacheKey = `anilist:media:${id}`;
  const cached = get<AniListMedia>(cacheKey);
  if (isFresh(cached)) return cached.data;

  const existing = inflight.get(id);
  if (existing) return existing;

  const promise = (async (): Promise<AniListMedia> => {
    const res = await fetch("https://graphql.anilist.co", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ query: ANILIST_QUERY, variables: { id } }),
      signal: AbortSignal.timeout(7000),
    });

    if (!res.ok) {
      throw new Error(`AniList HTTP ${res.status}`);
    }

    const payload = await res.json();
    const al = payload?.data?.Media;
    if (!al) {
      throw new Error(`AniList media ${id} not found`);
    }

    const media: AniListMedia = {
      id: al.id,
      idMal: al.idMal ?? null,
      status: al.status ?? null,
      title: al.title ?? {},
      format: al.format ?? null,
      episodes: al.episodes ?? null,
      seasonYear: al.seasonYear ?? null,
      startDate: al.startDate ?? null,
      genres: Array.isArray(al.genres) ? al.genres : [],
      nextAiringEpisode: al.nextAiringEpisode ?? null,
      synonyms: Array.isArray(al.synonyms) ? al.synonyms : [],
    };

    set(cacheKey, media, SHOW_IDENTITY_TTL);
    return media;
  })().finally(() => {
    inflight.delete(id);
  });

  inflight.set(id, promise);
  return promise;
}
