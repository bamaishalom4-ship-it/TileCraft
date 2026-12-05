import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import {
  deleteOrRestoreAdminAnnouncement,
  fetchAdminAnnouncements,
  upsertAdminAnnouncement,
} from '../adminApi';
import type { AdminAnnouncement } from '../types';
import {
  AdminButton,
  ConfirmModal,
  EmptyBox,
  ErrorBanner,
  formatShortDate,
  LoadingBox,
  SectionHeader,
  StatusPill,
  SuccessBanner,
} from '../components/AdminPrimitives';
import { COLORS, FONTS } from '../../theme/tokens';

export const AnnouncementsSection: React.FC = () => {
  const [items, setItems] = useState<AdminAnnouncement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [startsAt, setStartsAt] = useState(new Date().toISOString().slice(0, 10));
  const [endsAt, setEndsAt] = useState('');
  const [isEnabled, setIsEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<AdminAnnouncement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchAdminAnnouncements();
      setItems(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load announcements.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setMessage('');
    setStartsAt(new Date().toISOString().slice(0, 10));
    setEndsAt('');
    setIsEnabled(true);
  };

  const handleEdit = (a: AdminAnnouncement) => {
    setEditingId(a.id);
    setTitle(a.title);
    setMessage(a.message);
    setStartsAt(a.startsAt.slice(0, 10));
    setEndsAt(a.endsAt ? a.endsAt.slice(0, 10) : '');
    setIsEnabled(a.isEnabled);
  };

  const handleSave = async () => {
    setError(null);
    setSuccess(null);
    if (title.trim().length < 2 || message.trim().length < 3) {
      setError('Enter both a title and a short announcement message.');
      return;
    }
    setSaving(true);
    try {
      await upsertAdminAnnouncement({
        id: editingId ?? undefined,
        title: title.trim(),
        message: message.trim().slice(0, 280),
        startsAt: startsAt ? new Date(`${startsAt}T00:00:00Z`).toISOString() : new Date().toISOString(),
        endsAt: endsAt ? new Date(`${endsAt}T23:59:59Z`).toISOString() : null,
        isEnabled,
      });
      setSuccess(editingId ? 'Updated announcement.' : 'Created announcement.');
      resetForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save announcement.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (a: AdminAnnouncement) => {
    setSaving(true);
    try {
      await upsertAdminAnnouncement({
        id: a.id,
        title: a.title,
        message: a.message,
        startsAt: a.startsAt,
        endsAt: a.endsAt,
        isEnabled: !a.isEnabled,
      });
      setSuccess(
        !a.isEnabled ? `Enabled "${a.title}".` : `Disabled "${a.title}".`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update status.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await deleteOrRestoreAdminAnnouncement(deleteTarget.id, false);
      setSuccess(`Soft-deleted "${deleteTarget.title}".`);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete announcement.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View testID="admin-section-announcements">
      <SectionHeader
        title="ANNOUNCEMENTS"
        subtitle="Create, edit, or disable short in-game messages with start and end dates (stored only; player display wired later)."
        right={<AdminButton label="Refresh" onPress={load} compact />}
      />

      {error ? <ErrorBanner message={error} /> : null}
      {success ? <SuccessBanner message={success} onDismiss={() => setSuccess(null)} /> : null}

      <View style={styles.formCard}>
        <Text style={styles.cardHeading}>
          {editingId ? 'EDIT ANNOUNCEMENT' : 'NEW ANNOUNCEMENT'}
        </Text>
        <View style={styles.formGrid}>
          <View style={styles.field}>
            <Text style={styles.label}>Title</Text>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="e.g. Weekend Photo Challenge"
              placeholderTextColor={COLORS.textMuted}
              style={styles.input}
            />
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>Start Date (YYYY-MM-DD)</Text>
            <TextInput value={startsAt} onChangeText={setStartsAt} style={styles.input} />
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>End Date (YYYY-MM-DD, optional)</Text>
            <TextInput
              value={endsAt}
              onChangeText={setEndsAt}
              placeholder="Optional"
              placeholderTextColor={COLORS.textMuted}
              style={styles.input}
            />
          </View>
        </View>
        <View style={styles.field}>
          <Text style={styles.label}>Message (max 280 chars)</Text>
          <TextInput
            value={message}
            onChangeText={setMessage}
            maxLength={280}
            multiline
            placeholder="Short in-game banner text…"
            placeholderTextColor={COLORS.textMuted}
            style={[styles.input, { minHeight: 72, paddingVertical: 8 }]}
          />
        </View>
        <View style={styles.actionsRow}>
          <AdminButton
            label={saving ? 'Saving…' : editingId ? 'Save Changes' : 'Create Announcement'}
            variant="primary"
            disabled={saving}
            onPress={handleSave}
          />
          {editingId ? <AdminButton label="Cancel Edit" onPress={resetForm} /> : null}
        </View>
      </View>

      {loading && items.length === 0 ? (
        <LoadingBox message="Loading announcements…" />
      ) : items.length === 0 ? (
        <EmptyBox
          title="NO ANNOUNCEMENTS"
          subtitle="Create an announcement above to store it for scheduled display."
        />
      ) : (
        <View style={styles.list}>
          {items.map((a) => (
            <View key={a.id} style={styles.rowCard}>
              <View style={styles.rowInfo}>
                <View style={styles.badges}>
                  <Text style={styles.rowTitle}>{a.title}</Text>
                  <StatusPill
                    label={a.deletedAt ? 'Deleted' : a.isEnabled ? 'Enabled' : 'Disabled'}
                    tone={a.deletedAt ? 'danger' : a.isEnabled ? 'success' : 'neutral'}
                  />
                </View>
                <Text style={styles.body}>{a.message}</Text>
                <Text style={styles.meta}>
                  {formatShortDate(a.startsAt)} → {a.endsAt ? formatShortDate(a.endsAt) : 'No end date'}
                </Text>
              </View>
              <View style={styles.actionsRow}>
                {!a.deletedAt ? (
                  <>
                    <AdminButton label="Edit" compact onPress={() => handleEdit(a)} />
                    <AdminButton
                      label={a.isEnabled ? 'Disable' : 'Enable'}
                      compact
                      onPress={() => handleToggleEnabled(a)}
                    />
                    <AdminButton
                      label="Delete"
                      variant="danger"
                      compact
                      onPress={() => setDeleteTarget(a)}
                    />
                  </>
                ) : (
                  <AdminButton
                    label="Restore"
                    variant="success"
                    compact
                    onPress={async () => {
                      await deleteOrRestoreAdminAnnouncement(a.id, true);
                      await load();
                    }}
                  />
                )}
              </View>
            </View>
          ))}
        </View>
      )}

      <ConfirmModal
        visible={Boolean(deleteTarget)}
        title="SOFT-DELETE ANNOUNCEMENT?"
        message={`Soft-delete "${deleteTarget?.title ?? ''}"?`}
        confirmLabel="Delete"
        busy={saving}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  formCard: {
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 16,
    gap: 12,
    marginBottom: 16,
  },
  cardHeading: {
    fontFamily: FONTS.pixel,
    fontSize: 19,
    color: COLORS.textPrimary,
  },
  formGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  field: {
    flexGrow: 1,
    flexBasis: 210,
    gap: 4,
  },
  label: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  input: {
    minHeight: 40,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
    color: COLORS.textPrimary,
    paddingHorizontal: 10,
    fontSize: 14,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  list: {
    gap: 10,
  },
  rowCard: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: COLORS.borderSubtle,
    backgroundColor: COLORS.surface,
  },
  rowInfo: {
    flex: 1,
    minWidth: 220,
    gap: 4,
  },
  badges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  body: {
    fontSize: 14,
    color: COLORS.textPrimary,
  },
  meta: {
    fontSize: 12,
    color: COLORS.textSecondary,
  },
});
