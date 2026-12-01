import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppStore } from '../store/useAppStore';
import { useOnlineDuelStore } from '../store/useOnlineDuelStore';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

const KEYPAD_ROWS: Array<Array<'1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'CLR' | '0' | 'DEL'>> = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['CLR', '0', 'DEL'],
];

/**
 * Flow B: Enter Friend Code screen.
 * Retro pixel numeric keypad card (plus physical keyboard typing), 6-digit display,
 * orange CONFIRM button, and clear inline error messages.
 * Sized to fit 375×667 with zero scrolling and centered on 1280×800.
 */
export const OnlineCodeEntryScreen: React.FC = () => {
  const prefillCode = useOnlineDuelStore((s) => s.prefillCode);
  const busy = useOnlineDuelStore((s) => s.busy);
  const lastError = useOnlineDuelStore((s) => s.lastError);
  const joinByCode = useOnlineDuelStore((s) => s.joinByCode);
  const clearError = useOnlineDuelStore((s) => s.clearError);
  const setPrefillCode = useOnlineDuelStore((s) => s.setPrefillCode);
  const navigate = useAppStore((s) => s.navigate);
  const selectTab = useAppStore((s) => s.selectTab);

  const [code, setCode] = useState(prefillCode.slice(0, 6));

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
    const res = await joinByCode(code);
    if (!res.ok || !res.session) return;
    // If rejoining an active/finished duel, route straight to the right phase!
    if (res.session.status === 'finished') {
      navigate('online-results');
      return;
    }
    const nowServer = Date.now() + useOnlineDuelStore.getState().serverOffsetMs;
    const playStartMs = res.session.playStartsAt
      ? new Date(res.session.playStartsAt).getTime()
      : Infinity;
    if (res.session.status === 'playing' || nowServer >= playStartMs) {
      navigate('online-play');
    } else {
      navigate('online-lobby');
    }
  }, [busy, code, joinByCode, navigate]);

  // Support physical keyboard typing (0-9, Backspace, Enter, Escape)
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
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
  }, [appendDigit, backspace, code.length, handleConfirm]);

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
        <Text style={styles.promptText}>
          Enter your friend's 6-digit code to join their photo duel.
        </Text>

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
            <Text style={styles.confirmBtnText}>CONFIRM</Text>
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
    gap: 12,
  },
  promptText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  digitsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
  },
  digitSlot: {
    flex: 1,
    height: 54,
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
    fontSize: 24,
  },
  errorBanner: {
    backgroundColor: '#2E1E1D',
    borderWidth: 1.5,
    borderColor: PALETTE.brickRed,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  errorText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
  },
  keypad: {
    gap: 8,
  },
  keypadRow: {
    flexDirection: 'row',
    gap: 8,
  },
  keyBtn: {
    flex: 1,
    height: 52,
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
    fontSize: 24,
  },
  keyTextAction: {
    fontSize: 18,
    color: COLORS.textSecondary,
  },
  confirmBtn: {
    height: 52,
    borderRadius: 8,
    backgroundColor: PALETTE.arcadeOrange,
    borderWidth: 2,
    borderColor: PALETTE.ink,
    borderBottomWidth: 5,
    borderBottomColor: PALETTE.arcadeOrangeDeep,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  confirmDisabled: {
    opacity: 0.45,
  },
  confirmBtnText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 22,
    letterSpacing: 1.4,
  },
  pressed: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },
});
