import React, { useEffect } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { ActiveAnnouncement } from '../utils/announcementUtils';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

interface AnnouncementBannerModalProps {
  announcement: ActiveAnnouncement | null;
  onDismiss: () => void;
}

/**
 * Dismissible in-game announcement modal styled in Arcade Graphite.
 * Appears once per announcement ID without shifting Home layout (375×667 stays scroll-free).
 */
export const AnnouncementBannerModal: React.FC<AnnouncementBannerModalProps> = ({
  announcement,
  onDismiss,
}) => {
  useEffect(() => {
    if (!announcement || Platform.OS !== 'web' || typeof window === 'undefined') {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [announcement, onDismiss]);

  if (!announcement) return null;

  return (
    <Modal
      visible={Boolean(announcement)}
      transparent
      animationType="fade"
      onRequestClose={onDismiss}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={styles.backdropDismiss}
          onPress={onDismiss}
          accessibilityLabel="Dismiss announcement"
        />

        <View
          testID="in-game-announcement-modal"
          role="dialog"
          aria-modal={true}
          aria-label={`Announcement: ${announcement.title}`}
          style={styles.card}
        >
          <View style={styles.topRow}>
            <View style={styles.badge}>
              <Ionicons
                name="megaphone-outline"
                size={14}
                color={COLORS.textPrimary}
              />
              <Text style={styles.badgeText}>ANNOUNCEMENT</Text>
            </View>
            <Pressable
              testID="announcement-close-btn"
              onPress={onDismiss}
              accessibilityRole="button"
              accessibilityLabel="Close announcement"
              style={({ pressed }) => [
                styles.closeBtn,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons name="close" size={18} color={COLORS.textSecondary} />
            </Pressable>
          </View>

          <Text style={styles.title} testID="announcement-title">
            {announcement.title.toUpperCase()}
          </Text>

          <Text style={styles.message} testID="announcement-message">
            {announcement.message}
          </Text>

          <Pressable
            testID="announcement-dismiss-btn"
            onPress={onDismiss}
            accessibilityRole="button"
            accessibilityLabel="Got it, close announcement"
            style={({ pressed }) => [
              styles.dismissBtn,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.dismissBtnText}>GOT IT</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 12, 15, 0.78)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
  },
  backdropDismiss: {
    ...StyleSheet.absoluteFillObject,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#BBC0C4',
    padding: 18,
    gap: 12,
    zIndex: 2,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 22,
    elevation: 12,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  badgeText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 11,
    letterSpacing: 0.9,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 6,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontFamily: FONTS.pixel,
    color: PALETTE.cream,
    fontSize: 18,
    lineHeight: 23,
    letterSpacing: 0.8,
  },
  message: {
    color: COLORS.textPrimary,
    fontSize: 14,
    lineHeight: 21,
  },
  dismissBtn: {
    marginTop: 4,
    minHeight: 44,
    borderRadius: 8,
    backgroundColor: PALETTE.cream,
    borderWidth: 2,
    borderColor: PALETTE.ink,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  dismissBtnText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 15,
    letterSpacing: 1,
  },
  pressed: {
    opacity: 0.88,
    transform: [{ scale: 0.98 }],
  },
});
