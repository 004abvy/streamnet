import { NextRequest, NextResponse } from 'next/server';
import { createInternalRequestToken } from '@/lib/security';
import { checkRateLimit, getClientIp, isSuspiciousScraper } from '@/lib/security';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export interface UnifiedAudioTrack {
  id: string;
  language: string;
  label: string;
  badge: string;
  url: string;
  rawUrl?: string;
  headers?: Record<string, string>;
  quality: string;
  isDefault?: boolean;
}

export interface UnifiedSubtitle {
  id: string;
  language: string;
  label: string;
  url: string;
  isDefault?: boolean;
}

export interface PrecheckedServer {
  id: string;
  name: string;
  provider: string;
  online: boolean;
  quality: string;
  streamUrl?: string;
  availableLanguages: string[];
}

function isThumbnailTrack(url?: string, label?: string, kind?: string): boolean {
  const u = String(url || '').toLowerCase();
  const l = String(label || '').toLowerCase();
  const k = String(kind || '').toLowerCase();
  return (
    k === 'thumbnails' ||
    k === 'thumbnail' ||
    k === 'metadata' ||
    k === 'chapters' ||
    u.includes('thumbnail') ||
    u.includes('sprite') ||
    u.includes('#xywh') ||
    u.includes('/thumbnails/') ||
    u.endsWith('.webp') ||
    u.endsWith('.jpg') ||
    u.endsWith('.jpeg') ||
    u.endsWith('.png') ||
    l.includes('thumbnail') ||
    l.includes('sprite')
  );
}

function normalizeSubtitle(rawLabel: string, rawLang: string = ''): { key: string; label: string; langCode: string } {
  const clean = rawLabel.trim();
  const lower = clean.toLowerCase();

  if (lower.includes('[cc]') || lower.includes('(cc)')) {
    return { key: 'en-cc', label: 'English [CC]', langCode: 'en' };
  }
  if (lower.includes('forced') && lower.includes('ita')) {
    return { key: 'it-forced', label: 'Italian [Forced]', langCode: 'it' };
  }
  if (lower.includes('forced')) {
    return { key: `${rawLang || 'und'}-forced`, label: clean, langCode: rawLang || 'und' };
  }
  if (lower.includes('हिन्दी') || lower.includes('hindi') || lower === 'hi') {
    return { key: 'hi', label: 'हिन्दी (Hindi)', langCode: 'hi' };
  }
  if (lower.includes('français') || lower.includes('french') || lower === 'fr') {
    return { key: 'fr', label: 'Français (French)', langCode: 'fr' };
  }
  if (lower.includes('español') || lower.includes('spanish') || lower === 'es') {
    return { key: 'es', label: 'Español (Spanish)', langCode: 'es' };
  }
  if (lower.includes('русский') || lower.includes('russian') || lower === 'ru') {
    return { key: 'ru', label: 'Русский (Russian)', langCode: 'ru' };
  }
  if (lower.includes('українська') || lower.includes('ukrain') || lower === 'uk') {
    return { key: 'uk', label: 'Українська (Ukrainian)', langCode: 'uk' };
  }
  if (lower.includes('اَلْعَرَبِيَّةُ') || lower.includes('العربية') || lower.includes('arabic') || lower === 'ar') {
    return { key: 'ar', label: 'العربية (Arabic)', langCode: 'ar' };
  }
  if (lower.includes('indonesian') || lower === 'id') {
    return { key: 'id', label: 'Indonesian', langCode: 'id' };
  }
  if (lower.includes('malay') || lower === 'ms') {
    return { key: 'ms', label: 'Malay', langCode: 'ms' };
  }
  if (lower.includes('italian') || lower.includes('italiano') || lower === 'it') {
    return { key: 'it', label: 'Italiano (Italian)', langCode: 'it' };
  }
  if (lower.includes('german') || lower.includes('deutsch') || lower === 'de') {
    return { key: 'de', label: 'Deutsch (German)', langCode: 'de' };
  }
  if (lower.includes('citadel') || lower.includes('english') || lower === 'en') {
    return { key: 'en', label: 'English', langCode: 'en' };
  }

  return { key: lower, label: clean.charAt(0).toUpperCase() + clean.slice(1), langCode: rawLang || 'en' };
}

// In-memory cache for aggregated results (TTL 60 seconds so signed stream URLs never expire)
const aggregationCache = new Map<string, { timestamp: number; data: any }>();
const CACHE_TTL = 60 * 1000;

export async function GET(request: NextRequest) {
  const userAgent = request.headers.get('user-agent') || '';
  if (isSuspiciousScraper(userAgent)) {
    return NextResponse.json(
      { error: 'Forbidden: Automated scraper blocked' },
      { status: 403, headers: { 'X-Content-Type-Options': 'nosniff' } }
    );
  }

  const clientIp = getClientIp(request);
  const rateCheck = checkRateLimit(`direct_agg_${clientIp}`, 60, 60000);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: 'Too Many Requests: Rate limit exceeded' },
      { status: 429, headers: { 'Retry-After': '30', 'X-Content-Type-Options': 'nosniff' } }
    );
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  const type = (searchParams.get('type') as 'movie' | 'tv') || 'movie';
  const season = searchParams.get('season') || '1';
  const episode = searchParams.get('episode') || '1';

  if (!id) {
    return NextResponse.json({ error: 'Missing media id' }, { status: 400 });
  }

  const cacheKey = `${id}-${type}-${season}-${episode}`;
  const cached = aggregationCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return NextResponse.json(cached.data);
  }

  const host = request.headers.get('host') || 'localhost:3000';
  const protocol = request.headers.get('x-forwarded-proto') || (host.includes('localhost') || host.includes('127.0.0.1') ? 'http' : 'https');
  const currentOrigin = `${protocol}://${host}`;

  // Detect if current title is Japanese anime
  let isAnime = false;
  let animeTitle = '';
  try {
    const tmdbRes = await fetch(`${currentOrigin}/api/${type === 'tv' ? 'tv' : 'movies'}/${id}`, {
      headers: { 'x-sn-internal': createInternalRequestToken() },
      signal: AbortSignal.timeout(10000),
    });
    if (tmdbRes.ok) {
      const tmdbData = await tmdbRes.json();
      animeTitle = tmdbData?.name || tmdbData?.title || tmdbData?.original_name || tmdbData?.original_title || '';
      const origLang = (tmdbData?.original_language || '').toLowerCase();
      const genres = (tmdbData?.genres || []).map((g: any) => (typeof g === 'string' ? g : g.name));
      const originCountry = tmdbData?.origin_country || [];
      if (
        origLang === 'ja' ||
        (genres.includes('Animation') && (origLang === 'ja' || originCountry.includes('JP')))
      ) {
        isAnime = true;
      }
    }
  } catch {
    // Handled gracefully
  }

  const rivestreamProviders = [
    { provider: 'borealis', serverId: 'borealis' },
    { provider: 'citadel', serverId: 'citadel' },
    { provider: 'vanguard', serverId: 'vanguard' },
    { provider: 'aura', serverId: 'aura' },
    { provider: 'apogee', serverId: 'apogee' },
    { provider: 'rigel', serverId: 'rigel' },
    { provider: 'primevids', serverId: 'primevids' },
    { provider: 'apex', serverId: 'apex' },
  ];

  try {
    // 1. Probe all Rivestream direct providers concurrently
    const rivestreamPromises = rivestreamProviders.map(async ({ provider, serverId }) => {
      try {
        let targetUrl = `https://scrapper.rivestream.app/api/provider?provider=${provider}&id=${id}`;
        if (type === 'tv') {
          targetUrl += `&season=${season}&episode=${episode}`;
        }
        if (provider === 'citadel' || provider === 'primevids') {
          targetUrl += `&cb=${Math.floor(Date.now() / 3000000)}`;
        }

        const res = await fetch(targetUrl, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            Referer: 'https://rivestream.ru/',
          },
          signal: AbortSignal.timeout(20000),
        });

        if (!res.ok) return { provider, serverId, success: false, sources: [], captions: [] };
        const data = await res.json();
        return {
          provider,
          serverId,
          success: true,
          sources: data?.data?.sources || [],
          captions: data?.data?.captions || [],
        };
      } catch {
        return { provider, serverId, success: false, sources: [], captions: [] };
      }
    });

    // 2. Probe Direct resolvers (Videasy, VidLink, VixSrc, AutoEmbed)
    const directResolversPromise = (async () => {
      try {
        const { resolveAllStreams } = await import('../../../lib/providers/index');
        const resolved = await resolveAllStreams(id, type, season, episode);
        return resolved || [];
      } catch (err) {
        console.warn('[direct-aggregate] Direct resolvers error:', err);
        return [];
      }
    })();

    // 3. Dedicated Anime Resolvers using AniList GraphQL Mapping & Multi-Provider Stream Extraction
    const animeResolversPromise = (async () => {
      if (!isAnime || !animeTitle) return [];
      try {
        const ANIVEXA_URL = process.env.NEXT_PUBLIC_ANIVEXA_URL || 'http://localhost:4000';
        const seasonNum = Number(season) || 1;
        const targetEpNum = Number(episode) || 1;
        const results: any[] = [];

        // 3.1. Direct AniList GraphQL Query for accurate Romaji, English, and Synonym metadata
        const anilistQuery = `
          query ($search: String) {
            Media (search: $search, type: ANIME, sort: SEARCH_MATCH) {
              id
              idMal
              title {
                romaji
                english
                native
              }
              synonyms
              episodes
            }
          }
        `;

        let anilistMedia: any = null;
        if (seasonNum > 1) {
          try {
            const aniRes = await fetch('https://graphql.anilist.co', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
              body: JSON.stringify({ query: anilistQuery, variables: { search: `${animeTitle} Season ${seasonNum}` } }),
              signal: AbortSignal.timeout(4500),
            });
            if (aniRes.ok) {
              const aniJson = await aniRes.json();
              anilistMedia = aniJson?.data?.Media;
            }
          } catch {}
        }

        if (!anilistMedia) {
          try {
            const aniRes = await fetch('https://graphql.anilist.co', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
              body: JSON.stringify({ query: anilistQuery, variables: { search: animeTitle } }),
              signal: AbortSignal.timeout(4500),
            });
            if (aniRes.ok) {
              const aniJson = await aniRes.json();
              anilistMedia = aniJson?.data?.Media;
            }
          } catch {}
        }

        const anilistId = anilistMedia?.id;
        const englishTitle = anilistMedia?.title?.english || animeTitle;
        const romajiTitle = anilistMedia?.title?.romaji || animeTitle;
        const searchTitles = Array.from(new Set([
          seasonNum > 1 ? `${englishTitle} Season ${seasonNum}` : englishTitle,
          seasonNum > 1 ? `${romajiTitle} Season ${seasonNum}` : romajiTitle,
          englishTitle,
          romajiTitle,
          ...(anilistMedia?.synonyms || [])
        ])).filter(Boolean);

        // 3.2. Provider A: Anivexa / Anikoto / ReAnime / AnimeGG by AniList ID
        const anivexaPromise = (async () => {
          if (!anilistId) return [];
          try {
            const epRes = await fetch(
              `${ANIVEXA_URL}/episodes/reanime/aniwaves/anipm/${anilistId}`,
              { signal: AbortSignal.timeout(7000) }
            );
            if (!epRes.ok) return [];
            const epData = await epRes.json();
            const providers = ['reanime', 'aniwaves', 'anipm', 'anikoto'];
            const subResults: any[] = [];

            for (const mode of ['sub', 'dub'] as const) {
              let chosenEpId: string | null = null;
              for (const p of providers) {
                const eps = epData[p]?.episodes?.[mode];
                if (Array.isArray(eps)) {
                  const matched = eps.find((e: any) => Number(e.number) === targetEpNum);
                  if (matched) {
                    chosenEpId = matched.id;
                    break;
                  }
                }
              }

              if (chosenEpId) {
                try {
                  const streamRes = await fetch(`${ANIVEXA_URL}/${chosenEpId}`, {
                    signal: AbortSignal.timeout(6000),
                  });
                  if (streamRes.ok) {
                    const streamJson = await streamRes.json();
                    const directHls = streamJson.stream || streamJson.url || streamJson.sources?.[0]?.url || streamJson.streams?.[0]?.url || streamJson.streams?.[0]?.file;
                    const rawSubs = [
                      ...(streamJson.subtitles || []),
                      ...(streamJson.tracks || []),
                      ...(streamJson.captions || []),
                    ];
                    if (streamJson.streams && Array.isArray(streamJson.streams)) {
                      for (const s of streamJson.streams) {
                        if (s.subtitles && Array.isArray(s.subtitles)) rawSubs.push(...s.subtitles);
                        if (s.tracks && Array.isArray(s.tracks)) rawSubs.push(...s.tracks);
                      }
                    }
                    if (directHls) {
                      subResults.push({
                        provider: 'Anivexa',
                        mode,
                        url: directHls,
                        headers: streamJson.headers || {},
                        subtitles: rawSubs,
                        quality: '1080p HD',
                      });
                    }
                  }
                } catch {}
              }
            }
            return subResults;
          } catch {
            return [];
          }
        })();

        // 3.3. Provider B: HiAnime Engine (Port 4002 /api/v2/hianime)
        const hianimePromise = (async () => {
          try {
            const HIANIME_URL = process.env.NEXT_PUBLIC_HIANIME_URL || 'http://localhost:4002';
            for (const qTitle of searchTitles.slice(0, 2)) {
              try {
                const searchRes = await fetch(`${HIANIME_URL}/api/v2/hianime/search?q=${encodeURIComponent(qTitle)}`, {
                  signal: AbortSignal.timeout(4000),
                });
                if (!searchRes.ok) continue;
                const searchData = await searchRes.json();
                const animeList = searchData?.data?.animes || [];
                if (animeList.length > 0) {
                  const targetAnime = animeList[0];
                  const epsRes = await fetch(`${HIANIME_URL}/api/v2/hianime/anime/${targetAnime.id}/episodes`, {
                    signal: AbortSignal.timeout(4000),
                  });
                  if (!epsRes.ok) continue;
                  const epsData = await epsRes.json();
                  const episodes = epsData?.data?.episodes || [];
                  const matchedEp = episodes.find((e: any) => Number(e.number) === targetEpNum);
                  if (matchedEp) {
                    const srcRes = await fetch(`${HIANIME_URL}/api/v2/hianime/episode/sources?animeEpisodeId=${matchedEp.episodeId}&server=hd-1&category=sub`, {
                      signal: AbortSignal.timeout(5000),
                    });
                    if (srcRes.ok) {
                      const srcData = await srcRes.json();
                      const sources = srcData?.data?.sources || [];
                      const tracks = srcData?.data?.tracks || [];
                      if (sources.length > 0) {
                        return [{
                          provider: 'HiAnime',
                          mode: 'sub',
                          url: sources[0].url,
                          headers: { Referer: 'https://megacloud.tv/' },
                          subtitles: tracks,
                          quality: '1080p Ultra HD',
                        }];
                      }
                    }
                  }
                }
              } catch {}
            }
            return [];
          } catch {
            return [];
          }
        })();

        // 3.4. Provider C: Aniwatch Engine (Port 4001 /api/v2/hianime)
        const aniwatchPromise = (async () => {
          try {
            const ANIWATCH_URL = process.env.NEXT_PUBLIC_ANIWATCH_URL || 'http://localhost:4001';
            for (const qTitle of searchTitles.slice(0, 2)) {
              try {
                const searchRes = await fetch(`${ANIWATCH_URL}/api/v2/hianime/search?q=${encodeURIComponent(qTitle)}`, {
                  signal: AbortSignal.timeout(4000),
                });
                if (!searchRes.ok) continue;
                const searchData = await searchRes.json();
                const animeList = searchData?.data?.animes || [];
                if (animeList.length > 0) {
                  const targetAnime = animeList[0];
                  const epsRes = await fetch(`${ANIWATCH_URL}/api/v2/hianime/anime/${targetAnime.id}/episodes`, {
                    signal: AbortSignal.timeout(4000),
                  });
                  if (!epsRes.ok) continue;
                  const epsData = await epsRes.json();
                  const episodes = epsData?.data?.episodes || [];
                  const matchedEp = episodes.find((e: any) => Number(e.number) === targetEpNum);
                  if (matchedEp) {
                    const srcRes = await fetch(`${ANIWATCH_URL}/api/v2/hianime/episode/sources?animeEpisodeId=${matchedEp.episodeId}&server=hd-1&category=dub`, {
                      signal: AbortSignal.timeout(5000),
                    });
                    if (srcRes.ok) {
                      const srcData = await srcRes.json();
                      const sources = srcData?.data?.sources || [];
                      const tracks = srcData?.data?.tracks || [];
                      if (sources.length > 0) {
                        return [{
                          provider: 'Aniwatch',
                          mode: 'dub',
                          url: sources[0].url,
                          headers: { Referer: 'https://megacloud.tv/' },
                          subtitles: tracks,
                          quality: '1080p Ultra HD',
                        }];
                      }
                    }
                  }
                }
              } catch {}
            }
            return [];
          } catch {
            return [];
          }
        })();

        const [anivexaRes, hianimeRes, aniwatchRes] = await Promise.allSettled([
          anivexaPromise,
          hianimePromise,
          aniwatchPromise,
        ]);

        if (anivexaRes.status === 'fulfilled') results.push(...anivexaRes.value);
        if (hianimeRes.status === 'fulfilled') results.push(...hianimeRes.value);
        if (aniwatchRes.status === 'fulfilled') results.push(...aniwatchRes.value);

        return results;
      } catch (err) {
        console.warn('[direct-aggregate] Anime multi-provider resolver error:', err);
        return [];
      }
    })();

    // Run all sweeps concurrently
    const [riveResults, directResolvedStreams, animeResolvedStreams] = await Promise.all([
      Promise.allSettled(rivestreamPromises),
      directResolversPromise,
      animeResolversPromise,
    ]);

    const audioTracks: UnifiedAudioTrack[] = [];
    const subtitleMap = new Map<string, UnifiedSubtitle>();
    const precheckedServers: PrecheckedServer[] = [];
    const seenUrls = new Set<string>();

    // Process Rivestream Providers
    for (const result of riveResults) {
      if (result.status !== 'fulfilled') continue;
      const { provider, serverId, success, sources, captions } = result.value;

      const availableLangs: string[] = [];
      let topQuality = 'HD';
      let primaryStreamUrl: string | undefined;

      if (success && Array.isArray(sources)) {
        sources.forEach((s: any, idx: number) => {
          const rawQuality = (s.quality || s.source || '').toLowerCase();
          const rawUrl = s.url;
          if (!rawUrl || seenUrls.has(rawUrl)) return;
          seenUrls.add(rawUrl);

          const isMp4 = rawUrl.toLowerCase().includes('.mp4') && !rawUrl.toLowerCase().includes('.m3u8');
          const proxyParams = new URLSearchParams({
            url: rawUrl,
            headers: JSON.stringify({
              'Referer': 'https://rivestream.ru/',
              'Origin': 'https://rivestream.ru'
            })
          });
          if (!isMp4) {
            proxyParams.set('manifest', '1');
          }
          const endpoint = isMp4 ? 'proxy.mp4' : 'proxy.m3u8';
          const proxiedUrl = `${currentOrigin}/api/stream/${endpoint}?${proxyParams.toString()}`;
          if (!primaryStreamUrl) primaryStreamUrl = proxiedUrl;

          // Categorize and label cleanly
          let langKey = 'en';
          let label = 'English';
          let badge = '1080p HD';

          if (rawQuality.includes('hindi')) {
            langKey = 'hi';
            if (rawQuality.includes('1080')) {
              label = 'Hindi [Original / Dub]';
              badge = '1080p Ultra HD';
            } else if (rawQuality.includes('720')) {
              label = 'Hindi [Original / Dub]';
              badge = '720p HD';
            } else {
              label = 'Hindi';
              badge = '480p SD';
            }
            availableLangs.push('Hindi');
          } else if (rawQuality.includes('tamil')) {
            langKey = 'ta';
            label = 'Tamil';
            badge = rawQuality.includes('720') ? '720p HD' : '480p SD';
            availableLangs.push('Tamil');
          } else if (rawQuality.includes('telugu')) {
            langKey = 'te';
            label = 'Telugu';
            badge = rawQuality.includes('720') ? '720p HD' : '480p SD';
            availableLangs.push('Telugu');
          } else if (rawQuality.includes('french')) {
            langKey = 'fr';
            label = 'French';
            badge = '1080p Full HD';
            availableLangs.push('French');
          } else if (rawQuality.includes('esla')) {
            langKey = 'es-la';
            label = 'Spanish [Latin America]';
            badge = '720p HD';
            availableLangs.push('Spanish [Latin]');
          } else if (rawQuality.includes('spanish')) {
            langKey = 'es';
            label = 'Spanish';
            badge = '720p HD';
            availableLangs.push('Spanish');
          } else if (rawQuality.includes('arabic')) {
            langKey = 'ar';
            label = 'Arabic';
            badge = '480p SD';
            availableLangs.push('Arabic');
          } else if (provider === 'vanguard' || rawQuality.includes('4k')) {
            topQuality = '4K HDR';
            langKey = 'en-4k';
            label = 'English [Ultra HD]';
            badge = '4K HDR';
            availableLangs.push('English 4K');
          } else if (provider === 'borealis') {
            langKey = 'en-borealis';
            label = 'English [Master]';
            badge = '1080p Full HD';
            availableLangs.push('English');
          } else if (provider === 'apogee') {
            langKey = 'en-apogee';
            label = 'English [Cinema Stream]';
            badge = '1080p Full HD';
            availableLangs.push('English');
          } else if (provider === 'aura') {
            langKey = 'en-aura';
            label = 'English [Fast Stream]';
            badge = '1080p HD';
            availableLangs.push('English');
          } else if (provider === 'rigel') {
            langKey = 'en-rigel';
            label = 'English [Fast HLS]';
            badge = '1080p HD';
            availableLangs.push('English');
          } else if (provider === 'primevids') {
            // Only tcloud is online. dcloud (403) and ipcloud (404) are offline.
            if (s.quality !== 'tcloud') return;
            langKey = 'en-prime-tcloud';
            label = 'English [Multi-Cloud]';
            badge = '1080p HD';
            availableLangs.push('English');
          } else if (provider === 'apex') {
            langKey = 'en-apex';
            label = 'English [Dynamic HLS]';
            badge = '1080p HD';
            availableLangs.push('English');
          } else if (provider === 'citadel') {
            langKey = `en-citadel-${idx}`;
            label = 'English';
            badge = rawQuality.includes('720') ? '720p HD' : '480p SD';
            availableLangs.push('English');
          } else {
            langKey = `en-${provider}-${idx}`;
            label = 'English';
            badge = rawQuality.includes('1080') ? '1080p HD' : rawQuality.includes('720') ? '720p HD' : 'HD';
            availableLangs.push('English');
          }

          audioTracks.push({
            id: `${provider}-${langKey}-${idx}`,
            language: langKey,
            label,
            badge,
            url: proxiedUrl,
            rawUrl: rawUrl, // Expose raw URL for native apps (Flutter) to bypass CORS proxy
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
              'Referer': 'https://rivestream.ru/',
              'Origin': 'https://rivestream.ru'
            },
            quality: badge,
            isDefault: langKey === 'hi' && badge.includes('1080'),
          });
        });
      }

      // Collect captions from Rivestream
      if (captions && captions.length > 0) {
        for (const c of captions) {
          const rawLabel = (c.label || c.language || '').trim();
          const file = c.file;
          if (!file || !rawLabel || isThumbnailTrack(file, rawLabel, c.kind)) continue;

          const norm = normalizeSubtitle(rawLabel, c.language);
          if (!subtitleMap.has(norm.key)) {
            subtitleMap.set(norm.key, {
              id: `sub-${norm.key}`,
              language: norm.langCode,
              label: norm.label,
              url: file.startsWith('http')
                ? `${currentOrigin}/api/subtitle/proxy?url=${encodeURIComponent(file)}`
                : file,
              isDefault: norm.key === 'en',
            });
          }
        }
      }

      precheckedServers.push({
        id: serverId,
        name: serverId.charAt(0).toUpperCase() + serverId.slice(1),
        provider,
        online: success && (sources?.length || 0) > 0,
        quality: topQuality,
        streamUrl: primaryStreamUrl,
        availableLanguages: Array.from(new Set(availableLangs)),
      });
    }

    // Process Direct Streams (Videasy, VidLink, VixSrc, AutoEmbed)
    if (Array.isArray(directResolvedStreams)) {
      directResolvedStreams.forEach((stream, idx) => {
        if (!stream.url || seenUrls.has(stream.url)) return;
        // Exclude VidLink because its servers aggressively 429 rate limit
        if (stream.provider?.toLowerCase().includes('vidlink') || (stream as any).name?.toLowerCase().includes('vidlink')) {
          return;
        }
        seenUrls.add(stream.url);

        const cleanHeaders: Record<string, string> = { ...(stream.headers || {}) };
        if (cleanHeaders['Referer']?.includes('player.videasy.net')) {
          cleanHeaders['Referer'] = 'https://videasy.net/';
        }
        if (cleanHeaders['Origin']?.includes('player.videasy.net')) {
          cleanHeaders['Origin'] = 'https://videasy.net';
        }

        const proxyParams = new URLSearchParams({
          url: stream.url,
          headers: JSON.stringify(cleanHeaders),
        });
        if (stream.type === 'hls') proxyParams.set('manifest', '1');
        const proxiedUrl = `${currentOrigin}/api/stream/proxy?${proxyParams.toString()}`;

        const rawQuality = (stream.quality || stream.provider || '').toLowerCase();
        let badge = '1080p HD';
        let langKey = stream.audioLanguage || 'en';
        let label = stream.audioLabel || (langKey === 'es' ? 'Spanish [Ultra HD]' : 'English');

        if (langKey === 'es') {
          label = stream.audioLabel || 'Spanish [Ultra HD]';
        } else if (langKey === 'fr') {
          label = stream.audioLabel || 'French [HD]';
        } else if (langKey === 'hi') {
          label = stream.audioLabel || 'Hindi [HD]';
        }

        if (rawQuality.includes('2160') || rawQuality.includes('4k')) {
          badge = '4K 2160p';
        } else if (rawQuality.includes('1080')) {
          badge = '1080p Full HD';
        } else if (rawQuality.includes('720')) {
          badge = '720p HD';
        } else if (rawQuality.includes('480')) {
          badge = '480p SD';
        } else if (rawQuality.includes('360')) {
          badge = '360p SD';
        } else {
          badge = 'HD';
        }

        audioTracks.unshift({
          id: `direct-${stream.id || idx}`,
          language: langKey,
          label,
          badge,
          url: proxiedUrl,
          rawUrl: stream.url, // Expose raw URL for native apps
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            ...cleanHeaders
          },
          quality: badge,
          isDefault: false,
        });

        // Add subtitles from direct resolvers
        if (stream.subtitles && Array.isArray(stream.subtitles)) {
          for (const s of stream.subtitles) {
            if (!s.url || isThumbnailTrack(s.url, s.label, (s as any).kind)) continue;
            const rawLabel = (s.label || s.language || 'English').trim();
            const norm = normalizeSubtitle(rawLabel, s.language);
            // Direct4K subtitles override Rivestream captions (better sync)
            subtitleMap.set(norm.key, {
              id: `sub-direct-${norm.key}`,
              language: norm.langCode,
              label: norm.label,
              url: `${currentOrigin}/api/subtitle/proxy?url=${encodeURIComponent(s.url)}`,
              isDefault: norm.key === 'en',
            });
          }
        }
      });
    }

    // Process Dedicated Anime Streams (Anivexa / Gogoanime / HiAnime / Zoro)
    if (Array.isArray(animeResolvedStreams)) {
      animeResolvedStreams.forEach((item: any, idx: number) => {
        if (!item.url || seenUrls.has(item.url)) return;
        seenUrls.add(item.url);

        const isMp4 = item.url.toLowerCase().includes('.mp4') && !item.url.toLowerCase().includes('.m3u8');
        const proxyParams = new URLSearchParams({
          url: item.url,
          headers: JSON.stringify(item.headers || {}),
        });
        if (!isMp4) {
          proxyParams.set('manifest', '1');
        }
        const endpoint = isMp4 ? 'proxy.mp4' : 'proxy.m3u8';
        const proxiedUrl = `${currentOrigin}/api/stream/${endpoint}?${proxyParams.toString()}`;
        const isSub = item.mode === 'sub';
        const providerName = item.provider || 'Anime Stream';

        audioTracks.unshift({
          id: `anime-${item.mode}-${(item.provider || 'stream').toLowerCase()}-${idx}`,
          language: isSub ? 'ja' : 'en-dub',
          label: isSub ? `Japanese [${providerName}]` : `English Dub [${providerName}]`,
          badge: item.quality || '1080p HD',
          url: proxiedUrl,
          rawUrl: item.url,
          headers: item.headers || {},
          quality: item.quality || '1080p HD',
          isDefault: isSub && idx === 0,
        });

        // Add subtitles from anime extractor
        if (item.subtitles && Array.isArray(item.subtitles)) {
          for (const s of item.subtitles) {
            const subUrl = s.url || s.file || s.src;
            if (!subUrl || isThumbnailTrack(subUrl, s.label || s.name, (s as any).kind)) continue;
            const rawLabel = (s.label || s.name || s.lang || s.language || 'English').trim();
            const norm = normalizeSubtitle(rawLabel, s.lang || s.language || s.srclang || 'en');
            const isEng = norm.langCode === 'en' || norm.label.toLowerCase().includes('eng');
            if (isAnime && !isEng) continue;
            subtitleMap.set(norm.key, {
              id: `sub-anime-${norm.key}`,
              language: norm.langCode,
              label: norm.label,
              url: subUrl.startsWith('http')
                ? `${currentOrigin}/api/subtitle/proxy?url=${encodeURIComponent(subUrl)}`
                : subUrl,
              isDefault: isEng,
            });
          }
        }
      });
    }

    // Fast live health probing to filter out dead servers (max 3.5s latency)
    const validTracks: UnifiedAudioTrack[] = [];
    console.log(`[direct-aggregate] Pre-checking ${audioTracks.length} servers for health (3.5s max timeout)...`);
    
    const healthChecks = audioTracks.map(async (track) => {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 3500);
        
        // Extract real target URL and headers
        let targetUrl = new URL(track.url).searchParams.get('url') || track.url;
        let probeHeaders: Record<string, string> = {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
          ...(track.headers || {}),
        };

        if (targetUrl.includes('valhallastream.com') && (targetUrl.includes('?url=') || targetUrl.includes('&url='))) {
          try {
            const p = new URL(targetUrl);
            const innerU = p.searchParams.get('url');
            const innerH = p.searchParams.get('headers');
            if (innerU) {
              targetUrl = innerU;
              if (innerH) {
                try {
                  Object.assign(probeHeaders, JSON.parse(innerH));
                } catch {}
              }
            }
          } catch {}
        }
        
        const startTime = Date.now();
        const res = await fetch(targetUrl, {
          method: 'GET',
          signal: controller.signal,
          headers: {
            ...probeHeaders,
            'Range': 'bytes=0-500',
          },
        });
        clearTimeout(timeoutId);
        
        // Only mark truly alive if status is 200 or 206 (never accept 502, 500, 404, or 403)
        if (res.ok) {
          console.log(`  [✅ Alive] ${track.id} (${Date.now() - startTime}ms)`);
          validTracks.push(track);
        } else {
          console.log(`  [❌ Dead ] ${track.id} - Status ${res.status}`);
        }
      } catch (e: any) {
        console.log(`  [⚠️ Error] ${track.id} - ${e.name === 'AbortError' ? 'Timeout' : e.message}`);
      }
    });

    await Promise.allSettled(healthChecks);
    console.log(`[direct-aggregate] Health check complete. ${validTracks.length}/${audioTracks.length} servers are alive.`);

    // Ensure we don't return an empty array if all checks fail (fallback to all tracks just in case)
    const finalTracks = validTracks.length > 0 ? validTracks : audioTracks;

    // Netflix-style grouping: one entry per language, best quality wins
    const qualityRank = (badge: string): number => {
      if (badge.includes('4K') || badge.includes('2160')) return 4;
      if (badge.includes('1080')) return 3;
      if (badge.includes('720')) return 2;
      if (badge.includes('480')) return 1;
      if (badge.includes('360')) return 0;
      return 1;
    };

    const getBaseLang = (track: UnifiedAudioTrack): string => {
      const lang = track.language.toLowerCase();
      if (lang === 'ja') return 'ja';
      if (lang === 'hi') return 'hi';
      if (lang === 'ta') return 'ta';
      if (lang === 'te') return 'te';
      if (lang === 'fr') return 'fr';
      if (lang === 'ar') return 'ar';
      if (lang.startsWith('es')) return 'es';
      if (lang === 'en-dub') return 'en-dub';
      if (lang.startsWith('en')) {
        if (track.badge.includes('4K') || track.badge.includes('2160')) return 'en-4k';
        if (track.badge.includes('1080')) return 'en-1080';
        return 'en';
      }
      return lang;
    };

    const cleanLabel = (baseLang: string): string => {
      switch (baseLang) {
        case 'ja': return 'Japanese';
        case 'hi': return 'Hindi';
        case 'ta': return 'Tamil';
        case 'te': return 'Telugu';
        case 'fr': return 'French';
        case 'ar': return 'Arabic';
        case 'es': return 'Spanish';
        case 'en-dub': return 'English [Dub]';
        case 'en-4k': return 'English 4K';
        case 'en-1080': return 'English 1080p';
        default: return 'English';
      }
    };

    const langGroupMap = new Map<string, { best: UnifiedAudioTrack; fallbacks: string[] }>();
    for (const track of finalTracks) {
      const base = getBaseLang(track);
      const rank = qualityRank(track.badge);
      const existing = langGroupMap.get(base);
      if (!existing) {
        langGroupMap.set(base, { best: track, fallbacks: [] });
      } else {
        const existingRank = qualityRank(existing.best.badge);
        if (rank > existingRank) {
          existing.fallbacks.push(existing.best.url);
          existing.best = track;
        } else {
          existing.fallbacks.push(track.url);
        }
      }
    }

    const deduplicatedTracks: UnifiedAudioTrack[] = [];
    for (const [baseLang, group] of langGroupMap) {
      deduplicatedTracks.push({
        ...group.best,
        id: `lang-${baseLang}`,
        language: baseLang,
        label: cleanLabel(baseLang),
        quality: group.best.badge,
      });
    }

    // Sort Audio Tracks Professionally:
    // For Anime: Japanese [Original] (4K HDR) -> English [Dub] (4K HDR) -> others
    // For Standard Movies: Hindi -> English -> Tamil -> Telugu -> etc.
    const getLanguagePriority = (track: UnifiedAudioTrack): number => {
      if (isAnime) {
        if (track.language === 'ja') return 1;
        if (track.language === 'en-dub') return 2;
        if (track.language === 'en') return 3;
        if (track.language === 'hi') return 20;
        return 30;
      }
      if (track.language === 'hi') return 1;
      if (track.language === 'en') {
        if (track.badge.includes('4K') || track.badge.includes('2160')) return 5;
        return 10;
      }
      if (track.language === 'ta') return 30;
      if (track.language === 'te') return 40;
      if (track.language === 'fr') return 50;
      if (track.language === 'es') return 60;
      if (track.language === 'ar') return 70;
      return 80;
    };

    const sortedAudioTracks = deduplicatedTracks.sort((a, b) => {
      const prioA = getLanguagePriority(a);
      const prioB = getLanguagePriority(b);
      if (prioA !== prioB) return prioA - prioB;
      return a.label.localeCompare(b.label);
    });

    // Subtitle Sorting & Filtering
    let finalSubtitles = Array.from(subtitleMap.values());
    
    const isEnglishSubtitle = (s: { language?: string; label?: string }) => {
      const label = (s.label || '').toLowerCase();
      const lang = (s.language || '').toLowerCase();
      return (
        lang === 'en' ||
        lang.startsWith('en-') ||
        lang === 'eng' ||
        label.includes('english') ||
        label.includes('eng')
      );
    };

    if (isAnime) {
      finalSubtitles = finalSubtitles.filter(isEnglishSubtitle);
    }
    
    // Fetch OpenSubtitles if no English subs found from providers (same logic as Direct4K)
    const hasEnglishSub = finalSubtitles.some(isEnglishSubtitle);
    if (!hasEnglishSub || finalSubtitles.length === 0) {
      try {
        const { getImdbIdFromTmdb, fetchOpenSubtitles } = await import('../../../lib/subtitles');
        const imdbId = await getImdbIdFromTmdb(id, type as 'movie' | 'tv');
        if (imdbId) {
          const openSubs = await fetchOpenSubtitles(imdbId, type as 'movie' | 'tv', season ? season.toString() : '1', episode ? episode.toString() : '1');
          if (openSubs && openSubs.length > 0) {
            for (const s of openSubs) {
              const rawLabel = (s.label || s.language || 'English').trim();
              const norm = normalizeSubtitle(rawLabel, s.language || 'en');
              if (isAnime && !isEnglishSubtitle({ language: norm.langCode, label: norm.label })) {
                continue;
              }
              finalSubtitles.push({
                id: `sub-os-${norm.key}-${Math.random().toString(36).substr(2,9)}`,
                language: norm.langCode,
                label: norm.label,
                url: `${currentOrigin}/api/subtitle/proxy?url=${encodeURIComponent(s.url)}`,
                isDefault: norm.key === 'en',
              });
            }
          }
        }
      } catch (err) {
        // Soft fail OpenSubtitles
      }
    }

    if (isAnime) {
      finalSubtitles = finalSubtitles.filter(isEnglishSubtitle);
    }

    const sortedSubtitles = finalSubtitles.sort((a, b) => {
      const la = a.label.toLowerCase();
      const lb = b.label.toLowerCase();
      if (la === 'english') return -1;
      if (lb === 'english') return 1;
      if (la.includes('english [cc]')) return -1;
      if (lb.includes('english [cc]')) return 1;
      if (la === 'hindi') return -1;
      if (lb === 'hindi') return 1;
      return a.label.localeCompare(b.label);
    });

    if (sortedSubtitles.length > 0 && !sortedSubtitles.some(s => s.isDefault)) {
      sortedSubtitles[0].isDefault = true;
    }

    // Determine default stream (Japanese for anime, Hindi 1080p for standard)
    const defaultTrack = isAnime
      ? (sortedAudioTracks.find(a => a.language === 'ja') ||
         sortedAudioTracks.find(a => a.badge.includes('4K')) ||
         sortedAudioTracks[0])
      : (sortedAudioTracks.find(a => a.language === 'hi' && a.badge.includes('1080')) ||
         sortedAudioTracks.find(a => a.language === 'hi') ||
         sortedAudioTracks.find(a => a.badge.includes('4K') || a.badge.includes('1080')) ||
         sortedAudioTracks[0]);

    const responseData = {
      success: true,
      isAnime,
      audioLanguages: sortedAudioTracks,
      subtitles: sortedSubtitles,
      servers: precheckedServers,
      defaultStreamUrl: defaultTrack?.url || null,
      defaultAudioLabel: defaultTrack?.label || (isAnime ? 'Japanese [Original]' : 'Hindi [Original / Dub]'),
    };

    aggregationCache.set(cacheKey, { timestamp: Date.now(), data: responseData });
    return NextResponse.json(responseData);
  } catch (err: any) {
    console.error('[direct-aggregate] Error aggregating streams:', err);
    return NextResponse.json({ error: err.message || 'Aggregation failed' }, { status: 500 });
  }
}
