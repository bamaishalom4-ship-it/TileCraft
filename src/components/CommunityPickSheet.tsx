import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { FlagReason, MarketplacePuzzle } from '../types/marketplace';
import {
  downloadMarketplacePuzzle,
  flagMarketplacePuzzle,
} from '../services/marketplaceService';
import { useAppStore } from '../store/useAppStore';
import { usePuzzleStore } from '../store/usePuzzleStore';
import { useCommunityPicksStore } from '../store/useCommunityPicksStore';
import { showAppDialog } from '../store/useDialogStore';
import { confirmStartIfActiveSave } from '../utils/gameLaunchHelpers';
import { getEffectivePuzzlePrice } from '../utils/marketplaceUtils';
import { MILD_CARTOON_ACTION_LABEL } from '../utils/moderationPolicy';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

const FLAG_OPTIONS: Array<{ reason: FlagReason; label: string }> = [
  { reason: 'copyright', label: 'Copyright' },
  { reason: 'inappropriate', label: 'Inappropriate' },
  { reason: 'other', label: 'Other' },
];

interface CommunityPickSheetProps {
  puzzle: MarketplacePuzzle | null;
  onClose: () => void;
}

/**
 * Bottom sheet opened when tapping any Community Picks card on Home.
 * - Larger photo, title, creator nickname, size badge, coin/lock info.
 * - Primary orange PLAY button reusing the existing Marketplace play/coin/lock rules.
 * - Neutral REPORT button reusing the existing flagMarketplacePuzzle flow.
 * - Dismiss via X button, swipe down, backdrop tap, or Escape key.
 */
export const CommunityPickSheet: React.FC<CommunityPickSheetProps> = ({
  puzzle,
  onClose,
}) => {
  const coins = useAppStore((s) => s.coins);
  const unlockedGridSizes = useAppStore((s) => s.unlockedGridSizes);
  const reducedMotion = useAppStore((s) => s.reducedMotion);
  const navigate = useAppStore((s) => s.navigate);
  const selectTab = useAppStore((s) => s.selectTab);
  const setCoinsFromServer = useAppStore((s) => s.setCoinsFromServer);
  const setActivePuzzleMeta = useAppStore((s) => s.setActivePuzzleMeta);

  const startNewGame = usePuzzleStore((s) => s.startNewGame);
  const markPuzzleOwned = useCommunityPicksStore((s) => s.markPuzzleOwned);
  const markPuzzleCopyrightFlagged = useCommunityPicksStore(
    (s) => s.markPuzzleCopyrightFlagged
  );
  const removePuzzleById = useCommunityPicksStore((s) => s.removePuzzleById);

  const [busy, setBusy] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [photoLoaded, setPhotoLoaded] = useState(false);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);

  const dragY = useRef(new Animated.Value(0)).current;
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setReporting(false);
    setPhotoLoaded(false);
    dragY.setValue(0);
  }, [puzzle?.id, dragY]);

  // Escape dismissal & focus restoration on Web
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    if (puzzle) {
      previousFocusRef.current = document.activeElement as HTMLElement | null;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && !busy) {
          e.preventDefault();
          if (reporting) setReporting(false);
          else onClose();
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    } else if (previousFocusRef.current) {
      const el = previousFocusRef.current;
      previousFocusRef.current = null;
      if (typeof el.focus === 'function' && document.contains(el)) {
        setTimeout(() => el.focus(), 0);
      }
    }
  }, [puzzle, busy, reporting, onClose]);

  // Swipe-down gesture on the sheet handle/header
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_evt, g) => g.dy > 8 && Math.abs(g.dy) > Math.abs(g.dx),
        onPanResponderMove: (_evt, g) => {
          if (g.dy > 0) {
            dragY.setValue(g.dy);
          }
        },
        onPanResponderRelease: (_evt, g) => {
          if (g.dy > 64 || g.vy > 0.7) {
            onClose();
          } else {
            Animated.spring(dragY, {
              toValue: 0,
              tension: 200,
              friction: 20,
              useNativeDriver: true,
            }).start();
          }
        },
      }),
    [dragY, onClose]
  );

  if (!puzzle) return null;

  const is5x5Locked =
    puzzle.recommendedGridSize === 5 && !unlockedGridSizes.includes(5);
  const effectivePrice = getEffectivePuzzlePrice(puzzle);
  const needsPurchase = effectivePrice > 0 && !puzzle.isOwned;

  const launchSoloMarketplaceGame = (target: MarketplacePuzzle) => {
    const chosenSize = unlockedGridSizes.includes(target.recommendedGridSize)
      ? target.recommendedGridSize
      : 4;
    startNewGame({
      gridSize: chosenSize,
      mode: 'marketplace',
      title: target.title,
      imageUri: target.imageUrl,
    });
    setActivePuzzleMeta(target.title, false);
    onClose();
    navigate('game');
  };

  const handlePlayPress = () => {
    if (busy) return;

    confirmStartIfActiveSave(async () => {
      if (needsPurchase) {
        setBusy(true);
        try {
          const res = await downloadMarketplacePuzzle(puzzle, coins);
          if (!res.ok) {
            if (res.error?.toLowerCase().includes('coin')) {
              showAppDialog({
                title: 'Not Enough Coins',
                message: `This puzzle costs ${puzzle.coinPrice} coins. Claim your daily reward or visit the Shop!`,
                actions: [
                  { label: 'Cancel', style: 'cancel' },
                  {
                    label: 'Open Shop',
                    style: 'primary',
                    onPress: () => {
                      onClose();
                      selectTab('shop');
                    },
                  },
                ],
              });
            } else {
              showAppDialog({
                title: 'Download Unavailable',
                message: res.error ?? 'Could not unlock this puzzle right now.',
              });
            }
            return;
          }

          if (typeof res.newBalance === 'number') {
            setCoinsFromServer(res.newBalance);
          }
          markPuzzleOwned(puzzle.id);
          launchSoloMarketplaceGame(puzzle);
        } finally {
          setBusy(false);
        }
        return;
      }

      // Free or already owned: record download best-effort, then launch using existing Marketplace flow
      setBusy(true);
      try {
        const res = await downloadMarketplacePuzzle(puzzle, coins);
        if (res.ok) {
          if (typeof res.newBalance === 'number') {
            setCoinsFromServer(res.newBalance);
          }
          markPuzzleOwned(puzzle.id);
        }
      } catch {
        // Free / owned puzzles remain playable even if anonymous auth is disabled
      } finally {
        setBusy(false);
      }
      launchSoloMarketplaceGame(puzzle);
    });
  };

  const handleSubmitFlag = async (reason: FlagReason) => {
    setBusy(true);
    try {
      const res = await flagMarketplacePuzzle(puzzle.id, reason);
      setReporting(false);
      showAppDialog({
        title: res.ok ? 'Report Received' : 'Report Notice',
        message: res.message,
      });
      if (res.ok && res.copyrightFlagged) {
        markPuzzleCopyrightFlagged(puzzle.id);
      }
      if (res.ok && res.quarantined) {
        removePuzzleById(puzzle.id);
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const playLabel = puzzle.isOwned
    ? 'PLAY PUZZLE'
    : effectivePrice > 0
    ? `UNLOCK & PLAY (${effectivePrice} ¢)`
    : 'PLAY';

  return (
    <Modal
      visible={Boolean(puzzle)}
      transparent
      animationType={reducedMotion ? 'none' : 'fade'}
      onRequestClose={() => {
        if (!busy) onClose();
      }}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={styles.backdropDismiss}
          onPress={() => {
            if (!busy) onClose();
          }}
          accessibilityLabel="Close community puzzle sheet"
        />

        <Animated.View
          testID="community-pick-sheet"
          role="dialog"
          aria-modal={true}
          aria-label={`${puzzle.title}, ${puzzle.recommendedGridSize} by ${puzzle.recommendedGridSize}, by ${puzzle.authorName}`}
          style={[
            styles.sheet,
            { transform: [{ translateY: dragY }] },
          ]}
        >
          {/* Swipe-Down Handle */}
          <View style={styles.handleZone} {...panResponder.panHandlers}>
            <View style={styles.handleBar} />
          </View>

          {/* Header */}
          <View style={styles.headerRow}>
            <View style={styles.headerText}>
              <Text style={styles.title} numberOfLines={1}>
                {puzzle.title.toUpperCase()}
              </Text>
              <Text style={styles.author} numberOfLines={1}>
                by {puzzle.authorName} · {puzzle.recommendedGridSize}×
                {puzzle.recommendedGridSize}
                {effectivePrice > 0 && !puzzle.isOwned
                  ? ` · ${effectivePrice} ¢`
                  : ' · Free'}
              </Text>
              {puzzle.contentLabel === MILD_CARTOON_ACTION_LABEL ? (
                <View style={styles.contentLabelPill} testID="community-sheet-action-tag">
                  <Text style={styles.contentLabelText}>{puzzle.contentLabel}</Text>
                </View>
              ) : null}
            </View>

            <Pressable
              testID="community-sheet-close"
              onPress={() => {
                if (!busy) onClose();
              }}
              onFocus={() => setFocusedKey('close')}
              onBlur={() => setFocusedKey((cur) => (cur === 'close' ? null : cur))}
              accessibilityRole="button"
              accessibilityLabel="Close sheet"
              style={({ pressed }) => [
                styles.closeBtn,
                focusedKey === 'close' && styles.focusedRing,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons name="close" size={20} color={COLORS.textPrimary} />
            </Pressable>
          </View>

          {reporting ? (
            /* Inline Report Reason Picker */
            <View style={styles.reportBlock} testID="community-sheet-report-view">
              <Text style={styles.reportHeading}>REPORT PUZZLE</Text>
              <Text style={styles.reportSub}>
                Select a reason. Puzzles with 3 community reports are automatically removed.
              </Text>
              {FLAG_OPTIONS.map((opt) => (
                <Pressable
                  key={opt.reason}
                  testID={`community-report-reason-${opt.reason}`}
                  onPress={() => handleSubmitFlag(opt.reason)}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={`Report for ${opt.label}`}
                  style={({ pressed }) => [
                    styles.reportOptBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.reportOptText}>{opt.label}</Text>
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={COLORS.textSecondary}
                  />
                </Pressable>
              ))}
              <Pressable
                onPress={() => setReporting(false)}
                accessibilityRole="button"
                accessibilityLabel="Back to puzzle details"
                style={styles.secondaryBtn}
              >
                <Text style={styles.secondaryBtnText}>BACK</Text>
              </Pressable>
            </View>
          ) : (
            /* Main Photo Preview + Play & Report Actions */
            <View style={styles.body}>
              <View style={styles.photoBox}>
                {!photoLoaded ? <View style={styles.photoPlaceholder} /> : null}
                <Image
                  source={{ uri: puzzle.imageUrl }}
                  resizeMode="cover"
                  onLoadEnd={() => setPhotoLoaded(true)}
                  style={styles.photoImg}
                />
              </View>

              {is5x5Locked ? (
                <Text style={styles.lockNote}>
                  5×5 is locked in solo — plays as 4×4 unless unlocked in Shop.
                </Text>
              ) : null}

              <Pressable
                testID="community-sheet-play"
                onPress={handlePlayPress}
                disabled={busy}
                onFocus={() => setFocusedKey('play')}
                onBlur={() => setFocusedKey((cur) => (cur === 'play' ? null : cur))}
                accessibilityRole="button"
                accessibilityLabel={`${playLabel} ${puzzle.title}`}
                style={({ pressed }) => [
                  styles.playBtn,
                  focusedKey === 'play' && styles.focusedRing,
                  pressed && styles.pressed,
                ]}
              >
                {busy ? (
                  <ActivityIndicator color={PALETTE.ink} />
                ) : (
                  <>
                    <Ionicons name="play" size={18} color={PALETTE.ink} />
                    <Text style={styles.playBtnText}>{playLabel}</Text>
                  </>
                )}
              </Pressable>

              <Pressable
                testID="community-sheet-report"
                onPress={() => setReporting(true)}
                disabled={busy}
                onFocus={() => setFocusedKey('report')}
                onBlur={() => setFocusedKey((cur) => (cur === 'report' ? null : cur))}
                accessibilityRole="button"
                accessibilityLabel={`Report ${puzzle.title}`}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  focusedKey === 'report' && styles.focusedRing,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons
                  name="flag-outline"
                  size={16}
                  color={COLORS.textSecondary}
                />
                <Text style={styles.secondaryBtnText}>REPORT</Text>
              </Pressable>
            </View>
          )}
        </Animated.View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 11, 13, 0.8)',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  backdropDismiss: {
    flex: 1,
    width: '100%',
  },
  sheet: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
    borderWidth: 2,
    borderBottomWidth: 0,
    borderColor: COLORS.border,
    paddingHorizontal: 16,
    paddingBottom: 20,
    paddingTop: 4,
    gap: 12,
  },
  handleZone: {
    width: '100%',
    paddingVertical: 8,
    alignItems: 'center',
  },
  handleBar: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: COLORS.border,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerText: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 16,
    letterSpacing: 0.8,
  },
  author: {
    color: COLORS.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  contentLabelPill: {
    alignSelf: 'flex-start',
    marginTop: 4,
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  contentLabelText: {
    color: COLORS.textPrimary,
    fontSize: 11,
    fontWeight: '700',
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 2,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    alignItems: 'center',
    gap: 10,
  },
  photoBox: {
    width: 216,
    height: 216,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: COLORS.border,
    overflow: 'hidden',
    backgroundColor: '#1E2023',
    position: 'relative',
  },
  photoPlaceholder: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#1E2023',
  },
  photoImg: {
    width: '100%',
    height: '100%',
  },
  lockNote: {
    color: COLORS.textSecondary,
    fontSize: 12,
    textAlign: 'center',
  },
  playBtn: {
    width: '100%',
    minHeight: 50,
    borderRadius: 8,
    backgroundColor: PALETTE.arcadeOrange,
    borderWidth: 2,
    borderColor: PALETTE.ink,
    borderBottomWidth: 5,
    borderBottomColor: PALETTE.arcadeOrangeDeep,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  playBtnText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 20,
    letterSpacing: 1,
  },
  secondaryBtn: {
    width: '100%',
    minHeight: 44,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 2,
    borderColor: COLORS.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 16,
    letterSpacing: 0.8,
  },
  reportBlock: {
    gap: 8,
  },
  reportHeading: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 18,
  },
  reportSub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 2,
  },
  reportOptBtn: {
    minHeight: 44,
    borderRadius: 6,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  reportOptText: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  focusedRing: {
    borderColor: PALETTE.cream,
  },
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.98 }],
  },
});
