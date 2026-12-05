import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { COLORS, FONTS, PALETTE } from '../../theme/tokens';

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function downloadCsvFile(
  filename: string,
  headers: string[],
  rows: (string | number | boolean | null | undefined)[][]
): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  const escapeCell = (val: string | number | boolean | null | undefined) => {
    const raw = val === null || val === undefined ? '' : String(val);
    if (/[",\n\r]/.test(raw)) {
      return `"${raw.replace(/"/g, '""')}"`;
    }
    return raw;
  };
  const csv = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const AdminButton: React.FC<{
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger' | 'success';
  disabled?: boolean;
  compact?: boolean;
  testID?: string;
}> = ({ label, onPress, variant = 'secondary', disabled, compact, testID }) => {
  const bg =
    variant === 'primary'
      ? PALETTE.arcadeOrange
      : variant === 'danger'
      ? PALETTE.brickRed
      : variant === 'success'
      ? COLORS.success
      : COLORS.surfaceElevated;
  const textColor =
    variant === 'primary' ? PALETTE.ink : COLORS.textPrimary;
  const borderColor =
    variant === 'primary'
      ? PALETTE.arcadeOrangeDeep
      : variant === 'danger'
      ? PALETTE.brickRedDark
      : COLORS.border;

  return (
    <Pressable
      testID={testID}
      disabled={disabled}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.btn,
        compact && styles.btnCompact,
        { backgroundColor: bg, borderColor },
        disabled && styles.btnDisabled,
        pressed && !disabled && styles.btnPressed,
      ]}
    >
      <Text style={[styles.btnText, { color: textColor }]}>{label}</Text>
    </Pressable>
  );
};

export const StatusPill: React.FC<{
  label: string;
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'accent';
}> = ({ label, tone = 'neutral' }) => {
  const colors = {
    neutral: { bg: COLORS.surfaceDeep, border: COLORS.border, text: COLORS.textSecondary },
    success: { bg: '#152B24', border: COLORS.success, text: '#6CE0B8' },
    warning: { bg: '#2F2516', border: PALETTE.amberWindow, text: PALETTE.amberWindow },
    danger: { bg: '#301918', border: PALETTE.brickRed, text: '#FF9E94' },
    accent: { bg: '#312010', border: PALETTE.arcadeOrange, text: PALETTE.arcadeOrange },
  }[tone];

  return (
    <View
      style={[
        styles.pill,
        { backgroundColor: colors.bg, borderColor: colors.border },
      ]}
    >
      <Text style={[styles.pillText, { color: colors.text }]}>{label}</Text>
    </View>
  );
};

export const SectionHeader: React.FC<{
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
}> = ({ title, subtitle, right }) => (
  <View style={styles.sectionHeader}>
    <View style={styles.sectionHeaderLeft}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {subtitle ? <Text style={styles.sectionSubtitle}>{subtitle}</Text> : null}
    </View>
    {right ? <View style={styles.sectionHeaderRight}>{right}</View> : null}
  </View>
);

export const LoadingBox: React.FC<{ message?: string }> = ({
  message = 'Loading…',
}) => (
  <View style={styles.stateBox}>
    <ActivityIndicator color={PALETTE.arcadeOrange} size="small" />
    <Text style={styles.stateText}>{message}</Text>
  </View>
);

export const EmptyBox: React.FC<{ title: string; subtitle?: string }> = ({
  title,
  subtitle,
}) => (
  <View style={styles.stateBox}>
    <Text style={styles.emptyTitle}>{title}</Text>
    {subtitle ? <Text style={styles.stateText}>{subtitle}</Text> : null}
  </View>
);

export const ErrorBanner: React.FC<{
  message: string;
  onRetry?: () => void;
}> = ({ message, onRetry }) => (
  <View style={styles.errorBanner} role="alert">
    <Text style={styles.errorText}>{message}</Text>
    {onRetry ? (
      <AdminButton label="Retry" onPress={onRetry} compact />
    ) : null}
  </View>
);

export const SuccessBanner: React.FC<{ message: string; onDismiss?: () => void }> = ({
  message,
  onDismiss,
}) => (
  <View style={styles.successBanner} role="status">
    <Text style={styles.successText}>{message}</Text>
    {onDismiss ? <AdminButton label="Dismiss" onPress={onDismiss} compact /> : null}
  </View>
);

export const ConfirmModal: React.FC<{
  visible: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  destructive?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}> = ({
  visible,
  title,
  message,
  confirmLabel,
  destructive = true,
  busy = false,
  onCancel,
  onConfirm,
}) => (
  <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
    <View style={styles.modalBackdrop}>
      <View style={styles.modalCard} role="dialog" aria-modal={true}>
        <Text style={styles.modalTitle}>{title}</Text>
        <Text style={styles.modalMessage}>{message}</Text>
        <View style={styles.modalActions}>
          <AdminButton label="Cancel" onPress={onCancel} disabled={busy} />
          <AdminButton
            label={busy ? 'Working…' : confirmLabel}
            onPress={onConfirm}
            variant={destructive ? 'danger' : 'primary'}
            disabled={busy}
            testID="admin-confirm-accept"
          />
        </View>
      </View>
    </View>
  </Modal>
);

const styles = StyleSheet.create({
  btn: {
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 6,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  btnCompact: {
    minHeight: 40,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  btnDisabled: {
    opacity: 0.45,
  },
  btnPressed: {
    opacity: 0.85,
  },
  btnText: {
    fontFamily: FONTS.body,
    fontSize: 13,
    fontWeight: '700',
  },
  pill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  pillText: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  sectionHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 16,
  },
  sectionHeaderLeft: {
    flex: 1,
    minWidth: 220,
    gap: 4,
  },
  sectionHeaderRight: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  sectionTitle: {
    fontFamily: FONTS.pixel,
    fontSize: 24,
    color: COLORS.textPrimary,
    letterSpacing: 0.8,
  },
  sectionSubtitle: {
    fontSize: 14,
    color: COLORS.textSecondary,
  },
  stateBox: {
    padding: 28,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: COLORS.borderSubtle,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  emptyTitle: {
    fontFamily: FONTS.pixel,
    fontSize: 18,
    color: COLORS.textPrimary,
  },
  stateText: {
    fontSize: 14,
    color: COLORS.textSecondary,
    textAlign: 'center',
  },
  errorBanner: {
    padding: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: PALETTE.brickRed,
    backgroundColor: '#2B1615',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 12,
  },
  errorText: {
    flex: 1,
    color: '#FFB4AC',
    fontSize: 14,
    fontWeight: '600',
  },
  successBanner: {
    padding: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: COLORS.success,
    backgroundColor: '#132821',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 12,
  },
  successText: {
    flex: 1,
    color: '#88EAC6',
    fontSize: 14,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 11, 13, 0.82)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 20,
    gap: 12,
  },
  modalTitle: {
    fontFamily: FONTS.pixel,
    fontSize: 20,
    color: COLORS.textPrimary,
  },
  modalMessage: {
    fontSize: 14,
    color: COLORS.textSecondary,
    lineHeight: 20,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 6,
  },
});
