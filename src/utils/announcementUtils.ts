export interface ActiveAnnouncement {
  id: string;
  title: string;
  message: string;
  startsAt: string;
  endsAt: string | null;
  isEnabled: boolean;
  deletedAt?: string | null;
  createdAt?: string;
}

/**
 * Pure filter returning the most recent active, enabled, non-deleted,
 * undismissed announcement whose date window covers `nowMs`.
 */
export function selectActiveAnnouncement(
  announcements: ActiveAnnouncement[],
  dismissedIds: ReadonlySet<string>,
  nowMs: number = Date.now()
): ActiveAnnouncement | null {
  const eligible = announcements.filter((item) => {
    if (!item || !item.id) return false;
    if (dismissedIds.has(item.id)) return false;
    if (!item.isEnabled) return false;
    if (item.deletedAt) return false;

    const startMs = Date.parse(item.startsAt);
    if (Number.isNaN(startMs) || startMs > nowMs) return false;

    if (item.endsAt) {
      const endMs = Date.parse(item.endsAt);
      if (Number.isNaN(endMs) || endMs < nowMs) return false;
    }

    return item.title.trim().length > 0 && item.message.trim().length > 0;
  });

  if (eligible.length === 0) return null;

  eligible.sort((a, b) => {
    const startDiff = Date.parse(b.startsAt) - Date.parse(a.startsAt);
    if (startDiff !== 0) return startDiff;
    const createdA = a.createdAt ? Date.parse(a.createdAt) : 0;
    const createdB = b.createdAt ? Date.parse(b.createdAt) : 0;
    return createdB - createdA;
  });

  return eligible[0];
}
