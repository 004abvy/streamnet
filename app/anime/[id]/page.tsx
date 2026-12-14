'use client';

import { use, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Playeranime from '../../../components/Playeranime';
import AdultGate from '../../../components/AdultGate';
import { useAuth } from '../../../context/AuthContext';
import { getAboutBackHref } from '../../../utils/navigationHistory';

export default function AnimeWatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const anilistId = Number(id);

  const [media, setMedia] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!anilistId || Number.isNaN(anilistId)) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    fetch(`/api/anime-api/media/${anilistId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled) {
          setMedia(json?.data?.Media || null);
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

  if (loading || authLoading) {
    return (
      <div className="min-h-screen bg-[#070709] text-white flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-white/20 border-t-white rounded-full animate-spin" />
      </div>
    );
  }

  const handleBack = () => {
    router.push(getAboutBackHref('/anime'));
  };

  if (!anilistId || Number.isNaN(anilistId)) {
    return (
      <div className="min-h-screen bg-[#070709] text-white flex flex-col items-center justify-center gap-4">
        <p className="text-neutral-300">Invalid anime ID.</p>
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

  return (
    <Playeranime
      animeTitle={title}
      initialAnilistId={anilistId}
      type={media?.format === 'MOVIE' ? 'movie' : 'tv'}
      initialSeason={1}
      initialEpisode={1}
      posterPath={media?.coverImage?.extraLarge || media?.coverImage?.large}
      backdropPath={media?.bannerImage || media?.coverImage?.extraLarge}
      onClose={handleBack}
    />
  );
}

