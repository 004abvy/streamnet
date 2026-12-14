'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '../../context/AuthContext';
import { saveContinueWatching, getResumeHref, isUpcomingMedia, getFormattedReleaseDate } from '../../utils/userStorage';
import { getFontsList, getFontForMovie } from '../../utils/fontHelper';
import { getPosterGradient, getVibrantColor } from '../../utils/colorHelper';
import styles from './HeroCarousel.module.css';
import {
  Bell,
  User,
  Play,
  Bookmark,
  Share2,
  Calendar,
  Clock
} from 'lucide-react';

interface Movie {
  id: number;
  title?: string;
  name?: string;
  backdrop_path: string;
  poster_path?: string;
  overview: string;
  vote_average: number;
  release_date?: string;
  first_air_date?: string;
  media_type?: string;
  genres?: any[];
  genre_ids?: number[];
  original_language?: string;
  origin_country?: string[];
}

interface HeroCarouselProps {
  movies: Movie[];
  isLoading?: boolean;
}

const heroStylesCache: {
  fonts: Record<number, string>;
  colors: Record<number, string>;
  buttonColors: Record<number, string>;
} = {
  fonts: {},
  colors: {},
  buttonColors: {},
};

export default function HeroCarousel({ movies, isLoading }: HeroCarouselProps) {
  const router = useRouter();
  const { user, logout } = useAuth();
  const [currentIndex, setCurrentIndex] = useState(0);
  const [saved, setSaved] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [movieFonts, setMovieFonts] = useState<Record<number, string>>(() => heroStylesCache.fonts);
  const [movieColors, setMovieColors] = useState<Record<number, string>>(() => heroStylesCache.colors);
  const [movieButtonColors, setMovieButtonColors] = useState<Record<number, string>>(() => heroStylesCache.buttonColors);
  const [isStylesLoading, setIsStylesLoading] = useState(() => Object.keys(heroStylesCache.fonts).length === 0);

  const profileMenuTimerRef = useRef<NodeJS.Timeout | null>(null);

  const getUserInitial = () => {
    if (!user) return null;
    if (user.name && user.name.trim()) return user.name.trim().charAt(0).toUpperCase();
    if (user.email && user.email.trim()) return user.email.trim().charAt(0).toUpperCase();
    return 'U';
  };

  const handleProfileBtnClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!user) {
      router.push('/login');
    } else {
      setShowProfileMenu(!showProfileMenu);
    }
  };

  const handleMouseEnterProfile = () => {
    if (profileMenuTimerRef.current) {
      clearTimeout(profileMenuTimerRef.current);
      profileMenuTimerRef.current = null;
    }
    if (user) setShowProfileMenu(true);
  };

  const handleMouseLeaveProfile = () => {
    if (profileMenuTimerRef.current) {
      clearTimeout(profileMenuTimerRef.current);
    }
    profileMenuTimerRef.current = setTimeout(() => {
      setShowProfileMenu(false);
    }, 1000);
  };

  useEffect(() => {
    return () => {
      if (profileMenuTimerRef.current) {
        clearTimeout(profileMenuTimerRef.current);
      }
    };
  }, []);

  const visibleMovies = movies ? movies.slice(0, 5) : [];
  const loopMovies = visibleMovies.length > 1 ? [...visibleMovies, visibleMovies[0]] : visibleMovies;
  
  const visibleMovieIds = visibleMovies.map(m => m.id).join(',');

  useEffect(() => {
    let isMounted = true;
    if (!visibleMovies.length) {
      if (Object.keys(heroStylesCache.fonts).length === 0) {
        setIsStylesLoading(true);
      }
      return;
    }
    
    if (Object.keys(heroStylesCache.fonts).length === 0) {
      setIsStylesLoading(true);
    }

    async function loadFonts() {
      try {
        await getFontsList(); // pre-fetch once
        const fontMapping: Record<number, string> = {};
        const colorMapping: Record<number, string> = {};
        const buttonColorMapping: Record<number, string> = {};
        const fontFamilies = new Set<string>();

        await Promise.all(
          visibleMovies.map(async (movie) => {
            try {
              const fontPromise = getFontForMovie(movie.overview || '', movie.id);
              const colorPromise = movie.backdrop_path
                ? getPosterGradient(
                    movie.backdrop_path.startsWith('http')
                      ? movie.backdrop_path
                      : `https://image.tmdb.org/t/p/w300${movie.backdrop_path}`
                  )
                : Promise.resolve('linear-gradient(135deg, #ffffff, #e0e0e0)');
              const buttonColorPromise = movie.poster_path
                ? getVibrantColor(
                    movie.poster_path.startsWith('http')
                      ? movie.poster_path
                      : `https://image.tmdb.org/t/p/w300${movie.poster_path}`
                  )
                : Promise.resolve('#ffffff');

              const [font, color, buttonColor] = await Promise.all([
                fontPromise,
                colorPromise,
                buttonColorPromise,
              ]);

              if (font) {
                fontMapping[movie.id] = font;
                fontFamilies.add(font);
              }
              if (color) {
                colorMapping[movie.id] = color;
              }
              if (buttonColor) {
                buttonColorMapping[movie.id] = buttonColor;
              }
            } catch {
              // Preserve fallback hero typography/colors if a backdrop canvas extraction fails
            }
          })
        );

        if (!isMounted) return;
        heroStylesCache.fonts = { ...heroStylesCache.fonts, ...fontMapping };
        heroStylesCache.colors = { ...heroStylesCache.colors, ...colorMapping };
        heroStylesCache.buttonColors = { ...heroStylesCache.buttonColors, ...buttonColorMapping };

        setMovieFonts({ ...heroStylesCache.fonts });
        setMovieColors({ ...heroStylesCache.colors });
        setMovieButtonColors({ ...heroStylesCache.buttonColors });

        // Preload fonts by injecting link tags
        fontFamilies.forEach(fontFamily => {
          const fontId = `gfont-${fontFamily.replace(/[^a-zA-Z0-9]/g, '-')}`;
          if (!document.getElementById(fontId)) {
            const link = document.createElement('link');
            link.id = fontId;
            link.rel = 'stylesheet';
            link.href = `https://fonts.googleapis.com/css2?family=${fontFamily.replace(/ /g, '+')}:wght@400;700;800&display=swap`;
            document.head.appendChild(link);
          }
        });
        
        if (isMounted) setIsStylesLoading(false);
      } catch (err) {
        console.error('Error preloading fonts', err);
        if (isMounted) setIsStylesLoading(false);
      }
    }

    loadFonts();
    return () => { isMounted = false; };
  }, [visibleMovieIds]);

  useEffect(() => {
    if (loopMovies.length === 0) return;

    const interval = setInterval(() => {
      setCurrentIndex((prev) => {
        if (prev >= loopMovies.length - 1) {
          return 0;
        }
        return prev + 1;
      });
    }, 10000);

    return () => clearInterval(interval);
  }, [loopMovies.length]);

  if (isLoading) {
    return (
      <div className={styles.heroWrapper}>
        <div className={styles.skeletonHero} aria-label="Loading hero spotlight">
          <div className={styles.skeletonBackdropShimmer} />
        </div>
      </div>
    );
  }

  if (loopMovies.length === 0) {
    // If no movies are loaded yet, still render the skeleton to preserve layout height
    return (
      <div className={styles.heroWrapper}>
        <div className={styles.skeletonHero} aria-label="Loading hero spotlight">
          <div className={styles.skeletonBackdropShimmer} />
        </div>
      </div>
    );
  }

  const currentMovie = loopMovies[currentIndex] || loopMovies[0];
  const displayTitle = currentMovie.title || currentMovie.name || 'Featured Title';
  const isTvShow = currentMovie.media_type === 'tv' || !!currentMovie.first_air_date;

  const handleShare = () => {
    if (navigator.share) {
      navigator.share({
        title: displayTitle,
        url: window.location.href
      }).catch(() => {});
    } else {
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(window.location.href).catch(() => {});
        alert('Link copied to clipboard!');
      }
    }
  };

  return (
    <div className={styles.heroWrapper}>
      {loopMovies.map((movie, index) => (
        <div 
          key={`blur-${movie.id}-${index}`}
          className={styles.heroBackgroundBlur} 
          style={{ 
            backgroundImage: movie.backdrop_path
              ? `url(${movie.backdrop_path.startsWith('http') ? movie.backdrop_path : `https://image.tmdb.org/t/p/w780${movie.backdrop_path}`})`
              : 'none',
            opacity: currentIndex === index ? 1 : 0,
            transition: 'opacity 1s ease-in-out',
            willChange: currentIndex === index ? 'opacity' : 'auto'
          }}
        />
      ))}
      <div className={styles.container}>
        {/* Rounded Backdrop Frame (Clips backdrop image & top right actions) */}
        <div className={styles.backdropFrame}>
          {/* Top Right Actions Pill (Announcements, RiveAI, Profile) */}
          <div className={styles.topRightActions}>
            <button
              className={styles.topActionBtn}
              aria-label="Announcements"
              onClick={() => router.push('/announcements')}
            >
              <Bell size={18} />
              <span className={styles.topActionTooltip}>Announcements</span>
            </button>
            <div className={styles.topActionDivider} />

            <div
              style={{ position: 'relative' }}
              onMouseEnter={handleMouseEnterProfile}
              onMouseLeave={handleMouseLeaveProfile}
            >
              <button
                className={styles.topActionBtn}
                aria-label={user ? (user.name || user.email || 'Profile') : 'Sign In'}
                onClick={handleProfileBtnClick}
              >
                {user ? (
                  <span className={styles.userInitialBadge}>{getUserInitial()}</span>
                ) : (
                  <User size={18} />
                )}
                {!(user && showProfileMenu) && (
                  <span className={`${styles.topActionTooltip} ${styles.topActionTooltipRight}`}>
                    {user ? (user.name || 'Profile') : 'Sign In'}
                  </span>
                )}
              </button>

              {/* Glassmorphic Profile Dropdown Menu */}
              {user && showProfileMenu && (
                <div className={styles.profileDropdown}>
                  <div className={styles.profileHeader}>
                    <span className={styles.profileName}>{user.name || 'User'}</span>
                    <span className={styles.profileEmail}>{user.email || ''}</span>
                  </div>
                  <div className={styles.dropdownDivider} />
                  <Link href="/saved" prefetch={false} className={styles.dropdownItem} onClick={() => setShowProfileMenu(false)}>
                    Library / Bookmarks
                  </Link>
                  <Link href="/settings" prefetch={false} className={styles.dropdownItem} onClick={() => setShowProfileMenu(false)}>
                    Settings
                  </Link>
                  <div className={styles.dropdownDivider} />
                  <button
                    type="button"
                    className={`${styles.dropdownItem} ${styles.logoutItem}`}
                    onClick={() => {
                      setShowProfileMenu(false);
                      logout();
                    }}
                  >
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Carousel Track */}
          <div
            className={styles.track}
            style={{ transform: `translate3d(-${currentIndex * 100}%, 0, 0)` }}
          >
            {loopMovies.map((movie, index) => {
              const mobilePoster = movie.poster_path
                ? (movie.poster_path.startsWith('http') ? movie.poster_path : `https://image.tmdb.org/t/p/w780${movie.poster_path}`)
                : (movie.backdrop_path ? (movie.backdrop_path.startsWith('http') ? movie.backdrop_path : `https://image.tmdb.org/t/p/w780${movie.backdrop_path}`) : '');
              
              const desktopBackdrop = movie.backdrop_path
                ? (movie.backdrop_path.startsWith('http') ? movie.backdrop_path : `https://image.tmdb.org/t/p/w1280${movie.backdrop_path}`)
                : mobilePoster;

              return (
                <div key={`${movie.id}-${index}`} className={styles.slide}>
                  <picture className={styles.backdropPicture}>
                    {movie.poster_path && (
                      <source
                        media="(max-width: 768px)"
                        srcSet={mobilePoster}
                      />
                    )}
                    <source
                      media="(min-width: 769px)"
                      srcSet={desktopBackdrop}
                    />
                    <img
                      src={desktopBackdrop || mobilePoster}
                      alt={movie.title || movie.name || 'Hero'}
                      className={styles.backdrop}
                      loading="eager"
                      decoding="async"
                    />
                  </picture>
                  <div className={styles.overlay}></div>
                  <div className={styles.bottomGradient}></div>
                </div>
              );
            })}
          </div>

          {/* Dot Indicators at Bottom Right */}
          <div className={styles.indicators}>
            {visibleMovies.map((_, i) => (
              <div
                key={`dot-${i}`}
                className={`${styles.dot} ${i === (currentIndex % visibleMovies.length) ? styles.activeDot : ''}`}
                onClick={() => setCurrentIndex(i)}
              />
            ))}
          </div>
        </div>

        {/* Floating Bottom Center Movie Details Pill with Cutout Wrapping */}
        <div className={styles.cutoutWrapper}>
          <div 
            className={styles.floatingCard}
            style={{ fontFamily: movieFonts[currentMovie.id] ? `"${movieFonts[currentMovie.id]}", sans-serif` : 'inherit' }}
          >
            <div className={styles.mediaTypeTag} style={isUpcomingMedia(currentMovie) ? { backgroundImage: movieColors[currentMovie.id] || 'linear-gradient(135deg, #ffffff, #e0e0e0)', color: '#000000', fontWeight: 800, border: 'none', boxShadow: `0 0 14px ${movieButtonColors[currentMovie.id] ? movieButtonColors[currentMovie.id] + '88' : 'rgba(255, 255, 255, 0.4)'}` } : undefined}>
              {isUpcomingMedia(currentMovie) ? 'UPCOMING' : isTvShow ? 'SHOW' : 'MOVIE'}
            </div>

            <div className={styles.cardMainContent}>
              <h2 
                className={styles.cardTitle}
                style={{ 
                  backgroundImage: movieColors[currentMovie.id] || 'linear-gradient(135deg, #ffffff, #e0e0e0)',
                  WebkitBackgroundClip: 'text',
                  WebkitTextFillColor: 'transparent',
                  backgroundClip: 'text',
                  letterSpacing: '0.05em',
                  fontSize: displayTitle.length > 35 ? 'clamp(1rem, 1.5vw, 1.4rem)' : displayTitle.length > 20 ? 'clamp(1.2rem, 2vw, 1.8rem)' : 'clamp(1.4rem, 3vw, 2.2rem)'
                }}
              >
                {displayTitle}
              </h2>
              
              <div className={styles.cardActions}>
                {isUpcomingMedia(currentMovie) ? (
                  <Link
                    href={isTvShow ? `/tv/${currentMovie.id}` : `/movie/${currentMovie.id}`}
                    prefetch={false}
                    className={styles.watchBtn}
                    style={{ 
                      backgroundColor: movieButtonColors[currentMovie.id] || '#ffffff',
                      color: '#000000', 
                      border: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      boxShadow: `0 0 16px ${movieButtonColors[currentMovie.id] ? movieButtonColors[currentMovie.id] + '66' : 'rgba(255, 255, 255, 0.4)'}`
                    }}
                  >
                    <Calendar size={14} /> Upcoming • {getFormattedReleaseDate(currentMovie)}
                  </Link>
                ) : (
                  <Link
                    href={(() => {
                      if (!currentMovie) return '/';
                      try {
                        const stored = localStorage.getItem('continueWatching');
                        if (stored) {
                          const list = JSON.parse(stored);
                          const match = Array.isArray(list) && list.find((m: any) => String(m.id) === String(currentMovie.id));
                          if (match) return getResumeHref(match);
                        }
                      } catch {}
                      const isAnime = (currentMovie?.genres?.some((g: any) => g.id === 16 || g.name === 'Animation') || currentMovie?.genre_ids?.includes(16)) && (currentMovie?.original_language === 'ja' || currentMovie?.origin_country?.includes('JP'));
                      if (isAnime) return isTvShow ? `/tv/${currentMovie.id}?playAnime=true` : `/movie/${currentMovie.id}?playAnime=true`;
                      return isTvShow ? `/watch/tv/${currentMovie.id}/1/1` : `/watch/${currentMovie.id}`;
                    })()}
                    prefetch={false}
                    className={styles.watchBtn}
                    style={{ backgroundColor: movieButtonColors[currentMovie.id] || '#ffffff', color: '#000000', border: 'none' }}
                    onClick={() => {
                      try {
                        const stored = localStorage.getItem('continueWatching');
                        let list = stored ? JSON.parse(stored) : [];
                        const existing = list.find((m: any) => String(m.id) === String(currentMovie.id));
                        list = list.filter((m: any) => String(m.id) !== String(currentMovie.id));
                        list.unshift({
                          ...currentMovie,
                          ...existing,
                          media_type: isTvShow ? 'tv' : 'movie',
                        });
                        if (list.length > 20) list.pop();
                        saveContinueWatching(list);
                      } catch (e) {
                        console.error('Failed to save to continue watching', e);
                      }
                    }}
                  >
                    <Play size={14} fill="currentColor" /> Watch
                  </Link>
                )}

                <Link
                  href={isTvShow ? `/tv/${currentMovie.id}` : `/movie/${currentMovie.id}`}
                  prefetch={false}
                  className={styles.detailsBtn}
                  style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)', border: `1px solid ${movieButtonColors[currentMovie.id] || '#ffffff'}`, color: '#ffffff' }}
                >
                  Details
                </Link>

                <button
                  className={styles.iconActionBtn}
                  title={saved ? 'Remove Bookmark' : 'Add Bookmark'}
                  onClick={() => setSaved(!saved)}
                >
                  <Bookmark size={16} fill={saved ? '#ffffff' : 'none'} color={saved ? '#ffffff' : '#a1a1aa'} />
                </button>

                <button
                  className={styles.iconActionBtn}
                  title="Share Title"
                  onClick={handleShare}
                >
                  <Share2 size={16} />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
