import { Platform, Share } from 'react-native';
import type { GridSize } from '../types/puzzle';
import { buildDailyShareText } from './dailyPuzzleUtils';
import { trackEvent } from '../services/analyticsService';

export interface ShareDailyOutcome {
  ok: boolean;
  method: 'share' | 'clipboard';
  message: string;
  text: string;
}

/**
 * Shares a spoiler-free Daily Puzzle result summary via Web Share API, Clipboard,
 * or native Share sheet, and records `share_clicked` (`type: 'daily'`).
 */
export async function shareDailyPuzzleResult(params: {
  puzzleNumber: number;
  gridSize: GridSize;
  moves: number;
  elapsedSeconds: number;
  stars: 1 | 2 | 3;
  streak: number;
}): Promise<ShareDailyOutcome> {
  trackEvent('share_clicked', { type: 'daily' });

  const url =
    Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://tilecraft-five.vercel.app';
  const text = buildDailyShareText({ ...params, url });

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const nav = window.navigator;
    if (typeof nav?.share === 'function') {
      try {
        await nav.share({
          title: `TileCraft Daily #${params.puzzleNumber}`,
          text,
        });
        return { ok: true, method: 'share', message: 'Daily result shared!', text };
      } catch {
        // User cancelled or share unavailable — fall through to clipboard copy
      }
    }

    if (nav?.clipboard?.writeText) {
      try {
        await nav.clipboard.writeText(text);
        return {
          ok: true,
          method: 'clipboard',
          message: 'Daily result copied to clipboard!',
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
          message: 'Daily result copied!',
          text,
        };
      } catch {
        // Non-fatal
      }
    }

    return {
      ok: false,
      method: 'clipboard',
      message: 'Could not copy daily result.',
      text,
    };
  }

  try {
    await Share.share({
      title: `TileCraft Daily #${params.puzzleNumber}`,
      message: text,
    });
    return { ok: true, method: 'share', message: 'Daily result shared!', text };
  } catch {
    return { ok: false, method: 'share', message: 'Share cancelled.', text };
  }
}
