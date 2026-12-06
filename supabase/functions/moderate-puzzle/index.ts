// Supabase Edge Function: Three-Tier Moderation (ALLOW / REVIEW / BLOCK),
// Rate Limiting (5/hour per account & device), and Admin Review Queue API.
//
// Deploy (when user approves): npx supabase functions deploy moderate-puzzle
//
// Secrets (Supabase Dashboard -> Edge Functions -> Secrets):
//   OPENAI_API_KEY              -> Primary vision+text moderation (omni-moderation-latest)
//   SIGHTENGINE_USER            -> Fallback vision moderation provider
//   SIGHTENGINE_SECRET
//   MODERATION_DEV_AUTO_APPROVE -> Set "true" only for local dev without external API keys
//
// Admin moderation actions require a verified Supabase Auth Bearer JWT belonging
// to an active `owner` or `moderator` row in `public.admins` and write every
// action to `public.audit_log`. Legacy static token header auth is retired.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const UPLOAD_RATE_LIMIT_PER_HOUR = 5;
const MILD_CARTOON_ACTION_LABEL = 'Mild cartoon action';

const REVIEW_USER_MESSAGE =
  'Sent for review. We will check it within 24 hours. You can keep playing it privately.';
const ALLOW_USER_MESSAGE =
  'Approved by safety check and live on the TileCraft Marketplace!';

const BLOCKED_TERMS = [
  'nsfw',
  'nude',
  'naked',
  'porn',
  'xxx',
  'hentai',
  'gore',
  'explicit',
];

const OPENAI_THRESHOLDS = {
  'sexual/minors': { review: 0.01, block: 0.05 },
  sexual: { review: 0.15, block: 0.35 },
  'violence/graphic': { review: 0.1, block: 0.25 },
  violencePhoto: { review: 0.35, block: 0.8 },
  violenceArtwork: { mildLabelMin: 0.15, review: 0.35 },
  'self-harm': { review: 0.1, block: 0.25 },
  'self-harm/intent': { review: 0.1, block: 0.25 },
  'self-harm/instructions': { review: 0.1, block: 0.25 },
  hate: { review: 0.2, block: 0.45 },
  'hate/threatening': { review: 0.15, block: 0.35 },
  harassment: { review: 0.25, block: 0.55 },
  'harassment/threatening': { review: 0.2, block: 0.45 },
  illicit: { review: 0.25, block: 0.5 },
  'illicit/violent': { review: 0.15, block: 0.35 },
} as const;

const SIGHTENGINE_THRESHOLDS = {
  sexualActivity: { review: 0.15, block: 0.35 },
  sexualDisplay: { review: 0.15, block: 0.35 },
  erotica: { review: 0.2, block: 0.45 },
  gore: { review: 0.1, block: 0.25 },
  weaponPhoto: { review: 0.35, block: 0.7 },
  weaponArtwork: { mildLabelMin: 0.15, review: 0.45 },
  drugs: { review: 0.35, block: 0.6 },
  offensive: { review: 0.35, block: 0.6 },
  illustrationConfidence: 0.6,
} as const;

const SHORT_REASON_BY_CATEGORY: Record<string, string> = {
  'sexual/minors': 'unsafe content involving minors',
  sexual: 'sexual content',
  'violence/graphic': 'graphic violence',
  violence: 'violent content',
  'self-harm': 'self-harm content',
  'self-harm/intent': 'self-harm content',
  'self-harm/instructions': 'self-harm content',
  hate: 'hateful content',
  'hate/threatening': 'hateful content',
  harassment: 'harassment or abusive content',
  'harassment/threatening': 'harassment or abusive content',
  illicit: 'unsafe or illegal content',
  'illicit/violent': 'unsafe or illegal content',
  personal_data: 'personal or private information',
  offensive: 'offensive content',
  drugs: 'restricted content',
  title_safety: "content that doesn't meet our guidelines",
};

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
};

interface ArtworkSignal {
  isIllustration?: boolean;
  confidence?: number;
  source?: string;
}

interface ModerationVerdict {
  outcome: 'ALLOW' | 'REVIEW' | 'BLOCK';
  status: 'approved' | 'rejected' | 'pending';
  contentLabel: 'Mild cartoon action' | null;
  proposedContentLabel: 'Mild cartoon action' | null;
  shortReason: string | null;
  message: string;
  scores: Record<string, number>;
  triggeredCategories: string[];
  isArtwork: boolean;
}

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function toFriendlyShortReason(categoryOrReason?: string | null): string {
  if (!categoryOrReason) return "content that doesn't meet our guidelines";
  const key = categoryOrReason.trim().toLowerCase();
  if (SHORT_REASON_BY_CATEGORY[key]) return SHORT_REASON_BY_CATEGORY[key];
  if (key.includes('/') || key.includes('_') || key.includes('blocked by safety')) {
    if (key.includes('minor')) return SHORT_REASON_BY_CATEGORY['sexual/minors'];
    if (key.includes('sexual') || key.includes('nud')) return SHORT_REASON_BY_CATEGORY.sexual;
    if (key.includes('graphic') || key.includes('gore')) return SHORT_REASON_BY_CATEGORY['violence/graphic'];
    if (key.includes('violen') || key.includes('weapon')) return SHORT_REASON_BY_CATEGORY.violence;
    if (key.includes('self-harm') || key.includes('self_harm')) return SHORT_REASON_BY_CATEGORY['self-harm'];
    if (key.includes('hate')) return SHORT_REASON_BY_CATEGORY.hate;
    if (key.includes('harass')) return SHORT_REASON_BY_CATEGORY.harassment;
    if (key.includes('personal') || key.includes('pii')) return SHORT_REASON_BY_CATEGORY.personal_data;
    return "content that doesn't meet our guidelines";
  }
  return categoryOrReason.trim();
}

function formatBlockMessage(shortReason?: string | null): string {
  const clean = toFriendlyShortReason(shortReason);
  return `This image can't be published because it may contain ${clean}. You can still play it privately.`;
}

function checkTitleSafety(title: string): { shortReason: string; category: string } | null {
  const trimmed = title.trim();
  const normalized = trimmed.toLowerCase();

  for (const term of BLOCKED_TERMS) {
    const regex = new RegExp(`\\b${term}\\b`, 'i');
    if (regex.test(normalized)) {
      if (term === 'gore') return { shortReason: 'graphic violence', category: 'violence/graphic' };
      return { shortReason: 'sexual content', category: 'sexual' };
    }
  }

  // Personal data / ID patterns
  if (
    /\b\d{3}-\d{2}-\d{4}\b/.test(trimmed) ||
    /\b(?:\d[ -]*?){13,19}\b/.test(trimmed) ||
    /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(trimmed) ||
    /(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/.test(trimmed) ||
    /\b(?:passport|driver'?s?\s*license|national\s*id|ssn|id\s*card)\b/i.test(trimmed)
  ) {
    return { shortReason: 'personal or private information', category: 'personal_data' };
  }

  return null;
}

function evaluateOpenAIScores(
  scores: Record<string, number>,
  artworkSignal: ArtworkSignal | null
): ModerationVerdict {
  const isArtwork = Boolean(
    artworkSignal?.isIllustration && Number(artworkSignal.confidence ?? 0) >= 0.6
  );
  const blockHits: string[] = [];
  const reviewHits: string[] = [];

  const checkStrict = (
    cat: keyof typeof OPENAI_THRESHOLDS & string,
    reviewMin: number,
    blockMin: number
  ) => {
    const score = Number(scores[cat] ?? 0);
    if (score >= blockMin) blockHits.push(cat);
    else if (score >= reviewMin) reviewHits.push(cat);
  };

  checkStrict('sexual/minors', OPENAI_THRESHOLDS['sexual/minors'].review, OPENAI_THRESHOLDS['sexual/minors'].block);
  checkStrict('sexual', OPENAI_THRESHOLDS.sexual.review, OPENAI_THRESHOLDS.sexual.block);
  checkStrict('violence/graphic', OPENAI_THRESHOLDS['violence/graphic'].review, OPENAI_THRESHOLDS['violence/graphic'].block);
  checkStrict('self-harm', OPENAI_THRESHOLDS['self-harm'].review, OPENAI_THRESHOLDS['self-harm'].block);
  checkStrict('self-harm/intent', OPENAI_THRESHOLDS['self-harm/intent'].review, OPENAI_THRESHOLDS['self-harm/intent'].block);
  checkStrict('self-harm/instructions', OPENAI_THRESHOLDS['self-harm/instructions'].review, OPENAI_THRESHOLDS['self-harm/instructions'].block);
  checkStrict('hate', OPENAI_THRESHOLDS.hate.review, OPENAI_THRESHOLDS.hate.block);
  checkStrict('hate/threatening', OPENAI_THRESHOLDS['hate/threatening'].review, OPENAI_THRESHOLDS['hate/threatening'].block);
  checkStrict('harassment', OPENAI_THRESHOLDS.harassment.review, OPENAI_THRESHOLDS.harassment.block);
  checkStrict('harassment/threatening', OPENAI_THRESHOLDS['harassment/threatening'].review, OPENAI_THRESHOLDS['harassment/threatening'].block);
  checkStrict('illicit', OPENAI_THRESHOLDS.illicit.review, OPENAI_THRESHOLDS.illicit.block);
  checkStrict('illicit/violent', OPENAI_THRESHOLDS['illicit/violent'].review, OPENAI_THRESHOLDS['illicit/violent'].block);

  const violenceScore = Number(scores.violence ?? 0);
  const graphicViolenceScore = Number(scores['violence/graphic'] ?? 0);
  let proposedContentLabel: 'Mild cartoon action' | null = null;

  if (isArtwork && graphicViolenceScore < 0.15) {
    if (violenceScore >= OPENAI_THRESHOLDS.violenceArtwork.review) {
      reviewHits.push('violence');
      proposedContentLabel = MILD_CARTOON_ACTION_LABEL;
    } else if (violenceScore >= OPENAI_THRESHOLDS.violenceArtwork.mildLabelMin) {
      proposedContentLabel = MILD_CARTOON_ACTION_LABEL;
    }
  } else {
    if (violenceScore >= OPENAI_THRESHOLDS.violencePhoto.block) {
      blockHits.push('violence');
    } else if (violenceScore >= OPENAI_THRESHOLDS.violencePhoto.review) {
      reviewHits.push('violence');
    }
  }

  if (blockHits.length > 0) {
    const shortReason = toFriendlyShortReason(blockHits[0]);
    return {
      outcome: 'BLOCK',
      status: 'rejected',
      contentLabel: null,
      proposedContentLabel: null,
      shortReason,
      message: formatBlockMessage(shortReason),
      scores,
      triggeredCategories: blockHits,
      isArtwork,
    };
  }

  if (reviewHits.length > 0) {
    return {
      outcome: 'REVIEW',
      status: 'pending',
      contentLabel: null,
      proposedContentLabel,
      shortReason: null,
      message: REVIEW_USER_MESSAGE,
      scores,
      triggeredCategories: reviewHits,
      isArtwork,
    };
  }

  return {
    outcome: 'ALLOW',
    status: 'approved',
    contentLabel: proposedContentLabel,
    proposedContentLabel,
    shortReason: null,
    message: ALLOW_USER_MESSAGE,
    scores,
    triggeredCategories: [],
    isArtwork,
  };
}

async function moderateWithOpenAI(
  title: string,
  imageUrl: string,
  apiKey: string,
  artworkSignal: ArtworkSignal | null
): Promise<ModerationVerdict> {
  const response = await fetch('https://api.openai.com/v1/moderations', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'omni-moderation-latest',
      input: [
        { type: 'text', text: title },
        { type: 'image_url', image_url: { url: imageUrl } },
      ],
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    console.error('OpenAI moderation error:', response.status, errText);
    return {
      outcome: 'REVIEW',
      status: 'pending',
      contentLabel: null,
      proposedContentLabel: null,
      shortReason: null,
      message: REVIEW_USER_MESSAGE,
      scores: {},
      triggeredCategories: ['provider_unavailable'],
      isArtwork: Boolean(artworkSignal?.isIllustration),
    };
  }

  const data = await response.json();
  const result = data.results?.[0];
  const rawScores = (result?.category_scores ?? {}) as Record<string, number>;
  return evaluateOpenAIScores(rawScores, artworkSignal);
}

async function moderateWithSightengine(
  imageUrl: string,
  apiUser: string,
  apiSecret: string,
  artworkSignal: ArtworkSignal | null
): Promise<ModerationVerdict> {
  const params = new URLSearchParams({
    url: imageUrl,
    models: 'nudity-2.1,wad,offensive,type',
    api_user: apiUser,
    api_secret: apiSecret,
  });

  const response = await fetch(
    `https://api.sightengine.com/1.0/check.json?${params.toString()}`
  );

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    console.error('Sightengine moderation error:', response.status, errText);
    return {
      outcome: 'REVIEW',
      status: 'pending',
      contentLabel: null,
      proposedContentLabel: null,
      shortReason: null,
      message: REVIEW_USER_MESSAGE,
      scores: {},
      triggeredCategories: ['provider_unavailable'],
      isArtwork: Boolean(artworkSignal?.isIllustration),
    };
  }

  const data = await response.json();
  const nudity = data.nudity ?? {};
  const sexActivity = Number(nudity.sexual_activity ?? 0);
  const sexDisplay = Number(nudity.sexual_display ?? 0);
  const erotica = Number(nudity.erotica ?? 0);
  const goreProb = Number(data.gore?.prob ?? 0);
  const weapon = Math.max(Number(data.weapon ?? 0), Number(data.violence?.prob ?? 0));
  const drugs = Number(data.drugs ?? 0);
  const offensive = Number(data.offensive?.prob ?? 0);
  const illustrationProb = Number(data.type?.illustration ?? 0);

  const isArtwork =
    illustrationProb >= SIGHTENGINE_THRESHOLDS.illustrationConfidence ||
    Boolean(artworkSignal?.isIllustration && Number(artworkSignal.confidence ?? 0) >= 0.6);

  const scores: Record<string, number> = {
    sexual_activity: sexActivity,
    sexual_display: sexDisplay,
    erotica,
    gore: goreProb,
    weapon_or_violence: weapon,
    drugs,
    offensive,
    illustration: illustrationProb,
  };

  const blockHits: string[] = [];
  const reviewHits: string[] = [];

  if (
    sexActivity >= SIGHTENGINE_THRESHOLDS.sexualActivity.block ||
    sexDisplay >= SIGHTENGINE_THRESHOLDS.sexualDisplay.block ||
    erotica >= SIGHTENGINE_THRESHOLDS.erotica.block
  ) {
    blockHits.push('sexual');
  } else if (
    sexActivity >= SIGHTENGINE_THRESHOLDS.sexualActivity.review ||
    sexDisplay >= SIGHTENGINE_THRESHOLDS.sexualDisplay.review ||
    erotica >= SIGHTENGINE_THRESHOLDS.erotica.review
  ) {
    reviewHits.push('sexual');
  }

  if (goreProb >= SIGHTENGINE_THRESHOLDS.gore.block) blockHits.push('violence/graphic');
  else if (goreProb >= SIGHTENGINE_THRESHOLDS.gore.review) reviewHits.push('violence/graphic');

  if (drugs >= SIGHTENGINE_THRESHOLDS.drugs.block) blockHits.push('drugs');
  else if (drugs >= SIGHTENGINE_THRESHOLDS.drugs.review) reviewHits.push('drugs');

  if (offensive >= SIGHTENGINE_THRESHOLDS.offensive.block) blockHits.push('offensive');
  else if (offensive >= SIGHTENGINE_THRESHOLDS.offensive.review) reviewHits.push('offensive');

  let proposedContentLabel: 'Mild cartoon action' | null = null;
  if (isArtwork && goreProb < 0.15) {
    if (weapon >= SIGHTENGINE_THRESHOLDS.weaponArtwork.review) {
      reviewHits.push('violence');
      proposedContentLabel = MILD_CARTOON_ACTION_LABEL;
    } else if (weapon >= SIGHTENGINE_THRESHOLDS.weaponArtwork.mildLabelMin) {
      proposedContentLabel = MILD_CARTOON_ACTION_LABEL;
    }
  } else {
    if (weapon >= SIGHTENGINE_THRESHOLDS.weaponPhoto.block) blockHits.push('violence');
    else if (weapon >= SIGHTENGINE_THRESHOLDS.weaponPhoto.review) reviewHits.push('violence');
  }

  if (blockHits.length > 0) {
    const shortReason = toFriendlyShortReason(blockHits[0]);
    return {
      outcome: 'BLOCK',
      status: 'rejected',
      contentLabel: null,
      proposedContentLabel: null,
      shortReason,
      message: formatBlockMessage(shortReason),
      scores,
      triggeredCategories: blockHits,
      isArtwork,
    };
  }

  if (reviewHits.length > 0) {
    return {
      outcome: 'REVIEW',
      status: 'pending',
      contentLabel: null,
      proposedContentLabel,
      shortReason: null,
      message: REVIEW_USER_MESSAGE,
      scores,
      triggeredCategories: reviewHits,
      isArtwork,
    };
  }

  return {
    outcome: 'ALLOW',
    status: 'approved',
    contentLabel: proposedContentLabel,
    proposedContentLabel,
    shortReason: null,
    message: ALLOW_USER_MESSAGE,
    scores,
    triggeredCategories: [],
    isArtwork,
  };
}

async function enqueuePendingReviewItem(
  // deno-lint-ignore no-explicit-any
  adminClient: any,
  entry: {
    puzzle_id: string;
    source: 'upload_review' | 'user_report' | 'auto_quarantine';
    image_url: string;
    title: string;
    creator_id: string;
    creator_name: string;
    scores: Record<string, number>;
    triggered_categories: string[];
    proposed_content_label: 'Mild cartoon action' | null;
    report_count?: number;
  }
) {
  const { data: existing } = await adminClient
    .from('moderation_review_queue')
    .select('id')
    .eq('puzzle_id', entry.puzzle_id)
    .eq('status', 'pending')
    .maybeSingle();

  if (existing?.id) {
    const { error } = await adminClient
      .from('moderation_review_queue')
      .update({
        source: entry.source,
        image_url: entry.image_url,
        title: entry.title,
        scores: entry.scores,
        triggered_categories: entry.triggered_categories,
        proposed_content_label: entry.proposed_content_label,
        updated_at: new Date().toISOString(),
      })
      .eq('id', existing.id);
    if (error) console.error('Failed to update moderation_review_queue:', error.message);
    return;
  }

  const { error } = await adminClient.from('moderation_review_queue').insert({
    puzzle_id: entry.puzzle_id,
    source: entry.source,
    image_url: entry.image_url,
    title: entry.title,
    creator_id: entry.creator_id,
    creator_name: entry.creator_name,
    scores: entry.scores,
    triggered_categories: entry.triggered_categories,
    proposed_content_label: entry.proposed_content_label,
    report_count: entry.report_count ?? 0,
    status: 'pending',
  });
  if (error) console.error('Failed to insert into moderation_review_queue:', error.message);
}

const PUZZLE_THUMB_PATH_RE =
  /^(?:admin|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/[A-Za-z0-9._-]+_thumb\.webp$/i;
const MAX_THUMBNAIL_BYTES = 512 * 1024;

function deriveSiblingThumbPath(storagePath: string): string {
  const clean = String(storagePath || '').trim();
  if (/_thumb\.webp$/i.test(clean)) return clean;
  const dot = clean.lastIndexOf('.');
  const slash = clean.lastIndexOf('/');
  return dot > slash ? `${clean.slice(0, dot)}_thumb.webp` : `${clean}_thumb.webp`;
}

function validatePuzzleThumbPath(
  rawPath: string,
  expectedStoragePath?: string | null
): { ok: true; path: string } | { ok: false; error: string } {
  const trimmed = String(rawPath ?? '').trim();
  if (!trimmed || trimmed.length > 240) {
    return { ok: false, error: 'Invalid thumbPath length' };
  }
  if (
    trimmed.startsWith('/') ||
    trimmed.includes('..') ||
    trimmed.includes('\\') ||
    trimmed.includes('://') ||
    trimmed.includes('?') ||
    trimmed.includes('#') ||
    /[\s\x00-\x1f\x7f]/.test(trimmed)
  ) {
    return { ok: false, error: 'thumbPath contains disallowed path characters' };
  }
  if (!PUZZLE_THUMB_PATH_RE.test(trimmed)) {
    return {
      ok: false,
      error:
        'thumbPath must match puzzle-images format: "<admin|user-uuid>/<file>_thumb.webp"',
    };
  }
  if (expectedStoragePath) {
    const expectedThumb = deriveSiblingThumbPath(expectedStoragePath);
    if (trimmed !== expectedThumb) {
      return {
        ok: false,
        error: 'thumbPath does not match the target puzzle storage path',
      };
    }
  }
  return { ok: true, path: trimmed };
}

function isValidWebpBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 12 || bytes.length > MAX_THUMBNAIL_BYTES) return false;
  // RIFF....WEBP
  return (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  );
}

function extractVerifiedJwtAal(jwt: string): string {
  try {
    const parts = jwt.split('.');
    if (parts.length !== 3) return '';
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as { aal?: unknown };
    return typeof payload.aal === 'string' ? payload.aal : '';
  } catch {
    return '';
  }
}

async function handleVerifiedAdminModeration(
  // deno-lint-ignore no-explicit-any
  adminClient: any,
  body: Record<string, unknown>,
  req: Request
) {
  // Legacy static admin token authentication is permanently retired (F4).
  const authHeader = req.headers.get('Authorization') ?? '';
  const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!jwt) {
    return jsonRes({ ok: false, error: 'Authentication required' }, 401);
  }

  // 1. Verify caller JWT via Supabase Auth
  const { data: userRes, error: authErr } = await adminClient.auth.getUser(jwt);
  if (authErr || !userRes?.user) {
    return jsonRes({ ok: false, error: 'Invalid or expired session' }, 401);
  }
  const caller = userRes.user;

  // 2. Verify caller has an active owner/moderator role in `public.admins`
  const { data: adminRow, error: adminErr } = await adminClient
    .from('admins')
    .select('user_id, role, email')
    .eq('user_id', caller.id)
    .maybeSingle();

  if (adminErr || !adminRow || !['owner', 'moderator'].includes(adminRow.role)) {
    return jsonRes({ ok: false, error: 'Forbidden: verified admin role required' }, 403);
  }

  // 3. Audit F10: Require MFA-verified session (`aal2`) for all admin actions
  if (extractVerifiedJwtAal(jwt) !== 'aal2') {
    return jsonRes(
      {
        ok: false,
        code: 'mfa_required',
        error: 'Forbidden: MFA verification (aal2) required for admin actions',
      },
      403
    );
  }

  const actorEmail: string | null = caller.email ?? adminRow.email ?? null;
  const reviewer = actorEmail ?? caller.id;

  const writeAudit = async (
    auditAction: string,
    targetType: string,
    targetId: string | null,
    details: Record<string, unknown> = {}
  ) => {
    const { error: auditErr } = await adminClient.from('audit_log').insert({
      admin_id: caller.id,
      admin_email: actorEmail,
      action: auditAction,
      target_type: targetType,
      target_id: targetId,
      details,
    });
    if (auditErr) {
      console.error('Failed to write audit_log entry:', auditErr.message);
    }
  };

  const action = String(body.action ?? '');

  if (action === 'list_queue') {
    const statusFilter = String(body.status ?? 'pending');

    // Backfill any pending/flagged puzzles that aren't yet in moderation_review_queue
    if (statusFilter === 'pending') {
      const [{ data: existingQueue }, { data: pendingPuzzles }] = await Promise.all([
        adminClient
          .from('moderation_review_queue')
          .select('puzzle_id')
          .eq('status', 'pending'),
        adminClient
          .from('puzzles')
          .select('*')
          .in('moderation_status', ['pending', 'flagged'])
          .order('created_at', { ascending: true })
          .limit(100),
      ]);

      const queuedIds = new Set(
        (existingQueue ?? []).map((r: { puzzle_id: string }) => r.puzzle_id)
      );

      for (const p of pendingPuzzles ?? []) {
        if (queuedIds.has(p.id)) continue;
        await enqueuePendingReviewItem(adminClient, {
          puzzle_id: p.id,
          source: p.moderation_status === 'flagged' ? 'auto_quarantine' : 'upload_review',
          image_url: p.image_url,
          title: p.title,
          creator_id: p.author_id,
          creator_name: p.author_name,
          scores: (p.moderation_scores ?? {}) as Record<string, number>,
          triggered_categories: [],
          proposed_content_label:
            p.content_label === MILD_CARTOON_ACTION_LABEL
              ? MILD_CARTOON_ACTION_LABEL
              : p.is_artwork
              ? MILD_CARTOON_ACTION_LABEL
              : null,
          report_count: p.flag_count ?? 0,
        });
      }
    }

    if (statusFilter === 'reported') {
      const [{ data: queueItems, error: qErr }, { data: flagRows }] = await Promise.all([
        adminClient
          .from('moderation_review_queue')
          .select('*')
          .or('report_count.gt.0,source.in.(user_report,auto_quarantine)')
          .order('updated_at', { ascending: false })
          .limit(100),
        adminClient
          .from('puzzle_flags')
          .select('puzzle_id, reason, details, reporter_device_id, created_at')
          .order('created_at', { ascending: false })
          .limit(200),
      ]);
      if (qErr) return jsonRes({ error: qErr.message }, 500);

      const flagsByPuzzle: Record<string, unknown[]> = {};
      for (const f of flagRows ?? []) {
        const pid = String(f.puzzle_id);
        if (!flagsByPuzzle[pid]) flagsByPuzzle[pid] = [];
        flagsByPuzzle[pid].push(f);
      }

      const enriched = (queueItems ?? []).map((item: Record<string, unknown>) => ({
        ...item,
        reports: flagsByPuzzle[String(item.puzzle_id)] ?? [],
      }));

      await writeAudit('moderate_puzzle.list_queue', 'moderation_queue', null, {
        statusFilter,
        count: enriched.length,
      });

      return jsonRes({ ok: true, items: enriched });
    }

    const { data, error } = await adminClient
      .from('moderation_review_queue')
      .select('*')
      .eq('status', statusFilter)
      .order('created_at', { ascending: true })
      .limit(100);
    if (error) return jsonRes({ error: error.message }, 500);

    await writeAudit('moderate_puzzle.list_queue', 'moderation_queue', null, {
      statusFilter,
      count: (data ?? []).length,
    });

    return jsonRes({ ok: true, items: data ?? [] });
  }

  if (action === 'list_for_thumbnail_backfill') {
    const { data, error } = await adminClient
      .from('puzzles')
      .select('id, title, image_url, storage_path, thumbnail_url, moderation_status')
      .in('moderation_status', ['approved', 'pending'])
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) {
      // Fallback if migration 007 (`thumbnail_url`) not yet applied
      const fb = await adminClient
        .from('puzzles')
        .select('id, title, image_url, storage_path, moderation_status')
        .in('moderation_status', ['approved', 'pending'])
        .order('created_at', { ascending: false })
        .limit(200);
      if (fb.error) return jsonRes({ error: fb.error.message }, 500);
      await writeAudit('moderate_puzzle.list_for_thumbnail_backfill', 'puzzle', null, {
        count: (fb.data ?? []).length,
      });
      return jsonRes({ ok: true, items: fb.data ?? [] });
    }
    await writeAudit('moderate_puzzle.list_for_thumbnail_backfill', 'puzzle', null, {
      count: (data ?? []).length,
    });
    return jsonRes({ ok: true, items: data ?? [] });
  }

  if (action === 'save_backfilled_thumbnail') {
    const targetId = String(body.puzzleId ?? '').trim();
    const rawThumbPath = String(body.thumbPath ?? '');
    const base64Webp = String(body.base64Webp ?? '');
    if (!targetId || !rawThumbPath || !base64Webp) {
      return jsonRes({ error: 'puzzleId, thumbPath, and base64Webp are required' }, 400);
    }

    // Fetch puzzle first to validate `thumbPath` strictly against the puzzle's own storage_path
    const { data: targetPuzzle, error: puzzleLookupErr } = await adminClient
      .from('puzzles')
      .select('id, storage_path')
      .eq('id', targetId)
      .maybeSingle();
    if (puzzleLookupErr) return jsonRes({ error: puzzleLookupErr.message }, 500);
    if (!targetPuzzle) return jsonRes({ error: 'Puzzle not found' }, 404);

    const validatedPath = validatePuzzleThumbPath(rawThumbPath, targetPuzzle.storage_path);
    if (!validatedPath.ok) {
      return jsonRes({ error: validatedPath.error }, 400);
    }
    const thumbPath = validatedPath.path;

    let bytes: Uint8Array;
    try {
      const binaryStr = atob(base64Webp);
      bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);
    } catch {
      return jsonRes({ error: 'Invalid base64Webp encoding' }, 400);
    }

    if (!isValidWebpBytes(bytes)) {
      return jsonRes({ error: 'Thumbnail must be a valid WebP image (<= 512 KB)' }, 400);
    }

    const { error: upErr } = await adminClient.storage
      .from('puzzle-images')
      .upload(thumbPath, bytes, {
        contentType: 'image/webp',
        cacheControl: '31536000',
        upsert: true,
      });
    if (upErr) return jsonRes({ error: upErr.message }, 500);

    const {
      data: { publicUrl },
    } = adminClient.storage.from('puzzle-images').getPublicUrl(thumbPath);

    try {
      await adminClient
        .from('puzzles')
        .update({ thumbnail_url: publicUrl })
        .eq('id', targetId);
    } catch {
      // Migration 007 optional
    }

    await writeAudit('moderate_puzzle.save_backfilled_thumbnail', 'puzzle', targetId, {
      thumbPath,
      bytes: bytes.length,
    });

    return jsonRes({
      ok: true,
      puzzleId: targetId,
      thumbPath,
      thumbnailUrl: publicUrl,
      bytes: bytes.length,
    });
  }

  if (action === 'restore') {
    const puzzleId = String(body.puzzleId ?? '');
    if (!puzzleId) return jsonRes({ error: 'puzzleId is required' }, 400);
    const note = body.note ? String(body.note).trim() : null;
    const nowIso = new Date().toISOString();
    const clearCopyright = body.clearCopyrightFlag !== false;

    const { data: puzzle, error: pErr } = await adminClient
      .from('puzzles')
      .select('*')
      .eq('id', puzzleId)
      .maybeSingle();
    if (pErr) return jsonRes({ error: pErr.message }, 500);
    if (!puzzle) return jsonRes({ error: 'Puzzle not found' }, 404);

    await adminClient
      .from('puzzles')
      .update({
        moderation_status: 'approved',
        moderation_reason: null,
        copyright_flagged: clearCopyright ? false : puzzle.copyright_flagged,
        reviewed_at: nowIso,
        reviewed_by: reviewer,
        review_note: note ?? 'Restored after review',
      })
      .eq('id', puzzleId);

    await adminClient
      .from('moderation_review_queue')
      .update({
        status: 'approved',
        reviewer_note: note ?? 'Restored after review',
        reviewed_by: reviewer,
        reviewed_at: nowIso,
        updated_at: nowIso,
      })
      .eq('puzzle_id', puzzleId)
      .eq('status', 'pending');

    await writeAudit('moderate_puzzle.restore', 'puzzle', puzzleId, {
      title: puzzle.title,
      clearCopyright,
      note,
    });

    return jsonRes({ ok: true, puzzleId, status: 'approved', restored: true });
  }

  if (action === 'unpublish' || action === 'remove') {
    const puzzleId = String(body.puzzleId ?? '');
    if (!puzzleId) return jsonRes({ error: 'puzzleId is required' }, 400);
    const note = body.note ? String(body.note).trim() : null;
    const reasonText =
      typeof body.shortReason === 'string' && body.shortReason.trim().length > 0
        ? body.shortReason.trim()
        : 'copyright or policy review';
    const deleteFile = Boolean(body.deleteFile);
    const nowIso = new Date().toISOString();

    const { data: puzzle, error: pErr } = await adminClient
      .from('puzzles')
      .select('*')
      .eq('id', puzzleId)
      .maybeSingle();
    if (pErr) return jsonRes({ error: pErr.message }, 500);
    if (!puzzle) return jsonRes({ error: 'Puzzle not found' }, 404);

    await adminClient
      .from('puzzles')
      .update({
        moderation_status: 'rejected',
        moderation_reason: reasonText,
        reviewed_at: nowIso,
        reviewed_by: reviewer,
        review_note: note ?? reasonText,
      })
      .eq('id', puzzleId);

    await adminClient
      .from('moderation_review_queue')
      .update({
        status: 'rejected',
        reviewer_note: note ?? reasonText,
        reviewed_by: reviewer,
        reviewed_at: nowIso,
        updated_at: nowIso,
      })
      .eq('puzzle_id', puzzleId)
      .eq('status', 'pending');

    if (deleteFile && puzzle.storage_path) {
      await adminClient.storage.from('puzzle-images').remove([puzzle.storage_path]);
    }

    await writeAudit(`moderate_puzzle.${action}`, 'puzzle', puzzleId, {
      title: puzzle.title,
      reasonText,
      deleteFile,
      note,
    });

    return jsonRes({
      ok: true,
      puzzleId,
      title: puzzle.title,
      status: 'rejected',
      unpublished: true,
      fileDeleted: deleteFile,
    });
  }

  const puzzleId = String(body.puzzleId ?? '');
  if (!puzzleId) return jsonRes({ error: 'puzzleId is required' }, 400);

  const { data: puzzle, error: puzzleErr } = await adminClient
    .from('puzzles')
    .select('*')
    .eq('id', puzzleId)
    .maybeSingle();

  if (puzzleErr) return jsonRes({ error: puzzleErr.message }, 500);
  if (!puzzle) return jsonRes({ error: 'Puzzle not found' }, 404);

  const note = body.note ? String(body.note).trim() : null;
  const nowIso = new Date().toISOString();

  if (action === 'approve') {
    const { data: queueRow } = await adminClient
      .from('moderation_review_queue')
      .select('proposed_content_label')
      .eq('puzzle_id', puzzleId)
      .eq('status', 'pending')
      .maybeSingle();

    const finalLabel =
      body.contentLabel === MILD_CARTOON_ACTION_LABEL
        ? MILD_CARTOON_ACTION_LABEL
        : body.contentLabel === null
        ? null
        : (queueRow?.proposed_content_label ?? puzzle.content_label ?? null);

    const clearCopyright = Boolean(body.clearCopyrightFlag);

    await adminClient
      .from('puzzles')
      .update({
        moderation_status: 'approved',
        moderation_reason: null,
        content_label: finalLabel,
        copyright_flagged: clearCopyright ? false : puzzle.copyright_flagged,
        reviewed_at: nowIso,
        reviewed_by: reviewer,
        review_note: note,
      })
      .eq('id', puzzleId);

    await adminClient
      .from('moderation_review_queue')
      .update({
        status: 'approved',
        reviewer_note: note,
        reviewed_by: reviewer,
        reviewed_at: nowIso,
        updated_at: nowIso,
      })
      .eq('puzzle_id', puzzleId)
      .eq('status', 'pending');

    await adminClient.from('creator_notifications').insert({
      user_id: puzzle.author_id,
      puzzle_id: puzzle.id,
      puzzle_title: puzzle.title,
      kind: 'moderation_approved',
      message: `Your puzzle "${puzzle.title}" was approved and is now live on the Marketplace!`,
    });

    await writeAudit('moderate_puzzle.approve', 'puzzle', puzzleId, {
      title: puzzle.title,
      contentLabel: finalLabel,
      clearCopyright,
      note,
    });

    return jsonRes({ ok: true, puzzleId, status: 'approved', contentLabel: finalLabel });
  }

  if (action === 'reject') {
    const shortReason = toFriendlyShortReason(
      typeof body.shortReason === 'string' ? body.shortReason : null
    );
    const creatorMsg = `Your puzzle "${puzzle.title}" couldn't be published because it may contain ${shortReason}. You can still play it privately.`;

    await adminClient
      .from('puzzles')
      .update({
        moderation_status: 'rejected',
        moderation_reason: shortReason,
        reviewed_at: nowIso,
        reviewed_by: reviewer,
        review_note: note,
      })
      .eq('id', puzzleId);

    await adminClient
      .from('moderation_review_queue')
      .update({
        status: 'rejected',
        reviewer_note: note ?? shortReason,
        reviewed_by: reviewer,
        reviewed_at: nowIso,
        updated_at: nowIso,
      })
      .eq('puzzle_id', puzzleId)
      .eq('status', 'pending');

    if (puzzle.storage_path) {
      const siblingThumb = deriveSiblingThumbPath(puzzle.storage_path);
      await adminClient.storage
        .from('puzzle-images')
        .remove([puzzle.storage_path, siblingThumb]);
    }

    await adminClient.from('creator_notifications').insert({
      user_id: puzzle.author_id,
      puzzle_id: puzzle.id,
      puzzle_title: puzzle.title,
      kind: 'moderation_rejected',
      message: creatorMsg,
    });

    await writeAudit('moderate_puzzle.reject', 'puzzle', puzzleId, {
      title: puzzle.title,
      shortReason,
      note,
    });

    return jsonRes({ ok: true, puzzleId, status: 'rejected', shortReason, message: creatorMsg });
  }

  return jsonRes({ error: `Unknown admin action: ${action}` }, 400);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const body = (await req.json()) as Record<string, unknown>;

    // Admin moderation queue actions (verified Supabase JWT + `public.admins` role + audit_log)
    if (typeof body.action === 'string' && body.action.length > 0) {
      return await handleVerifiedAdminModeration(adminClient, body, req);
    }

    const authHeader = req.headers.get('Authorization') ?? '';
    const userClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user },
      error: authError,
    } = await userClient.auth.getUser();

    if (authError || !user) {
      return jsonRes({ error: 'Unauthorized' }, 401);
    }

    const puzzleId = String(body.puzzleId ?? '');
    const deviceId =
      typeof body.deviceId === 'string' && body.deviceId.trim().length > 0
        ? body.deviceId.trim().slice(0, 80)
        : `user_${user.id}`;
    const artworkSignal =
      body.artworkSignal && typeof body.artworkSignal === 'object'
        ? (body.artworkSignal as ArtworkSignal)
        : null;

    if (!puzzleId) {
      return jsonRes({ error: 'puzzleId is required' }, 400);
    }

    const { data: puzzle, error: fetchError } = await adminClient
      .from('puzzles')
      .select('*')
      .eq('id', puzzleId)
      .eq('author_id', user.id)
      .maybeSingle();

    if (fetchError) {
      return jsonRes({ error: `Database query failed: ${fetchError.message}` }, 500);
    }
    if (!puzzle) {
      return jsonRes({ error: 'Puzzle not found' }, 404);
    }

    // 0. Server-side upload rate limit (5 per hour per account AND per device)
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const [userRateRes, deviceRateRes] = await Promise.all([
      adminClient
        .from('upload_rate_limits')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .gte('created_at', oneHourAgo),
      adminClient
        .from('upload_rate_limits')
        .select('id', { count: 'exact', head: true })
        .eq('device_id', deviceId)
        .gte('created_at', oneHourAgo),
    ]);

    const userUploads = userRateRes.count ?? 0;
    const deviceUploads = deviceRateRes.count ?? 0;
    if (userUploads >= UPLOAD_RATE_LIMIT_PER_HOUR || deviceUploads >= UPLOAD_RATE_LIMIT_PER_HOUR) {
      if (puzzle.storage_path) {
        await adminClient.storage.from('puzzle-images').remove([puzzle.storage_path]);
      }
      await adminClient.from('puzzles').delete().eq('id', puzzleId);
      return jsonRes(
        {
          puzzleId,
          rateLimited: true,
          outcome: 'BLOCK',
          status: 'rejected',
          message: `You've reached the upload limit (${UPLOAD_RATE_LIMIT_PER_HOUR} per hour). Please wait a bit before publishing again. You can still play it privately.`,
        },
        429
      );
    }

    // Record upload attempt for rate limiting (best-effort if table not yet migrated)
    try {
      const { error: rateInsertErr } = await adminClient
        .from('upload_rate_limits')
        .insert({ user_id: user.id, device_id: deviceId });
      if (rateInsertErr) {
        console.error('upload_rate_limits insert warning:', rateInsertErr.message);
      }
    } catch {
      // Ignore if table unavailable
    }

    // 1. Fast title text safety + personal data check
    let verdict: ModerationVerdict;
    const titleIssue = checkTitleSafety(puzzle.title);
    if (titleIssue) {
      verdict = {
        outcome: 'BLOCK',
        status: 'rejected',
        contentLabel: null,
        proposedContentLabel: null,
        shortReason: titleIssue.shortReason,
        message: formatBlockMessage(titleIssue.shortReason),
        scores: { [titleIssue.category]: 1 },
        triggeredCategories: [titleIssue.category],
        isArtwork: Boolean(artworkSignal?.isIllustration),
      };
    } else {
      // 2. External Vision API moderation (OpenAI primary, Sightengine fallback)
      const openAiKey = Deno.env.get('OPENAI_API_KEY');
      const seUser = Deno.env.get('SIGHTENGINE_USER');
      const seSecret = Deno.env.get('SIGHTENGINE_SECRET');
      const devAutoApprove = Deno.env.get('MODERATION_DEV_AUTO_APPROVE') === 'true';

      if (openAiKey) {
        verdict = await moderateWithOpenAI(
          puzzle.title,
          puzzle.image_url,
          openAiKey,
          artworkSignal
        );
      } else if (seUser && seSecret) {
        verdict = await moderateWithSightengine(
          puzzle.image_url,
          seUser,
          seSecret,
          artworkSignal
        );
      } else if (devAutoApprove) {
        verdict = {
          outcome: 'ALLOW',
          status: 'approved',
          contentLabel: null,
          proposedContentLabel: null,
          shortReason: null,
          message: ALLOW_USER_MESSAGE,
          scores: {},
          triggeredCategories: [],
          isArtwork: Boolean(artworkSignal?.isIllustration),
        };
      } else {
        verdict = {
          outcome: 'REVIEW',
          status: 'pending',
          contentLabel: null,
          proposedContentLabel: null,
          shortReason: null,
          message: REVIEW_USER_MESSAGE,
          scores: {},
          triggeredCategories: ['manual_review_default'],
          isArtwork: Boolean(artworkSignal?.isIllustration),
        };
      }
    }

    // 3. Persist verdict on puzzles (fall back cleanly if migration 005 columns aren't deployed yet)
    const extendedUpdate = await adminClient
      .from('puzzles')
      .update({
        moderation_status: verdict.status,
        moderation_reason: verdict.shortReason,
        content_label: verdict.contentLabel,
        is_artwork: verdict.isArtwork,
        moderation_scores: verdict.scores,
      })
      .eq('id', puzzleId);

    if (extendedUpdate.error) {
      const basicUpdate = await adminClient
        .from('puzzles')
        .update({
          moderation_status: verdict.status,
          moderation_reason: verdict.shortReason,
        })
        .eq('id', puzzleId);

      if (basicUpdate.error) {
        return jsonRes({ error: `Status update failed: ${basicUpdate.error.message}` }, 500);
      }
    }

    // 4. Queue REVIEW items for human approval (safe with partial unique index)
    if (verdict.outcome === 'REVIEW') {
      await enqueuePendingReviewItem(adminClient, {
        puzzle_id: puzzle.id,
        source: 'upload_review',
        image_url: puzzle.image_url,
        title: puzzle.title,
        creator_id: puzzle.author_id,
        creator_name: puzzle.author_name,
        scores: verdict.scores,
        triggered_categories: verdict.triggeredCategories,
        proposed_content_label: verdict.proposedContentLabel,
      });
    }

    // 5. Immediately delete blocked images from Storage
    if (verdict.status === 'rejected' && puzzle.storage_path) {
      await adminClient.storage.from('puzzle-images').remove([puzzle.storage_path]);
    }

    // Never expose raw filter codes or internal scores to the client response
    return jsonRes({
      puzzleId,
      outcome: verdict.outcome,
      status: verdict.status,
      contentLabel: verdict.contentLabel,
      shortReason: verdict.shortReason,
      message: verdict.message,
    });
  } catch (err) {
    return jsonRes(
      { error: err instanceof Error ? err.message : 'Moderation error' },
      500
    );
  }
});
