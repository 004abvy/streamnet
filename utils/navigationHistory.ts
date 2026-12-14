const ORIGIN_KEY = 'streamnet_last_origin';
const BROWSE_KEY = 'streamnet_last_browse';

const NON_ORIGIN_PREFIXES = [
  '/watch',
  '/movie/',
  '/tv/',
  '/anime/',
  '/login',
  '/signup',
  '/reset-password',
  '/verify-email',
];

function isOriginPath(path: string): boolean {
  if (!path || !path.startsWith('/')) return false;
  const pathname = path.split('?')[0];
  return !NON_ORIGIN_PREFIXES.some((prefix) =>
    prefix.endsWith('/') ? pathname.startsWith(prefix) : pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

/**
 * Records the current browse/search/home URL as the origin to return to
 * when navigating back from an About/Details page.
 */
export function recordOriginRoute(explicitPath?: string): void {
  if (typeof window === 'undefined') return;
  const fullPath = explicitPath ?? `${window.location.pathname}${window.location.search}`;
  if (!isOriginPath(fullPath)) return;

  try {
    sessionStorage.setItem(ORIGIN_KEY, fullPath);
    if (!fullPath.startsWith('/provider/')) {
      sessionStorage.setItem(BROWSE_KEY, fullPath);
    }
  } catch {}
}

/**
 * Returns the browse/search/home URL where the user opened an About/Details page from.
 */
export function getAboutBackHref(fallback: string = '/'): string {
  if (typeof window === 'undefined') return fallback;
  try {
    const saved = sessionStorage.getItem(ORIGIN_KEY);
    if (saved && isOriginPath(saved)) {
      return saved;
    }
  } catch {}
  return fallback;
}

/**
 * Returns the non-provider browse URL to return to from a /provider/[id] page.
 */
export function getProviderBackHref(fallback: string = '/'): string {
  if (typeof window === 'undefined') return fallback;
  try {
    const saved = sessionStorage.getItem(BROWSE_KEY);
    if (saved && isOriginPath(saved) && !saved.startsWith('/provider/')) {
      return saved;
    }
  } catch {}
  return fallback;
}
