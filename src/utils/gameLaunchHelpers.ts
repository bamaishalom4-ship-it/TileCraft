import { useAppStore } from '../store/useAppStore';
import { usePuzzleStore } from '../store/usePuzzleStore';
import { showAppDialog } from '../store/useDialogStore';
import { pickImageFromGallery } from '../services/imageService';
import { formatElapsedTime } from '../hooks/usePuzzleTimer';
import { trackEvent } from '../services/analyticsService';
import { mapPuzzleModeToAnalyticsSource } from './analyticsSanitizer';

/**
 * Shared save-protected launch, resume, and photo-picker flows reused across
 * Home, Boards, and Photos tabs without altering any game or storage logic.
 */
export async function resumeSavedGameFromStore(): Promise<boolean> {
  const app = useAppStore.getState();
  const puzzle = usePuzzleStore.getState();
  const saved = app.savedActiveGame;
  if (!saved) return false;

  const resolvedUri = await app.resolveImageForSavedGame(saved);
  if (saved.mode === 'photo' && !resolvedUri) {
    showAppDialog({
      title: 'Saved Photo Missing',
      message:
        'The saved photo for this puzzle could not be restored from device storage. You can start a fresh puzzle instead.',
      actions: [
        {
          label: 'Clear Save',
          style: 'primary',
          onPress: () => {
            useAppStore.getState().clearSavedActiveGame().catch(() => {});
          },
        },
      ],
    });
    return false;
  }

  puzzle.restoreSavedGame(saved, resolvedUri);
  app.setActivePuzzleMeta(saved.puzzleTitle, saved.mode === 'photo');
  app.navigate('game');
  return true;
}

export function confirmStartIfActiveSave(onConfirmNew: () => void): void {
  const { savedActiveGame, clearSavedActiveGame } = useAppStore.getState();
  if (savedActiveGame && savedActiveGame.moves > 0) {
    showAppDialog({
      title: 'Replace Unfinished Game?',
      message: `You have "${savedActiveGame.puzzleTitle}" (${savedActiveGame.gridSize}×${savedActiveGame.gridSize}, ${savedActiveGame.moves} moves, ${formatElapsedTime(savedActiveGame.elapsedSeconds)}) saved. Starting a new puzzle will replace it.`,
      actions: [
        {
          label: 'Resume Saved',
          style: 'default',
          onPress: () => {
            resumeSavedGameFromStore().catch(() => {});
          },
        },
        {
          label: 'Start New',
          style: 'primary',
          onPress: () => {
            trackEvent('puzzle_abandon', {
              size: savedActiveGame.gridSize,
              source: mapPuzzleModeToAnalyticsSource(savedActiveGame.mode),
              seconds: savedActiveGame.elapsedSeconds,
            });
            clearSavedActiveGame().catch(() => {});
            onConfirmNew();
          },
        },
      ],
    });
    return;
  }
  onConfirmNew();
}

export async function pickPhotoAndOpenCropper(): Promise<void> {
  try {
    const result = await pickImageFromGallery();
    if (result.status === 'denied') {
      showAppDialog({
        title: 'Photo Permission Needed',
        message:
          'Please allow photo library access so you can turn a photo into a sliding puzzle.',
      });
    } else if (result.status === 'picked' && result.asset) {
      useAppStore.getState().openCropperWithAsset(result.asset);
    }
  } catch {
    showAppDialog({
      title: 'Could Not Open Photos',
      message: 'Please try selecting an image again.',
    });
  }
}
