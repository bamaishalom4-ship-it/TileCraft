import React, { useEffect, useState } from 'react';
import {
  Image,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { isSafeHttpUrl, type ActiveSponsor } from '../utils/sponsorUtils';
import {
  mapSponsorPlacementToAnalytics,
  type SponsorAnalyticsPlacement,
} from '../utils/analyticsSanitizer';
import {
  trackSponsorClick,
  trackSponsorImpressionOnce,
} from '../services/analyticsService';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

interface SponsorBadgeBarProps {
  sponsor: ActiveSponsor | null;
  prefix?: string;
  placement?: SponsorAnalyticsPlacement;
  compact?: boolean;
  testID?: string;
}

/**
 * Compact Arcade Graphite sponsorship attribution bar used in Branded Race Rooms
 * (OnlineEntryModal, OnlineLobbyScreen, OnlineResultsScreen) and Featured Pick previews.
 * Strictly neutral (no orange) and opens external links safely in a new tab.
 */
export const SponsorBadgeBar: React.FC<SponsorBadgeBarProps> = ({
  sponsor,
  prefix = 'PRESENTED BY',
  placement,
  compact = false,
  testID = 'sponsor-badge-bar',
}) => {
  const [logoFailed, setLogoFailed] = useState(false);

  const resolvedPlacement: SponsorAnalyticsPlacement | null = sponsor
    ? placement ?? mapSponsorPlacementToAnalytics(sponsor.placement)
    : null;

  useEffect(() => {
    if (sponsor && resolvedPlacement) {
      trackSponsorImpressionOnce(sponsor.id, resolvedPlacement);
    }
  }, [sponsor?.id, resolvedPlacement]);

  if (!sponsor) return null;

  const safeLink = isSafeHttpUrl(sponsor.creditLink) ? sponsor.creditLink : null;
  const showLogo = Boolean(sponsor.logoUrl && !logoFailed);

  const inner = (
    <View style={[styles.bar, compact && styles.barCompact]}>
      <View style={styles.leftGroup}>
        <Text style={styles.prefix}>{prefix}</Text>
        {showLogo ? (
          <Image
            source={{ uri: sponsor.logoUrl! }}
            onError={() => setLogoFailed(true)}
            style={styles.logo}
            resizeMode="contain"
          />
        ) : null}
        <Text style={styles.name} numberOfLines={1}>
          {sponsor.name}
        </Text>
      </View>
      {safeLink ? (
        <View style={styles.linkHint}>
          <Text style={styles.linkText}>VISIT</Text>
          <Ionicons name="open-outline" size={12} color={COLORS.textSecondary} />
        </View>
      ) : null}
    </View>
  );

  if (!safeLink) {
    return <View testID={testID}>{inner}</View>;
  }

  return (
    <Pressable
      testID={testID}
      onPress={() => {
        if (resolvedPlacement) {
          trackSponsorClick(sponsor.id, resolvedPlacement);
        }
        Linking.openURL(safeLink).catch(() => {});
      }}
      accessibilityRole="link"
      accessibilityLabel={`${prefix} ${sponsor.name}. Visit sponsor website.`}
      style={({ pressed }) => [pressed && styles.pressed]}
    >
      {inner}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  bar: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 7,
    minHeight: 36,
  },
  barCompact: {
    paddingVertical: 5,
    minHeight: 32,
  },
  leftGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minWidth: 0,
  },
  prefix: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 10,
    letterSpacing: 0.7,
  },
  logo: {
    width: 18,
    height: 18,
    borderRadius: 3,
  },
  name: {
    flexShrink: 1,
    color: PALETTE.cream,
    fontSize: 12,
    fontWeight: '700',
  },
  linkHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  linkText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 10,
    letterSpacing: 0.6,
  },
  pressed: {
    opacity: 0.85,
  },
});
