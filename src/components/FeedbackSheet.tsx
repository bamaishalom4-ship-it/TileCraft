import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  buildFeedbackMailtoUrl,
  CONTACT_EMAIL,
} from '../config/legalConfig';
import {
  getExistingSessionUserId,
  getSupabaseClient,
  isSupabaseConfigured,
} from '../services/supabaseClient';
import { getOrCreateDuelDeviceId } from '../services/personalBestsStorage';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

export type FeedbackCategory = 'Bug' | 'Idea' | 'Other';
const CATEGORIES: FeedbackCategory[] = ['Bug', 'Idea', 'Other'];
const MAX_MESSAGE_LEN = 500;

interface FeedbackSheetProps {
  visible: boolean;
  onClose: () => void;
}

/**
 * Send Feedback modal sheet (Bug / Idea / Other, max 500 chars, optional email).
 * Submits to Supabase `feedback_submissions` when available; falls back cleanly to
 * a pre-filled `mailto:` link to `CONTACT_EMAIL` if unavailable, with Retry on errors.
 */
export const FeedbackSheet: React.FC<FeedbackSheetProps> = ({
  visible,
  onClose,
}) => {
  const [category, setCategory] = useState<FeedbackCategory>('Bug');
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [usedMailtoFallback, setUsedMailtoFallback] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setCategory('Bug');
      setMessage('');
      setEmail('');
      setSubmitting(false);
      setSent(false);
      setUsedMailtoFallback(false);
      setErrorMsg(null);
    }
  }, [visible]);

  useEffect(() => {
    if (!visible || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible, submitting, onClose]);

  const trimmedMessage = message.trim();
  const canSend = trimmedMessage.length >= 3 && !submitting;

  const openMailtoFallback = async () => {
    const url = buildFeedbackMailtoUrl(category, trimmedMessage, email);
    try {
      await Linking.openURL(url);
    } catch {
      // Even if mail client isn't registered in headless/sandbox environments, show fallback email
    }
    setUsedMailtoFallback(true);
    setSent(true);
    setErrorMsg(null);
  };

  const handleSend = async () => {
    if (!canSend) return;
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const isOffline =
        typeof navigator !== 'undefined' && navigator.onLine === false;

      if (isOffline || !isSupabaseConfigured()) {
        await openMailtoFallback();
        return;
      }

      const supabase = getSupabaseClient()!;
      const [deviceId, userId] = await Promise.all([
        getOrCreateDuelDeviceId(),
        getExistingSessionUserId(),
      ]);

      const { error } = await supabase.from('feedback_submissions').insert({
        user_id: userId,
        device_id: deviceId,
        category,
        message: trimmedMessage.slice(0, MAX_MESSAGE_LEN),
        email: email.trim() || null,
      });

      if (error) {
        // Table not yet created on backend -> clean mailto fallback
        const lower = (error.message || '').toLowerCase();
        if (
          error.code === '42P01' ||
          lower.includes('relation') ||
          lower.includes('schema cache') ||
          lower.includes('does not exist')
        ) {
          await openMailtoFallback();
          return;
        }
        setErrorMsg('Could not send feedback right now. Please try again or email us directly.');
        return;
      }

      setUsedMailtoFallback(false);
      setSent(true);
    } catch {
      setErrorMsg('Could not reach the server. Please retry or send via email.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!submitting) onClose();
      }}
    >
      <View style={styles.backdrop} accessibilityViewIsModal>
        <View style={styles.card} testID="feedback-sheet" role="dialog" aria-modal={true}>
          <View style={styles.header}>
            <Text style={styles.title}>SEND FEEDBACK</Text>
            <Pressable
              testID="feedback-close-btn"
              onPress={() => {
                if (!submitting) onClose();
              }}
              accessibilityRole="button"
              accessibilityLabel="Close feedback sheet"
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={18} color={COLORS.textPrimary} />
            </Pressable>
          </View>

          {sent ? (
            <View style={styles.thankYouBox} testID="feedback-thank-you">
              <Ionicons name="checkmark-circle" size={32} color={COLORS.success} />
              <Text style={styles.thankYouTitle}>THANKS FOR YOUR FEEDBACK!</Text>
              <Text style={styles.thankYouSub}>
                {usedMailtoFallback
                  ? `Your email draft is ready for ${CONTACT_EMAIL}. We read every note.`
                  : 'We received your message and appreciate you helping improve TileCraft.'}
              </Text>
              <Pressable
                testID="feedback-done-btn"
                onPress={onClose}
                accessibilityRole="button"
                style={styles.primaryBtn}
              >
                <Text style={styles.primaryBtnText}>DONE</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.form}>
              <Text style={styles.label}>CATEGORY</Text>
              <View style={styles.catRow}>
                {CATEGORIES.map((cat) => {
                  const active = category === cat;
                  return (
                    <Pressable
                      key={cat}
                      testID={`feedback-cat-${cat.toLowerCase()}`}
                      onPress={() => setCategory(cat)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={[styles.catChip, active && styles.catChipActive]}
                    >
                      <Text style={[styles.catText, active && styles.catTextActive]}>
                        {cat.toUpperCase()}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.labelRow}>
                <Text style={styles.label}>MESSAGE</Text>
                <Text style={styles.counter}>
                  {message.length}/{MAX_MESSAGE_LEN}
                </Text>
              </View>
              <TextInput
                testID="feedback-message-input"
                value={message}
                onChangeText={(t) => setMessage(t.slice(0, MAX_MESSAGE_LEN))}
                placeholder="Tell us what happened or what you'd like to see..."
                placeholderTextColor={COLORS.textMuted}
                multiline
                maxLength={MAX_MESSAGE_LEN}
                accessibilityLabel="Feedback message"
                style={styles.textarea}
              />

              <Text style={styles.label}>EMAIL (OPTIONAL)</Text>
              <TextInput
                testID="feedback-email-input"
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                placeholderTextColor={COLORS.textMuted}
                keyboardType="email-address"
                autoCapitalize="none"
                maxLength={160}
                accessibilityLabel="Optional reply email"
                style={styles.input}
              />

              {errorMsg ? (
                <View style={styles.errorBox} role="alert" testID="feedback-error">
                  <Text style={styles.errorText}>{errorMsg}</Text>
                  <View style={styles.errorActions}>
                    <Pressable
                      testID="feedback-retry-btn"
                      onPress={handleSend}
                      accessibilityRole="button"
                      style={styles.retryBtn}
                    >
                      <Text style={styles.retryBtnText}>RETRY</Text>
                    </Pressable>
                    <Pressable
                      testID="feedback-mailto-btn"
                      onPress={openMailtoFallback}
                      accessibilityRole="link"
                      style={styles.mailtoBtn}
                    >
                      <Text style={styles.mailtoBtnText}>EMAIL {CONTACT_EMAIL}</Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}

              <Pressable
                testID="feedback-send-btn"
                onPress={handleSend}
                disabled={!canSend}
                accessibilityRole="button"
                accessibilityState={{ disabled: !canSend }}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  !canSend && styles.disabledBtn,
                  pressed && canSend && styles.pressed,
                ]}
              >
                {submitting ? (
                  <ActivityIndicator color={PALETTE.ink} size="small" />
                ) : (
                  <Text style={styles.primaryBtnText}>SEND</Text>
                )}
              </Pressable>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 11, 13, 0.82)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 16,
    gap: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 15,
    letterSpacing: 0.8,
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  form: {
    gap: 8,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  label: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
    letterSpacing: 0.6,
  },
  counter: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: '700',
  },
  catRow: {
    flexDirection: 'row',
    gap: 8,
  },
  catChip: {
    flex: 1,
    minHeight: 38,
    borderRadius: 6,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  catChipActive: {
    backgroundColor: PALETTE.cream,
    borderColor: PALETTE.ink,
  },
  catText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 14,
  },
  catTextActive: {
    color: PALETTE.ink,
  },
  textarea: {
    minHeight: 96,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    padding: 10,
    color: COLORS.textPrimary,
    fontSize: 13,
    textAlignVertical: 'top',
  },
  input: {
    height: 42,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    paddingHorizontal: 10,
    color: COLORS.textPrimary,
    fontSize: 13,
  },
  errorBox: {
    backgroundColor: '#2B1F1E',
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: PALETTE.brickRed,
    padding: 10,
    gap: 8,
  },
  errorText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    lineHeight: 16,
  },
  errorActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  retryBtn: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 6,
    backgroundColor: PALETTE.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryBtnText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 13,
  },
  mailtoBtn: {
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mailtoBtnText: {
    color: COLORS.textPrimary,
    fontSize: 11,
    fontWeight: '700',
  },
  primaryBtn: {
    width: '100%',
    minHeight: 48,
    borderRadius: 8,
    backgroundColor: PALETTE.arcadeOrange,
    borderWidth: 2,
    borderColor: PALETTE.ink,
    borderBottomWidth: 4,
    borderBottomColor: PALETTE.arcadeOrangeDeep,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  disabledBtn: {
    opacity: 0.55,
  },
  primaryBtnText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 18,
    letterSpacing: 0.8,
  },
  thankYouBox: {
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
  },
  thankYouTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 18,
    letterSpacing: 0.8,
  },
  thankYouSub: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.98 }],
  },
});
