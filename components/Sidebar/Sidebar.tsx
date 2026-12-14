'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '../../context/AuthContext';
import styles from './Sidebar.module.css';
import {
  Home,
  Search,
  Film,
  Monitor,
  Trophy,
  Tv,
  Radio,
  BookOpen,
  Swords,
  VenetianMask,
  FolderOpen,
  Library,
  Settings,
  Menu,
  Bell,
  User,
  X
} from 'lucide-react';

export default function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [query, setQuery] = useState('');
  const [isExpanded, setIsExpanded] = useState(false);
  const collapseTimerRef = useRef<NodeJS.Timeout | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const handleMouseEnter = () => {
    if (collapseTimerRef.current) {
      clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    setIsExpanded(true);
  };

  const handleMouseLeave = () => {
    if (collapseTimerRef.current) {
      clearTimeout(collapseTimerRef.current);
    }
    collapseTimerRef.current = setTimeout(() => {
      setIsExpanded(false);
    }, 200);
  };

  useEffect(() => {
    return () => {
      if (collapseTimerRef.current) {
        clearTimeout(collapseTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (showSearch && searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [showSearch]);

  const handleSearchSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (query.trim()) {
      router.push(`/search?q=${encodeURIComponent(query.trim())}`);
      setShowSearch(false);
      setMobileMenuOpen(false);
    }
  };

  useEffect(() => {
    if (mobileMenuOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [mobileMenuOpen]);

  useEffect(() => {
    setMobileMenuOpen(false);
    setShowSearch(false);
    setQuery('');
  }, [pathname]);

  const sidebarLinks = [
    { label: 'Home', link: '/', icon: Home },
    { label: 'Search', link: '/search', action: 'search', icon: Search },
    { label: 'Movies', link: '/movies', icon: Film },
    { label: 'TV Shows', link: '/tv', icon: Monitor },
    { label: 'Live TV', link: '/live-tv', icon: Tv },
    { label: 'Anime', link: '/anime', icon: Swords },
    { label: 'Collections', link: '/collections', icon: FolderOpen },
    { label: 'Library', link: '/saved', icon: Library },
    { label: 'Announcements', link: '/announcements', icon: Bell }
  ];

  const activeIndex = sidebarLinks.findIndex(item => {
    if (!item.link) return false;
    if (item.link === '/') return pathname === '/';
    if (item.link === '/movies' && pathname.startsWith('/movie/')) return true;
    return pathname.startsWith(item.link);
  });
  const currentActiveIndex = activeIndex === -1 ? 0 : activeIndex;

  const isPathActive = (link?: string) => {
    if (!link) return false;
    if (link === '/') return pathname === '/';
    if (link === '/movies' && pathname.startsWith('/movie/')) return true;
    return pathname.startsWith(link);
  };

  const getIconColor = (link?: string, isAi?: boolean) => {
    if (isAi) return '#ffffff';
    return isPathActive(link) ? '#ffffff' : 'rgba(255, 255, 255, 0.75)';
  };

  const isWatchPage = pathname?.startsWith('/watch');

  return (
    <>
      {/* Desktop Matte Clear Glass Sidebar (hidden on /watch) */}
      {!isWatchPage && (
        <aside
          className={`${styles.sidebar} ${isExpanded ? styles.sidebarExpanded : ''}`}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
        >
        <div className={styles.sidebarInner}>
          <div 
            className={styles.activeBubble}
            style={{
              transform: `translateY(${isExpanded ? currentActiveIndex * 48 + 2 : 3}px)`
            }}
          />
          {sidebarLinks.map((item, idx) => {
            const Icon = item.icon;
            const active = isPathActive(item.link);
            const isCurrentActive = idx === currentActiveIndex;

            const itemClass = `${styles.sidebarLink} ${active ? styles.activeLink : ''} ${!isCurrentActive ? styles.hiddenWhenCollapsed : ''
              }`;

            if (item.action === 'search') {
              return (
                <Link
                  key={item.label}
                  href={'/search'}
                  prefetch={false}
                  className={itemClass}
                  aria-label={item.label}
                >
                  <Icon size={22} color={getIconColor('/search')} />
                  <span className={styles.tooltip}>{item.label}</span>
                </Link>
              );
            }

            return (
              <Link
                key={item.label}
                href={item.link || '/'}
                prefetch={false}
                className={itemClass}
                aria-label={item.label}
              >
                <Icon size={22} color={getIconColor(item.link, (item as any).isAi)} />
                <span className={styles.tooltip}>{item.label}</span>
              </Link>
            );
          })}
        </div>
        </aside>
      )}

      {/* Desktop Search Overlay */}
      {!isWatchPage && showSearch && (
        <div className={styles.searchOverlay}>
          <div className={styles.searchContainer}>
            <form onSubmit={handleSearchSubmit} className={styles.searchForm}>
              <Search size={24} className={styles.searchIcon} />
              <input
                ref={searchInputRef}
                id="sidebar-search-input"
                name="q"
                type="text"
                placeholder="Search movies, tv..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className={styles.searchInput}
              />
              <button type="button" onClick={() => setShowSearch(false)} className={styles.closeSearchBtn}>
                <X size={24} />
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Mobile Bottom Bar */}
      <nav className={styles.bottomBar}>
        <Link href="/" prefetch={false} className={styles.bottomBarLink}>
          <Home color={getIconColor('/')} size={24} />
        </Link>
        <Link href="/search" prefetch={false} className={styles.bottomBarLink}>
          <Search size={24} color={getIconColor('/search')} />
        </Link>
        <Link href="/movies" prefetch={false} className={styles.bottomBarLink}>
          <Film color={getIconColor('/movies')} size={24} />
        </Link>
        <Link href="/tv" prefetch={false} className={styles.bottomBarLink}>
          <Monitor color={getIconColor('/tv')} size={24} />
        </Link>
        <Link href="/saved" prefetch={false} className={styles.bottomBarLink}>
          <Library color={getIconColor('/saved')} size={24} />
        </Link>
        <button className={styles.bottomBarLink} onClick={() => setMobileMenuOpen(!mobileMenuOpen)}>
          {mobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
        </button>
      </nav>

      {/* Mobile Dropdown / Overlay Menu */}
      {mobileMenuOpen && (
        <div className={styles.mobileDropdownOverlay}>
          <div className={styles.mobileDropdownContent}>
            <div className={styles.userProfileSection}>
              <div className={styles.userAvatar}>
                <User size={24} />
              </div>
              <div className={styles.userInfo}>
                {user ? (
                  <>
                    <div className={styles.userName}>{user.name || 'User'}</div>
                    <div className={styles.userSub} onClick={() => logout()}>Sign out</div>
                  </>
                ) : (
                  <>
                    <div className={styles.userName}>Guest User</div>
                    <Link href="/login" prefetch={false} className={styles.userSub}>Sign in to sync your profile</Link>
                  </>
                )}
              </div>
            </div>

            <div className={styles.menuGrid}>
              <div className={styles.menuColumn}>
                <h4 className={styles.menuGroupTitle}>MENU</h4>
                <Link href="/" prefetch={false} className={styles.menuItem}>
                  <Home size={18} /> Home
                </Link>
                <Link href="/search" prefetch={false} className={styles.menuItem} onClick={() => setMobileMenuOpen(false)}>
                  <Search size={18} /> Search
                </Link>
                <Link href="/saved" prefetch={false} className={styles.menuItem}>
                  <Library size={18} /> Library
                </Link>

                <h4 className={styles.menuGroupTitle} style={{ marginTop: '1.5rem' }}>SERVICES</h4>
                <Link href="/live-tv" prefetch={false} className={styles.menuItem}>
                  <Tv size={18} /> IPTV
                </Link>
              </div>

              <div className={styles.menuColumn}>
                <h4 className={styles.menuGroupTitle}>MEDIA</h4>
                <Link href="/movies" prefetch={false} className={styles.menuItem}>
                  <Film size={18} /> Movies
                </Link>
                <Link href="/tv" prefetch={false} className={styles.menuItem}>
                  <Monitor size={18} /> Tv shows
                </Link>
                <Link href="/anime" prefetch={false} className={styles.menuItem}>
                  <Swords size={18} /> Anime
                </Link>
                <Link href="/collections" prefetch={false} className={styles.menuItem}>
                  <FolderOpen size={18} /> Collections
                </Link>

                <h4 className={styles.menuGroupTitle} style={{ marginTop: '1.5rem' }}>SYSTEM</h4>
                <Link href="/announcements" prefetch={false} className={styles.menuItem}>
                  <Bell size={18} /> Announcements
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
