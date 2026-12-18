import React from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { COLORS, FONTS } from '../theme/tokens';

const WEBSITE_URL = 'https://www.madebykubo.com';
const GAMES_URL = 'https://www.madebykubo.com/games';
const YOUTUBE_URL = 'https://youtube.com/@madebykubo';
const INSTAGRAM_URL = 'https://www.instagram.com/madebykubo';

interface MadeByKuboFooterProps {
  /**
   * - `full`: Credit line + `[ YOUTUBE ]` and `[ INSTAGRAM ]` links (Menu / Shop)
   * - `compact`: Minimal single-line credit bar (Gameplay / Win / Marketplace)
   */
  variant?: 'full' | 'compact';
}

/**
 * Creator footer bar in muted arcade tones.
 */
export const MadeByKuboFooter: React.FC<MadeByKuboFooterProps> = ({
  variant = 'full',
}) => {
  const year = new Date().getFullYear();

  const openExternal = (url: string) => {
    Linking.openURL(url).catch(() => {});
  };

  if (variant === 'compact') {
    return (
      <View style={styles.compactContainer}>
        <Pressable
          onPress={() => openExternal(GAMES_URL)}
          accessibilityRole="link"
          accessibilityLabel="TileCraft by Made by Kubo"
        >
          <Text style={styles.creditText}>
            TileCraft © {year} <Text style={styles.brandHighlight}>MadeByKubo</Text>
          </Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.fullContainer}>
      <Pressable
        onPress={() => openExternal(WEBSITE_URL)}
        accessibilityRole="link"
        accessibilityLabel="Made by Kubo website"
      >
        <Text style={styles.creditText}>
          TileCraft © {year} <Text style={styles.brandHighlight}>MadeByKubo</Text>
        </Text>
      </Pressable>
      <View style={styles.linksRow}>
        <Pressable
          onPress={() => openExternal(WEBSITE_URL)}
          accessibilityRole="link"
          accessibilityLabel="Made by Kubo website"
          style={({ pressed }) => [styles.linkBtn, pressed && styles.linkPressed]}
        >
          <Text style={styles.linkText}>[ WEBSITE ]</Text>
        </Pressable>

        <Pressable
          onPress={() => openExternal(YOUTUBE_URL)}
          accessibilityRole="link"
          accessibilityLabel="MadeByKubo on YouTube"
          style={({ pressed }) => [styles.linkBtn, pressed && styles.linkPressed]}
        >
          <Text style={styles.linkText}>[ YOUTUBE ]</Text>
        </Pressable>

        <Pressable
          onPress={() => openExternal(INSTAGRAM_URL)}
          accessibilityRole="link"
          accessibilityLabel="MadeByKubo on Instagram"
          style={({ pressed }) => [styles.linkBtn, pressed && styles.linkPressed]}
        >
          <Text style={styles.linkText}>[ INSTAGRAM ]</Text>
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  fullContainer: {
    width: '100%',
    alignItems: 'center',
    paddingTop: 12,
    paddingBottom: 8,
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderSubtle,
    gap: 6,
  },
  compactContainer: {
    width: '100%',
    alignItems: 'center',
    paddingTop: 6,
    paddingBottom: 2,
  },
  creditText: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.4,
  },
  brandHighlight: {
    color: COLORS.textSecondary,
    fontWeight: '800',
  },
  linksRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  linkBtn: {
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  linkPressed: {
    opacity: 0.7,
  },
  linkText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
    letterSpacing: 0.8,
  },
});
