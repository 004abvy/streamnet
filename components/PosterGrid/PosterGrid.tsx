import { useState, useEffect } from 'react';
import Link from 'next/link';
import { saveWatchlist, isUpcomingMedia } from '../../utils/userStorage';
import { useAuth } from '../../context/AuthContext';
import styles from './PosterGrid.module.css';
import GlareHover from '../reactbits/GlareHover';

interface Movie {
  id: number;
  title?: string;
  name?: string;
  poster_path?: string;
  vote_average?: number;
  release_date?: string;
  first_air_date?: string;
  media_type?: string;
  genre_ids?: number[];
  adult?: boolean;
  isAdult?: boolean;
}

interface PosterGridProps {
  title: string;
  movies: Movie[];
  gridColumns?: number;
  square?: boolean;
  isLoading?: boolean;
}

export default function PosterGrid({ title, movies, gridColumns, square = false, isLoading }: PosterGridProps) {
  const { user, googleLogin } = useAuth();
  const [savedIds, setSavedIds] = useState<number[]>([]);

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

  if (isLoading) {
    return (
      <section className={styles.container}>
        {title ? <h2 className={styles.title}>{title}</h2> : null}
        <div
          className={`${styles.grid} ${gridColumns === 4 ? styles.grid4 : ''} ${gridColumns === 2 ? styles.grid2 : ''}`}
        >
          {[...Array(gridColumns === 4 ? 8 : 10)].map((_, i) => (
            <div key={`skel-${i}`} className={`${styles.skeletonCard} ${square ? styles.squareCard : ''}`}>
              <div className={styles.skeletonShimmerWave} />
              <div className={styles.skeletonTopRow}>
                <div className={styles.skeletonBadge} />
                <div className={styles.skeletonBookmark} />
              </div>
              <div className={styles.skeletonCardOverlay}>
                <div className={styles.skeletonCardTitle} />
                <div className={styles.skeletonCardMeta} />
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (!movies || movies.length === 0) return null;

  return (
    <div className={styles.container}>
      {title && <h2 className={styles.title}>{title}</h2>}
      <div
        className={`${styles.grid} ${gridColumns === 4 ? styles.grid4 : ''} ${gridColumns === 2 ? styles.grid2 : ''}`}
      >
        {movies.map((movie, idx) => {
          const displayTitle = movie.title || movie.name;
          const displayDate = movie.release_date || movie.first_air_date;
          const year = displayDate ? displayDate.split('-')[0] : '';
          const rating = movie.vote_average ? movie.vote_average.toFixed(1) : '8.0';

          const isAdultContent = Boolean(movie.adult || movie.isAdult);
          const isAnimeDirect = movie.media_type === 'anime';
          const isTV = movie.media_type === 'tv' || (movie.name && !movie.title);
          const linkHref = isAnimeDirect ? `/anime/${movie.id}` : isTV ? `/tv/${movie.id}` : `/movie/${movie.id}`;
          const posterSrc = movie.poster_path
            ? (movie.poster_path.startsWith('http') ? movie.poster_path : `https://image.tmdb.org/t/p/w780${movie.poster_path}`)
            : 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=800&auto=format&fit=crop';

          return (
            <Link
              href={linkHref}
              key={`${movie.media_type || 'media'}-${movie.id}`}
              prefetch={false}
              onClick={(e) => {
                if (isAdultContent && !user) {
                  e.preventDefault();
                  googleLogin();
                }
              }}
              className={`${styles.card} ${square ? styles.squareCard : ''}`}
            >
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
                  src={posterSrc}
                  alt={displayTitle}
                  className={styles.poster}
                  style={isAdultContent ? { filter: 'blur(22px) brightness(0.45)', transform: 'scale(1.12)' } : undefined}
                  loading={idx < 8 ? 'eager' : 'lazy'}
                  decoding="async"
                />
                {isAdultContent && (
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      padding: '12px',
                      textAlign: 'center',
                      background: 'rgba(10, 10, 14, 0.45)',
                      zIndex: 2,
                      pointerEvents: 'none',
                    }}
                  >
                    <span
                      style={{
                        padding: '4px 10px',
                        borderRadius: '9999px',
                        fontSize: '12px',
                        fontWeight: 800,
                        letterSpacing: '0.06em',
                        background: 'rgba(220, 38, 38, 0.85)',
                        color: '#ffffff',
                        border: '1px solid rgba(255,255,255,0.2)',
                      }}
                    >
                      18+
                    </span>
                    <span style={{ fontSize: '11px', color: 'rgba(255,255,255,0.85)', fontWeight: 600 }}>
                      {user ? '18+ Poster Hidden' : 'Sign in with Google to view'}
                    </span>
                  </div>
                )}
                <div className={styles.overlay}></div>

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
                  {isUpcomingMedia(movie) ? (
                    <div className={styles.rating} style={{ background: 'linear-gradient(135deg, rgba(255, 255, 255, 0.95), rgba(203, 213, 225, 0.95))', color: '#000000', fontWeight: 800 }}>
                      SOON
                    </div>
                  ) : (movie.vote_average ?? 0) > 0 ? (
                    <div className={styles.rating}>{rating}</div>
                  ) : null}
                  <h3 className={styles.movieTitle}>{displayTitle}</h3>
                  {year && <p className={styles.year}>{year}</p>}
                </div>
              </GlareHover>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
