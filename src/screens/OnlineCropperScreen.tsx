import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { GridSize } from '../types/puzzle';
import type { MarketplacePuzzle } from '../types/marketplace';
import { useAppStore } from '../store/useAppStore';
import { useOnlineDuelStore } from '../store/useOnlineDuelStore';
import { useSponsorsStore } from '../store/useSponsorsStore';
import { useCommunityPicksStore } from '../store/useCommunityPicksStore';
import { fetchCommunityPicksFast } from '../services/marketplaceService';
import { findActiveSponsorById } from '../utils/sponsorUtils';
import { getCommunityThumbnailCandidates } from '../utils/thumbnailUrl';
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

interface DuelCommunityThumbProps {
  imageUrl: string;
  thumbnailUrl?: string | null;
  resolvedUrl?: string | null;
  alt: string;
  eager: boolean;
  onResolved?: (url: string) => void;
}

const DuelCommunityThumb: React.FC<DuelCommunityThumbProps> = ({
  imageUrl,
  thumbnailUrl,
  resolvedUrl,
  alt,
  eager,
  onResolved,
}) => {
  const initialResolvedRef = useRef(resolvedUrl);
  const candidates = useMemo(() => {
    const pre = initialResolvedRef.current?.trim();
    if (pre) {
      return pre === imageUrl ? [pre] : [pre, imageUrl];
    }
    return getCommunityThumbnailCandidates(imageUrl, thumbnailUrl);
  }, [imageUrl, thumbnailUrl]);

  const [idx, setIdx] = useState(0);
  const [loaded, setLoaded] = useState(Boolean(initialResolvedRef.current));

  useEffect(() => {
    setIdx(0);
    setLoaded(Boolean(initialResolvedRef.current));
  }, [imageUrl, thumbnailUrl]);

  const activeUri = candidates[idx] ?? imageUrl;

  const handleErr = () => {
    if (idx + 1 < candidates.length) {
      setIdx((cur) => cur + 1);
    }
  };

  if (Platform.OS === 'web') {
    return (
      <View style={styles.communityThumb}>
        {!loaded ? (
          <View
            style={styles.communityThumbPlaceholder}
            {...({ className: 'tilecraft-shimmer' } as unknown as object)}
          />
        ) : null}
        {React.createElement('img', {
          ref: (el: HTMLImageElement | null) => {
            if (el && el.complete && el.naturalWidth > 0 && !loaded) {
              setLoaded(true);
            }
          },
          src: activeUri,
          alt,
          width: 160,
          height: 160,
          loading: eager ? 'eager' : 'lazy',
          decoding: 'async',
          fetchPriority: eager ? 'high' : 'low',
          draggable: false,
          onLoad: (e: Event) => {
            const img = e.currentTarget as HTMLImageElement | null;
            if (img && img.naturalWidth === 0) {
              handleErr();
              return;
            }
            setLoaded(true);
            onResolved?.(activeUri);
          },
          onError: handleErr,
          style: {
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
            opacity: loaded ? 1 : 0,
            transition: 'opacity 140ms ease',
            userSelect: 'none',
            pointerEvents: 'none',
          },
        })}
      </View>
    );
  }

  return (
    <View style={styles.communityThumb}>
      {!loaded ? <View style={styles.communityThumbPlaceholder} /> : null}
      <Image
        source={{ uri: activeUri }}
        resizeMode="cover"
        onLoad={() => {
          setLoaded(true);
          onResolved?.(activeUri);
        }}
        onError={handleErr}
        style={styles.communityThumb}
      />
    </View>
  );
};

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
  const openRaceConflict = useOnlineDuelStore((s) => s.openRaceConflict);
  const setPendingOnlinePhotoAsset = useOnlineDuelStore(
    (s) => s.setPendingOnlinePhotoAsset
  );
  const createAndUploadDuel = useOnlineDuelStore((s) => s.createAndUploadDuel);
  const createCommunityPhotoDuel = useOnlineDuelStore(
    (s) => s.createCommunityPhotoDuel
  );
  const resumeMyOpenRace = useOnlineDuelStore((s) => s.resumeMyOpenRace);
  const cancelMyOpenRace = useOnlineDuelStore((s) => s.cancelMyOpenRace);
  const clearOpenRaceConflict = useOnlineDuelStore((s) => s.clearOpenRaceConflict);
  const boardRoomEnabled = useOnlineDuelStore((s) => s.boardRoomEnabled);
  const loadBoardRoomStatus = useOnlineDuelStore((s) => s.loadBoardRoomStatus);
  const resetDuelSession = useOnlineDuelStore((s) => s.resetDuelSession);
  const clearError = useOnlineDuelStore((s) => s.clearError);

  const navigate = useAppStore((s) => s.navigate);
  const selectTab = useAppStore((s) => s.selectTab);
  const openLegalPage = useAppStore((s) => s.openLegalPage);
  const sponsors = useSponsorsStore((s) => s.sponsors);
  const loadSponsors = useSponsorsStore((s) => s.loadSponsors);
  const cachedCommunityItems = useCommunityPicksStore((s) => s.items);
  const resolvedThumbUrls = useCommunityPicksStore((s) => s.resolvedThumbUrls);
  const markThumbLoaded = useCommunityPicksStore((s) => s.markThumbLoaded);

  const [photoSource, setPhotoSource] = useState<'my_photo' | 'community'>('my_photo');
  const [postToBoard, setPostToBoard] = useState(true);
  const [communityPuzzles, setCommunityPuzzles] = useState<MarketplacePuzzle[]>(
    () => cachedCommunityItems
  );
  const [loadingCommunity, setLoadingCommunity] = useState(false);
  const [communityError, setCommunityError] = useState<string | null>(null);
  const [selectedCommunityId, setSelectedCommunityId] = useState<string | null>(
    () => cachedCommunityItems[0]?.id ?? null
  );

  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [localError, setLocalError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [conflictBusy, setConflictBusy] = useState(false);

  const handleGoToMyOpenRace = async () => {
    if (!openRaceConflict || conflictBusy || busy) return;
    setConflictBusy(true);
    setLocalError(null);
    try {
      const res = await resumeMyOpenRace(openRaceConflict.sessionId);
      if (!res.ok || !res.session) {
        setLocalError(res.message ?? 'Your open race has already ended or expired.');
        clearOpenRaceConflict();
        return;
      }
      const snap = res.session;
      const nowServer = Date.now() + useOnlineDuelStore.getState().serverOffsetMs;
      const playStartMs = snap.race.playStartsAt
        ? new Date(snap.race.playStartsAt).getTime()
        : Infinity;
      if (snap.status === 'playing' || nowServer >= playStartMs) {
        navigate('online-play');
      } else {
        navigate('online-lobby');
      }
    } finally {
      setConflictBusy(false);
    }
  };

  const handleConfirmCancelOpenRace = async () => {
    if (!openRaceConflict || conflictBusy) return;
    setConflictBusy(true);
    try {
      await cancelMyOpenRace(openRaceConflict.sessionId);
      setCancelConfirmOpen(false);
      setLocalError(null);
      clearError();
    } finally {
      setConflictBusy(false);
    }
  };

  const renderConflictCard = () => {
    if (!openRaceConflict) return null;
    return (
      <View
        testID="open-race-conflict-card"
        style={styles.conflictCard}
        role="alert"
        accessibilityLiveRegion="assertive"
      >
        <Text style={styles.conflictText}>{openRaceConflict.message}</Text>
        <View style={styles.conflictActionsRow}>
          <Pressable
            testID="open-race-go-btn"
            onPress={handleGoToMyOpenRace}
            disabled={conflictBusy || busy}
            accessibilityRole="button"
            accessibilityLabel="Go to my race"
            style={({ pressed }) => [
              styles.conflictGoBtn,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.conflictGoBtnText}>
              {conflictBusy ? 'Opening…' : 'Go to my race'}
            </Text>
          </Pressable>
          <Pressable
            testID="open-race-cancel-btn"
            onPress={() => setCancelConfirmOpen(true)}
            disabled={conflictBusy || busy}
            accessibilityRole="button"
            accessibilityLabel="Cancel my race"
            style={({ pressed }) => [
              styles.conflictCancelBtn,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.conflictCancelBtnText}>Cancel my race</Text>
          </Pressable>
        </View>
      </View>
    );
  };

  useEffect(() => {
    loadSponsors().catch(() => {});
    loadBoardRoomStatus().catch(() => {});
  }, [loadSponsors, loadBoardRoomStatus]);

  // Prefetch published community photos as soon as NEW DUEL opens so switching to
  // "Community photos" is instant (and hydrate immediately from CommunityPicks cache).
  useEffect(() => {
    let active = true;
    const hasCached = cachedCommunityItems.length > 0;
    if (!hasCached) {
      setLoadingCommunity(true);
    }
    setCommunityError(null);
    fetchCommunityPicksFast(48)
      .then((res) => {
        if (!active) return;
        if (res.status === 'ready') {
          setCommunityPuzzles(res.puzzles);
          setSelectedCommunityId((prev) =>
            prev && res.puzzles.some((p) => p.id === prev)
              ? prev
              : res.puzzles[0]?.id ?? null
          );
        } else if (res.status === 'empty') {
          if (!hasCached) {
            setCommunityPuzzles([]);
            setSelectedCommunityId(null);
          }
        } else if (!hasCached) {
          setCommunityPuzzles([]);
          setCommunityError(res.errorMessage ?? 'Could not load community photos.');
        }
      })
      .catch(() => {
        if (active && !hasCached) {
          setCommunityError('Could not load community photos.');
        }
      })
      .finally(() => {
        if (active) setLoadingCommunity(false);
      });
    return () => {
      active = false;
    };
  }, [cachedCommunityItems.length]);

  const selectedCommunityPuzzle = useMemo(
    () => communityPuzzles.find((p) => p.id === selectedCommunityId) ?? null,
    [communityPuzzles, selectedCommunityId]
  );

  const handleStartCommunityDuel = async () => {
    if (!selectedCommunityPuzzle || uploading || busy) return;
    setUploading(true);
    setLocalError(null);
    clearError();
    try {
      const res = await createCommunityPhotoDuel(
        selectedGridSize,
        {
          id: selectedCommunityPuzzle.id,
          imageUrl: selectedCommunityPuzzle.imageUrl,
          sponsorId: selectedCommunityPuzzle.sponsorId ?? null,
        },
        boardRoomEnabled && postToBoard
      );
      if (!res.ok) {
        setLocalError(res.message ?? 'Could not start duel with this community photo.');
        return;
      }
      navigate('online-lobby');
    } finally {
      setUploading(false);
    }
  };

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

      const res = await createAndUploadDuel(
        selectedGridSize,
        cropped.uri,
        boardRoomEnabled && postToBoard
      );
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
        <ScrollView
          style={styles.setupScroll}
          contentContainerStyle={styles.setupScrollContent}
          showsVerticalScrollIndicator={false}
        >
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
              {photoSource === 'my_photo'
                ? 'Crop any photo square (max 8 MB). Both players get the same shuffle.'
                : 'Race on any published community photo. Both players load the same image.'}
            </Text>
          </View>

          <View
            style={styles.sourceSwitchRow}
            role="tablist"
            aria-label="Duel photo source"
          >
            <Pressable
              testID="online-source-my-photo"
              onPress={() => {
                setPhotoSource('my_photo');
                setLocalError(null);
              }}
              role="tab"
              aria-selected={photoSource === 'my_photo'}
              style={[
                styles.sourceTab,
                photoSource === 'my_photo' && styles.sourceTabActive,
              ]}
            >
              <Ionicons
                name="images-outline"
                size={15}
                color={
                  photoSource === 'my_photo'
                    ? COLORS.textPrimary
                    : COLORS.textSecondary
                }
              />
              <Text
                style={[
                  styles.sourceTabText,
                  photoSource === 'my_photo' && styles.sourceTabTextActive,
                ]}
              >
                My photo
              </Text>
            </Pressable>
            <Pressable
              testID="online-source-community"
              onPress={() => {
                setPhotoSource('community');
                setLocalError(null);
              }}
              role="tab"
              aria-selected={photoSource === 'community'}
              style={[
                styles.sourceTab,
                photoSource === 'community' && styles.sourceTabActive,
              ]}
            >
              <Ionicons
                name="grid-outline"
                size={15}
                color={
                  photoSource === 'community'
                    ? COLORS.textPrimary
                    : COLORS.textSecondary
                }
              />
              <Text
                style={[
                  styles.sourceTabText,
                  photoSource === 'community' && styles.sourceTabTextActive,
                ]}
              >
                Community photos
              </Text>
            </Pressable>
          </View>

          {openRaceConflict ? (
            renderConflictCard()
          ) : errorText ? (
            <View style={styles.errorBanner} role="alert">
              <Text style={styles.errorText}>{errorText}</Text>
            </View>
          ) : null}

          {boardRoomEnabled ? (
            <Pressable
              testID="online-board-room-toggle"
              onPress={() => setPostToBoard((prev) => !prev)}
              accessibilityRole="switch"
              accessibilityState={{ checked: postToBoard }}
              accessibilityLabel="Also post to the Board Room"
              style={styles.boardToggleRow}
            >
              <View style={styles.boardToggleCopy}>
                <Text style={styles.boardToggleTitle}>
                  Also post to the Board Room
                </Text>
                <Text style={styles.boardToggleHelp}>
                  Let players on the Boards tab ask to join. You approve before racing.
                </Text>
              </View>
              <View
                style={[
                  styles.toggleTrack,
                  postToBoard && styles.toggleTrackOn,
                ]}
              >
                <View
                  style={[
                    styles.toggleThumb,
                    postToBoard && styles.toggleThumbOn,
                  ]}
                />
              </View>
            </Pressable>
          ) : null}

          {photoSource === 'my_photo' ? (
            <>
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
            </>
          ) : (
            <View style={styles.communityPickerWrap} testID="online-community-picker">
              {loadingCommunity ? (
                <View style={styles.communityStateBox}>
                  <ActivityIndicator color={PALETTE.arcadeOrange} />
                  <Text style={styles.communityStateText}>Loading community photos…</Text>
                </View>
              ) : communityError ? (
                <View style={styles.errorBanner} role="alert">
                  <Text style={styles.errorText}>{communityError}</Text>
                </View>
              ) : communityPuzzles.length === 0 ? (
                <View style={styles.communityStateBox}>
                  <Text style={styles.communityStateText}>
                    No published community photos available yet.
                  </Text>
                </View>
              ) : (
                <>
                  <ScrollView
                    style={styles.communityScroll}
                    contentContainerStyle={styles.communityGrid}
                    showsVerticalScrollIndicator={false}
                  >
                    {communityPuzzles.map((item, itemIdx) => {
                      const active = selectedCommunityId === item.id;
                      const linkedSponsor = findActiveSponsorById(
                        sponsors,
                        item.sponsorId
                      );
                      return (
                        <Pressable
                          key={item.id}
                          testID={`online-community-photo-${item.id}`}
                          onPress={() => setSelectedCommunityId(item.id)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          accessibilityLabel={`${item.title}${linkedSponsor ? `, sponsored by ${linkedSponsor.name}` : ''}`}
                          style={({ pressed }) => [
                            styles.communityCard,
                            active && styles.communityCardActive,
                            pressed && styles.pressed,
                          ]}
                        >
                          <View style={styles.communityThumbWrap}>
                            <DuelCommunityThumb
                              imageUrl={item.imageUrl}
                              thumbnailUrl={item.thumbnailUrl}
                              resolvedUrl={resolvedThumbUrls[item.id] ?? null}
                              alt={item.title}
                              eager={itemIdx < 6}
                              onResolved={(url) => markThumbLoaded(item.id, url)}
                            />
                            {linkedSponsor ? (
                              <View
                                style={styles.communitySponsorBadge}
                                testID={`online-community-sponsored-${item.id}`}
                              >
                                <Text style={styles.communitySponsorBadgeText}>
                                  SPONSORED
                                </Text>
                              </View>
                            ) : null}
                          </View>
                          <Text
                            style={[
                              styles.communityCardTitle,
                              active && styles.communityCardTitleActive,
                            ]}
                            numberOfLines={1}
                          >
                            {item.title}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>

                  <Pressable
                    testID="online-start-community-duel-btn"
                    onPress={handleStartCommunityDuel}
                    disabled={!selectedCommunityPuzzle || uploading || busy}
                    accessibilityRole="button"
                    accessibilityLabel={`Start ${selectedGridSize} by ${selectedGridSize} duel with selected community photo`}
                    style={({ pressed }) => [
                      styles.primaryBtn,
                      (!selectedCommunityPuzzle || uploading || busy) &&
                        styles.disabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    {uploading || busy ? (
                      <ActivityIndicator color={PALETTE.ink} />
                    ) : (
                      <>
                        <Ionicons name="flash-outline" size={18} color={PALETTE.ink} />
                        <Text style={styles.primaryBtnText}>GET INVITE CODE</Text>
                      </>
                    )}
                  </Pressable>
                </>
              )}
            </View>
          )}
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
        </ScrollView>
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

          {openRaceConflict ? (
            renderConflictCard()
          ) : errorText ? (
            <View style={styles.errorBanner} role="alert">
              <Text style={styles.errorText}>{errorText}</Text>
            </View>
          ) : null}

          {boardRoomEnabled ? (
            <Pressable
              testID="online-board-room-toggle"
              onPress={() => setPostToBoard((prev) => !prev)}
              accessibilityRole="switch"
              accessibilityState={{ checked: postToBoard }}
              accessibilityLabel="Also post to the Board Room"
              style={styles.boardToggleRow}
            >
              <View style={styles.boardToggleCopy}>
                <Text style={styles.boardToggleTitle}>
                  Also post to the Board Room
                </Text>
                <Text style={styles.boardToggleHelp}>
                  Let players on the Boards tab ask to join. You approve before racing.
                </Text>
              </View>
              <View
                style={[
                  styles.toggleTrack,
                  postToBoard && styles.toggleTrackOn,
                ]}
              >
                <View
                  style={[
                    styles.toggleThumb,
                    postToBoard && styles.toggleThumbOn,
                  ]}
                />
              </View>
            </Pressable>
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

      {/* Fix C: Confirmation modal for cancelling existing open race */}
      <Modal
        visible={cancelConfirmOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setCancelConfirmOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            testID="open-race-cancel-confirm-modal"
            style={styles.modalCard}
          >
            <Text style={styles.modalTitle}>CANCEL MY RACE?</Text>
            <Text style={styles.modalBody}>
              This will end your open race and remove it from the Board Room. No coins or stats are affected.
            </Text>
            <View style={styles.modalActionsRow}>
              <Pressable
                testID="open-race-cancel-keep-btn"
                onPress={() => setCancelConfirmOpen(false)}
                disabled={conflictBusy}
                accessibilityRole="button"
                accessibilityLabel="Keep race"
                style={({ pressed }) => [
                  styles.modalKeepBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.modalKeepBtnText}>Keep race</Text>
              </Pressable>
              <Pressable
                testID="open-race-cancel-confirm-btn"
                onPress={handleConfirmCancelOpenRace}
                disabled={conflictBusy}
                accessibilityRole="button"
                accessibilityLabel="Confirm cancel my race"
                style={({ pressed }) => [
                  styles.modalConfirmBtn,
                  conflictBusy && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.modalConfirmBtnText}>
                  {conflictBusy ? 'Cancelling…' : 'Cancel my race'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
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
  setupScroll: {
    flex: 1,
    width: '100%',
  },
  setupScrollContent: {
    flexGrow: 1,
    paddingBottom: 16,
  },
  setupCard: {
    width: '100%',
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 16,
    gap: 12,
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
  sourceSwitchRow: {
    flexDirection: 'row',
    gap: 8,
    width: '100%',
  },
  sourceTab: {
    flex: 1,
    minHeight: 40,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    backgroundColor: COLORS.surfaceDeep,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
  },
  sourceTabActive: {
    borderColor: COLORS.textPrimary,
    backgroundColor: COLORS.surfaceElevated,
  },
  sourceTabText: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  sourceTabTextActive: {
    color: COLORS.textPrimary,
  },
  communityPickerWrap: {
    width: '100%',
    gap: 10,
  },
  communityStateBox: {
    width: '100%',
    paddingVertical: 20,
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    borderRadius: 8,
  },
  communityStateText: {
    fontSize: 12,
    color: COLORS.textSecondary,
    textAlign: 'center',
  },
  communityScroll: {
    maxHeight: 230,
    width: '100%',
  },
  communityGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingBottom: 2,
  },
  communityCard: {
    width: '31%',
    minWidth: 88,
    flexGrow: 1,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    borderRadius: 7,
    padding: 5,
    gap: 4,
  },
  communityCardActive: {
    borderColor: PALETTE.arcadeOrange,
    backgroundColor: '#2B1F14',
  },
  communityThumbWrap: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: 5,
    overflow: 'hidden',
    backgroundColor: COLORS.background,
    position: 'relative',
  },
  communityThumb: {
    width: '100%',
    height: '100%',
    position: 'relative',
  },
  communityThumbPlaceholder: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: COLORS.surfaceElevated,
  },
  communitySponsorBadge: {
    position: 'absolute',
    left: 4,
    top: 4,
    backgroundColor: 'rgba(18, 19, 21, 0.9)',
    borderWidth: 1,
    borderColor: PALETTE.arcadeOrange,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  communitySponsorBadgeText: {
    fontFamily: FONTS.pixel,
    fontSize: 9,
    color: PALETTE.arcadeOrange,
    letterSpacing: 0.4,
  },
  communityCardTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  communityCardTitleActive: {
    color: COLORS.textPrimary,
  },
  disabled: {
    opacity: 0.5,
  },
  pressed: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },
  boardToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  boardToggleCopy: {
    flex: 1,
    gap: 2,
  },
  boardToggleTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  boardToggleHelp: {
    fontSize: 11,
    color: COLORS.textSecondary,
    lineHeight: 15,
  },
  toggleTrack: {
    width: 44,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#363940',
    borderWidth: 1.5,
    borderColor: COLORS.border,
    padding: 2,
    justifyContent: 'center',
  },
  toggleTrackOn: {
    backgroundColor: PALETTE.arcadeOrange,
    borderColor: PALETTE.arcadeOrangeDeep,
  },
  toggleThumb: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: COLORS.textPrimary,
  },
  toggleThumbOn: {
    alignSelf: 'flex-end',
    backgroundColor: PALETTE.ink,
  },
  conflictCard: {
    backgroundColor: '#251D1D',
    borderWidth: 1.5,
    borderColor: '#C2594E',
    borderRadius: 10,
    padding: 12,
    gap: 10,
  },
  conflictText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
  },
  conflictActionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  conflictGoBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 8,
    backgroundColor: '#272B35',
    borderWidth: 1.5,
    borderColor: 'rgba(94, 234, 212, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  conflictGoBtnText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '700',
  },
  conflictCancelBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 8,
    backgroundColor: 'rgba(194, 89, 78, 0.2)',
    borderWidth: 1.5,
    borderColor: '#C2594E',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  conflictCancelBtnText: {
    color: '#F5B5AE',
    fontSize: 12,
    fontWeight: '700',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 12, 16, 0.78)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 12,
    padding: 18,
    gap: 12,
  },
  modalTitle: {
    fontFamily: FONTS.display,
    fontSize: 15,
    color: COLORS.textPrimary,
    letterSpacing: 0.6,
  },
  modalBody: {
    fontSize: 13,
    lineHeight: 19,
    color: COLORS.textSecondary,
  },
  modalActionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  modalKeepBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 8,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  modalKeepBtnText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  modalConfirmBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 8,
    backgroundColor: '#A9443B',
    borderWidth: 1.5,
    borderColor: '#D96B61',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  modalConfirmBtnText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
});
