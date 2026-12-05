import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { MarketplacePuzzle } from '../types/marketplace';
import { useAppStore } from '../store/useAppStore';
import { useSponsorsStore } from '../store/useSponsorsStore';
import {
  COMMUNITY_PICKS_MIN_ITEMS,
  COMMUNITY_PICKS_PRELOAD_COUNT,
  COMMUNITY_PICKS_TIMEOUT_MS,
  useCommunityPicksStore,
} from '../store/useCommunityPicksStore';
import {
  formatDisplayCreatorName,
  truncateCreatorDisplayName,
} from '../utils/marketplaceUtils';
import { getCommunityThumbnailCandidates } from '../utils/thumbnailUrl';
import { MILD_CARTOON_ACTION_LABEL } from '../utils/moderationPolicy';
import {
  trackSponsorClick,
  trackSponsorImpressionOnce,
} from '../services/analyticsService';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

const CARD_WIDTH = 112;
const CARD_HEIGHT = 126;
const THUMB_SIZE = 96;
const CARD_GAP = 8;
const CARD_STRIDE = CARD_WIDTH + CARD_GAP;
const MAX_SKELETON_CARDS = 4;
const CREATOR_NAME_MAX_CHARS = 12;
const DRIFT_SPEED_PX_PER_SEC = 25; // 20-30 px/sec
const MANUAL_RESUME_DELAY_MS = 3000;
const PARTIAL_TAP_SETTLE_MS = 190;

const SHIMMER_STYLE_ID = 'tilecraft-community-shimmer-style';

function ensureWebShimmerStyles(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  if (document.getElementById(SHIMMER_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = SHIMMER_STYLE_ID;
  style.textContent = `
@keyframes tilecraftGraphiteShimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}
.tilecraft-shimmer {
  background: linear-gradient(90deg, #1E2023 25%, #2D3035 50%, #1E2023 75%);
  background-size: 200% 100%;
  animation: tilecraftGraphiteShimmer 1.6s ease-in-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  .tilecraft-shimmer {
    animation: none !important;
    background: #1E2023 !important;
  }
}
`;
  document.head.appendChild(style);
}

interface CommunityPicksStripProps {
  /** True only when HOME tab is active and no full-screen route is covering it. */
  isHomeVisible: boolean;
  /** True while the card bottom sheet or publish modal is open. */
  isOverlayOpen: boolean;
  /** Width of the visible tab viewport (used so the strip bleeds edge-to-edge without horizontal page scroll). */
  viewportWidth: number;
  /** Distance from the viewport edge to the shared centered column edge (first card starts here at rest). */
  columnBleedX: number;
  onSelectPuzzle: (puzzle: MarketplacePuzzle) => void;
  onPressSeeAll: () => void;
  onPressBeFirstToPublish: () => void;
}

interface LazyThumbProps {
  imageUrl: string;
  thumbnailUrl?: string | null;
  resolvedUrl?: string;
  alt: string;
  eager: boolean;
  preloaded: boolean;
  shouldReduceMotion: boolean;
  contentLabel?: MarketplacePuzzle['contentLabel'];
  onLoadSuccess: (url: string) => void;
  onLoadFail: () => void;
}

const LazyCardThumb: React.FC<LazyThumbProps> = ({
  imageUrl,
  thumbnailUrl,
  resolvedUrl,
  alt,
  eager,
  preloaded,
  shouldReduceMotion,
  contentLabel,
  onLoadSuccess,
  onLoadFail,
}) => {
  const candidates = useMemo(() => {
    if (resolvedUrl) return [resolvedUrl];
    return getCommunityThumbnailCandidates(imageUrl, thumbnailUrl);
  }, [imageUrl, thumbnailUrl, resolvedUrl]);

  const [candidateIdx, setCandidateIdx] = useState(0);
  const [loaded, setLoaded] = useState(preloaded);

  useEffect(() => {
    setCandidateIdx(0);
  }, [imageUrl, thumbnailUrl, resolvedUrl]);

  useEffect(() => {
    if (preloaded) setLoaded(true);
  }, [preloaded]);

  const activeUri = candidates[candidateIdx] ?? imageUrl;

  const handleError = () => {
    if (candidateIdx + 1 < candidates.length) {
      setCandidateIdx((idx) => idx + 1);
      return;
    }
    onLoadFail();
  };

  const labelBadge =
    contentLabel === MILD_CARTOON_ACTION_LABEL ? (
      <View style={styles.actionTagOverlay} pointerEvents="none" testID="community-card-action-tag">
        <Text style={styles.actionTagText} numberOfLines={1}>
          {contentLabel}
        </Text>
      </View>
    ) : null;

  if (Platform.OS === 'web') {
    return (
      <View style={styles.thumbFrame}>
        {!loaded ? (
          <View
            style={styles.thumbPlaceholder}
            {...(!shouldReduceMotion
              ? ({ className: 'tilecraft-shimmer' } as unknown as object)
              : {})}
          />
        ) : null}
        {React.createElement('img', {
          src: activeUri,
          alt,
          width: THUMB_SIZE,
          height: THUMB_SIZE,
          loading: eager ? 'eager' : 'lazy',
          decoding: 'async',
          draggable: false,
          onLoad: (e: Event) => {
            const target = e.currentTarget as HTMLImageElement | null;
            if (target && target.naturalWidth === 0) {
              handleError();
              return;
            }
            setLoaded(true);
            onLoadSuccess(activeUri);
          },
          onError: handleError,
          style: {
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
            opacity: loaded ? 1 : 0,
            transition: shouldReduceMotion ? 'none' : 'opacity 160ms ease',
            userSelect: 'none',
            pointerEvents: 'none',
          },
        })}
        {labelBadge}
      </View>
    );
  }

  return (
    <View style={styles.thumbFrame}>
      {!loaded ? <View style={styles.thumbPlaceholder} /> : null}
      <Image
        source={{ uri: activeUri }}
        resizeMode="cover"
        onLoad={() => {
          setLoaded(true);
          onLoadSuccess(activeUri);
        }}
        onError={handleError}
        style={styles.thumbNativeImg}
      />
      {labelBadge}
    </View>
  );
};

/**
 * HOME Tab "Community Picks" strip:
 * - Pre-fetches list and first 4 thumbnails (<=256px WebP with automatic fallback) from app startup.
 * - Shows at most 4 graphite shimmer skeleton cards while loading (static when reduced motion is on).
 * - 6-second timeout hides the strip cleanly and triggers up to 2 quiet background retries.
 * - If fewer than 4 valid items remain, hides the strip completely so Home closes the gap evenly.
 * - Centers any card that receives keyboard focus or a tap while partly off-screen before opening its sheet.
 */
export const CommunityPicksStrip: React.FC<CommunityPicksStripProps> = ({
  isHomeVisible,
  isOverlayOpen,
  viewportWidth,
  columnBleedX,
  onSelectPuzzle,
  onPressSeeAll,
}) => {
  const reducedMotionSetting = useAppStore((s) => s.reducedMotion);
  const hideActionArt = useAppStore((s) => s.hideActionArt);

  const loadState = useCommunityPicksStore((s) => s.loadState);
  const rawItems = useCommunityPicksStore((s) => s.items);
  const thumbStatus = useCommunityPicksStore((s) => s.thumbStatus);
  const resolvedThumbUrls = useCommunityPicksStore((s) => s.resolvedThumbUrls);
  const preloadDone = useCommunityPicksStore((s) => s.preloadDone);
  const storeTimedOut = useCommunityPicksStore((s) => s.timedOut);
  const lastLoadDurationMs = useCommunityPicksStore((s) => s.lastLoadDurationMs);
  const loadCommunityPicks = useCommunityPicksStore((s) => s.loadCommunityPicks);
  const featuredPickSponsor = useSponsorsStore((s) => s.featuredPickSponsor);
  const scheduleQuietRetry = useCommunityPicksStore((s) => s.scheduleQuietRetry);
  const markThumbLoaded = useCommunityPicksStore((s) => s.markThumbLoaded);
  const markThumbFailed = useCommunityPicksStore((s) => s.markThumbFailed);

  const [stripTimedOut, setStripTimedOut] = useState(false);
  const [osReducedMotion, setOsReducedMotion] = useState<boolean>(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    return false;
  });
  const [browserHidden, setBrowserHidden] = useState<boolean>(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      return document.visibilityState === 'hidden';
    }
    return false;
  });
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [marqueeState, setMarqueeState] = useState<'running' | 'paused' | 'static'>('static');

  const viewportRef = useRef<View | null>(null);
  const trackRef = useRef<View | null>(null);
  const staticScrollRef = useRef<ScrollView | null>(null);
  const cardNodesRef = useRef<Record<string, HTMLElement | null>>({});
  const offsetRef = useRef(0);
  const hasEnteredLoopRef = useRef(false);
  const isHoveredRef = useRef(false);
  const isFocusInsideRef = useRef(false);
  const isTouchPausedRef = useRef(false);
  const isDraggingRef = useRef(false);
  const dragMovedRef = useRef(false);
  const dragStartXRef = useRef(0);
  const dragStartOffsetRef = useRef(0);
  const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const smoothResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const shouldReduceMotion = reducedMotionSetting || osReducedMotion;

  useEffect(() => {
    ensureWebShimmerStyles();
  }, []);

  const filteredCandidates = useMemo(
    () =>
      hideActionArt
        ? rawItems.filter((p) => p.contentLabel !== MILD_CARTOON_ACTION_LABEL)
        : rawItems,
    [rawItems, hideActionArt]
  );

  // Render a card ONLY after its thumbnail has successfully loaded (zero blank frames at any point)
  // If an active Featured Community Pick sponsor has linked puzzle(s), pin them to slot #1.
  const visibleItems = useMemo(() => {
    const loaded = filteredCandidates.filter((p) => thumbStatus[p.id] === 'loaded');
    if (!featuredPickSponsor) return loaded;
    const sponsored = loaded.filter((p) => p.sponsorId === featuredPickSponsor.id);
    if (sponsored.length === 0) return loaded;
    const rest = loaded.filter((p) => p.sponsorId !== featuredPickSponsor.id);
    return [...sponsored, ...rest];
  }, [filteredCandidates, thumbStatus, featuredPickSponsor]);

  // Trigger 5-minute refresh when Home becomes visible (initial boot fetch already started in App.tsx)
  useEffect(() => {
    if (isHomeVisible) {
      loadCommunityPicks().catch(() => {});
    }
  }, [isHomeVisible, loadCommunityPicks]);

  useEffect(() => {
    if (loadState === 'ready' && preloadDone) {
      setStripTimedOut(false);
    }
  }, [loadState, preloadDone]);

  // Enforce a strict 6-second ceiling on the loading/preloading skeleton so it never hangs
  const isWaitingForInitialReveal =
    !stripTimedOut &&
    !storeTimedOut &&
    (loadState === 'idle' ||
      loadState === 'loading' ||
      (loadState === 'ready' &&
        filteredCandidates.length >= COMMUNITY_PICKS_MIN_ITEMS &&
        !preloadDone));

  useEffect(() => {
    if (!isWaitingForInitialReveal) return;
    const timer = setTimeout(() => {
      setStripTimedOut(true);
      scheduleQuietRetry();
    }, COMMUNITY_PICKS_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [isWaitingForInitialReveal, scheduleQuietRetry]);

  const isReadyToShowCards =
    loadState === 'ready' &&
    preloadDone &&
    visibleItems.length >= COMMUNITY_PICKS_MIN_ITEMS;

  // Count one featured sponsor impression per sponsor per session when visible on Home
  useEffect(() => {
    if (isHomeVisible && isReadyToShowCards && featuredPickSponsor) {
      trackSponsorImpressionOnce(featuredPickSponsor.id, 'featured');
    }
  }, [isHomeVisible, isReadyToShowCards, featuredPickSponsor?.id]);

  const shouldLoop =
    Platform.OS === 'web' &&
    isReadyToShowCards &&
    visibleItems.length >= 5 &&
    !shouldReduceMotion;

  const cycleWidth = visibleItems.length * CARD_STRIDE;
  const effectiveViewportWidth = viewportWidth > 0 ? viewportWidth : 375;
  const effectiveBleedX = Math.max(0, columnBleedX);
  const copyCount =
    shouldLoop && cycleWidth > 0
      ? Math.max(2, Math.ceil(effectiveViewportWidth / cycleWidth) + 2)
      : 1;

  // Listen for OS prefers-reduced-motion changes on web
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.matchMedia) {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setOsReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setOsReducedMotion(e.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
  }, []);

  // Listen for browser tab visibility changes
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const onVisibility = () => {
      setBrowserHidden(document.visibilityState === 'hidden');
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const applyTransform = useCallback(
    (nextOffset: number, smooth = false) => {
      if (cycleWidth <= 0) return;
      let wrapped: number;
      if (nextOffset >= effectiveBleedX + cycleWidth) {
        hasEnteredLoopRef.current = true;
        wrapped =
          effectiveBleedX +
          ((((nextOffset - effectiveBleedX) % cycleWidth) + cycleWidth) % cycleWidth);
      } else if (hasEnteredLoopRef.current && nextOffset < effectiveBleedX) {
        wrapped =
          effectiveBleedX +
          ((((nextOffset - effectiveBleedX) % cycleWidth) + cycleWidth) % cycleWidth);
      } else {
        wrapped = Math.max(0, nextOffset);
      }

      offsetRef.current = wrapped;
      const trackNode = trackRef.current as unknown as HTMLElement | null;
      if (trackNode && trackNode.style) {
        if (smooth && !shouldReduceMotion) {
          trackNode.style.transition = 'transform 180ms ease-out';
          if (smoothResetTimerRef.current) clearTimeout(smoothResetTimerRef.current);
          smoothResetTimerRef.current = setTimeout(() => {
            if (trackNode.style) trackNode.style.transition = '';
            smoothResetTimerRef.current = null;
          }, 200);
        } else if (trackNode.style.transition) {
          trackNode.style.transition = '';
        }
        trackNode.style.transform = `translate3d(${-wrapped.toFixed(2)}px, 0, 0)`;
        trackNode.setAttribute('data-marquee-offset', String(Math.round(wrapped)));
      }
    },
    [cycleWidth, effectiveBleedX, shouldReduceMotion]
  );

  const scheduleResumeAfterManual = useCallback(() => {
    isTouchPausedRef.current = true;
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    resumeTimerRef.current = setTimeout(() => {
      isTouchPausedRef.current = false;
      resumeTimerRef.current = null;
    }, MANUAL_RESUME_DELAY_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
      if (smoothResetTimerRef.current) clearTimeout(smoothResetTimerRef.current);
      if (pendingOpenTimerRef.current) clearTimeout(pendingOpenTimerRef.current);
    };
  }, []);

  /**
   * Checks whether a card is partly outside the strip viewport and centers it cleanly.
   * Returns true if the card had to be scrolled into view.
   */
  const scrollCardIntoCenter = useCallback(
    (cardKey: string, itemIndex: number, alwaysCenter = false): boolean => {
      if (Platform.OS === 'web') {
        const cardEl = cardNodesRef.current[cardKey];
        if (!cardEl || typeof cardEl.getBoundingClientRect !== 'function') {
          return false;
        }

        const vpNode = (
          shouldLoop ? viewportRef.current : staticScrollRef.current
        ) as unknown as HTMLElement | null;
        const vpRect =
          vpNode && typeof vpNode.getBoundingClientRect === 'function'
            ? vpNode.getBoundingClientRect()
            : { left: 0, right: window.innerWidth, width: window.innerWidth };

        const cardRect = cardEl.getBoundingClientRect();
        const isPartlyHidden =
          cardRect.left < vpRect.left + 4 || cardRect.right > vpRect.right - 4;

        if (!isPartlyHidden && !alwaysCenter) {
          return false;
        }

        if (shouldLoop) {
          const cardCenter = cardRect.left + cardRect.width / 2;
          const vpCenter = vpRect.left + vpRect.width / 2;
          const delta = cardCenter - vpCenter;
          if (Math.abs(delta) > 2) {
            applyTransform(offsetRef.current + delta, true);
          }
        } else if (typeof cardEl.scrollIntoView === 'function') {
          cardEl.scrollIntoView({
            behavior: shouldReduceMotion ? 'auto' : 'smooth',
            inline: 'center',
            block: 'nearest',
          });
        }
        return isPartlyHidden;
      }

      // Native ScrollView centering fallback
      if (!shouldLoop && staticScrollRef.current) {
        const targetX = Math.max(
          0,
          itemIndex * CARD_STRIDE + effectiveBleedX - (effectiveViewportWidth - CARD_WIDTH) / 2
        );
        staticScrollRef.current.scrollTo({
          x: targetX,
          animated: !shouldReduceMotion,
        });
      }
      return false;
    },
    [shouldLoop, applyTransform, shouldReduceMotion, effectiveBleedX, effectiveViewportWidth]
  );

  // Reset marquee position cleanly when viewport bleed changes
  useEffect(() => {
    if (!shouldLoop) return;
    hasEnteredLoopRef.current = false;
    offsetRef.current = 0;
    const trackNode = trackRef.current as unknown as HTMLElement | null;
    if (trackNode && trackNode.style) {
      trackNode.style.transition = '';
      trackNode.style.transform = 'translate3d(0px, 0, 0)';
      trackNode.setAttribute('data-marquee-offset', '0');
    }
  }, [effectiveBleedX, shouldLoop]);

  // GPU-composited RAF marquee loop
  useEffect(() => {
    if (!shouldLoop) {
      setMarqueeState('static');
      offsetRef.current = 0;
      hasEnteredLoopRef.current = false;
      const trackNode = trackRef.current as unknown as HTMLElement | null;
      if (trackNode && trackNode.style) {
        trackNode.style.transform = 'none';
        trackNode.setAttribute('data-marquee-offset', '0');
      }
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();
    let prevRunning: boolean | null = null;

    const tick = (now: number) => {
      const dtSec = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      const paused =
        !isHomeVisible ||
        browserHidden ||
        isOverlayOpen ||
        isHoveredRef.current ||
        isFocusInsideRef.current ||
        isTouchPausedRef.current ||
        isDraggingRef.current;

      const running = !paused;
      if (running !== prevRunning) {
        prevRunning = running;
        setMarqueeState(running ? 'running' : 'paused');
      }

      if (running) {
        applyTransform(offsetRef.current + DRIFT_SPEED_PX_PER_SEC * dtSec);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [shouldLoop, isHomeVisible, browserHidden, isOverlayOpen, applyTransform]);

  // Attach hover, touch/pointer drag, wheel, and keyboard focus listeners on web
  useEffect(() => {
    if (Platform.OS !== 'web' || !shouldLoop) return;
    const node = viewportRef.current as unknown as HTMLElement | null;
    if (!node) return;

    const onMouseEnter = () => {
      isHoveredRef.current = true;
      setMarqueeState('paused');
    };
    const onMouseLeave = () => {
      isHoveredRef.current = false;
      isDraggingRef.current = false;
    };
    const onFocusIn = () => {
      isFocusInsideRef.current = true;
      setMarqueeState('paused');
    };
    const onFocusOut = (e: FocusEvent) => {
      const next = e.relatedTarget as Node | null;
      if (!next || !node.contains(next)) {
        isFocusInsideRef.current = false;
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      isDraggingRef.current = true;
      dragMovedRef.current = false;
      dragStartXRef.current = e.clientX;
      dragStartOffsetRef.current = offsetRef.current;
      scheduleResumeAfterManual();
      setMarqueeState('paused');
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!isDraggingRef.current) return;
      const dx = e.clientX - dragStartXRef.current;
      if (Math.abs(dx) > 6) {
        dragMovedRef.current = true;
      }
      if (dragMovedRef.current) {
        applyTransform(dragStartOffsetRef.current - dx);
        scheduleResumeAfterManual();
      }
    };
    const onPointerUp = () => {
      if (!isDraggingRef.current) return;
      isDraggingRef.current = false;
      scheduleResumeAfterManual();
      setTimeout(() => {
        dragMovedRef.current = false;
      }, 60);
    };
    const onTouchStart = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t) return;
      isDraggingRef.current = true;
      dragMovedRef.current = false;
      dragStartXRef.current = t.clientX;
      dragStartOffsetRef.current = offsetRef.current;
      scheduleResumeAfterManual();
      setMarqueeState('paused');
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!isDraggingRef.current) return;
      const t = e.touches[0];
      if (!t) return;
      const dx = t.clientX - dragStartXRef.current;
      if (Math.abs(dx) > 6) dragMovedRef.current = true;
      if (dragMovedRef.current) {
        applyTransform(dragStartOffsetRef.current - dx);
        scheduleResumeAfterManual();
      }
    };
    const onTouchEnd = () => {
      isDraggingRef.current = false;
      scheduleResumeAfterManual();
      setTimeout(() => {
        dragMovedRef.current = false;
      }, 60);
    };
    const onWheel = (e: WheelEvent) => {
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : 0;
      if (delta === 0) return;
      e.preventDefault();
      applyTransform(offsetRef.current + delta);
      scheduleResumeAfterManual();
      setMarqueeState('paused');
    };

    node.addEventListener('mouseenter', onMouseEnter);
    node.addEventListener('mouseleave', onMouseLeave);
    node.addEventListener('focusin', onFocusIn);
    node.addEventListener('focusout', onFocusOut);
    node.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    node.addEventListener('touchstart', onTouchStart, { passive: true });
    node.addEventListener('touchmove', onTouchMove, { passive: true });
    node.addEventListener('touchend', onTouchEnd);
    node.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      node.removeEventListener('mouseenter', onMouseEnter);
      node.removeEventListener('mouseleave', onMouseLeave);
      node.removeEventListener('focusin', onFocusIn);
      node.removeEventListener('focusout', onFocusOut);
      node.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      node.removeEventListener('touchstart', onTouchStart);
      node.removeEventListener('touchmove', onTouchMove);
      node.removeEventListener('touchend', onTouchEnd);
      node.removeEventListener('wheel', onWheel);
    };
  }, [shouldLoop, applyTransform, scheduleResumeAfterManual]);

  // Hide the entire strip cleanly when offline, errored, timed out, or < 4 valid items remain
  if (!isWaitingForInitialReveal && !isReadyToShowCards) {
    return null;
  }

  const handleCardPress = (
    puzzle: MarketplacePuzzle,
    cardKey: string,
    itemIndex: number,
    isSponsoredCard: boolean
  ) => {
    if (dragMovedRef.current) return;
    if (isSponsoredCard && featuredPickSponsor) {
      trackSponsorClick(featuredPickSponsor.id, 'featured');
    }
    const wasPartlyHidden = scrollCardIntoCenter(cardKey, itemIndex, false);
    if (wasPartlyHidden) {
      scheduleResumeAfterManual();
      if (pendingOpenTimerRef.current) clearTimeout(pendingOpenTimerRef.current);
      if (shouldReduceMotion) {
        onSelectPuzzle(puzzle);
      } else {
        pendingOpenTimerRef.current = setTimeout(() => {
          pendingOpenTimerRef.current = null;
          onSelectPuzzle(puzzle);
        }, PARTIAL_TAP_SETTLE_MS);
      }
      return;
    }
    onSelectPuzzle(puzzle);
  };

  const renderPuzzleCard = (
    puzzle: MarketplacePuzzle,
    itemIndex: number,
    key: string,
    isDuplicate = false
  ) => {
    const rawCredit = puzzle.creditName || puzzle.authorName;
    const fullCreatorName = formatDisplayCreatorName(rawCredit);
    const displayAuthor = truncateCreatorDisplayName(
      rawCredit,
      CREATOR_NAME_MAX_CHARS
    );
    const label = `${puzzle.title}, ${puzzle.recommendedGridSize}×${puzzle.recommendedGridSize}, by ${fullCreatorName}`;
    const isFocused = !isDuplicate && focusedKey === key;
    const isEager = itemIndex < COMMUNITY_PICKS_PRELOAD_COUNT;
    const isPreloaded = thumbStatus[puzzle.id] === 'loaded';
    const isSponsoredCard =
      Boolean(featuredPickSponsor) &&
      (puzzle.sponsorId === featuredPickSponsor?.id ||
        (itemIndex === 0 &&
          !visibleItems.some((p) => p.sponsorId === featuredPickSponsor?.id)));

    return (
      <Pressable
        key={key}
        ref={(node) => {
          cardNodesRef.current[key] = node as unknown as HTMLElement | null;
        }}
        testID={isDuplicate ? undefined : `community-pick-card-${puzzle.id}`}
        onPress={() => handleCardPress(puzzle, key, itemIndex, isSponsoredCard)}
        onFocus={() => {
          if (!isDuplicate) {
            isFocusInsideRef.current = true;
            setMarqueeState('paused');
            setFocusedKey(key);
            scrollCardIntoCenter(key, itemIndex, true);
          }
        }}
        onBlur={() => {
          if (!isDuplicate) {
            setFocusedKey((cur) => (cur === key ? null : cur));
          }
        }}
        accessibilityRole="button"
        accessibilityLabel={
          isSponsoredCard && featuredPickSponsor
            ? `${label}, sponsored by ${featuredPickSponsor.name}`
            : label
        }
        aria-label={
          isSponsoredCard && featuredPickSponsor
            ? `${label}, sponsored by ${featuredPickSponsor.name}`
            : label
        }
        aria-hidden={isDuplicate ? true : undefined}
        tabIndex={isDuplicate ? -1 : 0}
        style={({ pressed }) => [
          styles.card,
          isSponsoredCard && styles.cardSponsored,
          isFocused && styles.cardFocused,
          pressed && styles.pressed,
        ]}
      >
        <LazyCardThumb
          imageUrl={puzzle.imageUrl}
          thumbnailUrl={puzzle.thumbnailUrl}
          resolvedUrl={resolvedThumbUrls[puzzle.id]}
          alt={puzzle.title}
          eager={isEager}
          preloaded={isPreloaded}
          shouldReduceMotion={shouldReduceMotion}
          contentLabel={puzzle.contentLabel}
          onLoadSuccess={(url) => markThumbLoaded(puzzle.id, url)}
          onLoadFail={() => markThumbFailed(puzzle.id)}
        />
        {isSponsoredCard ? (
          <View
            style={styles.cardSponsorBadge}
            pointerEvents="none"
            testID={isDuplicate ? undefined : `community-pick-sponsored-${puzzle.id}`}
          >
            <Text style={styles.cardSponsorBadgeText}>SPONSORED</Text>
          </View>
        ) : null}
        <View style={styles.cardMetaRow}>
          <Text style={styles.sizeTagText}>
            {puzzle.recommendedGridSize}×{puzzle.recommendedGridSize}
          </Text>
          <Text style={styles.authorText} numberOfLines={1}>
            {displayAuthor}
          </Text>
        </View>
      </Pressable>
    );
  };

  const fullBleedWidthStyle = {
    width: effectiveViewportWidth,
    alignSelf: 'center' as const,
  };

  const shimmerWebProps =
    Platform.OS === 'web' && !shouldReduceMotion
      ? ({ className: 'tilecraft-shimmer' } as unknown as object)
      : {};

  return (
    <View
      testID="community-picks-section"
      role="region"
      aria-label="Community picks"
      accessibilityLabel="Community picks"
      style={styles.section}
      {...(Platform.OS === 'web' && lastLoadDurationMs !== null
        ? ({ dataSet: { loadMs: String(lastLoadDurationMs) } } as unknown as object)
        : {})}
    >
      {/* Header Row: COMMUNITY PICKS (left) + optional Sponsor pill (wide screens) + SEE ALL (right) */}
      <View style={styles.headerRow} testID="community-picks-header">
        <View style={styles.headerTitleGroup}>
          <Text
            style={styles.headerTitle}
            testID="community-picks-title"
            numberOfLines={1}
          >
            COMMUNITY PICKS
          </Text>
          {featuredPickSponsor && effectiveViewportWidth >= 420 ? (
            <View
              style={styles.featuredSponsorChip}
              testID="community-picks-sponsor-chip"
            >
              <Text style={styles.featuredSponsorText} numberOfLines={1}>
                SPONSORED · {featuredPickSponsor.name.toUpperCase()}
              </Text>
            </View>
          ) : null}
        </View>
        <Pressable
          testID="community-picks-see-all"
          onPress={onPressSeeAll}
          onFocus={() => setFocusedKey('see-all')}
          onBlur={() => setFocusedKey((cur) => (cur === 'see-all' ? null : cur))}
          accessibilityRole="button"
          accessibilityLabel="See all community puzzles in Photos tab"
          style={({ pressed }) => [
            styles.seeAllBtn,
            focusedKey === 'see-all' && styles.seeAllFocused,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.seeAllText}>SEE ALL</Text>
          <Ionicons name="chevron-forward" size={14} color={COLORS.textSecondary} />
        </Pressable>
      </View>

      {/* Content Area */}
      {isWaitingForInitialReveal ? (
        <View
          style={[styles.skeletonViewport, fullBleedWidthStyle]}
          testID="community-picks-loading"
          aria-busy={true}
        >
          <View style={[styles.skeletonRow, { paddingLeft: effectiveBleedX }]}>
            {Array.from({ length: MAX_SKELETON_CARDS }).map((_, i) => (
              <View
                key={i}
                style={styles.skeletonCard}
                testID={`community-picks-skeleton-${i}`}
              >
                <View style={styles.skeletonThumb} {...shimmerWebProps} />
                <View style={styles.skeletonLine} {...shimmerWebProps} />
              </View>
            ))}
          </View>
        </View>
      ) : shouldLoop ? (
        /* Continuous GPU-composited marquee (>= 5 items & reduced motion OFF) */
        <View
          ref={viewportRef}
          testID="community-picks-marquee-viewport"
          style={[styles.marqueeViewport, fullBleedWidthStyle]}
          {...(Platform.OS === 'web'
            ? ({ dataSet: { marqueeState } } as unknown as object)
            : {})}
        >
          <View
            ref={trackRef}
            testID="community-picks-marquee-track"
            style={[styles.marqueeTrack, { paddingLeft: effectiveBleedX }]}
            {...(Platform.OS === 'web'
              ? ({ dataSet: { marqueeState, marqueeOffset: '0' } } as unknown as object)
              : {})}
          >
            {Array.from({ length: copyCount }).map((_, copyIdx) =>
              visibleItems.map((item, idx) =>
                renderPuzzleCard(
                  item,
                  idx,
                  `c${copyIdx}-${item.id}`,
                  copyIdx > 0
                )
              )
            )}
          </View>
        </View>
      ) : (
        /* Static horizontal scrollable row (4 items OR prefers-reduced-motion) */
        <ScrollView
          ref={staticScrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          testID="community-picks-static-scroll"
          style={[styles.staticScroll, fullBleedWidthStyle]}
          contentContainerStyle={[
            styles.staticRow,
            {
              paddingLeft: effectiveBleedX,
              paddingRight: effectiveBleedX,
            },
          ]}
        >
          {visibleItems.map((item, idx) =>
            renderPuzzleCard(item, idx, `s-${item.id}`, false)
          )}
        </ScrollView>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  section: {
    width: '100%',
    gap: 8,
  },
  headerRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 24,
  },
  headerTitle: {
    fontFamily: FONTS.display,
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 1,
  },
  seeAllBtn: {
    minHeight: 44,
    minWidth: 44,
    paddingLeft: 8,
    paddingRight: 0,
    marginVertical: -10,
    borderRadius: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 2,
  },
  seeAllFocused:
    Platform.OS === 'web'
      ? ({
          outlineStyle: 'solid',
          outlineWidth: 2,
          outlineColor: PALETTE.cream,
          outlineOffset: 2,
        } as unknown as object)
      : {
          borderWidth: 2,
          borderColor: PALETTE.cream,
        },
  seeAllText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 14,
    lineHeight: 16,
    letterSpacing: 0.8,
  },
  headerTitleGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  featuredSponsorChip: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
    maxWidth: 135,
  },
  featuredSponsorText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 9,
    letterSpacing: 0.4,
  },
  cardSponsored: {
    borderColor: '#BBC0C4',
  },
  cardSponsorBadge: {
    position: 'absolute',
    top: 10,
    left: 10,
    backgroundColor: 'rgba(24, 26, 29, 0.88)',
    borderWidth: 1,
    borderColor: '#BBC0C4',
    borderRadius: 3,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  cardSponsorBadgeText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.cream,
    fontSize: 8,
    letterSpacing: 0.5,
  },
  skeletonViewport: {
    overflow: 'hidden',
  },
  skeletonRow: {
    flexDirection: 'row',
    gap: CARD_GAP,
  },
  skeletonCard: {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    padding: 6,
    justifyContent: 'space-between',
    borderWidth: 2,
    borderColor: COLORS.borderSubtle,
  },
  skeletonThumb: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    alignSelf: 'center',
    borderRadius: 5,
    backgroundColor: '#1E2023',
    borderWidth: 2,
    borderColor: COLORS.borderSubtle,
  },
  skeletonLine: {
    height: 12,
    borderRadius: 3,
    backgroundColor: '#1E2023',
  },
  marqueeViewport: {
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? ({ cursor: 'grab', touchAction: 'pan-y' } as unknown as object)
      : {}),
  },
  marqueeTrack: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: CARD_GAP,
    ...(Platform.OS === 'web'
      ? ({ willChange: 'transform', width: 'max-content' } as unknown as object)
      : {}),
  },
  staticScroll: {
    flexGrow: 0,
  },
  staticRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: CARD_GAP,
  },
  card: {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    position: 'relative',
    padding: 6,
    justifyContent: 'space-between',
    borderWidth: 2,
    borderColor: COLORS.borderSubtle,
  },
  cardFocused: {
    borderColor: PALETTE.cream,
  },
  thumbFrame: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    alignSelf: 'center',
    borderRadius: 5,
    borderWidth: 2,
    borderColor: COLORS.border,
    overflow: 'hidden',
    backgroundColor: '#1E2023',
    position: 'relative',
  },
  thumbPlaceholder: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#1E2023',
  },
  thumbNativeImg: {
    width: '100%',
    height: '100%',
  },
  actionTagOverlay: {
    position: 'absolute',
    left: 3,
    right: 3,
    bottom: 3,
    backgroundColor: 'rgba(17, 18, 20, 0.86)',
    borderRadius: 3,
    paddingHorizontal: 4,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  actionTagText: {
    color: COLORS.textPrimary,
    fontSize: 8.5,
    lineHeight: 10,
    fontWeight: '700',
    textAlign: 'center',
  },
  cardMetaRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 4,
  },
  sizeTagText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 11,
    lineHeight: 14,
    flexShrink: 0,
  },
  authorText: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    textAlign: 'right',
  },
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.98 }],
  },
});
