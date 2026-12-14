"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Artplayer from "artplayer";
import Hls from "hls.js";
import { clearMediaSession, suppressMediaSession } from "../../utils/mediaSessionManager";

export interface ArtPlayerSubtitle {
  url: string;
  label: string;
  language?: string;
  default?: boolean;
}

export interface ArtPlayerProps {
  url: string;
  poster?: string;
  title?: string;
  subtitles?: ArtPlayerSubtitle[];
  className?: string;
  autoPlay?: boolean;
  initialTime?: number;
  audioBoost?: number;
  playbackRate?: number;
  aspectRatio?: string;
  videoFlip?: string;
  subtitleOffset?: number;
  activeSubtitleUrl?: string;
  activeSubtitleLabel?: string;
  portalTarget?: HTMLElement | null;
  customSettings?: any[];
  onCustomSettingSelect?: (item: any) => void;
  onEnded?: () => void;
  onError?: (err: any) => void;
  onSettingsClick?: () => void;
  getInstance?: (art: Artplayer) => void;
  children?: React.ReactNode;
}

export default function ArtPlayerComponent({
  url,
  poster,
  title,
  subtitles = [],
  className = "",
  autoPlay = false,
  initialTime = 0,
  audioBoost = 1,
  playbackRate = 1,
  aspectRatio = "Default",
  videoFlip = "Normal",
  subtitleOffset = 0,
  activeSubtitleUrl,
  activeSubtitleLabel,
  onEnded,
  onError,
  onSettingsClick,
  getInstance,
  customSettings = [],
  onCustomSettingSelect,
  children,
}: ArtPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const artInstanceRef = useRef<Artplayer | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const onCustomSettingSelectRef = useRef(onCustomSettingSelect);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  useEffect(() => {
    onCustomSettingSelectRef.current = onCustomSettingSelect;
  }, [onCustomSettingSelect]);

  const normalizeCustomSetting = (setting: any, idx: number) => ({
    ...setting,
    name: setting.name || `custom-setting-${idx}`,
    onSelect:
      setting.onSelect ||
      function (item: any) {
        onCustomSettingSelectRef.current?.(item);
        return item?.track?.label ?? item?.html;
      },
  });

  // Setup Web Audio API for hardware-level Audio Boost (1x to 3x)
  const applyAudioBoost = (video: HTMLVideoElement, gainValue: number) => {
    try {
      const isIOS =
        typeof window !== "undefined" &&
        (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
          (navigator.userAgent.includes("Mac") && "ontouchend" in document));
      if (isIOS) return; // iOS Safari often fails or silences audio with createMediaElementSource on HLS

      if (!audioContextRef.current) {
        const AudioCtx =
          window.AudioContext || (window as any).webkitAudioContext;
        const ctx = new AudioCtx();
        const source = ctx.createMediaElementSource(video);
        const gain = ctx.createGain();
        source.connect(gain);
        gain.connect(ctx.destination);
        audioContextRef.current = ctx;
        gainNodeRef.current = gain;
      }
      if (audioContextRef.current && audioContextRef.current.state === "suspended") {
        audioContextRef.current.resume().catch(() => {});
      }
      if (gainNodeRef.current) {
        gainNodeRef.current.gain.value = gainValue;
      }
    } catch (err) {
      console.warn("[ArtPlayer] Audio Boost note:", err);
    }
  };

  const currentUrlRef = useRef<string>(url);

  useEffect(() => {
    if (!containerRef.current || !url) return;
    currentUrlRef.current = url;

    const defaultSub =
      subtitles.find((s) => s.default) ||
      subtitles.find(
        (s) =>
          s.label?.toLowerCase().includes("english") ||
          s.language?.startsWith("en"),
      ) ||
      subtitles[0];

    // Settings gear SVG icon for the control bar
    const settingsIconSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="opacity:0.9;transition:transform 0.3s ease"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;

    const lower = url.toLowerCase();
    const isM3u8Url =
      (lower.includes(".m3u8") ||
       lower.includes("proxy.m3u8") ||
       lower.includes("manifest=1") ||
       lower.includes("hls") ||
       lower.includes("master") ||
       lower.includes("playlist")) &&
      !lower.includes(".mp4");

    const art = new Artplayer({
      container: containerRef.current,
      url: url,
      type: isM3u8Url ? "m3u8" : undefined,
      poster: poster || "",
      volume: 0.85,
      isLive: false,
      muted: false,
      autoplay: autoPlay,
      pip: true,
      autoSize: false,
      autoMini: false,
      screenshot: false,
      setting: onSettingsClick ? false : true,
      loop: false,
      flip: false,
      playbackRate: false,
      aspectRatio: false,
      fullscreen: true,
      fullscreenWeb: true,
      subtitleOffset: false,
      miniProgressBar: true,
      playsInline: true,
      theme: "#ffffff",
      airplay: true,
      layers: [
        {
          name: "popupLayer",
          html: '<div class="artplayer-react-popup-wrapper" style="position: absolute; inset: 0; pointer-events: none; z-index: 999999;"></div>',
        },
      ],
      moreVideoAttr: {
        playsInline: true,
      } as any,
      subtitle: {
        url: defaultSub?.url || "data:text/vtt;charset=utf-8,WEBVTT%0A%0A",
        type: "vtt" as const,
        style: {
          color: "#ffffff",
          fontSize: "20px",
          textShadow: "0 2px 4px rgba(0,0,0,0.9)",
        },
        encoding: "utf-8",
      },
      controls: [
        ...(onSettingsClick
          ? [
              {
                name: "settings",
                position: "right" as const,
                html: settingsIconSvg,
                tooltip: "Settings",
                click: function () {
                  if (onSettingsClick) {
                    onSettingsClick();
                  }
                },
              },
            ]
          : []),
      ],
      fastForward: true,
      autoPlayback: true,
      customType: {
        m3u8: function (
          video: HTMLVideoElement,
          m3u8Url: string,
          artInstance: any,
        ) {
          if (Hls.isSupported()) {
            if (artInstance.hls) artInstance.hls.destroy();
            const hls = new Hls({
              enableWorker: true,
              lowLatencyMode: false,
              backBufferLength: 30,
              maxBufferLength: 30,
              maxMaxBufferLength: 60,
              maxBufferSize: 30 * 1000 * 1000,
              maxBufferHole: 0.5,
              highBufferWatchdogPeriod: 2,
              nudgeOffset: 0.1,
              nudgeMaxRetry: 5,
              maxFragLookUpTolerance: 0.5,
              startFragPrefetch: true,
              testBandwidth: false,
              progressive: true,
              fragLoadingMaxRetry: 6,
              fragLoadingRetryDelay: 500,
              fragLoadingMaxRetryTimeout: 4000,
              manifestLoadingMaxRetry: 6,
              manifestLoadingRetryDelay: 500,
              manifestLoadingMaxRetryTimeout: 4000,
              levelLoadingMaxRetry: 6,
              levelLoadingRetryDelay: 500,
              levelLoadingMaxRetryTimeout: 4000,
            });
            hls.loadSource(m3u8Url);
            hls.attachMedia(video);
            artInstance.hls = hls;

            let hasRestoredSeek = false;
            let mediaErrorRecoveries = 0;
            let networkErrorRecoveries = 0;
            const applyInitialSeek = () => {
              if (hasRestoredSeek || !initialTime || initialTime <= 0) return;
              hasRestoredSeek = true;
              try {
                video.currentTime = initialTime;
                if (artInstance) artInstance.currentTime = initialTime;
              } catch {
                // Handled gracefully
              }
            };

            // Extract real quality levels and audio tracks from HLS manifest
            hls.on(Hls.Events.MANIFEST_PARSED, () => {
              applyInitialSeek();
              if (autoPlay) {
                artInstance.play().catch(() => {
                  if (artInstance.loading) artInstance.loading.show = false;
                });
              }
              if (hls.audioTracks && hls.audioTracks.length > 1) {
                const wantsJap =
                  m3u8Url.includes("lang=ja") ||
                  m3u8Url.includes("audioTrack=0");
                const wantsEng =
                  m3u8Url.includes("lang=en") ||
                  m3u8Url.includes("audioTrack=1");

                // If the URL explicitly forces a track index, use it if within valid range
                const forceTrackMatch = m3u8Url.match(/forceTrack=(\d+)/);
                if (forceTrackMatch) {
                  const forcedIdx = parseInt(forceTrackMatch[1], 10);
                  if (forcedIdx >= 0 && forcedIdx < hls.audioTracks.length) {
                    hls.audioTrack = forcedIdx;
                  }
                } else {
                  let targetTrack = -1;
                  if (wantsJap) {
                    targetTrack = hls.audioTracks.findIndex(
                      (t: any) =>
                        t.name?.toLowerCase().includes("jp") ||
                        t.name?.toLowerCase().includes("ja") ||
                        t.language?.toLowerCase().includes("ja"),
                    );
                    if (targetTrack === -1) targetTrack = 0; // fallback
                  } else {
                    targetTrack = hls.audioTracks.findIndex(
                      (t: any) =>
                        t.name?.toLowerCase().includes("en") ||
                        t.language?.toLowerCase().includes("en")
                    );
                    // If no English track found, try finding Hindi, otherwise fallback to 0
                    if (targetTrack === -1) {
                      targetTrack = hls.audioTracks.findIndex(
                        (t: any) => t.name?.toLowerCase().includes("hin") || t.language?.toLowerCase().includes("hi")
                      );
                    }
                    if (targetTrack === -1) targetTrack = 0; // fallback
                  }

                  if (targetTrack >= 0 && targetTrack < hls.audioTracks.length) {
                    hls.audioTrack = targetTrack;
                  }
                }

                try {
                  const audioTrackOptions = hls.audioTracks.map((t: any, idx: number) => ({
                    default: idx === hls.audioTrack,
                    html: t.name || (t.language ? t.language.toUpperCase() : `Audio ${idx + 1}`),
                    trackIndex: idx,
                  }));
                  const audioSetting = {
                    name: "audio-language-menu",
                    width: 250,
                    html: "Audio Language",
                    tooltip: hls.audioTracks[hls.audioTrack]?.name || "Multi-Audio",
                    selector: audioTrackOptions,
                    onSelect: function (item: any) {
                      hls.audioTrack = item.trackIndex;
                      return item.html;
                    },
                  };
                  try {
                    artInstance.setting.update(audioSetting);
                  } catch {
                    try {
                      artInstance.setting.add(audioSetting);
                    } catch {}
                  }
                } catch (e) {
                  console.warn("[ArtPlayer] Could not update audio-language setting:", e);
                }
              }
              if (hls.levels && hls.levels.length > 1) {
                const qualityLevels = hls.levels.map((level, idx) => ({
                  default: idx === hls.currentLevel,
                  html: `${level.height}P`,
                  url: m3u8Url,
                  levelIndex: idx,
                }));

                // Add Auto quality option
                qualityLevels.unshift({
                  default: hls.currentLevel === -1,
                  html: "Auto Quality",
                  url: m3u8Url,
                  levelIndex: -1,
                });

                artInstance.setting.update({
                  name: "quality",
                  width: 150,
                  html: "Quality",
                  tooltip: "Auto",
                  selector: qualityLevels,
                  onSelect: function (item: any) {
                    hls.currentLevel = item.levelIndex;
                    return item.html;
                  },
                });
              }
            });

            video.addEventListener("loadedmetadata", applyInitialSeek, {
              once: true,
            });

            hls.on(Hls.Events.ERROR, (event: any, data: any) => {
              if (data.fatal) {
                switch (data.type) {
                  case Hls.ErrorTypes.NETWORK_ERROR:
                    if (networkErrorRecoveries < 2) {
                      networkErrorRecoveries++;
                      console.warn(
                        `[ArtPlayer HLS] Fatal network error, attempting recovery (attempt ${networkErrorRecoveries}/2):`,
                        data,
                      );
                      hls.startLoad();
                    } else {
                      console.warn(
                        "[ArtPlayer HLS] Fatal network error persists after 2 retries, stopping reload loop.",
                      );
                      hls.stopLoad();
                      artInstance.notice.show =
                        "Stream unavailable (502). Switching to alternate stream...";
                      artInstance.emit("error", data);
                    }
                    break;
                  case Hls.ErrorTypes.MEDIA_ERROR:
                    if (mediaErrorRecoveries < 2) {
                      mediaErrorRecoveries++;
                      console.warn(
                        "[ArtPlayer HLS] Media error, attempting recovery (attempt " +
                          mediaErrorRecoveries +
                          ")",
                      );
                      hls.recoverMediaError();
                    } else {
                      console.warn(
                        "[ArtPlayer HLS] Media error persists after recovery, stopping.",
                      );
                      hls.stopLoad();
                      artInstance.notice.show =
                        "Stream playback error. Try another track.";
                      artInstance.emit("error", data);
                    }
                    break;
                  default:
                    hls.destroy();
                    artInstance.notice.show = "Stream playback error.";
                    artInstance.emit("error", data);
                    break;
                }
              }
            });

            artInstance.on("destroy", () => hls.destroy());
          } else if (
            video.canPlayType("application/vnd.apple.mpegurl") ||
            video.canPlayType("audio/mpegurl")
          ) {
            video.src = m3u8Url;
            video.load();
            if (autoPlay) {
              video.play().catch(() => {});
            }
            if (initialTime && initialTime > 0) {
              video.addEventListener(
                "loadedmetadata",
                () => {
                  video.currentTime = initialTime;
                },
                { once: true },
              );
            }
          } else {
            artInstance.notice.show = "Unsupported video format";
          }
        },
      },
      settings: [
        // 1. Audio Language / Multi-Audio (Hindi, English, Japanese, etc.)
        ...(customSettings && customSettings.length > 0
          ? customSettings.map(normalizeCustomSetting)
          : [
              {
                name: "audio-language-menu",
                html: "Audio Language",
                width: 250,
                tooltip: "Multi-Audio",
                selector: [
                  { default: true, html: "Hindi", value: "hi" },
                  { html: "English", value: "en" },
                ],
                onSelect: function (item: any) {
                  return item.html;
                },
              },
            ]),
        // 2. Subtitle Selector in ArtPlayer's setting menu
        {
          name: "subtitles-menu",
          html: "Subtitles",
          width: 200,
          tooltip: defaultSub?.label || "None",
          selector:
            subtitles.length > 0
              ? [
                  ...subtitles.map((sub) => ({
                    default: sub.default,
                    html: sub.label,
                    url: sub.url,
                  })),
                  { html: "Turn Off", url: "" },
                ]
              : [{ html: "None", url: "" }],
          onSelect: function (item: any) {
            if (item.url) {
              art.subtitle.switch(item.url, { name: item.html });
              art.subtitle.show = true;
            } else {
              art.subtitle.show = false;
            }
            return item.html;
          },
        },
        // 3. Playback Speed
        {
          name: "play-speed-menu",
          html: "Play Speed",
          width: 200,
          tooltip: "Normal",
          selector: [
            { html: "0.5x", value: 0.5 },
            { html: "0.75x", value: 0.75 },
            { default: true, html: "Normal", value: 1 },
            { html: "1.25x", value: 1.25 },
            { html: "1.5x", value: 1.5 },
            { html: "2x", value: 2 },
          ],
          onSelect: function (item: any) {
            art.playbackRate = item.value;
            return item.html;
          },
        },
        // 4. Native Audio Boost (1x to 3x) in ArtPlayer's setting menu
        {
          name: "audio-boost-menu",
          html: "Audio Boost",
          width: 200,
          tooltip: "1x (Normal)",
          selector: [
            { default: true, html: "Normal (1x)", value: 1 },
            { html: "Boost 1.5x (+50%)", value: 1.5 },
            { html: "Double Boost 2x (+100%)", value: 2 },
            { html: "Super Boost 3x (+200%)", value: 3 },
          ],
          onSelect: function (item: any) {
            applyAudioBoost(art.video, item.value);
            return item.html;
          },
        },
        // 5. Aspect Ratio
        {
          name: "aspect-ratio-menu",
          html: "Aspect Ratio",
          width: 200,
          tooltip: "Default",
          selector: [
            { default: true, html: "Default", value: "" },
            { html: "16:9", value: "16:9" },
            { html: "4:3", value: "4:3" },
            { html: "21:9", value: "21:9" },
          ],
          onSelect: function (item: any) {
            art.aspectRatio = item.value;
            return item.html;
          },
        },
      ],
    });

    artInstanceRef.current = art;

    const updatePortalTarget = () => {
      const popupWrapper = (art.template as any)?.$layers?.querySelector(
        ".artplayer-react-popup-wrapper",
      ) as HTMLElement;
      if (popupWrapper) {
        setPortalTarget(popupWrapper);
      } else if (art.template?.$player) {
        setPortalTarget(art.template.$player);
      } else if (containerRef.current) {
        setPortalTarget(containerRef.current);
      }
    };

    art.on("ready", () => {
      suppressMediaSession();
      clearMediaSession();
      updatePortalTarget();

      if (autoPlay) {
        art.play().catch(() => {
          if (art.loading) art.loading.show = false;
        });
      }

      if (initialTime && initialTime > 0) {
        try {
          if (Math.abs(art.currentTime - initialTime) > 1) {
            art.currentTime = initialTime;
          }
        } catch {}
      }

      if (art.loading) art.loading.show = false;
    });

    art.on("video:canplay", () => {
      if (art.loading) art.loading.show = false;
    });

    art.on("video:playing", () => {
      if (art.loading) art.loading.show = false;
    });

    art.on("video:play", () => {
      if (art.loading) art.loading.show = false;
    });

    art.on("video:pause", () => {
      if (art.loading) art.loading.show = false;
    });

    art.on("video:seeking", () => {
      if (art.loading) art.loading.show = true;
    });

    art.on("video:seeked", () => {
      if (art.loading) art.loading.show = false;
    });

    art.on("video:waiting", () => {
      if (art.loading) art.loading.show = true;
    });

    art.on("fullscreen", () => {
      suppressMediaSession();
      clearMediaSession();
      updatePortalTarget();
    });

    art.on("fullscreenWeb", () => {
      suppressMediaSession();
      clearMediaSession();
      updatePortalTarget();
    });

    updatePortalTarget();
    setTimeout(updatePortalTarget, 100);
    setTimeout(updatePortalTarget, 500);

    if (getInstance) {
      getInstance(art);
    }

    art.on("video:ended", () => {
      clearMediaSession();
      onEnded?.();
    });

    art.on("error", (err: any) => {
      console.warn("[ArtPlayer] Error:", err);
      const errName = err?.name || err?.type || "";
      const errMsg = String(err?.message || err?.detail || err || "").toLowerCase();
      if (
        errName === "NotAllowedError" ||
        errName === "AbortError" ||
        errMsg.includes("notallowederror") ||
        errMsg.includes("aborterror") ||
        errMsg.includes("user gesture") ||
        errMsg.includes("play() failed") ||
        errMsg.includes("interrupted")
      ) {
        return;
      }
      // If video has loaded frames or is actively playing or seeking, ignore transient non-fatal errors
      if (
        art.video &&
        (art.video.currentTime > 0 || art.video.readyState >= 1 || art.video.seeking)
      ) {
        return;
      }
      onError?.(err);
    });

    return () => {
      clearMediaSession();
      if (artInstanceRef.current) {
        artInstanceRef.current.destroy(false);
        artInstanceRef.current = null;
      }
      if (audioContextRef.current) {
        audioContextRef.current.close().catch(() => {});
        audioContextRef.current = null;
      }
    };
  }, []);

  // Smoothly switch URL whenever `url` prop updates without unmounting
  useEffect(() => {
    if (!url || !artInstanceRef.current) return;
    if (currentUrlRef.current === url) return;
    currentUrlRef.current = url;

    const art = artInstanceRef.current;
    const targetTime =
      initialTime && initialTime > 0
        ? initialTime
        : art.video?.currentTime || art.currentTime || 0;

    const lower = url.toLowerCase();
    const isNewM3u8 =
      (lower.includes(".m3u8") ||
       lower.includes("proxy.m3u8") ||
       lower.includes("manifest=1") ||
       lower.includes("hls") ||
       lower.includes("master") ||
       lower.includes("playlist")) &&
      !lower.includes(".mp4");

    if (!isNewM3u8 && art.hls) {
      try {
        (art.hls as any).destroy();
        art.hls = null;
      } catch {}
    }

    (art as any)
      .switchUrl(url, isNewM3u8 ? "m3u8" : undefined)
      .then(() => {
        if (targetTime > 0) {
          try {
            art.currentTime = targetTime;
          } catch {}
        }
        if (autoPlay) {
          art.play().catch(() => {});
        }
      })
      .catch((err: any) => {
        console.warn("[ArtPlayer] switchUrl note:", err);
      });
  }, [url, initialTime, autoPlay]);

  // Synchronize audioBoost
  useEffect(() => {
    if (artInstanceRef.current?.video && audioBoost) {
      applyAudioBoost(artInstanceRef.current.video, audioBoost);
    }
  }, [audioBoost]);

  // Synchronize playbackRate
  useEffect(() => {
    if (artInstanceRef.current && playbackRate) {
      artInstanceRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  // Synchronize aspectRatio
  useEffect(() => {
    if (artInstanceRef.current && aspectRatio) {
      try {
        (artInstanceRef.current as any).aspectRatio =
          aspectRatio === "Default" ? "default" : aspectRatio;
      } catch (e) {
        // Handled gracefully
      }
    }
  }, [aspectRatio]);

  // Synchronize subtitleOffset
  useEffect(() => {
    if (
      artInstanceRef.current?.subtitle &&
      typeof subtitleOffset === "number"
    ) {
      try {
        artInstanceRef.current.subtitleOffset = subtitleOffset;
      } catch (err) {
        console.warn("[ArtPlayer] Subtitle offset unsupported natively:", err);
      }
    }
  }, [subtitleOffset]);

  // Synchronize activeSubtitleUrl
  useEffect(() => {
    if (artInstanceRef.current?.subtitle) {
      if (activeSubtitleUrl) {
        artInstanceRef.current.subtitle.switch(activeSubtitleUrl, {
          name: activeSubtitleLabel || "Subtitle",
        });
        artInstanceRef.current.subtitle.show = true;
      } else if (activeSubtitleUrl === "") {
        artInstanceRef.current.subtitle.show = false;
      }
    }
  }, [activeSubtitleUrl, activeSubtitleLabel]);

  // Synchronize subtitles list arrival
  useEffect(() => {
    if (
      artInstanceRef.current?.subtitle &&
      subtitles.length > 0 &&
      activeSubtitleUrl !== ""
    ) {
      const targetSub =
        subtitles.find((s) => s.label === activeSubtitleLabel) ||
        subtitles.find((s) => s.url === activeSubtitleUrl) ||
        subtitles.find((s) => s.default) ||
        subtitles.find(
          (s) =>
            s.label?.toLowerCase().includes("english") ||
            s.language?.startsWith("en"),
        ) ||
        subtitles[0];
      if (targetSub) {
        artInstanceRef.current.subtitle.switch(targetSub.url, {
          name: targetSub.label,
        });
        artInstanceRef.current.subtitle.show = true;
      }

      // Attempt to dynamically update the settings menu for subtitles
      try {
        const newSelector = [
          ...subtitles.map((sub) => ({
            default: sub.default,
            html: sub.label,
            url: sub.url,
          })),
          { html: "Turn Off", url: "" },
        ];

        // Try to update existing setting if art.setting has an update method (Artplayer v5+)
        if (typeof artInstanceRef.current.setting.update === "function") {
          artInstanceRef.current.setting.update({
            name: "subtitles-menu",
            html: "Subtitles",
            width: 200,
            tooltip: targetSub?.label || "Subtitles",
            selector: newSelector,
            onSelect: function (item: any) {
              if (item.url) {
                artInstanceRef.current!.subtitle.switch(item.url, {
                  name: item.html,
                });
                artInstanceRef.current!.subtitle.show = true;
              } else {
                artInstanceRef.current!.subtitle.show = false;
              }
              return item.html;
            },
          });
        }
      } catch (e) {
        console.warn("Could not dynamically update settings", e);
      }
    }
  }, [subtitles]);

  // Synchronize customSettings (e.g. Multi-Audio Language menu: Hindi, English, Japanese, etc.)
  useEffect(() => {
    const art = artInstanceRef.current;
    if (art?.setting && customSettings.length > 0) {
      customSettings.forEach((setting, idx) => {
        try {
          const safeSetting = normalizeCustomSetting(setting, idx);
          const settingName = safeSetting.name;
          const existing = art.setting.find(settingName);
          if (existing) {
            art.setting.update(safeSetting);
          } else {
            art.setting.add(safeSetting);
          }
        } catch {
          // Gracefully ignore duplicate collisions or transient setting errors
        }
      });
    }
  }, [customSettings]);

  return (
    <div
      ref={containerRef}
      className={`w-full h-full rounded-2xl overflow-hidden bg-black text-white relative ${className}`}
    >
      {portalTarget && children
        ? createPortal(
            <div className="absolute inset-0 pointer-events-none z-[999999]">
              {children}
            </div>,
            portalTarget,
          )
        : children}
    </div>
  );
}
