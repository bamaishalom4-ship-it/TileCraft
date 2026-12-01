import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAppStore } from '../store/useAppStore';
import { CoinBadge } from './CoinBadge';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

interface TabHeaderProps {
  title: string;
  subtitle?: string;
  /** Shows the compact arcade dot pill style on Home instead of a large page heading. */
  variant?: 'home' | 'tab';
}

/**
 * Consistent top header bar used across all five navigation tabs so the player's
 * coin balance is always visible in the header of every tab.
 */
export const TabHeader: React.FC<TabHeaderProps> = ({
  title,
  subtitle,
  variant = 'tab',
}) => {
  const economyHydrated = useAppStore((s) => s.economyHydrated);
  const coins = useAppStore((s) => s.coins);
  const activeTab = useAppStore((s) => s.activeTab);
  const selectTab = useAppStore((s) => s.selectTab);

  const isOnShop = activeTab === 'shop';

  return (
    <View style={styles.bar}>
      {variant === 'home' ? (
        <View style={styles.homeTag}>
          <View style={styles.homeTagDot} />
          <Text style={styles.homeTagText}>{title}</Text>
        </View>
      ) : (
        <View style={styles.titleBlock}>
          <Text style={styles.tabTitle} accessibilityRole="header">
            {title}
          </Text>
          {subtitle ? <Text style={styles.tabSubtitle}>{subtitle}</Text> : null}
        </View>
      )}

      <CoinBadge
        coins={coins}
        loading={!economyHydrated}
        showPlus={!isOnShop}
        onPress={isOnShop ? undefined : () => selectTab('shop')}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  bar: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  homeTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.surface,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
  },
  homeTagDot: {
    width: 7,
    height: 7,
    backgroundColor: PALETTE.arcadeOrange,
  },
  homeTagText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 13,
    letterSpacing: 0.8,
  },
  titleBlock: {
    flex: 1,
    gap: 1,
  },
  tabTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 22,
    letterSpacing: 1,
  },
  tabSubtitle: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
});
