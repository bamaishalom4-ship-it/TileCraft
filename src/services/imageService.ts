import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import type { PickedImageAsset } from '../types/app';
import type { PixelCropRect } from '../utils/imageCropUtils';

export const PUZZLE_EXPORT_SIZE = 1024;
export const THUMBNAIL_EXPORT_SIZE = 256;
export const DUEL_PHOTO_MAX_SIZE = 1600;
export const DUEL_PHOTO_MAX_BYTES = 8 * 1024 * 1024;

export interface ImagePickResult {
  status: 'picked' | 'cancelled' | 'denied';
  asset?: PickedImageAsset;
}

/**
 * Requests media library permissions and opens the native photo gallery picker.
 * We intentionally keep `allowsEditing: false` so users always get our custom
 * interactive 1:1 cropper with live 3x3 / 4x4 / 5x5 tile cut-line previews.
 */
export async function pickImageFromGallery(): Promise<ImagePickResult> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    return { status: 'denied' };
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: false,
    quality: 1,
    exif: false,
  });

  if (result.canceled || !result.assets || result.assets.length === 0) {
    return { status: 'cancelled' };
  }

  const selected = result.assets[0];
  return {
    status: 'picked',
    asset: {
      uri: selected.uri,
      width: selected.width,
      height: selected.height,
    },
  };
}

/**
 * Crops the picked image to an exact 1:1 square using the user's pan/zoom region,
 * optionally rotates in 90-degree increments, and normalizes output to 1024×1024 JPEG
 * so tiles stay razor-sharp while keeping Phase 3 cloud uploads lightweight (~150-300 KB).
 */
export async function cropAndNormalizeSquareImage(
  uri: string,
  cropRect: PixelCropRect,
  rotationDegrees: 0 | 90 | 180 | 270 = 0
): Promise<string> {
  const actions: ImageManipulator.Action[] = [
    {
      crop: {
        originX: cropRect.originX,
        originY: cropRect.originY,
        width: cropRect.width,
        height: cropRect.height,
      },
    },
  ];

  if (rotationDegrees !== 0) {
    actions.push({ rotate: rotationDegrees });
  }

  actions.push({
    resize: {
      width: PUZZLE_EXPORT_SIZE,
      height: PUZZLE_EXPORT_SIZE,
    },
  });

  const output = await ImageManipulator.manipulateAsync(uri, actions, {
    compress: 0.88,
    format: ImageManipulator.SaveFormat.JPEG,
  });

  return output.uri;
}

/**
 * Crops and compresses a square photo for 2-player online duels:
 * enforces 1:1 aspect ratio, clamps output dimension to max 1600px, and exports compressed JPEG.
 */
export async function cropAndCompressDuelImage(
  uri: string,
  cropRect: PixelCropRect,
  rotationDegrees: 0 | 90 | 180 | 270 = 0
): Promise<{ uri: string; sizePx: number }> {
  const targetSize = Math.max(
    512,
    Math.min(DUEL_PHOTO_MAX_SIZE, Math.round(cropRect.width))
  );
  const actions: ImageManipulator.Action[] = [
    {
      crop: {
        originX: cropRect.originX,
        originY: cropRect.originY,
        width: cropRect.width,
        height: cropRect.height,
      },
    },
  ];

  if (rotationDegrees !== 0) {
    actions.push({ rotate: rotationDegrees });
  }

  actions.push({
    resize: {
      width: targetSize,
      height: targetSize,
    },
  });

  const output = await ImageManipulator.manipulateAsync(uri, actions, {
    compress: 0.84,
    format: ImageManipulator.SaveFormat.JPEG,
  });

  return { uri: output.uri, sizePx: targetSize };
}

/**
 * Generates a small 256×256 thumbnail (WebP on supporting browsers, JPEG fallback)
 * for fast Marketplace / Community Picks strip rendering.
 */
export async function createPuzzleThumbnail256(
  uri: string
): Promise<{ arrayBuffer: ArrayBuffer; contentType: string; ext: 'webp' | 'jpg' } | null> {
  try {
    if (typeof document !== 'undefined' && typeof window !== 'undefined' && typeof window.Image === 'function') {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new window.Image();
        el.crossOrigin = 'anonymous';
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Thumbnail load failed'));
        el.src = uri;
      });
      const canvas = document.createElement('canvas');
      canvas.width = THUMBNAIL_EXPORT_SIZE;
      canvas.height = THUMBNAIL_EXPORT_SIZE;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, THUMBNAIL_EXPORT_SIZE, THUMBNAIL_EXPORT_SIZE);
        const preferWebP = canvas.toDataURL('image/webp').startsWith('data:image/webp');
        const mime = preferWebP ? 'image/webp' : 'image/jpeg';
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, mime, 0.78)
        );
        if (blob) {
          return {
            arrayBuffer: await blob.arrayBuffer(),
            contentType: mime,
            ext: preferWebP ? 'webp' : 'jpg',
          };
        }
      }
    }

    try {
      const resizedWebp = await ImageManipulator.manipulateAsync(
        uri,
        [{ resize: { width: THUMBNAIL_EXPORT_SIZE, height: THUMBNAIL_EXPORT_SIZE } }],
        { compress: 0.78, format: ImageManipulator.SaveFormat.WEBP }
      );
      const res = await fetch(resizedWebp.uri);
      return {
        arrayBuffer: await res.arrayBuffer(),
        contentType: 'image/webp',
        ext: 'webp',
      };
    } catch {
      const resized = await ImageManipulator.manipulateAsync(
        uri,
        [{ resize: { width: THUMBNAIL_EXPORT_SIZE, height: THUMBNAIL_EXPORT_SIZE } }],
        { compress: 0.78, format: ImageManipulator.SaveFormat.JPEG }
      );
      const res = await fetch(resized.uri);
      return {
        arrayBuffer: await res.arrayBuffer(),
        contentType: 'image/jpeg',
        ext: 'jpg',
      };
    }
  } catch {
    return null;
  }
}
