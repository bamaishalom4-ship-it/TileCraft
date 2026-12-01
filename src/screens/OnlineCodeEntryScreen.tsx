import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppStore } from '../store/useAppStore';
import { useOnlineDuelStore } from '../store/useOnlineDuelStore';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

const KEYPAD_ROWS: Array<
  Array<'1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'CLR' | '0' | 'DEL'>
> = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['CLR', '0', 'DEL'],
];

/**
 * Flow B: Enter Friend Code screen.
 * - Optional nickname field (defaults to "Player 2", especially handy for direct /play?code= links)
 * - 6 pixel code slots + retro pixel numeric keypad + physical keyboard input
 * - Clear inline messages for: code not found, session expired, session full,
 *   session already finished, rate limited, no internet, with Retry / Clear.
 * - Fits 375×667 without scrolling and centers on desktop.
 */
export const OnlineCodeEntryScreen: React.FC = () => {
  const prefillCode = useOnlineDuelStore((s) => s.prefillCode);
  const nickname = useOnlineDuelStore((s) => s.nickname);
  const busy = useOnlineDuelStore((s) => s.busy);
  const lastError = useOnlineDuelStore((s) => s.lastError);
  const setNickname = useOnlineDuelStore((s) => s.setNickname);
  const joinByCode = useOnlineDuelStore((s) => s.joinByCode);
  const clearError = useOnlineDuelStore((s) => s.clearError);
  const setPrefillCode = useOnlineDuelStore((s) => s.setPrefillCode);
  const navigate = useAppStore((s) => s.navigate);
  const selectTab = useAppStore((s) => s.selectTab);

  const [code, setCode] = useState(prefillCode.slice(0, 6));
  const [draftName, setDraftName] = useState(nickname);
  const [nameFocused, setNameFocused] = useState(false);

  useEffect(() => {
    if (prefillCode) {
      setCode(prefillCode.slice(0, 6));
    }
  }, [prefillCode]);

  const appendDigit = useCallback(
    (d: string) => {
      if (busy) return;
      clearError();
      setCode((prev) => (prev.length < 6 ? prev + d : prev));
    },
    [busy, clearError]
  );

  const backspace = useCallback(() => {
    if (busy) return;
    clearError();
    setCode((prev) => prev.slice(0, -1));
  }, [busy, clearError]);

  const clearCode = useCallback(() => {
    if (busy) return;
    clearError();
    setCode('');
  }, [busy, clearError]);

  const handleConfirm = useCallback(async () => {
    if (busy || code.length !== 6) return;
    await setNickname(draftName);
    const res = await joinByCode(code);
    if (!res.ok || !res.session) return;

    if (res.session.status === 'race_finished' || res.session.status === 'ended') {
      navigate('online-results');
      return;
    }
    const nowServer = Date.now() + useOnlineDuelStore.getState().serverOffsetMs;
    const playStartMs = res.session.race.playStartsAt
      ? new Date(res.session.race.playStartsAt).getTime()
      : Infinity;
    if (res.session.status === 'playing' || nowServer >= playStartMs) {
      navigate('online-play');
    } else {
      navigate('online-lobby');
    }
  }, [busy, code, draftName, setNickname, joinByCode, navigate]);

  // Support physical keyboard typing (when nickname input is not focused)
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (nameFocused) return;
      const activeTag = (document.activeElement as HTMLElement | null)?.tagName?.toUpperCase();
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;

      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        appendDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        backspace();
      } else if (e.key === 'Enter' && code.length === 6) {
        e.preventDefault();
        handleConfirm();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [appendDigit, backspace, code.length, handleConfirm, nameFocused]);

  const handleBack = () => {
    clearError();
    setPrefillCode('');
    selectTab('more');
  };

  return (
    <View style={styles.root} testID="online-code-screen">
      {/* Top Bar */}
      <View style={styles.topBar}>
        <Pressable
          testID="online-code-back"
          onPress={handleBack}
          accessibilityRole="button"
          accessibilityLabel="Back to More"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <Ionicons name="chevron-back" size={20} color={COLORS.textPrimary} />
        </Pressable>
        <Text style={styles.screenTitle}>ENTER CODE</Text>
        <View style={styles.topSpacer} />
      </View>

      {/* Main Centered Keypad Card */}
      <View style={styles.card}>
        <View style={styles.nameRow}>
          <Text style={styles.nameLabel}>NICKNAME</Text>
          <TextInput
            testID="online-guest-nickname-input"
            value={draftName}
            onChangeText={setDraftName}
            onFocus={() => setNameFocused(true)}
            onBlur={() => setNameFocused(false)}
            placeholder="Player 2"
            placeholderTextColor={COLORS.textMuted}
            maxLength={18}
            accessibilityLabel="Your duel nickname"
            style={styles.nameInput}
          />
        </View>

        {/* 6 Pixel Code Slots */}
        <View
          testID="online-code-display"
          accessibilityLabel={`Entered friend code: ${code || 'empty'}`}
          style={styles.digitsRow}
        >
          {[0, 1, 2, 3, 4, 5].map((idx) => {
            const ch = code[idx] ?? '';
            const isCursor = idx === code.length && code.length < 6;
            return (
              <View
                key={idx}
                style={[
                  styles.digitSlot,
                  ch ? styles.digitSlotFilled : null,
                  isCursor ? styles.digitSlotActive : null,
                ]}
              >
                <Text style={styles.digitText}>{ch || '·'}</Text>
              </View>
            );
          })}
        </View>

        {/* Inline Error Message */}
        {lastError ? (
          <View
            testID="online-code-error"
            role="alert"
            accessibilityLiveRegion="assertive"
            style={styles.errorBanner}
          >
            <Text style={styles.errorText}>{lastError.message}</Text>
          </View>
        ) : null}

        {/* Retro Pixel Numeric Keypad */}
        <View style={styles.keypad}>
          {KEYPAD_ROWS.map((row, rIdx) => (
            <View key={rIdx} style={styles.keypadRow}>
              {row.map((key) => {
                const isAction = key === 'CLR' || key === 'DEL';
                const label =
                  key === 'CLR'
                    ? 'Clear code'
                    : key === 'DEL'
                    ? 'Backspace'
                    : `Digit ${key}`;
                return (
                  <Pressable
                    key={key}
                    testID={`keypad-${key}`}
                    onPress={() => {
                      if (key === 'CLR') clearCode();
                      else if (key === 'DEL') backspace();
                      else appendDigit(key);
                    }}
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    style={({ pressed }) => [
                      styles.keyBtn,
                      isAction && styles.keyBtnAction,
                      pressed && styles.keyBtnPressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.keyText,
                        isAction && styles.keyTextAction,
                      ]}
                    >
                      {key === 'DEL' ? '⌫' : key}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>

        {/* Confirm CTA */}
        <Pressable
          testID="online-code-confirm"
          onPress={handleConfirm}
          disabled={busy || code.length !== 6}
          accessibilityRole="button"
          accessibilityLabel="Confirm friend code"
          accessibilityState={{ disabled: busy || code.length !== 6 }}
          style={({ pressed }) => [
            styles.confirmBtn,
            (busy || code.length !== 6) && styles.confirmDisabled,
            pressed && !busy && code.length === 6 && styles.pressed,
          ]}
        >
          {busy ? (
            <ActivityIndicator color={PALETTE.ink} />
          ) : (
            <Text style={styles.confirmBtnText}>
              {lastError ? 'RETRY' : 'CONFIRM'}
            </Text>
          )}
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
    backgroundColor: COLORS.background,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 14,
    justifyContent: 'space-between',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  screenTitle: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 18,
    letterSpacing: 1.2,
  },
  topSpacer: {
    width: 44,
  },
  card: {
    flex: 1,
    justifyContent: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 14,
    gap: 10,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  nameLabel: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 14,
    letterSpacing: 0.6,
  },
  nameInput: {
    flex: 1,
    height: 42,
    borderRadius: 6,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    paddingHorizontal: 10,
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  digitsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
  },
  digitSlot: {
    flex: 1,
    height: 50,
    borderRadius: 6,
    backgroundColor: COLORS.background,
    borderWidth: 2,
    borderColor: COLORS.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  digitSlotFilled: {
    borderColor: PALETTE.cream,
  },
  digitSlotActive: {
    borderColor: PALETTE.arcadeOrange,
  },
  digitText: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 22,
  },
  errorBanner: {
    backgroundColor: '#2E1E1D',
    borderWidth: 1.5,
    borderColor: PALETTE.brickRed,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  errorText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    lineHeight: 16,
    textAlign: 'center',
  },
  keypad: {
    gap: 7,
  },
  keypadRow: {
    flexDirection: 'row',
    gap: 7,
  },
  keyBtn: {
    flex: 1,
    height: 48,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderBottomWidth: 4,
    borderBottomColor: '#101113',
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyBtnAction: {
    backgroundColor: COLORS.surfaceElevated,
  },
  keyBtnPressed: {
    backgroundColor: '#303236',
    transform: [{ translateY: 1 }],
  },
  keyText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 22,
  },
  keyTextAction: {
    fontSize: 17,
    color: COLORS.textSecondary,
  },
  confirmBtn: {
    height: 50,
    borderRadius: 8,
    backgroundColor: PALETTE.arcadeOrange,
    borderWidth: 2,
    borderColor: PALETTE.ink,
    borderBottomWidth: 5,
    borderBottomColor: PALETTE.arcadeOrangeDeep,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  confirmDisabled: {
    opacity: 0.45,
  },
  confirmBtnText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 21,
    letterSpacing: 1.4,
  },
  pressed: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },
});
