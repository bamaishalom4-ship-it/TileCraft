import React, { useEffect, useState } from 'react';
import {
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { MarketplacePuzzle } from '../types/marketplace';
import { isSafeHttpUrl, type ActiveSponsor } from '../utils/sponsorUtils';
import {
  trackSponsorClick,
  trackSponsorImpressionOnce,
} from '../services/analyticsService';
import { PuzzleThumbnailImage } from './PuzzleThumbnailImage';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

interface SponsoredPackBannerProps {
  sponsor: ActiveSponsor | null;
  puzzles: MarketplacePuzzle[];
  onSelectPuzzle: (puzzle: MarketplacePuzzle) => void;
  testID?: string;
}

/**
 * Arcade Graphite "SPONSORED PACK" card displayed in Photos Community and Marketplace.
 * Shows clear SPONSORED disclosure, sponsor logo/name, optional note, external link,
 * and linked sponsor puzzles (or featured free puzzles if none are explicitly linked yet).
 */
export const SponsoredPackBanner: React.FC<SponsoredPackBannerProps> = ({
  sponsor,
  puzzles,
  onSelectPuzzle,
  testID = 'sponsored-pack-banner',
}) => {
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    if (sponsor) {
      trackSponsorImpressionOnce(sponsor.id, 'pack');
    }
  }, [sponsor?.id]);

  if (!sponsor) return null;

  const safeLink = isSafeHttpUrl(sponsor.creditLink) ? sponsor.creditLink : null;
  const showLogo = Boolean(sponsor.logoUrl && !logoFailed);

  const linkedPuzzles = puzzles.filter((p) => p.sponsorId === sponsor.id);
  const displayPuzzles = (
    linkedPuzzles.length > 0
      ? linkedPuzzles
      : puzzles.filter((p) => p.isFeatured || p.coinPrice === 0)
  ).slice(0, 6);

  return (
    <View style={styles.card} testID={testID}>
      <View style={styles.headerRow}>
        <View style={styles.brandGroup}>
          {showLogo ? (
            <Image
              source={{ uri: sponsor.logoUrl! }}
              onError={() => setLogoFailed(true)}
              style={styles.logo}
              resizeMode="contain"
            />
          ) : (
            <View style={styles.logoFallback}>
              <Ionicons name="sparkles-outline" size={16} color={PALETTE.cream} />
            </View>
          )}
          <View style={styles.brandText}>
            <View style={styles.titleRow}>
              <View style={styles.sponsoredPill}>
                <Text style={styles.sponsoredPillText}>SPONSORED PACK</Text>
              </View>
            </View>
            <Text style={styles.sponsorName} numberOfLines={1}>
              {sponsor.name}
            </Text>
          </View>
        </View>

        {safeLink ? (
          <Pressable
            testID={`${testID}-visit`}
            onPress={() => {
              trackSponsorClick(sponsor.id, 'pack');
              Linking.openURL(safeLink).catch(() => {});
            }}
            accessibilityRole="link"
            accessibilityLabel={`Visit ${sponsor.name}`}
            style={({ pressed }) => [styles.visitBtn, pressed && styles.pressed]}
          >
            <Text style={styles.visitBtnText}>VISIT</Text>
            <Ionicons name="open-outline" size={13} color={COLORS.textPrimary} />
          </Pressable>
        ) : null}
      </View>

      {sponsor.notes ? (
        <Text style={styles.notes} numberOfLines={2}>
          {sponsor.notes}
        </Text>
      ) : null}

      {displayPuzzles.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.strip}
        >
          {displayPuzzles.map((item) => (
            <Pressable
              key={item.id}
              testID={`${testID}-puzzle-${item.id}`}
              onPress={() => {
                trackSponsorClick(sponsor.id, 'pack');
                onSelectPuzzle(item);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Play sponsored puzzle ${item.title}`}
              style={({ pressed }) => [styles.miniCard, pressed && styles.pressed]}
            >
              <PuzzleThumbnailImage
                imageUrl={item.imageUrl}
                thumbnailUrl={item.thumbnailUrl}
                style={styles.miniThumb}
              />
              <Text style={styles.miniTitle} numberOfLines={1}>
                {item.title}
              </Text>
              <Text style={styles.miniMeta} numberOfLines={1}>
                {item.recommendedGridSize}×{item.recommendedGridSize} · FREE
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: '#BBC0C4',
    padding: 12,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  brandGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  logo: {
    width: 36,
    height: 36,
    borderRadius: 6,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  logoFallback: {
    width: 36,
    height: 36,
    borderRadius: 6,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sponsoredPill: {
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  sponsoredPillText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 10,
    letterSpacing: 0.7,
  },
  sponsorName: {
    fontFamily: FONTS.pixel,
    color: PALETTE.cream,
    fontSize: 15,
    letterSpacing: 0.6,
  },
  visitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 6,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  visitBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 11,
    letterSpacing: 0.7,
  },
  notes: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  strip: {
    flexDirection: 'row',
    gap: 8,
  },
  miniCard: {
    width: 96,
    backgroundColor: COLORS.surfaceDeep,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    padding: 5,
    gap: 4,
  },
  miniThumb: {
    width: 84,
    height: 84,
    borderRadius: 4,
    backgroundColor: '#1E2023',
  },
  miniTitle: {
    color: COLORS.textPrimary,
    fontSize: 11,
    fontWeight: '700',
  },
  miniMeta: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 10,
  },
  pressed: {
    opacity: 0.85,
  },
});
