'use client';

import { use, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Playeranime from '../../../components/Playeranime';
import AdultGate from '../../../components/AdultGate';
import PosterGrid from '../../../components/PosterGrid/PosterGrid';
import Footer from '../../../components/Footer/Footer';
import { useAuth } from '../../../context/AuthContext';
import { getAboutBackHref } from '../../../utils/navigationHistory';
import { saveContinueWatching, saveWatchlist } from '../../../utils/userStorage';
import { getPosterGradient, getVibrantColor } from '../../../utils/colorHelper';
import styles from '../../movie/[id]/movieDetails.module.css';
import { Play, Bookmark, Calendar, ArrowLeft } from 'lucide-react';

interface AniListTitle {
  romaji?: string;
  english?: string;
  native?: string;
}

interface AniListPerson {
  id: number;
  name?: { full?: string };
  image?: { large?: string; medium?: string };
}

interface AniListCharacterEdge {
  role?: string;
  node?: AniListPerson;
  voiceActors?: AniListPerson[];
}

interface AniListNodeSummary {
  id: number;
  type?: string;
  format?: string;
  episodes?: number;
  seasonYear?: number;
  averageScore?: number;
  isAdult?: boolean;
  title?: AniListTitle;
  coverImage?: { extraLarge?: string; large?: string; medium?: string; color?: string };
}

interface AniListMedia extends AniListNodeSummary {
  description?: string;
  bannerImage?: string;
  duration?: number;
  status?: string;
  season?: string;
  startDate?: { year?: number; month?: number; day?: number };
  genres?: string[];
  trailer?: { id?: string; site?: string };
  studios?: { nodes?: Array<{ name?: string }> };
  characters?: { edges?: AniListCharacterEdge[] };
  relations?: { edges?: Array<{ relationType?: string; node?: AniListNodeSummary }> };
  recommendations?: { nodes?: Array<{ mediaRecommendation?: AniListNodeSummary }> };
}

interface ResumeEntry {
  id?: string | number;
  season?: number;
  last_season?: number;
  episode?: number;
  last_episode?: number;
}

interface RelatedPosterItem {
  id: number;
  media_type: string;
  title: string;
  name: string;
  poster_path: string;
  vote_average: number;
  release_date: string;
  isAdult: boolean;
}

function cleanSynopsis(raw?: string): string {
  if (!raw) return 'No synopsis available for this anime yet.';
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[^>]+(>|$)/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export default function AnimeDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const anilistId = Number(id);

  const [media, setMedia] = useState<AniListMedia | null>(null);
  const [loading, setLoading] = useState(true);
  const [showAnimePlayer, setShowAnimePlayer] = useState(false);
  const [showTrailerModal, setShowTrailerModal] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [savedResume, setSavedResume] = useState<ResumeEntry | null>(null);
  const [posterColor, setPosterColor] = useState<string>('#ffffff');
  const [posterGradient, setPosterGradient] = useState<string>('linear-gradient(135deg, #ffffff, #94a3b8)');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      const queryParams = new URLSearchParams(window.location.search);
      if (queryParams.get('playAnime') === 'true') {
        setShowAnimePlayer(true);
      }
      if (!id) return;
      try {
        const stored = localStorage.getItem('continueWatching');
        if (stored) {
          const list = JSON.parse(stored);
          const match = Array.isArray(list)
            ? list.find((m: ResumeEntry) => String(m?.id) === String(id))
            : null;
          if (match) setSavedResume(match);
        }
        const saved = JSON.parse(localStorage.getItem('saved_items') || '[]');
        setIsSaved(Array.isArray(saved) && saved.some((item: ResumeEntry) => String(item?.id) === String(id)));
      } catch {}
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    if (!anilistId || Number.isNaN(anilistId)) {
      Promise.resolve().then(() => {
        if (!cancelled) setLoading(false);
      });
      return () => {
        cancelled = true;
      };
    }

    fetch(`/api/anime-api/media/${anilistId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { data?: { Media?: AniListMedia | null } } | null) => {
        if (!cancelled) {
          const m = json?.data?.Media || null;
          setMedia(m);
          const colorImg = m?.coverImage?.large || m?.coverImage?.extraLarge || m?.bannerImage;
          if (colorImg) {
            const proxied = `/api/proxy?url=${encodeURIComponent(colorImg)}`;
            getVibrantColor(proxied).then(setPosterColor).catch(() => {});
            getPosterGradient(proxied).then(setPosterGradient).catch(() => {});
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [anilistId]);

  const handleBack = () => {
    router.push(getAboutBackHref('/anime'));
  };

  if (loading || authLoading) {
    return <div className={styles.loading}>Loading anime details...</div>;
  }

  if (!anilistId || Number.isNaN(anilistId) || !media) {
    return (
      <div className="min-h-screen bg-[#070709] text-white flex flex-col items-center justify-center gap-4">
        <p className="text-neutral-300">Anime details not found.</p>
        <button
          type="button"
          onClick={handleBack}
          className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-sm cursor-pointer"
        >
          Go Back
        </button>
      </div>
    );
  }

  if (media?.isAdult && !user) {
    return <AdultGate onBack={handleBack} />;
  }

  const title =
    media?.title?.english ||
    media?.title?.romaji ||
    media?.title?.native ||
    `Anime #${anilistId}`;
  const isMovie = media?.format === 'MOVIE';
  const resumeSeason = savedResume?.season || savedResume?.last_season || 1;
  const resumeEpisode = savedResume?.episode || savedResume?.last_episode || 1;
  const posterUrl = media?.coverImage?.extraLarge || media?.coverImage?.large || '';
  const backdropUrl = media?.bannerImage || posterUrl;
  const isUpcoming = media?.status === 'NOT_YET_RELEASED';

  const premiereDate = (() => {
    const y = media?.startDate?.year || media?.seasonYear;
    if (!y) return 'TBA';
    const mo = media?.startDate?.month;
    const da = media?.startDate?.day;
    if (mo && da) {
      try {
        return new Date(y, mo - 1, da).toLocaleDateString('en-US', {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        });
      } catch {}
    }
    return media?.season ? `${media.season} ${y}` : String(y);
  })();

  const studioNames =
    media?.studios?.nodes?.map((s) => s.name).filter(Boolean).join(', ') || 'Animation Studio';
  const genreNames = Array.isArray(media?.genres) && media.genres.length > 0 ? media.genres.join(', ') : 'Anime';
  const formatMeta = [
    media?.format?.replace(/_/g, ' '),
    media?.episodes ? `${media.episodes} Episodes` : null,
    media?.duration ? `${media.duration} min` : null,
    media?.averageScore ? `★ ${(media.averageScore / 10).toFixed(1)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const trailerKey = media?.trailer?.site === 'youtube' ? media?.trailer?.id : null;

  const characters = (media?.characters?.edges || [])
    .filter((edge) => edge?.node?.name?.full)
    .slice(0, 4);

  const seenRelated = new Set<number>([anilistId]);
  const relatedAndRecommended: RelatedPosterItem[] = [];
  const pushItem = (node?: AniListNodeSummary) => {
    if (!node?.id || seenRelated.has(node.id)) return;
    seenRelated.add(node.id);
    const nodeTitle = node?.title?.english || node?.title?.romaji || node?.title?.native || 'Anime';
    const img = node?.coverImage?.extraLarge || node?.coverImage?.large;
    if (!img) return;
    relatedAndRecommended.push({
      id: node.id,
      media_type: 'anime',
      title: nodeTitle,
      name: nodeTitle,
      poster_path: img,
      vote_average: node?.averageScore ? node.averageScore / 10 : 8.0,
      release_date: node?.seasonYear ? `${node.seasonYear}-01-01` : '',
      isAdult: Boolean(node?.isAdult),
    });
  };

  (media?.relations?.edges || []).forEach((edge) => {
    if (edge?.node?.type === 'ANIME') pushItem(edge.node);
  });
  (media?.recommendations?.nodes || []).forEach((rec) => {
    pushItem(rec?.mediaRecommendation);
  });

  const handlePlayNow = () => {
    try {
      const stored = localStorage.getItem('continueWatching');
      const parsed = stored ? JSON.parse(stored) : [];
      const list: ResumeEntry[] = Array.isArray(parsed) ? parsed : [];
      const filtered = list.filter((m) => String(m?.id) !== String(anilistId));
      filtered.unshift({
        id: anilistId,
        anilistId,
        title,
        name: title,
        poster_path: posterUrl,
        backdrop_path: backdropUrl,
        media_type: 'anime',
        playerType: 'anime',
        season: resumeSeason,
        episode: resumeEpisode,
        last_season: resumeSeason,
        last_episode: resumeEpisode,
      } as ResumeEntry);
      if (filtered.length > 20) filtered.pop();
      saveContinueWatching(filtered);
    } catch {}
    setShowAnimePlayer(true);
  };

  const toggleWatchlist = () => {
    try {
      const stored = JSON.parse(localStorage.getItem('saved_items') || '[]');
      const saved: ResumeEntry[] = Array.isArray(stored) ? stored : [];
      const itemToSave = {
        id: anilistId,
        anilistId,
        title,
        name: title,
        poster_path: posterUrl,
        backdrop_path: backdropUrl,
        media_type: 'anime',
        vote_average: media?.averageScore ? media.averageScore / 10 : 8.0,
        release_date: media?.seasonYear ? `${media.seasonYear}-01-01` : '',
        isAdult: Boolean(media?.isAdult),
      };
      const updated = isSaved
        ? saved.filter((item) => String(item?.id) !== String(anilistId))
        : [...saved.filter((item) => String(item?.id) !== String(anilistId)), itemToSave];
      setIsSaved(!isSaved);
      saveWatchlist(updated);
    } catch {}
  };

  return (
    <main className={styles.container}>
      {/* Floating Glass Back Button */}
      <button
        type="button"
        onClick={handleBack}
        className={styles.backButton}
        aria-label="Go back"
      >
        <ArrowLeft size={16} strokeWidth={2.4} />
        <span>Back</span>
      </button>

      {showAnimePlayer && (
        <Playeranime
          animeTitle={title}
          initialAnilistId={anilistId}
          type={isMovie ? 'movie' : 'tv'}
          initialSeason={resumeSeason}
          initialEpisode={resumeEpisode}
          posterPath={posterUrl}
          backdropPath={backdropUrl}
          onClose={() => {
            setShowAnimePlayer(false);
            if (typeof window !== 'undefined' && window.location.search.includes('playAnime=true')) {
              router.replace(`/anime/${id}`);
            }
          }}
        />
      )}

      {/* Full-Bleed Background Backdrop */}
      <div className={styles.heroBackground}>
        {backdropUrl && (
          <img
            src={backdropUrl}
            alt={title}
            className={styles.heroImg}
            loading="eager"
            decoding="async"
          />
        )}
        <div className={styles.heroOverlay} />
      </div>

      {/* Hero Editorial Grid Container */}
      <div className={styles.editorialGrid}>
        {/* Left Column: Title, Synopsis, Play & Wishlist Buttons, Characters */}
        <div className={styles.leftCol}>
          <h1 className={styles.editorialTitle}>
            {title}
            {isUpcoming && (
              <span
                className={styles.camBadge}
                style={{
                  backgroundImage: posterGradient,
                  border: 'none',
                  color: '#000000',
                  fontWeight: 800,
                  boxShadow: `0 0 14px ${posterColor}88`,
                }}
              >
                UPCOMING
              </span>
            )}
          </h1>

          <p className={styles.editorialOverview}>{cleanSynopsis(media?.description)}</p>

          <div className={styles.editorialActions}>
            {isUpcoming ? (
              <>
                <button
                  type="button"
                  className={styles.playNowBtn}
                  style={{
                    backgroundColor: posterColor,
                    border: 'none',
                    color: '#000000',
                    fontWeight: 700,
                    boxShadow: `0 0 20px ${posterColor}66`,
                    cursor: trailerKey ? 'pointer' : 'default',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                  onClick={() => {
                    if (trailerKey) setShowTrailerModal(true);
                  }}
                >
                  <Calendar size={18} /> Premiering {premiereDate}
                </button>
                {trailerKey && (
                  <button
                    type="button"
                    className={styles.playNowBtn}
                    onClick={() => setShowTrailerModal(true)}
                  >
                    <Play size={18} fill="currentColor" /> Watch Trailer
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                className={styles.playNowBtn}
                onClick={handlePlayNow}
              >
                <Play size={18} fill="currentColor" />{' '}
                {savedResume && !isMovie ? `Resume S${resumeSeason} E${resumeEpisode}` : 'Play Now'}
              </button>
            )}

            <button
              type="button"
              className={`${styles.wishlistBtn} ${isSaved ? styles.savedWishlist : ''}`}
              onClick={toggleWatchlist}
            >
              <Bookmark size={18} fill={isSaved ? 'currentColor' : 'none'} />
              {isSaved ? 'In Wishlist ✓' : 'Wishlist'}
            </button>
          </div>

          {isUpcoming && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '10px 14px',
                marginTop: '12px',
                borderRadius: '10px',
                backgroundColor: 'rgba(31, 28, 44, 0.7)',
                border: '1px solid rgba(146, 141, 171, 0.35)',
                color: '#d1cfe2',
                fontSize: '0.85rem',
              }}
            >
              <Calendar size={15} style={{ flexShrink: 0 }} />
              <span>This anime has not premiered yet. Streaming links will activate upon broadcast.</span>
            </div>
          )}

          {/* Characters & Japanese Voice Actors */}
          {characters.length > 0 && (
            <div className={styles.actorsSection}>
              <span className={styles.actorsSectionHeader}>01 CHARACTERS</span>
              <div className={styles.actorsList}>
                {characters.map((edge) => {
                  const char = edge.node;
                  if (!char?.name?.full) return null;
                  const va = edge.voiceActors?.[0];
                  const avatar = char?.image?.medium || char?.image?.large;
                  return (
                    <div key={char.id} className={styles.actorBadge}>
                      {avatar ? (
                        <img
                          src={avatar}
                          alt={char.name.full}
                          className={styles.actorAvatar}
                          loading="lazy"
                          decoding="async"
                        />
                      ) : (
                        <div
                          className={styles.actorAvatar}
                          style={{ background: '#222', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                        >
                          {char.name.full.charAt(0)}
                        </div>
                      )}
                      <div className={styles.actorMeta}>
                        <span className={styles.actorName}>{char.name.full}</span>
                        <span className={styles.characterName}>{va?.name?.full || edge.role}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Premiere, Studio, Format/Episodes, Genre, & Trailer Box */}
        <div className={styles.rightCol}>
          <div className={styles.metaGroup}>
            <span className={styles.metaLabel}>PREMIERE</span>
            <span className={styles.metaValue}>{premiereDate}</span>
          </div>

          <div className={styles.metaGroup}>
            <span className={styles.metaLabel}>STUDIO</span>
            <span className={styles.metaValue}>{studioNames}</span>
          </div>

          {formatMeta && (
            <div className={styles.metaGroup}>
              <span className={styles.metaLabel}>FORMAT & INFO</span>
              <span className={styles.metaValue}>{formatMeta}</span>
            </div>
          )}

          <div className={styles.metaGroup}>
            <span className={styles.metaLabel}>GENRE</span>
            <span className={styles.metaValue}>{genreNames}</span>
          </div>

          {trailerKey && (
            <div className={styles.trailerBox} onClick={() => setShowTrailerModal(true)}>
              <img
                src={`https://img.youtube.com/vi/${trailerKey}/hqdefault.jpg`}
                alt="Watch Trailer"
                className={styles.trailerImg}
                loading="lazy"
                decoding="async"
              />
              <div className={styles.trailerOverlay}>
                <div className={styles.playCircle}>
                  <Play size={18} fill="currentColor" />
                </div>
                <span className={styles.trailerLabel}>WATCH TRAILER</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Modal for Watching Trailer */}
      {showTrailerModal && trailerKey && (
        <div className={styles.trailerModal} onClick={() => setShowTrailerModal(false)}>
          <div className={styles.modalContent} onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className={styles.closeModalBtn}
              onClick={() => setShowTrailerModal(false)}
            >
              ✕
            </button>
            <iframe
              src={`https://www.youtube.com/embed/${trailerKey}?autoplay=1`}
              title="Trailer"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
              className={styles.modalIframe}
            />
          </div>
        </div>
      )}

      {/* Related & Recommended Anime */}
      {relatedAndRecommended.length > 0 && (
        <div className={styles.scrollDetailsSection}>
          <PosterGrid
            title="Related & Recommended"
            movies={relatedAndRecommended.slice(0, 12)}
            gridColumns={4}
          />
        </div>
      )}

      <Footer />
    </main>
  );
}
