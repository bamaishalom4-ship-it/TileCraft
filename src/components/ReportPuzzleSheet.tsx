import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { FlagReason, MarketplacePuzzle } from '../types/marketplace';
import { flagMarketplacePuzzle } from '../services/marketplaceService';
import { trackEvent } from '../services/analyticsService';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

const MAX_NOTE_LEN = 200;

export const REPORT_REASONS: Array<{ reason: FlagReason; label: string }> = [
  { reason: 'copyright', label: 'Copyright' },
  { reason: 'inappropriate', label: 'Inappropriate content' },
  { reason: 'spam', label: 'Spam or misleading' },
  { reason: 'other', label: 'Other' },
];

interface ReportPuzzleSheetProps {
  puzzle: MarketplacePuzzle | null;
  onClose: () => void;
  onSubmitted?: (result: {
    puzzleId: string;
    quarantined: boolean;
    copyrightFlagged: boolean;
  }) => void;
}

/**
 * Reusable Report Sheet for every public Marketplace item surface:
 * - Community Picks preview sheet
 * - Photos tab Community list
 * - Marketplace item cards and detail view
 * Includes exact 4 reasons, optional 200-char note, Send button, and
 * "Thanks, we will review it" confirmation.
 */
export const ReportPuzzleSheet: React.FC<ReportPuzzleSheetProps> = ({
  puzzle,
  onClose,
  onSubmitted,
}) => {
  const [selectedReason, setSelectedReason] = useState<FlagReason | null>(null);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (puzzle) {
      setSelectedReason(null);
      setNote('');
      setSubmitting(false);
      setConfirmed(false);
      setErrorMsg(null);
    }
  }, [puzzle?.id]);

  useEffect(() => {
    if (!puzzle || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [puzzle, submitting, onClose]);

  if (!puzzle) return null;

  const canSend = Boolean(selectedReason) && !submitting;

  const handleSend = async () => {
    if (!selectedReason || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await flagMarketplacePuzzle(
        puzzle.id,
        selectedReason,
        note.trim().slice(0, MAX_NOTE_LEN)
      );
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      setConfirmed(true);
      trackEvent('photo_reported');
      onSubmitted?.({
        puzzleId: puzzle.id,
        quarantined: Boolean(res.quarantined),
        copyrightFlagged: Boolean(res.copyrightFlagged),
      });
    } catch {
      setErrorMsg('Could not submit your report right now. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      visible={Boolean(puzzle)}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!submitting) onClose();
      }}
    >
      <View style={styles.backdrop} accessibilityViewIsModal>
        <View style={styles.card} testID="report-puzzle-sheet" role="dialog" aria-modal={true}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>REPORT PUZZLE</Text>
              <Text style={styles.subtitle} numberOfLines={1}>
                {puzzle.title}
              </Text>
            </View>
            <Pressable
              testID="report-sheet-close"
              onPress={() => {
                if (!submitting) onClose();
              }}
              accessibilityRole="button"
              accessibilityLabel="Close report sheet"
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={18} color={COLORS.textPrimary} />
            </Pressable>
          </View>

          {confirmed ? (
            <View style={styles.confirmBox} testID="report-confirmation">
              <Ionicons name="checkmark-circle" size={32} color={COLORS.success} />
              <Text style={styles.confirmTitle}>Thanks, we will review it</Text>
              <Text style={styles.confirmSub}>
                Items reported by 3 different devices are hidden automatically until reviewed. Copyright reports also disable paid pricing immediately.
              </Text>
              <Pressable
                testID="report-done-btn"
                onPress={onClose}
                accessibilityRole="button"
                style={styles.primaryBtn}
              >
                <Text style={styles.primaryBtnText}>OK</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.body}>
              <Text style={styles.sectionLabel}>SELECT A REASON</Text>
              <View style={styles.reasonList}>
                {REPORT_REASONS.map((opt) => {
                  const active = selectedReason === opt.reason;
                  return (
                    <Pressable
                      key={opt.reason}
                      testID={`report-reason-${opt.reason}`}
                      onPress={() => setSelectedReason(opt.reason)}
                      role="radio"
                      accessibilityRole="radio"
                      aria-checked={active}
                      accessibilityState={{ selected: active, checked: active }}
                      style={[styles.reasonRow, active && styles.reasonRowActive]}
                    >
                      <Ionicons
                        name={active ? 'radio-button-on' : 'radio-button-off'}
                        size={18}
                        color={active ? PALETTE.ink : COLORS.textSecondary}
                      />
                      <Text
                        style={[
                          styles.reasonText,
                          active && styles.reasonTextActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.noteHeader}>
                <Text style={styles.sectionLabel}>OPTIONAL NOTE</Text>
                <Text style={styles.counter}>
                  {note.length}/{MAX_NOTE_LEN}
                </Text>
              </View>
              <TextInput
                testID="report-note-input"
                value={note}
                onChangeText={(t) => setNote(t.slice(0, MAX_NOTE_LEN))}
                placeholder="Add any helpful details (optional)..."
                placeholderTextColor={COLORS.textMuted}
                multiline
                maxLength={MAX_NOTE_LEN}
                accessibilityLabel="Optional report note"
                style={styles.noteInput}
              />

              {errorMsg ? (
                <View style={styles.errorBox} role="alert" testID="report-error">
                  <Text style={styles.errorText}>{errorMsg}</Text>
                </View>
              ) : null}

              <Pressable
                testID="report-send-btn"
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
    maxWidth: 400,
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
    gap: 10,
  },
  title: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 15,
    letterSpacing: 0.8,
  },
  subtitle: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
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
  body: {
    gap: 8,
  },
  sectionLabel: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
    letterSpacing: 0.6,
  },
  reasonList: {
    gap: 6,
  },
  reasonRow: {
    minHeight: 44,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  reasonRowActive: {
    backgroundColor: PALETTE.cream,
    borderColor: PALETTE.ink,
  },
  reasonText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  reasonTextActive: {
    color: PALETTE.ink,
  },
  noteHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  counter: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: '700',
  },
  noteInput: {
    minHeight: 68,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    padding: 10,
    color: COLORS.textPrimary,
    fontSize: 13,
    textAlignVertical: 'top',
  },
  errorBox: {
    backgroundColor: '#2B1F1E',
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: PALETTE.brickRed,
    padding: 8,
  },
  errorText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    lineHeight: 16,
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
  confirmBox: {
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
  },
  confirmTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 18,
    letterSpacing: 0.6,
    textAlign: 'center',
  },
  confirmSub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.98 }],
  },
});
