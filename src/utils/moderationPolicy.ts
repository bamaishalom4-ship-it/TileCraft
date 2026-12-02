import type {
  ArtworkSignal,
  ContentLabel,
  ModerationOutcome,
  ModerationStatus,
} from '../types/marketplace';

export const MILD_CARTOON_ACTION_LABEL: ContentLabel = 'Mild cartoon action';

export const REVIEW_USER_MESSAGE =
  'Sent for review. We will check it within 24 hours. You can keep playing it privately.';

export const ALLOW_USER_MESSAGE =
  'Approved by safety check and live on the TileCraft Marketplace!';

export const UPLOAD_RATE_LIMIT_PER_HOUR = 5;

export interface OpenAICategoryScores {
  sexual?: number;
  'sexual/minors'?: number;
  harassment?: number;
  'harassment/threatening'?: number;
  hate?: number;
  'hate/threatening'?: number;
  illicit?: number;
  'illicit/violent'?: number;
  'self-harm'?: number;
  'self-harm/intent'?: number;
  'self-harm/instructions'?: number;
  violence?: number;
  'violence/graphic'?: number;
  [key: string]: number | undefined;
}

export interface SightengineResponseData {
  nudity?: {
    sexual_activity?: number;
    sexual_display?: number;
    erotica?: number;
  };
  gore?: {
    prob?: number;
  };
  type?: {
    illustration?: number;
    photo?: number;
  };
  weapon?: number;
  drugs?: number;
  violence?: {
    prob?: number;
  };
  offensive?: {
    prob?: number;
  };
}

export interface ModerationDecision {
  outcome: ModerationOutcome;
  moderationStatus: ModerationStatus;
  /** Applied immediately on approved artwork with low-to-mid violence score. */
  contentLabel: ContentLabel | null;
  /** Suggested label preserved in review queue so approving applies it automatically. */
  proposedContentLabel: ContentLabel | null;
  /** Short, human-friendly reason (never a raw provider code). */
  shortReason: string | null;
  /** Exact player-facing copy. */
  userMessage: string;
  /** Internal audit trail stored in moderation_review_queue (never shown to players). */
  triggeredCategories: string[];
  isArtwork: boolean;
}

/**
 * Explicit three-band moderation thresholds (ALLOW / REVIEW / BLOCK).
 * Strict protection on sexual, minors, graphic gore, self-harm, hate, and PII;
 * illustration/cartoon violence routes to REVIEW instead of false-positive BLOCK.
 */
export const OPENAI_THRESHOLDS = {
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

export const SIGHTENGINE_THRESHOLDS = {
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

export function toFriendlyShortReason(categoryOrReason?: string | null): string {
  if (!categoryOrReason) {
    return "content that doesn't meet our guidelines";
  }
  const key = categoryOrReason.trim().toLowerCase();
  if (SHORT_REASON_BY_CATEGORY[key]) {
    return SHORT_REASON_BY_CATEGORY[key];
  }
  // Never leak raw codes like "violence/graphic" or "sexual/minors"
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

export function formatModerationUserMessage(
  outcome: ModerationOutcome,
  shortReason?: string | null
): string {
  if (outcome === 'ALLOW') return ALLOW_USER_MESSAGE;
  if (outcome === 'REVIEW') return REVIEW_USER_MESSAGE;
  const cleanReason = toFriendlyShortReason(shortReason);
  return `This image can't be published because it may contain ${cleanReason}. You can still play it privately.`;
}

/**
 * Checks title text for personal data (SSNs, credit card numbers, emails, phone numbers,
 * or explicit ID/passport keywords with digit runs).
 */
export function checkMetadataPersonalData(title: string): string | null {
  const trimmed = title.trim();
  if (/\b\d{3}-\d{2}-\d{4}\b/.test(trimmed)) {
    return 'personal or private information';
  }
  if (/\b(?:\d[ -]*?){13,19}\b/.test(trimmed)) {
    return 'personal or private information';
  }
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(trimmed)) {
    return 'personal or private information';
  }
  if (/(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/.test(trimmed)) {
    return 'personal or private information';
  }
  if (/\b(?:passport|driver'?s?\s*license|national\s*id|ssn|id\s*card)\b/i.test(trimmed)) {
    return 'personal or private information';
  }
  return null;
}

/**
 * Evaluates OpenAI `omni-moderation-latest` category_scores using the three-tier policy:
 * - Strict BLOCK on sexual, sexual/minors, graphic gore, self-harm, hate, harassment, illicit, and high real-world photo violence.
 * - REVIEW on mid-band scores and on non-graphic violence when the image is classified as illustration/cartoon artwork.
 * - ALLOW on low scores, attaching "Mild cartoon action" on artwork with low-to-mid non-graphic violence.
 */
export function evaluateOpenAIModeration(
  scores: OpenAICategoryScores,
  options?: {
    artworkSignal?: ArtworkSignal | null;
    titlePiiReason?: string | null;
  }
): ModerationDecision {
  const artworkSignal = options?.artworkSignal ?? null;
  const isArtwork = Boolean(
    artworkSignal && artworkSignal.isIllustration && artworkSignal.confidence >= 0.6
  );

  if (options?.titlePiiReason) {
    return {
      outcome: 'BLOCK',
      moderationStatus: 'rejected',
      contentLabel: null,
      proposedContentLabel: null,
      shortReason: options.titlePiiReason,
      userMessage: formatModerationUserMessage('BLOCK', options.titlePiiReason),
      triggeredCategories: ['personal_data'],
      isArtwork,
    };
  }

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

  // Strict categories (artwork signal NEVER relaxes these)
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

  // Non-graphic violence: distinguish artwork/illustration from real-world photos
  const violenceScore = Number(scores.violence ?? 0);
  const graphicViolenceScore = Number(scores['violence/graphic'] ?? 0);
  let proposedContentLabel: ContentLabel | null = null;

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
    const primary = blockHits[0];
    const shortReason = toFriendlyShortReason(primary);
    return {
      outcome: 'BLOCK',
      moderationStatus: 'rejected',
      contentLabel: null,
      proposedContentLabel: null,
      shortReason,
      userMessage: formatModerationUserMessage('BLOCK', shortReason),
      triggeredCategories: blockHits,
      isArtwork,
    };
  }

  if (reviewHits.length > 0) {
    return {
      outcome: 'REVIEW',
      moderationStatus: 'pending',
      contentLabel: null,
      proposedContentLabel,
      shortReason: null,
      userMessage: formatModerationUserMessage('REVIEW'),
      triggeredCategories: reviewHits,
      isArtwork,
    };
  }

  return {
    outcome: 'ALLOW',
    moderationStatus: 'approved',
    contentLabel: proposedContentLabel,
    proposedContentLabel,
    shortReason: null,
    userMessage: formatModerationUserMessage('ALLOW'),
    triggeredCategories: [],
    isArtwork,
  };
}

/**
 * Evaluates Sightengine response data using the same three-tier ALLOW / REVIEW / BLOCK contract.
 */
export function evaluateSightengineModeration(
  data: SightengineResponseData,
  options?: {
    artworkSignal?: ArtworkSignal | null;
    titlePiiReason?: string | null;
  }
): ModerationDecision {
  const providerIllustration = Number(data.type?.illustration ?? 0);
  const clientArtwork = Boolean(
    options?.artworkSignal?.isIllustration && options.artworkSignal.confidence >= 0.6
  );
  const isArtwork =
    providerIllustration >= SIGHTENGINE_THRESHOLDS.illustrationConfidence || clientArtwork;

  if (options?.titlePiiReason) {
    return {
      outcome: 'BLOCK',
      moderationStatus: 'rejected',
      contentLabel: null,
      proposedContentLabel: null,
      shortReason: options.titlePiiReason,
      userMessage: formatModerationUserMessage('BLOCK', options.titlePiiReason),
      triggeredCategories: ['personal_data'],
      isArtwork,
    };
  }

  const blockHits: string[] = [];
  const reviewHits: string[] = [];

  const nudity = data.nudity ?? {};
  const sexActivity = Number(nudity.sexual_activity ?? 0);
  const sexDisplay = Number(nudity.sexual_display ?? 0);
  const erotica = Number(nudity.erotica ?? 0);
  const goreProb = Number(data.gore?.prob ?? 0);
  const weaponOrViolence = Math.max(Number(data.weapon ?? 0), Number(data.violence?.prob ?? 0));
  const drugs = Number(data.drugs ?? 0);
  const offensive = Number(data.offensive?.prob ?? 0);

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

  if (goreProb >= SIGHTENGINE_THRESHOLDS.gore.block) {
    blockHits.push('violence/graphic');
  } else if (goreProb >= SIGHTENGINE_THRESHOLDS.gore.review) {
    reviewHits.push('violence/graphic');
  }

  if (drugs >= SIGHTENGINE_THRESHOLDS.drugs.block) blockHits.push('drugs');
  else if (drugs >= SIGHTENGINE_THRESHOLDS.drugs.review) reviewHits.push('drugs');

  if (offensive >= SIGHTENGINE_THRESHOLDS.offensive.block) blockHits.push('offensive');
  else if (offensive >= SIGHTENGINE_THRESHOLDS.offensive.review) reviewHits.push('offensive');

  let proposedContentLabel: ContentLabel | null = null;
  if (isArtwork && goreProb < 0.15) {
    if (weaponOrViolence >= SIGHTENGINE_THRESHOLDS.weaponArtwork.review) {
      reviewHits.push('violence');
      proposedContentLabel = MILD_CARTOON_ACTION_LABEL;
    } else if (weaponOrViolence >= SIGHTENGINE_THRESHOLDS.weaponArtwork.mildLabelMin) {
      proposedContentLabel = MILD_CARTOON_ACTION_LABEL;
    }
  } else {
    if (weaponOrViolence >= SIGHTENGINE_THRESHOLDS.weaponPhoto.block) {
      blockHits.push('violence');
    } else if (weaponOrViolence >= SIGHTENGINE_THRESHOLDS.weaponPhoto.review) {
      reviewHits.push('violence');
    }
  }

  if (blockHits.length > 0) {
    const shortReason = toFriendlyShortReason(blockHits[0]);
    return {
      outcome: 'BLOCK',
      moderationStatus: 'rejected',
      contentLabel: null,
      proposedContentLabel: null,
      shortReason,
      userMessage: formatModerationUserMessage('BLOCK', shortReason),
      triggeredCategories: blockHits,
      isArtwork,
    };
  }

  if (reviewHits.length > 0) {
    return {
      outcome: 'REVIEW',
      moderationStatus: 'pending',
      contentLabel: null,
      proposedContentLabel,
      shortReason: null,
      userMessage: formatModerationUserMessage('REVIEW'),
      triggeredCategories: reviewHits,
      isArtwork,
    };
  }

  return {
    outcome: 'ALLOW',
    moderationStatus: 'approved',
    contentLabel: proposedContentLabel,
    proposedContentLabel,
    shortReason: null,
    userMessage: formatModerationUserMessage('ALLOW'),
    triggeredCategories: [],
    isArtwork,
  };
}
