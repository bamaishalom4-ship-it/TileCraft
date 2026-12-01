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
import { useAppStore } from '../store/useAppStore';
import { useOnlineDuelStore } from '../store/useOnlineDuelStore';
import { OnlineIcon } from './OnlineIcons';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

/**
 * Small Arcade Graphite modal opened from MORE → Play Online.
 * Title: ONLINE
 * Two options:
 *   1. Invite Friend (envelope-style pixel icon)
 *   2. Enter Friend Code (key-style pixel icon)
 * Plus a close (X) button and optional player nickname.
 */
export const OnlineEntryModal: React.FC = () => {
  const visible = useOnlineDuelStore((s) => s.onlineModalOpen);
  const nickname = useOnlineDuelStore((s) => s.nickname);
  const busy = useOnlineDuelStore((s) => s.busy);
  const lastError = useOnlineDuelStore((s) => s.lastError);

  const closeOnlineModal = useOnlineDuelStore((s) => s.closeOnlineModal);
  const setNickname = useOnlineDuelStore((s) => s.setNickname);
  const startInviteSession = useOnlineDuelStore((s) => s.startInviteSession);
  const setPendingOnlinePhotoAsset = useOnlineDuelStore(
    (s) => s.setPendingOnlinePhotoAsset
  );
  const clearError = useOnlineDuelStore((s) => s.clearError);
  const navigate = useAppStore((s) => s.navigate);

  const [draftName, setDraftName] = useState(nickname);

  useEffect(() => {
    if (visible) {
      setDraftName(nickname);
      clearError();
    }
  }, [visible, nickname, clearError]);

  // Escape key dismissal on web
  useEffect(() => {
    if (!visible || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        closeOnlineModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, busy, closeOnlineModal]);

  const handleInviteFriend = async () => {
    if (busy) return;
    await setNickname(draftName);
    setPendingOnlinePhotoAsset(null);
    const res = await startInviteSession();
    if (!res.ok) return;
    closeOnlineModal();
    navigate('online-cropper');
  };

  const handleEnterFriendCode = async () => {
    if (busy) return;
    await setNickname(draftName);
    closeOnlineModal();
    navigate('online-code');
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!busy) closeOnlineModal();
      }}
    >
      <View style={styles.backdrop}>
        <View
          testID="online-entry-modal"
          role="dialog"
          aria-modal={true}
          aria-label="Play Online options"
          style={styles.card}
        >
          <View style={styles.headerRow}>
            <Text style={styles.title}>ONLINE</Text>
            <Pressable
              testID="online-modal-close"
              onPress={() => {
                if (!busy) closeOnlineModal();
              }}
              accessibilityRole="button"
              accessibilityLabel="Close Online modal"
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
            >
              <Ionicons name="close" size={20} color={COLORS.textPrimary} />
            </Pressable>
          </View>

          <Text style={styles.subtitle}>
            Race a friend on the same photo across 3×3, 4×4, and 5×5. Private invite code only.
          </Text>

          <View style={styles.nameField}>
            <Text style={styles.fieldLabel}>YOUR NAME (OPTIONAL)</Text>
            <TextInput
              testID="online-nickname-input"
              value={draftName}
              onChangeText={setDraftName}
              placeholder="Player 1"
              placeholderTextColor={COLORS.textMuted}
              maxLength={18}
              accessibilityLabel="Your duel nickname"
              style={styles.nameInput}
            />
          </View>

          {lastError ? (
            <View style={styles.errorBox} role="alert" accessibilityLiveRegion="assertive">
              <Text style={styles.errorText}>{lastError.message}</Text>
            </View>
          ) : null}

          <View style={styles.optionsCol}>
            <Pressable
              testID="online-opt-invite"
              onPress={handleInviteFriend}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Invite Friend"
              style={({ pressed }) => [
                styles.optionBtn,
                styles.optionPrimary,
                pressed && styles.pressed,
                busy && styles.disabled,
              ]}
            >
              <View style={styles.iconBoxPrimary}>
                {busy ? (
                  <ActivityIndicator size="small" color={PALETTE.ink} />
                ) : (
                  <OnlineIcon name="envelope" color={PALETTE.ink} size={20} />
                )}
              </View>
              <View style={styles.optionText}>
                <Text style={styles.optionTitlePrimary}>INVITE FRIEND</Text>
                <Text style={styles.optionDescPrimary}>
                  Pick a photo & get a 6-digit friend code
                </Text>
              </View>
            </Pressable>

            <Pressable
              testID="online-opt-enter-code"
              onPress={handleEnterFriendCode}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Enter Friend Code"
              style={({ pressed }) => [
                styles.optionBtn,
                styles.optionSecondary,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.iconBoxSecondary}>
                <OnlineIcon name="key" color={COLORS.textPrimary} size={20} />
              </View>
              <View style={styles.optionText}>
                <Text style={styles.optionTitleSecondary}>ENTER FRIEND CODE</Text>
                <Text style={styles.optionDescSecondary}>
                  Join your friend's private duel room
                </Text>
              </View>
            </Pressable>
          </View>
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
    padding: 18,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 16,
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 22,
    letterSpacing: 1.5,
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
  subtitle: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  nameField: {
    gap: 5,
  },
  fieldLabel: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
    letterSpacing: 0.8,
  },
  nameInput: {
    height: 44,
    borderRadius: 6,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  errorBox: {
    backgroundColor: '#2E1E1D',
    borderWidth: 1.5,
    borderColor: PALETTE.brickRed,
    borderRadius: 6,
    padding: 10,
  },
  errorText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    lineHeight: 17,
  },
  optionsCol: {
    gap: 10,
    marginTop: 2,
  },
  optionBtn: {
    minHeight: 62,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 2,
  },
  optionPrimary: {
    backgroundColor: PALETTE.arcadeOrange,
    borderColor: PALETTE.ink,
    borderBottomWidth: 4,
    borderBottomColor: PALETTE.arcadeOrangeDeep,
  },
  optionSecondary: {
    backgroundColor: COLORS.background,
    borderColor: PALETTE.cream,
  },
  iconBoxPrimary: {
    width: 38,
    height: 38,
    borderRadius: 6,
    backgroundColor: 'rgba(22, 24, 32, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBoxSecondary: {
    width: 38,
    height: 38,
    borderRadius: 6,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionText: {
    flex: 1,
    gap: 2,
  },
  optionTitlePrimary: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 18,
    letterSpacing: 0.8,
  },
  optionDescPrimary: {
    color: '#2A1905',
    fontSize: 12,
    fontWeight: '600',
  },
  optionTitleSecondary: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 18,
    letterSpacing: 0.8,
  },
  optionDescSecondary: {
    color: COLORS.textSecondary,
    fontSize: 12,
  },
  pressed: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },
  disabled: {
    opacity: 0.65,
  },
});
