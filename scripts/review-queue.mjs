#!/usr/bin/env node
/**
 * TileCraft Moderation & Reports Review Queue CLI
 *
 * Inspect pending or reported puzzles and approve, restore, reject, or unpublish them
 * via the `moderate-puzzle` admin endpoint.
 *
 * Required environment variables (in .env or shell — never commit secrets):
 *   EXPO_PUBLIC_SUPABASE_URL       (or SUPABASE_URL)
 *   EXPO_PUBLIC_SUPABASE_ANON_KEY
 *   ADMIN_ACCESS_TOKEN             (verified Supabase Auth Bearer JWT for an admin in public.admins)
 *
 * Usage:
 *   node scripts/review-queue.mjs list [pending|reported|approved|rejected]
 *   node scripts/review-queue.mjs approve <puzzleId> [--mild-action] [--clear-copyright] [--note "..."]
 *   node scripts/review-queue.mjs restore <puzzleId> [--keep-copyright] [--note "..."]
 *   node scripts/review-queue.mjs reject <puzzleId> --reason "<short reason>" [--note "..."]
 *   node scripts/review-queue.mjs remove <puzzleId> [--reason "copyright"] [--delete-file] [--note "..."]
 *   node scripts/review-queue.mjs unpublish --batch <id1,id2,...> [--reason "copyright"] [--note "..."]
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
const ADMIN_ACCESS_TOKEN = process.env.ADMIN_ACCESS_TOKEN || '';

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
  if (!ADMIN_ACCESS_TOKEN) {
    throw new Error('Missing ADMIN_ACCESS_TOKEN (verified Supabase admin JWT) in environment.');
  }

  const res = await fetch(`${SUPABASE_URL}/functions/v1/moderate-puzzle`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${ADMIN_ACCESS_TOKEN}`,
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
    console.log(`TileCraft Review Queue & Reports CLI
  node scripts/review-queue.mjs list [pending|reported|approved|rejected]
  node scripts/review-queue.mjs approve <puzzleId> [--mild-action] [--clear-copyright] [--note "..."]
  node scripts/review-queue.mjs restore <puzzleId> [--keep-copyright] [--note "..."]
  node scripts/review-queue.mjs reject <puzzleId> --reason "<short reason>" [--note "..."]
  node scripts/review-queue.mjs remove <puzzleId> [--reason "copyright"] [--delete-file] [--note "..."]
  node scripts/review-queue.mjs unpublish --batch <id1,id2,...> [--reason "copyright"] [--note "..."]`);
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
      const lines = [
        `ID:      ${item.puzzle_id}`,
        `Title:   ${item.title} (by ${item.creator_name})`,
        `Source:  ${item.source} | Status: ${item.status} | Reports: ${item.report_count} [${(item.report_reasons || []).join(', ')}]`,
        `Image:   ${item.image_url}`,
        `Scores:  ${JSON.stringify(item.scores || {})}`,
        `Label:   ${item.proposed_content_label || 'none'}`,
        `Created: ${item.created_at}`,
      ];
      if (Array.isArray(item.reports) && item.reports.length > 0) {
        lines.push('Reports detail:');
        for (const r of item.reports) {
          lines.push(
            `  - [${r.reason}] device=${r.reporter_device_id || 'legacy'} at=${r.created_at}${r.details ? ` note="${r.details}"` : ''}`
          );
        }
      }
      lines.push('----------------------------------------------------------------');
      console.log(lines.join('\n'));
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

  if (cmd === 'restore') {
    const puzzleId = positional[0];
    if (!puzzleId) throw new Error('Usage: restore <puzzleId> [--keep-copyright] [--note "..."]');
    const res = await invokeAdmin({
      action: 'restore',
      puzzleId,
      clearCopyrightFlag: !flags['keep-copyright'],
      note: typeof flags.note === 'string' ? flags.note : undefined,
      reviewer: process.env.USER || process.env.USERNAME || 'admin',
    });
    console.log('Restored:', JSON.stringify(res, null, 2));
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

  if (cmd === 'remove' || cmd === 'unpublish') {
    const ids =
      typeof flags.batch === 'string'
        ? flags.batch
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : positional;

    if (ids.length === 0) {
      throw new Error(
        'Usage: remove <puzzleId> [--reason "copyright"] [--delete-file] [--note "..."]  OR  unpublish --batch id1,id2,...'
      );
    }

    const reviewer = process.env.USER || process.env.USERNAME || 'admin';
    for (const id of ids) {
      const res = await invokeAdmin({
        action: 'unpublish',
        puzzleId: id,
        shortReason: typeof flags.reason === 'string' ? flags.reason : 'copyright review',
        note: typeof flags.note === 'string' ? flags.note : undefined,
        deleteFile: Boolean(flags['delete-file']),
        reviewer,
      });
      console.log('Unpublished:', JSON.stringify(res));
    }
    return;
  }

  throw new Error(`Unknown command "${cmd}". Run with --help.`);
}

main().catch((err) => {
  console.error('Review Queue Error:', err.message);
  process.exitCode = 1;
});
