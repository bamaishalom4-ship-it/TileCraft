import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, FONTS } from '../theme/tokens';

interface RaceAlertsPromptModalProps {
  visible: boolean;
  mode: 'prompt' | 'ios_install_hint';
  busy?: boolean;
  errorMessage?: string | null;
  onAllow: () => void;
  onDismiss: () => void;
}

/**
 * Host pre-prompt shown when creating a Board Room race (never at first launch).
 * Uses secondary / teal styling only — NEVER orange, preserving one orange CTA per screen.
 */
export const RaceAlertsPromptModal: React.FC<RaceAlertsPromptModalProps> = ({
  visible,
  mode,
  busy = false,
  errorMessage = null,
  onAllow,
  onDismiss,
}) => {
  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onDismiss}
    >
      <View style={styles.backdrop}>
        <View
          style={styles.card}
          testID={mode === 'ios_install_hint' ? 'race-alerts-ios-hint' : 'race-alerts-preprompt'}
        >
          <View style={styles.iconCircle}>
            <Ionicons
              name={mode === 'ios_install_hint' ? 'share-outline' : 'notifications-outline'}
              size={22}
              color="#5EEAD4"
            />
          </View>

          {mode === 'ios_install_hint' ? (
            <>
              <Text style={styles.eyebrow}>RACE ALERTS ON IPHONE &amp; IPAD</Text>
              <Text style={styles.title}>
                Add TileCraft to your Home Screen to get alerts
              </Text>
              <Text style={styles.sub}>
                In Safari, tap Share and choose &ldquo;Add to Home Screen&rdquo;. Open the installed app to enable alerts when players ask to join your race.
              </Text>
              <Pressable
                testID="race-alerts-ios-dismiss"
                onPress={onDismiss}
                accessibilityRole="button"
                accessibilityLabel="Dismiss iOS Home Screen alert hint"
                style={({ pressed }) => [styles.tealBtn, pressed && styles.pressed]}
              >
                <Text style={styles.tealBtnText}>GOT IT</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={styles.eyebrow}>OPTIONAL RACE ALERTS</Text>
              <Text style={styles.title}>
                Get an alert if someone wants to race you?
              </Text>
              <Text style={styles.sub}>
                We&rsquo;ll send one alert when a player asks to join your open Board Room race, even if you switch apps. Turn off anytime in More.
              </Text>
              {errorMessage ? (
                <Text style={styles.errorText}>{errorMessage}</Text>
              ) : null}
              <View style={styles.actionsRow}>
                <Pressable
                  testID="race-alerts-not-now-btn"
                  disabled={busy}
                  onPress={onDismiss}
                  accessibilityRole="button"
                  accessibilityLabel="Not now"
                  style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.secondaryBtnText}>Not now</Text>
                </Pressable>
                <Pressable
                  testID="race-alerts-allow-btn"
                  disabled={busy}
                  onPress={onAllow}
                  accessibilityRole="button"
                  accessibilityLabel="Allow alerts"
                  style={({ pressed }) => [styles.tealBtnFlex, pressed && styles.pressed]}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color="#CCFBF1" />
                  ) : (
                    <Text style={styles.tealBtnText}>Allow alerts</Text>
                  )}
                </Pressable>
              </View>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#2A6B6A',
    padding: 18,
    alignItems: 'center',
    gap: 10,
  },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#132627',
    borderWidth: 1.5,
    borderColor: '#2A6B6A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyebrow: {
    fontFamily: FONTS.pixel,
    color: '#5EEAD4',
    fontSize: 12,
    letterSpacing: 0.9,
    textAlign: 'center',
  },
  title: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  sub: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 12,
    textAlign: 'center',
  },
  actionsRow: {
    width: '100%',
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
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
  secondaryBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 13,
    letterSpacing: 0.4,
  },
  tealBtn: {
    width: '100%',
    minHeight: 44,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: '#2DD4BF',
    backgroundColor: '#132627',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    marginTop: 4,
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
  pressed: {
    opacity: 0.85,
  },
});
