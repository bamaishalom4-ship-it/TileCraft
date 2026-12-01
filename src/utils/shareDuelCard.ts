import { Platform, Share } from 'react-native';
import type { DuelHistoryEntry } from '../types/onlineDuel';
import { formatDuelTime } from '../engine/seededDuel';

export interface ShareCardResult {
  ok: boolean;
  method: 'share' | 'download' | 'text';
  message: string;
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
 * Generates an Arcade Graphite PNG image of the side-by-side 2-player Result Card on Web.
 */
export async function renderDuelResultCardPng(
  entry: DuelHistoryEntry
): Promise<{ blob: Blob; dataUrl: string } | null> {
  if (Platform.OS !== 'web' || typeof document === 'undefined') {
    return null;
  }

  const W = 720;
  const H = 960;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Background (#191A1C)
  ctx.fillStyle = '#191A1C';
  ctx.fillRect(0, 0, W, H);

  // Outer card frame (#26282B + #55585C)
  drawRoundedRect(ctx, 28, 28, W - 56, H - 56, 16);
  ctx.fillStyle = '#26282B';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#55585C';
  ctx.stroke();

  // Header: TILECRAFT DUEL RESULT
  ctx.textAlign = 'center';
  ctx.fillStyle = '#FF8A16';
  ctx.font = 'bold 42px "SilkscreenBold", monospace';
  ctx.fillText('TILECRAFT', W / 2, 92);

  ctx.fillStyle = '#BBC0C4';
  ctx.font = 'bold 22px "PixelOperatorBold", monospace';
  ctx.fillText('2-PLAYER PHOTO DUEL', W / 2, 126);

  // Photo thumbnail (square, centered, unfiltered)
  const photoBox = 240;
  const photoX = (W - photoBox) / 2;
  const photoY = 148;
  drawRoundedRect(ctx, photoX - 4, photoY - 4, photoBox + 8, photoBox + 8, 12);
  ctx.fillStyle = '#121315';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#55585C';
  ctx.stroke();

  if (entry.photoThumbUri) {
    const img = await loadHtmlImage(entry.photoThumbUri);
    if (img) {
      ctx.save();
      drawRoundedRect(ctx, photoX, photoY, photoBox, photoBox, 8);
      ctx.clip();
      ctx.drawImage(img, photoX, photoY, photoBox, photoBox);
      ctx.restore();
    }
  } else {
    ctx.fillStyle = '#BBC0C4';
    ctx.font = 'bold 22px "PixelOperatorBold", monospace';
    ctx.fillText('DUEL PHOTO', W / 2, photoY + photoBox / 2 + 8);
  }

  // Outcome Banner
  const bannerY = 414;
  const outcomeLabel = entry.opponentLeft
    ? 'OPPONENT LEFT · YOU WIN'
    : entry.outcome === 'win'
    ? `WINNER: ${entry.myName.toUpperCase()}`
    : entry.outcome === 'loss'
    ? `WINNER: ${entry.opponentName.toUpperCase()}`
    : 'TIE GAME';

  drawRoundedRect(ctx, 56, bannerY, W - 112, 56, 10);
  ctx.fillStyle = entry.outcome === 'win' ? '#FF8A16' : '#191A1C';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = entry.outcome === 'win' ? '#161820' : '#55585C';
  ctx.stroke();

  ctx.fillStyle = entry.outcome === 'win' ? '#161820' : '#F4F3EF';
  ctx.font = 'bold 26px "PixelOperatorBold", monospace';
  ctx.fillText(outcomeLabel, W / 2, bannerY + 37);

  // Side-by-side table header
  const tableTop = 496;
  const colLeftX = 165;
  const colMidX = W / 2;
  const colRightX = W - 165;

  ctx.fillStyle = '#F4F3EF';
  ctx.font = 'bold 26px "PixelOperatorBold", monospace';
  ctx.fillText(entry.myName.slice(0, 14).toUpperCase(), colLeftX, tableTop);
  ctx.fillStyle = '#BBC0C4';
  ctx.font = 'bold 20px "PixelOperatorBold", monospace';
  ctx.fillText('BOARD', colMidX, tableTop);
  ctx.fillStyle = '#F4F3EF';
  ctx.font = 'bold 26px "PixelOperatorBold", monospace';
  ctx.fillText(entry.opponentName.slice(0, 14).toUpperCase(), colRightX, tableTop);

  // Divider
  ctx.strokeStyle = '#3A3D42';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(56, tableTop + 18);
  ctx.lineTo(W - 56, tableTop + 18);
  ctx.stroke();

  // Rounds 3x3, 4x4, 5x5
  let rowY = tableTop + 68;
  for (const round of entry.rounds) {
    drawRoundedRect(ctx, 56, rowY - 38, W - 112, 66, 8);
    ctx.fillStyle = '#191A1C';
    ctx.fill();
    ctx.strokeStyle = '#3A3D42';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const myTimeStr =
      round.myTimeMs !== null ? formatDuelTime(round.myTimeMs) : '--:--.-';
    const oppTimeStr =
      round.opponentTimeMs !== null
        ? formatDuelTime(round.opponentTimeMs)
        : '--:--.-';

    // Left (My time)
    ctx.fillStyle = round.roundWinner === 'me' ? '#FF8A16' : '#F4F3EF';
    ctx.font = 'bold 30px "PixelOperatorBold", monospace';
    ctx.fillText(myTimeStr, colLeftX, rowY);
    if (round.myHints > 0) {
      ctx.fillStyle = '#BBC0C4';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(`${round.myHints} hint${round.myHints === 1 ? '' : 's'}`, colLeftX, rowY + 20);
    }

    // Center (Grid label)
    ctx.fillStyle = '#BBC0C4';
    ctx.font = 'bold 26px "PixelOperatorBold", monospace';
    ctx.fillText(`${round.gridSize}×${round.gridSize}`, colMidX, rowY + 4);

    // Right (Opponent time)
    ctx.fillStyle = round.roundWinner === 'opponent' ? '#FF8A16' : '#F4F3EF';
    ctx.font = 'bold 30px "PixelOperatorBold", monospace';
    ctx.fillText(oppTimeStr, colRightX, rowY);
    if (round.opponentHints > 0) {
      ctx.fillStyle = '#BBC0C4';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(
        `${round.opponentHints} hint${round.opponentHints === 1 ? '' : 's'}`,
        colRightX,
        rowY + 20
      );
    }

    rowY += 84;
  }

  // Totals row
  drawRoundedRect(ctx, 56, rowY - 26, W - 112, 74, 10);
  ctx.fillStyle = '#121315';
  ctx.fill();
  ctx.strokeStyle = '#55585C';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = entry.outcome === 'win' ? '#FF8A16' : '#F4F3EF';
  ctx.font = 'bold 34px "PixelOperatorBold", monospace';
  ctx.fillText(
    entry.myTotalMs !== null ? formatDuelTime(entry.myTotalMs) : '--:--.-',
    colLeftX,
    rowY + 22
  );

  ctx.fillStyle = '#BBC0C4';
  ctx.font = 'bold 22px "PixelOperatorBold", monospace';
  ctx.fillText('TOTAL', colMidX, rowY + 18);

  ctx.fillStyle = entry.outcome === 'loss' ? '#FF8A16' : '#F4F3EF';
  ctx.font = 'bold 34px "PixelOperatorBold", monospace';
  ctx.fillText(
    entry.opponentTotalMs !== null ? formatDuelTime(entry.opponentTotalMs) : '--:--.-',
    colRightX,
    rowY + 22
  );

  // Footer
  ctx.fillStyle = '#8E949A';
  ctx.font = '18px sans-serif';
  ctx.fillText('Played on TileCraft · 3×3 → 4×4 → 5×5', W / 2, H - 56);

  const dataUrl = canvas.toDataURL('image/png');
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png')
  );
  if (!blob) return null;
  return { blob, dataUrl };
}

export async function shareDuelResultCard(
  entry: DuelHistoryEntry
): Promise<ShareCardResult> {
  const summaryLines = [
    `TileCraft Photo Duel: ${entry.myName} vs ${entry.opponentName}`,
    ...entry.rounds.map(
      (r) =>
        `${r.gridSize}×${r.gridSize}: ${
          r.myTimeMs !== null ? formatDuelTime(r.myTimeMs) : '--'
        } vs ${r.opponentTimeMs !== null ? formatDuelTime(r.opponentTimeMs) : '--'}`
    ),
    `Total: ${
      entry.myTotalMs !== null ? formatDuelTime(entry.myTotalMs) : '--'
    } vs ${
      entry.opponentTotalMs !== null ? formatDuelTime(entry.opponentTotalMs) : '--'
    }`,
  ].join('\n');

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const rendered = await renderDuelResultCardPng(entry);
    if (rendered) {
      const file = new File([rendered.blob], `tilecraft-duel-${entry.code}.png`, {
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
          // User dismissed or share unavailable — fall through to PNG download
        }
      }

      try {
        const dlUrl = URL.createObjectURL(rendered.blob);
        const a = document.createElement('a');
        a.href = dlUrl;
        a.download = `tilecraft-duel-${entry.code}.png`;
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
