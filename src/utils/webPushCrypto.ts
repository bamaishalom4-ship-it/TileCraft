/**
 * Zero-dependency Web Push RFC 8292 (VAPID ES256 JWT) + RFC 8291 (`aes128gcm`)
 * implementation using standard Web Crypto API (`crypto.subtle`).
 * Works identically in Deno (Supabase Edge Functions) and Node.js 20+.
 *
 * SECURITY: Never log or return raw VAPID private keys or subscriber secrets.
 */

export interface WebPushSubscriptionKeys {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface VapidConfig {
  publicKey: string; // base64url uncompressed 65-byte P-256 public key
  privateKey: string; // base64url 32-byte raw P-256 private scalar d
  subject: string; // e.g. mailto:madebykubo@gmail.com
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(str: string): Uint8Array {
  const clean = str.trim().replace(/-/g, '+').replace(/_/g, '/');
  const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
  const binary = atob(clean + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes.buffer.slice(keyBytes.byteOffset, keyBytes.byteOffset + keyBytes.byteLength) as ArrayBuffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
  );
  return new Uint8Array(sig);
}

async function hkdf(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  length: number
): Promise<Uint8Array> {
  const prk = await hmacSha256(salt, ikm);
  const t = await hmacSha256(prk, concatBytes(info, new Uint8Array([1])));
  return t.slice(0, length);
}

/**
 * Generates a fresh P-256 VAPID keypair encoded as base64url strings.
 * Public key: 65-byte uncompressed EC point (`0x04 || x || y`).
 * Private key: 32-byte raw scalar `d`.
 */
export async function generateVapidKeyPair(): Promise<{
  publicKey: string;
  privateKey: string;
}> {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  if (!jwk.x || !jwk.y || !jwk.d) {
    throw new Error('Failed to export P-256 VAPID keypair');
  }
  const x = base64UrlDecode(jwk.x);
  const y = base64UrlDecode(jwk.y);
  const pubRaw = concatBytes(new Uint8Array([0x04]), x, y);
  return {
    publicKey: base64UrlEncode(pubRaw),
    privateKey: jwk.d,
  };
}

/**
 * Builds an RFC 8292 `vapid t=<jwt>, k=<pub>` Authorization header for a push endpoint origin.
 */
export async function buildVapidAuthorizationHeader(
  endpoint: string,
  vapid: VapidConfig,
  ttlSeconds: number = 12 * 60 * 60
): Promise<string> {
  const origin = new URL(endpoint).origin;
  const pubBytes = base64UrlDecode(vapid.publicKey);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('Invalid VAPID public key');
  }
  const x = base64UrlEncode(pubBytes.slice(1, 33));
  const y = base64UrlEncode(pubBytes.slice(33, 65));

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x,
      y,
      d: vapid.privateKey,
      ext: false,
    },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const enc = new TextEncoder();
  const headerB64 = base64UrlEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const exp = Math.floor(Date.now() / 1000) + Math.min(Math.max(60, ttlSeconds), 24 * 60 * 60);
  const payloadB64 = base64UrlEncode(
    enc.encode(JSON.stringify({ aud: origin, exp, sub: vapid.subject }))
  );
  const unsigned = `${headerB64}.${payloadB64}`;
  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    enc.encode(unsigned)
  );
  const jwt = `${unsigned}.${base64UrlEncode(new Uint8Array(sigBuf))}`;
  return `vapid t=${jwt}, k=${vapid.publicKey}`;
}

/**
 * Encrypts a UTF-8 Web Push payload using RFC 8291 `aes128gcm` content encoding.
 */
export async function encryptWebPushPayload(
  plaintext: string,
  subscription: Pick<WebPushSubscriptionKeys, 'p256dh' | 'auth'>
): Promise<Uint8Array> {
  const uaPublicBytes = base64UrlDecode(subscription.p256dh);
  const authSecret = base64UrlDecode(subscription.auth);
  if (uaPublicBytes.length !== 65 || uaPublicBytes[0] !== 0x04) {
    throw new Error('Invalid subscriber p256dh key');
  }
  if (authSecret.length !== 16) {
    throw new Error('Invalid subscriber auth secret');
  }

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes.buffer.slice(uaPublicBytes.byteOffset, uaPublicBytes.byteOffset + uaPublicBytes.byteLength) as ArrayBuffer,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  );

  const asKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const asPublicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey));
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaPublicKey },
      asKeyPair.privateKey,
      256
    )
  );

  const enc = new TextEncoder();
  const keyInfo = concatBytes(
    enc.encode('WebPush: info\0'),
    uaPublicBytes,
    asPublicRaw
  );
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const aesKey = await crypto.subtle.importKey(
    'raw',
    cek.buffer.slice(cek.byteOffset, cek.byteOffset + cek.byteLength) as ArrayBuffer,
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );

  // RFC 8188 record delimiter 0x02 marks the final record
  const padded = concatBytes(enc.encode(plaintext), new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce.buffer.slice(nonce.byteOffset, nonce.byteOffset + nonce.byteLength) as ArrayBuffer },
      aesKey,
      padded.buffer.slice(padded.byteOffset, padded.byteOffset + padded.byteLength) as ArrayBuffer
    )
  );

  // RFC 8188 header: salt(16) || rs(4, big-endian 4096) || idlen(1, 65) || keyid(65)
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096, false);
  const idLen = new Uint8Array([asPublicRaw.length]);
  return concatBytes(salt, rs, idLen, asPublicRaw, ciphertext);
}

/**
 * Sends a single encrypted Web Push message with RFC 8292 VAPID auth, TTL, and Topic collapse tag.
 */
export async function sendWebPushMessage(params: {
  subscription: WebPushSubscriptionKeys;
  payload: Record<string, unknown>;
  vapid: VapidConfig;
  ttlSeconds?: number;
  topic?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; status: number; expired: boolean }> {
  const ttl = Math.max(1, Math.min(86400, Math.floor(params.ttlSeconds ?? 60)));
  const authHeader = await buildVapidAuthorizationHeader(
    params.subscription.endpoint,
    params.vapid,
    12 * 60 * 60
  );
  const bodyBytes = await encryptWebPushPayload(
    JSON.stringify(params.payload),
    params.subscription
  );

  const headers: Record<string, string> = {
    Authorization: authHeader,
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    TTL: String(ttl),
    Urgency: 'high',
  };
  if (params.topic) {
    // RFC 8030 Topic max 32 URL-safe chars
    headers.Topic = params.topic.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
  }

  const doFetch = params.fetchImpl ?? fetch;
  const res = await doFetch(params.subscription.endpoint, {
    method: 'POST',
    headers,
    body: bodyBytes.buffer.slice(bodyBytes.byteOffset, bodyBytes.byteOffset + bodyBytes.byteLength) as ArrayBuffer,
  });

  const expired = res.status === 404 || res.status === 410;
  return {
    ok: res.status >= 200 && res.status < 300,
    status: res.status,
    expired,
  };
}
