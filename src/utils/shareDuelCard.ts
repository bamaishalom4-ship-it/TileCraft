import { Platform, Share } from 'react-native';
import type { DuelHistoryEntry } from '../types/onlineDuel';
import { formatDuelTime } from '../engine/seededDuel';

export interface ShareCardResult {
  ok: boolean;
  method: 'share' | 'download' | 'text';
  message: string;
  dataUrl?: string;
}

export interface ShareDuelCardOptions {
  fallbackPhotoUri?: string | null;
}

const IMAGE_LOAD_TIMEOUT_MS = 12_000;

/**
 * Appends a harmless cache-buster query param to unsigned http(s) URLs so
 * browsers never reuse a cached non-CORS <img> entry during Canvas export.
 * Never mutates signed URLs (Supabase ?token=..., AWS/GCS Signature=...).
 */
export function appendCorsCacheBusterIfSafe(url: string): string {
  const trimmed = (url ?? '').trim();
  if (!/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/[?&](token|signature|x-amz-signature|googleaccessid)=/i.test(trimmed)) {
    return trimmed;
  }
  const sep = trimmed.includes('?') ? '&' : '?';
  return `${trimmed}${sep}_tc_cors=1`;
}

/**
 * Computes a centered 1:1 square source crop rectangle ("object-fit: cover")
 * so non-square community photos never stretch inside the square card frame.
 */
export function computeSquareCoverCrop(
  naturalWidth: number,
  naturalHeight: number
): { sx: number; sy: number; side: number } {
  const w = Math.max(1, naturalWidth);
  const h = Math.max(1, naturalHeight);
  const side = Math.min(w, h);
  return {
    sx: Math.floor((w - side) / 2),
    sy: Math.floor((h - side) / 2),
    side,
  };
}

/**
 * Builds deduplicated ordered photo URI candidates for the duel share card.
 */
export function buildSharePhotoCandidates(
  primaryUri: string | null | undefined,
  fallbackUri?: string | null
): string[] {
  const out: string[] = [];
  for (const raw of [primaryUri, fallbackUri]) {
    const clean = typeof raw === 'string' ? raw.trim() : '';
    if (clean && !out.includes(clean)) {
      out.push(clean);
    }
  }
  return out;
}

function decodeHtmlImage(
  src: string,
  withCors: boolean
): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };

    const timer = setTimeout(() => finish(null), IMAGE_LOAD_TIMEOUT_MS);

    const img = new window.Image();
    if (withCors) {
      img.crossOrigin = 'anonymous';
    }
    img.decoding = 'async';
    img.onload = async () => {
      try {
        if (typeof img.decode === 'function') {
          await img.decode();
        }
      } catch {
        // decode() can reject on already-decoded or certain data URLs; rely on naturalWidth
      }
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        finish(img);
      } else {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = src;
  });
}

async function fetchAsObjectUrlImage(
  url: string
): Promise<{ img: HTMLImageElement; cleanup: () => void } | null> {
  if (typeof fetch !== 'function' || typeof URL?.createObjectURL !== 'function') {
    return null;
  }
  try {
    const res = await fetch(url, {
      mode: 'cors',
      cache: 'no-store',
      credentials: 'omit',
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size === 0) return null;
    const objUrl = URL.createObjectURL(blob);
    const img = await decodeHtmlImage(objUrl, false);
    if (!img) {
      URL.revokeObjectURL(objUrl);
      return null;
    }
    return {
      img,
      cleanup: () => {
        try {
          URL.revokeObjectURL(objUrl);
        } catch {
          // ignore
        }
      },
    };
  } catch {
    return null;
  }
}

async function loadCanvasSafeImage(
  src: string
): Promise<{ img: HTMLImageElement; cleanup: () => void } | null> {
  const clean = src.trim();
  if (!clean) return null;

  // 1. Local data: or blob: URIs — NEVER set crossOrigin (can fail in mobile WebViews)
  if (clean.startsWith('data:') || clean.startsWith('blob:')) {
    const direct = await decodeHtmlImage(clean, false);
    if (direct) return { img: direct, cleanup: () => {} };
    if (clean.startsWith('data:') && typeof fetch === 'function' && typeof URL?.createObjectURL === 'function') {
      try {
        const res = await fetch(clean);
        const blob = await res.blob();
        const objUrl = URL.createObjectURL(blob);
        const img = await decodeHtmlImage(objUrl, false);
        if (img) {
          return { img, cleanup: () => URL.revokeObjectURL(objUrl) };
        }
        URL.revokeObjectURL(objUrl);
      } catch {
        // ignore
      }
    }
    return null;
  }

  // 2. Remote http(s) URLs — fetch with cache:'no-store' first to bypass Chrome/Safari
  //    non-CORS <img> HTTP cache poisoning (works for both public and signed URLs).
  if (/^https?:\/\//i.test(clean)) {
    const fetched = await fetchAsObjectUrlImage(clean);
    if (fetched) return fetched;

    const busted = appendCorsCacheBusterIfSafe(clean);
    if (busted !== clean) {
      const fetchedBusted = await fetchAsObjectUrlImage(busted);
      if (fetchedBusted) return fetchedBusted;

      const imgBusted = await decodeHtmlImage(busted, true);
      if (imgBusted) return { img: imgBusted, cleanup: () => {} };
    }

    const imgDirect = await decodeHtmlImage(clean, true);
    if (imgDirect) return { img: imgDirect, cleanup: () => {} };
    return null;
  }

  // 3. Relative or other same-origin URI
  const rel = await decodeHtmlImage(clean, false);
  return rel ? { img: rel, cleanup: () => {} } : null;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Generates an Arcade Graphite PNG image of the side-by-side single-size race Result Card.
 */
export async function renderDuelResultCardPng(
  entry: DuelHistoryEntry,
  options?: ShareDuelCardOptions
): Promise<{ blob: Blob; dataUrl: string } | null> {
  if (Platform.OS !== 'web' || typeof document === 'undefined') {
    return null;
  }

  try {
    if (document.fonts?.ready) {
      await Promise.race([
        document.fonts.ready,
        new Promise((r) => setTimeout(r, 600)),
      ]);
    }
  } catch {
    // Non-fatal
  }

  const W = 720;
  const H = 880;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Page background (#191A1C)
  ctx.fillStyle = '#191A1C';
  ctx.fillRect(0, 0, W, H);

  // Outer Arcade Graphite Card (#26282B + #55585C)
  drawRoundedRect(ctx, 28, 28, W - 56, H - 56, 16);
  ctx.fillStyle = '#26282B';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#55585C';
  ctx.stroke();

  // Header Wordmark
  ctx.textAlign = 'center';
  ctx.fillStyle = '#FF8A16';
  ctx.font = 'bold 42px "SilkscreenBold", monospace';
  ctx.fillText('TILECRAFT', W / 2, 92);

  ctx.fillStyle = '#BBC0C4';
  ctx.font = 'bold 22px "PixelOperatorBold", monospace';
  ctx.fillText(
    `${entry.gridSize}×${entry.gridSize} PHOTO RACE`,
    W / 2,
    126
  );

  // Square Photo Thumbnail
  const photoBox = 244;
  const photoX = (W - photoBox) / 2;
  const photoY = 148;
  drawRoundedRect(ctx, photoX - 4, photoY - 4, photoBox + 8, photoBox + 8, 12);
  ctx.fillStyle = '#121315';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#55585C';
  ctx.stroke();

  const photoCandidates = buildSharePhotoCandidates(
    entry.photoThumbUri,
    options?.fallbackPhotoUri
  );
  for (const candidateUri of photoCandidates) {
    const loaded = await loadCanvasSafeImage(candidateUri);
    if (!loaded) continue;
    try {
      const { sx, sy, side } = computeSquareCoverCrop(
        loaded.img.naturalWidth || loaded.img.width,
        loaded.img.naturalHeight || loaded.img.height
      );
      ctx.save();
      drawRoundedRect(ctx, photoX, photoY, photoBox, photoBox, 8);
      ctx.clip();
      ctx.drawImage(loaded.img, sx, sy, side, side, photoX, photoY, photoBox, photoBox);
      ctx.restore();
      break;
    } finally {
      loaded.cleanup();
    }
  }

  // Winner Banner
  const bannerY = 418;
  const bannerLabel = `${entry.winnerName.toUpperCase()} WINS`;
  drawRoundedRect(ctx, 56, bannerY, W - 112, 58, 10);
  ctx.fillStyle = entry.outcome === 'win' ? '#FF8A16' : '#191A1C';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = entry.outcome === 'win' ? '#161820' : '#55585C';
  ctx.stroke();

  ctx.fillStyle = entry.outcome === 'win' ? '#161820' : '#F4F3EF';
  ctx.font = 'bold 28px "PixelOperatorBold", monospace';
  ctx.fillText(bannerLabel, W / 2, bannerY + 38);

  // Side-by-side comparison boxes
  const boxY = 502;
  const boxW = (W - 132) / 2;
  const boxH = 190;
  const leftX = 56;
  const rightX = 56 + boxW + 20;

  const drawPlayerBox = (
    x: number,
    name: string,
    isWinner: boolean,
    timeMs: number | null,
    tilesCorrect: number,
    hints: number,
    isPb: boolean
  ) => {
    drawRoundedRect(ctx, x, boxY, boxW, boxH, 10);
    ctx.fillStyle = '#191A1C';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = isWinner ? '#FF8A16' : '#3A3D42';
    ctx.stroke();

    const cx = x + boxW / 2;
    ctx.fillStyle = isWinner ? '#FF8A16' : '#BBC0C4';
    ctx.font = 'bold 18px "PixelOperatorBold", monospace';
    ctx.fillText(isWinner ? '★ WINNER' : 'CHALLENGER', cx, boxY + 32);

    ctx.fillStyle = '#F4F3EF';
    ctx.font = 'bold 28px "PixelOperatorBold", monospace';
    ctx.fillText(name.slice(0, 14).toUpperCase(), cx, boxY + 68);

    ctx.fillStyle = isWinner ? '#FF8A16' : '#F4F3EF';
    ctx.font = 'bold 34px "PixelOperatorBold", monospace';
    ctx.fillText(
      isWinner && timeMs !== null
        ? formatDuelTime(timeMs)
        : `${tilesCorrect}/${entry.totalTiles} placed`,
      cx,
      boxY + 118
    );

    const tags: string[] = [];
    if (isPb && isWinner) tags.push('PERSONAL BEST');
    if (hints > 0) tags.push(`${hints} hint${hints === 1 ? '' : 's'}`);
    if (tags.length > 0) {
      ctx.fillStyle = '#BBC0C4';
      ctx.font = 'bold 17px sans-serif';
      ctx.fillText(tags.join(' · '), cx, boxY + 158);
    }
  };

  drawPlayerBox(
    leftX,
    entry.myName,
    entry.outcome === 'win',
    entry.outcome === 'win' ? entry.winningTimeMs : entry.myTimeMs,
    entry.myTilesCorrect,
    entry.myHintsUsed,
    entry.isPersonalBest
  );

  drawPlayerBox(
    rightX,
    entry.opponentName,
    entry.outcome === 'loss',
    entry.outcome === 'loss' ? entry.winningTimeMs : entry.opponentTimeMs,
    entry.opponentTilesCorrect,
    entry.opponentHintsUsed,
    false
  );

  // Running Session Score Bar
  const scoreY = 716;
  drawRoundedRect(ctx, 56, scoreY, W - 112, 62, 10);
  ctx.fillStyle = '#121315';
  ctx.fill();
  ctx.strokeStyle = '#55585C';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#F4F3EF';
  ctx.font = 'bold 26px "PixelOperatorBold", monospace';
  ctx.fillText(
    `SESSION SCORE · You ${entry.mySessionScore} - ${entry.opponentSessionScore} ${entry.opponentName}`,
    W / 2,
    scoreY + 40
  );

  // Footer
  ctx.fillStyle = '#8E949A';
  ctx.font = '18px sans-serif';
  ctx.fillText('Played on TileCraft · Head-to-Head Photo Race', W / 2, H - 52);

  const dataUrl = canvas.toDataURL('image/png');
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png')
  );
  if (!blob) return null;
  return { blob, dataUrl };
}

export async function shareDuelResultCard(
  entry: DuelHistoryEntry,
  options?: ShareDuelCardOptions
): Promise<ShareCardResult> {
  const winStr =
    entry.winningTimeMs !== null ? formatDuelTime(entry.winningTimeMs) : '--';
  const summaryLines = [
    `TileCraft ${entry.gridSize}×${entry.gridSize} Photo Race: ${entry.winnerName} wins in ${winStr}!`,
    `Session score: You ${entry.mySessionScore} - ${entry.opponentSessionScore} ${entry.opponentName}`,
  ].join('\n');

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const rendered = await renderDuelResultCardPng(entry, options);
    if (rendered) {
      const file = new File([rendered.blob], `tilecraft-race-${entry.code}-r${entry.raceNumber}.png`, {
        type: 'image/png',
      });

      const nav = window.navigator as Navigator & {
        canShare?: (data: ShareData) => boolean;
      };
      if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
        try {
          await nav.share({
            title: 'TileCraft Duel Result',
            text: summaryLines,
            files: [file],
          });
          return {
            ok: true,
            method: 'share',
            message: 'Result card shared!',
            dataUrl: rendered.dataUrl,
          };
        } catch {
          // Fallback to PNG download
        }
      }

      try {
        const dlUrl = URL.createObjectURL(rendered.blob);
        const a = document.createElement('a');
        a.href = dlUrl;
        a.download = `tilecraft-race-${entry.code}-r${entry.raceNumber}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
        return {
          ok: true,
          method: 'download',
          message: 'Card image saved!',
          dataUrl: rendered.dataUrl,
        };
      } catch {
        // Fallback below
      }
    }

    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(summaryLines);
        return { ok: true, method: 'text', message: 'Result copied to clipboard!' };
      } catch {
        // ignore
      }
    }

    return { ok: false, method: 'text', message: 'Could not export result card.' };
  }

  try {
    await Share.share({
      title: 'TileCraft Duel Result',
      message: summaryLines,
    });
    return { ok: true, method: 'share', message: 'Result shared!' };
  } catch {
    return { ok: false, method: 'text', message: 'Share cancelled.' };
  }
}
