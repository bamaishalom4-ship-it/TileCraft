import React from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { TabId } from '../types/app';
import { FONTS } from '../theme/tokens';
import { NavIcon } from './NavIcons';

export const TRAY_BAR_HEIGHT = 60;
export const LEFT_RAIL_WIDTH = 96;

interface TabDef {
  id: TabId;
  label: string;
  a11yName: string;
}

/**
 * Five tabs in exact left-to-right (or top-to-bottom on desktop rail) order.
 * HOME sits in the center and is the default tab on launch.
 */
export const NAV_TABS: TabDef[] = [
  { id: 'photos', label: 'PHOTOS', a11yName: 'Photos' },
  { id: 'boards', label: 'BOARDS', a11yName: 'Boards' },
  { id: 'home', label: 'HOME', a11yName: 'Home' },
  { id: 'shop', label: 'SHOP', a11yName: 'Shop' },
  { id: 'more', label: 'MORE', a11yName: 'More' },
];

/**
 * Neutral graphite navigation tray tokens — strictly NO orange anywhere in the tray
 * so it stays calm and clean over any uploaded photo or board skin.
 */
const TRAY = {
  bg: '#111214',
  topBorder: '#55585C',
  divider: '#2E3033',
  inactive: '#BBC0C4',
  activeBg: '#26282B',
  activeFg: '#F4F3EF',
  pressedBg: '#303236',
} as const;

interface NavigationTrayProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  hasUnclaimedDailyReward: boolean;
  hasLiveRaces?: boolean;
  variant: 'bottom' | 'rail';
}

/**
 * Neutral graphite bottom navigation tray (mobile < 900px) and
 * vertical left rail (desktop >= 900px).
 */
export const NavigationTray: React.FC<NavigationTrayProps> = ({
  activeTab,
  onSelectTab,
  hasUnclaimedDailyReward,
  hasLiveRaces = false,
  variant,
}) => {
  const insets = useSafeAreaInsets();
  const isRail = variant === 'rail';

  // Web safe-area inset via CSS env(); native via react-native-safe-area-context
  const bottomSafeStyle =
    !isRail && Platform.OS === 'web'
      ? ({ paddingBottom: 'env(safe-area-inset-bottom, 0px)' } as unknown as object)
      : !isRail
      ? { paddingBottom: insets.bottom }
      : undefined;

  return (
    <View
      testID={isRail ? 'nav-left-rail' : 'nav-bottom-tray'}
      role="tablist"
      accessibilityRole="tablist"
      aria-label="Main navigation"
      accessibilityLabel="Main navigation"
      style={[
        isRail ? styles.railContainer : styles.bottomContainer,
        bottomSafeStyle,
      ]}
    >
      {isRail ? (
        <View style={styles.railBrandHeader}>
          <View style={styles.railGridMark}>
            <View style={styles.railCell} />
            <View style={styles.railCell} />
            <View style={styles.railCell} />
            <View style={styles.railCellGap} />
          </View>
          <Text style={styles.railBrandText}>TILECRAFT</Text>
        </View>
      ) : null}

      <View style={isRail ? styles.railList : styles.bottomList}>
        {NAV_TABS.map((item, idx) => {
          const isActive = activeTab === item.id;
          const showBadge = item.id === 'shop' && hasUnclaimedDailyReward;
          const showLiveDot = item.id === 'boards' && hasLiveRaces;
          const fgColor = isActive ? TRAY.activeFg : TRAY.inactive;
          const tabA11yLabel = showBadge
            ? `${item.a11yName}, daily reward available`
            : showLiveDot
            ? `${item.a11yName}, open live races available`
            : item.a11yName;

          return (
            <Pressable
              key={item.id}
              testID={`nav-tab-${item.id}`}
              onPress={() => onSelectTab(item.id)}
              role="tab"
              accessibilityRole="tab"
              aria-selected={isActive}
              accessibilityState={{ selected: isActive }}
              aria-label={tabA11yLabel}
              accessibilityLabel={tabA11yLabel}
              style={({ pressed }) => [
                isRail ? styles.railTab : styles.bottomTab,
                idx > 0 && (isRail ? styles.railDivider : styles.bottomDivider),
                isActive && styles.tabActive,
                pressed && styles.tabPressed,
              ]}
            >
              {/* 3px cream indicator line on top (mobile bar) or left (desktop rail) */}
              {isActive ? (
                <View
                  pointerEvents="none"
                  style={isRail ? styles.indicatorLeft : styles.indicatorTop}
                />
              ) : null}

              <View style={styles.iconSlot}>
                <NavIcon tab={item.id} color={fgColor} size={18} />
                {showBadge ? (
                  <View
                    testID="shop-daily-dot"
                    pointerEvents="none"
                    style={styles.badgeDot}
                  />
                ) : null}
                {showLiveDot ? (
                  <View
                    testID="boards-live-dot"
                    pointerEvents="none"
                    style={styles.liveTealDot}
                  />
                ) : null}
              </View>

              <Text
                style={[styles.tabLabel, { color: fgColor }]}
                numberOfLines={1}
              >
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  /* Mobile Bottom Tray */
  bottomContainer: {
    width: '100%',
    backgroundColor: TRAY.bg,
    borderTopWidth: 2,
    borderTopColor: TRAY.topBorder,
    zIndex: 20,
  },
  bottomList: {
    flexDirection: 'row',
    height: TRAY_BAR_HEIGHT,
    width: '100%',
  },
  bottomTab: {
    flex: 1,
    minWidth: 44,
    minHeight: 54,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingTop: 5,
    paddingBottom: 4,
    position: 'relative',
  },
  bottomDivider: {
    borderLeftWidth: 1,
    borderLeftColor: TRAY.divider,
  },
  indicatorTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 3,
    backgroundColor: TRAY.activeFg,
  },

  /* Desktop Left Rail (>= 900px) */
  railContainer: {
    width: LEFT_RAIL_WIDTH,
    backgroundColor: TRAY.bg,
    borderRightWidth: 2,
    borderRightColor: TRAY.topBorder,
    alignItems: 'stretch',
    paddingTop: 14,
    paddingBottom: 14,
    flexShrink: 0,
  },
  railBrandHeader: {
    alignItems: 'center',
    gap: 6,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: TRAY.divider,
    marginBottom: 4,
  },
  railGridMark: {
    width: 22,
    height: 22,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignContent: 'space-between',
  },
  railCell: {
    width: 9,
    height: 9,
    backgroundColor: TRAY.activeFg,
    borderRadius: 1,
  },
  railCellGap: {
    width: 9,
    height: 9,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: TRAY.inactive,
    borderRadius: 1,
  },
  railBrandText: {
    fontFamily: FONTS.pixel,
    color: TRAY.activeFg,
    fontSize: 12,
    letterSpacing: 0.8,
  },
  railList: {
    flex: 1,
    width: '100%',
  },
  railTab: {
    width: '100%',
    minHeight: 68,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 10,
    paddingHorizontal: 6,
    position: 'relative',
  },
  railDivider: {
    borderTopWidth: 1,
    borderTopColor: TRAY.divider,
  },
  indicatorLeft: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: 3,
    backgroundColor: TRAY.activeFg,
  },

  /* Shared States */
  tabActive: {
    backgroundColor: TRAY.activeBg,
  },
  tabPressed: {
    backgroundColor: TRAY.pressedBg,
  },
  iconSlot: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    width: 24,
    height: 20,
  },
  badgeDot: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: TRAY.activeFg,
    borderWidth: 1.5,
    borderColor: TRAY.bg,
  },
  liveTealDot: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#2DD4BF',
    borderWidth: 1.5,
    borderColor: TRAY.bg,
  },
  tabLabel: {
    fontFamily: FONTS.pixel,
    fontSize: 12,
    lineHeight: 13,
    letterSpacing: 0.7,
    textAlign: 'center',
  },
});
