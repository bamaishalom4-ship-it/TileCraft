import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { PUZZLE_CATEGORIES, type PuzzleCategory } from '../../types/marketplace';
import type { GridSize } from '../../types/puzzle';
import {
  fetchAdminPictures,
  fetchAdminSponsors,
  linkAdminPictureSponsor,
  reorderCommunityPicks,
  restoreAdminPicture,
  reviewAdminPicture,
  softDeleteAdminPicture,
  updateAdminPicture,
  uploadAdminPicture,
} from '../adminApi';
import type { AdminPicture, AdminSponsor, PictureSource } from '../types';
import { normalizeHttpsUrl } from '../../utils/sponsorUtils';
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

type FilterTab = 'all' | 'queue' | 'approved' | 'hidden' | 'rejected' | 'deleted';

export const PicturesSection: React.FC = () => {
  const [pictures, setPictures] = useState<AdminPicture[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<FilterTab>('all');

  // Upload form state (supports single or multi drag & drop)
  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [title, setTitle] = useState('');
  const [creditName, setCreditName] = useState('');
  const [creditLink, setCreditLink] = useState('');
  const [source, setSource] = useState<PictureSource>('admin');
  const [category, setCategory] = useState<PuzzleCategory>('Art');
  const [tagsText, setTagsText] = useState('');
  const [gridSize, setGridSize] = useState<GridSize>(4);
  const [coinPrice, setCoinPrice] = useState('0');
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [isFeatured, setIsFeatured] = useState(false);
  const [uploadSponsorId, setUploadSponsorId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Reject reason modal
  const [rejectTarget, setRejectTarget] = useState<AdminPicture | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Edit modal
  const [editTarget, setEditTarget] = useState<AdminPicture | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCreditName, setEditCreditName] = useState('');
  const [editCreditLink, setEditCreditLink] = useState('');
  const [editCategory, setEditCategory] = useState<PuzzleCategory>('Art');
  const [editTags, setEditTags] = useState('');
  const [editFeatured, setEditFeatured] = useState(false);
  const [editSponsorId, setEditSponsorId] = useState<string | null>(null);
  const [sponsors, setSponsors] = useState<AdminSponsor[]>([]);

  // Soft delete confirm modal
  const [deleteTarget, setDeleteTarget] = useState<AdminPicture | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, sponsorList] = await Promise.all([
        fetchAdminPictures({ includeDeleted: true }),
        fetchAdminSponsors().catch(() => [] as AdminSponsor[]),
      ]);
      setPictures(list);
      setSponsors(sponsorList.filter((s) => !s.deletedAt));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load pictures.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleFilesSelected = (files: FileList | File[]) => {
    const arr = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (arr.length === 0) {
      setError('Please select valid image files (PNG, JPEG, or WebP).');
      return;
    }
    setError(null);
    setQueuedFiles((prev) => [...prev, ...arr]);
    if (!title && arr.length === 1) {
      const base = arr[0].name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 40);
      setTitle(base);
    }
  };

  const handleUploadSubmit = async () => {
    setError(null);
    setSuccess(null);
    if (queuedFiles.length === 0) {
      setError('Add at least one image file to upload.');
      return;
    }
    if (!rightsConfirmed) {
      setError('You must confirm image rights before uploading.');
      return;
    }
    if (creditLink.trim() && !/^https?:\/\//i.test(creditLink.trim())) {
      setError('Credit link must start with https:// or http://');
      return;
    }
    setUploading(true);
    try {
      const parsedTags = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const parsedPrice = Math.max(0, Math.min(250, parseInt(coinPrice, 10) || 0));

      for (let i = 0; i < queuedFiles.length; i++) {
        const file = queuedFiles[i];
        const fallbackTitle = file.name
          .replace(/\.[^.]+$/, '')
          .replace(/[_-]+/g, ' ')
          .trim()
          .slice(0, 40);
        const itemTitle =
          queuedFiles.length === 1
            ? (title.trim() || fallbackTitle || 'Untitled Puzzle').slice(0, 40)
            : title.trim()
            ? `${title.trim().slice(0, 34)} #${i + 1}`
            : fallbackTitle || `Upload #${i + 1}`;

        const created = await uploadAdminPicture({
          file,
          title: itemTitle,
          creditName: creditName.trim(),
          creditLink: creditLink.trim(),
          source,
          rightsConfirmed,
          category,
          tags: parsedTags,
          recommendedGridSize: gridSize,
          coinPrice: parsedPrice,
          isFeatured,
        });
        if (uploadSponsorId && created?.id) {
          await linkAdminPictureSponsor(created.id, uploadSponsorId);
        }
      }

      setSuccess(
        `Uploaded ${queuedFiles.length} picture${queuedFiles.length === 1 ? '' : 's'} successfully.`
      );
      setQueuedFiles([]);
      setTitle('');
      setCreditName('');
      setCreditLink('');
      setTagsText('');
      setRightsConfirmed(false);
      setIsFeatured(false);
      setUploadSponsorId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleReview = async (
    pic: AdminPicture,
    decision: 'approved' | 'rejected' | 'hidden',
    reason?: string
  ) => {
    setBusyId(pic.id);
    setError(null);
    setSuccess(null);
    try {
      await reviewAdminPicture(pic.id, decision, reason);
      setSuccess(`"${pic.title}" marked as ${decision}.`);
      setRejectTarget(null);
      setRejectReason('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyId(null);
    }
  };

  const openEdit = (pic: AdminPicture) => {
    setEditTarget(pic);
    setEditTitle(pic.title);
    setEditCreditName(pic.creditName ?? '');
    setEditCreditLink(pic.creditLink ?? '');
    setEditCategory(pic.category);
    setEditTags(pic.tags.join(', '));
    setEditFeatured(pic.isFeatured);
    setEditSponsorId(pic.sponsorId ?? null);
  };

  const handleSaveEdit = async () => {
    if (!editTarget) return;
    setBusyId(editTarget.id);
    setError(null);
    try {
      await updateAdminPicture(editTarget.id, {
        title: editTitle.trim(),
        creditName: editCreditName.trim(),
        creditLink: normalizeHttpsUrl(editCreditLink),
        category: editCategory,
        tags: editTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        isFeatured: editFeatured,
      });
      if ((editTarget.sponsorId ?? null) !== editSponsorId) {
        await linkAdminPictureSponsor(editTarget.id, editSponsorId);
      }
      setSuccess(`Updated "${editTitle.trim() || editTarget.title}".`);
      setEditTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleFeatured = async (pic: AdminPicture) => {
    setBusyId(pic.id);
    setError(null);
    try {
      await updateAdminPicture(pic.id, { isFeatured: !pic.isFeatured });
      setSuccess(
        !pic.isFeatured ? `Featured "${pic.title}".` : `Unfeatured "${pic.title}".`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle featured state.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSoftDelete = async () => {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    setError(null);
    try {
      await softDeleteAdminPicture(deleteTarget.id, 'Soft-deleted by admin');
      setSuccess(`Soft-deleted "${deleteTarget.title}". Restorable for 30 days.`);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRestore = async (pic: AdminPicture) => {
    setBusyId(pic.id);
    setError(null);
    try {
      await restoreAdminPicture(pic.id);
      setSuccess(`Restored "${pic.title}".`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed.');
    } finally {
      setBusyId(null);
    }
  };

  const approvedActive = pictures
    .filter((p) => !p.deletedAt && p.status === 'approved')
    .sort((a, b) => {
      const ao = a.communityPickOrder ?? 9999;
      const bo = b.communityPickOrder ?? 9999;
      if (ao !== bo) return ao - bo;
      if (a.isFeatured !== b.isFeatured) return a.isFeatured ? -1 : 1;
      return b.downloadCount - a.downloadCount;
    });

  const handleMovePick = async (picId: string, dir: -1 | 1) => {
    const ids = approvedActive.map((p) => p.id);
    const idx = ids.indexOf(picId);
    const swapIdx = idx + dir;
    if (idx < 0 || swapIdx < 0 || swapIdx >= ids.length) return;
    const copy = [...ids];
    const tmp = copy[idx];
    copy[idx] = copy[swapIdx];
    copy[swapIdx] = tmp;
    setBusyId(picId);
    setError(null);
    try {
      await reorderCommunityPicks(copy);
      setSuccess('Updated Community Picks order.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reorder picks.');
    } finally {
      setBusyId(null);
    }
  };

  const pendingQueueCount = pictures.filter(
    (p) => !p.deletedAt && (p.status === 'pending' || p.status === 'flagged')
  ).length;
  const deletedCount = pictures.filter((p) => Boolean(p.deletedAt)).length;

  const filteredPictures = pictures.filter((p) => {
    if (filterTab === 'deleted') return Boolean(p.deletedAt);
    if (p.deletedAt) return false;
    if (filterTab === 'queue') return p.status === 'pending' || p.status === 'flagged';
    if (filterTab === 'all') return true;
    return p.status === filterTab;
  });

  const statusTone = (status: AdminPicture['status']) => {
    if (status === 'approved') return 'success';
    if (status === 'pending' || status === 'flagged') return 'warning';
    if (status === 'rejected') return 'danger';
    return 'neutral';
  };

  return (
    <View testID="admin-section-pictures">
      <SectionHeader
        title="PICTURES & REVIEW QUEUE"
        subtitle="Upload photos, moderate community submissions, edit credits, pin & reorder Community Picks."
        right={<AdminButton label="Refresh" onPress={load} compact />}
      />

      {error ? <ErrorBanner message={error} /> : null}
      {success ? <SuccessBanner message={success} onDismiss={() => setSuccess(null)} /> : null}

      {/* Upload Panel (Drag & Drop + Multi-File) */}
      <View style={styles.panel} testID="admin-upload-panel">
        <Text style={styles.panelHeading}>UPLOAD PHOTO(S) TO STORAGE</Text>

        {Platform.OS === 'web'
          ? React.createElement(
              'div',
              {
                'data-testid': 'admin-dropzone',
                onDragOver: (e: DragEvent) => {
                  e.preventDefault();
                  setDragActive(true);
                },
                onDragLeave: () => setDragActive(false),
                onDrop: (e: DragEvent) => {
                  e.preventDefault();
                  setDragActive(false);
                  if (e.dataTransfer?.files?.length) {
                    handleFilesSelected(e.dataTransfer.files);
                  }
                },
                onClick: () => fileInputRef.current?.click(),
                style: {
                  border: `2px dashed ${dragActive ? PALETTE.arcadeOrange : COLORS.border}`,
                  borderRadius: 8,
                  padding: '18px 16px',
                  backgroundColor: dragActive ? '#2A2218' : COLORS.surfaceDeep,
                  textAlign: 'center',
                  cursor: 'pointer',
                  color: COLORS.textSecondary,
                  fontSize: 14,
                },
              },
              React.createElement('input', {
                ref: fileInputRef,
                type: 'file',
                accept: 'image/png,image/jpeg,image/webp',
                multiple: true,
                'data-testid': 'admin-file-input',
                style: { display: 'none' },
                onChange: (e: Event) => {
                  const target = e.target as HTMLInputElement;
                  if (target.files?.length) {
                    handleFilesSelected(target.files);
                    target.value = '';
                  }
                },
              }),
              queuedFiles.length > 0
                ? `${queuedFiles.length} file(s) queued: ${queuedFiles
                    .map((f) => f.name)
                    .join(', ')} — click or drop to add more`
                : 'Drag & drop one or many PNG/JPEG/WebP photos here, or click to browse'
            )
          : null}

        {queuedFiles.length > 0 ? (
          <View style={styles.rowWrap}>
            <AdminButton
              label="Clear Queued Files"
              onPress={() => setQueuedFiles([])}
              compact
            />
          </View>
        ) : null}

        <View style={styles.formGrid}>
          <View style={styles.field}>
            <Text style={styles.label}>Title (base title for batch)</Text>
            <TextInput
              testID="admin-upload-title"
              value={title}
              onChangeText={setTitle}
              placeholder="e.g. Lagos Sunset"
              placeholderTextColor={COLORS.textMuted}
              style={styles.input}
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Credit Name</Text>
            <TextInput
              testID="admin-upload-credit-name"
              value={creditName}
              onChangeText={setCreditName}
              placeholder="Photographer or artist name"
              placeholderTextColor={COLORS.textMuted}
              style={styles.input}
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Credit Link (Instagram / Website)</Text>
            <TextInput
              testID="admin-upload-credit-link"
              value={creditLink}
              onChangeText={setCreditLink}
              placeholder="https://instagram.com/..."
              placeholderTextColor={COLORS.textMuted}
              style={styles.input}
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Tags (comma-separated)</Text>
            <TextInput
              value={tagsText}
              onChangeText={setTagsText}
              placeholder="sunset, city, retro"
              placeholderTextColor={COLORS.textMuted}
              style={styles.input}
            />
          </View>
        </View>

        <View style={styles.rowWrap}>
          <View style={styles.fieldInline}>
            <Text style={styles.label}>Source</Text>
            <View style={styles.chipRow}>
              {(['admin', 'community'] as PictureSource[]).map((src) => (
                <Pressable
                  key={src}
                  onPress={() => setSource(src)}
                  style={[styles.chip, source === src && styles.chipActive]}
                >
                  <Text style={[styles.chipText, source === src && styles.chipTextActive]}>
                    {src.toUpperCase()}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          <View style={styles.fieldInline}>
            <Text style={styles.label}>Category</Text>
            <View style={styles.chipRow}>
              {PUZZLE_CATEGORIES.map((cat) => (
                <Pressable
                  key={cat}
                  onPress={() => setCategory(cat)}
                  style={[styles.chip, category === cat && styles.chipActive]}
                >
                  <Text style={[styles.chipText, category === cat && styles.chipTextActive]}>
                    {cat}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          <View style={styles.fieldInline}>
            <Text style={styles.label}>Grid</Text>
            <View style={styles.chipRow}>
              {([3, 4, 5] as GridSize[]).map((g) => (
                <Pressable
                  key={g}
                  onPress={() => setGridSize(g)}
                  style={[styles.chip, gridSize === g && styles.chipActive]}
                >
                  <Text style={[styles.chipText, gridSize === g && styles.chipTextActive]}>
                    {g}×{g}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          <View style={styles.fieldSmall}>
            <Text style={styles.label}>Price (coins)</Text>
            <TextInput
              value={coinPrice}
              onChangeText={setCoinPrice}
              keyboardType="numeric"
              style={styles.input}
            />
          </View>
        </View>

        {sponsors.filter(
          (s) =>
            s.placement === 'sponsored_pack' ||
            s.placement === 'featured_community_pick'
        ).length > 0 ? (
          <View style={styles.fieldInline} testID="admin-upload-sponsor-picker">
            <Text style={styles.label}>Attach to Sponsor (optional)</Text>
            <View style={styles.chipRow}>
              <Pressable
                testID="admin-upload-sponsor-none"
                onPress={() => setUploadSponsorId(null)}
                style={[styles.chip, uploadSponsorId === null && styles.chipActive]}
              >
                <Text
                  style={[
                    styles.chipText,
                    uploadSponsorId === null && styles.chipTextActive,
                  ]}
                >
                  None
                </Text>
              </Pressable>
              {sponsors
                .filter(
                  (s) =>
                    s.placement === 'sponsored_pack' ||
                    s.placement === 'featured_community_pick'
                )
                .map((s) => (
                  <Pressable
                    key={s.id}
                    testID={`admin-upload-sponsor-${s.id}`}
                    onPress={() => setUploadSponsorId(s.id)}
                    style={[
                      styles.chip,
                      uploadSponsorId === s.id && styles.chipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        uploadSponsorId === s.id && styles.chipTextActive,
                      ]}
                    >
                      {s.name} ({s.placement === 'sponsored_pack' ? 'Pack' : 'Pick'})
                    </Text>
                  </Pressable>
                ))}
            </View>
          </View>
        ) : null}

        <View style={styles.checkRow}>
          <Pressable
            testID="admin-upload-rights"
            onPress={() => setRightsConfirmed((v) => !v)}
            style={styles.checkboxHit}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: rightsConfirmed }}
          >
            <View style={[styles.checkboxBox, rightsConfirmed && styles.checkboxBoxChecked]}>
              {rightsConfirmed ? <Text style={styles.checkboxMark}>✓</Text> : null}
            </View>
            <Text style={styles.checkboxLabel}>
              Rights confirmed (licensed / public domain / creator permission verified)
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setIsFeatured((v) => !v)}
            style={styles.checkboxHit}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: isFeatured }}
          >
            <View style={[styles.checkboxBox, isFeatured && styles.checkboxBoxChecked]}>
              {isFeatured ? <Text style={styles.checkboxMark}>✓</Text> : null}
            </View>
            <Text style={styles.checkboxLabel}>Feature / Pin in Community Picks</Text>
          </Pressable>
        </View>

        <View style={styles.rowWrap}>
          <AdminButton
            testID="admin-upload-submit"
            label={
              uploading
                ? 'Uploading…'
                : `Upload ${queuedFiles.length || ''} Photo${queuedFiles.length === 1 ? '' : 's'}`.trim()
            }
            variant="primary"
            disabled={uploading || queuedFiles.length === 0 || !rightsConfirmed}
            onPress={handleUploadSubmit}
          />
        </View>
      </View>

      {/* Filter Tabs */}
      <View style={styles.tabsRow}>
        {(
          [
            { id: 'all', label: `All (${pictures.filter((p) => !p.deletedAt).length})` },
            { id: 'queue', label: `Review Queue (${pendingQueueCount})` },
            { id: 'approved', label: 'Approved' },
            { id: 'hidden', label: 'Hidden' },
            { id: 'rejected', label: 'Rejected' },
            { id: 'deleted', label: `Soft-Deleted (${deletedCount})` },
          ] as { id: FilterTab; label: string }[]
        ).map((tab) => (
          <Pressable
            key={tab.id}
            testID={`admin-pictures-tab-${tab.id}`}
            onPress={() => setFilterTab(tab.id)}
            style={[styles.tabBtn, filterTab === tab.id && styles.tabBtnActive]}
          >
            <Text style={[styles.tabText, filterTab === tab.id && styles.tabTextActive]}>
              {tab.label}
            </Text>
          </Pressable>
        ))}
      </View>

      {loading && pictures.length === 0 ? (
        <LoadingBox message="Loading pictures…" />
      ) : filteredPictures.length === 0 ? (
        <EmptyBox
          title="NO PICTURES HERE"
          subtitle="No pictures match the selected filter."
        />
      ) : (
        <View style={styles.list}>
          {filteredPictures.map((pic) => {
            const approvedIdx = approvedActive.findIndex((p) => p.id === pic.id);
            const busy = busyId === pic.id;
            const linkedSponsor = pic.sponsorId
              ? sponsors.find((s) => s.id === pic.sponsorId) ?? null
              : null;
            return (
              <View key={pic.id} style={styles.picCard} testID={`admin-pic-${pic.id}`}>
                <Image
                  source={{ uri: pic.thumbnailUrl || pic.imageUrl }}
                  style={styles.thumb}
                  resizeMode="cover"
                />
                <View style={styles.picBody}>
                  <View style={styles.picTop}>
                    <Text style={styles.picTitle}>{pic.title}</Text>
                    <StatusPill label={pic.status} tone={statusTone(pic.status)} />
                    <StatusPill label={pic.source} tone="neutral" />
                    {pic.isFeatured ? <StatusPill label="Featured" tone="accent" /> : null}
                    {linkedSponsor ? (
                      <StatusPill
                        label={`Sponsored · ${linkedSponsor.name}`}
                        tone="accent"
                      />
                    ) : null}
                    {pic.deletedAt ? <StatusPill label="Soft-Deleted" tone="danger" /> : null}
                  </View>

                  <Text style={styles.picMeta}>
                    Uploaded by <Text style={styles.bold}>{pic.authorName}</Text> ·{' '}
                    {formatShortDate(pic.createdAt)} · {pic.category} · {pic.recommendedGridSize}×
                    {pic.recommendedGridSize} · {pic.downloadCount} plays · {pic.flagCount} flags
                  </Text>

                  <Text style={styles.picMeta}>
                    Credit: <Text style={styles.bold}>{pic.creditName || '—'}</Text>
                    {pic.creditLink ? ` (${pic.creditLink})` : ''} · Rights:{' '}
                    {pic.rightsConfirmed ? 'Confirmed' : 'Unconfirmed'}
                    {pic.tags.length > 0 ? ` · Tags: ${pic.tags.join(', ')}` : ''}
                  </Text>

                  {pic.moderationReason ? (
                    <Text style={styles.reasonText}>Note: {pic.moderationReason}</Text>
                  ) : null}

                  <View style={styles.actionsRow}>
                    {!pic.deletedAt ? (
                      <>
                        {pic.status !== 'approved' ? (
                          <AdminButton
                            label="Approve"
                            variant="success"
                            compact
                            disabled={busy}
                            onPress={() => handleReview(pic, 'approved')}
                          />
                        ) : null}
                        {pic.status !== 'rejected' ? (
                          <AdminButton
                            label="Reject"
                            variant="danger"
                            compact
                            disabled={busy}
                            onPress={() => {
                              setRejectTarget(pic);
                              setRejectReason('');
                            }}
                          />
                        ) : null}
                        {pic.status !== 'hidden' ? (
                          <AdminButton
                            label="Hide"
                            compact
                            disabled={busy}
                            onPress={() =>
                              handleReview(pic, 'hidden', 'Hidden by admin')
                            }
                          />
                        ) : null}
                        <AdminButton
                          label="Edit"
                          compact
                          disabled={busy}
                          onPress={() => openEdit(pic)}
                        />
                        <AdminButton
                          label={pic.isFeatured ? 'Unpin' : 'Feature'}
                          compact
                          disabled={busy}
                          onPress={() => handleToggleFeatured(pic)}
                        />
                        {approvedIdx >= 0 ? (
                          <>
                            <AdminButton
                              label="↑ Pick"
                              compact
                              disabled={busy || approvedIdx === 0}
                              onPress={() => handleMovePick(pic.id, -1)}
                            />
                            <AdminButton
                              label="↓ Pick"
                              compact
                              disabled={busy || approvedIdx === approvedActive.length - 1}
                              onPress={() => handleMovePick(pic.id, 1)}
                            />
                          </>
                        ) : null}
                        <AdminButton
                          label="Delete"
                          variant="danger"
                          compact
                          disabled={busy}
                          onPress={() => setDeleteTarget(pic)}
                        />
                      </>
                    ) : (
                      <AdminButton
                        label="Restore (30d)"
                        variant="success"
                        compact
                        disabled={busy}
                        onPress={() => handleRestore(pic)}
                      />
                    )}
                  </View>
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* Reject Reason Modal */}
      <Modal
        visible={Boolean(rejectTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setRejectTarget(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.panelHeading}>REJECT PICTURE</Text>
            <Text style={styles.picMeta}>
              Enter a rejection reason for "{rejectTarget?.title}":
            </Text>
            <TextInput
              value={rejectReason}
              onChangeText={setRejectReason}
              placeholder="e.g. Copyrighted artwork without permission"
              placeholderTextColor={COLORS.textMuted}
              style={styles.input}
            />
            <View style={styles.modalFooter}>
              <AdminButton label="Cancel" onPress={() => setRejectTarget(null)} />
              <AdminButton
                label="Confirm Reject"
                variant="danger"
                disabled={rejectReason.trim().length < 2}
                onPress={() =>
                  rejectTarget &&
                  handleReview(rejectTarget, 'rejected', rejectReason.trim())
                }
              />
            </View>
          </View>
        </View>
      </Modal>

      {/* Edit Picture Modal */}
      <Modal
        visible={Boolean(editTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setEditTarget(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.panelHeading}>EDIT PICTURE METADATA</Text>
            <Text style={styles.label}>Title</Text>
            <TextInput value={editTitle} onChangeText={setEditTitle} style={styles.input} />
            <Text style={styles.label}>Credit Name</Text>
            <TextInput
              value={editCreditName}
              onChangeText={setEditCreditName}
              style={styles.input}
            />
            <Text style={styles.label}>Credit Link</Text>
            <TextInput
              value={editCreditLink}
              onChangeText={setEditCreditLink}
              placeholder="https://..."
              placeholderTextColor={COLORS.textMuted}
              style={styles.input}
            />
            <Text style={styles.label}>Tags (comma-separated)</Text>
            <TextInput value={editTags} onChangeText={setEditTags} style={styles.input} />
            <View style={styles.chipRow}>
              {PUZZLE_CATEGORIES.map((cat) => (
                <Pressable
                  key={cat}
                  onPress={() => setEditCategory(cat)}
                  style={[styles.chip, editCategory === cat && styles.chipActive]}
                >
                  <Text
                    style={[styles.chipText, editCategory === cat && styles.chipTextActive]}
                  >
                    {cat}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Pressable
              onPress={() => setEditFeatured((v) => !v)}
              style={styles.checkboxHit}
            >
              <View style={[styles.checkboxBox, editFeatured && styles.checkboxBoxChecked]}>
                {editFeatured ? <Text style={styles.checkboxMark}>✓</Text> : null}
              </View>
              <Text style={styles.checkboxLabel}>Featured / Pinned</Text>
            </Pressable>
            {sponsors.length > 0 ? (
              <View style={{ gap: 6 }}>
                <Text style={styles.label}>Attach to Sponsor (optional)</Text>
                <View style={styles.chipRow}>
                  <Pressable
                    onPress={() => setEditSponsorId(null)}
                    style={[styles.chip, editSponsorId === null && styles.chipActive]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        editSponsorId === null && styles.chipTextActive,
                      ]}
                    >
                      None
                    </Text>
                  </Pressable>
                  {sponsors
                    .filter(
                      (s) =>
                        s.placement === 'sponsored_pack' ||
                        s.placement === 'featured_community_pick'
                    )
                    .map((s) => (
                      <Pressable
                        key={s.id}
                        onPress={() => setEditSponsorId(s.id)}
                        style={[styles.chip, editSponsorId === s.id && styles.chipActive]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            editSponsorId === s.id && styles.chipTextActive,
                          ]}
                        >
                          {s.name} ({s.placement === 'sponsored_pack' ? 'Pack' : 'Pick'})
                        </Text>
                      </Pressable>
                    ))}
                </View>
              </View>
            ) : null}
            <View style={styles.modalFooter}>
              <AdminButton label="Cancel" onPress={() => setEditTarget(null)} />
              <AdminButton label="Save Changes" variant="primary" onPress={handleSaveEdit} />
            </View>
          </View>
        </View>
      </Modal>

      {/* Soft Delete Confirm Modal */}
      <ConfirmModal
        visible={Boolean(deleteTarget)}
        title="SOFT-DELETE PICTURE?"
        message={`"${deleteTarget?.title ?? ''}" will be removed from public feeds immediately and can be restored within 30 days.`}
        confirmLabel="Soft Delete"
        busy={Boolean(busyId)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleSoftDelete}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  panel: {
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 16,
    gap: 12,
    marginBottom: 18,
  },
  panelHeading: {
    fontFamily: FONTS.pixel,
    fontSize: 19,
    color: COLORS.textPrimary,
    letterSpacing: 0.6,
  },
  formGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  field: {
    flexGrow: 1,
    flexBasis: 220,
    gap: 4,
  },
  fieldInline: {
    gap: 4,
  },
  fieldSmall: {
    width: 110,
    gap: 4,
  },
  label: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  input: {
    minHeight: 42,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
    color: COLORS.textPrimary,
    paddingHorizontal: 10,
    fontSize: 14,
  },
  rowWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    alignItems: 'flex-end',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipActive: {
    borderColor: PALETTE.arcadeOrange,
    backgroundColor: '#332210',
  },
  chipText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  chipTextActive: {
    color: PALETTE.arcadeOrange,
  },
  checkRow: {
    gap: 8,
  },
  checkboxHit: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 36,
  },
  checkboxBox: {
    width: 22,
    height: 22,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxBoxChecked: {
    borderColor: PALETTE.arcadeOrange,
    backgroundColor: PALETTE.arcadeOrange,
  },
  checkboxMark: {
    color: PALETTE.ink,
    fontWeight: '900',
    fontSize: 14,
  },
  checkboxLabel: {
    color: COLORS.textPrimary,
    fontSize: 14,
    flexShrink: 1,
  },
  tabsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  tabBtn: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: COLORS.borderSubtle,
    backgroundColor: COLORS.surface,
    justifyContent: 'center',
  },
  tabBtnActive: {
    borderColor: PALETTE.arcadeOrange,
    backgroundColor: '#312010',
  },
  tabText: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  tabTextActive: {
    color: PALETTE.arcadeOrange,
  },
  list: {
    gap: 12,
  },
  picCard: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
    padding: 14,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  thumb: {
    width: 96,
    height: 96,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
  },
  picBody: {
    flex: 1,
    minWidth: 240,
    gap: 6,
  },
  picTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  picTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  picMeta: {
    fontSize: 13,
    color: COLORS.textSecondary,
    lineHeight: 19,
  },
  bold: {
    color: COLORS.textPrimary,
    fontWeight: '700',
  },
  reasonText: {
    fontSize: 13,
    color: PALETTE.amberWindow,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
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
    maxWidth: 460,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 20,
    gap: 10,
  },
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 8,
  },
});
