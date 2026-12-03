#!/usr/bin/env node
/**
 * TileCraft One-Time 256px WebP Thumbnail Backfill Script
 *
 * Generates a real 256×256 WebP thumbnail for every existing published puzzle
 * that does not yet have one, stores it right beside the original in Supabase Storage
 * (`<base>_thumb.webp`) with `Cache-Control: max-age=31536000`, and updates
 * `puzzles.thumbnail_url`.
 *
 * Zero external npm dependencies — uses local Chrome/Edge headless canvas WebP encoding.
 *
 * Environment variables (read from .env or shell):
 *   EXPO_PUBLIC_SUPABASE_URL       (or SUPABASE_URL)
 *   EXPO_PUBLIC_SUPABASE_ANON_KEY
 *   ADMIN_REVIEW_TOKEN             (preferred: uploads via moderate-puzzle admin action)
 *   -- OR --
 *   SUPABASE_SERVICE_ROLE_KEY      (optional direct Storage/REST fallback)
 *
 * Usage:
 *   node scripts/backfill-thumbnails.mjs --dry-run
 *   node scripts/backfill-thumbnails.mjs
 *   node scripts/backfill-thumbnails.mjs --force
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) process.env[key] = val;
  }
}

loadDotEnv();

const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.EXPO_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';
const ADMIN_REVIEW_TOKEN = process.env.ADMIN_REVIEW_TOKEN || '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const ARGS = new Set(process.argv.slice(2));
const DRY_RUN = ARGS.has('--dry-run');
const FORCE = ARGS.has('--force');
const THUMB_SIZE = 256;
const WEBP_QUALITY = 0.78;
const CACHE_CONTROL = '31536000';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error(
    'Could not find Chrome/Chromium/Edge for WebP encoding. Set CHROME_PATH env var.'
  );
}

function deriveSiblingThumbPath(storagePath) {
  const clean = String(storagePath || '').trim();
  if (/_thumb\.webp$/i.test(clean)) return clean;
  const dot = clean.lastIndexOf('.');
  const slash = clean.lastIndexOf('/');
  return dot > slash ? `${clean.slice(0, dot)}_thumb.webp` : `${clean}_thumb.webp`;
}

async function invokeAdmin(payload) {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/moderate-puzzle`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      'x-admin-token': ADMIN_REVIEW_TOKEN,
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || data.message || `HTTP ${res.status}`);
  return data;
}

async function fetchPuzzlesToBackfill() {
  if (SERVICE_ROLE_KEY) {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/puzzles?select=id,title,image_url,storage_path,thumbnail_url,moderation_status&moderation_status=in.(approved,pending)&order=created_at.desc&limit=200`,
      {
        headers: {
          apikey: SERVICE_ROLE_KEY,
          Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
        },
      }
    );
    if (res.ok) return await res.json();
    // Retry without thumbnail_url if migration 007 not applied yet
    const fb = await fetch(
      `${SUPABASE_URL}/rest/v1/puzzles?select=id,title,image_url,storage_path,moderation_status&moderation_status=in.(approved,pending)&order=created_at.desc&limit=200`,
      {
        headers: {
          apikey: SERVICE_ROLE_KEY,
          Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
        },
      }
    );
    if (!fb.ok) throw new Error(`REST list failed: HTTP ${fb.status}`);
    return await fb.json();
  }

  if (!ADMIN_REVIEW_TOKEN) {
    throw new Error('Set ADMIN_REVIEW_TOKEN (or SUPABASE_SERVICE_ROLE_KEY) in .env.');
  }
  const res = await invokeAdmin({ action: 'list_for_thumbnail_backfill' });
  return res.items || [];
}

async function uploadBackfilledThumb(puzzleId, thumbPath, base64Webp) {
  if (SERVICE_ROLE_KEY) {
    const bytes = Buffer.from(base64Webp, 'base64');
    const up = await fetch(
      `${SUPABASE_URL}/storage/v1/object/puzzle-images/${thumbPath}`,
      {
        method: 'POST',
        headers: {
          apikey: SERVICE_ROLE_KEY,
          Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
          'Content-Type': 'image/webp',
          'Cache-Control': CACHE_CONTROL,
          'x-upsert': 'true',
        },
        body: bytes,
      }
    );
    if (!up.ok) throw new Error(`Storage upload failed: HTTP ${up.status} ${await up.text()}`);
    const publicUrl = `${SUPABASE_URL}/storage/v1/object/public/puzzle-images/${thumbPath}`;
    await fetch(`${SUPABASE_URL}/rest/v1/puzzles?id=eq.${encodeURIComponent(puzzleId)}`, {
      method: 'PATCH',
      headers: {
        apikey: SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ thumbnail_url: publicUrl }),
    }).catch(() => {});
    return { thumbnailUrl: publicUrl, bytes: bytes.length };
  }

  return await invokeAdmin({
    action: 'save_backfilled_thumbnail',
    puzzleId,
    thumbPath,
    base64Webp,
  });
}

async function startHeadlessWebpEncoder() {
  const exe = findBrowserExecutable();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-webp-enc-'));
  const port = 9780 + Math.floor(Math.random() * 100);
  const proc = spawn(
    exe,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    await sleep(150);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      wsUrl = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl;
      if (wsUrl) break;
    } catch {}
  }
  if (!wsUrl) {
    proc.kill('SIGKILL');
    throw new Error('Headless browser failed to start for WebP encoding.');
  }

  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });

  let nid = 1;
  const pend = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pend.has(msg.id)) {
      const { res, rej } = pend.get(msg.id);
      pend.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message));
      else res(msg.result);
    }
  });
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const id = nid++;
      pend.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params }));
    });
  await send('Runtime.enable');

  return {
    async encodeToWebp256(dataUrl) {
      const r = await send('Runtime.evaluate', {
        awaitPromise: true,
        returnByValue: true,
        expression: `(async () => {
          const img = await new Promise((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('decode failed'));
            el.src = ${JSON.stringify(dataUrl)};
          });
          const c = document.createElement('canvas');
          c.width = ${THUMB_SIZE};
          c.height = ${THUMB_SIZE};
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0, ${THUMB_SIZE}, ${THUMB_SIZE});
          const out = c.toDataURL('image/webp', ${WEBP_QUALITY});
          if (!out.startsWith('data:image/webp;base64,')) throw new Error('WebP encoding unavailable');
          return out.slice('data:image/webp;base64,'.length);
        })()`,
      });
      if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.text || 'Canvas WebP encode error');
      }
      return r.result.value;
    },
    close() {
      try { ws.close(); } catch {}
      try { proc.kill('SIGKILL'); } catch {}
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    },
  };
}

async function main() {
  if (!SUPABASE_URL) {
    throw new Error('Missing EXPO_PUBLIC_SUPABASE_URL or SUPABASE_URL in environment.');
  }

  const items = await fetchPuzzlesToBackfill();
  console.log(`Found ${items.length} published/pending puzzles.`);

  const todo = [];
  for (const item of items) {
    if (!item.storage_path || !item.image_url) continue;
    const thumbPath = deriveSiblingThumbPath(item.storage_path);
    const thumbUrl = `${SUPABASE_URL}/storage/v1/object/public/puzzle-images/${thumbPath}`;

    if (!FORCE && item.thumbnail_url) {
      continue;
    }

    // Check if sibling _thumb.webp already exists in Storage
    if (!FORCE) {
      try {
        const head = await fetch(thumbUrl, { method: 'HEAD' });
        if (head.ok) {
          console.log(`[skip] ${item.title} (${item.id}) — sibling _thumb.webp already exists`);
          continue;
        }
      } catch {}
    }

    todo.push({ ...item, thumbPath });
  }

  console.log(`Need 256px WebP thumbnails for ${todo.length} puzzle(s).`);
  if (todo.length === 0 || DRY_RUN) {
    for (const item of todo) {
      console.log(`[dry-run] Would generate ${item.thumbPath} for "${item.title}" (${item.id})`);
    }
    return;
  }

  const encoder = await startHeadlessWebpEncoder();
  let success = 0;
  let failed = 0;

  try {
    for (const item of todo) {
      try {
        const imgRes = await fetch(item.image_url);
        if (!imgRes.ok) throw new Error(`Download failed HTTP ${imgRes.status}`);
        const contentType = imgRes.headers.get('content-type') || 'image/jpeg';
        const origBytes = Buffer.from(await imgRes.arrayBuffer());
        const dataUrl = `data:${contentType};base64,${origBytes.toString('base64')}`;

        const base64Webp = await encoder.encodeToWebp256(dataUrl);
        const saved = await uploadBackfilledThumb(item.id, item.thumbPath, base64Webp);
        const kbOrig = (origBytes.length / 1024).toFixed(1);
        const kbThumb = ((saved.bytes || Buffer.from(base64Webp, 'base64').length) / 1024).toFixed(1);
        console.log(
          `[ok] "${item.title}" (${item.id}): ${kbOrig} KB -> ${kbThumb} KB WebP (${item.thumbPath})`
        );
        success++;
      } catch (err) {
        console.error(`[fail] "${item.title}" (${item.id}):`, err.message);
        failed++;
      }
    }
  } finally {
    encoder.close();
  }

  console.log(`Done! Backfilled ${success} thumbnails, ${failed} failed.`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('Backfill Error:', err.message);
  process.exitCode = 1;
});
