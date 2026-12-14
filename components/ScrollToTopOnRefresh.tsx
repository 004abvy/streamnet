'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { recordOriginRoute } from '../utils/navigationHistory';

export default function ScrollToTopOnRefresh() {
  const pathname = usePathname();

  useEffect(() => {
    recordOriginRoute();
  }, [pathname]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    if ('scrollRestoration' in window.history) {
      window.history.scrollRestoration = 'manual';
    }

    const resetScroll = () => {
      window.scrollTo(0, 0);
      if (document.body) document.body.scrollTop = 0;
      if (document.documentElement) document.documentElement.scrollTop = 0;
    };

    resetScroll();

    const handleBeforeUnload = () => {
      resetScroll();
    };

    // Capture current URL (including ?q=... on /search) right before any link navigation
    const handleCaptureOrigin = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('a[href]')) {
        recordOriginRoute();
      }
    };

    const handlePopState = () => {
      recordOriginRoute();
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handleBeforeUnload);
    window.addEventListener('load', resetScroll);
    window.addEventListener('popstate', handlePopState);
    document.addEventListener('click', handleCaptureOrigin, true);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handleBeforeUnload);
      window.removeEventListener('load', resetScroll);
      window.removeEventListener('popstate', handlePopState);
      document.removeEventListener('click', handleCaptureOrigin, true);
    };
  }, []);

  return null;
}
