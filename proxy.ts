import { NextResponse, type NextRequest } from 'next/server';
import { checkRateLimit, getClientIp, verifyInternalRequestToken } from './lib/security';

// Known bots, AI coding/scraping agents, crawlers, CLI clients, and headless browsers
const BLOCKED_AGENT_PATTERNS = [
  /bot/i,
  /spider/i,
  /crawl/i,
  /scraper/i,
  /headless/i,
  /puppeteer/i,
  /playwright/i,
  /selenium/i,
  /phantomjs/i,
  /python-requests/i,
  /python-urllib/i,
  /aiohttp/i,
  /httpx/i,
  /httpie/i,
  /scrapy/i,
  /curl/i,
  /libcurl/i,
  /wget/i,
  /postman/i,
  /insomnia/i,
  /bruno/i,
  /go-http-client/i,
  /java\//i,
  /libwww-perl/i,
  /httpclient/i,
  /okhttp/i,
  /guzzlehttp/i,
  /undici/i,
  /node-fetch/i,
  /axios/i,
  /got\//i,
  /gptbot/i,
  /chatgpt/i,
  /oai-searchbot/i,
  /openai/i,
  /claude/i,
  /anthropic/i,
  /cohere/i,
  /diffbot/i,
  /firecrawl/i,
  /jina/i,
  /apify/i,
  /brightdata/i,
  /zenrows/i,
  /bytespider/i,
  /ccbot/i,
  /perplexity/i,
  /meta-externalagent/i,
];

function isSameOriginUrl(urlStr: string | null, expectedOrigin: string): boolean {
  if (!urlStr) return false;
  try {
    return new URL(urlStr).origin === expectedOrigin;
  } catch {
    return false;
  }
}

export function proxy(request: NextRequest) {
  const userAgent = request.headers.get('user-agent') || '';
  const pathname = request.nextUrl.pathname;
  const expectedOrigin = request.nextUrl.origin;
  const originHeader = request.headers.get('origin');
  const refererHeader = request.headers.get('referer');
  const secFetchSite = request.headers.get('sec-fetch-site') || '';
  const isInternal = verifyInternalRequestToken(request.headers.get('x-sn-internal'));
  const isSameOriginRequest = !originHeader || originHeader === expectedOrigin;

  // Handle CORS preflight OPTIONS requests only for same-origin callers
  if (request.method === 'OPTIONS') {
    if (!isSameOriginRequest) {
      return new NextResponse('Forbidden', { status: 403 });
    }
    const corsHeaders: Record<string, string> = {
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS, HEAD',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      Vary: 'Origin',
    };
    if (originHeader) {
      corsHeaders['Access-Control-Allow-Origin'] = originHeader;
    }
    return new NextResponse(null, { status: 204, headers: corsHeaders });
  }

  // Exempt stream, direct, and subtitle proxy endpoints from strict UA/navigate checks for native players
  const isMediaEndpoint =
    pathname.startsWith('/api/stream') ||
    pathname.startsWith('/api/direct/') ||
    pathname.startsWith('/api/subtitle') ||
    pathname.startsWith('/api/rive-provider') ||
    pathname.startsWith('/api/proxy');

  // 1. Block known AI agents, scrapers, and automated HTTP clients
  if (userAgent && !isMediaEndpoint && !isInternal) {
    const isAutomatedAgent = BLOCKED_AGENT_PATTERNS.some((pattern) => pattern.test(userAgent));
    if (isAutomatedAgent) {
      return new NextResponse('Access Denied: Automated agent access is restricted.', {
        status: 403,
        headers: {
          'Content-Type': 'text/plain',
          'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet',
        },
      });
    }
  }

  // 2. API protection: anti-hotlinking, anti-scraping, & rate limiting
  if (pathname.startsWith('/api/') && !isInternal) {
    // Never allow cross-site requests or forged external origins/referers on any API route
    if (
      secFetchSite === 'cross-site' ||
      (originHeader && originHeader !== expectedOrigin) ||
      (refererHeader && !isSameOriginUrl(refererHeader, expectedOrigin))
    ) {
      return new NextResponse('Access Denied: Cross-origin API access is restricted.', {
        status: 403,
        headers: { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff' },
      });
    }

    if (!isMediaEndpoint) {
      if (!userAgent) {
        return new NextResponse('Access Denied', { status: 403 });
      }

      // In production, require browser same-origin signal on extractor & metadata APIs
      if (process.env.NODE_ENV === 'production') {
        const hasBrowserSameOriginSignal =
          secFetchSite === 'same-origin' ||
          originHeader === expectedOrigin ||
          isSameOriginUrl(refererHeader, expectedOrigin);

        if (!hasBrowserSameOriginSignal) {
          return new NextResponse('Access Denied: Direct API scraping is prohibited.', {
            status: 403,
            headers: { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff' },
          });
        }
      }

      const clientIp = getClientIp(request);
      const rateCheck = checkRateLimit(`proxy_api_${clientIp}`, 180, 60000);
      if (!rateCheck.allowed) {
        return new NextResponse('Too Many Requests: Rate limit exceeded', {
          status: 429,
          headers: {
            'Retry-After': '30',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }
    }
  }

  const response = NextResponse.next();

  // 3. Security & Anti-Indexing Headers
  response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet, notranslate, noimageindex');
  if (!isMediaEndpoint) {
    response.headers.set('X-Content-Type-Options', 'nosniff');
  }
  response.headers.set('X-Frame-Options', 'SAMEORIGIN');
  response.headers.set('X-Permitted-Cross-Domain-Policies', 'none');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  if (pathname.startsWith('/api/')) {
    response.headers.set('Cross-Origin-Resource-Policy', 'same-site');
    if (originHeader && originHeader === expectedOrigin) {
      response.headers.set('Access-Control-Allow-Origin', originHeader);
      response.headers.set('Vary', 'Origin');
    }
    if (!isMediaEndpoint) {
      response.headers.set('Cache-Control', 'no-store');
    }
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except static files, favicon, etc.
     */
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
};
