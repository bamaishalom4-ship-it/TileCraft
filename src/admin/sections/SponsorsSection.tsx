import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  deleteOrRestoreAdminSponsor,
  fetchAdminSponsors,
  uploadSponsorLogo,
  upsertAdminSponsor,
} from '../adminApi';
import { normalizeHttpsUrl } from '../../utils/sponsorUtils';
import type { AdminSponsor, SponsorPlacement } from '../types';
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
import { COLORS, FONTS, PALETTE } from '../../theme/tokens';

const PLACEMENTS: { id: SponsorPlacement; label: string }[] = [
  { id: 'sponsored_pack', label: 'Sponsored Pack' },
  { id: 'featured_community_pick', label: 'Featured Community Pick' },
  { id: 'branded_race_room', label: 'Branded Race Room' },
];

export const SponsorsSection: React.FC = () => {
  const [sponsors, setSponsors] = useState<AdminSponsor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [creditLink, setCreditLink] = useState('');
  const [placement, setPlacement] = useState<SponsorPlacement>('sponsored_pack');
  const [startsAt, setStartsAt] = useState(new Date().toISOString().slice(0, 10));
  const [endsAt, setEndsAt] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<AdminSponsor | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchAdminSponsors();
      setSponsors(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sponsors.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setLogoUrl('');
    setCreditLink('');
    setPlacement('sponsored_pack');
    setStartsAt(new Date().toISOString().slice(0, 10));
    setEndsAt('');
    setIsActive(true);
    setNotes('');
  };

  const handleEdit = (s: AdminSponsor) => {
    setEditingId(s.id);
    setName(s.name);
    setLogoUrl(s.logoUrl ?? '');
    setCreditLink(s.creditLink ?? '');
    setPlacement(s.placement);
    setStartsAt(s.startsAt.slice(0, 10));
    setEndsAt(s.endsAt ? s.endsAt.slice(0, 10) : '');
    setIsActive(s.isActive);
    setNotes(s.notes ?? '');
  };

  const handleUploadLogoFile = async (file: File) => {
    setError(null);
    setSuccess(null);
    setUploadingLogo(true);
    try {
      const publicUrl = await uploadSponsorLogo(file);
      setLogoUrl(publicUrl);
      setSuccess('Uploaded logo to sponsor-assets.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Logo upload failed.');
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleSave = async () => {
    setError(null);
    setSuccess(null);
    if (name.trim().length < 2) {
      setError('Sponsor name must be at least 2 characters.');
      return;
    }
    const cleanLogo = normalizeHttpsUrl(logoUrl);
    const cleanLink = normalizeHttpsUrl(creditLink);
    setSaving(true);
    try {
      await upsertAdminSponsor({
        id: editingId ?? undefined,
        name: name.trim(),
        logoUrl: cleanLogo || undefined,
        creditLink: cleanLink || undefined,
        placement,
        startsAt: startsAt ? new Date(`${startsAt}T00:00:00Z`).toISOString() : new Date().toISOString(),
        endsAt: endsAt ? new Date(`${endsAt}T23:59:59Z`).toISOString() : null,
        isActive,
        notes: notes.trim() || undefined,
      });
      setSuccess(editingId ? 'Updated sponsor.' : 'Created sponsor.');
      resetForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save sponsor.');
    } finally {
      setSaving(false);
    }
  };

  const handleSoftDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await deleteOrRestoreAdminSponsor(deleteTarget.id, false);
      setSuccess(`Soft-deleted sponsor "${deleteTarget.name}".`);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete sponsor.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (s: AdminSponsor) => {
    setError(null);
    setSuccess(null);
    setSaving(true);
    const nextActive = !s.isActive;
    try {
      await upsertAdminSponsor({
        id: s.id,
        name: s.name,
        logoUrl: s.logoUrl ?? undefined,
        creditLink: s.creditLink ?? undefined,
        placement: s.placement,
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        isActive: nextActive,
        notes: s.notes ?? undefined,
      });
      if (editingId === s.id) {
        setIsActive(nextActive);
      }
      setSuccess(nextActive ? `Resumed sponsor "${s.name}".` : `Paused sponsor "${s.name}".`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update sponsor status.');
    } finally {
      setSaving(false);
    }
  };

  const handleRestore = async (s: AdminSponsor) => {
    setError(null);
    setSuccess(null);
    setSaving(true);
    try {
      await deleteOrRestoreAdminSponsor(s.id, true);
      setSuccess(`Restored sponsor "${s.name}" (paused — click Resume to activate).`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore sponsor.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View testID="admin-section-sponsors">
      <SectionHeader
        title="SPONSORS"
        subtitle="Manage active sponsors for Sponsored Packs (Photos/Marketplace), Featured Community Picks (Home), and Branded Race Rooms (Play Online)."
        right={<AdminButton label="Refresh" onPress={load} compact />}
      />

      {error ? <ErrorBanner message={error} /> : null}
      {success ? <SuccessBanner message={success} onDismiss={() => setSuccess(null)} /> : null}

      <View style={styles.formCard}>
        <Text style={styles.cardHeading}>
          {editingId ? 'EDIT SPONSOR' : 'ADD SPONSOR'}
        </Text>
        <View style={styles.formGrid}>
          <View style={styles.field}>
            <Text style={styles.label}>Sponsor Name</Text>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="e.g. Acme Studio"
              placeholderTextColor={COLORS.textMuted}
              style={styles.input}
            />
          </View>
          <View style={[styles.field, styles.logoField]}>
            <Text style={styles.label}>Logo URL (https:// or Upload)</Text>
            <View style={styles.logoInputRow}>
              <TextInput
                value={logoUrl}
                onChangeText={setLogoUrl}
                placeholder="https://..."
                placeholderTextColor={COLORS.textMuted}
                style={[styles.input, styles.logoInput]}
              />
              {Platform.OS === 'web' ? (
                <View style={styles.uploadBtnWrap}>
                  <AdminButton
                    label={uploadingLogo ? 'Uploading…' : 'Upload'}
                    disabled={uploadingLogo}
                    compact
                    onPress={() => logoInputRef.current?.click()}
                  />
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    style={{ display: 'none' }}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadLogoFile(f);
                      e.target.value = '';
                    }}
                  />
                </View>
              ) : null}
            </View>
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>Credit Link (https://)</Text>
            <TextInput
              value={creditLink}
              onChangeText={setCreditLink}
              placeholder="https://..."
              placeholderTextColor={COLORS.textMuted}
              style={styles.input}
            />
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>Start Date (YYYY-MM-DD)</Text>
            <TextInput
              value={startsAt}
              onChangeText={setStartsAt}
              placeholder="2026-12-05"
              placeholderTextColor={COLORS.textMuted}
              style={styles.input}
            />
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>End Date (YYYY-MM-DD, optional)</Text>
            <TextInput
              value={endsAt}
              onChangeText={setEndsAt}
              placeholder="2027-01-05"
              placeholderTextColor={COLORS.textMuted}
              style={styles.input}
            />
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>Notes</Text>
            <TextInput
              value={notes}
              onChangeText={setNotes}
              placeholder="Campaign notes…"
              placeholderTextColor={COLORS.textMuted}
              style={styles.input}
            />
          </View>
        </View>

        <View style={styles.chipRow}>
          {PLACEMENTS.map((p) => (
            <Pressable
              key={p.id}
              onPress={() => setPlacement(p.id)}
              style={[styles.chip, placement === p.id && styles.chipActive]}
            >
              <Text style={[styles.chipText, placement === p.id && styles.chipTextActive]}>
                {p.label}
              </Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.statusRow}>
          <Text style={styles.label}>Campaign Status</Text>
          <View style={styles.chipRow}>
            <Pressable
              onPress={() => setIsActive(true)}
              style={[styles.chip, isActive && styles.chipSuccess]}
            >
              <Text style={[styles.chipText, isActive && styles.chipTextSuccess]}>
                Active
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setIsActive(false)}
              style={[styles.chip, !isActive && styles.chipActive]}
            >
              <Text style={[styles.chipText, !isActive && styles.chipTextActive]}>
                Paused
              </Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.actionsRow}>
          <AdminButton
            label={saving ? 'Saving…' : editingId ? 'Save Sponsor' : 'Create Sponsor'}
            variant="primary"
            disabled={saving}
            onPress={handleSave}
          />
          {editingId ? <AdminButton label="Cancel Edit" onPress={resetForm} /> : null}
        </View>
      </View>

      {loading && sponsors.length === 0 ? (
        <LoadingBox message="Loading sponsors…" />
      ) : sponsors.length === 0 ? (
        <EmptyBox title="NO SPONSORS YET" subtitle="Create your first sponsor placement above." />
      ) : (
        <View style={styles.list}>
          {sponsors.map((s) => (
            <View key={s.id} style={styles.rowCard}>
              <View style={styles.rowInfo}>
                <View style={styles.badges}>
                  <Text style={styles.rowTitle}>{s.name}</Text>
                  <StatusPill label={s.placement.replace(/_/g, ' ')} tone="accent" />
                  <StatusPill
                    label={s.deletedAt ? 'Deleted' : s.isActive ? 'Active' : 'Paused'}
                    tone={s.deletedAt ? 'danger' : s.isActive ? 'success' : 'neutral'}
                  />
                </View>
                <Text style={styles.meta}>
                  {formatShortDate(s.startsAt)} → {s.endsAt ? formatShortDate(s.endsAt) : 'No end date'}
                  {s.creditLink ? ` · ${s.creditLink}` : ''}
                </Text>
              </View>
              <View style={styles.actionsRow}>
                {!s.deletedAt ? (
                  <>
                    <AdminButton
                      label={s.isActive ? 'Pause' : 'Resume'}
                      variant={s.isActive ? 'secondary' : 'success'}
                      compact
                      disabled={saving}
                      onPress={() => handleToggleActive(s)}
                    />
                    <AdminButton label="Edit" compact disabled={saving} onPress={() => handleEdit(s)} />
                    <AdminButton
                      label="Delete"
                      variant="danger"
                      compact
                      disabled={saving}
                      onPress={() => setDeleteTarget(s)}
                    />
                  </>
                ) : (
                  <AdminButton
                    label="Restore"
                    variant="success"
                    compact
                    onPress={() => handleRestore(s)}
                  />
                )}
              </View>
            </View>
          ))}
        </View>
      )}

      <ConfirmModal
        visible={Boolean(deleteTarget)}
        title="SOFT-DELETE SPONSOR?"
        message={`Soft-delete "${deleteTarget?.name ?? ''}"? You can restore it later.`}
        confirmLabel="Delete Sponsor"
        busy={saving}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleSoftDelete}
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
    minWidth: 0,
    gap: 4,
  },
  logoField: {
    flexBasis: 260,
  },
  logoInputRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    width: '100%',
    minWidth: 0,
  },
  logoInput: {
    flex: 1,
    minWidth: 0,
  },
  uploadBtnWrap: {
    flexShrink: 0,
  },
  label: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  input: {
    minHeight: 40,
    minWidth: 0,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
    color: COLORS.textPrimary,
    paddingHorizontal: 10,
    fontSize: 14,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
    justifyContent: 'center',
  },
  chipActive: {
    borderColor: PALETTE.arcadeOrange,
    backgroundColor: '#312010',
  },
  chipText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  chipTextActive: {
    color: PALETTE.arcadeOrange,
  },
  statusRow: {
    gap: 6,
  },
  chipSuccess: {
    borderColor: COLORS.success,
    backgroundColor: '#152B24',
  },
  chipTextSuccess: {
    color: '#6CE0B8',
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
  meta: {
    fontSize: 13,
    color: COLORS.textSecondary,
  },
});
