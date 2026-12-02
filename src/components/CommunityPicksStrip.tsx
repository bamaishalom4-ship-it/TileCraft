import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import { useCommunityPicksStore } from '../store/useCommunityPicksStore';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

const CARD_WIDTH = 100;
const CARD_GAP = 8;
const CARD_STRIDE = CARD_WIDTH + CARD_GAP;
const DRIFT_SPEED_PX_PER_SEC = 25; // 20-30 px/sec
const MANUAL_RESUME_DELAY_MS = 3000;

interface CommunityPicksStripProps {
  /** True only when HOME tab is active and no full-screen route is covering it. */
  isHomeVisible: boolean;
  /** True while the card bottom sheet or publish modal is open. */
  isOverlayOpen: boolean;
  onSelectPuzzle: (puzzle: MarketplacePuzzle) => void;
  onPressSeeAll: () => void;
  onPressBeFirstToPublish: () => void;
}

interface LazyThumbProps {
  uri: string;
  alt: string;
}

const LazyCardThumb: React.FC<LazyThumbProps> = ({ uri, alt }) => {
  const [loaded, setLoaded] = useState(false);

  if (Platform.OS === 'web') {
    return (
      <View style={styles.thumbFrame}>
        {!loaded ? <View style={styles.thumbPlaceholder} /> : null}
        {React.createElement('img', {
          src: uri,
          alt,
          width: 88,
          height: 88,
          loading: 'lazy',
          decoding: 'async',
          draggable: false,
          onLoad: () => setLoaded(true),
          onError: () => setLoaded(true),
          style: {
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
            opacity: loaded ? 1 : 0,
            transition: 'opacity 160ms ease',
            userSelect: 'none',
            pointerEvents: 'none',
          },
        })}
      </View>
    );
  }

  return (
    <View style={styles.thumbFrame}>
      {!loaded ? <View style={styles.thumbPlaceholder} /> : null}
      <Image
        source={{ uri }}
        resizeMode="cover"
        onLoadEnd={() => setLoaded(true)}
        style={styles.thumbNativeImg}
      />
    </View>
  );
};

/**
 * HOME Tab "Community Picks" strip:
 * - Reads approved Marketplace puzzles via the existing read endpoint (cached 5 min).
 * - Zero orange anywhere on the strip (strict Arcade Graphite chrome).
 * - Seamless right-to-left CSS transform marquee when >= 5 items and reduced motion is off.
 * - Pauses on hover, touch/swipe (resumes after 3s inactivity), keyboard focus, hidden Home tab,
 *   hidden browser tab, or open modal.
 * - Static scrollable row for < 5 items or prefers-reduced-motion.
 * - Fewer than 4 items: followed by one "Be the first to publish" card.
 * - 0 items: shows only the "Be the first to publish" card.
 * - Offline / error: compact "Community is unavailable right now" row with Retry.
 */
export const CommunityPicksStrip: React.FC<CommunityPicksStripProps> = ({
  isHomeVisible,
  isOverlayOpen,
  onSelectPuzzle,
  onPressSeeAll,
  onPressBeFirstToPublish,
}) => {
  const reducedMotionSetting = useAppStore((s) => s.reducedMotion);
  const loadState = useCommunityPicksStore((s) => s.loadState);
  const items = useCommunityPicksStore((s) => s.items);
  const loadCommunityPicks = useCommunityPicksStore((s) => s.loadCommunityPicks);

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
  const offsetRef = useRef(0);
  const isHoveredRef = useRef(false);
  const isFocusInsideRef = useRef(false);
  const lastInputWasKeyboardRef = useRef(false);
  const isTouchPausedRef = useRef(false);
  const isDraggingRef = useRef(false);
  const dragMovedRef = useRef(false);
  const dragStartXRef = useRef(0);
  const dragStartOffsetRef = useRef(0);
  const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const shouldReduceMotion = reducedMotionSetting || osReducedMotion;
  const shouldLoop =
    Platform.OS === 'web' &&
    loadState === 'ready' &&
    items.length >= 5 &&
    !shouldReduceMotion;
  const cycleWidth = items.length * CARD_STRIDE;

  // Initial load & 5-minute background refresh when Home becomes visible
  useEffect(() => {
    if (isHomeVisible) {
      loadCommunityPicks().catch(() => {});
    }
  }, [isHomeVisible, loadCommunityPicks]);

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
    (nextOffset: number) => {
      if (cycleWidth <= 0) return;
      const wrapped = ((nextOffset % cycleWidth) + cycleWidth) % cycleWidth;
      offsetRef.current = wrapped;
      const trackNode = trackRef.current as unknown as HTMLElement | null;
      if (trackNode && trackNode.style) {
        trackNode.style.transform = `translate3d(${-wrapped.toFixed(2)}px, 0, 0)`;
        trackNode.setAttribute('data-marquee-offset', String(Math.round(wrapped)));
      }
    },
    [cycleWidth]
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
    };
  }, []);

  // GPU-composited RAF marquee loop (pauses cleanly on hover, touch, focus, hidden tab, or overlay)
  useEffect(() => {
    if (!shouldLoop) {
      setMarqueeState('static');
      offsetRef.current = 0;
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

    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Tab' || e.key.startsWith('Arrow')) {
        lastInputWasKeyboardRef.current = true;
      }
    };
    const onWindowPointerDown = () => {
      lastInputWasKeyboardRef.current = false;
    };
    const onMouseEnter = () => {
      isHoveredRef.current = true;
      setMarqueeState('paused');
    };
    const onMouseLeave = () => {
      isHoveredRef.current = false;
      isDraggingRef.current = false;
    };
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      const isKeyboardFocus =
        lastInputWasKeyboardRef.current ||
        Boolean(target && typeof target.matches === 'function' && target.matches(':focus-visible'));
      if (isKeyboardFocus) {
        isFocusInsideRef.current = true;
        setMarqueeState('paused');
      }
    };
    const onFocusOut = (e: FocusEvent) => {
      const next = e.relatedTarget as Node | null;
      if (!next || !node.contains(next)) {
        isFocusInsideRef.current = false;
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      lastInputWasKeyboardRef.current = false;
      isFocusInsideRef.current = false;
      setFocusedKey(null);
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
      applyTransform(dragStartOffsetRef.current - dx);
      scheduleResumeAfterManual();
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
      lastInputWasKeyboardRef.current = false;
      isFocusInsideRef.current = false;
      setFocusedKey(null);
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
      applyTransform(dragStartOffsetRef.current - dx);
      scheduleResumeAfterManual();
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

    window.addEventListener('keydown', onWindowKeyDown, true);
    window.addEventListener('pointerdown', onWindowPointerDown, true);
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
      window.removeEventListener('keydown', onWindowKeyDown, true);
      window.removeEventListener('pointerdown', onWindowPointerDown, true);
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

  const handleCardPress = (puzzle: MarketplacePuzzle) => {
    if (dragMovedRef.current) return;
    onSelectPuzzle(puzzle);
  };

  const renderPuzzleCard = (
    puzzle: MarketplacePuzzle,
    key: string,
    isDuplicate = false
  ) => {
    const label = `${puzzle.title}, ${puzzle.recommendedGridSize}×${puzzle.recommendedGridSize}, by ${puzzle.authorName}`;
    const isFocused = !isDuplicate && focusedKey === key;

    return (
      <Pressable
        key={key}
        testID={isDuplicate ? undefined : `community-pick-card-${puzzle.id}`}
        onPress={() => handleCardPress(puzzle)}
        onFocus={() => {
          if (!isDuplicate) setFocusedKey(key);
        }}
        onBlur={() => {
          if (!isDuplicate) setFocusedKey((cur) => (cur === key ? null : cur));
        }}
        accessibilityRole="button"
        accessibilityLabel={label}
        aria-label={label}
        aria-hidden={isDuplicate ? true : undefined}
        tabIndex={isDuplicate ? -1 : 0}
        style={({ pressed }) => [
          styles.card,
          isFocused && styles.cardFocused,
          pressed && styles.pressed,
        ]}
      >
        <LazyCardThumb uri={puzzle.imageUrl} alt={puzzle.title} />
        <View style={styles.cardMetaRow}>
          <View style={styles.sizeTag}>
            <Text style={styles.sizeTagText}>
              {puzzle.recommendedGridSize}×{puzzle.recommendedGridSize}
            </Text>
          </View>
          <Text style={styles.authorText} numberOfLines={1}>
            {puzzle.authorName}
          </Text>
        </View>
      </Pressable>
    );
  };

  const renderBeFirstCard = () => {
    const isFocused = focusedKey === 'be-first';
    return (
      <Pressable
        key="be-first-publish"
        testID="community-be-first-card"
        onPress={onPressBeFirstToPublish}
        onFocus={() => setFocusedKey('be-first')}
        onBlur={() => setFocusedKey((cur) => (cur === 'be-first' ? null : cur))}
        accessibilityRole="button"
        accessibilityLabel="Be the first to publish a community photo puzzle"
        style={({ pressed }) => [
          styles.beFirstCard,
          items.length === 0 && styles.beFirstCardFull,
          isFocused && styles.cardFocused,
          pressed && styles.pressed,
        ]}
      >
        <View style={styles.beFirstIconWrap}>
          <Ionicons name="add" size={22} color={COLORS.textPrimary} />
        </View>
        <Text style={styles.beFirstTitle} numberOfLines={2}>
          Be the first to publish
        </Text>
      </Pressable>
    );
  };

  return (
    <View
      testID="community-picks-section"
      role="region"
      aria-label="Community picks"
      accessibilityLabel="Community picks"
      style={styles.section}
    >
      {/* Header Row: COMMUNITY PICKS (Silkscreen, #BBC0C4) + SEE ALL */}
      <View style={styles.headerRow}>
        <Text style={styles.headerTitle}>COMMUNITY PICKS</Text>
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
      {loadState === 'idle' || loadState === 'loading' ? (
        <View style={styles.skeletonRow} testID="community-picks-loading">
          {[0, 1, 2].map((i) => (
            <View key={i} style={styles.skeletonCard}>
              <View style={styles.skeletonThumb} />
              <View style={styles.skeletonLine} />
            </View>
          ))}
        </View>
      ) : loadState === 'error' ? (
        <View style={styles.errorRow} testID="community-picks-error">
          <Text style={styles.errorText}>Community is unavailable right now</Text>
          <Pressable
            testID="community-picks-retry"
            onPress={() => loadCommunityPicks({ force: true })}
            onFocus={() => setFocusedKey('retry')}
            onBlur={() => setFocusedKey((cur) => (cur === 'retry' ? null : cur))}
            accessibilityRole="button"
            accessibilityLabel="Retry loading community picks"
            style={({ pressed }) => [
              styles.retryBtn,
              focusedKey === 'retry' && styles.cardFocused,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.retryBtnText}>RETRY</Text>
          </Pressable>
        </View>
      ) : items.length === 0 ? (
        <View style={styles.staticRow} testID="community-picks-empty">
          {renderBeFirstCard()}
        </View>
      ) : shouldLoop ? (
        /* Continuous GPU-composited marquee (>= 5 items & reduced motion OFF) */
        <View
          ref={viewportRef}
          testID="community-picks-marquee-viewport"
          style={styles.marqueeViewport}
          {...(Platform.OS === 'web'
            ? ({ dataSet: { marqueeState } } as unknown as object)
            : {})}
        >
          <View
            ref={trackRef}
            testID="community-picks-marquee-track"
            style={styles.marqueeTrack}
            {...(Platform.OS === 'web'
              ? ({ dataSet: { marqueeState, marqueeOffset: '0' } } as unknown as object)
              : {})}
          >
            {items.map((item) => renderPuzzleCard(item, `a-${item.id}`, false))}
            {items.map((item) => renderPuzzleCard(item, `b-${item.id}`, true))}
          </View>
        </View>
      ) : (
        /* Static horizontal scrollable row (< 5 items OR prefers-reduced-motion) */
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          testID="community-picks-static-scroll"
          contentContainerStyle={styles.staticRow}
        >
          {items.map((item) => renderPuzzleCard(item, `s-${item.id}`, false))}
          {items.length < 4 ? renderBeFirstCard() : null}
        </ScrollView>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  section: {
    width: '100%',
    gap: 4,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 36,
  },
  headerTitle: {
    fontFamily: FONTS.display,
    color: COLORS.textSecondary,
    fontSize: 12,
    letterSpacing: 1,
  },
  seeAllBtn: {
    minHeight: 44,
    paddingHorizontal: 8,
    marginVertical: -6,
    borderRadius: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  seeAllFocused: {
    borderColor: PALETTE.cream,
  },
  seeAllText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 14,
    letterSpacing: 0.8,
  },
  marqueeViewport: {
    width: '100%',
    overflow: 'hidden',
    paddingVertical: 2,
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
  staticRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: CARD_GAP,
    paddingVertical: 2,
  },
  card: {
    width: CARD_WIDTH,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    padding: 4,
    gap: 4,
    borderWidth: 2,
    borderColor: COLORS.borderSubtle,
  },
  cardFocused: {
    borderColor: PALETTE.cream,
  },
  thumbFrame: {
    width: 88,
    height: 88,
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
  cardMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 1,
    minHeight: 18,
  },
  sizeTag: {
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 3,
    paddingHorizontal: 4,
    paddingVertical: 1,
    flexShrink: 0,
  },
  sizeTagText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 11,
    lineHeight: 12,
  },
  authorText: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 11,
    fontWeight: '600',
  },
  beFirstCard: {
    width: 112,
    minHeight: 116,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: COLORS.border,
    padding: 10,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  beFirstCardFull: {
    width: '100%',
    minHeight: 74,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 10,
  },
  beFirstIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 6,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  beFirstTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 14,
    lineHeight: 17,
    textAlign: 'center',
  },
  errorRow: {
    width: '100%',
    minHeight: 62,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  errorText: {
    flex: 1,
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 17,
  },
  retryBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 6,
    backgroundColor: COLORS.background,
    borderWidth: 2,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 14,
    letterSpacing: 0.8,
  },
  skeletonRow: {
    flexDirection: 'row',
    gap: CARD_GAP,
    paddingVertical: 2,
  },
  skeletonCard: {
    width: CARD_WIDTH,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    padding: 4,
    gap: 5,
    borderWidth: 2,
    borderColor: COLORS.borderSubtle,
  },
  skeletonThumb: {
    width: 88,
    height: 88,
    alignSelf: 'center',
    borderRadius: 5,
    backgroundColor: '#1E2023',
    borderWidth: 2,
    borderColor: COLORS.borderSubtle,
  },
  skeletonLine: {
    height: 14,
    borderRadius: 3,
    backgroundColor: '#1E2023',
    marginHorizontal: 2,
  },
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.98 }],
  },
});
