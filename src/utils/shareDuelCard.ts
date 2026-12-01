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
 * Generates an Arcade Graphite PNG image of the side-by-side single-size race Result Card.
 */
export async function renderDuelResultCardPng(
  entry: DuelHistoryEntry
): Promise<{ blob: Blob; dataUrl: string } | null> {
  if (Platform.OS !== 'web' || typeof document === 'undefined') {
    return null;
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

  if (entry.photoThumbUri) {
    const img = await loadHtmlImage(entry.photoThumbUri);
    if (img) {
      ctx.save();
      drawRoundedRect(ctx, photoX, photoY, photoBox, photoBox, 8);
      ctx.clip();
      ctx.drawImage(img, photoX, photoY, photoBox, photoBox);
      ctx.restore();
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
  entry: DuelHistoryEntry
): Promise<ShareCardResult> {
  const winStr =
    entry.winningTimeMs !== null ? formatDuelTime(entry.winningTimeMs) : '--';
  const summaryLines = [
    `TileCraft ${entry.gridSize}×${entry.gridSize} Photo Race: ${entry.winnerName} wins in ${winStr}!`,
    `Session score: You ${entry.mySessionScore} - ${entry.opponentSessionScore} ${entry.opponentName}`,
  ].join('\n');

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const rendered = await renderDuelResultCardPng(entry);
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
