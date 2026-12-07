import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  Linking,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { MarketplacePuzzle } from '../types/marketplace';
import {
  downloadMarketplacePuzzle,
  removeMyPublishedPuzzle,
} from '../services/marketplaceService';
import { useAppStore } from '../store/useAppStore';
import { usePuzzleStore } from '../store/usePuzzleStore';
import { useCommunityPicksStore } from '../store/useCommunityPicksStore';
import { useSponsorsStore } from '../store/useSponsorsStore';
import { showAppDialog } from '../store/useDialogStore';
import { SponsorBadgeBar } from './SponsorBadgeBar';
import { confirmStartIfActiveSave } from '../utils/gameLaunchHelpers';
import {
  formatDisplayCreatorName,
  getEffectivePuzzlePrice,
} from '../utils/marketplaceUtils';
import { MILD_CARTOON_ACTION_LABEL } from '../utils/moderationPolicy';
import { ReportPuzzleSheet } from './ReportPuzzleSheet';
import { trackEvent } from '../services/analyticsService';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

interface CommunityPickSheetProps {
  puzzle: MarketplacePuzzle | null;
  onClose: () => void;
}

/**
 * Bottom sheet opened when tapping any Community Picks card on Home.
 * - Larger photo, title, full creator display name, size badge, coin/lock info.
 * - Primary orange PLAY button reusing the existing Marketplace play/coin/lock rules.
 * - Neutral REPORT button opening the shared ReportPuzzleSheet (4 reasons + optional note).
 * - "Remove my upload" action when the signed-in creator views their own published puzzle.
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
  const featuredPickSponsor = useSponsorsStore((s) => s.featuredPickSponsor);
  const sponsoredPack = useSponsorsStore((s) => s.sponsoredPack);
  const markPuzzleOwned = useCommunityPicksStore((s) => s.markPuzzleOwned);
  const markPuzzleCopyrightFlagged = useCommunityPicksStore(
    (s) => s.markPuzzleCopyrightFlagged
  );
  const removePuzzleById = useCommunityPicksStore((s) => s.removePuzzleById);

  const [busy, setBusy] = useState(false);
  const [reportTarget, setReportTarget] = useState<MarketplacePuzzle | null>(null);
  const [wasQuarantinedOnReport, setWasQuarantinedOnReport] = useState(false);
  const [photoLoaded, setPhotoLoaded] = useState(false);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);

  const dragY = useRef(new Animated.Value(0)).current;
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setReportTarget(null);
    setWasQuarantinedOnReport(false);
    setPhotoLoaded(false);
    dragY.setValue(0);
  }, [puzzle?.id, dragY]);

  // Escape dismissal & focus restoration on Web
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    if (puzzle && !reportTarget) {
      previousFocusRef.current = document.activeElement as HTMLElement | null;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && !busy) {
          e.preventDefault();
          onClose();
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    } else if (!puzzle && previousFocusRef.current) {
      const el = previousFocusRef.current;
      previousFocusRef.current = null;
      if (typeof el.focus === 'function' && document.contains(el)) {
        setTimeout(() => el.focus(), 0);
      }
    }
  }, [puzzle, busy, reportTarget, onClose]);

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

  const fullCreatorName = puzzle.creditName
    ? puzzle.creditName
    : formatDisplayCreatorName(puzzle.authorName);
  const safeCreditUrl =
    puzzle.creditLink && /^https?:\/\//i.test(puzzle.creditLink)
      ? puzzle.creditLink
      : null;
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
      sponsorId: target.sponsorId ?? null,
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
          if (!res.alreadyOwned && effectivePrice > 0) {
            trackEvent('coins_spent', { reason: 'marketplace_buy' });
          }
          markPuzzleOwned(puzzle.id);
          launchSoloMarketplaceGame(puzzle);
        } finally {
          setBusy(false);
        }
        return;
      }

      setBusy(true);
      try {
        const res = await downloadMarketplacePuzzle(puzzle, coins);
        if (res.ok) {
          if (typeof res.newBalance === 'number') {
            setCoinsFromServer(res.newBalance);
          }
          if (!res.alreadyOwned && effectivePrice > 0) {
            trackEvent('coins_spent', { reason: 'marketplace_buy' });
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

  const handleRemoveMyUpload = () => {
    if (busy) return;
    showAppDialog({
      title: 'Remove My Upload?',
      message: `Remove "${puzzle.title}" from the public Marketplace and Community Picks? Your private copy on this device (if any) will not be deleted.`,
      actions: [
        { label: 'Cancel', style: 'cancel' },
        {
          label: 'Remove',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              const res = await removeMyPublishedPuzzle(puzzle);
              if (res.ok) {
                removePuzzleById(puzzle.id);
                onClose();
                showAppDialog({
                  title: 'Upload Removed',
                  message: `"${puzzle.title}" has been removed from public view.`,
                });
              } else {
                showAppDialog({
                  title: 'Could Not Remove',
                  message: res.error ?? 'Please try again later.',
                });
              }
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    });
  };

  const playLabel = puzzle.isOwned
    ? 'PLAY PUZZLE'
    : effectivePrice > 0
    ? `UNLOCK & PLAY (${effectivePrice} ¢)`
    : 'PLAY';

  return (
    <>
      <Modal
        visible={Boolean(puzzle) && !reportTarget}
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
            aria-label={`${puzzle.title}, ${puzzle.recommendedGridSize} by ${puzzle.recommendedGridSize}, by ${fullCreatorName}`}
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
                <Text style={styles.author} numberOfLines={1} testID="community-sheet-author">
                  by {fullCreatorName} · {puzzle.recommendedGridSize}×
                  {puzzle.recommendedGridSize}
                  {effectivePrice > 0 && !puzzle.isOwned
                    ? ` · ${effectivePrice} ¢`
                    : ' · Free'}
                </Text>
                {safeCreditUrl ? (
                  <Pressable
                    onPress={() => Linking.openURL(safeCreditUrl).catch(() => {})}
                    accessibilityRole="link"
                    accessibilityLabel={`Open credit link for ${fullCreatorName}`}
                  >
                    <Text
                      style={[styles.author, { color: PALETTE.arcadeOrange, textDecorationLine: 'underline' }]}
                      numberOfLines={1}
                    >
                      Credit: {fullCreatorName} ↗
                    </Text>
                  </Pressable>
                ) : null}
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

            {/* Main Photo Preview + Play, Report & Optional Remove Actions */}
            <View style={styles.body}>
              {puzzle.sponsorId && sponsoredPack?.id === puzzle.sponsorId ? (
                <SponsorBadgeBar
                  sponsor={sponsoredPack}
                  prefix="SPONSORED PACK"
                  placement="pack"
                  compact
                  testID="community-sheet-sponsor-bar"
                />
              ) : featuredPickSponsor &&
                (puzzle.sponsorId === featuredPickSponsor.id ||
                  puzzle.isFeatured ||
                  !puzzle.sponsorId) ? (
                <SponsorBadgeBar
                  sponsor={featuredPickSponsor}
                  prefix="SPONSORED BY"
                  placement="featured"
                  compact
                  testID="community-sheet-sponsor-bar"
                />
              ) : null}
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
                onPress={() => setReportTarget(puzzle)}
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

              {puzzle.isAuthor ? (
                <Pressable
                  testID="community-sheet-remove-upload"
                  onPress={handleRemoveMyUpload}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove my upload ${puzzle.title}`}
                  style={({ pressed }) => [
                    styles.removeBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons
                    name="trash-outline"
                    size={15}
                    color={COLORS.textSecondary}
                  />
                  <Text style={styles.removeBtnText}>REMOVE MY UPLOAD</Text>
                </Pressable>
              ) : null}
            </View>
          </Animated.View>
        </View>
      </Modal>

      <ReportPuzzleSheet
        puzzle={reportTarget}
        onSubmitted={({ puzzleId, quarantined, copyrightFlagged }) => {
          if (copyrightFlagged) {
            markPuzzleCopyrightFlagged(puzzleId);
          }
          if (quarantined) {
            removePuzzleById(puzzleId);
            setWasQuarantinedOnReport(true);
          }
        }}
        onClose={() => {
          const shouldCloseParent = wasQuarantinedOnReport;
          setReportTarget(null);
          setWasQuarantinedOnReport(false);
          if (shouldCloseParent) {
            onClose();
          }
        }}
      />
    </>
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
  removeBtn: {
    width: '100%',
    minHeight: 40,
    borderRadius: 8,
    backgroundColor: 'transparent',
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  removeBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 14,
    letterSpacing: 0.6,
  },
  focusedRing: {
    borderColor: PALETTE.cream,
  },
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.98 }],
  },
});
