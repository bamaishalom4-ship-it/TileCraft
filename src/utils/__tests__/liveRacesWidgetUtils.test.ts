import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PUSH_DISMISS_COOLDOWN_MS,
  countActiveLiveRaces,
  evaluateHostPushPrePrompt,
  formatLiveRacesLabel,
  formatPushGrantedRate,
  shouldShowBoardsTabDot,
  shouldShowLiveRacesWidget,
  shouldThrottleHomeRefresh,
} from '../liveRacesWidgetUtils';
import {
  base64UrlEncode,
  buildVapidAuthorizationHeader,
  encryptWebPushPayload,
  generateVapidKeyPair,
  sendWebPushMessage,
} from '../webPushCrypto';
import { sanitizeAnalyticsEvent } from '../analyticsSanitizer';
import type { BoardRoomListing } from '../../types/onlineDuel';

function makeListing(id: string, expiresInMs: number, nowMs: number): BoardRoomListing {
  return {
    sessionId: id,
    nickname: 'HostOne',
    gridSize: 3,
    photoThumbUrl: 'https://example.com/p.jpg',
    sponsorId: null,
    postedAt: new Date(nowMs - 30_000).toISOString(),
    expiresAt: new Date(nowMs + expiresInMs).toISOString(),
  };
}

describe('Live Races Widget & Boards Tab Dot', () => {
  it('counts only non-expired listings and returns 0 when Board Room kill switch is off', () => {
    const now = 1_800_000_000_000;
    const listings = [
      makeListing('s1', 120_000, now),
      makeListing('s2', -5_000, now), // expired
      makeListing('s3', 45_000, now),
    ];

    assert.equal(countActiveLiveRaces(listings, true, now), 2);
    assert.equal(countActiveLiveRaces(listings, false, now), 0);
    assert.equal(countActiveLiveRaces(listings, true, now, new Set(['s1'])), 1);
    assert.equal(formatLiveRacesLabel(1), '1 open race');
    assert.equal(formatLiveRacesLabel(2), '2 open races');
  });

  it('respects session dismiss for pill while keeping Boards tab dot tied to count and kill switch', () => {
    assert.equal(
      shouldShowLiveRacesWidget({ openCount: 2, boardRoomEnabled: true, dismissedForSession: false }),
      true
    );
    assert.equal(
      shouldShowLiveRacesWidget({ openCount: 2, boardRoomEnabled: true, dismissedForSession: true }),
      false
    );
    assert.equal(
      shouldShowLiveRacesWidget({ openCount: 0, boardRoomEnabled: true, dismissedForSession: false }),
      false
    );
    assert.equal(
      shouldShowLiveRacesWidget({ openCount: 2, boardRoomEnabled: false, dismissedForSession: false }),
      false
    );
    assert.equal(shouldShowBoardsTabDot({ openCount: 1, boardRoomEnabled: true }), true);
    assert.equal(shouldShowBoardsTabDot({ openCount: 1, boardRoomEnabled: false }), false);
    assert.equal(shouldShowBoardsTabDot({ openCount: 0, boardRoomEnabled: true }), false);
  });

  it('throttles Home focus refreshes to at least 30 seconds', () => {
    const t0 = 1_800_000_000_000;
    assert.equal(shouldThrottleHomeRefresh(null, t0), false);
    assert.equal(shouldThrottleHomeRefresh(t0 - 10_000, t0), true);
    assert.equal(shouldThrottleHomeRefresh(t0 - 29_999, t0), true);
    assert.equal(shouldThrottleHomeRefresh(t0 - 30_000, t0), false);
  });
});

describe('Host Push Permission Pre-Prompt Flow', () => {
  const now = 1_800_000_000_000;

  it('shows pre-prompt only when hosting with Board Room toggle on and alerts enabled', () => {
    assert.deepEqual(
      evaluateHostPushPrePrompt({
        raceAlertsEnabled: true,
        postedToBoard: true,
        browserPermission: 'default',
        hasActiveSubscription: false,
        isIosNotInstalled: false,
        pushSupported: true,
        dismissedAtMs: null,
        nowMs: now,
      }),
      { show: true, mode: 'prompt' }
    );

    assert.deepEqual(
      evaluateHostPushPrePrompt({
        raceAlertsEnabled: true,
        postedToBoard: false,
        browserPermission: 'default',
        hasActiveSubscription: false,
        isIosNotInstalled: false,
        pushSupported: true,
        dismissedAtMs: null,
        nowMs: now,
      }),
      { show: false, mode: 'none' }
    );

    assert.deepEqual(
      evaluateHostPushPrePrompt({
        raceAlertsEnabled: false,
        postedToBoard: true,
        browserPermission: 'default',
        hasActiveSubscription: false,
        isIosNotInstalled: false,
        pushSupported: true,
        dismissedAtMs: null,
        nowMs: now,
      }),
      { show: false, mode: 'none' }
    );
  });

  it('enforces 7-day cooldown after Not now and never re-prompts after browser denial', () => {
    assert.deepEqual(
      evaluateHostPushPrePrompt({
        raceAlertsEnabled: true,
        postedToBoard: true,
        browserPermission: 'default',
        hasActiveSubscription: false,
        isIosNotInstalled: false,
        pushSupported: true,
        dismissedAtMs: now - (PUSH_DISMISS_COOLDOWN_MS - 10_000),
        nowMs: now,
      }),
      { show: false, mode: 'none' }
    );

    assert.deepEqual(
      evaluateHostPushPrePrompt({
        raceAlertsEnabled: true,
        postedToBoard: true,
        browserPermission: 'default',
        hasActiveSubscription: false,
        isIosNotInstalled: false,
        pushSupported: true,
        dismissedAtMs: now - (PUSH_DISMISS_COOLDOWN_MS + 1_000),
        nowMs: now,
      }),
      { show: true, mode: 'prompt' }
    );

    assert.deepEqual(
      evaluateHostPushPrePrompt({
        raceAlertsEnabled: true,
        postedToBoard: true,
        browserPermission: 'denied',
        hasActiveSubscription: false,
        isIosNotInstalled: false,
        pushSupported: true,
        dismissedAtMs: null,
        nowMs: now,
      }),
      { show: false, mode: 'none' }
    );
  });

  it('shows iOS Home Screen hint on iPhone/iPad when PWA is not installed', () => {
    assert.deepEqual(
      evaluateHostPushPrePrompt({
        raceAlertsEnabled: true,
        postedToBoard: true,
        browserPermission: 'unsupported',
        hasActiveSubscription: false,
        isIosNotInstalled: true,
        pushSupported: false,
        dismissedAtMs: null,
        nowMs: now,
      }),
      { show: true, mode: 'ios_install_hint' }
    );
  });

  it('formats granted rate safely with dash on zero denominator and sanitizes new analytics events', () => {
    assert.equal(formatPushGrantedRate(0, 0), '—');
    assert.equal(formatPushGrantedRate(3, 4), '75.0%');

    assert.deepEqual(sanitizeAnalyticsEvent('push_prompt_shown', { ignored: 'pii' }), {
      name: 'push_prompt_shown',
      props: {},
    });
    assert.deepEqual(sanitizeAnalyticsEvent('push_permission_result', { result: 'granted' }), {
      name: 'push_permission_result',
      props: { result: 'granted' },
    });
    assert.equal(sanitizeAnalyticsEvent('push_permission_result', { result: 'invalid' }), null);
    assert.deepEqual(sanitizeAnalyticsEvent('board_widget_tap', { screen: 'home', bad: 1 }), {
      name: 'board_widget_tap',
      props: { screen: 'home' },
    });
  });
});

describe('Web Push RFC 8291/8292 Crypto Helpers', () => {
  it('generates VAPID P-256 keys, signs ES256 header, encrypts aes128gcm payload, and detects 410 expiry', async () => {
    const vapid = await generateVapidKeyPair();
    assert.ok(vapid.publicKey.length >= 80);
    assert.ok(vapid.privateKey.length >= 40);

    // Create a mock browser P-256 subscriber keypair + 16-byte auth secret
    const uaPair = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits']
    );
    const uaPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', uaPair.publicKey));
    const authSecret = crypto.getRandomValues(new Uint8Array(16));
    const sub = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/mock-token-123456',
      p256dh: base64UrlEncode(uaPubRaw),
      auth: base64UrlEncode(authSecret),
    };

    const authHeader = await buildVapidAuthorizationHeader(sub.endpoint, {
      ...vapid,
      subject: 'mailto:madebykubo@gmail.com',
    });
    assert.match(authHeader, /^vapid t=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+, k=[A-Za-z0-9_-]+$/);

    const encrypted = await encryptWebPushPayload(
      JSON.stringify({ title: 'TileCraft', body: 'Zen wants to race you' }),
      sub
    );
    // RFC 8188 header is 16 (salt) + 4 (rs) + 1 (idlen=65) + 65 (key) = 86 bytes + ciphertext
    assert.ok(encrypted.byteLength > 100);
    assert.equal(encrypted[20], 65);

    let capturedHeaders: Record<string, string> = {};
    const res = await sendWebPushMessage({
      subscription: sub,
      payload: { title: 'TileCraft', body: 'Zen wants to race you' },
      vapid: { ...vapid, subject: 'mailto:madebykubo@gmail.com' },
      ttlSeconds: 60,
      topic: 'tc-board-abc123',
      fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
        capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
        return new Response('', { status: 410 });
      }) as typeof fetch,
    });

    assert.equal(res.ok, false);
    assert.equal(res.status, 410);
    assert.equal(res.expired, true);
    assert.equal(capturedHeaders.TTL, '60');
    assert.equal(capturedHeaders.Topic, 'tc-board-abc123');
    assert.equal(capturedHeaders['Content-Encoding'], 'aes128gcm');
  });
});
