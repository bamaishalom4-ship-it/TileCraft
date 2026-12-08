import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppStore } from '../store/useAppStore';
import { useOnlineDuelStore } from '../store/useOnlineDuelStore';
import { trackEvent } from '../services/analyticsService';
import {
  countActiveLiveRaces,
  formatLiveRacesLabel,
  shouldShowLiveRacesWidget,
} from '../utils/liveRacesWidgetUtils';
import { FONTS } from '../theme/tokens';

interface LiveRacesPillProps {
  screen: 'home' | 'boards';
  onOpenBoardRoom: () => void;
}

function prefersOsReducedMotion(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.matchMedia) {
    return false;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/**
 * Compact Arcade Graphite + slow teal pulse pill ("2 open races").
 * - Strictly secondary / teal styling — never orange (preserves single orange CTA per screen).
 * - Shows ONLY the live open race count.
 * - Respects in-app and OS reduced-motion preferences (static when reduced motion is ON).
 * - Dismissible for the current session.
 * - Hidden when Board Room kill switch is OFF or count is 0.
 */
export const LiveRacesPill: React.FC<LiveRacesPillProps> = ({
  screen,
  onOpenBoardRoom,
}) => {
  const reducedMotion = useAppStore((s) => s.reducedMotion);
  const boardRoomEnabled = useOnlineDuelStore((s) => s.boardRoomEnabled);
  const boardListings = useOnlineDuelStore((s) => s.boardListings);
  const boardServerOffsetMs = useOnlineDuelStore((s) => s.boardServerOffsetMs);
  const liveRacesDismissed = useOnlineDuelStore((s) => s.liveRacesDismissed);
  const dismissLiveRacesWidget = useOnlineDuelStore((s) => s.dismissLiveRacesWidget);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const pulseAnim = useRef(new Animated.Value(1)).current;

  const shouldReduceMotion = reducedMotion || prefersOsReducedMotion();

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);

  const openCount = countActiveLiveRaces(
    boardListings,
    boardRoomEnabled,
    nowMs + boardServerOffsetMs
  );

  const visible = shouldShowLiveRacesWidget({
    openCount,
    boardRoomEnabled,
    dismissedForSession: liveRacesDismissed,
  });

  useEffect(() => {
    if (!visible || shouldReduceMotion) {
      pulseAnim.stopAnimation();
      pulseAnim.setValue(1);
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 0.42,
          duration: 1350,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 1350,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => {
      loop.stop();
      pulseAnim.setValue(1);
    };
  }, [visible, shouldReduceMotion, pulseAnim]);

  if (!visible) return null;

  const label = formatLiveRacesLabel(openCount);

  return (
    <View
      style={styles.wrap}
      testID={`live-races-pill-${screen}`}
      accessibilityHint={shouldReduceMotion ? 'reduced-motion' : 'animated'}
    >
      <Pressable
        testID={`live-races-pill-open-${screen}`}
        onPress={() => {
          trackEvent('board_widget_tap', { screen });
          onOpenBoardRoom();
        }}
        accessibilityRole="button"
        accessibilityLabel={`${label}. Open Board Room`}
        style={({ pressed }) => [styles.mainTap, pressed && styles.pressed]}
      >
        <Animated.View
          testID={`live-races-dot-${screen}`}
          style={[styles.tealDot, { opacity: shouldReduceMotion ? 1 : pulseAnim }]}
        />
        <Text style={styles.label} numberOfLines={1}>
          {label}
        </Text>
        <Ionicons name="chevron-forward" size={14} color="#5EEAD4" />
      </Pressable>

      <View style={styles.divider} />

      <Pressable
        testID={`live-races-dismiss-${screen}`}
        onPress={dismissLiveRacesWidget}
        accessibilityRole="button"
        accessibilityLabel="Dismiss live races pill for this session"
        hitSlop={6}
        style={({ pressed }) => [styles.dismissBtn, pressed && styles.pressed]}
      >
        <Ionicons name="close" size={14} color="#94A3B8" />
      </Pressable>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#132627',
    borderWidth: 1.5,
    borderColor: '#2A6B6A',
    borderRadius: 999,
    minHeight: 36,
    paddingLeft: 12,
    paddingRight: 4,
    maxWidth: '100%',
  },
  mainTap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 7,
    paddingRight: 8,
  },
  tealDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#2DD4BF',
  },
  label: {
    fontFamily: FONTS.pixel,
    color: '#CCFBF1',
    fontSize: 13,
    letterSpacing: 0.4,
  },
  divider: {
    width: 1,
    height: 16,
    backgroundColor: '#244A4A',
  },
  dismissBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.8,
  },
});
