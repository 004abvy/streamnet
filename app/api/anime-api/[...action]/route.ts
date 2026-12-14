import { NextRequest, NextResponse } from 'next/server';
import {
  fetchInProcessEpisodesInfo,
  resolveInProcessWatch,
  resolveWatchActionPath,
  type InProcessProviderName,
} from '@/lib/animeProviders';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 30;

const ANIVEXA_URL = process.env.NEXT_PUBLIC_ANIVEXA_URL || 'http://localhost:4000';

const ANIME_META_CACHE_MAX = 300;
const SEASONS_CACHE_TTL = 30 * 60 * 1000;
const EPISODES_CACHE_TTL = 15 * 60 * 1000;
const animeMetaCache = new Map<string, { timestamp: number; ttl: number; data: any }>();

function getAnimeMetaCache(key: string) {
  const entry = animeMetaCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > entry.ttl) {
    animeMetaCache.delete(key);
    return null;
  }
  animeMetaCache.delete(key);
  animeMetaCache.set(key, entry);
  return entry.data;
}

function setAnimeMetaCache(key: string, data: any, ttl: number) {
  if (animeMetaCache.size >= ANIME_META_CACHE_MAX) {
    const oldestKey = animeMetaCache.keys().next().value;
    if (oldestKey) animeMetaCache.delete(oldestKey);
  }
  animeMetaCache.set(key, { timestamp: Date.now(), ttl, data });
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ action: string[] }> }
) {
  try {
    const { action } = await context.params;
    const { searchParams } = new URL(request.url);
    const endpoint = action?.join('/') || '';

    // 1. /search?query=...
    if (endpoint === 'search') {
      const query = searchParams.get('query') || '';
      if (!query) {
        return NextResponse.json([]);
      }

      // Query AniList GraphQL for rich MAL IDs and episode info
      const anilistQuery = `
        query ($search: String) {
          Page(page: 1, perPage: 10) {
            media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
              id
              idMal
              title {
                romaji
                english
                native
              }
              episodes
              coverImage {
                large
              }
            }
          }
        }
      `;

      try {
        const aniRes = await fetch('https://graphql.anilist.co', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: anilistQuery, variables: { search: query } }),
          signal: AbortSignal.timeout(6000),
        });

        if (aniRes.ok) {
          const aniData = await aniRes.json();
          const mediaList = aniData.data?.Page?.media || [];
          const results = mediaList.map((m: any) => ({
            id: m.idMal || m.id,
            anilistId: m.id,
            title: m.title.english || m.title.romaji || m.title.native,
            episodes_sub: m.episodes || 12,
            episodes_dub: m.episodes || 12,
            image: m.coverImage?.large,
          }));

          return NextResponse.json(results, {
            headers: { 'Access-Control-Allow-Origin': '*' },
          });
        }
      } catch (e) {
        console.warn('[anime-api] AniList search failed:', e);
      }

      return NextResponse.json([]);
    }

    // 1b. /search-info?search=...
    if (endpoint === 'search-info') {
      const search = searchParams.get('search') || '';
      if (!search) {
        return NextResponse.json({ data: { Media: null } });
      }

      const query = `
        query ($search: String) {
          Media (search: $search, type: ANIME) {
            id
            title { romaji english native }
            bannerImage
            coverImage { extraLarge large medium color }
            episodes
            relations {
              edges {
                relationType
                node {
                  id
                  title { romaji english native }
                  type
                  format
                  episodes
                  seasonYear
                  coverImage { extraLarge large medium }
                }
              }
            }
          }
        }
      `;

      try {
        const aniRes = await fetch('https://graphql.anilist.co', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query, variables: { search } }),
          signal: AbortSignal.timeout(8000),
        });

        if (aniRes.ok) {
          const data = await aniRes.json();
          return NextResponse.json(data, {
            headers: { 'Access-Control-Allow-Origin': '*' },
          });
        }
      } catch (e) {
        console.warn('[anime-api] search-info failed:', e);
      }

      return NextResponse.json({ data: { Media: null } });
    }

    // 1b-2. /media/<anilistId>
    if (endpoint.startsWith('media/')) {
      const mediaId = Number(endpoint.replace('media/', ''));
      if (!mediaId || Number.isNaN(mediaId)) {
        return NextResponse.json({ error: 'Invalid AniList ID' }, { status: 400 });
      }

      const mediaCacheKey = `media:${mediaId}`;
      const cachedMedia = getAnimeMetaCache(mediaCacheKey);
      if (cachedMedia) {
        return NextResponse.json(cachedMedia, {
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'public, s-maxage=1800, stale-while-revalidate=3600',
          },
        });
      }

      const query = `
        query ($id: Int) {
          Media (id: $id, type: ANIME) {
            id
            title { romaji english native }
            description(asHtml: false)
            bannerImage
            coverImage { extraLarge large medium color }
            episodes
            duration
            format
            status
            season
            seasonYear
            startDate { year month day }
            averageScore
            genres
            isAdult
            trailer { id site }
            studios(isMain: true) {
              nodes { name }
            }
            characters(sort: ROLE, perPage: 6) {
              edges {
                role
                node {
                  id
                  name { full }
                  image { large medium }
                }
                voiceActors(language: JAPANESE) {
                  id
                  name { full }
                  image { large medium }
                }
              }
            }
            relations {
              edges {
                relationType
                node {
                  id
                  title { romaji english native }
                  type
                  format
                  episodes
                  seasonYear
                  averageScore
                  isAdult
                  coverImage { extraLarge large }
                }
              }
            }
            recommendations(sort: RATING_DESC, perPage: 8) {
              nodes {
                mediaRecommendation {
                  id
                  title { romaji english native }
                  format
                  episodes
                  seasonYear
                  averageScore
                  isAdult
                  coverImage { extraLarge large }
                }
              }
            }
          }
        }
      `;

      try {
        const aniRes = await fetch('https://graphql.anilist.co', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query, variables: { id: mediaId } }),
          signal: AbortSignal.timeout(8000),
        });
        if (aniRes.ok) {
          const data = await aniRes.json();
          if (data?.data?.Media) {
            setAnimeMetaCache(mediaCacheKey, data, SEASONS_CACHE_TTL);
          }
          return NextResponse.json(data, {
            headers: {
              'Access-Control-Allow-Origin': '*',
              'Cache-Control': 'public, s-maxage=1800, stale-while-revalidate=3600',
            },
          });
        }
      } catch (e) {
        console.warn('[anime-api] media lookup failed:', e);
      }

      return NextResponse.json({ data: { Media: null } });
    }

    // 1b-3. /seasons?anilistId=...&search=...
    if (endpoint === 'seasons') {
      const anilistIdParam = Number(searchParams.get('anilistId') || '0');
      const searchParam = searchParams.get('search') || '';
      if (!anilistIdParam && !searchParam) {
        return NextResponse.json({ seasons: [] });
      }

      const seasonCacheKey = `seasons:${anilistIdParam || 0}:${searchParam.toLowerCase().trim()}`;
      const cachedSeasons = getAnimeMetaCache(seasonCacheKey);
      if (cachedSeasons) {
        return NextResponse.json(
          { seasons: cachedSeasons },
          {
            headers: {
              'Access-Control-Allow-Origin': '*',
              'Cache-Control': 'public, s-maxage=1800, stale-while-revalidate=3600',
            },
          }
        );
      }

      const seasonNodeQuery = `
        query ($id: Int, $search: String) {
          Media(id: $id, search: $search, type: ANIME) {
            id
            title { english romaji native }
            episodes
            format
            nextAiringEpisode { episode }
            coverImage { extraLarge large }
            relations {
              edges {
                relationType
                node {
                  id
                  type
                  format
                }
              }
            }
          }
        }
      `;

      const fetchNode = async (vars: { id?: number; search?: string }) => {
        try {
          const r = await fetch('https://graphql.anilist.co', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: seasonNodeQuery, variables: vars }),
            signal: AbortSignal.timeout(5000),
          });
          if (r.ok) {
            const j = await r.json();
            return j?.data?.Media || null;
          }
        } catch {}
        return null;
      };

      let startNode = anilistIdParam
        ? await fetchNode({ id: anilistIdParam })
        : await fetchNode({ search: searchParam });

      if (!startNode) {
        return NextResponse.json({ seasons: [] });
      }

      const isSeriesFormat = (fmt?: string) => {
        if (startNode.format === 'TV' || startNode.format === 'TV_SHORT') {
          return fmt === 'TV' || fmt === 'TV_SHORT';
        }
        return fmt === 'TV' || fmt === 'TV_SHORT' || fmt === 'ONA' || fmt === 'OVA';
      };

      // Walk backwards via PREQUEL to find Season 1
      const visitedBack = new Set<number>([startNode.id]);
      let rootNode = startNode;
      for (let i = 0; i < 6; i++) {
        const prequelEdge = rootNode?.relations?.edges?.find(
          (e: any) =>
            e?.relationType === 'PREQUEL' &&
            e?.node?.type === 'ANIME' &&
            isSeriesFormat(e?.node?.format)
        );
        const prevId = prequelEdge?.node?.id;
        if (!prevId || visitedBack.has(prevId)) break;
        visitedBack.add(prevId);
        const prevNode = await fetchNode({ id: prevId });
        if (!prevNode) break;
        rootNode = prevNode;
      }

      // Walk forwards via SEQUEL to collect all AniList seasons/parts
      const chain: any[] = [rootNode];
      const visitedFwd = new Set<number>([rootNode.id]);
      let curr = rootNode;
      for (let i = 0; i < 10; i++) {
        const sequelEdge = curr?.relations?.edges?.find(
          (e: any) =>
            e?.relationType === 'SEQUEL' &&
            e?.node?.type === 'ANIME' &&
            isSeriesFormat(e?.node?.format)
        );
        const nextId = sequelEdge?.node?.id;
        if (!nextId || visitedFwd.has(nextId)) break;
        visitedFwd.add(nextId);
        const nextNode = await fetchNode({ id: nextId });
        if (!nextNode) break;
        chain.push(nextNode);
        curr = nextNode;
      }

      const seasons = chain.map((m, idx) => {
        const airedCount = m?.nextAiringEpisode?.episode
          ? Math.max(1, Number(m.nextAiringEpisode.episode) - 1)
          : 0;
        const epCount = Number(m?.episodes || airedCount || 0);
        return {
          season_number: idx + 1,
          anilistId: m.id,
          name: m?.title?.english || m?.title?.romaji || m?.title?.native || `Season ${idx + 1}`,
          episode_count: epCount,
          poster_path: m?.coverImage?.extraLarge || m?.coverImage?.large || undefined,
        };
      });

      if (seasons.length > 0) {
        setAnimeMetaCache(seasonCacheKey, seasons, SEASONS_CACHE_TTL);
        if (startNode?.id) {
          setAnimeMetaCache(`seasons:${startNode.id}:`, seasons, SEASONS_CACHE_TTL);
        }
      }

      return NextResponse.json(
        { seasons },
        {
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'public, s-maxage=1800, stale-while-revalidate=3600',
          },
        }
      );
    }

    // 1b-4. /anilist-episodes/<anilistId>
    if (endpoint.startsWith('anilist-episodes/')) {
      const mediaId = Number(endpoint.replace('anilist-episodes/', ''));
      if (!mediaId || Number.isNaN(mediaId)) {
        return NextResponse.json({ episodes: [] }, { status: 400 });
      }

      const epCacheKey = `ep:${mediaId}`;
      const cachedEpisodes = getAnimeMetaCache(epCacheKey);
      if (cachedEpisodes) {
        return NextResponse.json(
          { episodes: cachedEpisodes },
          {
            headers: {
              'Access-Control-Allow-Origin': '*',
              'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=1800',
            },
          }
        );
      }

      const epQuery = `
        query ($id: Int) {
          Media(id: $id, type: ANIME) {
            id
            episodes
            nextAiringEpisode { episode }
            bannerImage
            coverImage { extraLarge large }
            streamingEpisodes { title thumbnail }
          }
        }
      `;

      const [aniData, epInfoData, aniZipData] = await Promise.all([
        fetch('https://graphql.anilist.co', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: epQuery, variables: { id: mediaId } }),
          signal: AbortSignal.timeout(5000),
        })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetchInProcessEpisodesInfo(mediaId).catch(() => null),
        fetch(`https://api.ani.zip/mappings?anilist_id=${mediaId}`, {
          signal: AbortSignal.timeout(4000),
        })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ]);

      const media = aniData?.data?.Media;
      const aniZipEps = aniZipData?.episodes || {};
      const aniZipCount = Object.keys(aniZipEps).filter((k) => /^\d+$/.test(k)).length;
      const providerMax = ['anizone', 'kaa', 'animenosub', 'reanime', 'aniwaves', 'anipm', 'anikoto'].reduce((max, p) => {
        const len = Math.max(
          epInfoData?.[p]?.episodes?.sub?.length || 0,
          epInfoData?.[p]?.episodes?.dub?.length || 0
        );
        return Math.max(max, len);
      }, 0);
      const airedCount = media?.nextAiringEpisode?.episode
        ? Math.max(1, Number(media.nextAiringEpisode.episode) - 1)
        : 0;
      const streamingEps = Array.isArray(media?.streamingEpisodes) ? media.streamingEpisodes : [];
      const knownTotal = Number(media?.episodes || 0);
      const totalCount = knownTotal > 0
        ? knownTotal
        : Math.max(providerMax, airedCount, aniZipCount, streamingEps.length, 1);
      const fallbackThumb = media?.bannerImage || media?.coverImage?.extraLarge || media?.coverImage?.large || aniZipData?.images?.find((img: any) => img.coverType === 'Fanart' || img.coverType === 'Banner')?.url || undefined;

      const episodes = Array.from({ length: totalCount }, (_, i) => {
        const epNum = i + 1;
        const zipEp = aniZipEps[String(epNum)];
        const streamEp = streamingEps[i];
        const zipTitle = zipEp?.title?.en || zipEp?.title?.['x-jat'] || zipEp?.title?.ja || '';
        const rawStreamTitle = streamEp?.title ? String(streamEp.title).replace(/^Episode\s+\d+\s*[-:–]?\s*/i, '').trim() : '';
        const overview = (zipEp?.overview || zipEp?.summary || '').replace(/\nSource:.*$/i, '').trim();
        return {
          episode_number: epNum,
          name: zipTitle || rawStreamTitle || `Episode ${epNum}`,
          still_path: zipEp?.image || streamEp?.thumbnail || fallbackThumb,
          overview,
          air_date: zipEp?.airDate || zipEp?.airdate || undefined,
          runtime: zipEp?.runtime || zipEp?.length || undefined,
          vote_average: zipEp?.rating ? Number(zipEp.rating) : undefined,
        };
      });

      if (episodes.length > 0) {
        setAnimeMetaCache(epCacheKey, episodes, EPISODES_CACHE_TTL);
      }

      return NextResponse.json(
        { episodes },
        {
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=1800',
          },
        }
      );
    }

    // 1c. /episodes-info/<mediaId>
    if (endpoint.startsWith('episodes-info/')) {
      const mediaId = endpoint.replace('episodes-info/', '');
      try {
        const inProc = await fetchInProcessEpisodesInfo(mediaId);
        if (inProc && Object.keys(inProc).length > 0) {
          return NextResponse.json(inProc, {
            headers: { 'Access-Control-Allow-Origin': '*' },
          });
        }
      } catch (e) {
        console.warn('[anime-api] episodes-info in-process failed:', e);
      }
      if (process.env.NEXT_PUBLIC_ANIVEXA_URL) {
        try {
          const anivexaRes = await fetch(
            `${ANIVEXA_URL}/episodes/reanime/aniwaves/anipm/${mediaId}`,
            { signal: AbortSignal.timeout(8000) }
          );
          if (anivexaRes.ok) {
            const data = await anivexaRes.json();
            return NextResponse.json(data, {
              headers: { 'Access-Control-Allow-Origin': '*' },
            });
          }
        } catch {}
      }
      return NextResponse.json({ error: 'Failed to fetch episodes' }, { status: 500 });
    }

    // 1d. /stream-info/<episodeId>
    if (endpoint.startsWith('stream-info/')) {
      const epId = endpoint.replace('stream-info/', '');
      let data: any = await resolveWatchActionPath(epId).catch(() => null);

      if (!data && process.env.NEXT_PUBLIC_ANIVEXA_URL) {
        try {
          const anivexaRes = await fetch(`${ANIVEXA_URL}/${epId}`, {
            signal: AbortSignal.timeout(8000),
          });
          if (anivexaRes.ok) {
            data = await anivexaRes.json();
          }
        } catch {}
      }

      if (data) {
        return NextResponse.json(data, {
          headers: { 'Access-Control-Allow-Origin': '*' },
        });
      }
      return NextResponse.json({ error: 'Failed to fetch stream' }, { status: 500 });
    }

    // 1e. /animetsu?server=bee|kite|ree|wave|cloud|aniwatch&anilistId=...&ep=...&audio=sub|dub
    // 1e-check. /check-servers?anilistId=...&ep=...&audio=sub|dub&title=...&season=...
    if (endpoint === 'animetsu' || endpoint === 'check-servers') {
      const anilistId = searchParams.get('anilistId') || '';
      const ep = searchParams.get('ep') || '1';
      const season = Math.max(1, parseInt(searchParams.get('season') || '1', 10) || 1);
      const animeTitleParam = searchParams.get('title') || '';
      const audio = searchParams.get('audio') === 'dub' ? 'dub' : 'sub';

      if (!anilistId && !animeTitleParam) {
        return NextResponse.json({ error: 'Missing anilistId or title' }, { status: 400 });
      }

      const animetsuHeaders = {
        Origin: 'https://animetsu.site',
        Referer: 'https://animetsu.site/',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
      };

      const workerBaseUrl = process.env.NEXT_PUBLIC_PROXY_URL || 'https://rapid-shadow-7122.abvy7661.workers.dev';

      const fetchWithWorkerFallback = async (
        targetUrl: string,
        headers: Record<string, string>,
        timeoutMs = 7000
      ): Promise<Response | null> => {
        const directPromise = fetch(targetUrl, {
          headers,
          signal: AbortSignal.timeout(timeoutMs),
        }).then((r) => (r.ok ? r : Promise.reject(new Error(`HTTP ${r.status}`))));

        const workerUrl = `${workerBaseUrl}?url=${encodeURIComponent(targetUrl)}&headers=${encodeURIComponent(JSON.stringify(headers))}`;
        const workerPromise = fetch(workerUrl, {
          signal: AbortSignal.timeout(timeoutMs),
        }).then((r) => (r.ok ? r : Promise.reject(new Error(`Worker HTTP ${r.status}`))));

        try {
          return await Promise.any([directPromise, workerPromise]);
        } catch {
          return null;
        }
      };

      const resolveWithCascade = async (
        srv: string,
        candidates: { provider: InProcessProviderName; altIndex?: number }[]
      ): Promise<{ status: number; data: any }> => {
        for (const { provider, altIndex = 0 } of candidates) {
          const res = await resolveInProcessWatch(provider, anilistId, audio, ep, altIndex);
          if (res && (res.stream_url || (res.embeds && res.embeds.length > 0))) {
            return {
              status: 200,
              data: {
                server: srv,
                provider: res.provider,
                anilistId: Number(anilistId),
                ep: Number(ep),
                audio,
                ...(res.stream_url ? { stream_url: res.stream_url } : {}),
                ...(res.headers ? { headers: res.headers } : {}),
                streams: res.streams,
                subtitles: res.subtitles,
                ...(res.embeds ? { embeds: res.embeds } : {}),
              },
            };
          }
        }
        return { status: 404, data: { error: `No working stream found for ${srv}` } };
      };

      const resolveAnimetsuServer = async (srv: string): Promise<{ status: number; data: any }> => {
        if (srv === 'bee') {
          return resolveWithCascade(srv, [
            { provider: 'anizone' },
            { provider: 'kaa' },
            { provider: 'animenosub' },
          ]);
        }
        if (srv === 'ree') {
          return resolveWithCascade(srv, [
            { provider: 'kaa' },
            { provider: 'anizone' },
            { provider: 'animenosub' },
          ]);
        }
        if (srv === 'wave') {
          return resolveWithCascade(srv, [
            { provider: 'animenosub' },
            { provider: 'kaa' },
            { provider: 'anizone' },
          ]);
        }
        if (srv === 'kite') {
          return resolveWithCascade(srv, [
            { provider: 'kaa', altIndex: 1 },
            { provider: 'animenosub', altIndex: 1 },
            { provider: 'anizone' },
            { provider: 'kaa' },
            { provider: 'animenosub' },
          ]);
        }
        if (srv === 'cloud') {
          const flixTargetUrl = `https://reanime.to/api/flix/${encodeURIComponent(anilistId)}/${ep}`;
          let flixData: any = null;
          try {
            const r = await fetch(flixTargetUrl, {
              headers: { 'User-Agent': animetsuHeaders['User-Agent'] },
              signal: AbortSignal.timeout(7000),
            });
            if (r.ok) flixData = await r.json();
          } catch {}
          if (!flixData?.servers?.length) {
            try {
              const r = await fetch(`https://anivexa-proxy.apiplay.workers.dev/?url=${encodeURIComponent(flixTargetUrl)}`, {
                signal: AbortSignal.timeout(7000),
              });
              if (r.ok) flixData = await r.json();
            } catch {}
          }
          const flixServers = Array.isArray(flixData?.servers) ? flixData.servers : [];
          const matchedFlixServer =
            flixServers.find((s: any) => s?.dataType === audio && (s?.dataLink || s?.embed || s?.url)) ||
            flixServers.find((s: any) => s?.dataLink || s?.embed || s?.url);
          const embedUrl =
            matchedFlixServer?.dataLink ||
            matchedFlixServer?.embed ||
            matchedFlixServer?.url ||
            flixData?.embed;
          if (embedUrl) {
            return {
              status: 200,
              data: {
                server: srv,
                embeds: [{ url: embedUrl, name: 'cloud' }],
              },
            };
          }
          const meta = await fetchAnimetsuJson(`watch/reanime/${encodeURIComponent(anilistId)}/${audio}/reanime-${ep}`, 6000);
          const fallbackEmbed = meta?.streams?.[0]?.embed || meta?.embeds?.[0]?.url;
          if (fallbackEmbed) {
            return {
              status: 200,
              data: {
                server: srv,
                embeds: [{ url: fallbackEmbed, name: 'cloud' }],
              },
            };
          }
          return { status: 404, data: { error: 'No cloud embed found' } };
        }
        if (srv === 'aniwatch') {
          let titleForAniwatch = animeTitleParam;
          if (!titleForAniwatch && anilistId) {
            try {
              const aniRes = await fetch('https://graphql.anilist.co', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  query: 'query ($id: Int) { Media(id: $id, type: ANIME) { title { english romaji } } }',
                  variables: { id: Number(anilistId) },
                }),
                signal: AbortSignal.timeout(4000),
              });
              if (aniRes.ok) {
                const aniJson = await aniRes.json();
                const t = aniJson?.data?.Media?.title;
                titleForAniwatch = t?.english || t?.romaji || '';
              }
            } catch {}
          }

          if (!titleForAniwatch) {
            return { status: 404, data: { error: 'Missing anime title for aniwatch' } };
          }

          const toSlug = (s: string) =>
            s
              .toLowerCase()
              .replace(/['’]/g, '')
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-+|-+$/g, '');

          const baseSlug = toSlug(titleForAniwatch);
          const slugCandidates = season > 1 && !baseSlug.includes(`season-${season}`)
            ? [`${baseSlug}-season-${season}`, baseSlug]
            : [baseSlug];

          const fetchAniwatchHtml = async (targetUrl: string) => {
            try {
              const r = await fetchWithWorkerFallback(
                targetUrl,
                { 'User-Agent': animetsuHeaders['User-Agent'], Referer: 'https://aniwatch.co.at/' },
                4500
              );
              if (r) return await r.text();
            } catch {}
            return '';
          };

          const parseServerItems = (html: string) => {
            const items: { audio: string; server: string; url: string }[] = [];
            const regex = /data-type="(sub|dub|raw)"\s+data-server-name="([^"]+)"\s+data-hash="([^"]+)"/g;
            let m: RegExpExecArray | null;
            while ((m = regex.exec(html)) !== null) {
              try {
                const decoded = Buffer.from(m[3], 'base64').toString('utf8').trim();
                if (decoded.startsWith('http')) {
                  items.push({ audio: m[1], server: m[2], url: decoded });
                }
              } catch {}
            }
            return items;
          };

          let serverItems: { audio: string; server: string; url: string }[] = [];
          for (const slug of slugCandidates) {
            const pair = [
              `https://aniwatch.co.at/${slug}-episode-${ep}-english-sub/`,
              `https://aniwatch.co.at/${slug}-episode-${ep}-english-subbed/`,
            ];
            const pages = await Promise.all(pair.map((u) => fetchAniwatchHtml(u)));
            for (const html of pages) {
              if (!html) continue;
              const parsed = parseServerItems(html);
              if (parsed.length > 0) {
                serverItems = parsed;
                break;
              }
            }
            if (serverItems.length > 0) break;
          }

          // Search fallback if direct slug URLs didn't match
          if (serverItems.length === 0) {
            const searchHtml = await fetchAniwatchHtml(
              `https://aniwatch.co.at/?s=${encodeURIComponent(season > 1 ? `${titleForAniwatch} Season ${season}` : titleForAniwatch)}`
            );
            if (searchHtml) {
              const epRegex = new RegExp(`href="(https://aniwatch\\.co\\.at/[^"]*episode-${ep}-[^"]*)"`, 'gi');
              const epMatches = [...new Set([...searchHtml.matchAll(epRegex)].map((x) => x[1]))].slice(0, 3);
              for (const epLink of epMatches) {
                const html = await fetchAniwatchHtml(epLink);
                const parsed = parseServerItems(html);
                if (parsed.length > 0) {
                  serverItems = parsed;
                  break;
                }
              }
            }
          }

          if (serverItems.length === 0) {
            return { status: 404, data: { error: 'No aniwatch stream found' } };
          }

          const chosen =
            serverItems.find((s) => s.audio === audio) ||
            serverItems.find((s) => s.audio === 'sub') ||
            serverItems[0];

          if (chosen.url.includes('my.1anime.site/play/')) {
            try {
              const playerRes = await fetchWithWorkerFallback(
                chosen.url,
                { 'User-Agent': animetsuHeaders['User-Agent'], Referer: 'https://aniwatch.co.at/' },
                6000
              );
              const playerHtml = playerRes ? await playerRes.text() : '';
              const srcMatch = playerHtml.match(/<source\s+src="([^"]+)"/i);
              if (srcMatch?.[1]) {
                let finalVideoUrl = srcMatch[1];
                if (endpoint !== 'check-servers') {
                  try {
                    const headRes = await fetch(finalVideoUrl, {
                      method: 'HEAD',
                      headers: { 'User-Agent': animetsuHeaders['User-Agent'], Referer: chosen.url },
                      signal: AbortSignal.timeout(2500),
                    });
                    if (headRes.ok && headRes.url) {
                      finalVideoUrl = headRes.url;
                    }
                  } catch {}
                }
                return {
                  status: 200,
                  data: {
                    server: srv,
                    stream_url: finalVideoUrl,
                    headers: { Referer: chosen.url, 'User-Agent': animetsuHeaders['User-Agent'] },
                    embeds: [{ url: chosen.url, name: chosen.server || 'aniwatch' }],
                  },
                };
              }
            } catch {}
          }

          return {
            status: 200,
            data: {
              server: srv,
              embeds: [{ url: chosen.url, name: chosen.server || 'aniwatch' }],
            },
          };
        }
        return { status: 400, data: { error: 'Unknown server' } };
      };

      if (endpoint === 'check-servers') {
        const allServers = ['bee', 'kite', 'ree', 'wave', 'cloud', 'aniwatch'] as const;
        const checks = await Promise.allSettled(
          allServers.map(async (srv) => {
            const resolved = await resolveAnimetsuServer(srv);
            if (resolved.status !== 200 || !resolved.data) return { srv, ok: false };
            if (Array.isArray(resolved.data.embeds) && resolved.data.embeds.length > 0 && resolved.data.embeds[0]?.url) {
              return { srv, ok: true };
            }
            const targetUrl = resolved.data.stream_url;
            if (!targetUrl) return { srv, ok: false };
            try {
              const probeRes = await fetchWithWorkerFallback(
                targetUrl,
                resolved.data.headers || animetsuHeaders,
                6000
              );
              if (!probeRes) return { srv, ok: false };
              const snippet = (await probeRes.text()).trimStart().slice(0, 120).toLowerCase();
              const looksLikeErrorHtml = snippet.startsWith('<!doctype') || snippet.startsWith('<html');
              return { srv, ok: !looksLikeErrorHtml };
            } catch {
              return { srv, ok: false };
            }
          })
        );

        const results: Record<string, boolean> = {};
        const working: string[] = [];
        for (const c of checks) {
          if (c.status === 'fulfilled') {
            results[c.value.srv] = c.value.ok;
            if (c.value.ok) working.push(c.value.srv);
          }
        }
        return NextResponse.json({ working, results }, { headers: { 'Access-Control-Allow-Origin': '*' } });
      }

      const server = (searchParams.get('server') || 'bee').toLowerCase();
      const resolved = await resolveAnimetsuServer(server);
      const httpStatus = resolved.status === 404 ? 200 : resolved.status;
      return NextResponse.json(
        resolved.status === 404 ? { server, available: false, ...resolved.data } : resolved.data,
        {
          status: httpStatus,
          headers: { 'Access-Control-Allow-Origin': '*' },
        }
      );
    }

    // 2. /episodes/<show_id>?mode=sub|dub
    if (endpoint.startsWith('episodes/')) {
      const showId = endpoint.split('/')[1];
      const mode = searchParams.get('mode') || 'sub';

      try {
        const anivexaRes = await fetch(
          `${ANIVEXA_URL}/episodes/reanime/aniwaves/anipm/${showId}`,
          { signal: AbortSignal.timeout(8000) }
        );

        if (anivexaRes.ok) {
          const data = await anivexaRes.json();
          const providers = ['reanime', 'aniwaves', 'anipm', 'anikoto'];
          let epList: number[] = [];

          for (const p of providers) {
            if (data[p]?.episodes?.[mode]?.length > 0) {
              epList = data[p].episodes[mode].map((ep: any) => ep.number || 1);
              break;
            }
          }

          if (epList.length > 0) {
            return NextResponse.json({
              mode,
              episodes: epList,
            }, {
              headers: { 'Access-Control-Allow-Origin': '*' },
            });
          }
        }
      } catch (e) {
        console.warn('[anime-api] Episodes fetch failed:', e);
      }

      return NextResponse.json({ mode, episodes: [] });
    }

    // 3. /episode_url?show_id=...&ep_no=...&mode=sub|dub&quality=best
    if (endpoint === 'episode_url') {
      const showId = searchParams.get('show_id') || '';
      const epNo = searchParams.get('ep_no') || '1';
      const mode = searchParams.get('mode') || 'sub';

      try {
        const anivexaRes = await fetch(
          `${ANIVEXA_URL}/episodes/reanime/aniwaves/anipm/${showId}`,
          { signal: AbortSignal.timeout(8000) }
        );

        if (anivexaRes.ok) {
          const epData = await anivexaRes.json();
          const providers = ['reanime', 'aniwaves', 'anipm', 'anikoto'];
          let chosenEpId: string | null = null;

          for (const p of providers) {
            const eps = epData[p]?.episodes?.[mode];
            if (eps && Array.isArray(eps)) {
              const matched = eps.find((e: any) => String(e.number) === String(epNo));
              if (matched) {
                chosenEpId = matched.id;
                break;
              }
            }
          }

          if (chosenEpId) {
            const streamRes = await fetch(`${ANIVEXA_URL}/${chosenEpId}`, {
              signal: AbortSignal.timeout(8000),
            });
            if (streamRes.ok) {
              const streamData = await streamRes.json();
              const directHls =
                streamData.stream_url ||
                streamData.streams?.find(
                  (s: any) => s.type === 'hls' || s.url?.includes('.m3u8')
                )?.url;

              const referer =
                streamData.headers?.Referer ||
                streamData.streams?.find((s: any) => s.url === directHls)?.referer ||
                '';

              const subtitles = [
                ...(streamData.subtitles || []),
                ...(streamData.captions || []),
              ];

              return NextResponse.json({
                episode_url: directHls || streamData.embeds?.[0]?.url || '',
                mode,
                referer,
                subtitles: subtitles.map((sub: any) => ({
                  url: sub.url,
                  label: sub.label || sub.name || 'English',
                  language: sub.srclang || sub.language || 'en',
                  default: sub.default ?? true,
                })),
              }, {
                headers: { 'Access-Control-Allow-Origin': '*' },
              });
            }
          }
        }
      } catch (e) {
        console.warn('[anime-api] Episode URL error:', e);
      }

      return NextResponse.json({ error: 'Failed to retrieve episode stream URL' }, { status: 500 });
    }

    // 1f. /rapidapi/top, /rapidapi/search?name=..., /rapidapi/random
    if (endpoint.startsWith('rapidapi/')) {
      const subEndpoint = endpoint.replace('rapidapi/', '');
      const rapidKey = process.env.RAPIDAPI_KEY || '0bb4717a40msh320fc1767ac3b57p15b2c2jsn8ebc3ba3f431';
      const rapidHost = process.env.RAPIDAPI_CRUNCHYROLL_HOST || 'crunchyroll-top-anime-api-by-apirobots.p.rapidapi.com';

      let targetPath = '/v1/crunchyroll-top';
      const page = searchParams.get('page');
      const name = searchParams.get('name') || searchParams.get('query');

      if (subEndpoint === 'random') {
        targetPath = '/v1/crunchyroll-top/random';
      } else {
        const queryParams = new URLSearchParams();
        if (page) queryParams.set('page', page);
        if (name) queryParams.set('name', name);
        const qs = queryParams.toString();
        if (qs) targetPath += `?${qs}`;
      }

      try {
        const res = await fetch(`https://${rapidHost}${targetPath}`, {
          method: 'GET',
          headers: {
            'x-rapidapi-key': rapidKey,
            'x-rapidapi-host': rapidHost,
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': '*/*',
          },
          signal: AbortSignal.timeout(10000),
        });

        if (res.ok) {
          const data = await res.json();
          return NextResponse.json(data, {
            headers: {
              'Access-Control-Allow-Origin': '*',
              'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
            },
          });
        }
        return NextResponse.json({ error: `RapidAPI returned status ${res.status}` }, { status: res.status });
      } catch (e: any) {
        console.warn('[anime-api] RapidAPI request failed:', e);
        return NextResponse.json({ error: e.message || 'RapidAPI request failed' }, { status: 500 });
      }
    }

    return NextResponse.json({ error: 'Invalid endpoint' }, { status: 404 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
