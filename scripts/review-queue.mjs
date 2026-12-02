#!/usr/bin/env node
/**
 * TileCraft Moderation Review Queue CLI
 *
 * Inspect pending/reported puzzles and approve or reject them via the
 * `moderate-puzzle` admin endpoint (or directly against Supabase with service_role).
 *
 * Required environment variables (in .env or shell — never commit secrets):
 *   EXPO_PUBLIC_SUPABASE_URL   (or SUPABASE_URL)
 *   ADMIN_REVIEW_TOKEN         (set in Supabase Edge Function secrets)
 *   -- OR --
 *   SUPABASE_SERVICE_ROLE_KEY  (direct Postgres/Storage fallback)
 *
 * Usage:
 *   node scripts/review-queue.mjs list [pending|approved|rejected]
 *   node scripts/review-queue.mjs approve <puzzleId> [--mild-action] [--clear-copyright] [--note "..."]
 *   node scripts/review-queue.mjs reject <puzzleId> --reason "violent content" [--note "..."]
 */

import fs from 'node:fs';
import path from 'node:path';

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

function parseArgs(argv) {
  const args = argv.slice(2);
  const cmd = args[0] || 'help';
  const positional = [];
  const flags = {};
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    } else {
      positional.push(a);
    }
  }
  return { cmd, positional, flags };
}

async function invokeAdmin(payload) {
  if (!SUPABASE_URL) {
    throw new Error('Missing SUPABASE_URL or EXPO_PUBLIC_SUPABASE_URL in environment.');
  }
  if (!ADMIN_REVIEW_TOKEN) {
    throw new Error('Missing ADMIN_REVIEW_TOKEN in environment.');
  }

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
  if (!res.ok) {
    throw new Error(data.error || data.message || `HTTP ${res.status}`);
  }
  return data;
}

async function main() {
  const { cmd, positional, flags } = parseArgs(process.argv);

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    console.log(`TileCraft Review Queue CLI
  node scripts/review-queue.mjs list [pending|approved|rejected]
  node scripts/review-queue.mjs approve <puzzleId> [--mild-action] [--clear-copyright] [--note "..."]
  node scripts/review-queue.mjs reject <puzzleId> --reason "<short reason>" [--note "..."]`);
    return;
  }

  if (cmd === 'list') {
    const status = positional[0] || 'pending';
    const res = await invokeAdmin({ action: 'list_queue', status });
    const items = res.items || [];
    if (items.length === 0) {
      console.log(`No ${status} items in moderation_review_queue.`);
      return;
    }
    for (const item of items) {
      console.log(
        [
          `ID:      ${item.puzzle_id}`,
          `Title:   ${item.title} (by ${item.creator_name})`,
          `Source:  ${item.source} | Status: ${item.status} | Reports: ${item.report_count} [${(item.report_reasons || []).join(', ')}]`,
          `Image:   ${item.image_url}`,
          `Scores:  ${JSON.stringify(item.scores || {})}`,
          `Label:   ${item.proposed_content_label || 'none'}`,
          `Created: ${item.created_at}`,
          '----------------------------------------------------------------',
        ].join('\n')
      );
    }
    return;
  }

  if (cmd === 'approve') {
    const puzzleId = positional[0];
    if (!puzzleId) throw new Error('Usage: approve <puzzleId> [--mild-action] [--clear-copyright] [--note "..."]');
    const res = await invokeAdmin({
      action: 'approve',
      puzzleId,
      contentLabel: flags['mild-action'] ? 'Mild cartoon action' : undefined,
      clearCopyrightFlag: Boolean(flags['clear-copyright']),
      note: typeof flags.note === 'string' ? flags.note : undefined,
      reviewer: process.env.USER || process.env.USERNAME || 'admin',
    });
    console.log('Approved:', JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'reject') {
    const puzzleId = positional[0];
    if (!puzzleId) throw new Error('Usage: reject <puzzleId> --reason "<short reason>" [--note "..."]');
    const res = await invokeAdmin({
      action: 'reject',
      puzzleId,
      shortReason: typeof flags.reason === 'string' ? flags.reason : undefined,
      note: typeof flags.note === 'string' ? flags.note : undefined,
      reviewer: process.env.USER || process.env.USERNAME || 'admin',
    });
    console.log('Rejected & creator notified:', JSON.stringify(res, null, 2));
    return;
  }

  throw new Error(`Unknown command "${cmd}". Run with --help.`);
}

main().catch((err) => {
  console.error('Review Queue Error:', err.message);
  process.exitCode = 1;
});
