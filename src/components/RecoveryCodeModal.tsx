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
import {
  createRecoveryCode,
  fetchRecoveryCodeStatus,
  restoreProgressWithCode,
  type RestoredPlayerSummary,
} from '../services/recoveryCodeService';
import {
  formatRecoveryCodeInput,
  isValidRecoveryCodeFormat,
} from '../utils/recoveryCodeUtils';
import { useAppStore } from '../store/useAppStore';
import { useOnlineDuelStore } from '../store/useOnlineDuelStore';
import { useCommunityPicksStore } from '../store/useCommunityPicksStore';
import { saveDailyProgress } from '../services/dailyPuzzleStorage';
import { COLORS, FONTS } from '../theme/tokens';

export type RecoveryModalMode = 'create' | 'restore';

interface RecoveryCodeModalProps {
  visible: boolean;
  mode: RecoveryModalMode;
  onClose: () => void;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (
      Platform.OS === 'web' &&
      typeof navigator !== 'undefined' &&
      navigator.clipboard?.writeText
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Recovery Code Modal (Arcade Graphite + teal/secondary styling — NEVER orange).
 * - mode="create": generates or replaces a 12-character XXXX-XXXX-XXXX code once.
 * - mode="restore": validates & restores progress onto the current anonymous session.
 */
export const RecoveryCodeModal: React.FC<RecoveryCodeModalProps> = ({
  visible,
  mode,
  onClose,
}) => {
  const [loading, setLoading] = useState(false);
  const [hasExistingCode, setHasExistingCode] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [codeInput, setCodeInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lockedOut, setLockedOut] = useState(false);
  const [restoredSummary, setRestoredSummary] =
    useState<RestoredPlayerSummary | null>(null);

  useEffect(() => {
    if (!visible) return;
    setErrorMsg(null);
    setLockedOut(false);
    setCopied(false);
    setGeneratedCode(null);
    setRestoredSummary(null);
    setCodeInput('');
    setConfirmReplace(false);

    if (mode !== 'create') {
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    fetchRecoveryCodeStatus()
      .then(async (status) => {
        if (!active) return;
        if (!status.ok) {
          setErrorMsg(status.error ?? 'Could not check recovery code status.');
          setLoading(false);
          return;
        }
        if (status.hasCode) {
          setHasExistingCode(true);
          setConfirmReplace(true);
          setLoading(false);
          return;
        }
        setHasExistingCode(false);
        const created = await createRecoveryCode();
        if (!active) return;
        if (!created.ok || !created.code) {
          setErrorMsg(created.error ?? 'Could not create recovery code.');
        } else {
          setGeneratedCode(created.code);
          setHasExistingCode(true);
        }
        setLoading(false);
      })
      .catch(() => {
        if (active) {
          setErrorMsg('Could not create recovery code right now.');
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [visible, mode]);

  const handleConfirmMakeNewCode = async () => {
    setLoading(true);
    setErrorMsg(null);
    setCopied(false);
    const created = await createRecoveryCode();
    setLoading(false);
    if (!created.ok || !created.code) {
      setErrorMsg(created.error ?? 'Could not create a new recovery code.');
      return;
    }
    setConfirmReplace(false);
    setHasExistingCode(true);
    setGeneratedCode(created.code);
  };

  const handleCopyCode = async () => {
    if (!generatedCode) return;
    const ok = await copyTextToClipboard(generatedCode);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2400);
    }
  };

  const applyRestoredState = async (restored: RestoredPlayerSummary) => {
    const appState = useAppStore.getState();
    const prevDaily = appState.dailyProgress;
    const updatedDaily = {
      ...prevDaily,
      currentStreak: Math.max(0, restored.dailyStreak),
      bestStreak: Math.max(prevDaily.bestStreak, restored.dailyStreak),
    };
    await saveDailyProgress(updatedDaily).catch(() => {});

    useAppStore.setState({
      coins: restored.coins,
      unlockedGridSizes: restored.unlockedGridSizes,
      unlockedAllFrames: restored.unlockedAllFrames,
      dailyStreak: restored.loginStreak,
      dailyProgress: updatedDaily,
    });

    const duelStore = useOnlineDuelStore.getState();
    if (restored.username) {
      await duelStore.setNickname(restored.username).catch(() => {});
    }
    useOnlineDuelStore.setState({
      history: (restored.history ?? []).map((h) => ({ ...h, photoThumbUri: null })),
    });

    // Reconcile full cloud ledger, daily puzzle, and marketplace catalog in background
    appState.hydrateApp().catch(() => {});
    appState.refreshDailyToday().catch(() => {});
    useCommunityPicksStore
      .getState()
      .loadCommunityPicks({ force: true })
      .catch(() => {});
  };

  const handleSubmitRestore = async () => {
    setErrorMsg(null);
    setLockedOut(false);
    setLoading(true);
    const res = await restoreProgressWithCode(codeInput);
    setLoading(false);
    if (!res.ok || !res.restored) {
      setLockedOut(Boolean(res.lockedOut));
      setErrorMsg(res.error ?? 'Code not found or expired');
      return;
    }
    await applyRestoredState(res.restored);
    setRestoredSummary(res.restored);
  };

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View
          style={styles.card}
          testID={mode === 'create' ? 'recovery-create-modal' : 'recovery-restore-modal'}
        >
          <View style={styles.headerRow}>
            <View style={styles.iconCircle}>
              <Ionicons
                name={mode === 'create' ? 'key-outline' : 'refresh-circle-outline'}
                size={20}
                color="#5EEAD4"
              />
            </View>
            <View style={styles.headerTextWrap}>
              <Text style={styles.title}>
                {mode === 'create' ? 'Your recovery code' : 'Restore progress'}
              </Text>
            </View>
            <Pressable
              testID="recovery-modal-close"
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close recovery code modal"
              hitSlop={8}
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={18} color={COLORS.textSecondary} />
            </Pressable>
          </View>

          {mode === 'create' ? (
            loading ? (
              <View style={styles.loadingWrap}>
                <ActivityIndicator size="small" color="#5EEAD4" />
                <Text style={styles.subText}>Preparing your recovery code…</Text>
              </View>
            ) : confirmReplace && hasExistingCode && !generatedCode ? (
              <View style={styles.bodyStack} testID="recovery-replace-confirm">
                <Text style={styles.bodyText}>
                  You already have an active recovery code. Making a new code replaces and invalidates your old one.
                </Text>
                <Text style={styles.privateNote}>
                  Private photos stay on your device and are not restored.
                </Text>
                {errorMsg ? (
                  <View style={styles.errorBox} role="alert" testID="recovery-create-error">
                    <Text style={styles.errorText}>{errorMsg}</Text>
                  </View>
                ) : null}
                <View style={styles.actionsRow}>
                  <Pressable
                    testID="recovery-replace-cancel"
                    onPress={onClose}
                    accessibilityRole="button"
                    style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.secondaryBtnText}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    testID="recovery-make-new-btn"
                    onPress={handleConfirmMakeNewCode}
                    accessibilityRole="button"
                    style={({ pressed }) => [styles.tealBtnFlex, pressed && styles.pressed]}
                  >
                    <Text style={styles.tealBtnText}>Make a new code</Text>
                  </Pressable>
                </View>
              </View>
            ) : generatedCode ? (
              <View style={styles.bodyStack} testID="recovery-code-display">
                <View style={styles.codeBox}>
                  <Text
                    style={styles.codeText}
                    selectable
                    testID="recovery-code-value"
                  >
                    {generatedCode}
                  </Text>
                </View>

                <Pressable
                  testID="recovery-copy-btn"
                  onPress={handleCopyCode}
                  accessibilityRole="button"
                  accessibilityLabel="Copy recovery code"
                  style={({ pressed }) => [styles.tealBtn, pressed && styles.pressed]}
                >
                  <Ionicons
                    name={copied ? 'checkmark-outline' : 'copy-outline'}
                    size={16}
                    color="#CCFBF1"
                  />
                  <Text style={styles.tealBtnText}>
                    {copied ? 'Copied' : 'Copy'}
                  </Text>
                </Pressable>

                <Text style={styles.warningText}>
                  Write this down. Anyone with this code can restore your progress. We cannot show it again.
                </Text>
                <Text style={styles.privateNote}>
                  Private photos stay on your device and are not restored.
                </Text>

                <Pressable
                  testID="recovery-done-btn"
                  onPress={onClose}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.secondaryBtnFull, pressed && styles.pressed]}
                >
                  <Text style={styles.secondaryBtnText}>Done</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.bodyStack}>
                {errorMsg ? (
                  <View style={styles.errorBox} role="alert" testID="recovery-create-error">
                    <Text style={styles.errorText}>{errorMsg}</Text>
                  </View>
                ) : null}
                <Pressable
                  onPress={onClose}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.secondaryBtnFull, pressed && styles.pressed]}
                >
                  <Text style={styles.secondaryBtnText}>Close</Text>
                </Pressable>
              </View>
            )
          ) : restoredSummary ? (
            <View style={styles.bodyStack} testID="recovery-restore-success">
              <View style={styles.successBadge}>
                <Ionicons name="checkmark-circle" size={20} color="#5EEAD4" />
                <Text style={styles.successTitle}>Progress restored</Text>
              </View>

              <View style={styles.summaryGrid}>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>Name</Text>
                  <Text style={styles.summaryVal} testID="restored-name">
                    {restoredSummary.username}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>Coins</Text>
                  <Text style={styles.summaryVal} testID="restored-coins">
                    {restoredSummary.coins.toLocaleString()} ¢
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>Daily streak</Text>
                  <Text style={styles.summaryVal} testID="restored-streak">
                    {restoredSummary.dailyStreak}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>Duel history</Text>
                  <Text style={styles.summaryVal} testID="restored-history-count">
                    {restoredSummary.historyCount}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>Published puzzles</Text>
                  <Text style={styles.summaryVal} testID="restored-published-count">
                    {restoredSummary.publishedCount}
                  </Text>
                </View>
              </View>

              <Text style={styles.privateNote}>
                Private photos stay on your device and are not restored.
              </Text>

              <Pressable
                testID="recovery-restore-done"
                onPress={onClose}
                accessibilityRole="button"
                style={({ pressed }) => [styles.tealBtn, pressed && styles.pressed]}
              >
                <Text style={styles.tealBtnText}>Done</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.bodyStack}>
              <Text style={styles.bodyText}>
                Enter your 12-character recovery code to restore your coins, name, streak, history, and published puzzles.
              </Text>

              <TextInput
                testID="recovery-restore-input"
                value={codeInput}
                onChangeText={(text) => {
                  setCodeInput(formatRecoveryCodeInput(text));
                  if (errorMsg && !lockedOut) setErrorMsg(null);
                }}
                placeholder="XXXX-XXXX-XXXX"
                placeholderTextColor={COLORS.textMuted}
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={14}
                editable={!loading && !lockedOut}
                accessibilityLabel="Recovery code input"
                style={styles.codeInput}
              />

              {errorMsg ? (
                <View
                  style={[styles.errorBox, lockedOut && styles.lockoutBox]}
                  role="alert"
                  testID={lockedOut ? 'recovery-restore-lockout' : 'recovery-restore-error'}
                >
                  <Ionicons
                    name={lockedOut ? 'lock-closed-outline' : 'alert-circle-outline'}
                    size={15}
                    color={lockedOut ? '#FDE68A' : '#FCA5A5'}
                  />
                  <Text style={[styles.errorText, lockedOut && styles.lockoutText]}>
                    {errorMsg}
                  </Text>
                </View>
              ) : null}

              <Text style={styles.privateNote}>
                Private photos stay on your device and are not restored.
              </Text>

              <View style={styles.actionsRow}>
                <Pressable
                  testID="recovery-restore-cancel"
                  disabled={loading}
                  onPress={onClose}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.secondaryBtnText}>Cancel</Text>
                </Pressable>
                <Pressable
                  testID="recovery-restore-submit"
                  disabled={loading || lockedOut || !isValidRecoveryCodeFormat(codeInput)}
                  onPress={handleSubmitRestore}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.tealBtnFlex,
                    (loading || lockedOut || !isValidRecoveryCodeFormat(codeInput)) &&
                      styles.disabled,
                    pressed && styles.pressed,
                  ]}
                >
                  {loading ? (
                    <ActivityIndicator size="small" color="#CCFBF1" />
                  ) : (
                    <Text style={styles.tealBtnText}>Restore progress</Text>
                  )}
                </Pressable>
              </View>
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
    backgroundColor: 'rgba(0,0,0,0.75)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#2A6B6A',
    padding: 18,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#132627',
    borderWidth: 1.5,
    borderColor: '#2A6B6A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTextWrap: {
    flex: 1,
  },
  title: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 14,
    lineHeight: 20,
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 18,
  },
  subText: {
    color: COLORS.textSecondary,
    fontSize: 13,
  },
  bodyStack: {
    gap: 12,
  },
  bodyText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  codeBox: {
    backgroundColor: COLORS.background,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: '#2DD4BF',
    paddingVertical: 14,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  codeText: {
    fontFamily: FONTS.pixel,
    color: '#CCFBF1',
    fontSize: 22,
    letterSpacing: 2,
    textAlign: 'center',
  },
  codeInput: {
    backgroundColor: COLORS.background,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    paddingVertical: 12,
    paddingHorizontal: 14,
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 20,
    letterSpacing: 1.8,
    textAlign: 'center',
  },
  warningText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  privateNote: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#2B1618',
    borderWidth: 1,
    borderColor: '#7F1D1D',
    borderRadius: 8,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  lockoutBox: {
    backgroundColor: '#2A2212',
    borderColor: '#92400E',
  },
  errorText: {
    flex: 1,
    color: '#FCA5A5',
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
  },
  lockoutText: {
    color: '#FDE68A',
  },
  successBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#132627',
    borderWidth: 1.5,
    borderColor: '#2A6B6A',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  successTitle: {
    fontFamily: FONTS.pixel,
    color: '#CCFBF1',
    fontSize: 15,
    letterSpacing: 0.6,
  },
  summaryGrid: {
    backgroundColor: COLORS.background,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    padding: 10,
    gap: 6,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  summaryLabel: {
    color: COLORS.textSecondary,
    fontSize: 12,
  },
  summaryVal: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 2,
  },
  tealBtn: {
    width: '100%',
    minHeight: 44,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: '#2DD4BF',
    backgroundColor: '#132627',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 14,
  },
  tealBtnFlex: {
    flex: 1,
    minHeight: 44,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: '#2DD4BF',
    backgroundColor: '#132627',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  tealBtnText: {
    fontFamily: FONTS.pixel,
    color: '#CCFBF1',
    fontSize: 13,
    letterSpacing: 0.4,
  },
  secondaryBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  secondaryBtnFull: {
    width: '100%',
    minHeight: 42,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  secondaryBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 13,
    letterSpacing: 0.4,
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.85,
  },
});
