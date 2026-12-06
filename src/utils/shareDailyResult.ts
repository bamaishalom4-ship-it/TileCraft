import { Platform, Share } from 'react-native';
import type { GridSize } from '../types/puzzle';
import {
  buildDailyShareText,
  formatCompactDuration,
  formatShortDailyDate,
  hashStringToSeed,
} from './dailyPuzzleUtils';
import { trackEvent } from '../services/analyticsService';

export interface DailyShareCardInput {
  dateKey: string;
  gridSize: GridSize;
  elapsedSeconds: number;
  moves: number;
  streak: number;
  imageUri?: string | null;
  /** Only passed when a Featured Community Pick sponsor is active. Never includes nicknames or PII. */
  featuredSponsorName?: string | null;
}

export interface DailyShareOutcome {
  ok: boolean;
  method: 'share' | 'download' | 'clipboard';
  message: string;
  text: string;
  dataUrl?: string;
}

function loadHtmlImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new window.Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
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
 * Generates a 1080×1080 Arcade Graphite PNG share card for the Daily Puzzle:
 * - Shows "TileCraft Daily", date, blurred & scrambled tiled preview (NEVER the full solved photo),
 *   time, moves, streak, optional "Presented by [sponsor]" when Featured Community Pick sponsor is active,
 *   and tilecraft-five.vercel.app.
 * - Strictly contains ZERO nicknames or personal data.
 */
export async function renderDailyShareCardPng(
  input: DailyShareCardInput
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

  const SIZE = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // 1. Arcade Graphite canvas background (#191A1C)
  ctx.fillStyle = '#191A1C';
  ctx.fillRect(0, 0, SIZE, SIZE);

  // Subtle corner pixel grid accents
  ctx.fillStyle = '#26282B';
  for (let gx = 48; gx < SIZE - 48; gx += 48) {
    ctx.fillRect(gx, 24, 6, 6);
    ctx.fillRect(gx, SIZE - 30, 6, 6);
  }

  // 2. Main Arcade Graphite Frame (#26282B + #55585C)
  drawRoundedRect(ctx, 48, 48, SIZE - 96, SIZE - 96, 24);
  ctx.fillStyle = '#26282B';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#55585C';
  ctx.stroke();

  // 3. Header: "TILECRAFT DAILY" + Date + Grid badge
  ctx.textAlign = 'center';
  ctx.fillStyle = '#FF8A16';
  ctx.font = 'bold 52px "SilkscreenBold", monospace';
  ctx.fillText('TILECRAFT DAILY', SIZE / 2, 146);

  const shortDate = formatShortDailyDate(input.dateKey).toUpperCase();
  const year = input.dateKey.slice(0, 4);
  ctx.fillStyle = '#BBC0C4';
  ctx.font = 'bold 34px "PixelOperatorBold", monospace';
  ctx.fillText(
    `${shortDate} ${year}  ·  ${input.gridSize}×${input.gridSize}`,
    SIZE / 2,
    198
  );

  // 4. Spoiler-Free Blurred & Tiled Preview Box (NEVER shows full solved photo)
  const previewBox = 412;
  const px = (SIZE - previewBox) / 2;
  const py = 232;

  drawRoundedRect(ctx, px - 12, py - 12, previewBox + 24, previewBox + 24, 18);
  ctx.fillStyle = '#121315';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#55585C';
  ctx.stroke();

  const n = input.gridSize;
  const gap = 10;
  const cell = (previewBox - gap * (n - 1)) / n;
  const loadedImg = input.imageUri ? await loadHtmlImage(input.imageUri) : null;

  // Deterministic scrambled tile order so the preview is unmistakably tiled + spoiler-free
  const seed = hashStringToSeed(`preview:${input.dateKey}:${n}`);
  const totalCells = n * n;
  const order = Array.from({ length: totalCells }, (_, i) => i);
  for (let i = totalCells - 1; i > 0; i--) {
    const j = (seed + i * 7919) % (i + 1);
    const tmp = order[i];
    order[i] = order[j];
    order[j] = tmp;
  }

  for (let idx = 0; idx < totalCells; idx++) {
    const row = Math.floor(idx / n);
    const col = idx % n;
    const tx = px + col * (cell + gap);
    const ty = py + row * (cell + gap);
    const isBlankSlot = idx === totalCells - 1;

    if (isBlankSlot) {
      drawRoundedRect(ctx, tx, ty, cell, cell, 10);
      ctx.fillStyle = '#141517';
      ctx.fill();
      ctx.save();
      ctx.setLineDash([10, 8]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#6C7077';
      ctx.stroke();
      ctx.restore();
      continue;
    }

    ctx.save();
    drawRoundedRect(ctx, tx, ty, cell, cell, 10);
    ctx.clip();

    if (loadedImg && loadedImg.naturalWidth > 0) {
      const srcIdx = order[idx];
      const srcRow = Math.floor(srcIdx / n);
      const srcCol = srcIdx % n;
      const sw = loadedImg.naturalWidth / n;
      const sh = loadedImg.naturalHeight / n;
      // Heavy blur + scrambled tile slice prevents spoiling the solved picture
      ctx.filter = 'blur(12px) saturate(1.08)';
      ctx.drawImage(
        loadedImg,
        srcCol * sw,
        srcRow * sh,
        sw,
        sh,
        tx - 10,
        ty - 10,
        cell + 20,
        cell + 20
      );
      ctx.filter = 'none';
      // Subtle translucent graphite veil for extra spoiler protection
      ctx.fillStyle = 'rgba(25, 26, 28, 0.22)';
      ctx.fillRect(tx, ty, cell, cell);
    } else {
      // Fallback tactile orange/graphite mosaic tile
      ctx.fillStyle = (row + col) % 2 === 0 ? '#FF8A16' : '#35383D';
      ctx.fillRect(tx, ty, cell, cell);
    }
    ctx.restore();

    drawRoundedRect(ctx, tx, ty, cell, cell, 10);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#55585C';
    ctx.stroke();
  }

  // 5. Three Crisp Stat Cards: TIME | MOVES | STREAK
  const statsY = 696;
  const statsH = 148;
  const statsGap = 22;
  const statsTotalW = SIZE - 168;
  const statW = (statsTotalW - statsGap * 2) / 3;
  const statsStartX = 84;

  const statItems = [
    { label: 'TIME', value: formatCompactDuration(input.elapsedSeconds), accent: true },
    { label: 'MOVES', value: String(input.moves), accent: false },
    { label: 'STREAK', value: `${Math.max(1, input.streak)}d`, accent: true },
  ];

  statItems.forEach((st, idx) => {
    const sx = statsStartX + idx * (statW + statsGap);
    drawRoundedRect(ctx, sx, statsY, statW, statsH, 14);
    ctx.fillStyle = '#191A1C';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = st.accent ? '#FF8A16' : '#4A4D52';
    ctx.stroke();

    const cx = sx + statW / 2;
    ctx.fillStyle = '#9EA4AE';
    ctx.font = 'bold 28px "PixelOperatorBold", monospace';
    ctx.fillText(st.label, cx, statsY + 46);

    ctx.fillStyle = st.accent ? '#FF8A16' : '#F4F3EF';
    ctx.font = 'bold 50px "SilkscreenBold", monospace';
    ctx.fillText(st.value, cx, statsY + 114);
  });

  // 6. Optional Sponsor Attribution (ONLY when Featured Community Pick sponsor is active)
  const cleanSponsor = (input.featuredSponsorName ?? '').trim();
  if (cleanSponsor.length > 0) {
    const pillW = Math.min(SIZE - 200, Math.max(420, cleanSponsor.length * 18 + 260));
    const pillX = (SIZE - pillW) / 2;
    const pillY = 878;
    drawRoundedRect(ctx, pillX, pillY, pillW, 54, 10);
    ctx.fillStyle = '#191A1C';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#55585C';
    ctx.stroke();

    ctx.fillStyle = '#BBC0C4';
    ctx.font = 'bold 28px "PixelOperatorBold", monospace';
    ctx.fillText(`Presented by ${cleanSponsor}`, SIZE / 2, pillY + 36);
  }

  // 7. Footer URL (never any nickname or personal info)
  ctx.fillStyle = '#F4F3EF';
  ctx.font = 'bold 30px "PixelOperatorBold", monospace';
  ctx.fillText('tilecraft-five.vercel.app', SIZE / 2, cleanSponsor ? 988 : 956);

  const dataUrl = canvas.toDataURL('image/png');
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png')
  );
  if (!blob) return null;
  return { blob, dataUrl };
}

export async function copyDailyShareText(
  input: DailyShareCardInput
): Promise<DailyShareOutcome> {
  trackEvent('share_clicked', { type: 'daily' });
  const text = buildDailyShareText({
    dateKey: input.dateKey,
    elapsedSeconds: input.elapsedSeconds,
    moves: input.moves,
    streak: input.streak,
  });

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (window.navigator?.clipboard?.writeText) {
      try {
        await window.navigator.clipboard.writeText(text);
        return {
          ok: true,
          method: 'clipboard',
          message: 'Daily text copied to clipboard!',
          text,
        };
      } catch {
        // Fallback below
      }
    }
    if (typeof document !== 'undefined') {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        return {
          ok: true,
          method: 'clipboard',
          message: 'Daily text copied!',
          text,
        };
      } catch {
        // Ignore
      }
    }
  }

  return { ok: false, method: 'clipboard', message: 'Could not copy text.', text };
}

export async function downloadDailyShareCardPng(
  input: DailyShareCardInput
): Promise<DailyShareOutcome> {
  trackEvent('share_clicked', { type: 'daily' });
  const text = buildDailyShareText({
    dateKey: input.dateKey,
    elapsedSeconds: input.elapsedSeconds,
    moves: input.moves,
    streak: input.streak,
  });

  const rendered = await renderDailyShareCardPng(input);
  if (rendered && Platform.OS === 'web' && typeof document !== 'undefined') {
    try {
      const dlUrl = URL.createObjectURL(rendered.blob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = `tilecraft-daily-${input.dateKey}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
      return {
        ok: true,
        method: 'download',
        message: '1080×1080 share card downloaded!',
        text,
        dataUrl: rendered.dataUrl,
      };
    } catch {
      // Non-fatal
    }
  }

  return copyDailyShareText(input);
}

/**
 * Primary share entrypoint:
 * - Uses device share sheet with 1080×1080 PNG + text where available
 * - Otherwise downloads the PNG card and copies text to clipboard
 */
export async function shareDailyPuzzleResult(
  input: DailyShareCardInput
): Promise<DailyShareOutcome> {
  trackEvent('share_clicked', { type: 'daily' });

  const text = buildDailyShareText({
    dateKey: input.dateKey,
    elapsedSeconds: input.elapsedSeconds,
    moves: input.moves,
    streak: input.streak,
  });

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const rendered = await renderDailyShareCardPng(input);
    if (rendered) {
      const file = new File([rendered.blob], `tilecraft-daily-${input.dateKey}.png`, {
        type: 'image/png',
      });
      const nav = window.navigator as Navigator & {
        canShare?: (data: ShareData) => boolean;
      };
      if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
        try {
          await nav.share({
            title: 'TileCraft Daily',
            text,
            files: [file],
          });
          return {
            ok: true,
            method: 'share',
            message: 'Daily card shared!',
            text,
            dataUrl: rendered.dataUrl,
          };
        } catch {
          // Fall through to download
        }
      }

      try {
        const dlUrl = URL.createObjectURL(rendered.blob);
        const a = document.createElement('a');
        a.href = dlUrl;
        a.download = `tilecraft-daily-${input.dateKey}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
        return {
          ok: true,
          method: 'download',
          message: 'Share card saved! Use Copy Text to paste caption.',
          text,
          dataUrl: rendered.dataUrl,
        };
      } catch {
        // Fall through to clipboard
      }
    }

    return copyDailyShareText(input);
  }

  try {
    await Share.share({
      title: 'TileCraft Daily',
      message: text,
    });
    return { ok: true, method: 'share', message: 'Daily result shared!', text };
  } catch {
    return { ok: false, method: 'share', message: 'Share cancelled.', text };
  }
}
