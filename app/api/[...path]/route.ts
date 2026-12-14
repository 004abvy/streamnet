import { NextRequest, NextResponse } from 'next/server';
import { validateSafeExternalUrl } from '@/lib/security';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
// Extend Vercel's function execution ceiling (default is often too short for
// slow upstream HLS manifests/segments). Requires a plan that supports it;
// harmless no-op otherwise.
export const maxDuration = 60;

const TMDB_API_KEY = process.env.TMDB_API_KEY || 'a4e8c9bd39aadd7d67d8f0736c7a882a';
const TMDB_BASE_URL = 'https://api.themoviedb.org/3';

// In-memory LRU-bounded cache for API route handlers
const cache = new Map<string, { timestamp: number; data: any }>();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes
const MAX_CACHE_SIZE = 500;

function cachedJsonResponse(data: any, maxAge: number = 300) {
  return NextResponse.json(data, {
    headers: {
      'Cache-Control': `public, max-age=${maxAge}, s-maxage=${maxAge}, stale-while-revalidate=${maxAge * 2}`,
    },
  });
}

async function fetchFromTMDB(
  endpoint: string,
  params: Record<string, any> = {},
  timeoutMs: number = 8000
) {
  const cleanParams: Record<string, string> = {
    api_key: TMDB_API_KEY,
  };

  for (const [key, val] of Object.entries(params)) {
    if (val !== undefined && val !== null && val !== '') {
      cleanParams[key] = String(val);
    }
  }

  const searchParams = new URLSearchParams(cleanParams);
  const cacheKey = `${endpoint}?${searchParams.toString()}`;

  if (cache.has(cacheKey)) {
    const cached = cache.get(cacheKey)!;
    if (Date.now() - cached.timestamp < CACHE_TTL) {
      cache.delete(cacheKey);
      cache.set(cacheKey, cached);
      return cached.data;
    }
    cache.delete(cacheKey);
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (process.env.TMDB_READ_TOKEN) {
    headers['Authorization'] = `Bearer ${process.env.TMDB_READ_TOKEN}`;
  }

  const response = await fetch(`${TMDB_BASE_URL}${endpoint}?${searchParams.toString()}`, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
    next: { revalidate: 300 }
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`TMDB Error ${response.status}: ${errorText}`);
  }

  const data = await response.json();
  if (cache.size >= MAX_CACHE_SIZE) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey) cache.delete(oldestKey);
  }
  cache.set(cacheKey, { timestamp: Date.now(), data });
  return data;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const getCandidateTitles = (item: any): string[] =>
  [item?.title, item?.name, item?.original_title, item?.original_name]
    .filter((t): t is string => typeof t === 'string' && t.trim().length > 0);

const titleMatchesExactWords = (title: string, rawQuery: string) => {
  const words = rawQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const lower = title.toLowerCase();
  return words.every((word) => {
    const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegex(word)}(?=$|[^\\p{L}\\p{N}])`, 'u');
    return pattern.test(lower);
  });
};

const normalizeTitle = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

async function fetchAnilistAliases(searchQuery: string, page: number = 1) {
  const aliasSet = new Set<string>();
  const exactAliasSet = new Set<string>();
  const matchedMedia: any[] = [];
  const exactPrimaryIds = new Set<number>();
  let lastPage = 1;
  if (!searchQuery.trim()) return { aliasSet, exactAliasSet, matchedMedia, exactPrimaryIds, lastPage };
  try {
    const anilistQuery = `
      query ($search: String, $page: Int, $perPage: Int) {
        Page(page: $page, perPage: $perPage) {
          pageInfo { lastPage }
          media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
            id
            title { romaji english native }
            synonyms
            coverImage { extraLarge large }
            bannerImage
            averageScore
            popularity
            seasonYear
            startDate { year month day }
            status
            format
            episodes
            isAdult
            genres
          }
        }
      }
    `;
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: anilistQuery, variables: { search: searchQuery, page, perPage: 25 } }),
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return { aliasSet, exactAliasSet, matchedMedia, exactPrimaryIds, lastPage };
    const json = await res.json();
    const pageData = json?.data?.Page;
    lastPage = pageData?.pageInfo?.lastPage || 1;
    const list = (pageData?.media || []).filter((m: any) => m?.format !== 'MUSIC');
    const qLower = normalizeTitle(searchQuery);

    const primaryMatched: { media: any; isExactPrimary: boolean; allTitles: string[]; primaryTitles: string[] }[] = [];
    const synonymMatched: { media: any; isExactPrimary: boolean; allTitles: string[]; primaryTitles: string[] }[] = [];

    for (const m of list) {
      const primaryTitles = [m?.title?.english, m?.title?.romaji, m?.title?.native]
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0);
      const synonymTitles: string[] = (Array.isArray(m?.synonyms) ? m.synonyms : [])
        .filter((t: unknown): t is string => typeof t === 'string' && t.trim().length > 0);
      const allTitles = [...primaryTitles, ...synonymTitles];

      const hasPrimaryMatch = primaryTitles.some((t: string) => titleMatchesExactWords(t, searchQuery));
      const hasSynonymMatch = synonymTitles.some((t: string) => titleMatchesExactWords(t, searchQuery));
      const isExactPrimary = primaryTitles.some((t: string) => normalizeTitle(t) === qLower);

      if (hasPrimaryMatch) {
        primaryMatched.push({ media: m, isExactPrimary, allTitles, primaryTitles });
      } else if (hasSynonymMatch && (m?.popularity || 0) >= 5000) {
        synonymMatched.push({ media: m, isExactPrimary: false, allTitles, primaryTitles });
      }
    }

    const chosen = primaryMatched.length > 0 ? primaryMatched : synonymMatched;
    for (const entry of chosen) {
      for (const t of entry.allTitles) aliasSet.add(t.trim().toLowerCase());
      if (entry.isExactPrimary) {
        exactPrimaryIds.add(entry.media.id);
        for (const t of entry.primaryTitles) exactAliasSet.add(t.trim().toLowerCase());
      }
      matchedMedia.push(entry.media);
    }
  } catch {}
  return { aliasSet, exactAliasSet, matchedMedia, exactPrimaryIds, lastPage };
}

async function enrichUntaggedJapaneseAnime(data: any) {
  if (!data) return data;
  const isJapanese = data.original_language === 'ja' || (Array.isArray(data.origin_country) && data.origin_country.includes('JP'));
  const hasGenres = Array.isArray(data.genres) && data.genres.length > 0;
  if (!isJapanese || hasGenres) return data;

  const lookupTitle = data.original_name || data.original_title || data.name || data.title || '';
  if (!lookupTitle) return data;
  const { aliasSet } = await fetchAnilistAliases(lookupTitle);
  const matched = getCandidateTitles(data).some((t) => aliasSet.has(t.trim().toLowerCase()));
  if (matched) {
    return {
      ...data,
      genres: [{ id: 16, name: 'Animation' }],
    };
  }
  return data;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  try {
    const { path } = await context.params;
    const pathStr = path.join('/');
    const { searchParams } = new URL(request.url);

    // 1. /api/discover
    if (pathStr === 'discover') {
      const type = searchParams.get('type') === 'tv' ? 'tv' : 'movie';
      const genreId = searchParams.get('genreId');
      const page = searchParams.get('page') || '1';
      const sortBy = searchParams.get('sortBy') || searchParams.get('sort_by') || 'vote_count.desc';

      const params: Record<string, any> = {
        language: 'en-US',
        sort_by: sortBy,
        page
      };
      if (genreId) params.with_genres = genreId;
      const voteCount = searchParams.get('vote_count.gte');
      if (voteCount) params['vote_count.gte'] = voteCount;

      const data = await fetchFromTMDB(`/discover/${type}`, params);
      return cachedJsonResponse(data);
    }

    // 2. /api/movies/trending
    if (pathStr === 'movies/trending') {
      const data = await fetchFromTMDB('/trending/movie/day', { language: 'en-US' });
      return cachedJsonResponse(data);
    }

    // 2.1 /api/movies/upcoming
    if (pathStr === 'movies/upcoming') {
      const page = searchParams.get('page') || '1';
      const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];
      const data = await fetchFromTMDB('/discover/movie', {
        language: 'en-US',
        page,
        sort_by: 'popularity.desc',
        'primary_release_date.gte': tomorrow
      });
      return cachedJsonResponse(data);
    }

    // 3. /api/tv/trending
    if (pathStr === 'tv/trending') {
      const data = await fetchFromTMDB('/trending/tv/day', { language: 'en-US' });
      return cachedJsonResponse(data);
    }

    // 3.01 /api/tv/upcoming
    if (pathStr === 'tv/upcoming') {
      const page = searchParams.get('page') || '1';
      const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];
      const data = await fetchFromTMDB('/discover/tv', {
        language: 'en-US',
        page,
        sort_by: 'popularity.desc',
        'first_air_date.gte': tomorrow
      });
      return cachedJsonResponse(data);
    }

    // 3.1 /api/search/movie
    if (pathStr === 'search/movie') {
      let query = searchParams.get('query') || searchParams.get('q') || '';
      if (!query) return NextResponse.json({ results: [] });

      let year = '';
      const yearMatch = query.match(/\b(19\d{2}|20\d{2})\b/);
      if (yearMatch) {
        year = yearMatch[1];
        query = query.replace(yearMatch[0], '').trim() || query;
      }

      const params: Record<string, string> = { query, language: 'en-US' };
      if (year) params.primary_release_year = year;

      const data = await fetchFromTMDB('/search/movie', params);
      return NextResponse.json(data);
    }

    // 4. /api/movies/discover
    if (pathStr === 'movies/discover') {
      const page = searchParams.get('page') || '1';
      const filter = searchParams.get('filter');
      const genre = searchParams.get('genre');

      const todayStr = new Date().toISOString().split('T')[0];
      const sixtyDaysAgo = new Date(Date.now() - 60 * 86400000).toISOString().split('T')[0];

      let endpoint = '/discover/movie';
      const params: Record<string, any> = {
        language: 'en-US',
        page
      };

      if (genre) {
        params.with_genres = genre;
      }

      if (filter === '4k') {
        endpoint = '/discover/movie';
        params.sort_by = 'vote_average.desc';
        params['vote_count.gte'] = 200;
        params.with_original_language = 'en';
      } else if (filter === 'top_rated') {
        if (genre) {
          endpoint = '/discover/movie';
          params.sort_by = 'vote_average.desc';
          params['vote_count.gte'] = 300;
        } else {
          endpoint = '/movie/top_rated';
        }
      } else if (filter === 'upcoming') {
        endpoint = '/discover/movie';
        params.sort_by = 'popularity.desc';
        params['primary_release_date.gte'] = todayStr;
      } else if (filter === 'now_playing') {
        endpoint = '/discover/movie';
        params.sort_by = 'popularity.desc';
        params['primary_release_date.gte'] = sixtyDaysAgo;
        params['primary_release_date.lte'] = todayStr;
      } else {
        endpoint = '/discover/movie';
        params.sort_by = 'popularity.desc';
      }

      const data = await fetchFromTMDB(endpoint, params);
      return cachedJsonResponse(data);
    }

    // 5. /api/tv/discover
    if (pathStr === 'tv/discover') {
      const page = searchParams.get('page') || '1';
      const filter = searchParams.get('filter');
      const genre = searchParams.get('genre');

      let endpoint = '/discover/tv';
      const params: Record<string, any> = {
        language: 'en-US',
        page
      };

      if (genre) {
        if (genre === '53' || genre === '27' || genre === '9648') {
          // TMDB TV Horror/Mystery series (Strictly exclude Kids 10762 & Animation 16)
          params.with_genres = '9648,80';
          params.without_genres = '10762,16';
        } else {
          params.with_genres = genre;
        }
      }

      if (filter === '4k') {
        endpoint = '/discover/tv';
        params.sort_by = 'vote_average.desc';
        params['vote_count.gte'] = 200;
        params.with_original_language = 'en';
      } else if (filter === 'top_rated') {
        if (genre) {
          endpoint = '/discover/tv';
          params.sort_by = 'vote_average.desc';
          params['vote_count.gte'] = 150;
        } else {
          endpoint = '/tv/top_rated';
        }
      } else if (filter === 'upcoming') {
        const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];
        endpoint = '/discover/tv';
        params.sort_by = 'popularity.desc';
        params['first_air_date.gte'] = tomorrow;
      } else if (filter === 'now_playing' || filter === 'on_the_air' || filter === 'airing_today') {
        if (genre) {
          endpoint = '/discover/tv';
          params.sort_by = 'popularity.desc';
        } else {
          endpoint = filter === 'airing_today' ? '/tv/airing_today' : '/tv/on_the_air';
        }
      } else {
        endpoint = '/discover/tv';
        params.sort_by = 'popularity.desc';
      }

      const data = await fetchFromTMDB(endpoint, params);
      return cachedJsonResponse(data);
    }

    // 6. /api/movies/:id
    if (path.length === 2 && path[0] === 'movies' && path[1] !== 'trending' && path[1] !== 'discover' && path[1] !== 'upcoming') {
      const id = path[1];
      const rawData = await fetchFromTMDB(`/movie/${id}`, {
        append_to_response: 'credits,videos,similar,recommendations,reviews,images,external_ids,release_dates'
      });
      const data = await enrichUntaggedJapaneseAnime(rawData);
      return cachedJsonResponse(data, 600);
    }

    // 7. /api/tv/:id/season/:seasonNumber
    if (path.length === 4 && path[0] === 'tv' && path[2] === 'season') {
      const id = path[1];
      const seasonNumber = path[3];
      const data = await fetchFromTMDB(`/tv/${id}/season/${seasonNumber}`, {
        language: 'en-US'
      });
      return cachedJsonResponse({
        ...data,
        episodes: (data.episodes || []).map((episode: any) => ({
          ...episode,
          overview: episode.overview || ''
        }))
      }, 600);
    }

    // 8. /api/tv/:id
    if (path.length === 2 && path[0] === 'tv' && path[1] !== 'trending' && path[1] !== 'discover' && path[1] !== 'upcoming') {
      const id = path[1];
      const rawData = await fetchFromTMDB(`/tv/${id}`, {
        append_to_response: 'credits,videos,similar,recommendations,reviews,images,external_ids'
      });
      const data = await enrichUntaggedJapaneseAnime(rawData);
      return cachedJsonResponse(data, 600);
    }

    // 9. /api/discover/provider/:providerId
    if (path.length === 3 && path[0] === 'discover' && path[1] === 'provider') {
      const providerId = path[2];
      const type = searchParams.get('type') === 'tv' ? 'tv' : 'movie';
      const page = searchParams.get('page') || '1';

      const data = await fetchFromTMDB(`/discover/${type}`, {
        with_watch_providers: providerId,
        watch_region: 'US',
        sort_by: 'popularity.desc',
        'vote_count.gte': 50,
        page
      });
      return NextResponse.json(data);
    }

    // 10. /api/providers
    if (pathStr === 'providers') {
      const data = await fetchFromTMDB('/watch/providers/movie', {
        watch_region: 'US'
      });
      return NextResponse.json(data);
    }

    // 11. /api/anime (sourced directly from AniList so only real AniList anime appear)
    if (pathStr === 'anime') {
      const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
      const filter = searchParams.get('filter') || 'popular';
      const genre = searchParams.get('genre') || '';

      const genreMap: Record<string, string> = {
        '10759': 'Action',
        '35': 'Comedy',
        '10765': 'Fantasy',
        '878': 'Sci-Fi',
        '10749': 'Romance',
      };
      const anilistGenre = genreMap[genre] || (genre && !/^\d+$/.test(genre) ? genre : '');

      let sort = ['POPULARITY_DESC'];
      let status: string | undefined;
      if (filter === '4k' || filter === 'top_rated') {
        sort = ['SCORE_DESC'];
      } else if (filter === 'now_playing' || filter === 'on_the_air') {
        status = 'RELEASING';
        sort = ['TRENDING_DESC', 'POPULARITY_DESC'];
      } else if (filter === 'upcoming') {
        status = 'NOT_YET_RELEASED';
        sort = ['POPULARITY_DESC'];
      }

      const anilistQuery = `
        query ($page: Int, $perPage: Int, $sort: [MediaSort], $genre: String, $status: MediaStatus) {
          Page(page: $page, perPage: $perPage) {
            pageInfo {
              total
              lastPage
            }
            media(type: ANIME, isAdult: false, sort: $sort, genre: $genre, status: $status) {
              id
              title { english romaji native }
              coverImage { extraLarge large }
              bannerImage
              averageScore
              seasonYear
              startDate { year month day }
              format
              isAdult
            }
          }
        }
      `;

      const variables: Record<string, any> = {
        page,
        perPage: 20,
        sort,
      };
      if (anilistGenre) variables.genre = anilistGenre;
      if (status) variables.status = status;

      const aniRes = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: anilistQuery, variables }),
        signal: AbortSignal.timeout(8000),
      });

      if (!aniRes.ok) {
        return NextResponse.json({ results: [], total_pages: 1, total_results: 0 });
      }

      const aniJson = await aniRes.json();
      const pageData = aniJson?.data?.Page;
      const mediaItems = pageData?.media || [];

      const results = await Promise.all(
        mediaItems.map(async (m: any) => {
          const displayTitle = m?.title?.english || m?.title?.romaji || m?.title?.native || 'Anime';
          const y = m?.startDate?.year || m?.seasonYear;
          const mo = String(m?.startDate?.month || 1).padStart(2, '0');
          const da = String(m?.startDate?.day || 1).padStart(2, '0');

          let posterPath = m?.coverImage?.extraLarge || m?.coverImage?.large || null;
          let backdropPath = m?.bannerImage || m?.coverImage?.extraLarge || null;

          try {
            const tmdbEndpoint = m?.format === 'MOVIE' ? '/search/movie' : '/search/tv';
            const tmdbSearch = await fetchFromTMDB(tmdbEndpoint, {
              query: displayTitle,
              language: 'en-US',
              include_adult: false,
            }, 3000);
            const tmdbMatch = (tmdbSearch?.results || []).find(
              (r: any) =>
                r?.poster_path &&
                (r?.original_language === 'ja' || (Array.isArray(r?.genre_ids) && r.genre_ids.includes(16)))
            ) || (tmdbSearch?.results || []).find((r: any) => r?.poster_path);

            if (tmdbMatch?.poster_path) {
              posterPath = tmdbMatch.poster_path;
            }
            if (tmdbMatch?.backdrop_path) {
              backdropPath = tmdbMatch.backdrop_path;
            }
          } catch {}

          return {
            id: m.id,
            anilistId: m.id,
            media_type: 'anime',
            title: displayTitle,
            name: displayTitle,
            original_name: m?.title?.native || m?.title?.romaji || displayTitle,
            poster_path: posterPath,
            backdrop_path: backdropPath,
            vote_average: m?.averageScore ? m.averageScore / 10 : 0,
            first_air_date: y ? `${y}-${mo}-${da}` : '',
            genre_ids: [16],
            original_language: 'ja',
            adult: Boolean(m?.isAdult),
          };
        })
      );

      return cachedJsonResponse({
        page,
        results,
        total_pages: Math.min(pageData?.pageInfo?.lastPage || 1, 500),
        total_results: pageData?.pageInfo?.total || results.length,
      });
    }

    // 11.1 /api/donghua
    if (pathStr === 'donghua') {
      const page = searchParams.get('page') || '1';
      const filter = searchParams.get('filter');

      const params: Record<string, any> = {
        with_genres: 16,
        with_original_language: 'zh',
        page,
        sort_by: filter === 'top_rated' ? 'vote_average.desc' : 'popularity.desc'
      };

      const data = await fetchFromTMDB('/discover/tv', params);
      return cachedJsonResponse(data);
    }

    // 11.2 /api/live-action
    if (pathStr === 'live-action') {
      const page = searchParams.get('page') || '1';
      const filter = searchParams.get('filter');

      const params: Record<string, any> = {
        without_genres: 16,
        with_original_language: 'ja|ko|zh',
        page,
        sort_by: filter === 'top_rated' ? 'vote_average.desc' : 'popularity.desc'
      };

      const data = await fetchFromTMDB('/discover/tv', params);
      return cachedJsonResponse(data);
    }

    // 12. /api/search
    if (pathStr === 'search') {
      const query = searchParams.get('q');
      const pageNum = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
      const page = String(pageNum);
      if (!query) return NextResponse.json({ results: [], total_pages: 0, total_results: 0 });

      // Japanese animated TMDB entries are excluded so anime results come strictly from AniList
      // (preventing non-AniList TMDB fan/arc entries like "Black Clover: Spade Kingdom Raid Arc").
      const isTmdbJapaneseAnime = (item: any) =>
        item?.original_language === 'ja' &&
        Array.isArray(item?.genre_ids) &&
        item.genre_ids.includes(16);

      const mergeAndFilterSearchResults = (
        rawTmdbItems: any[],
        anilistData: { exactPrimaryIds: Set<number>; matchedMedia: any[] },
        rawQuery: string,
        filterYear?: string
      ) => {
        const tmdbAnimePosterMap = new Map<string, any>();
        for (const item of rawTmdbItems) {
          if (!isTmdbJapaneseAnime(item)) continue;
          const kind = item.media_type === 'movie' ? 'movie' : 'tv';
          for (const t of [item.title, item.name]) {
            if (typeof t === 'string' && t.trim()) {
              tmdbAnimePosterMap.set(`${kind}:${normalizeTitle(t)}`, item);
            }
          }
        }

        const tmdbFiltered = rawTmdbItems.filter((item: any) => {
          if (item?.media_type === 'person') return false;
          if (isTmdbJapaneseAnime(item)) return false;
          if (item?.adult && !(Array.isArray(item?.genre_ids) && item.genre_ids.includes(16))) return false;
          return getCandidateTitles(item).some((title) => titleMatchesExactWords(title, rawQuery));
        });

        const existingAnimatedTitles = new Set<string>();
        for (const item of tmdbFiltered) {
          if (Array.isArray(item?.genre_ids) && item.genre_ids.includes(16)) {
            for (const t of getCandidateTitles(item)) existingAnimatedTitles.add(normalizeTitle(t));
          }
        }

        const anilistResults = anilistData.matchedMedia
          .filter((m) => {
            if (filterYear) {
              const y = m?.startDate?.year || m?.seasonYear;
              if (y && String(y) !== filterYear) return false;
            }
            const titles = [m?.title?.romaji, m?.title?.english, m?.title?.native]
              .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
              .map((t) => normalizeTitle(t));
            return !titles.some((t) => existingAnimatedTitles.has(t));
          })
          .map((m) => {
            const displayTitle = m?.title?.english || m?.title?.romaji || m?.title?.native || 'Anime';
            const lookupKind = m?.format === 'MOVIE' ? 'movie' : 'tv';
            let tmdbPoster: string | null = null;
            let tmdbBackdrop: string | null = null;
            for (const t of [m?.title?.english, m?.title?.romaji]) {
              if (!t) continue;
              const match = tmdbAnimePosterMap.get(`${lookupKind}:${normalizeTitle(t)}`);
              if (match?.poster_path) {
                tmdbPoster = match.poster_path;
                tmdbBackdrop = match.backdrop_path || null;
                break;
              }
            }
            const y = m?.startDate?.year || m?.seasonYear;
            const mo = String(m?.startDate?.month || 1).padStart(2, '0');
            const da = String(m?.startDate?.day || 1).padStart(2, '0');
            const aniPop = Number(m?.popularity || 0);
            const normPop = Math.min(120, Math.pow(aniPop / 10000, 0.72) * 5);

            return {
              id: m.id,
              anilistId: m.id,
              media_type: 'anime',
              format: m.format,
              title: displayTitle,
              name: displayTitle,
              original_name: m?.title?.native || m?.title?.romaji || displayTitle,
              poster_path: tmdbPoster || m?.coverImage?.extraLarge || m?.coverImage?.large || null,
              backdrop_path: tmdbBackdrop || m?.bannerImage || m?.coverImage?.extraLarge || null,
              vote_average: m?.averageScore ? m.averageScore / 10 : 0,
              first_air_date: y ? `${y}-${mo}-${da}` : '',
              status: m?.status === 'NOT_YET_RELEASED' ? 'Upcoming' : undefined,
              genre_ids: [16],
              original_language: 'ja',
              popularity: normPop,
              adult: Boolean(m?.isAdult),
            };
          });

        const qLower = normalizeTitle(rawQuery);
        const isExactTitleMatch = (item: any) => {
          if (item.media_type === 'anime') {
            return anilistData.exactPrimaryIds.has(item.id);
          }
          if ((item.popularity || 0) < 2) return false;
          return getCandidateTitles(item).some((t) => normalizeTitle(t) === qLower);
        };

        const combined = [...tmdbFiltered, ...anilistResults].sort((a: any, b: any) => {
          const exactDiff = Number(isExactTitleMatch(b)) - Number(isExactTitleMatch(a));
          if (exactDiff !== 0) return exactDiff;
          return (b.popularity || 0) - (a.popularity || 0);
        });

        return { combined, tmdbFilteredCount: tmdbFiltered.length };
      };

      const yearMatch = query.match(/\b(19\d{2}|20\d{2})\b/);
      if (yearMatch) {
        const year = yearMatch[1];
        const cleanQuery = query.replace(yearMatch[0], '').trim() || query;

        // If year is provided, split search into movie and tv since multi doesn't support year
        const [movieData, tvData, anilistData] = await Promise.all([
          fetchFromTMDB('/search/movie', { query: cleanQuery, primary_release_year: year, page, language: 'en-US', include_adult: true }).catch(() => ({ results: [] })),
          fetchFromTMDB('/search/tv', { query: cleanQuery, first_air_date_year: year, page, language: 'en-US', include_adult: true }).catch(() => ({ results: [] })),
          fetchAnilistAliases(cleanQuery, pageNum),
        ]);

        const rawTmdb = [
          ...(movieData.results || []).map((m: any) => ({ ...m, media_type: 'movie' })),
          ...(tvData.results || []).map((t: any) => ({ ...t, media_type: 'tv' })),
        ];
        const { combined, tmdbFilteredCount } = mergeAndFilterSearchResults(rawTmdb, anilistData, cleanQuery, year);
        const tmdbTotalPages = Math.max(movieData.total_pages || 1, tvData.total_pages || 1);

        return NextResponse.json({
          results: combined,
          total_pages: tmdbFilteredCount > 0 ? Math.max(tmdbTotalPages, anilistData.lastPage) : anilistData.lastPage,
          total_results: combined.length
        });
      }

      const [data, anilistData] = await Promise.all([
        fetchFromTMDB('/search/multi', {
          query,
          page,
          language: 'en-US',
          include_adult: true
        }),
        fetchAnilistAliases(query, pageNum),
      ]);
      const { combined, tmdbFilteredCount } = mergeAndFilterSearchResults(data.results || [], anilistData, query);
      return NextResponse.json({
        ...data,
        results: combined,
        total_pages: tmdbFilteredCount > 0 ? Math.max(data.total_pages || 1, anilistData.lastPage) : anilistData.lastPage,
        total_results: combined.length
      });
    }

    // 13. /api/direct
    if (pathStr.startsWith('direct/')) {
      const parts = pathStr.split('/');
      const mediaType = parts[1] === 'tv' ? 'tv' : 'movie';
      const tmdbId = parts[2];
      const season = parts[3] || '1';
      const episode = parts[4] || '1';
      
      const omssBase = process.env.OMSS_URL || 'http://localhost:5050';
      let upstreamUrl = '';
      if (mediaType === 'movie') {
        upstreamUrl = `${omssBase}/v1/movies/${tmdbId}`;
      } else {
        upstreamUrl = `${omssBase}/v1/tv/${tmdbId}/seasons/${season}/episodes/${episode}`;
      }

      const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || '';
      const hasConfiguredBackend = Boolean(backendUrl && !backendUrl.includes('localhost') && !backendUrl.includes('127.0.0.1'));
      const isLocalDev = process.env.NODE_ENV === 'development';

      // 1. Attempt primary OMSS backend ONLY if configured external backend exists OR in local dev
      if (hasConfiguredBackend || isLocalDev) {
        const fetchUrl = hasConfiguredBackend
          ? `${backendUrl}/v1/${mediaType === 'movie' ? 'movies' : 'tv'}/${tmdbId}${mediaType === 'tv' ? `/seasons/${season}/episodes/${episode}` : ''}`
          : upstreamUrl;

        try {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), isLocalDev && !hasConfiguredBackend ? 1200 : 2500);
          
          const response = await fetch(fetchUrl, {
            headers: {
              'Accept': 'application/json',
              'User-Agent': 'StreamNet-Internal-Proxy'
            },
            signal: controller.signal,
            next: { revalidate: 0 }
          });

          clearTimeout(timeout);

          if (response.ok) {
            const data = await response.json();
            if (data && Array.isArray(data.sources) && data.sources.length > 0) {
              return NextResponse.json(data);
            }
          }
        } catch (err: any) {
          // Fall through to instant inline resolution
        }
      }

      // 2. Automatic Fallback: Inline Next.js stream resolvers (Videasy, VidLink, VixSrc, AutoEmbed)
      try {
        const currentUrl = new URL(request.url);
        const { resolveAllStreams } = await import('../../../lib/providers/index');
        const resolved = await resolveAllStreams(tmdbId, mediaType, season, episode);

        if (resolved.length > 0) {
          const sources = resolved.map((stream, index) => {
            const proxyParams = new URLSearchParams({
              url: stream.url,
              headers: JSON.stringify(stream.headers || {}),
            });
            if (stream.type === 'hls') proxyParams.set('manifest', '1');
            return {
              id: stream.id || `provider-${index}`,
              provider: { id: stream.id || `provider-${index}`, name: stream.provider },
              name: stream.provider,
              quality: stream.quality || null,
              streamType: stream.type,
              url: `${currentUrl.origin}/api/stream/proxy?${proxyParams.toString()}`,
              audioTracks: [],
            };
          });

          const subtitles = resolved.flatMap(s => s.subtitles || []).map(sub => ({
            url: `${currentUrl.origin}/api/subtitle/proxy?url=${encodeURIComponent(sub.url)}`,
            label: sub.label || sub.language || 'English',
            language: sub.language || (sub.label?.toLowerCase().includes('eng') ? 'en' : 'en'),
            format: 'vtt',
          }));

          return NextResponse.json({
            success: true,
            tmdbId,
            sources,
            subtitles,
          });
        }
      } catch (inlineErr: any) {
        console.error('[API Direct Fallback] Inline provider resolution error:', inlineErr);
      }

      // 3. If all resolution attempts fail
      return NextResponse.json({
        success: false,
        tmdbId,
        sources: [],
        subtitles: [],
        message: 'No direct HLS streams could be resolved from backend or inline providers.',
      }, { status: 404 });
    }

    // 14. /api/subtitles
    if (pathStr === 'subtitles') {
      const id = searchParams.get('id');
      const season = searchParams.get('season');
      const episode = searchParams.get('episode');
      const language = searchParams.get('language');

      if (!id) return NextResponse.json({ error: 'Missing ID' }, { status: 400 });

      const params = new URLSearchParams();
      params.set('id', id);
      if (season) params.set('season', season);
      if (episode) params.set('episode', episode);
      if (language) params.set('language', language);
      if (process.env.WYZIE_API_KEY) {
        params.set('key', process.env.WYZIE_API_KEY);
      }

      const response = await fetch(`https://sub.wyzie.io/search?${params.toString()}`);
      const data = await response.json();
      return NextResponse.json(data);
    }

    // 14. /api/stream/mediaInfo
    if (pathStr === 'stream/mediaInfo') {
      const id = searchParams.get('id');
      if (!id) return NextResponse.json({ error: 'Missing ID' }, { status: 400 });

      let data;
      try {
        const res = await fetch(`https://autoembed.cc/api/v1/mediaInfo?id=${id}`);
        data = await res.json();
      } catch {
        const res = await fetch(`https://autoembed.co/api/v1/mediaInfo?id=${id}`);
        data = await res.json();
      }
      return NextResponse.json(data);
    }

    // 15. /api/stream/proxy
    if (pathStr === 'stream/proxy') {
      const rawUrl = searchParams.get('url');
      if (!rawUrl) return new NextResponse('Missing URL', { status: 400 });

      const decodedUrl = decodeURIComponent(rawUrl);

      // SSRF & Protocol Validation
      const validation = validateSafeExternalUrl(decodedUrl);
      if (!validation.safe) {
        return new NextResponse(`Forbidden: ${validation.reason || 'Invalid or untrusted target URL'}`, {
          status: 403,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }

      const isManifest = searchParams.get('manifest') === '1' || decodedUrl.includes('.m3u8');
      let upstreamHeaders: Record<string, string> = {};
      try {
        const serializedHeaders = searchParams.get('headers');
        const parsedHeaders = serializedHeaders ? JSON.parse(serializedHeaders) : {};
        if (parsedHeaders && typeof parsedHeaders === 'object') {
          Object.entries(parsedHeaders).forEach(([key, value]) => {
            if (typeof value === 'string' && !/^host$/i.test(key)) upstreamHeaders[key] = value;
          });
        }
      } catch {
        upstreamHeaders = {};
      }

      let defaultReferer = 'https://vixsrc.to/';
      const lowerUrl = decodedUrl.toLowerCase();
      if (lowerUrl.includes('vixsrc') || lowerUrl.includes('vimeos')) {
        defaultReferer = 'https://vixsrc.to/';
      } else if (lowerUrl.includes('vidlink') || lowerUrl.includes('hakunaymatata')) {
        defaultReferer = 'https://vidlink.pro/';
      } else if (lowerUrl.includes('autoembed')) {
        defaultReferer = 'https://autoembed.cc/';
      } else if (lowerUrl.includes('videasy') || lowerUrl.includes('peakstorm')) {
        defaultReferer = 'https://player.videasy.net/';
      }

      const effectiveReferer = upstreamHeaders['Referer'] || upstreamHeaders['referer'] || defaultReferer;
      let effectiveOrigin = 'https://vixsrc.to';
      try {
        effectiveOrigin = new URL(effectiveReferer).origin;
      } catch {}

      const proxyFetchHeaders = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        'Referer': effectiveReferer,
        'Origin': effectiveOrigin,
        ...upstreamHeaders,
      };

      const workerBaseUrl = process.env.NEXT_PUBLIC_PROXY_URL || 'https://rapid-shadow-7122.abvy7661.workers.dev';
      const targetWorkerUrl = `${workerBaseUrl}?url=${encodeURIComponent(decodedUrl)}&headers=${encodeURIComponent(JSON.stringify(proxyFetchHeaders))}`;

      let response: Response | null = null;
      let lastErr: any = null;

      // 1. Try Direct Fetch first with dynamic referer (Node/Vercel serverless handles this with 200 OK)
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const directCandidate = await fetch(decodedUrl, {
            cache: 'no-store',
            headers: proxyFetchHeaders,
          });
          if (directCandidate.ok) {
            response = directCandidate;
            break;
          }
        } catch (err: any) {
          lastErr = err;
        }
      }

      // 2. Fall back to Cloudflare Worker edge proxy if direct fetch fails (e.g. 403 or 429)
      if (!response) {
        try {
          const workerCandidate = await fetch(targetWorkerUrl, { cache: 'no-store' });
          if (workerCandidate.ok) {
            response = workerCandidate;
          }
        } catch (e: any) {
          console.warn('[stream/proxy] Cloudflare Worker fetch error:', e);
        }
      }

      if (!response) {
        return new NextResponse(`Proxy fetch failed: ${lastErr?.message || 'network error'}`, { status: 502 });
      }

      if (!response.ok) {
        console.warn('[stream/proxy] upstream returned', response.status, decodedUrl);
        return new NextResponse('Stream Fetch Error', { status: response.status });
      }

      if (isManifest) {
        const manifestText = await response.text();
        const host = request.headers.get('host') || 'localhost:3000';
        const protocol = request.headers.get('x-forwarded-proto') || 'https';
        const proxyUrl = (targetUrl: string, manifest: boolean) => {
          const params = new URLSearchParams({
            url: targetUrl,
            headers: JSON.stringify(upstreamHeaders),
          });
          if (manifest) params.set('manifest', '1');
          return `${protocol}://${host}/api/stream/proxy?${params.toString()}`;
        };
        const lines = manifestText.split('\n');
        const rewritten = lines.map(line => {
          const uriMatch = line.match(/URI="([^"]+)"/);
          if (uriMatch) {
            try {
              const mediaUrl = new URL(uriMatch[1], decodedUrl).href;
              return line.replace(uriMatch[1], proxyUrl(mediaUrl, /\.m3u8(?:\?|$)/i.test(mediaUrl)));
            } catch {
              return line;
            }
          }

          const trimmed = line.trim();
          if (trimmed && !trimmed.startsWith('#')) {
            try {
              const fullChunkUrl = new URL(trimmed, decodedUrl).href;
              return proxyUrl(fullChunkUrl, /\.m3u8(?:\?|$)/i.test(fullChunkUrl));
            } catch {
              return line;
            }
          }
          return line;
        }).join('\n');

        return new NextResponse(rewritten, {
          headers: {
            'Content-Type': 'application/vnd.apple.mpegurl',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
            Pragma: 'no-cache',
            Expires: '0',
          }
        });
      } else {
        const arrayBuffer = await response.arrayBuffer();
        const contentType = response.headers.get('content-type') || 'video/MP2T';
        return new NextResponse(arrayBuffer, {
          headers: {
            'Content-Type': contentType,
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
            Pragma: 'no-cache',
            Expires: '0',
          }
        });
      }
    }

    // 16. /api/stream/nxsha-languages (Nxsha Stream & Audio Extractor)
    if (pathStr === 'stream/nxsha-languages') {
      const id = searchParams.get('id');
      const type = searchParams.get('type') === 'tv' ? 'tv' : 'movie';
      const season = searchParams.get('season') || '1';
      const episode = searchParams.get('episode') || '1';

      if (!id) return NextResponse.json({ error: 'Missing ID' }, { status: 400 });

      const host = request.headers.get('host') || 'localhost:3000';
      const protocol = request.headers.get('x-forwarded-proto') || 'https';
      const baseUrl = `${protocol}://${host}`;

      const nxshaUrl = type === 'tv'
        ? `https://web.nxsha.app/embed/tv/${id}/${season}/${episode}`
        : `https://web.nxsha.app/embed/movie/${id}`;

      const extractedAudioTracks: Array<{ code: string; name: string; url: string; nativeName: string; flag: string }> = [];

      try {
        const pageRes = await fetch(nxshaUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Referer': 'https://web.nxsha.app/'
          }
        });

        if (pageRes.ok) {
          const html = await pageRes.text();
          const m3u8Match = html.match(/(https?:\/\/[^"'\s]+\.m3u8[^"'\s]*)/i);
          if (m3u8Match && m3u8Match[1]) {
            const m3u8Url = m3u8Match[1];
            const manifestRes = await fetch(m3u8Url, {
              headers: { 'Referer': 'https://web.nxsha.app/' }
            });
            if (manifestRes.ok) {
              const manifestText = await manifestRes.text();
              const lines = manifestText.split('\n');
              lines.forEach((line) => {
                if (line.includes('#EXT-X-MEDIA:TYPE=AUDIO')) {
                  const nameMatch = line.match(/NAME="([^"]+)"/i);
                  const langMatch = line.match(/LANGUAGE="([^"]+)"/i);
                  const uriMatch = line.match(/URI="([^"]+)"/i);
                  if (uriMatch && uriMatch[1]) {
                    const audioUri = new URL(uriMatch[1], m3u8Url).href;
                    const code = langMatch ? langMatch[1].toLowerCase() : 'hi';
                    const name = nameMatch ? nameMatch[1] : code.toUpperCase();
                    if (!extractedAudioTracks.some((l) => l.code === code)) {
                      extractedAudioTracks.push({
                        code,
                        name,
                        nativeName: `${name} Real Audio Stream (.m3u8)`,
                        flag: '',
                        url: `${baseUrl}/api/stream/proxy?url=${encodeURIComponent(audioUri)}`,
                      });
                    }
                  }
                }
              });
            }
          }
        }
      } catch (e) {
        console.warn('Nxsha Language Extractor error:', e);
      }

      return NextResponse.json({
        success: true,
        tmdbId: id,
        nxshaEmbedUrl: `${nxshaUrl}?lang=hi&audio=hi`,
        extractedAudioTracks,
      });
    }

    // 17. /api/stream/sniff (Multi-Source Stream Sniffer & Master Playlist Resolver)
    if (pathStr === 'stream/sniff') {
      const id = searchParams.get('id');
      const type = searchParams.get('type') === 'tv' ? 'tv' : 'movie';
      const season = searchParams.get('season') || '1';
      const episode = searchParams.get('episode') || '1';

      if (!id) return NextResponse.json({ error: 'Missing ID' }, { status: 400 });

      const host = request.headers.get('host') || 'localhost:3000';
      const protocol = request.headers.get('x-forwarded-proto') || 'https';
      const baseUrl = `${protocol}://${host}`;

      const mediaItems: Array<{
        id: string;
        type: 'video' | 'audio' | 'subtitle';
        label: string;
        url: string;
        language?: string;
        resolution?: string;
        mimeType?: string;
      }> = [];

      try {
        const { createInternalRequestToken } = await import('@/lib/security');
        const infoRes = await fetch(`${baseUrl}/api/stream/mediaInfo?id=${id}`, {
          headers: { 'x-sn-internal': createInternalRequestToken() },
        });
        if (infoRes.ok) {
          const info = await infoRes.json();
          if (info && (info.playlist || info.file || info.stream)) {
            const masterUrl = info.playlist || info.file || info.stream;
            const proxiedMaster = `${baseUrl}/api/stream/proxy?url=${encodeURIComponent(masterUrl)}`;

            mediaItems.push({
              id: `video-master-${id}`,
              type: 'video',
              label: 'Master Stream Playlist (.m3u8)',
              url: proxiedMaster,
              resolution: '1080p',
              mimeType: 'application/x-mpegURL',
            });

            try {
              const manifestRes = await fetch(proxiedMaster);
              if (manifestRes.ok) {
                const manifestText = await manifestRes.text();
                const lines = manifestText.split('\n');

                lines.forEach((line, idx) => {
                  const trimmed = line.trim();

                  if (trimmed.startsWith('#EXT-X-MEDIA:') && trimmed.includes('TYPE=AUDIO')) {
                    const nameMatch = trimmed.match(/NAME="([^"]+)"/i);
                    const langMatch = trimmed.match(/LANGUAGE="([^"]+)"/i);
                    const uriMatch = trimmed.match(/URI="([^"]+)"/i);

                    if (uriMatch && uriMatch[1]) {
                      const fullAudioUrl = new URL(uriMatch[1], masterUrl).href;
                      const lang = langMatch ? langMatch[1] : 'hi';
                      const label = nameMatch ? nameMatch[1] : `Audio (${lang.toUpperCase()})`;
                      mediaItems.push({
                        id: `audio-${lang}-${idx}`,
                        type: 'audio',
                        label: label,
                        url: `${baseUrl}/api/stream/proxy?url=${encodeURIComponent(fullAudioUrl)}`,
                        language: lang,
                        mimeType: 'audio/aac',
                      });
                    }
                  }

                  if (trimmed.startsWith('#EXT-X-STREAM-INF:')) {
                    const resMatch = trimmed.match(/RESOLUTION=(\d+x\d+)/i);
                    const resLabel = resMatch ? `${resMatch[1].split('x')[1]}p` : 'HD';
                    const nextLine = lines[idx + 1]?.trim();

                    if (nextLine && !nextLine.startsWith('#')) {
                      const variantUrl = nextLine.startsWith('http') ? nextLine : new URL(nextLine, masterUrl).href;
                      mediaItems.push({
                        id: `video-${resLabel}-${idx}`,
                        type: 'video',
                        label: `Stream Variant (${resLabel})`,
                        url: `${baseUrl}/api/stream/proxy?url=${encodeURIComponent(variantUrl)}`,
                        resolution: resLabel,
                        mimeType: 'application/x-mpegURL',
                      });
                    }
                  }
                });
              }
            } catch (e) {}
          }

          if (Array.isArray(info?.subtitles)) {
            info.subtitles.forEach((sub: any, idx: number) => {
              if (sub.url || sub.file) {
                const subUrl = sub.url || sub.file;
                mediaItems.push({
                  id: `sub-${idx}`,
                  type: 'subtitle',
                  label: `Subtitles (${sub.label || sub.language || 'en'})`,
                  url: subUrl.startsWith('http') ? `${baseUrl}/api/stream/proxy?url=${encodeURIComponent(subUrl)}` : subUrl,
                  language: sub.language || 'en',
                  mimeType: 'text/vtt',
                });
              }
            });
          }
        }
      } catch (e) {
        console.warn('Sniffer Endpoint error:', e);
      }

      return NextResponse.json({ success: true, tmdbId: id, mediaItems });
    }

    // 18. /api/stream/auto-resolve (Resolve direct HLS streams via inline providers)
    if (pathStr === 'stream/auto-resolve') {
      const id = searchParams.get('id');
      const type = searchParams.get('type') === 'tv' ? 'tv' : 'movie';
      const season = searchParams.get('season') || '1';
      const episode = searchParams.get('episode') || '1';

      if (!id) return NextResponse.json({ error: 'Missing ID' }, { status: 400 });

      const currentUrl = new URL(request.url);

      // Try the external TMDB Embed API first if configured
      try {
        const embedApiUrl = process.env.TMDB_EMBED_API_URL || process.env.NEXT_PUBLIC_BACKEND_URL || (process.env.NODE_ENV === 'development' ? 'http://localhost:8787' : '');
        if (embedApiUrl) {
          const streamType = type === 'tv' ? 'series' : 'movie';
          const query = new URLSearchParams({ season, episode });
          const streamsResponse = await fetch(`${embedApiUrl}/api/streams/${streamType}/${encodeURIComponent(id)}?${query}`);

          if (streamsResponse.ok) {
            const payload = await streamsResponse.json();
            const streams = Array.isArray(payload?.streams) ? payload.streams : [];
            const directStreams = streams.filter((stream: any) => {
              const url = typeof stream?.url === 'string' ? stream.url : '';
              return /^https?:\/\//i.test(url)
                && !/\/embed(?:\/|\?|$)/i.test(url)
                && (/\.m3u8(?:\?|$)/i.test(url) || /\.(?:mp4|webm)(?:\?|$)/i.test(url) || /^(?:hls|mp4|webm)$/i.test(stream?.type || '') || stream?.requestHeaders || stream?.headers);
            });
            const selected = directStreams.find((stream: any) => /\.m3u8(?:\?|$)/i.test(stream.url)) || directStreams[0];

            if (selected?.url) {
              const sources = directStreams.map((source: any, index: number) => {
                const mediaType = /\.m3u8(?:\?|$)/i.test(source.url) || /^(?:hls|m3u8)$/i.test(source.type || '') ? 'hls'
                  : /\.webm(?:\?|$)/i.test(source.url) || source.type === 'webm' ? 'webm' : 'mp4';
                const proxyParams = new URLSearchParams({
                  url: source.url,
                  headers: JSON.stringify(source.headers || source.requestHeaders || {}),
                });
                if (mediaType === 'hls') proxyParams.set('manifest', '1');
                return {
                  id: `${source.provider || source.name || 'source'}-${index}`,
                  provider: source.provider || source.name || 'TMDB Embed API',
                  quality: source.quality || source.resolution || null,
                  streamType: mediaType,
                  streamUrl: `${currentUrl.origin}/api/stream/proxy?${proxyParams.toString()}`,
                };
              });
              const selectedSource = sources[directStreams.indexOf(selected)] || sources[0];
              return NextResponse.json({
                success: true,
                tmdbId: id,
                ...selectedSource,
                sources,
              });
            }
          }
        }
      } catch (e) {
        console.warn('Embed API resolve error:', e);
      }

      // Fallback: resolve via inline providers (Videasy, VidLink, VixSrc, AutoEmbed)
      try {
        const { resolveAllStreams } = await import('../../../lib/providers/index');
        const resolved = await resolveAllStreams(id, type, season, episode);

        if (resolved.length > 0) {
          const sources = resolved.map((stream, index) => {
            const proxyParams = new URLSearchParams({
              url: stream.url,
              headers: JSON.stringify(stream.headers || {}),
            });
            if (stream.type === 'hls') proxyParams.set('manifest', '1');
            return {
              id: stream.id || `provider-${index}`,
              provider: stream.provider,
              quality: stream.quality || null,
              streamType: stream.type,
              streamUrl: `${currentUrl.origin}/api/stream/proxy?${proxyParams.toString()}`,
            };
          });

          return NextResponse.json({
            success: true,
            tmdbId: id,
            ...sources[0],
            sources,
          });
        }
      } catch (e) {
        console.warn('Inline provider resolve error:', e);
      }

      // All providers failed — return empty so UI can fall back to iframe mode
      return NextResponse.json({
        success: false,
        tmdbId: id,
        sources: [],
        message: 'No direct HLS streams could be resolved. Try iframe mode.',
      }, {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          Pragma: 'no-cache',
          Expires: '0',
        }
      });
    }

    return NextResponse.json({ error: 'Endpoint not found' }, { status: 404 });
  } catch (error: any) {
    console.error('API Error:', error.message);
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  try {
    const { path } = await context.params;
    const pathStr = path.join('/');

    if (pathStr === 'stream/getStream') {
      const body = await request.json();
      const { file, key } = body;
      if (!file || !key) {
        return NextResponse.json({ error: 'Missing file or key' }, { status: 400 });
      }

      let data;
      try {
        const res = await fetch('https://autoembed.cc/api/v1/getStream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ file, key })
        });
        data = await res.json();
      } catch {
        const res = await fetch('https://autoembed.co/api/v1/getStream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ file, key })
        });
        data = await res.json();
      }
      return NextResponse.json(data);
    }

    return NextResponse.json({ error: 'Endpoint not found' }, { status: 404 });
  } catch (error: any) {
    console.error('API Error:', error.message);
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}
