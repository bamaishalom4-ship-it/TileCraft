import type { ArtworkSignal } from '../types/marketplace';

/**
 * Pure pixel-buffer heuristic estimating whether an image is flat-shaded illustration,
 * cartoon, or comic art (as opposed to a natural continuous-tone photograph).
 *
 * Zero external or paid APIs required. Used ONLY as a conservative secondary signal
 * for non-graphic cartoon violence (never relaxes sexual, minors, graphic gore, hate,
 * self-harm, or PII checks).
 */
export function classifyArtworkFromRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number
): ArtworkSignal {
  if (!data || width < 8 || height < 8 || data.length < width * height * 4) {
    return { isIllustration: false, confidence: 0, source: 'none' };
  }

  let flatPairs = 0;
  let strongEdgePairs = 0;
  let totalPairs = 0;
  let highSatPixels = 0;
  const totalPixels = width * height;
  const quantizedBins = new Map<number, number>();

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      // 4-bit per channel quantization (4096 bins)
      const bin = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      quantizedBins.set(bin, (quantizedBins.get(bin) ?? 0) + 1);

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      if (sat > 0.55 && maxC > 60) {
        highSatPixels++;
      }

      if (x + 1 < width) {
        const nIdx = idx + 4;
        const diff =
          Math.abs(r - data[nIdx]) +
          Math.abs(g - data[nIdx + 1]) +
          Math.abs(b - data[nIdx + 2]);
        totalPairs++;
        if (diff <= 10) flatPairs++;
        else if (diff >= 160) strongEdgePairs++;
      }
      if (y + 1 < height) {
        const nIdx = ((y + 1) * width + x) * 4;
        const diff =
          Math.abs(r - data[nIdx]) +
          Math.abs(g - data[nIdx + 1]) +
          Math.abs(b - data[nIdx + 2]);
        totalPairs++;
        if (diff <= 10) flatPairs++;
        else if (diff >= 160) strongEdgePairs++;
      }
    }
  }

  const flatRatio = totalPairs > 0 ? flatPairs / totalPairs : 0;
  const edgeRatio = totalPairs > 0 ? strongEdgePairs / totalPairs : 0;
  const satRatio = totalPixels > 0 ? highSatPixels / totalPixels : 0;

  // Top 16 quantized color bins coverage (cartoons/comics concentrate heavily into flat cel colors)
  const sortedCounts = Array.from(quantizedBins.values()).sort((a, b) => b - a);
  let top16Count = 0;
  for (let i = 0; i < Math.min(16, sortedCounts.length); i++) {
    top16Count += sortedCounts[i];
  }
  const paletteConcentration = totalPixels > 0 ? top16Count / totalPixels : 0;

  // Score combining cel-shading flatness, compact palette, crisp ink lines, and bold comic saturation
  let score = 0;
  if (flatRatio >= 0.45) score += 0.35;
  else if (flatRatio >= 0.32) score += 0.2;

  if (paletteConcentration >= 0.62) score += 0.35;
  else if (paletteConcentration >= 0.45) score += 0.2;

  if (edgeRatio >= 0.04) score += 0.2;
  else if (edgeRatio >= 0.02) score += 0.1;

  if (satRatio >= 0.25) score += 0.15;

  const confidence = Math.round(Math.min(1, score) * 100) / 100;
  return {
    isIllustration: confidence >= 0.6,
    confidence,
    source: 'heuristic',
  };
}

/**
 * Browser-safe wrapper that downsamples a local image URI onto a 64x64 canvas and runs
 * `classifyArtworkFromRgba`. Returns `{ isIllustration: false, confidence: 0, source: 'none' }`
 * on native platforms or if canvas decoding is unavailable.
 */
export async function detectArtworkFromImageUri(imageUri: string): Promise<ArtworkSignal> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return { isIllustration: false, confidence: 0, source: 'none' };
  }

  return new Promise((resolve) => {
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const size = 64;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve({ isIllustration: false, confidence: 0, source: 'none' });
            return;
          }
          ctx.drawImage(img, 0, 0, size, size);
          const { data } = ctx.getImageData(0, 0, size, size);
          resolve(classifyArtworkFromRgba(data, size, size));
        } catch {
          resolve({ isIllustration: false, confidence: 0, source: 'none' });
        }
      };
      img.onerror = () => resolve({ isIllustration: false, confidence: 0, source: 'none' });
      img.src = imageUri;
    } catch {
      resolve({ isIllustration: false, confidence: 0, source: 'none' });
    }
  });
}
