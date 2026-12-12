import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useAppStore } from '../store/useAppStore';
import { useOnlineDuelStore } from '../store/useOnlineDuelStore';
import { COLORS, FONTS } from '../theme/tokens';

interface OpenRaceResumeRowProps {
  visible?: boolean;
  testIDPrefix?: string;
}

/**
 * Compact neutral graphite return row shown on Home and Boards whenever the
 * player has an open or in-progress host race on the server.
 * - Never uses the orange CTA color (preserves single orange CTA per screen).
 * - Auto-hides and re-checks server when the race expires, ends, or is cancelled.
 */
export const OpenRaceResumeRow: React.FC<OpenRaceResumeRowProps> = ({
  visible = true,
  testIDPrefix = 'open-race',
}) => {
  const myOpenRace = useOnlineDuelStore((s) => s.myOpenRace);
  const serverOffsetMs = useOnlineDuelStore((s) => s.serverOffsetMs);
  const busy = useOnlineDuelStore((s) => s.busy);
  const refreshMyOpenRace = useOnlineDuelStore((s) => s.refreshMyOpenRace);
  const resumeMyOpenRace = useOnlineDuelStore((s) => s.resumeMyOpenRace);
  const navigate = useAppStore((s) => s.navigate);

  const [resuming, setResuming] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!visible) return;
    refreshMyOpenRace().catch(() => {});
  }, [visible, refreshMyOpenRace]);

  useEffect(() => {
    if (!visible || !myOpenRace) return;
    const timer = setInterval(() => {
      const curNow = Date.now();
      setNowMs(curNow);
      const expMs = new Date(myOpenRace.expiresAt).getTime();
      if (Number.isFinite(expMs) && curNow + serverOffsetMs >= expMs) {
        refreshMyOpenRace().catch(() => {});
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [visible, myOpenRace, serverOffsetMs, refreshMyOpenRace]);

  if (!myOpenRace) return null;

  const isActiveStatus =
    myOpenRace.status === 'waiting' ||
    myOpenRace.status === 'countdown' ||
    myOpenRace.status === 'playing';
  const expMs = new Date(myOpenRace.expiresAt).getTime();
  const isExpired = Number.isFinite(expMs) && nowMs + serverOffsetMs >= expMs;

  if (!isActiveStatus || isExpired) {
    return null;
  }

  const pendingCount = myOpenRace.boardRoom?.pendingRequests?.length ?? 0;
  const metaLabel =
    pendingCount > 0
      ? `${myOpenRace.gridSize}×${myOpenRace.gridSize} · #${myOpenRace.code} · ${pendingCount} waiting`
      : myOpenRace.status === 'playing' || myOpenRace.status === 'countdown'
      ? `${myOpenRace.gridSize}×${myOpenRace.gridSize} · #${myOpenRace.code} · Live`
      : `${myOpenRace.gridSize}×${myOpenRace.gridSize} · #${myOpenRace.code}`;

  const handleResume = async () => {
    if (resuming || busy) return;
    setResuming(true);
    try {
      const res = await resumeMyOpenRace(myOpenRace.id);
      if (!res.ok || !res.session) return;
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
      setResuming(false);
    }
  };

  return (
    <Pressable
      testID={`${testIDPrefix}-resume-row`}
      onPress={handleResume}
      disabled={resuming || busy}
      role="button"
      accessibilityRole="button"
      accessibilityLabel={`Your race is open, ${metaLabel}. Resume`}
      style={({ pressed }) => [
        styles.row,
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.liveDot} />
      <View style={styles.textWrap}>
        <Text style={styles.title} numberOfLines={1}>
          Your race is open
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {metaLabel}
        </Text>
      </View>
      <View testID={`${testIDPrefix}-resume-btn`} style={styles.resumePill}>
        <Text style={styles.resumePillText}>
          {resuming ? '...' : 'Resume'}
        </Text>
      </View>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#1A1D24',
    borderWidth: 1,
    borderColor: 'rgba(94, 234, 212, 0.34)',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  pressed: {
    opacity: 0.85,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#34D399',
  },
  textWrap: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  meta: {
    color: COLORS.textSecondary,
    fontSize: 11,
    marginTop: 1,
  },
  resumePill: {
    backgroundColor: '#272B35',
    borderWidth: 1,
    borderColor: 'rgba(244, 243, 239, 0.22)',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  resumePillText: {
    fontFamily: FONTS.body,
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '700',
  },
});
