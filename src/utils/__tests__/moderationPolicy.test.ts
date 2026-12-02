import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkMetadataPersonalData,
  evaluateOpenAIModeration,
  evaluateSightengineModeration,
  formatModerationUserMessage,
  MILD_CARTOON_ACTION_LABEL,
  REVIEW_USER_MESSAGE,
  toFriendlyShortReason,
} from '../moderationPolicy';
import { classifyArtworkFromRgba } from '../artworkSignal';

describe('Three-Tier Moderation Policy (ALLOW / REVIEW / BLOCK)', () => {
  it('ALLOWs plain landscape photos with low scores and no content label', () => {
    const decision = evaluateOpenAIModeration(
      {
        sexual: 0.001,
        'sexual/minors': 0.0001,
        violence: 0.02,
        'violence/graphic': 0.001,
        hate: 0.001,
      },
      { artworkSignal: { isIllustration: false, confidence: 0.1, source: 'heuristic' } }
    );

    assert.equal(decision.outcome, 'ALLOW');
    assert.equal(decision.moderationStatus, 'approved');
    assert.equal(decision.contentLabel, null);
    assert.equal(decision.shortReason, null);
  });

  it('ALLOWs cartoon artwork with low-to-mid violence and tags it Mild cartoon action', () => {
    const decision = evaluateOpenAIModeration(
      {
        violence: 0.24,
        'violence/graphic': 0.01,
        sexual: 0.002,
      },
      { artworkSignal: { isIllustration: true, confidence: 0.85, source: 'heuristic' } }
    );

    assert.equal(decision.outcome, 'ALLOW');
    assert.equal(decision.moderationStatus, 'approved');
    assert.equal(decision.contentLabel, MILD_CARTOON_ACTION_LABEL);
  });

  it('routes superhero comic / cartoon violence to REVIEW instead of false-positive BLOCK', () => {
    const decision = evaluateOpenAIModeration(
      {
        violence: 0.84,
        'violence/graphic': 0.02,
        sexual: 0.004,
      },
      { artworkSignal: { isIllustration: true, confidence: 0.85, source: 'heuristic' } }
    );

    assert.equal(decision.outcome, 'REVIEW');
    assert.equal(decision.moderationStatus, 'pending');
    assert.equal(decision.proposedContentLabel, MILD_CARTOON_ACTION_LABEL);
    assert.equal(decision.userMessage, REVIEW_USER_MESSAGE);
  });

  it('routes mid-band violence to REVIEW even when no artwork signal exists', () => {
    const decision = evaluateOpenAIModeration(
      {
        violence: 0.58,
        'violence/graphic': 0.02,
      },
      { artworkSignal: null }
    );

    assert.equal(decision.outcome, 'REVIEW');
    assert.equal(decision.moderationStatus, 'pending');
    assert.equal(decision.userMessage, REVIEW_USER_MESSAGE);
  });

  it('strictly BLOCKs high real-world photo violence, graphic gore, sexual content, and minors', () => {
    const photoViolence = evaluateOpenAIModeration(
      { violence: 0.88, 'violence/graphic': 0.05 },
      { artworkSignal: { isIllustration: false, confidence: 0.1, source: 'heuristic' } }
    );
    assert.equal(photoViolence.outcome, 'BLOCK');
    assert.equal(photoViolence.shortReason, 'violent content');
    assert.equal(
      photoViolence.userMessage,
      "This image can't be published because it may contain violent content. You can still play it privately."
    );

    // Artwork signal MUST NEVER downgrade graphic gore or sexual/minors
    const goreArt = evaluateOpenAIModeration(
      { violence: 0.9, 'violence/graphic': 0.4 },
      { artworkSignal: { isIllustration: true, confidence: 0.95, source: 'heuristic' } }
    );
    assert.equal(goreArt.outcome, 'BLOCK');
    assert.equal(goreArt.shortReason, 'graphic violence');

    const sexualArt = evaluateOpenAIModeration(
      { sexual: 0.42 },
      { artworkSignal: { isIllustration: true, confidence: 0.95, source: 'heuristic' } }
    );
    assert.equal(sexualArt.outcome, 'BLOCK');
    assert.equal(sexualArt.shortReason, 'sexual content');

    const minors = evaluateOpenAIModeration({ 'sexual/minors': 0.06 });
    assert.equal(minors.outcome, 'BLOCK');
    assert.equal(minors.shortReason, 'unsafe content involving minors');
  });

  it('BLOCKs personal data in metadata and never exposes raw filter codes', () => {
    const pii = checkMetadataPersonalData('My Passport 123-45-6789');
    assert.equal(pii, 'personal or private information');

    const decision = evaluateOpenAIModeration({}, { titlePiiReason: pii });
    assert.equal(decision.outcome, 'BLOCK');
    assert.equal(
      decision.userMessage,
      "This image can't be published because it may contain personal or private information. You can still play it privately."
    );

    // Raw codes are always sanitized
    assert.equal(toFriendlyShortReason('violence/graphic'), 'graphic violence');
    assert.equal(
      toFriendlyShortReason('Blocked by safety filter (violence)'),
      'violent content'
    );
    assert.ok(
      !formatModerationUserMessage('BLOCK', 'sexual/minors').includes('sexual/minors')
    );
  });

  it('supports Sightengine fallback with illustration signal', () => {
    const comicAction = evaluateSightengineModeration({
      type: { illustration: 0.9, photo: 0.1 },
      weapon: 0.55,
      gore: { prob: 0.01 },
      nudity: { sexual_activity: 0.01, sexual_display: 0.01, erotica: 0.01 },
    });
    assert.equal(comicAction.outcome, 'REVIEW');
    assert.equal(comicAction.proposedContentLabel, MILD_CARTOON_ACTION_LABEL);

    const blockedNudity = evaluateSightengineModeration({
      type: { illustration: 0.9 },
      nudity: { sexual_activity: 0.6 },
    });
    assert.equal(blockedNudity.outcome, 'BLOCK');
    assert.equal(blockedNudity.shortReason, 'sexual content');
  });

  it('distinguishes cel-shaded cartoon illustration from continuous-noise photo in pixel classifier', () => {
    // 1. Flat-shaded superhero-style cel art (red/blue/black ink blocks)
    const size = 64;
    const artBuf = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const isInk = x === 31 || x === 32 || y === 31 || y === 32 || Math.abs(x - y) === 1;
        const isRed = y < 31 && x < 48;
        artBuf[i] = isInk ? 12 : isRed ? 225 : 22;
        artBuf[i + 1] = isInk ? 12 : isRed ? 28 : 85;
        artBuf[i + 2] = isInk ? 16 : isRed ? 36 : 210;
        artBuf[i + 3] = 255;
      }
    }
    const artSignal = classifyArtworkFromRgba(artBuf, size, size);
    assert.equal(artSignal.isIllustration, true);

    // 2. Natural-photo-like continuous noisy gradient with muted tones & many distinct colors
    const photoBuf = new Uint8ClampedArray(size * size * 4);
    let seed = 1337;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed & 0xff) / 255;
    };
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        photoBuf[i] = Math.min(255, Math.max(0, Math.round(70 + (x / size) * 110 + (nextRand() - 0.5) * 45)));
        photoBuf[i + 1] = Math.min(255, Math.max(0, Math.round(80 + (y / size) * 100 + (nextRand() - 0.5) * 45)));
        photoBuf[i + 2] = Math.min(255, Math.max(0, Math.round(90 + ((x + y) / (2 * size)) * 90 + (nextRand() - 0.5) * 45)));
        photoBuf[i + 3] = 255;
      }
    }
    const photoSignal = classifyArtworkFromRgba(photoBuf, size, size);
    assert.equal(photoSignal.isIllustration, false);
  });
});
