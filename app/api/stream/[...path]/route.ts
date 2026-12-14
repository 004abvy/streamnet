import { NextRequest, NextResponse } from 'next/server';
import {
  validateSafeExternalUrl,
  checkRateLimit,
  getClientIp,
  isSuspiciousScraper,
  sanitizeErrorMessage,
} from '@/lib/security';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 60;

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS, HEAD',
      'Access-Control-Allow-Headers': '*',
    },
  });
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  const userAgent = request.headers.get('user-agent') || '';
  if (isSuspiciousScraper(userAgent)) {
    return new NextResponse('Forbidden: Automated scraper / security tool blocked', {
      status: 403,
      headers: { 'X-Content-Type-Options': 'nosniff' },
    });
  }

  const clientIp = getClientIp(request);
  const rateCheck = checkRateLimit(`stream_proxy_${clientIp}`, 240, 60000);
  if (!rateCheck.allowed) {
    return new NextResponse('Too Many Requests: Rate limit exceeded', {
      status: 429,
      headers: {
        'Retry-After': '30',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  try {
    const { path } = await context.params;
    const subPath = path.join('/');

    if (
      subPath === 'proxy' ||
      subPath === 'proxy.m3u8' ||
      subPath === 'proxy.ts' ||
      subPath === 'proxy.vtt' ||
      subPath.startsWith('proxy') ||
      subPath.endsWith('.m3u8') ||
      subPath.endsWith('.ts') ||
      subPath.endsWith('.vtt') ||
      subPath.endsWith('.mp4') ||
      subPath.endsWith('.m4s')
    ) {
      const { searchParams } = new URL(request.url);
      const rawUrl = searchParams.get('url');
      if (!rawUrl) return new NextResponse('Missing URL', { status: 400 });

      let decodedUrl = rawUrl;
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

      // Unwrap nested proxy.valhallastream.com / m3u8-proxy / ts-proxy URLs
      if (decodedUrl.includes('valhallastream.com') && (decodedUrl.includes('?url=') || decodedUrl.includes('&url='))) {
        try {
          const parsedValhalla = new URL(decodedUrl);
          const innerUrl = parsedValhalla.searchParams.get('url');
          const innerHeaders = parsedValhalla.searchParams.get('headers');
          if (innerUrl) {
            decodedUrl = innerUrl;
            if (innerHeaders) {
              try {
                const parsedInner = JSON.parse(innerHeaders);
                Object.assign(upstreamHeaders, parsedInner);
              } catch {}
            }
          }
        } catch {}
      }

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

      const isExplicitMp4 = decodedUrl.toLowerCase().includes('.mp4') && !decodedUrl.toLowerCase().includes('.m3u8');
      const isManifest = (searchParams.get('manifest') === '1' || subPath.endsWith('.m3u8') || decodedUrl.includes('.m3u8')) && !isExplicitMp4;

      // Determine clean Referer and optional Origin based on target CDN domain
      let effectiveReferer = upstreamHeaders['Referer'] || upstreamHeaders['referer'] || '';
      let effectiveOrigin: string | undefined = upstreamHeaders['Origin'] || upstreamHeaders['origin'] || undefined;

      const lowerUrl = decodedUrl.toLowerCase();
      if (lowerUrl.includes('api.animetsu.site')) {
        effectiveReferer = 'https://animetsu.site/';
        effectiveOrigin = 'https://animetsu.site';
      } else if (lowerUrl.includes('cheaptruckrepairs') || lowerUrl.includes('cinejoy')) {
        effectiveReferer = 'https://cinejoy.pk/';
        effectiveOrigin = 'https://cinejoy.pk';
      } else if (
        lowerUrl.includes('stellarfrontier') ||
        lowerUrl.includes('nexabloom') ||
        lowerUrl.includes('hiddenvertex') ||
        lowerUrl.includes('megaplay') ||
        lowerUrl.includes('anikoto') ||
        lowerUrl.includes('reanime') ||
        lowerUrl.includes('2dhive') ||
        lowerUrl.includes('mkissa') ||
        lowerUrl.includes('kaa')
      ) {
        effectiveReferer = effectiveReferer || 'https://megaplay.buzz/';
        effectiveOrigin = effectiveOrigin || 'https://megaplay.buzz';
      } else if (
        lowerUrl.includes('megacloud') ||
        lowerUrl.includes('rabbitstream') ||
        lowerUrl.includes('rapid-cloud') ||
        lowerUrl.includes('aniwatch') ||
        lowerUrl.includes('hianime')
      ) {
        effectiveReferer = effectiveReferer || 'https://megacloud.tv/';
        effectiveOrigin = effectiveOrigin || 'https://megacloud.tv';
      } else if (
        lowerUrl.includes('rivestream') ||
        lowerUrl.includes('valhallastream') ||
        lowerUrl.includes('bxcnv') ||
        lowerUrl.includes('flkow') ||
        lowerUrl.includes('hoxcv') ||
        lowerUrl.includes('bxncw') ||
        lowerUrl.includes('flulp') ||
        lowerUrl.includes('kbocw') ||
        lowerUrl.includes('wnowe') ||
        lowerUrl.includes('flocw') ||
        lowerUrl.includes('hls_mps')
      ) {
        effectiveReferer = effectiveReferer || 'https://rivestream.ru/';
        effectiveOrigin = effectiveOrigin || 'https://rivestream.ru';
      } else if (lowerUrl.includes('vimeos')) {
        effectiveReferer = 'https://vimeos.net/';
      } else if (lowerUrl.includes('peakstorm')) {
        effectiveReferer = 'https://videasy.net/';
      } else if (lowerUrl.includes('vixsrc')) {
        effectiveReferer = 'https://vixsrc.to/';
      } else if (lowerUrl.includes('autoembed')) {
        effectiveReferer = 'https://autoembed.cc/';
      } else if (!effectiveReferer || effectiveReferer.includes('player.videasy.net')) {
        effectiveReferer = 'https://videasy.net/';
      }

      const proxyFetchHeaders: Record<string, string> = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        'Accept': '*/*',
        'Accept-Language': 'en-US,en;q=0.9',
      };
      if (effectiveReferer) proxyFetchHeaders['Referer'] = effectiveReferer;
      if (effectiveOrigin) proxyFetchHeaders['Origin'] = effectiveOrigin;

      const clientRange = request.headers.get('range');
      if (clientRange) {
        proxyFetchHeaders['Range'] = clientRange;
      }

      const workerBaseUrl = process.env.NEXT_PUBLIC_PROXY_URL || 'https://rapid-shadow-7122.abvy7661.workers.dev';
      const targetWorkerUrl = `${workerBaseUrl}?url=${encodeURIComponent(decodedUrl)}&headers=${encodeURIComponent(JSON.stringify(proxyFetchHeaders))}`;

      let response: Response | null = null;
      let lastErr: any = null;

      // 1. Direct Fetch from serverless Node (clear header timeout once connected so MP4 streams aren't aborted mid-body)
      const directController = new AbortController();
      const directTimer = setTimeout(() => directController.abort(), 8000);
      try {
        const directCandidate = await fetch(decodedUrl, {
          cache: 'no-store',
          headers: proxyFetchHeaders,
          signal: directController.signal,
        });
        response = directCandidate;
      } catch (err: any) {
        lastErr = err;
      } finally {
        clearTimeout(directTimer);
      }

      // If unwrapped URL failed or returned 5xx and we had a wrapped valhalla URL, test original rawUrl
      if ((!response || !response.ok) && decodedUrl !== rawUrl) {
        try {
          const rawCandidate = await fetch(rawUrl, {
            cache: 'no-store',
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
              'Referer': 'https://rivestream.ru/',
              'Origin': 'https://rivestream.ru',
            },
            signal: AbortSignal.timeout(8000),
          });
          if (rawCandidate.ok) {
            response = rawCandidate;
          }
        } catch {}
      }

      // 2. Cloudflare Worker edge proxy fallback if direct fetch wasn't OK
      if (!response || !response.ok) {
        try {
          const workerCandidate = await fetch(targetWorkerUrl, {
            cache: 'no-store',
            signal: AbortSignal.timeout(8000),
          });
          if (workerCandidate.ok) {
            response = workerCandidate;
          }
        } catch (e: any) {
          console.warn('[stream/proxy] Cloudflare Worker fetch error:', e);
        }
      }

      const corsHeaders = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS, HEAD',
        'Access-Control-Allow-Headers': '*',
      };

      if (!response) {
        const errDetails = lastErr ? `${lastErr.name}: ${lastErr.message}` : 'network error';
        return new NextResponse(`Proxy fetch failed: ${errDetails}`, {
          status: 502,
          headers: corsHeaders,
        });
      }

      if (!response.ok) {
        return new NextResponse(`Stream Fetch Error (${response.status})`, {
          status: response.status,
          headers: corsHeaders,
        });
      }

      const contentType = response.headers.get('content-type') || '';
      const isActuallyManifest = !isExplicitMp4 && (isManifest || contentType.toLowerCase().includes('mpegurl') || decodedUrl.includes('playlist'));

      if ((isExplicitMp4 || contentType.toLowerCase().includes('video/mp4')) && !isActuallyManifest && response.body) {
        const mp4Headers: Record<string, string> = {
          'Content-Type': contentType || 'video/mp4',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length',
          'Accept-Ranges': response.headers.get('accept-ranges') || 'bytes',
        };
        const upstreamLen = response.headers.get('content-length');
        if (upstreamLen) mp4Headers['Content-Length'] = upstreamLen;
        const upstreamRange = response.headers.get('content-range');
        if (upstreamRange) mp4Headers['Content-Range'] = upstreamRange;

        return new NextResponse(response.body, {
          status: response.status,
          headers: mp4Headers,
        });
      }

      let arrayBuffer: ArrayBuffer;
      if (isActuallyManifest) {
        const manifestText = await response.text();
        const trimmed = manifestText.trimStart();
        if (trimmed.startsWith('#EXTM3U') || trimmed.startsWith('#EXT-X-') || trimmed.startsWith('#EXTINF')) {
          const host = request.headers.get('host') || 'localhost:3000';
          const protocol = request.headers.get('x-forwarded-proto') || (host.includes('localhost') || host.includes('127.0.0.1') ? 'http' : 'https');
          const proxyUrl = (targetUrl: string, manifest: boolean) => {
            let cleanTarget = targetUrl;
            let cleanHeaders = { ...upstreamHeaders };
            if (cleanTarget.includes('valhallastream.com') && (cleanTarget.includes('?url=') || cleanTarget.includes('&url='))) {
              try {
                const p = new URL(cleanTarget);
                const innerU = p.searchParams.get('url');
                const innerH = p.searchParams.get('headers');
                if (innerU) {
                  cleanTarget = innerU;
                  if (innerH) {
                    try {
                      Object.assign(cleanHeaders, JSON.parse(innerH));
                    } catch {}
                  }
                }
              } catch {}
            }
            if (cleanTarget.toLowerCase().includes('.vtt') || cleanTarget.toLowerCase().includes('.srt')) {
              return `${protocol}://${host}/api/subtitle/proxy?url=${encodeURIComponent(cleanTarget)}&referer=${encodeURIComponent(effectiveReferer || 'https://megaplay.buzz/')}`;
            }
            const isSubMp4 = cleanTarget.toLowerCase().includes('.mp4') && !cleanTarget.toLowerCase().includes('.m3u8');
            const params = new URLSearchParams({
              url: cleanTarget,
              headers: JSON.stringify(cleanHeaders),
            });
            if (manifest && !isSubMp4) params.set('manifest', '1');
            const endpoint = (manifest && !isSubMp4) ? 'proxy.m3u8' : (isSubMp4 ? 'proxy.mp4' : 'proxy.ts');
            return `${protocol}://${host}/api/stream/${endpoint}?${params.toString()}`;
          };
          const isManifestTarget = (targetUrl: string) => {
            if (targetUrl.includes('.mp4')) return false;
            if (/\.m3u8(?:\?|$)/i.test(targetUrl) || targetUrl.includes('playlist')) return true;
            try {
              const parsed = new URL(targetUrl);
              const innerUrl = parsed.searchParams.get('url');
              if (innerUrl && !innerUrl.includes('.mp4')) {
                return /\.m3u8(?:\?|$)/i.test(innerUrl) || innerUrl.includes('playlist');
              }
            } catch {}
            return false;
          };
          const lines = manifestText.split('\n');
          const rewritten = lines.map(line => {
            const uriMatch = line.match(/URI="([^"]+)"/);
            if (uriMatch) {
              try {
                const mediaUrl = new URL(uriMatch[1], decodedUrl).href;
                if (line.includes('TYPE=SUBTITLES') || mediaUrl.toLowerCase().includes('.vtt') || mediaUrl.toLowerCase().includes('.srt')) {
                  return line.replace(uriMatch[1], `${protocol}://${host}/api/subtitle/proxy?url=${encodeURIComponent(mediaUrl)}&referer=${encodeURIComponent(effectiveReferer || 'https://megaplay.buzz/')}`);
                }
                return line.replace(uriMatch[1], proxyUrl(mediaUrl, isManifestTarget(mediaUrl)));
              } catch {
                return line;
              }
            }

            const trimmedLine = line.trim();
            if (trimmedLine && !trimmedLine.startsWith('#')) {
              try {
                const fullChunkUrl = new URL(trimmedLine, decodedUrl).href;
                if (fullChunkUrl.toLowerCase().includes('.vtt') || fullChunkUrl.toLowerCase().includes('.srt')) {
                  return `${protocol}://${host}/api/subtitle/proxy?url=${encodeURIComponent(fullChunkUrl)}&referer=${encodeURIComponent(effectiveReferer || 'https://megaplay.buzz/')}`;
                }
                return proxyUrl(fullChunkUrl, isManifestTarget(fullChunkUrl));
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
        }
        arrayBuffer = new TextEncoder().encode(manifestText).buffer;
      } else {
        arrayBuffer = await response.arrayBuffer();
      }
      const isVtt = subPath.endsWith('.vtt') || decodedUrl.toLowerCase().includes('.vtt');
      let streamContentType = response.headers.get('content-type') || (isVtt ? 'text/vtt; charset=utf-8' : (isExplicitMp4 ? 'video/mp4' : (subPath.endsWith('.ts') ? 'video/mp2t' : 'video/mp4')));
      if (isVtt) streamContentType = 'text/vtt; charset=utf-8';
      if (isExplicitMp4) streamContentType = 'video/mp4';
        
        // Unwrap disguised image segments (TikTok CDN PNGs, FlixCloud WebP, etc.)
        const flixImageSegmentXorKey = new Uint8Array([157, 42, 241, 71, 179, 142, 92, 112, 166, 25, 228, 59, 216, 98, 15, 197]);
        const body = new Uint8Array(arrayBuffer);
        
        let offset = 0;
        let needsXor = false;

        // 1. Direct MPEG-TS check: 0x47 at index 0
        if (body.length > 0 && body[0] === 0x47) {
          offset = 0;
          needsXor = false;
        } else {
          // 2. Scan first 1024 bytes for 188-byte MPEG-TS packet sync pattern (0x47 ... 0x47 ... 0x47)
          const scanLimit = Math.min(body.length - 376, 1024);
          for (let i = 0; i < scanLimit; i++) {
            if (body[i] === 0x47 && body[i + 188] === 0x47 && body[i + 376] === 0x47) {
              offset = i;
              needsXor = false;
              break;
            }
          }

          // 3. Fallback: Check if it's XOR encrypted with FlixCloud key
          if (offset === 0 && body.length > 12) {
            const isWebp = body[0] === 0x52 && body[1] === 0x49 && body[2] === 0x46 && body[3] === 0x46 && body[8] === 0x57 && body[9] === 0x45 && body[10] === 0x42 && body[11] === 0x50;
            const isPng = body[0] === 0x89 && body[1] === 0x50 && body[2] === 0x4e && body[3] === 0x47;
            const candidateOffset = isWebp ? 12 : (isPng ? 8 : 0);
            if (candidateOffset > 0 && ((body[candidateOffset] ^ flixImageSegmentXorKey[0]) === 0x47)) {
              offset = candidateOffset;
              needsXor = true;
            }
          }
        }
        
        if (offset > 0 || needsXor) {
          const out = new Uint8Array(body.buffer, body.byteOffset + offset);
          if (needsXor) {
            for (let i = 0; i < out.length; i++) {
              out[i] ^= flixImageSegmentXorKey[i % flixImageSegmentXorKey.length];
            }
          }
          arrayBuffer = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
          streamContentType = 'video/mp2t';
        }

        const totalBytes = arrayBuffer.byteLength;
        let status = response.status;
        const respHeaders: Record<string, string> = {
          'Content-Type': streamContentType,
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length',
          'Accept-Ranges': 'bytes',
          'Content-Length': totalBytes.toString(),
        };

        const upstreamContentRange = response.headers.get('content-range');
        if (upstreamContentRange) {
          respHeaders['Content-Range'] = upstreamContentRange;
          if (status === 200) status = 206;
        } else if (clientRange && status === 200) {
          status = 206;
          respHeaders['Content-Range'] = `bytes 0-${totalBytes - 1}/${totalBytes}`;
        }

        return new NextResponse(arrayBuffer, {
          status: status,
          headers: respHeaders,
        });
      }

    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  } catch (err: any) {
    console.error('[stream API error]:', err);
    return NextResponse.json({ error: sanitizeErrorMessage(err, 'Stream service error') }, { status: 500 });
  }
}
