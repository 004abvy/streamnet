'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { saveWatchlist, saveContinueWatching, isUpcomingMedia } from '../../utils/userStorage';
import { getPosterGradient, getVibrantColor } from '../../utils/colorHelper';
import styles from './TrendingSection.module.css';
import GlareHover from '../reactbits/GlareHover';

interface TrendingItem {
  id: number;
  title?: string;
  name?: string;
  overview?: string;
  poster_path?: string;
  backdrop_path?: string;
  vote_average?: number;
  release_date?: string;
  first_air_date?: string;
  media_type?: string;
}

interface TrendingSectionProps {
  title: string;
  items: TrendingItem[];
  viewAllLink?: string;
  isLoading?: boolean;
}

export default function TrendingSection({ title, items, viewAllLink, isLoading }: TrendingSectionProps) {
  const ITEMS_PER_PAGE = 9;

  const [itemColors, setItemColors] = useState<Record<number, string>>({});
  const [itemGradients, setItemGradients] = useState<Record<number, string>>({});

  useEffect(() => {
    if (!items || items.length === 0) return;
    let isMounted = true;

    const loadColors = async () => {
      const upcomingItems = items.filter(isUpcomingMedia);
      if (upcomingItems.length === 0) return;

      const vibrantMap: Record<number, string> = {};
      const gradientMap: Record<number, string> = {};

      const promises = upcomingItems.map(async (item) => {
        const imgUrl = item.poster_path
          ? `https://image.tmdb.org/t/p/w300${item.poster_path}`
          : item.backdrop_path
            ? `https://image.tmdb.org/t/p/w300${item.backdrop_path}`
            : null;
        if (!imgUrl) return;

        try {
          const [vibrant, grad] = await Promise.all([
            getVibrantColor(imgUrl),
            getPosterGradient(imgUrl),
          ]);
          vibrantMap[item.id] = vibrant;
          gradientMap[item.id] = grad;
        } catch {}
      });

      await Promise.all(promises);
      if (isMounted) {
        setItemColors(vibrantMap);
        setItemGradients(gradientMap);
      }
    };

    loadColors();
    return () => {
      isMounted = false;
    };
  }, [items]);

  const [bookmarkedIds, setBookmarkedIds] = useState<number[]>([]);

  useEffect(() => {
    try {
      const stored = localStorage.getItem('user_bookmarks');
      const parsed = stored ? JSON.parse(stored) : [];
      if (Array.isArray(parsed)) {
        setBookmarkedIds(parsed.filter((id): id is number => typeof id === 'number'));
      }
    } catch (error) {
      console.error('Failed to load bookmarks', error);
    }
  }, []);

  if (isLoading) {
    return (
      <section className={styles.section} aria-label={`Loading ${title}`}>
        <div className={styles.header}>
          <div className={styles.titleWrapper}>
            <h2 className={styles.title}>{title}</h2>
          </div>
          <div className={styles.skeletonViewAll} />
        </div>

        {/* 5 Sleek Poster Skeletons */}
        <div className={styles.postersRow}>
          {[...Array(5)].map((_, i) => (
            <div key={`skel-row-${i}`} className={styles.skeletonPosterCard}>
              <div className={styles.skeletonShimmer} />
              <div className={styles.skeletonPosterTop}>
                <div className={styles.skeletonRankBadge}>{i + 1}</div>
                <div className={styles.skeletonBookmark} />
              </div>
              <div className={styles.skeletonPosterInfo}>
                <div className={styles.skeletonRatingBadge} />
                <div className={styles.skeletonPosterTitle} />
                <div className={styles.skeletonPosterYear} />
              </div>
            </div>
          ))}
        </div>

        {/* 4 Sleek Mini Hero Skeletons */}
        <div className={styles.heroGrid}>
          {[...Array(4)].map((_, i) => (
            <div key={`skel-hero-${i}`} className={styles.skeletonHeroCard}>
              <div className={styles.skeletonShimmer} />
              <div className={styles.skeletonHeroTop}>
                <div className={styles.skeletonLivePill} />
                <div className={styles.skeletonBookmark} />
              </div>
              <div className={styles.skeletonHeroCenter}>
                <div className={styles.skeletonPlayCircle} />
              </div>
              <div className={styles.skeletonHeroBottom}>
                <div className={styles.skeletonHeroTitle} />
                <div className={styles.skeletonHeroDesc} />
                <div className={styles.skeletonHeroActions}>
                  <div className={styles.skeletonMiniBtnPrimary} />
                  <div className={styles.skeletonMiniBtnSecondary} />
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (!items || items.length === 0) return null;

  const toggleBookmark = (e: React.MouseEvent, item: TrendingItem) => {
    e.preventDefault();
    e.stopPropagation();

    setBookmarkedIds((prev) => {
      let updated: number[];
      if (prev.includes(item.id)) {
        updated = prev.filter((id) => id !== item.id);
      } else {
        updated = [...prev, item.id];
      }
      try {
        const storedItems = localStorage.getItem('saved_items');
        const savedItems: TrendingItem[] = storedItems ? JSON.parse(storedItems) : [];
        const nextItems = item
          ? updated.includes(item.id)
            ? [...savedItems.filter((saved) => saved.id !== item.id), item]
            : savedItems.filter((saved) => saved.id !== item.id)
          : savedItems;
        saveWatchlist(nextItems);
      } catch (err) {
        console.error('Failed to save bookmark', err);
      }
      return updated;
    });
  };

  const handlePlayNow = (e: React.MouseEvent, item: TrendingItem, isTv: boolean) => {
    try {
      const stored = localStorage.getItem('continueWatching');
      let list: TrendingItem[] = stored ? JSON.parse(stored) : [];
      list = list.filter((media) => media.id !== item.id);
      list.unshift({ ...item, media_type: isTv ? 'tv' : 'movie' });
      if (list.length > 20) list.pop();
      saveContinueWatching(list);
    } catch (err) {
      console.error('Failed to save to continue watching', err);
    }
  };

  const currentBatch = items.slice(0, ITEMS_PER_PAGE);
  const featuredPosters = currentBatch.slice(0, 5);
  const heroGridItems = currentBatch.slice(5, 9);

  const renderNormalPoster = (item: TrendingItem, rank?: number) => {
    const displayTitle = item.title || item.name || 'Untitled';
    const displayDate = item.release_date || item.first_air_date;
    const year = displayDate ? displayDate.split('-')[0] : '';
    const rating = item.vote_average && item.vote_average > 0 ? item.vote_average.toFixed(1) : 'N/A';
    const isTv = item.media_type === 'tv' || Boolean(item.name && !item.title);
    const href = isTv ? `/tv/${item.id}` : `/movie/${item.id}`;
    const poster = item.poster_path
      ? (item.poster_path.startsWith('http') ? item.poster_path : `https://image.tmdb.org/t/p/w500${item.poster_path}`)
      : 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=500&auto=format&fit=crop';
    const isBookmarked = bookmarkedIds.includes(item.id);
    const isUpcoming = isUpcomingMedia(item);

    return (
      <Link href={href} key={item.id} prefetch={false} className={styles.posterCard}>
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
          {rank && (
            <div className={styles.rankBadgeWrapper}>
              <span className={styles.rankFallbackNumber}>{rank}</span>
            </div>
          )}
          <img src={poster} alt={displayTitle} className={styles.posterImg} loading="lazy" decoding="async" />
          <div className={styles.posterOverlay} />

          <button
            type="button"
            className={`${styles.bookmarkBtn} ${isBookmarked ? styles.bookmarked : ''}`}
            onClick={(e) => toggleBookmark(e, item)}
            aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark'}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill={isBookmarked ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2">
              <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
            </svg>
          </button>

          <div className={styles.posterInfo}>
            {isUpcoming ? (
              <div
                className={styles.ratingBadge}
                style={{
                  backgroundImage: itemGradients[item.id] || 'linear-gradient(135deg, #ffffff, #94a3b8)',
                  color: '#000000',
                  fontWeight: 800,
                  border: 'none',
                  boxShadow: `0 0 10px ${itemColors[item.id] ? itemColors[item.id] + '88' : 'rgba(255, 255, 255, 0.4)'}`
                }}
              >
                SOON
              </div>
            ) : (
              <div className={styles.ratingBadge}>{rating}</div>
            )}
            <h3 className={styles.posterTitle}>{displayTitle}</h3>
            {year && <p className={styles.posterYear}>{year}</p>}
          </div>
        </GlareHover>
      </Link>
    );
  };

  const renderMiniHeroCard = (item: TrendingItem) => {
    const displayTitle = item.title || item.name || 'Untitled';
    const isTv = item.media_type === 'tv' || Boolean(item.name && !item.title);
    const detailsHref = isTv ? `/tv/${item.id}` : `/movie/${item.id}`;
    const watchHref = isTv ? `/watch/tv/${item.id}/1/1` : `/watch/${item.id}`;
    const backdrop = item.backdrop_path
      ? (item.backdrop_path.startsWith('http') ? item.backdrop_path : `https://image.tmdb.org/t/p/w780${item.backdrop_path}`)
      : item.poster_path
        ? (item.poster_path.startsWith('http') ? item.poster_path : `https://image.tmdb.org/t/p/w500${item.poster_path}`)
        : 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=800&auto=format&fit=crop';
    const isBookmarked = bookmarkedIds.includes(item.id);
    const isUpcoming = isUpcomingMedia(item);

    return (
      <div key={item.id} className={styles.heroCard}>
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
          <img src={backdrop} alt={displayTitle} className={styles.heroBackdrop} loading="eager" decoding="async" />
          <div className={styles.heroOverlay} />

          <button
            type="button"
            className={`${styles.bookmarkBtn} ${isBookmarked ? styles.bookmarked : ''}`}
            onClick={(e) => toggleBookmark(e, item)}
            aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark'}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill={isBookmarked ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2">
              <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
            </svg>
          </button>

          <div className={styles.heroContent}>
            <h3 className={styles.heroTitle}>{displayTitle}</h3>

            <div className={styles.heroActions}>
              {!isUpcoming && (
                <Link
                  href={watchHref}
                  prefetch={false}
                  className={styles.playBtn}
                  onClick={(e) => handlePlayNow(e, item, isTv)}
                >
                  <svg className={styles.playIcon} viewBox="0 0 24 24" fill="currentColor">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                  Play
                </Link>
              )}

              <Link href={detailsHref} prefetch={false} className={styles.detailsBtn}>
                About
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path d="M5 12h14M12 5l7 7-7 7" />
                </svg>
              </Link>
            </div>
          </div>
        </GlareHover>
      </div>
    );
  };

  return (
    <section className={styles.section}>
      <div className={styles.header}>
        <div className={styles.titleWrapper}>
          <h2 className={styles.title}>{title}</h2>
          {viewAllLink && (
            <>
              <span className={styles.separator}>|</span>
              <Link href={viewAllLink} prefetch={false} className={styles.viewAll}>
                View All
              </Link>
            </>
          )}
        </div>
      </div>

      <div style={{ position: 'relative', width: '100%', paddingTop: '16px', marginTop: '-16px' }}>
        <div className={styles.postersRow}>
          {featuredPosters.map((item, idx) => renderNormalPoster(item, idx + 1))}
        </div>
        {heroGridItems.length > 0 && (
          <div className={styles.heroGrid}>
            {heroGridItems.map((item) => renderMiniHeroCard(item))}
          </div>
        )}
      </div>
    </section>
  );
}
