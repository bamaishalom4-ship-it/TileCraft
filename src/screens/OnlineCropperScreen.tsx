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

/**
 * Flow A Step 2: Host picks and crops a square photo for the 2-player duel.
 * - Reuses TileCraft's 1:1 pan/zoom/rotate cropper math and grid preview.
 * - Enforces image-only MIME + 8 MB max + 1600px max compressed JPEG.
 * - Shows consent note before upload:
 *   "Your photo is shared with your friend for this game and deleted afterward."
 * - Fits 375×667 without scrolling and centers on 1280×800.
 */
export const OnlineCropperScreen: React.FC = () => {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const viewportSize = Math.max(
    180,
    Math.min(screenWidth - 44, Math.floor(screenHeight * 0.36), 270)
  );

  const session = useOnlineDuelStore((s) => s.session);
  const asset = useOnlineDuelStore((s) => s.pendingOnlinePhotoAsset);
  const busy = useOnlineDuelStore((s) => s.busy);
  const lastError = useOnlineDuelStore((s) => s.lastError);
  const setPendingOnlinePhotoAsset = useOnlineDuelStore(
    (s) => s.setPendingOnlinePhotoAsset
  );
  const uploadCroppedDuelPhoto = useOnlineDuelStore(
    (s) => s.uploadCroppedDuelPhoto
  );
  const leaveDuel = useOnlineDuelStore((s) => s.leaveDuel);
  const clearError = useOnlineDuelStore((s) => s.clearError);

  const navigate = useAppStore((s) => s.navigate);
  const selectTab = useAppStore((s) => s.selectTab);

  const [previewGrid, setPreviewGrid] = useState<GridSize>(3);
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

  const handleCancel = async () => {
    await leaveDuel();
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
    if (!asset || !session || uploading || busy) return;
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

      const res = await uploadCroppedDuelPhoto(cropped.uri);
      if (!res.ok) {
        setLocalError(res.message ?? 'Upload failed. Please try again.');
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
  const gridLines = Array.from({ length: previewGrid - 1 }, (_, i) => i + 1);

  return (
    <View style={styles.root} testID="online-cropper-screen">
      {/* Hidden real file input on Web for gesture-safe native picker & E2E uploads */}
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
          accessibilityLabel="Cancel online duel"
          style={styles.iconBtn}
        >
          <Ionicons name="close" size={20} color={COLORS.textPrimary} />
        </Pressable>
        <Text style={styles.headerTitle}>DUEL PHOTO</Text>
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
        /* Step A: Pick Photo Card */
        <View style={styles.pickCard}>
          <View style={styles.pickIconBox}>
            <Ionicons name="image-outline" size={38} color={COLORS.textPrimary} />
          </View>
          <Text style={styles.pickTitle}>PICK A DUEL PHOTO</Text>
          <Text style={styles.pickBody}>
            Both you and your friend will solve this same cropped photo across 3×3, 4×4, and 5×5.
          </Text>

          {errorText ? (
            <View style={styles.errorBanner} role="alert">
              <Text style={styles.errorText}>{errorText}</Text>
            </View>
          ) : null}

          <Pressable
            testID="online-choose-photo-btn"
            onPress={handlePickPhoto}
            accessibilityRole="button"
            accessibilityLabel="Choose photo for online duel"
            style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
          >
            <Ionicons name="images-outline" size={18} color={PALETTE.ink} />
            <Text style={styles.primaryBtnText}>CHOOSE PHOTO</Text>
          </Pressable>

          <Text style={styles.consentText}>
            Your photo is shared with your friend for this game and deleted afterward.
          </Text>
        </View>
      ) : (
        /* Step B: Square 1:1 Cropper + Consent + Upload */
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
                    { left: `${(line / previewGrid) * 100}%` },
                  ]}
                />
              ))}
              {gridLines.map((line) => (
                <View
                  key={`h-${line}`}
                  style={[
                    styles.horizontalLine,
                    { top: `${(line / previewGrid) * 100}%` },
                  ]}
                />
              ))}
            </View>
          </View>

          {/* Compact Zoom / Rotate / Preview Grid Row */}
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

          {/* Preview cut-lines toggle (all 3 sizes are played!) */}
          <View style={styles.previewRow}>
            <Text style={styles.previewLabel}>PREVIEW GRID:</Text>
            {([3, 4, 5] as GridSize[]).map((sz) => (
              <Pressable
                key={sz}
                onPress={() => setPreviewGrid(sz)}
                accessibilityRole="button"
                accessibilityLabel={`Preview ${sz} by ${sz} grid lines`}
                style={[
                  styles.previewChip,
                  previewGrid === sz && styles.previewChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.previewChipText,
                    previewGrid === sz && styles.previewChipTextActive,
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
                <Text style={styles.primaryBtnText}>UPLOAD & GET CODE</Text>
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
    fontSize: 18,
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
  pickCard: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 20,
    gap: 14,
  },
  pickIconBox: {
    width: 72,
    height: 72,
    borderRadius: 12,
    backgroundColor: COLORS.background,
    borderWidth: 2,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 22,
    letterSpacing: 1,
  },
  pickBody: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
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
    backgroundColor: 'rgba(244, 243, 239, 0.7)',
  },
  horizontalLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1.5,
    backgroundColor: 'rgba(244, 243, 239, 0.7)',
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
    fontSize: 13,
    marginRight: 4,
  },
  previewChip: {
    flex: 1,
    height: 36,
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
    paddingTop: 4,
  },
  consentText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 16,
    textAlign: 'center',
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
