import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';

/**
 * Post-processes Expo's static web export (`dist/`) into a production-grade PWA:
 * 1. Copies all files from `public/` (`manifest.json`, `sw.js`, `robots.txt`,
 *    `sitemap.xml`, `og-preview.png`, PNG icons) into `dist/`.
 * 2. Injects exact build-hashed JS/font assets and a versioned cache key into `dist/sw.js`
 *    so Classic play works offline after a single online visit without stale builds.
 * 3. Injects static SEO, canonical, Open Graph, Twitter Card, and PWA `<head>` tags
 *    directly into `dist/index.html`, plus dedicated static entrypoints for
 *    `dist/privacy/index.html` and `dist/terms/index.html` with route-specific titles,
 *    meta descriptions, and readable `<noscript>` policy text for crawlers & previews.
 */

const CANONICAL_ORIGIN = 'https://tilecraft-five.vercel.app';
const CONTACT_EMAIL = (
  process.env.EXPO_PUBLIC_CONTACT_EMAIL ||
  process.env.CONTACT_EMAIL ||
  'madebykubo@gmail.com'
).trim();
const EFFECTIVE_DATE = 'December 3, 2026';

const HOME_TITLE = 'TileCraft — Sliding Tile Puzzle & Custom Photo Puzzles';
const HOME_DESCRIPTION =
  'Play classic 3×3, 4×4, and 5×5 sliding tile puzzles or turn any photo into a custom sliding puzzle. Plays offline in your browser or as an installable app.';

const PRIVACY_TITLE = 'Privacy Policy | TileCraft';
const PRIVACY_DESCRIPTION =
  'Learn what TileCraft stores locally on your device, how Marketplace and Play Online photo uploads are handled, and how to delete your data.';

const TERMS_TITLE = 'Terms of Use | TileCraft';
const TERMS_DESCRIPTION =
  'TileCraft Terms of Use covering upload responsibilities, copyright rules and takedowns, prohibited content, moderation, and virtual coins.';

const root = process.cwd();
const publicDir = join(root, 'public');
const distDir = join(root, 'dist');
const indexHtmlPath = join(distDir, 'index.html');
const distSwPath = join(distDir, 'sw.js');

if (!existsSync(indexHtmlPath)) {
  console.error('dist/index.html not found. Run `expo export --platform web` first.');
  process.exit(1);
}

// 1. Recursively copy public assets (including public/fonts/) into dist/
function copyRecursive(srcDir, targetDir) {
  if (!existsSync(srcDir)) return;
  mkdirSync(targetDir, { recursive: true });
  for (const entry of readdirSync(srcDir)) {
    const srcPath = join(srcDir, entry);
    const destPath = join(targetDir, entry);
    if (statSync(srcPath).isDirectory()) {
      copyRecursive(srcPath, destPath);
    } else {
      copyFileSync(srcPath, destPath);
    }
  }
}

copyRecursive(publicDir, distDir);

// 2. Collect build-hashed JS bundle & required Ionicons font for deterministic SW precaching
function walkFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      walkFiles(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

const precacheUrls = new Set([
  '/',
  '/index.html',
  '/privacy',
  '/terms',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/maskable-512.png',
  '/apple-touch-icon.png',
  '/favicon.png',
  '/fonts/Silkscreen-Bold.ttf',
  '/fonts/PixelOperator-Bold.ttf',
]);

for (const file of walkFiles(join(distDir, '_expo'))) {
  if (file.endsWith('.js') || file.endsWith('.css')) {
    const webPath = '/' + relative(distDir, file).replace(/\\/g, '/');
    precacheUrls.add(webPath);
  }
}

for (const file of walkFiles(join(distDir, 'assets'))) {
  if (file.includes('Ionicons') && file.endsWith('.ttf')) {
    const webPath = '/' + relative(distDir, file).replace(/\\/g, '/');
    precacheUrls.add(webPath);
  }
}

const precacheList = Array.from(precacheUrls).sort();
const versionHash = createHash('sha256')
  .update(precacheList.join('|'))
  .digest('hex')
  .slice(0, 10);
const cacheName = `tilecraft-pwa-${versionHash}`;

if (existsSync(distSwPath)) {
  let swSource = readFileSync(distSwPath, 'utf8');
  swSource = swSource.replace('__TILECRAFT_CACHE_NAME__', cacheName);
  swSource = swSource.replace(
    /\/\*__TILECRAFT_PRECACHE_ASSETS__\*\/\s*\[[\s\S]*?\];/,
    `${JSON.stringify(precacheList, null, 2)};`
  );
  writeFileSync(distSwPath, swSource, 'utf8');
}

// 3. Build static SEO/OG HTML for /, /privacy, and /terms
const rawBaseHtml = readFileSync(indexHtmlPath, 'utf8');

function escapeHtmlAttr(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildRouteHtml(baseHtml, { title, description, canonicalPath, noscriptBody }) {
  let out = baseHtml;

  const safeTitle = escapeHtmlAttr(title);
  const safeDesc = escapeHtmlAttr(description);
  const canonicalUrl = `${CANONICAL_ORIGIN}${canonicalPath}`;

  // Strip any previously injected tags so script is idempotent
  out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`);
  out = out.replace(/<meta\s+name="description"[^>]*>\s*/gi, '');
  out = out.replace(/<meta\s+name="theme-color"[^>]*>\s*/gi, '');

  const staticHeadBlock = `
  <meta name="description" content="${safeDesc}" />
  <meta name="author" content="MadeByKubo" />
  <meta name="theme-color" content="#0F131D" />
  <link rel="canonical" href="${canonicalUrl}" />
  <link rel="manifest" href="/manifest.json" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  <meta name="mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="apple-mobile-web-app-title" content="TileCraft" />
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "VideoGame",
    "name": "TileCraft",
    "url": "https://tilecraft.madebykubo.com",
    "author": {
      "@type": "Organization",
      "name": "Made by Kubo",
      "url": "https://www.madebykubo.com"
    },
    "creator": {
      "@type": "Organization",
      "name": "Made by Kubo",
      "url": "https://www.madebykubo.com"
    }
  }
  </script>
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="TileCraft" />
  <meta property="og:url" content="${canonicalUrl}" />
  <meta property="og:title" content="${safeTitle}" />
  <meta property="og:description" content="${safeDesc}" />
  <meta property="og:image" content="${CANONICAL_ORIGIN}/og-preview.png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="TileCraft tactile sliding tile puzzle board with numbered tiles and custom photo puzzle preview" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${safeTitle}" />
  <meta name="twitter:description" content="${safeDesc}" />
  <meta name="twitter:image" content="${CANONICAL_ORIGIN}/og-preview.png" />
  <style id="tilecraft-fonts">
    @font-face {
      font-family: 'SilkscreenBold';
      src: url('/fonts/Silkscreen-Bold.ttf') format('truetype');
      font-weight: 700;
      font-style: normal;
      font-display: swap;
    }
    @font-face {
      font-family: 'PixelOperatorBold';
      src: url('/fonts/PixelOperator-Bold.ttf') format('truetype');
      font-weight: 700;
      font-style: normal;
      font-display: swap;
    }
  </style>`;

  if (!out.includes('property="og:image"')) {
    out = out.replace('</head>', `${staticHeadBlock}\n</head>`);
  }

  if (noscriptBody) {
    out = out.replace(
      /<noscript>[\s\S]*?<\/noscript>/i,
      `<noscript>\n${noscriptBody}\n    </noscript>`
    );
  }

  return out;
}

const privacyNoscript = `      <main style="max-width:720px;margin:24px auto;padding:16px;font-family:system-ui,sans-serif;color:#F4F3EF;background:#111214;line-height:1.6;">
        <h1>Privacy Policy — TileCraft</h1>
        <p>Effective date: ${EFFECTIVE_DATE}</p>
        <h2>1. What stays on your device</h2>
        <p>TileCraft stores your puzzle progress, saved games, coins and local history, private photo puzzles, Play Online nickname, preferences, and an anonymous device ID locally on your device. Private photo puzzles never leave your device unless you choose to publish them or start a Play Online duel.</p>
        <h2>2. What is uploaded to our servers</h2>
        <p>Daily Puzzle completions store your chosen leaderboard nickname, solve time, move count, star rating, grid size, and Daily Puzzle streak (including streak save date). Cloud wallet sync stores your anonymous account profile, virtual coin balance, unlocks, daily login streak, solo run timestamps, and coin transaction ledger. Public Marketplace uploads store your cropped image, title, category, grid size, coin price, creator name, and anonymous account ID. Play Online duel photos are shared only inside that 2-player session and deleted automatically after the session ends (within 24 hours). Optional race alerts (Web Push): if you turn on Race alerts when hosting a Board Room race or in the More tab, we store your browser&rsquo;s push subscription endpoint, encryption keys (p256dh and auth), and anonymous device ID solely to send a single browser alert when someone asks to join your open race; subscription details are never sent to analytics or third-party notification vendors and are deleted immediately when you turn alerts off, if revoked by your browser, or after 60 days without use. Feedback submissions store your message, category, device ID, and any optional email you provide.</p>
        <h2>3. Moderation, analytics (180-day retention) &amp; no sale of data</h2>
        <p>Public Marketplace uploads are scanned by automated safety filters and may enter a human review queue. Community reports store item ID, reason, optional note, anonymous account ID, device metadata, and timestamp. We record strictly allowlisted anonymous gameplay events (app opens, puzzle starts/completions/abandons, photo publish/report counts, online duel and Board Room lifecycle counts, Live Races widget taps, anonymous race-alert prompt outcomes, coin earn/spend reason categories, share clicks, install prompts/completions, and sponsor impressions/clicks) with no personal data or push subscription keys, retained for up to 180 days before automatic purge. TileCraft does not sell or rent your personal data.</p>
        <h2>4. Removing uploads &amp; contact</h2>
        <p>You can remove your own Marketplace uploads anytime inside TileCraft ("Remove my upload"), or request deletion by emailing <a href="mailto:${CONTACT_EMAIL}" style="color:#FF8A16;">${CONTACT_EMAIL}</a>.</p>
      </main>`;

const termsNoscript = `      <main style="max-width:720px;margin:24px auto;padding:16px;font-family:system-ui,sans-serif;color:#F4F3EF;background:#111214;line-height:1.6;">
        <h1>Terms of Use — TileCraft</h1>
        <p>Effective date: ${EFFECTIVE_DATE}</p>
        <h2>1. Who can use TileCraft &amp; upload responsibility</h2>
        <p>TileCraft is open to players aged 13+ (or younger with parental permission). You are responsible for every photo, title, and creator name you publish or share.</p>
        <h2 id="copyright">2. Copyright &amp; permissions</h2>
        <p>Only upload photos or artwork you own or have clear permission to share. Do not upload copyrighted characters, comic art, movie posters, or film stills without permission. Report suspected infringement via the in-app Report button or email <a href="mailto:${CONTACT_EMAIL}" style="color:#FF8A16;">${CONTACT_EMAIL}</a>. Copyright-reported items immediately lose paid pricing and are reviewed for takedown within 48 hours; repeat offenders are removed.</p>
        <h2>3. Prohibited content, moderation &amp; virtual coins</h2>
        <p>No sexual content, graphic violence, real-world violence, unsafe content involving minors, spam, or private personal data. We may moderate, hide, or remove public uploads. TileCraft coins and unlocks are virtual items with no cash value and cannot be exchanged for real money. Availability is provided as-is.</p>
        <h2>4. Contact</h2>
        <p>Questions or takedown notices: <a href="mailto:${CONTACT_EMAIL}" style="color:#FF8A16;">${CONTACT_EMAIL}</a>.</p>
      </main>`;

// Write dist/index.html
const homeNoscript = `      <main style="max-width:720px;margin:24px auto;padding:16px;font-family:system-ui,sans-serif;color:#F4F3EF;background:#111214;line-height:1.6;">
        <h1>TileCraft — Sliding Tile Puzzle</h1>
        <p>${HOME_DESCRIPTION}</p>
        <p>Built by <a href="https://www.madebykubo.com/games" rel="noopener" style="color:#FF8A16;">Made by Kubo</a> (<a href="https://www.madebykubo.com" rel="noopener" style="color:#FF8A16;">www.madebykubo.com</a>).</p>
      </main>`;

const homeHtml = buildRouteHtml(rawBaseHtml, {
  title: HOME_TITLE,
  description: HOME_DESCRIPTION,
  canonicalPath: '/',
  noscriptBody: homeNoscript,
});
writeFileSync(indexHtmlPath, homeHtml, 'utf8');

// Write dist/privacy/index.html
const privacyDir = join(distDir, 'privacy');
mkdirSync(privacyDir, { recursive: true });
writeFileSync(
  join(privacyDir, 'index.html'),
  buildRouteHtml(rawBaseHtml, {
    title: PRIVACY_TITLE,
    description: PRIVACY_DESCRIPTION,
    canonicalPath: '/privacy',
    noscriptBody: privacyNoscript,
  }),
  'utf8'
);

// Write dist/terms/index.html
const termsDir = join(distDir, 'terms');
mkdirSync(termsDir, { recursive: true });
writeFileSync(
  join(termsDir, 'index.html'),
  buildRouteHtml(rawBaseHtml, {
    title: TERMS_TITLE,
    description: TERMS_DESCRIPTION,
    canonicalPath: '/terms',
    noscriptBody: termsNoscript,
  }),
  'utf8'
);

console.log(
  `Injected SEO/OG metadata for /, /privacy, /terms, robots.txt, sitemap.xml, and SW precache (${cacheName}, ${precacheList.length} assets) into dist/`
);
