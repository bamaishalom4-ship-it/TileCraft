import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useAppStore } from '../store/useAppStore';
import { formatDuelTime } from '../engine/seededDuel';
import { PixelTrophy } from './PixelTrophy';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

const PIXEL_SPARKLES = [
  { top: 16, left: 26, color: PALETTE.arcadeOrange, size: 7 },
  { top: 28, right: 28, color: PALETTE.cream, size: 6 },
  { top: 70, left: 18, color: PALETTE.amberWindow, size: 5 },
  { top: 64, right: 20, color: PALETTE.arcadeOrange, size: 6 },
  { top: 108, left: 36, color: PALETTE.cream, size: 5 },
  { top: 112, right: 34, color: PALETTE.amberWindow, size: 7 },
];

interface TrophyOverlayProps {
  visible: boolean;
  isWinner: boolean;
  winnerName: string;
  winningTimeMs: number | null;
  myTilesCorrect: number;
  totalTiles: number;
  winReason: 'solved' | 'opponent_disconnected' | null;
  isPersonalBest: boolean;
  onContinue: () => void;
}

/**
 * Simultaneous Trophy Moment popped up on BOTH screens the instant a race finishes.
 * - Winner sees "YOU WIN" + pixel celebration sparkles (unless Reduced Motion is on).
 * - Other player sees "[WINNER] WINS" in a calm, non-mocking card.
 * - Respects Reduced Motion by rendering statically with zero animations.
 */
export const TrophyOverlay: React.FC<TrophyOverlayProps> = ({
  visible,
  isWinner,
  winnerName,
  winningTimeMs,
  myTilesCorrect,
  totalTiles,
  winReason,
  isPersonalBest,
  onContinue,
}) => {
  const reducedMotion = useAppStore((s) => s.reducedMotion);
  const scaleAnim = useRef(new Animated.Value(reducedMotion ? 1 : 0.86)).current;
  const sparkleAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) return;
    if (reducedMotion) {
      scaleAnim.setValue(1);
      sparkleAnim.setValue(1);
      return;
    }

    scaleAnim.setValue(0.84);
    Animated.spring(scaleAnim, {
      toValue: 1,
      tension: 160,
      friction: 14,
      useNativeDriver: true,
    }).start();

    if (isWinner) {
      sparkleAnim.setValue(0);
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(sparkleAnim, {
            toValue: 1,
            duration: 550,
            useNativeDriver: true,
          }),
          Animated.timing(sparkleAnim, {
            toValue: 0.35,
            duration: 550,
            useNativeDriver: true,
          }),
        ])
      );
      loop.start();
      return () => loop.stop();
    }
  }, [visible, isWinner, reducedMotion, scaleAnim, sparkleAnim]);

  if (!visible) return null;

  const heading = isWinner
    ? 'YOU WIN'
    : `${winnerName.toUpperCase()} WINS`;

  const subCopy =
    winReason === 'opponent_disconnected'
      ? isWinner
        ? 'Opponent disconnected for over 30 seconds.'
        : 'Disconnected for over 30 seconds.'
      : isWinner
      ? `${winnerName.toUpperCase()} WINS · First to complete the board`
      : `Good race — you placed ${myTilesCorrect}/${totalTiles} tiles`;

  return (
    <Modal visible={visible} transparent animationType={reducedMotion ? 'none' : 'fade'}>
      <View style={styles.backdrop} testID="online-trophy-overlay">
        <Animated.View
          role="dialog"
          aria-modal={true}
          aria-label={heading}
          style={[
            styles.card,
            isWinner && styles.cardWinner,
            { transform: [{ scale: scaleAnim }] },
          ]}
        >
          {/* Short pixel celebration ONLY for winner when Reduced Motion is OFF */}
          {isWinner && !reducedMotion
            ? PIXEL_SPARKLES.map((sp, i) => (
                <Animated.View
                  key={i}
                  pointerEvents="none"
                  style={[
                    styles.sparkle,
                    {
                      top: sp.top,
                      left: sp.left,
                      right: sp.right,
                      width: sp.size,
                      height: sp.size,
                      backgroundColor: sp.color,
                      opacity: sparkleAnim,
                    },
                  ]}
                />
              ))
            : null}

          <View style={styles.trophyWrap}>
            <PixelTrophy size={88} calm={!isWinner} />
          </View>

          <Text
            testID="online-trophy-heading"
            style={[styles.heading, isWinner && styles.headingWinner]}
          >
            {heading}
          </Text>

          {winningTimeMs !== null ? (
            <View style={styles.timePill} testID="online-trophy-time">
              <Text style={styles.timeLabel}>WINNING TIME</Text>
              <Text style={styles.timeValue}>{formatDuelTime(winningTimeMs)}</Text>
            </View>
          ) : null}

          {isWinner && isPersonalBest ? (
            <View style={styles.pbChip} testID="online-trophy-pb">
              <Text style={styles.pbChipText}>NEW PERSONAL BEST</Text>
            </View>
          ) : null}

          <Text style={styles.subText}>{subCopy}</Text>

          <Pressable
            testID="online-trophy-continue"
            onPress={onContinue}
            accessibilityRole="button"
            accessibilityLabel="View result card"
            style={styles.continueBtn}
          >
            <Text style={styles.continueText}>VIEW RESULT CARD</Text>
          </Pressable>
        </Animated.View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 11, 13, 0.86)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 20,
    alignItems: 'center',
    gap: 12,
    position: 'relative',
    overflow: 'hidden',
  },
  cardWinner: {
    borderColor: PALETTE.arcadeOrange,
  },
  sparkle: {
    position: 'absolute',
    borderRadius: 1,
  },
  trophyWrap: {
    marginTop: 4,
    marginBottom: 2,
  },
  heading: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 24,
    letterSpacing: 1.5,
    textAlign: 'center',
  },
  headingWinner: {
    color: PALETTE.arcadeOrange,
  },
  timePill: {
    width: '100%',
    backgroundColor: COLORS.background,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: 'center',
    gap: 2,
  },
  timeLabel: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
    letterSpacing: 0.8,
  },
  timeValue: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 26,
  },
  pbChip: {
    backgroundColor: PALETTE.cream,
    borderRadius: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  pbChipText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 14,
    letterSpacing: 0.8,
  },
  subText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  continueBtn: {
    width: '100%',
    height: 44,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  continueText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 16,
    letterSpacing: 0.8,
  },
});
