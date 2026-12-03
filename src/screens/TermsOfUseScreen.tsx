import React, { useEffect, useRef } from 'react';
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppStore } from '../store/useAppStore';
import { CONTACT_EMAIL, LEGAL_EFFECTIVE_DATE } from '../config/legalConfig';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

/**
 * In-app Terms of Use page reachable at `/terms` (and `/terms#copyright`) without
 * leaving the app shell. Auto-scrolls to the Copyright section when opened via
 * the "Copyright rules" link in the Publish sheet.
 */
export const TermsOfUseScreen: React.FC = () => {
  const scrollRef = useRef<ScrollView | null>(null);
  const copyrightYRef = useRef<number>(0);

  const legalAnchor = useAppStore((s) => s.legalAnchor);
  const closeLegalPage = useAppStore((s) => s.closeLegalPage);
  const openLegalPage = useAppStore((s) => s.openLegalPage);

  useEffect(() => {
    if (legalAnchor === 'copyright') {
      const timer = setTimeout(() => {
        if (copyrightYRef.current > 0) {
          scrollRef.current?.scrollTo({
            y: Math.max(0, copyrightYRef.current - 12),
            animated: true,
          });
        }
      }, 120);
      return () => clearTimeout(timer);
    }
  }, [legalAnchor]);

  return (
    <View style={styles.root} testID="terms-of-use-screen">
      <View style={styles.topBar}>
        <Pressable
          testID="terms-back-btn"
          onPress={closeLegalPage}
          role="button"
          accessibilityRole="button"
          accessibilityLabel="Back to TileCraft"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <Ionicons name="chevron-back" size={20} color={COLORS.textPrimary} />
          <Text style={styles.backText}>BACK</Text>
        </Pressable>
        <Text style={styles.headerTitle} accessibilityRole="header">
          TERMS OF USE
        </Text>
        <View style={styles.topSpacer} />
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.effectiveDate}>
          Effective date: {LEGAL_EFFECTIVE_DATE}
        </Text>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>1. WHO CAN USE TILECRAFT</Text>
          <Text style={styles.body}>
            TileCraft is open to players aged 13 and older, or younger players with a parent or guardian’s permission. By playing or uploading content, you agree to these Terms of Use and our Privacy Policy.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>2. YOUR UPLOAD RESPONSIBILITY</Text>
          <Text style={styles.body}>
            You are responsible for every image, title, and creator name you publish to the Marketplace or share in Play Online. Private photo puzzles stay on your device; once you publish a copy to the Marketplace, you grant TileCraft a non-exclusive license to host, display, and slice that image into puzzle tiles for other players until you remove it.
          </Text>
        </View>

        <View
          testID="terms-copyright-section"
          onLayout={(e) => {
            copyrightYRef.current = e.nativeEvent.layout.y;
          }}
          style={[
            styles.card,
            legalAnchor === 'copyright' && styles.cardHighlighted,
          ]}
        >
          <Text style={styles.sectionTitle}>3. COPYRIGHT & PERMISSIONS</Text>
          <Text style={styles.body}>
            • <Text style={styles.bold}>Own or have permission:</Text> Only upload photos or artwork that you created yourself or have clear permission to share publicly. Do not upload copyrighted characters, comic book art, movie posters, film stills, or third-party artwork without permission.
          </Text>
          <Text style={styles.body}>
            • <Text style={styles.bold}>How to report:</Text> Use the Report button on any public Marketplace item (select “Copyright”) or email takedown notices with the puzzle title/link to{' '}
            <Text
              style={styles.linkText}
              onPress={() => Linking.openURL(`mailto:${CONTACT_EMAIL}`).catch(() => {})}
            >
              {CONTACT_EMAIL}
            </Text>
            .
          </Text>
          <Text style={styles.body}>
            • <Text style={styles.bold}>Takedown timeline & pricing:</Text> Items reported for copyright immediately have paid coin pricing disabled and are reviewed for takedown within 48 hours. Items reported by three different devices are automatically hidden pending review.
          </Text>
          <Text style={styles.body}>
            • <Text style={styles.bold}>Repeat offenders:</Text> Accounts or devices that repeatedly upload infringing or unauthorized content will have their uploads removed and publishing privileges revoked.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>4. PROHIBITED CONTENT</Text>
          <Text style={styles.body}>
            Do not upload sexual or explicit imagery, graphic violence or gore, real-world violence, anything involving minors in unsafe contexts, hate speech, harassment, spam, or private personal data (such as ID cards, passports, addresses, or private photos of others without consent).
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>5. MODERATION RIGHTS</Text>
          <Text style={styles.body}>
            TileCraft uses automated safety checks and human review to protect players. We may hold uploads for review, attach content labels such as “Mild cartoon action”, hide reported items, or remove any public content that violates these terms at our discretion.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>6. AVAILABILITY</Text>
          <Text style={styles.body}>
            TileCraft is provided “as is” without warranty of uninterrupted availability. Classic solo play and local photo puzzles work offline, while Marketplace and Play Online features depend on server availability and may be updated or paused at any time.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>7. COINS & VIRTUAL ITEMS</Text>
          <Text style={styles.body}>
            TileCraft coins, grid unlocks, frame packs, and Marketplace downloads are virtual in-game items with no real-world cash value. They cannot be exchanged for real money, transferred outside the app, or refunded except where required by applicable law. Daily solo reward caps may apply to keep gameplay fair.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>8. CONTACT</Text>
          <Text style={styles.body}>
            For copyright takedown requests, account questions, or general inquiries, email{' '}
            <Text
              style={styles.linkText}
              onPress={() => Linking.openURL(`mailto:${CONTACT_EMAIL}`).catch(() => {})}
            >
              {CONTACT_EMAIL}
            </Text>
            .
          </Text>
          <Pressable
            onPress={() => openLegalPage('privacy')}
            accessibilityRole="link"
            style={styles.crossLinkBtn}
          >
            <Text style={styles.crossLinkText}>Read Privacy Policy →</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
    backgroundColor: COLORS.background,
  },
  topBar: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    borderBottomWidth: 1.5,
    borderBottomColor: COLORS.borderSubtle,
  },
  backBtn: {
    minHeight: 44,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  backText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 14,
    letterSpacing: 0.6,
  },
  headerTitle: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 15,
    letterSpacing: 0.8,
  },
  topSpacer: {
    width: 70,
  },
  scroll: {
    flex: 1,
    width: '100%',
  },
  content: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 36,
    gap: 12,
  },
  effectiveDate: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    padding: 14,
    gap: 8,
  },
  cardHighlighted: {
    borderColor: PALETTE.cream,
    borderWidth: 2,
  },
  sectionTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 16,
    letterSpacing: 0.7,
  },
  body: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  bold: {
    color: COLORS.textPrimary,
    fontWeight: '700',
  },
  linkText: {
    color: PALETTE.cream,
    textDecorationLine: 'underline',
    fontWeight: '700',
  },
  crossLinkBtn: {
    alignSelf: 'flex-start',
    paddingVertical: 6,
  },
  crossLinkText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 14,
    letterSpacing: 0.5,
    textDecorationLine: 'underline',
  },
  pressed: {
    opacity: 0.88,
    transform: [{ scale: 0.98 }],
  },
});
