'use client';

import { useRef, useState, useEffect } from 'react';
import Link from 'next/link';
import { saveWatchlist, getResumeHref, isUpcomingMedia, getMediaPosterUrl } from '../../utils/userStorage';
import styles from './PosterCarousel.module.css';
import GlareHover from '../reactbits/GlareHover';

interface Movie {
  id: number;
  title?: string;
  name?: string;
  poster_path?: string;
  backdrop_path?: string;
  poster?: string;
  vote_average: number;
  release_date?: string;
  first_air_date?: string;
  media_type?: string;
  season?: number;
  episode?: number;
  last_season?: number;
  last_episode?: number;
  episodeId?: string;
  playerType?: 'standard' | 'vip' | 'anime';
  server?: string;
  audioType?: string;
  currentTime?: number;
  duration?: number;
  progress?: number;
  genres?: any[];
  genre_ids?: number[];
  original_language?: string;
  origin_country?: string[];
}

interface PosterCarouselProps {
  title: string;
  movies: Movie[];
  viewAllLink?: string;
  onClear?: () => void;
  onRemoveItem?: (id: number) => void;
  isContinueWatching?: boolean;
  isLoading?: boolean;
}

export default function PosterCarousel({ title, movies, viewAllLink, onClear, onRemoveItem, isContinueWatching, isLoading }: PosterCarouselProps) {
  const carouselRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);
  const [savedIds, setSavedIds] = useState<number[]>([]);

  const isContinue = isContinueWatching ?? (title.toLowerCase().includes('continue') || Boolean(onRemoveItem));

  useEffect(() => {
    const syncSaved = () => {
      if (typeof window === 'undefined') return;
      try {
        const saved = JSON.parse(localStorage.getItem('saved_items') || '[]');
        if (Array.isArray(saved)) setSavedIds(saved.map((item) => item.id));
      } catch {
        setSavedIds([]);
      }
    };
    syncSaved();
    window.addEventListener('storage', syncSaved);
    return () => window.removeEventListener('storage', syncSaved);
  }, []);

  const toggleSaved = (event: React.MouseEvent, movie: Movie) => {
    event.preventDefault();
    event.stopPropagation();
    const nextIds = savedIds.includes(movie.id)
      ? savedIds.filter((id) => id !== movie.id)
      : [...savedIds, movie.id];
    let saved: Movie[] = [];
    try {
      const parsed = JSON.parse(localStorage.getItem('saved_items') || '[]');
      if (Array.isArray(parsed)) saved = parsed;
    } catch {
      saved = [];
    }
    const nextItems = nextIds.includes(movie.id)
      ? [...saved.filter((item: Movie) => item.id !== movie.id), movie]
      : saved.filter((item: Movie) => item.id !== movie.id);
    setSavedIds(nextIds);
    saveWatchlist(nextItems);
  };

  const checkScroll = () => {
    if (carouselRef.current) {
      const { scrollLeft, scrollWidth, clientWidth } = carouselRef.current;
      setCanScrollLeft(scrollLeft > 0);
      setCanScrollRight(Math.ceil(scrollLeft) < scrollWidth - clientWidth - 5);
    }
  };

  useEffect(() => {
    checkScroll();
    let rafId = 0;
    const onResize = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(checkScroll);
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      window.removeEventListener('resize', onResize);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [movies]);

  const getScrollAmount = () => {
    if (!carouselRef.current) return 300;
    const cards = carouselRef.current.children;
    if (cards.length > 1) {
      const card1 = cards[0] as HTMLElement;
      const card2 = cards[1] as HTMLElement;
      return card2.offsetLeft - card1.offsetLeft;
    } else if (cards.length === 1) {
      return (cards[0] as HTMLElement).offsetWidth;
    }
    return 300;
  };

  const scrollLeft = () => {
    if (carouselRef.current) {
      carouselRef.current.scrollBy({ left: -getScrollAmount(), behavior: 'smooth' });
    }
  };

  const scrollRight = () => {
    if (carouselRef.current) {
      carouselRef.current.scrollBy({ left: getScrollAmount(), behavior: 'smooth' });
    }
  };

  if (isLoading) {
    return (
      <div className={styles.container} aria-label={`Loading ${title}`}>
        <div className={styles.header}>
          <div className={styles.titleWrapper}>
            <h2 className={styles.title}>{title}</h2>
          </div>
        </div>
        <div className={styles.carousel} style={{ overflow: 'hidden' }}>
          {[...Array(6)].map((_, i) => (
            <div key={`skel-carousel-${i}`} className={styles.skeletonCard}>
              <div className={styles.skeletonShimmer} />
              <div className={styles.skeletonTopRow}>
                <div className={styles.skeletonBadge} />
                <div className={styles.skeletonBookmark} />
              </div>
              <div className={styles.skeletonBottomInfo}>
                <div className={styles.skeletonTitle} />
                <div className={styles.skeletonMeta} />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (!movies || movies.length === 0) return null;

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div className={styles.titleWrapper}>
          {title && <h2 className={styles.title}>{title}</h2>}
        </div>

        <div className={styles.controls}>
          {onClear && (
            <button
              type="button"
              onClick={onClear}
              className={styles.clearBtn}
              title="Clear history"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </svg>
              Clear
            </button>
          )}
          {viewAllLink && (
            <Link href={viewAllLink} prefetch={false} className={styles.viewAll}>View All</Link>
          )}
        </div>
      </div>

      <div className={styles.carouselWrapper}>
        <button 
          className={`${styles.navBtn} ${styles.leftBtn}`} 
          onClick={scrollLeft}
          disabled={!canScrollLeft}
          aria-label="Previous"
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
        
        <button 
          className={`${styles.navBtn} ${styles.rightBtn}`} 
          onClick={scrollRight}
          disabled={!canScrollRight}
          aria-label="Next"
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path d="M9 18l6-6-6-6" />
          </svg>
        </button>

        <div 
          className={styles.carousel} 
          ref={carouselRef}
          onScroll={checkScroll}
        >
        {movies.map((movie, idx) => {
          const displayTitle = movie.title || movie.name;
          const displayDate = movie.release_date || movie.first_air_date;
          const year = displayDate ? displayDate.split('-')[0] : '';
          const rating = movie.vote_average ? movie.vote_average.toFixed(1) : '8.0';

          const isTV = movie.media_type === 'tv' || Boolean(movie.name && !movie.title);
          const season = movie.last_season || movie.season || 1;
          const episode = movie.last_episode || movie.episode || 1;

          const isAnime =
            movie.media_type === 'anime' ||
            movie.playerType === 'anime' ||
            ((movie?.genres?.some((g: any) => g.id === 16 || g.name === 'Animation') || movie?.genre_ids?.includes(16)) &&
              (movie?.original_language === 'ja' || movie?.origin_country?.includes('JP')));

          const detailsHref = movie.media_type === 'anime' ? `/anime/${movie.id}` : isTV ? `/tv/${movie.id}` : `/movie/${movie.id}`;
          const linkHref = isContinue ? getResumeHref(movie) : detailsHref;

          const progressPercent = movie.progress || (movie.currentTime && movie.duration ? Math.round((movie.currentTime / movie.duration) * 100) : 0);
          
          return (
            <Link href={linkHref} key={movie.id} prefetch={false} className={styles.card}>
              <GlareHover
                width="100%"
                height="100%"
                background="transparent"
                borderColor="transparent"
                borderRadius="12px"
                glareColor="#ffffff"
                glareOpacity={0.3}
                glareAngle={-30}
                glareSize={300}
                transitionDuration={450}
                playOnce={false}
              >
                <img
                  src={getMediaPosterUrl(movie)}
                  alt={displayTitle}
                  className={styles.poster}
                  loading={idx < 5 ? 'eager' : 'lazy'}
                  decoding="async"
                  onError={(e) => {
                    const target = e.currentTarget;
                    if (movie.backdrop_path && !target.src.includes(movie.backdrop_path)) {
                      target.src = movie.backdrop_path.startsWith('http')
                        ? movie.backdrop_path
                        : `https://image.tmdb.org/t/p/w780${movie.backdrop_path}`;
                    } else {
                      target.src = 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=800&auto=format&fit=crop';
                    }
                  }}
                />
                <div className={styles.overlay}></div>

                {isContinue && (
                  <div className={styles.playOverlay}>
                    <div className={styles.playIconCircle}>
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                        <polygon points="6 3 20 12 6 21 6 3" />
                      </svg>
                    </div>
                  </div>
                )}

                {isContinue && progressPercent > 0 && (
                  <div className={styles.progressBarWrapper}>
                    <div
                      className={styles.progressBarFill}
                      style={{ width: `${Math.min(100, Math.max(4, progressPercent))}%` }}
                    />
                  </div>
                )}

                {onRemoveItem && (
                  <button
                    type="button"
                    className={styles.removeBtn}
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      onRemoveItem(movie.id);
                    }}
                    title="Remove from history"
                    aria-label="Remove item"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                      <path d="M18 6L6 18M6 6l12 12" />
                    </svg>
                  </button>
                )}

                <button
                  type="button"
                  className={`${styles.bookmark} ${savedIds.includes(movie.id) ? styles.bookmarked : ''}`}
                  onClick={(event) => toggleSaved(event, movie)}
                  aria-label={savedIds.includes(movie.id) ? 'Remove from saved' : 'Save poster'}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
                  </svg>
                </button>

                <div className={styles.info}>
                  {!isContinue && isUpcomingMedia(movie) ? (
                    <div className={styles.rating} style={{ background: 'linear-gradient(135deg, rgba(255, 255, 255, 0.95), rgba(203, 213, 225, 0.95))', color: '#000000', fontWeight: 800 }}>
                      SOON
                    </div>
                  ) : movie.vote_average > 0 ? (
                    <div className={styles.rating}>{rating}</div>
                  ) : null}
                  <h3 className={styles.movieTitle}>{displayTitle}</h3>
                  {isContinue && isTV ? (
                    <p className={styles.year}>
                      S{season} E{episode}
                      {movie.playerType === 'vip' ? ' • VIP' : isAnime ? ' • Anime' : ''}
                    </p>
                  ) : isContinue && !isTV && movie.playerType === 'vip' ? (
                    <p className={styles.year}>VIP Cinema</p>
                  ) : year ? (
                    <p className={styles.year}>{year}</p>
                  ) : null}
                </div>
              </GlareHover>
            </Link>
          );
        })}
        </div>
      </div>
    </div>
  );
}
