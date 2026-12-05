import React, { useEffect, useRef, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { GridSize } from '../types/puzzle';
import type { CustomPuzzleItem } from '../types/app';
import type { MarketplacePuzzle } from '../types/marketplace';
import { useAppStore } from '../store/useAppStore';
import { usePuzzleStore } from '../store/usePuzzleStore';
import { useCommunityPicksStore } from '../store/useCommunityPicksStore';
import { useSponsorsStore } from '../store/useSponsorsStore';
import { showAppDialog } from '../store/useDialogStore';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { TabHeader } from '../components/TabHeader';
import { CommunityPickSheet } from '../components/CommunityPickSheet';
import { PublishPuzzleModal } from '../components/PublishPuzzleModal';
import { PuzzleThumbnailImage } from '../components/PuzzleThumbnailImage';
import { ReportPuzzleSheet } from '../components/ReportPuzzleSheet';
import { SponsoredPackBanner } from '../components/SponsoredPackBanner';
import { formatDisplayCreatorName } from '../utils/marketplaceUtils';
import { MILD_CARTOON_ACTION_LABEL } from '../utils/moderationPolicy';
import {
  confirmStartIfActiveSave,
  pickPhotoAndOpenCropper,
} from '../utils/gameLaunchHelpers';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

interface PhotosTabScreenProps {
  scrollTopSignal?: number;
}

/**
 * PHOTOS Tab:
 * - Make a Photo Puzzle (primary orange action on this tab)
 * - "Your puzzles" cream card grid of saved local photo puzzles (2-line non-clipping titles)
 * - "Community · Coming soon" preview card opening the existing Marketplace screen
 */
export const PhotosTabScreen: React.FC<PhotosTabScreenProps> = ({
  scrollTopSignal = 0,
}) => {
  const scrollRef = useRef<ScrollView | null>(null);
  const communitySectionYRef = useRef<number>(0);
  const { width: screenWidth } = useWindowDimensions();
  const isWideDesktop = screenWidth >= 900;
  const isOnline = useOnlineStatus();
  const [picking, setPicking] = useState(false);
  const [publishTarget, setPublishTarget] = useState<CustomPuzzleItem | null>(null);
  const [selectedCommunityPuzzle, setSelectedCommunityPuzzle] =
    useState<MarketplacePuzzle | null>(null);
  const [reportTargetPuzzle, setReportTargetPuzzle] =
    useState<MarketplacePuzzle | null>(null);

  const customPuzzles = useAppStore((s) => s.customPuzzles);
  const storageWarning = useAppStore((s) => s.storageWarning);
  const unlockedGridSizes = useAppStore((s) => s.unlockedGridSizes);
  const reducedMotion = useAppStore((s) => s.reducedMotion);
  const hideActionArt = useAppStore((s) => s.hideActionArt);
  const photosCommunityScrollSignal = useAppStore(
    (s) => s.photosCommunityScrollSignal
  );
  const navigate = useAppStore((s) => s.navigate);
  const setActivePuzzleMeta = useAppStore((s) => s.setActivePuzzleMeta);

  const startNewGame = usePuzzleStore((s) => s.startNewGame);
  const sponsoredPack = useSponsorsStore((s) => s.sponsoredPack);
  const loadSponsors = useSponsorsStore((s) => s.loadSponsors);
  const communityItemsRaw = useCommunityPicksStore((s) => s.items);
  const loadCommunityPicks = useCommunityPicksStore((s) => s.loadCommunityPicks);
  const invalidateCommunityPicksCache = useCommunityPicksStore(
    (s) => s.invalidateCache
  );
  const removeCommunityPickById = useCommunityPicksStore((s) => s.removePuzzleById);
  const markCommunityPickCopyrightFlagged = useCommunityPicksStore(
    (s) => s.markPuzzleCopyrightFlagged
  );

  const communityItems = React.useMemo(
    () =>
      (hideActionArt
        ? communityItemsRaw.filter(
            (p) => p.contentLabel !== MILD_CARTOON_ACTION_LABEL
          )
        : communityItemsRaw
      ).slice(0, 6),
    [communityItemsRaw, hideActionArt]
  );

  useEffect(() => {
    loadCommunityPicks().catch(() => {});
    loadSponsors().catch(() => {});
  }, [loadCommunityPicks, loadSponsors]);

  useEffect(() => {
    if (scrollTopSignal > 0) {
      scrollRef.current?.scrollTo({ y: 0, animated: !reducedMotion });
    }
  }, [scrollTopSignal, reducedMotion]);

  useEffect(() => {
    if (photosCommunityScrollSignal > 0) {
      const timer = setTimeout(() => {
        if (communitySectionYRef.current > 0) {
          scrollRef.current?.scrollTo({
            y: Math.max(0, communitySectionYRef.current - 12),
            animated: !reducedMotion,
          });
        } else {
          scrollRef.current?.scrollToEnd({ animated: !reducedMotion });
        }
      }, 60);
      return () => clearTimeout(timer);
    }
  }, [photosCommunityScrollSignal, reducedMotion]);

  const handleCreateCustomPuzzle = async () => {
    if (picking) return;
    setPicking(true);
    try {
      await pickPhotoAndOpenCropper();
    } finally {
      setPicking(false);
    }
  };

  const handlePlaySavedCustom = (
    id: string,
    title: string,
    imageUri: string,
    preferredSize: GridSize
  ) => {
    confirmStartIfActiveSave(() => {
      const sizeToUse = unlockedGridSizes.includes(preferredSize)
        ? preferredSize
        : 4;
      startNewGame({
        gridSize: sizeToUse,
        mode: 'photo',
        title,
        imageUri,
        craftedPuzzleId: id,
      });
      setActivePuzzleMeta(title, true);
      navigate('game');
    });
  };

  const handleOpenPublishForSaved = (item: CustomPuzzleItem) => {
    if (!isOnline) {
      showAppDialog({
        title: 'Offline',
        message:
          'Connect to the internet to publish this photo publicly. It remains saved privately on your device.',
      });
      return;
    }
    setPublishTarget(item);
  };

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.scroll}
      contentContainerStyle={[
        styles.container,
        isWideDesktop && styles.containerDesktop,
      ]}
      showsVerticalScrollIndicator={false}
    >
      <TabHeader
        title="PHOTOS"
        subtitle="Turn any photo into a private sliding puzzle"
      />

      {/* Primary Action: Make a Photo Puzzle (Arcade Orange on Photos tab) */}
      <View style={styles.ctaWrap}>
        <Pressable
          testID="photos-make-puzzle-btn"
          onPress={handleCreateCustomPuzzle}
          disabled={picking}
          accessibilityRole="button"
          accessibilityLabel="Make a photo puzzle from your device"
          style={({ pressed }) => [
            styles.primaryPhotoBtn,
            pressed && styles.pressedScale,
          ]}
        >
          <View
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
          >
            <Ionicons name="images" size={20} color={PALETTE.ink} />
          </View>
          <Text style={styles.primaryPhotoBtnText}>
            {picking ? 'OPENING PHOTOS...' : 'MAKE A PHOTO PUZZLE'}
          </Text>
        </Pressable>
        <Text style={styles.privacyNote}>
          Stays private on your device. Saved locally so your puzzles survive reloads.
        </Text>
      </View>

      {storageWarning ? (
        <View style={styles.warningCard} accessibilityRole="alert">
          <Ionicons
            name="warning-outline"
            size={16}
            color={PALETTE.arcadeOrange}
          />
          <Text style={styles.warningText}>{storageWarning}</Text>
        </View>
      ) : null}

      {/* YOUR PUZZLES Grid (Cream card stock, 2-line titles that do not clip) */}
      <View style={styles.sectionBlock} testID="your-puzzles-section">
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionEyebrow}>YOUR PUZZLES</Text>
          <Text style={styles.sectionCount}>
            {customPuzzles.length}{' '}
            {customPuzzles.length === 1 ? 'saved locally' : 'saved locally'}
          </Text>
        </View>

        {customPuzzles.length > 0 ? (
          <View style={styles.cardsGrid}>
            {customPuzzles.map((item) => (
              <View
                key={item.id}
                testID={`photos-saved-card-${item.id}`}
                style={[
                  styles.customCardStock,
                  isWideDesktop && styles.customCardDesktop,
                ]}
              >
                <Pressable
                  onPress={() =>
                    handlePlaySavedCustom(
                      item.id,
                      item.title,
                      item.imageUri,
                      item.preferredGridSize
                    )
                  }
                  accessibilityRole="button"
                  accessibilityLabel={`Play saved photo puzzle ${item.title}, ${item.preferredGridSize} by ${item.preferredGridSize}`}
                  style={({ pressed }) => [
                    styles.customCardPlayArea,
                    pressed && styles.pressedScale,
                  ]}
                >
                  <View style={styles.customCardHeader}>
                    <Text style={styles.customCardTitle} numberOfLines={2}>
                      {item.title.toUpperCase()}
                    </Text>
                  </View>
                  <View style={styles.customThumbFrame}>
                    <Image
                      source={{ uri: item.imageUri }}
                      style={styles.customThumbImg}
                    />
                  </View>
                  <View style={styles.customCardFooter}>
                    <View style={styles.customSizePill}>
                      <Text style={styles.customSizePillText}>
                        {item.preferredGridSize}×{item.preferredGridSize}
                      </Text>
                    </View>
                    <Text style={styles.customPlayTag}>PLAY</Text>
                  </View>
                </Pressable>
                <Pressable
                  testID={`photos-saved-publish-${item.id}`}
                  onPress={() => handleOpenPublishForSaved(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`Publish ${item.title} to Marketplace`}
                  style={({ pressed }) => [
                    styles.customPublishBtn,
                    pressed && styles.pressedScale,
                  ]}
                >
                  <View
                    importantForAccessibility="no-hide-descendants"
                    accessibilityElementsHidden
                  >
                    <Ionicons
                      name="cloud-upload-outline"
                      size={14}
                      color={PALETTE.ink}
                    />
                  </View>
                  <Text style={styles.customPublishBtnText}>PUBLISH</Text>
                </Pressable>
              </View>
            ))}
          </View>
        ) : (
          <View style={styles.emptyCard}>
            <Ionicons
              name="images-outline"
              size={28}
              color={COLORS.textSecondary}
            />
            <Text style={styles.emptyTitle}>NO SAVED PHOTO PUZZLES YET</Text>
            <Text style={styles.emptySub}>
              Pick a photo above to crop and save your first custom sliding puzzle on this device.
            </Text>
          </View>
        )}
      </View>

      {/* Community Section (List with Report button on every item + Browse All Marketplace) */}
      <View
        style={styles.sectionBlock}
        testID="photos-community-section"
        onLayout={(e) => {
          communitySectionYRef.current = e.nativeEvent.layout.y;
        }}
      >
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionEyebrow}>COMMUNITY</Text>
          <Pressable
            testID="community-preview-card"
            onPress={() => navigate('marketplace')}
            accessibilityRole="button"
            accessibilityLabel="Browse all community puzzles in Marketplace"
            style={styles.browseAllBtn}
          >
            <Text style={styles.browseAllText}>BROWSE ALL</Text>
            <Ionicons name="chevron-forward" size={14} color={COLORS.textSecondary} />
          </Pressable>
        </View>

        <SponsoredPackBanner
          sponsor={sponsoredPack}
          puzzles={communityItemsRaw}
          onSelectPuzzle={(puzzle) => setSelectedCommunityPuzzle(puzzle)}
          testID="photos-sponsored-pack"
        />

        {communityItems.length > 0 ? (
          <View style={styles.communityList} testID="photos-community-list">
            {communityItems.map((item) => {
              const creatorDisplay = formatDisplayCreatorName(item.authorName);
              return (
                <View
                  key={item.id}
                  style={styles.communityRow}
                  testID={`photos-community-item-${item.id}`}
                >
                  <Pressable
                    onPress={() => setSelectedCommunityPuzzle(item)}
                    accessibilityRole="button"
                    accessibilityLabel={`Preview ${item.title} by ${creatorDisplay}, ${item.recommendedGridSize} by ${item.recommendedGridSize}`}
                    style={({ pressed }) => [
                      styles.communityRowMain,
                      pressed && styles.pressedScale,
                    ]}
                  >
                    <PuzzleThumbnailImage
                      imageUrl={item.imageUrl}
                      thumbnailUrl={item.thumbnailUrl}
                      style={styles.communityRowThumb}
                    />
                    <View style={styles.communityRowMeta}>
                      <Text style={styles.communityRowTitle} numberOfLines={1}>
                        {item.title}
                      </Text>
                      <Text style={styles.communityRowSub} numberOfLines={1}>
                        by {creatorDisplay} · {item.recommendedGridSize}×
                        {item.recommendedGridSize}
                      </Text>
                    </View>
                  </Pressable>
                  <Pressable
                    testID={`photos-community-report-${item.id}`}
                    onPress={() => setReportTargetPuzzle(item)}
                    accessibilityRole="button"
                    accessibilityLabel={`Report ${item.title}`}
                    style={({ pressed }) => [
                      styles.communityReportBtn,
                      pressed && styles.pressedScale,
                    ]}
                  >
                    <Ionicons
                      name="flag-outline"
                      size={15}
                      color={COLORS.textSecondary}
                    />
                  </Pressable>
                </View>
              );
            })}
          </View>
        ) : (
          <Pressable
            onPress={() => navigate('marketplace')}
            accessibilityRole="button"
            accessibilityLabel="Open Community Marketplace"
            style={({ pressed }) => [
              styles.communityCard,
              pressed && styles.pressedScale,
            ]}
          >
            <View style={styles.communityTopRow}>
              <View style={styles.communityTitleRow}>
                <Ionicons
                  name="globe-outline"
                  size={18}
                  color={COLORS.textSecondary}
                />
                <Text style={styles.communityTitle}>COMMUNITY MARKETPLACE</Text>
              </View>
              <Ionicons
                name="chevron-forward"
                size={16}
                color={COLORS.textSecondary}
              />
            </View>
            <Text style={styles.communityDesc}>
              Browse player-made photo puzzles or publish your own creations.
            </Text>
          </Pressable>
        )}
      </View>

      <CommunityPickSheet
        puzzle={selectedCommunityPuzzle}
        onClose={() => setSelectedCommunityPuzzle(null)}
      />

      <ReportPuzzleSheet
        puzzle={reportTargetPuzzle}
        onSubmitted={({ puzzleId, quarantined, copyrightFlagged }) => {
          if (copyrightFlagged) {
            markCommunityPickCopyrightFlagged(puzzleId);
          }
          if (quarantined) {
            removeCommunityPickById(puzzleId);
          }
        }}
        onClose={() => setReportTargetPuzzle(null)}
      />

      <PublishPuzzleModal
        visible={publishTarget !== null}
        localImageUri={publishTarget?.imageUri ?? null}
        initialTitle={publishTarget?.title}
        initialGridSize={publishTarget?.preferredGridSize}
        onClose={() => setPublishTarget(null)}
        onPublished={() => {
          invalidateCommunityPicksCache();
          loadCommunityPicks({ force: true }).catch(() => {});
        }}
      />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    width: '100%',
    backgroundColor: COLORS.background,
  },
  container: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 64,
    gap: 14,
    maxWidth: 480,
    width: '100%',
    alignSelf: 'center',
  },
  containerDesktop: {
    maxWidth: 920,
    paddingHorizontal: 28,
    paddingTop: 20,
    gap: 18,
  },
  ctaWrap: {
    gap: 6,
  },
  primaryPhotoBtn: {
    width: '100%',
    maxWidth: 440,
    minHeight: 52,
    backgroundColor: PALETTE.arcadeOrange,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: PALETTE.ink,
    borderBottomWidth: 5,
    borderBottomColor: PALETTE.arcadeOrangeDeep,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 16,
  },
  primaryPhotoBtnText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 19,
    letterSpacing: 1,
  },
  privacyNote: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 16,
  },
  warningCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    padding: 10,
    borderWidth: 1.5,
    borderColor: PALETTE.arcadeOrange,
  },
  warningText: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 12,
    lineHeight: 16,
  },
  sectionBlock: {
    gap: 10,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionEyebrow: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 16,
    letterSpacing: 1,
  },
  sectionCount: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  cardsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  customCardStock: {
    width: '48%',
    backgroundColor: COLORS.cardStock,
    borderRadius: 8,
    padding: 7,
    gap: 6,
    borderWidth: 2,
    borderColor: PALETTE.ink,
    borderBottomWidth: 4,
  },
  customCardDesktop: {
    width: 204,
  },
  customCardHeader: {
    borderBottomWidth: 1.5,
    borderBottomColor: PALETTE.ink,
    paddingBottom: 4,
    minHeight: 36,
    justifyContent: 'center',
  },
  customCardTitle: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 14,
    lineHeight: 16,
    letterSpacing: 0.4,
  },
  customThumbFrame: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: 4,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: PALETTE.ink,
    backgroundColor: PALETTE.graphiteDeep,
  },
  customThumbImg: {
    width: '100%',
    height: '100%',
  },
  customCardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 1,
  },
  customSizePill: {
    backgroundColor: PALETTE.ink,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
  },
  customSizePillText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.cream,
    fontSize: 13,
  },
  customCardPlayArea: {
    gap: 6,
  },
  customPlayTag: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 14,
    letterSpacing: 0.6,
  },
  customPublishBtn: {
    marginTop: 2,
    minHeight: 36,
    borderRadius: 5,
    backgroundColor: '#E8E5DC',
    borderWidth: 1.5,
    borderColor: PALETTE.ink,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
  },
  customPublishBtnText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 13,
    letterSpacing: 0.7,
  },
  emptyCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    padding: 20,
    alignItems: 'center',
    gap: 6,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    borderStyle: 'dashed',
  },
  emptyTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 16,
    letterSpacing: 0.8,
  },
  emptySub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
    maxWidth: 320,
  },

  /* Muted Community · Coming Soon Card (clearly preview, not live) */
  communityCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    padding: 13,
    gap: 6,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
  },
  communityTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  communityTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  communityTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 16,
    letterSpacing: 0.7,
  },
  previewBadge: {
    backgroundColor: COLORS.background,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  previewBadgeText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 11,
    letterSpacing: 0.6,
  },
  communityDesc: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  pressedScale: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },
  browseAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: 32,
    paddingHorizontal: 4,
  },
  browseAllText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
    letterSpacing: 0.7,
  },
  communityList: {
    gap: 8,
  },
  communityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    padding: 8,
    gap: 8,
  },
  communityRowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  communityRowThumb: {
    width: 44,
    height: 44,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: '#1E2023',
  },
  communityRowMeta: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  communityRowTitle: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  communityRowSub: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  communityReportBtn: {
    width: 40,
    height: 40,
    borderRadius: 6,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
