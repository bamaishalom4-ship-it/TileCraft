import React, { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { GridSize } from '../types/puzzle';
import { useAppStore } from '../store/useAppStore';
import { useOnlineDuelStore } from '../store/useOnlineDuelStore';
import {
  clampCropOffsets,
  computeSquareCropRegion,
} from '../utils/imageCropUtils';
import {
  cropAndCompressDuelImage,
  DUEL_PHOTO_MAX_BYTES,
  pickImageFromGallery,
} from '../services/imageService';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

const ZOOM_MIN = 1.0;
const ZOOM_MAX = 3.0;
const ZOOM_STEP = 0.25;
const ALLOWED_WEB_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

const SIZE_OPTIONS: Array<{
  size: GridSize;
  label: string;
  tiles: string;
  sub: string;
}> = [
  { size: 3, label: '3×3', tiles: '8 tiles', sub: 'Quick sprint' },
  { size: 4, label: '4×4', tiles: '15 tiles', sub: 'Classic duel' },
  { size: 5, label: '5×5', tiles: '24 tiles', sub: 'Free online' },
];

/**
 * Flow A Steps 1 & 2:
 * - Step 1: Creator picks ONE puzzle size (3×3, 4×4, or 5×5 — 5×5 available online
 *   without affecting solo unlock state) and selects a photo.
 * - Step 2: Interactive 1:1 square cropper showing live grid cut-lines for the chosen
 *   size, consent line, and orange UPLOAD & GET CODE CTA.
 * Fits 375×667 without scrolling and centers on desktop.
 */
export const OnlineCropperScreen: React.FC = () => {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const viewportSize = Math.max(
    180,
    Math.min(screenWidth - 44, Math.floor(screenHeight * 0.36), 270)
  );

  const selectedGridSize = useOnlineDuelStore((s) => s.selectedGridSize);
  const setSelectedGridSize = useOnlineDuelStore((s) => s.setSelectedGridSize);
  const asset = useOnlineDuelStore((s) => s.pendingOnlinePhotoAsset);
  const busy = useOnlineDuelStore((s) => s.busy);
  const lastError = useOnlineDuelStore((s) => s.lastError);
  const setPendingOnlinePhotoAsset = useOnlineDuelStore(
    (s) => s.setPendingOnlinePhotoAsset
  );
  const createAndUploadDuel = useOnlineDuelStore((s) => s.createAndUploadDuel);
  const resetDuelSession = useOnlineDuelStore((s) => s.resetDuelSession);
  const clearError = useOnlineDuelStore((s) => s.clearError);

  const navigate = useAppStore((s) => s.navigate);
  const selectTab = useAppStore((s) => s.selectTab);
  const openLegalPage = useAppStore((s) => s.openLegalPage);

  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [localError, setLocalError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const offsetRef = useRef({ x: 0, y: 0 });
  const dragStartOffsetRef = useRef({ x: 0, y: 0 });
  const zoomRef = useRef(1);
  zoomRef.current = zoom;
  const webFileInputRef = useRef<HTMLInputElement | null>(null);

  const imageWidth = asset?.width ?? 1000;
  const imageHeight = asset?.height ?? 1000;

  const layout = useMemo(
    () =>
      clampCropOffsets({
        imageWidth,
        imageHeight,
        viewportSize,
        zoom,
        offsetX: offset.x,
        offsetY: offset.y,
      }),
    [imageWidth, imageHeight, viewportSize, zoom, offset.x, offset.y]
  );

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          dragStartOffsetRef.current = { ...offsetRef.current };
        },
        onPanResponderMove: (_evt, gestureState) => {
          const next = clampCropOffsets({
            imageWidth,
            imageHeight,
            viewportSize,
            zoom: zoomRef.current,
            offsetX: dragStartOffsetRef.current.x + gestureState.dx,
            offsetY: dragStartOffsetRef.current.y + gestureState.dy,
          });
          offsetRef.current = { x: next.offsetX, y: next.offsetY };
          setOffset({ x: next.offsetX, y: next.offsetY });
        },
      }),
    [imageWidth, imageHeight, viewportSize]
  );

  const handleCancel = () => {
    resetDuelSession();
    selectTab('more');
  };

  const resetCrop = () => {
    setZoom(1);
    setRotation(0);
    offsetRef.current = { x: 0, y: 0 };
    setOffset({ x: 0, y: 0 });
  };

  const handleWebFileSelected = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setLocalError(null);
    clearError();

    if (!ALLOWED_WEB_MIME.has(file.type.toLowerCase())) {
      setLocalError('Only JPEG, PNG, and WebP image files are supported.');
      return;
    }
    if (file.size > DUEL_PHOTO_MAX_BYTES) {
      setLocalError('Photo is too large. Please choose an image under 8 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      const img = new window.Image();
      img.onload = () => {
        resetCrop();
        setPendingOnlinePhotoAsset({
          uri: dataUrl,
          width: img.naturalWidth || 1000,
          height: img.naturalHeight || 1000,
        });
      };
      img.onerror = () => {
        setLocalError('Could not load that image. Please try another photo.');
      };
      img.src = dataUrl;
    };
    reader.onerror = () => {
      setLocalError('Could not read the selected file.');
    };
    reader.readAsDataURL(file);
    event.target.value = '';
  };

  const handlePickPhoto = async () => {
    setLocalError(null);
    clearError();
    if (Platform.OS === 'web') {
      webFileInputRef.current?.click();
      return;
    }
    const picked = await pickImageFromGallery();
    if (picked.status === 'denied') {
      setLocalError('Photo library permission is needed to pick a duel photo.');
      return;
    }
    if (picked.status === 'picked' && picked.asset) {
      resetCrop();
      setPendingOnlinePhotoAsset(picked.asset);
    }
  };

  const adjustZoom = (delta: number) => {
    const nextZoom = Math.max(
      ZOOM_MIN,
      Math.min(ZOOM_MAX, Number((zoom + delta).toFixed(2)))
    );
    const clamped = clampCropOffsets({
      imageWidth,
      imageHeight,
      viewportSize,
      zoom: nextZoom,
      offsetX: offset.x,
      offsetY: offset.y,
    });
    setZoom(nextZoom);
    offsetRef.current = { x: clamped.offsetX, y: clamped.offsetY };
    setOffset({ x: clamped.offsetX, y: clamped.offsetY });
  };

  const handleUploadAndGetCode = async () => {
    if (!asset || uploading || busy) return;
    setUploading(true);
    setLocalError(null);
    clearError();
    try {
      const cropRect = computeSquareCropRegion({
        imageWidth,
        imageHeight,
        viewportSize,
        zoom,
        offsetX: offset.x,
        offsetY: offset.y,
      });

      const cropped = await cropAndCompressDuelImage(
        asset.uri,
        cropRect,
        rotation
      );

      const res = await createAndUploadDuel(selectedGridSize, cropped.uri);
      if (!res.ok) {
        setLocalError(res.message ?? 'Upload failed. Please retry.');
        return;
      }
      navigate('online-lobby');
    } catch {
      setLocalError('Could not crop or upload this photo. Please try again.');
    } finally {
      setUploading(false);
    }
  };

  const errorText = localError ?? lastError?.message ?? null;
  const gridLines = Array.from({ length: selectedGridSize - 1 }, (_, i) => i + 1);

  return (
    <View style={styles.root} testID="online-cropper-screen">
      {Platform.OS === 'web'
        ? React.createElement('input', {
            ref: webFileInputRef,
            type: 'file',
            accept: 'image/jpeg,image/png,image/webp',
            'data-testid': 'online-photo-file-input',
            onChange: handleWebFileSelected,
            style: { display: 'none' },
          })
        : null}

      {/* Top Bar */}
      <View style={styles.topBar}>
        <Pressable
          testID="online-cropper-cancel"
          onPress={handleCancel}
          accessibilityRole="button"
          accessibilityLabel="Cancel online duel setup"
          style={styles.iconBtn}
        >
          <Ionicons name="close" size={20} color={COLORS.textPrimary} />
        </Pressable>
        <Text style={styles.headerTitle}>
          {asset ? `${selectedGridSize}×${selectedGridSize} DUEL PHOTO` : 'NEW DUEL'}
        </Text>
        {asset ? (
          <Pressable
            onPress={handlePickPhoto}
            accessibilityRole="button"
            accessibilityLabel="Choose a different photo"
            style={styles.changePill}
          >
            <Text style={styles.changeText}>CHANGE</Text>
          </Pressable>
        ) : (
          <View style={styles.topSpacer} />
        )}
      </View>

      {!asset ? (
        /* Step 1: Choose ONE puzzle size (3x3, 4x4, 5x5) + Pick Photo */
        <View style={styles.setupCard} testID="online-size-picker">
          <View style={styles.setupHeader}>
            <Text style={styles.sectionHeading}>1. CHOOSE PUZZLE SIZE</Text>
            <Text style={styles.setupSub}>
              Both players race head-to-head on this exact size. First to finish wins.
            </Text>
          </View>

          <View
            style={styles.sizeCardsRow}
            role="radiogroup"
            accessibilityRole="radiogroup"
            aria-label="Choose online duel board size"
          >
            {SIZE_OPTIONS.map((opt) => {
              const active = selectedGridSize === opt.size;
              return (
                <Pressable
                  key={opt.size}
                  testID={`online-size-${opt.size}`}
                  onPress={() => setSelectedGridSize(opt.size)}
                  role="radio"
                  accessibilityRole="radio"
                  aria-checked={active}
                  accessibilityState={{ selected: active, checked: active }}
                  accessibilityLabel={`${opt.label} puzzle, ${opt.tiles}, ${opt.sub}`}
                  style={({ pressed }) => [
                    styles.sizeCard,
                    active && styles.sizeCardActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.sizeCardLabel,
                      active && styles.sizeCardLabelActive,
                    ]}
                  >
                    {opt.label}
                  </Text>
                  <Text
                    style={[
                      styles.sizeCardTiles,
                      active && styles.sizeCardTilesActive,
                    ]}
                  >
                    {opt.tiles}
                  </Text>
                  <Text
                    style={[
                      styles.sizeCardSub,
                      active && styles.sizeCardSubActive,
                    ]}
                  >
                    {opt.sub}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.divider} />

          <View style={styles.setupHeader}>
            <Text style={styles.sectionHeading}>2. PICK A PHOTO</Text>
            <Text style={styles.setupSub}>
              Crop any photo square (max 8 MB). Both players get the same shuffle.
            </Text>
          </View>

          {errorText ? (
            <View style={styles.errorBanner} role="alert">
              <Text style={styles.errorText}>{errorText}</Text>
            </View>
          ) : null}

          <Pressable
            testID="online-choose-photo-btn"
            onPress={handlePickPhoto}
            accessibilityRole="button"
            accessibilityLabel={`Choose photo for ${selectedGridSize} by ${selectedGridSize} duel`}
            style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
          >
            <Ionicons name="images-outline" size={18} color={PALETTE.ink} />
            <Text style={styles.primaryBtnText}>CHOOSE PHOTO</Text>
          </Pressable>

          <Text testID="online-photo-consent" style={styles.consentText}>
            Your photo is shared with your friend for this game and deleted afterward.
          </Text>
          <View style={styles.legalLinksRow}>
            <Pressable
              testID="online-privacy-link"
              onPress={() => openLegalPage('privacy')}
              accessibilityRole="link"
            >
              <Text style={styles.legalLinkText}>Privacy Policy</Text>
            </Pressable>
            <Text style={styles.legalSep}>·</Text>
            <Pressable
              testID="online-terms-link"
              onPress={() => openLegalPage('terms')}
              accessibilityRole="link"
            >
              <Text style={styles.legalLinkText}>Terms of Use</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        /* Step 2: Square 1:1 Cropper with chosen size grid lines + Upload */
        <View style={styles.cropBody}>
          <View
            style={[
              styles.cropViewport,
              { width: viewportSize, height: viewportSize },
            ]}
            {...panResponder.panHandlers}
          >
            <Image
              source={{ uri: asset.uri }}
              resizeMode="cover"
              style={{
                width: layout.renderedWidth,
                height: layout.renderedHeight,
                transform: [
                  { translateX: layout.offsetX },
                  { translateY: layout.offsetY },
                  { rotate: `${rotation}deg` },
                ],
              }}
            />
            <View style={StyleSheet.absoluteFill} pointerEvents="none">
              {gridLines.map((line) => (
                <View
                  key={`v-${line}`}
                  style={[
                    styles.verticalLine,
                    { left: `${(line / selectedGridSize) * 100}%` },
                  ]}
                />
              ))}
              {gridLines.map((line) => (
                <View
                  key={`h-${line}`}
                  style={[
                    styles.horizontalLine,
                    { top: `${(line / selectedGridSize) * 100}%` },
                  ]}
                />
              ))}
            </View>
          </View>

          {/* Zoom & Rotate */}
          <View style={styles.toolsRow}>
            <Pressable
              onPress={() => adjustZoom(-ZOOM_STEP)}
              disabled={zoom <= ZOOM_MIN}
              accessibilityRole="button"
              accessibilityLabel="Zoom out"
              style={[styles.toolBtn, zoom <= ZOOM_MIN && styles.disabled]}
            >
              <Ionicons name="remove" size={18} color={COLORS.textPrimary} />
            </Pressable>
            <View style={styles.zoomReadout}>
              <Text style={styles.zoomText}>{zoom.toFixed(1)}×</Text>
            </View>
            <Pressable
              onPress={() => adjustZoom(ZOOM_STEP)}
              disabled={zoom >= ZOOM_MAX}
              accessibilityRole="button"
              accessibilityLabel="Zoom in"
              style={[styles.toolBtn, zoom >= ZOOM_MAX && styles.disabled]}
            >
              <Ionicons name="add" size={18} color={COLORS.textPrimary} />
            </Pressable>
            <Pressable
              onPress={() =>
                setRotation((prev) => (((prev + 90) % 360) as 0 | 90 | 180 | 270))
              }
              accessibilityRole="button"
              accessibilityLabel="Rotate photo 90 degrees"
              style={styles.rotateBtn}
            >
              <Ionicons name="refresh-outline" size={16} color={COLORS.textPrimary} />
              <Text style={styles.rotateText}>ROTATE</Text>
            </Pressable>
          </View>

          {/* Quick Size Switcher */}
          <View style={styles.previewRow}>
            <Text style={styles.previewLabel}>SIZE:</Text>
            {([3, 4, 5] as GridSize[]).map((sz) => (
              <Pressable
                key={sz}
                testID={`online-crop-size-${sz}`}
                onPress={() => setSelectedGridSize(sz)}
                accessibilityRole="button"
                accessibilityLabel={`Select ${sz} by ${sz} size`}
                style={[
                  styles.previewChip,
                  selectedGridSize === sz && styles.previewChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.previewChipText,
                    selectedGridSize === sz && styles.previewChipTextActive,
                  ]}
                >
                  {sz}×{sz}
                </Text>
              </Pressable>
            ))}
          </View>

          {errorText ? (
            <View style={styles.errorBanner} role="alert">
              <Text style={styles.errorText}>{errorText}</Text>
            </View>
          ) : null}

          <View style={styles.footerBar}>
            <Text testID="online-photo-consent" style={styles.consentText}>
              Your photo is shared with your friend for this game and deleted afterward.
            </Text>
            <View style={styles.legalLinksRow}>
              <Pressable
                testID="online-crop-privacy-link"
                onPress={() => openLegalPage('privacy')}
                accessibilityRole="link"
              >
                <Text style={styles.legalLinkText}>Privacy Policy</Text>
              </Pressable>
              <Text style={styles.legalSep}>·</Text>
              <Pressable
                testID="online-crop-terms-link"
                onPress={() => openLegalPage('terms')}
                accessibilityRole="link"
              >
                <Text style={styles.legalLinkText}>Terms of Use</Text>
              </Pressable>
            </View>
            <Pressable
              testID="online-upload-photo-btn"
              onPress={handleUploadAndGetCode}
              disabled={uploading || busy}
              accessibilityRole="button"
              accessibilityLabel="Upload photo and get friend code"
              style={({ pressed }) => [
                styles.primaryBtn,
                (uploading || busy) && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              {uploading || busy ? (
                <ActivityIndicator color={PALETTE.ink} />
              ) : (
                <Text style={styles.primaryBtnText}>
                  {errorText ? 'RETRY UPLOAD' : 'UPLOAD & GET CODE'}
                </Text>
              )}
            </Pressable>
          </View>
        </View>
      )}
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
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 17,
    letterSpacing: 1.2,
  },
  changePill: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  changeText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 14,
  },
  topSpacer: {
    width: 44,
  },
  setupCard: {
    flex: 1,
    justifyContent: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 16,
    gap: 14,
  },
  setupHeader: {
    gap: 4,
  },
  sectionHeading: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 18,
    letterSpacing: 0.8,
  },
  setupSub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  sizeCardsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  sizeCard: {
    flex: 1,
    minHeight: 102,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 2,
    borderColor: COLORS.border,
    paddingVertical: 12,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  sizeCardActive: {
    backgroundColor: PALETTE.cream,
    borderColor: PALETTE.ink,
  },
  sizeCardLabel: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 20,
  },
  sizeCardLabelActive: {
    color: PALETTE.ink,
  },
  sizeCardTiles: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 14,
  },
  sizeCardTilesActive: {
    color: PALETTE.ink,
  },
  sizeCardSub: {
    color: COLORS.textMuted,
    fontSize: 11,
    textAlign: 'center',
  },
  sizeCardSubActive: {
    color: '#3A3222',
    fontWeight: '700',
  },
  divider: {
    height: 1,
    backgroundColor: COLORS.borderSubtle,
  },
  cropBody: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cropViewport: {
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 2,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  verticalLine: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 1.5,
    backgroundColor: 'rgba(244, 243, 239, 0.72)',
  },
  horizontalLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1.5,
    backgroundColor: 'rgba(244, 243, 239, 0.72)',
  },
  toolsRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  toolBtn: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomReadout: {
    height: 44,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '800',
  },
  rotateBtn: {
    flex: 1,
    height: 44,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  rotateText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 15,
  },
  previewRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  previewLabel: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 14,
    marginRight: 4,
  },
  previewChip: {
    flex: 1,
    height: 38,
    borderRadius: 6,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewChipActive: {
    backgroundColor: PALETTE.cream,
    borderColor: PALETTE.ink,
  },
  previewChipText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 15,
  },
  previewChipTextActive: {
    color: PALETTE.ink,
  },
  errorBanner: {
    width: '100%',
    backgroundColor: '#2E1E1D',
    borderWidth: 1.5,
    borderColor: PALETTE.brickRed,
    borderRadius: 6,
    padding: 8,
  },
  errorText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    textAlign: 'center',
  },
  footerBar: {
    width: '100%',
    gap: 8,
    paddingTop: 2,
  },
  consentText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 16,
    textAlign: 'center',
  },
  legalLinksRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  legalLinkText: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  legalSep: {
    color: COLORS.textMuted,
    fontSize: 11,
  },
  primaryBtn: {
    width: '100%',
    height: 52,
    borderRadius: 8,
    backgroundColor: PALETTE.arcadeOrange,
    borderWidth: 2,
    borderColor: PALETTE.ink,
    borderBottomWidth: 5,
    borderBottomColor: PALETTE.arcadeOrangeDeep,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 20,
    letterSpacing: 1.2,
  },
  disabled: {
    opacity: 0.5,
  },
  pressed: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },
});
