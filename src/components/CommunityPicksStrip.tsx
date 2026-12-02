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
import { MILD_CARTOON_ACTION_LABEL } from '../utils/moderationPolicy';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

const CARD_WIDTH = 112;
const CARD_HEIGHT = 126;
const THUMB_SIZE = 96;
const CARD_GAP = 8;
const CARD_STRIDE = CARD_WIDTH + CARD_GAP;
const CREATOR_NAME_MAX_CHARS = 10;
const DRIFT_SPEED_PX_PER_SEC = 25; // 20-30 px/sec
const MANUAL_RESUME_DELAY_MS = 3000;

/**
 * Truncates creator nicknames at 10 characters with an ellipsis for card display.
 * Full creator name is always preserved in the card's aria-label.
 */
function truncateCreatorName(name: string, maxChars = CREATOR_NAME_MAX_CHARS): string {
  const trimmed = name.trim();
  const chars = Array.from(trimmed);
  if (chars.length <= maxChars) return trimmed;
  return `${chars.slice(0, maxChars).join('')}…`;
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
  uri: string;
  alt: string;
  contentLabel?: MarketplacePuzzle['contentLabel'];
}

const LazyCardThumb: React.FC<LazyThumbProps> = ({ uri, alt, contentLabel }) => {
  const [loaded, setLoaded] = useState(false);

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
        {!loaded ? <View style={styles.thumbPlaceholder} /> : null}
        {React.createElement('img', {
          src: uri,
          alt,
          width: THUMB_SIZE,
          height: THUMB_SIZE,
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
        {labelBadge}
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
      {labelBadge}
    </View>
  );
};

/**
 * HOME Tab "Community Picks" strip:
 * - Header ("COMMUNITY PICKS" + "SEE ALL") aligns to the shared column left & right edges.
 * - At rest, the first card starts on that same left edge; while moving/scrolling, the strip
 *   slides smoothly past both viewport edges with zero horizontal page scrollbar.
 * - All cards share identical width and height; size tag and creator name (truncated at 10 chars
 *   with ellipsis, full name in aria-label) sit on the same baseline, left and right aligned.
 */
export const CommunityPicksStrip: React.FC<CommunityPicksStripProps> = ({
  isHomeVisible,
  isOverlayOpen,
  viewportWidth,
  columnBleedX,
  onSelectPuzzle,
  onPressSeeAll,
  onPressBeFirstToPublish,
}) => {
  const reducedMotionSetting = useAppStore((s) => s.reducedMotion);
  const hideActionArt = useAppStore((s) => s.hideActionArt);
  const loadState = useCommunityPicksStore((s) => s.loadState);
  const rawItems = useCommunityPicksStore((s) => s.items);
  const loadCommunityPicks = useCommunityPicksStore((s) => s.loadCommunityPicks);

  const items = React.useMemo(
    () =>
      hideActionArt
        ? rawItems.filter((p) => p.contentLabel !== MILD_CARTOON_ACTION_LABEL)
        : rawItems,
    [rawItems, hideActionArt]
  );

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
  const hasEnteredLoopRef = useRef(false);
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
  const effectiveViewportWidth = viewportWidth > 0 ? viewportWidth : 375;
  const effectiveBleedX = Math.max(0, columnBleedX);
  const copyCount =
    shouldLoop && cycleWidth > 0
      ? Math.max(2, Math.ceil(effectiveViewportWidth / cycleWidth) + 2)
      : 1;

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
        trackNode.style.transform = `translate3d(${-wrapped.toFixed(2)}px, 0, 0)`;
        trackNode.setAttribute('data-marquee-offset', String(Math.round(wrapped)));
      }
    },
    [cycleWidth, effectiveBleedX]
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

  // Reset marquee position cleanly when viewport bleed changes (e.g. window resize)
  useEffect(() => {
    if (!shouldLoop) return;
    hasEnteredLoopRef.current = false;
    offsetRef.current = 0;
    const trackNode = trackRef.current as unknown as HTMLElement | null;
    if (trackNode && trackNode.style) {
      trackNode.style.transform = 'translate3d(0px, 0, 0)';
      trackNode.setAttribute('data-marquee-offset', '0');
    }
  }, [effectiveBleedX, shouldLoop]);

  // GPU-composited RAF marquee loop (pauses cleanly on hover, touch, focus, hidden tab, or overlay)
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
    const displayAuthor = truncateCreatorName(puzzle.authorName);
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
        <LazyCardThumb
          uri={puzzle.imageUrl}
          alt={puzzle.title}
          contentLabel={puzzle.contentLabel}
        />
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

  const renderBeFirstCard = (fullWidth = false) => {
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
          fullWidth && styles.beFirstCardFull,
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

  const fullBleedWidthStyle = {
    width: effectiveViewportWidth,
    alignSelf: 'center' as const,
  };

  return (
    <View
      testID="community-picks-section"
      role="region"
      aria-label="Community picks"
      accessibilityLabel="Community picks"
      style={styles.section}
    >
      {/* Header Row: COMMUNITY PICKS (left) + SEE ALL (right), aligned to shared column edges */}
      <View style={styles.headerRow} testID="community-picks-header">
        <Text style={styles.headerTitle} testID="community-picks-title">
          COMMUNITY PICKS
        </Text>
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
        <View style={styles.emptyWrap} testID="community-picks-empty">
          {renderBeFirstCard(true)}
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
              items.map((item) =>
                renderPuzzleCard(
                  item,
                  `c${copyIdx}-${item.id}`,
                  copyIdx > 0
                )
              )
            )}
          </View>
        </View>
      ) : (
        /* Static horizontal scrollable row (< 5 items OR prefers-reduced-motion) */
        <ScrollView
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
          {items.map((item) => renderPuzzleCard(item, `s-${item.id}`, false))}
          {items.length < 4 ? renderBeFirstCard(false) : null}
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
  emptyWrap: {
    width: '100%',
  },
  card: {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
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
  beFirstCard: {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: COLORS.border,
    padding: 8,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  beFirstCardFull: {
    width: '100%',
    height: 76,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 12,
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
    gap: 12,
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
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.98 }],
  },
});
