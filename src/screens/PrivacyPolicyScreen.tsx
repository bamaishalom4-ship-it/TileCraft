import React from 'react';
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
 * In-app Privacy Policy page reachable at `/privacy` and from MORE, Publish sheet,
 * and Play Online upload screens without leaving the app shell.
 */
export const PrivacyPolicyScreen: React.FC = () => {
  const closeLegalPage = useAppStore((s) => s.closeLegalPage);
  const openLegalPage = useAppStore((s) => s.openLegalPage);

  return (
    <View style={styles.root} testID="privacy-policy-screen">
      <View style={styles.topBar}>
        <Pressable
          testID="privacy-back-btn"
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
          PRIVACY POLICY
        </Text>
        <View style={styles.topSpacer} />
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.effectiveDate}>
          Effective date: {LEGAL_EFFECTIVE_DATE}
        </Text>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>1. WHAT STAYS ON YOUR DEVICE</Text>
          <Text style={styles.body}>
            Most of TileCraft runs locally on your phone or browser. We store your puzzle progress, active saved game, coin balance and local coin history, private photo puzzles you crop for yourself, your Play Online nickname, UI preferences (sound, reduced motion, action-art filter), and an anonymous random device ID on your device so your progress survives reloads.
          </Text>
          <Text style={styles.body}>
            Private photo puzzles saved in the Photos tab never leave your device unless you explicitly choose to publish a copy to the Marketplace or start a Play Online match.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>2. WHAT IS UPLOADED TO OUR SERVERS</Text>
          <Text style={styles.body}>
            • <Text style={styles.bold}>Daily Puzzle leaderboard &amp; streaks:</Text> When you complete the Daily Puzzle while online, we store your chosen leaderboard nickname, solve time, move count, star rating, grid size, server attempt timestamp, and your Daily Puzzle streak (including streak save date) so today’s Top 20 leaderboard and your streak stay accurate across devices.
          </Text>
          <Text style={styles.body}>
            • <Text style={styles.bold}>Cloud wallet &amp; coin ledger:</Text> To keep your virtual coins and unlocks in sync and prevent tampering, we store your anonymous account profile, virtual coin balance, unlocks (5×5 grid, frame pack), daily login streak, server solo run timestamps, and an append-only coin transaction ledger.
          </Text>
          <Text style={styles.body}>
            • <Text style={styles.bold}>Marketplace uploads:</Text> When you publish a puzzle publicly, we store the cropped image, puzzle title, category, grid size, coin price, your chosen creator name, and your anonymous account ID so other players can discover and play it.
          </Text>
          <Text style={styles.body}>
            • <Text style={styles.bold}>Play Online duel photos:</Text> When you invite a friend to a head-to-head race, your cropped duel photo is uploaded temporarily so both players receive the exact same board. Duel photos are shared only inside that private 2-player session and are deleted automatically after the session finishes or expires (within 24 hours).
          </Text>
          <Text style={styles.body} testID="privacy-race-alerts-note">
            • <Text style={styles.bold}>Optional race alerts (Web Push):</Text> If you choose to turn on Race alerts when hosting a Board Room race or in the More tab, we store your browser’s push subscription endpoint, encryption keys (p256dh and auth), and your anonymous device ID so we can send a single browser alert when someone asks to join your open race. Push subscription details are never shared with third-party ad or notification vendors and are never sent to analytics. You can turn Race alerts off at any time in the More tab, which immediately deletes your subscription from our servers. Subscriptions are also deleted automatically if your browser revokes them or after 60 days without use.
          </Text>
          <Text style={styles.body}>
            • <Text style={styles.bold}>Feedback messages:</Text> If you submit feedback, we receive your message, category, device ID, and any optional email address you choose to include so we can reply.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>3. MODERATION & SAFETY REVIEW</Text>
          <Text style={styles.body}>
            Every public Marketplace upload is checked by automated safety filters before going live. Uploads that fall into a review band (such as comic or cartoon action artwork) are held in a private moderation queue for human review before becoming public. Rejected uploads are deleted from public storage while your private on-device copy remains untouched.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>4. COMMUNITY REPORTS</Text>
          <Text style={styles.body}>
            When a player reports a public Marketplace item, we store the item ID, selected reason, optional note (up to 200 characters), the reporter’s anonymous account ID, device metadata, and a timestamp. We use this solely to enforce abuse limits (one report per item per account, ten reports per day), route reports to human moderators, and auto-hide items reported by three established accounts pending review.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>5. ANALYTICS, 180-DAY RETENTION &amp; NO SALE OF DATA</Text>
          <Text style={styles.body} testID="privacy-analytics-note">
            We record strictly allowlisted anonymous gameplay events tied only to a random device and session ID — specifically: app opens (first-open flag and browser/installed mode), puzzle starts/completions/abandons (grid size, mode source, duration, moves, coins awarded), photo publish/report counts, online duel and Board Room lifecycle counts (created, joined, finished, abandoned, Live Races widget taps, and anonymous race-alert prompt outcomes), virtual coin earn/spend reason categories, share clicks, PWA install prompts/completions, and sponsor impressions/clicks. No emails, nicknames, photos, push subscription keys, IP addresses, or free text are stored in analytics.
          </Text>
          <Text style={styles.body}>
            Raw anonymous analytics events are retained for up to <Text style={styles.bold}>180 days</Text> and then purged automatically. TileCraft does not sell your personal information and does not run cross-app behavioral advertising trackers. Our hosting and database providers keep standard server and error logs needed to keep the service reliable and prevent abuse.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>6. REMOVING UPLOADS & DATA DELETION</Text>
          <Text style={styles.body}>
            You can remove any puzzle you published to the Marketplace at any time by opening the item and tapping “Remove my upload”. You can clear local device data by clearing browser site storage or uninstalling the app.
          </Text>
          <Text style={styles.body}>
            To request deletion of any server-stored data, reports, or feedback associated with your account, email us at{' '}
            <Text
              style={styles.linkText}
              onPress={() => Linking.openURL(`mailto:${CONTACT_EMAIL}`).catch(() => {})}
            >
              {CONTACT_EMAIL}
            </Text>
            .
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>7. CONTACT</Text>
          <Text style={styles.body}>
            Questions about privacy, data deletion, or safety? Contact us at{' '}
            <Text
              style={styles.linkText}
              onPress={() => Linking.openURL(`mailto:${CONTACT_EMAIL}`).catch(() => {})}
            >
              {CONTACT_EMAIL}
            </Text>
            .
          </Text>
          <Pressable
            onPress={() => openLegalPage('terms')}
            accessibilityRole="link"
            style={styles.crossLinkBtn}
          >
            <Text style={styles.crossLinkText}>Read Terms of Use →</Text>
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
