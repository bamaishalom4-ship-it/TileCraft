/**
 * Local Preview Server & Strict RBAC Admin Backend for TileCraft (/admin).
 *
 * Serves the built Expo Web `dist/` bundle with SPA fallback for `/admin`,
 * plus a local `/api/admin/*` API mirroring migrations 008–010 and
 * `supabase/functions/admin-api/index.ts` so the Admin Dashboard can be run,
 * manually explored, and RBAC-tested locally WITHOUT touching production Supabase.
 *
 * Local preview credentials are configurable via env vars (defaults are local-only
 * demo accounts strictly for preview testing):
 *   LOCAL_OWNER_EMAIL       (default: owner@tilecraft.local)
 *   LOCAL_OWNER_PASSWORD    (default: OwnerPass123!)
 *   LOCAL_MOD_EMAIL         (default: mod@tilecraft.local)
 *   LOCAL_MOD_PASSWORD      (default: ModPass123!)
 *   LOCAL_PLAYER_EMAIL      (default: player@tilecraft.local)
 *   LOCAL_PLAYER_PASSWORD   (default: PlayerPass123!)
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(REPO_ROOT, 'dist');
const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tilecraft-admin-uploads-'));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

function makeSvgDataUrl(label, bg, accent) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect width="256" height="256" fill="${bg}"/><rect x="18" y="18" width="220" height="220" fill="none" stroke="${accent}" stroke-width="8"/><circle cx="128" cy="108" r="44" fill="${accent}"/><text x="128" y="204" text-anchor="middle" font-family="monospace" font-size="22" font-weight="bold" fill="#F4F3EF">${label}</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

export function createLocalAdminServer(options = {}) {
  const ownerEmail = (process.env.LOCAL_OWNER_EMAIL || 'owner@tilecraft.local').toLowerCase();
  const ownerPassword = process.env.LOCAL_OWNER_PASSWORD || 'OwnerPass123!';
  const modEmail = (process.env.LOCAL_MOD_EMAIL || 'mod@tilecraft.local').toLowerCase();
  const modPassword = process.env.LOCAL_MOD_PASSWORD || 'ModPass123!';
  const playerEmail = (process.env.LOCAL_PLAYER_EMAIL || 'player@tilecraft.local').toLowerCase();
  const playerPassword = process.env.LOCAL_PLAYER_PASSWORD || 'PlayerPass123!';

  const now = Date.now();
  const isoAgo = (mins) => new Date(now - mins * 60_000).toISOString();

  // Simulated auth.users + public.admins
  const users = new Map([
    [
      '00000000-0000-4000-8000-000000000001',
      { id: '00000000-0000-4000-8000-000000000001', email: ownerEmail, password: ownerPassword },
    ],
    [
      '00000000-0000-4000-8000-000000000002',
      { id: '00000000-0000-4000-8000-000000000002', email: modEmail, password: modPassword },
    ],
    [
      '00000000-0000-4000-8000-000000000003',
      { id: '00000000-0000-4000-8000-000000000003', email: playerEmail, password: playerPassword },
    ],
    [
      '00000000-0000-4000-8000-000000000004',
      { id: '00000000-0000-4000-8000-000000000004', email: 'zara@example.com', password: 'demo' },
    ],
    [
      '00000000-0000-4000-8000-000000000005',
      { id: '00000000-0000-4000-8000-000000000005', email: 'tunde@example.com', password: 'demo' },
    ],
  ]);

  const admins = new Map([
    [
      '00000000-0000-4000-8000-000000000001',
      {
        userId: '00000000-0000-4000-8000-000000000001',
        email: ownerEmail,
        role: 'owner',
        createdAt: isoAgo(1440 * 14),
      },
    ],
    [
      '00000000-0000-4000-8000-000000000002',
      {
        userId: '00000000-0000-4000-8000-000000000002',
        email: modEmail,
        role: 'moderator',
        createdAt: isoAgo(1440 * 3),
      },
    ],
  ]);

  const tokens = new Map(); // bearerToken -> userId

  const players = new Map([
    [
      '00000000-0000-4000-8000-000000000003',
      {
        id: '00000000-0000-4000-8000-000000000003',
        username: 'PixelRunner',
        email: playerEmail,
        coins: 285,
        dailyStreak: 4,
        gamesPlayed: 18,
        duelWins: 5,
        duelLosses: 3,
        warningsCount: 0,
        uploadsMuted: false,
        banned: false,
        banReason: null,
        createdAt: isoAgo(1440 * 7),
      },
    ],
    [
      '00000000-0000-4000-8000-000000000004',
      {
        id: '00000000-0000-4000-8000-000000000004',
        username: 'ZaraFrames',
        email: 'zara@example.com',
        coins: 540,
        dailyStreak: 7,
        gamesPlayed: 42,
        duelWins: 11,
        duelLosses: 4,
        warningsCount: 1,
        uploadsMuted: false,
        banned: false,
        banReason: null,
        createdAt: isoAgo(120),
      },
    ],
    [
      '00000000-0000-4000-8000-000000000005',
      {
        id: '00000000-0000-4000-8000-000000000005',
        username: 'SpeedTile99',
        email: 'tunde@example.com',
        coins: 120,
        dailyStreak: 1,
        gamesPlayed: 9,
        duelWins: 7,
        duelLosses: 0,
        warningsCount: 0,
        uploadsMuted: false,
        banned: false,
        banReason: null,
        createdAt: isoAgo(45),
      },
    ],
  ]);

  const warnings = [
    {
      id: crypto.randomUUID(),
      userId: '00000000-0000-4000-8000-000000000004',
      adminId: '00000000-0000-4000-8000-000000000001',
      reason: 'Missing photographer credit on first upload',
      createdAt: isoAgo(600),
    },
  ];

  const pictures = [
    {
      id: '10000000-0000-4000-8000-000000000001',
      authorId: '00000000-0000-4000-8000-000000000001',
      authorName: 'MadeByKubo',
      title: 'Neon Arcade Alley',
      category: 'Retro',
      tags: ['arcade', 'city', 'neon'],
      imageUrl: makeSvgDataUrl('ARCADE', '#1C2833', '#FF8A16'),
      thumbnailUrl: null,
      storagePath: 'admin/neon-arcade.svg',
      recommendedGridSize: 4,
      coinPrice: 0,
      downloadCount: 84,
      flagCount: 0,
      status: 'approved',
      moderationReason: null,
      creditName: 'MadeByKubo',
      creditLink: 'https://instagram.com/madebykubo',
      source: 'admin',
      rightsConfirmed: true,
      isFeatured: true,
      communityPickOrder: 1,
      deletedAt: null,
      createdAt: isoAgo(1440 * 5),
    },
    {
      id: '10000000-0000-4000-8000-000000000002',
      authorId: '00000000-0000-4000-8000-000000000004',
      authorName: 'ZaraFrames',
      title: 'Golden Lagoon Sunset',
      category: 'Nature',
      tags: ['sunset', 'water'],
      imageUrl: makeSvgDataUrl('SUNSET', '#2E1E1B', '#F3B78E'),
      thumbnailUrl: null,
      storagePath: 'community/sunset.svg',
      recommendedGridSize: 3,
      coinPrice: 25,
      downloadCount: 31,
      flagCount: 2,
      status: 'pending',
      moderationReason: 'Awaiting moderator review',
      creditName: 'ZaraFrames',
      creditLink: 'https://instagram.com/zaraframes',
      source: 'community',
      rightsConfirmed: true,
      isFeatured: false,
      communityPickOrder: null,
      deletedAt: null,
      createdAt: isoAgo(35),
    },
    {
      id: '10000000-0000-4000-8000-000000000003',
      authorId: '00000000-0000-4000-8000-000000000003',
      authorName: 'PixelRunner',
      title: 'Ginger Tabby Portrait',
      category: 'Pets',
      tags: ['cat', 'portrait'],
      imageUrl: makeSvgDataUrl('TABBY', '#25262A', '#38A382'),
      thumbnailUrl: null,
      storagePath: 'community/tabby.svg',
      recommendedGridSize: 4,
      coinPrice: 0,
      downloadCount: 49,
      flagCount: 0,
      status: 'approved',
      moderationReason: null,
      creditName: 'PixelRunner',
      creditLink: null,
      source: 'community',
      rightsConfirmed: true,
      isFeatured: false,
      communityPickOrder: 2,
      deletedAt: null,
      createdAt: isoAgo(1440 * 2),
    },
  ];

  const reports = [
    {
      id: '20000000-0000-4000-8000-000000000001',
      puzzleId: '10000000-0000-4000-8000-000000000002',
      reporterId: '00000000-0000-4000-8000-000000000003',
      reporterName: 'PixelRunner',
      reporterDeviceId: 'dev-alpha-01',
      reason: 'copyright',
      details: 'Looks similar to a stock wallpaper — please verify rights.',
      status: 'open',
      resolutionNote: null,
      resolvedBy: null,
      resolvedAt: null,
      createdAt: isoAgo(22),
    },
    {
      id: '20000000-0000-4000-8000-000000000002',
      puzzleId: '10000000-0000-4000-8000-000000000002',
      reporterId: '00000000-0000-4000-8000-000000000005',
      reporterName: 'SpeedTile99',
      reporterDeviceId: 'dev-beta-02',
      reason: 'spam',
      details: 'Duplicate upload.',
      status: 'open',
      resolutionNote: null,
      resolvedBy: null,
      resolvedAt: null,
      createdAt: isoAgo(14),
    },
  ];

  const duels = [
    {
      id: '30000000-0000-4000-8000-000000000001',
      code: '482910',
      gridSize: 3,
      status: 'playing',
      hostName: 'PixelRunner',
      hostUserId: '00000000-0000-4000-8000-000000000003',
      guestName: 'ZaraFrames',
      guestUserId: '00000000-0000-4000-8000-000000000004',
      hostWins: 1,
      guestWins: 1,
      winnerName: null,
      winningTimeMs: null,
      flaggedSuspicious: false,
      suspiciousReason: null,
      autoSuspicious: false,
      autoSuspiciousReason: null,
      createdAt: isoAgo(38),
      updatedAt: isoAgo(28),
    },
    {
      id: '30000000-0000-4000-8000-000000000002',
      code: '739104',
      gridSize: 4,
      status: 'ended',
      hostName: 'SpeedTile99',
      hostUserId: '00000000-0000-4000-8000-000000000005',
      guestName: 'PixelRunner',
      guestUserId: '00000000-0000-4000-8000-000000000003',
      hostWins: 2,
      guestWins: 0,
      winnerName: 'SpeedTile99',
      winningTimeMs: 1820,
      flaggedSuspicious: false,
      suspiciousReason: null,
      autoSuspicious: true,
      autoSuspiciousReason: 'Win time 1.82s below 10.0s threshold for 4×4',
      createdAt: isoAgo(95),
      updatedAt: isoAgo(90),
    },
  ];

  const coinTransactions = [
    {
      id: '40000000-0000-4000-8000-000000000001',
      userId: '00000000-0000-4000-8000-000000000003',
      username: 'PixelRunner',
      delta: 35,
      balanceAfter: 285,
      txType: 'puzzle_win',
      referenceId: 'run-3x3-001',
      note: null,
      isOutlier: false,
      outlierReason: null,
      createdAt: isoAgo(18),
    },
    {
      id: '40000000-0000-4000-8000-000000000002',
      userId: '00000000-0000-4000-8000-000000000005',
      username: 'SpeedTile99',
      delta: 185,
      balanceAfter: 305,
      txType: 'puzzle_win',
      referenceId: 'run-anomaly-99',
      note: null,
      isOutlier: true,
      outlierReason: 'Exceeded 150/day solo win cap & single win max (+80)',
      createdAt: isoAgo(52),
    },
  ];

  const sponsors = [
    {
      id: '50000000-0000-4000-8000-000000000001',
      name: 'Kubo Arcade Studio',
      logoUrl: 'https://tilecraft-five.vercel.app/icon-192.png',
      creditLink: 'https://instagram.com/madebykubo',
      placement: 'featured_community_pick',
      startsAt: isoAgo(1440),
      endsAt: new Date(now + 14 * 86400_000).toISOString(),
      isActive: true,
      notes: 'Preview campaign entry (display wired later)',
      deletedAt: null,
      createdAt: isoAgo(1440),
    },
  ];

  const announcements = [
    {
      id: '60000000-0000-4000-8000-000000000001',
      title: 'Weekend Photo Jam',
      message: 'Submit your favorite cityscape photos to Community Picks this weekend!',
      startsAt: isoAgo(180),
      endsAt: new Date(now + 3 * 86400_000).toISOString(),
      isEnabled: true,
      deletedAt: null,
      createdAt: isoAgo(180),
    },
  ];

  const auditLog = [
    {
      id: '70000000-0000-4000-8000-000000000001',
      adminId: '00000000-0000-4000-8000-000000000001',
      adminEmail: ownerEmail,
      action: 'picture.upload',
      targetType: 'puzzle',
      targetId: '10000000-0000-4000-8000-000000000001',
      details: { title: 'Neon Arcade Alley', source: 'admin', rightsConfirmed: true },
      createdAt: isoAgo(1440 * 5),
    },
  ];

  const writeAudit = (admin, action, targetType, targetId, details = {}) => {
    auditLog.unshift({
      id: crypto.randomUUID(),
      adminId: admin.userId,
      adminEmail: admin.email,
      action,
      targetType,
      targetId,
      details,
      createdAt: new Date().toISOString(),
    });
  };

  const json = (res, status, body) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    });
    res.end(JSON.stringify(body));
  };

  const readJson = (req) =>
    new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      req.on('data', (chunk) => {
        total += chunk.length;
        if (total > 12 * 1024 * 1024) {
          reject(new Error('Payload too large'));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        if (!raw) return resolve({});
        try {
          resolve(JSON.parse(raw));
        } catch {
          reject(new Error('Invalid JSON'));
        }
      });
      req.on('error', reject);
    });

  const authenticate = (req) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) return null;
    const uid = tokens.get(token);
    if (!uid) return null;
    const user = users.get(uid);
    if (!user) return null;
    const admin = admins.get(uid) || null;
    return { token, user, admin };
  };

  const requireAdmin = (req, res) => {
    const ctx = authenticate(req);
    if (!ctx) {
      json(res, 401, { error: 'Authentication required' });
      return null;
    }
    if (!ctx.admin) {
      json(res, 403, { error: 'Forbidden: admin access required' });
      return null;
    }
    return ctx;
  };

  const requireOwner = (req, res) => {
    const ctx = requireAdmin(req, res);
    if (!ctx) return null;
    if (ctx.admin.role !== 'owner') {
      json(res, 403, { error: 'Forbidden: owner role required' });
      return null;
    }
    return ctx;
  };

  const enrichReport = (rep) => {
    const pic = pictures.find((p) => p.id === rep.puzzleId);
    const reportCountForPicture = reports.filter((r) => r.puzzleId === rep.puzzleId).length;
    return {
      ...rep,
      puzzleTitle: pic?.title ?? 'Deleted Puzzle',
      puzzleImageUrl: pic?.imageUrl ?? '',
      puzzleStatus: pic?.status ?? 'hidden',
      uploaderId: pic?.authorId ?? null,
      uploaderName: pic?.authorName ?? 'Unknown',
      reportCountForPicture,
    };
  };

  const enrichPlayer = (pl) => {
    const uploads = pictures.filter((p) => p.authorId === pl.id);
    const uploadIds = new Set(uploads.map((u) => u.id));
    const repCount = reports.filter((r) => uploadIds.has(r.puzzleId)).length;
    return {
      ...pl,
      uploadsCount: uploads.length,
      reportsAgainstCount: repCount,
    };
  };

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = urlObj.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
      });
      res.end();
      return;
    }

    // Serve uploaded preview photos from disk
    if (pathname.startsWith('/api/admin-uploads/')) {
      const safeFile = path.basename(pathname);
      const filePath = path.join(UPLOAD_DIR, safeFile);
      if (fs.existsSync(filePath)) {
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
        return;
      }
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    // =========================================================================
    // ADMIN API ROUTES (`/api/admin/*`)
    // =========================================================================
    if (pathname.startsWith('/api/admin')) {
      const sub = pathname.slice('/api/admin'.length) || '/';

      try {
        // Sign in
        if (sub === '/auth/sign-in' && req.method === 'POST') {
          const body = await readJson(req);
          const email = String(body.email || '').trim().toLowerCase();
          const password = String(body.password || '');
          const found = Array.from(users.values()).find(
            (u) => u.email === email && u.password === password
          );
          if (!found) {
            return json(res, 401, { error: 'Invalid email or password.' });
          }
          const token = crypto.randomBytes(24).toString('hex');
          tokens.set(token, found.id);
          const adm = admins.get(found.id) || null;
          return json(res, 200, {
            token,
            userId: found.id,
            email: found.email,
            isAdmin: Boolean(adm),
            role: adm?.role ?? null,
          });
        }

        if (sub === '/auth/sign-out' && req.method === 'POST') {
          const ctx = authenticate(req);
          if (ctx) tokens.delete(ctx.token);
          return json(res, 200, { ok: true });
        }

        if (sub === '/me' && req.method === 'GET') {
          const ctx = authenticate(req);
          if (!ctx) {
            return json(res, 200, { signedIn: false, isAdmin: false, role: null });
          }
          return json(res, 200, {
            signedIn: true,
            userId: ctx.user.id,
            email: ctx.user.email,
            isAdmin: Boolean(ctx.admin),
            role: ctx.admin?.role ?? null,
          });
        }

        // 1. Overview
        if (sub === '/overview' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          const openReports = reports.filter((r) => r.status === 'open');
          const pendingPhotos = pictures.filter(
            (p) => !p.deletedAt && (p.status === 'pending' || p.status === 'flagged')
          );
          const stuckDuels = duels.filter((d) =>
            ['waiting', 'countdown', 'playing'].includes(d.status)
          );
          const needsAttention = [
            ...pendingPhotos.map((p) => ({
              id: p.id,
              kind: 'pending_photo',
              title: p.title,
              subtitle: `Pending community photo by ${p.authorName}`,
              severity: p.status === 'flagged' ? 'high' : 'medium',
              createdAt: p.createdAt,
            })),
            ...openReports.map((r) => {
              const er = enrichReport(r);
              return {
                id: r.id,
                kind: 'open_report',
                title: er.puzzleTitle,
                subtitle: `Open ${r.reason} report by ${r.reporterName}`,
                severity: r.reason === 'copyright' ? 'high' : 'medium',
                createdAt: r.createdAt,
              };
            }),
            ...stuckDuels.map((d) => ({
              id: d.id,
              kind: 'stuck_duel',
              title: `Duel Room #${d.code}`,
              subtitle: `${d.status} — ${d.hostName} vs ${d.guestName}`,
              severity: 'medium',
              createdAt: d.updatedAt,
            })),
          ];

          return json(res, 200, {
            counts: {
              players: players.size,
              newPlayersToday: 2,
              puzzlesPlayed: 69,
              duelsToday: duels.length,
              openReports: openReports.length,
              pendingPhotos: pendingPhotos.length,
              suspiciousDuels: duels.filter((d) => d.flaggedSuspicious || d.autoSuspicious).length,
            },
            needsAttention,
          });
        }

        // 2. Pictures
        if (sub === '/pictures' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          const includeDeleted = urlObj.searchParams.get('includeDeleted') === '1';
          const list = includeDeleted ? pictures : pictures.filter((p) => !p.deletedAt);
          return json(res, 200, { pictures: list });
        }

        if (sub === '/pictures' && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const body = await readJson(req);
          if (!body.rightsConfirmed) {
            return json(res, 400, { error: 'Rights confirmation is required.' });
          }
          const title = String(body.title || '').trim();
          if (title.length < 2) {
            return json(res, 400, { error: 'Title must be at least 2 characters.' });
          }
          let imageUrl = makeSvgDataUrl(title.slice(0, 8).toUpperCase(), '#26282B', '#FF8A16');
          let storagePath = `admin/${Date.now()}.png`;
          if (typeof body.dataUrl === 'string' && body.dataUrl.startsWith('data:image/')) {
            const match = body.dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
            if (match) {
              const ext = match[1].includes('png') ? 'png' : match[1].includes('webp') ? 'webp' : 'jpg';
              const fname = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
              fs.writeFileSync(path.join(UPLOAD_DIR, fname), Buffer.from(match[2], 'base64'));
              storagePath = `admin/${fname}`;
              imageUrl = `/api/admin-uploads/${fname}`;
            }
          }
          const src = body.source === 'community' ? 'community' : 'admin';
          const pic = {
            id: crypto.randomUUID(),
            authorId: ctx.user.id,
            authorName: body.creditName || ctx.admin.email,
            title,
            category: body.category || 'Art',
            tags: Array.isArray(body.tags) ? body.tags : [],
            imageUrl,
            thumbnailUrl: null,
            storagePath,
            recommendedGridSize: [3, 4, 5].includes(Number(body.recommendedGridSize))
              ? Number(body.recommendedGridSize)
              : 4,
            coinPrice: Math.max(0, Math.min(250, Number(body.coinPrice) || 0)),
            downloadCount: 0,
            flagCount: 0,
            status: src === 'admin' ? 'approved' : 'pending',
            moderationReason: null,
            creditName: body.creditName || null,
            creditLink: body.creditLink || null,
            source: src,
            rightsConfirmed: true,
            isFeatured: Boolean(body.isFeatured),
            communityPickOrder: null,
            deletedAt: null,
            createdAt: new Date().toISOString(),
          };
          pictures.unshift(pic);
          writeAudit(ctx.admin, 'picture.upload', 'puzzle', pic.id, {
            title: pic.title,
            source: pic.source,
            category: pic.category,
            rightsConfirmed: true,
          });
          return json(res, 200, { picture: pic });
        }

        if (sub === '/pictures/reorder' && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const body = await readJson(req);
          const ids = Array.isArray(body.orderedIds) ? body.orderedIds : [];
          ids.forEach((id, idx) => {
            const p = pictures.find((x) => x.id === id);
            if (p) p.communityPickOrder = idx + 1;
          });
          writeAudit(ctx.admin, 'picture.reorder_picks', 'puzzle', null, { orderedIds: ids });
          return json(res, 200, { ok: true });
        }

        const picMatch = sub.match(/^\/pictures\/([^/]+)(?:\/(review|delete|restore))?$/);
        if (picMatch) {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const [, id, op] = picMatch;
          const pic = pictures.find((p) => p.id === decodeURIComponent(id));
          if (!pic) return json(res, 404, { error: 'Picture not found' });

          if (!op && req.method === 'PATCH') {
            const body = await readJson(req);
            if (body.title) pic.title = String(body.title).trim();
            if ('creditName' in body) pic.creditName = body.creditName || null;
            if ('creditLink' in body) pic.creditLink = body.creditLink || null;
            if (body.category) pic.category = body.category;
            if (Array.isArray(body.tags)) pic.tags = body.tags;
            if (typeof body.isFeatured === 'boolean') pic.isFeatured = body.isFeatured;
            writeAudit(ctx.admin, 'picture.update', 'puzzle', pic.id, { title: pic.title });
            return json(res, 200, { picture: pic });
          }

          if (op === 'review' && req.method === 'POST') {
            const body = await readJson(req);
            const decision = String(body.decision || '');
            if (!['approved', 'rejected', 'hidden'].includes(decision)) {
              return json(res, 400, { error: 'Invalid decision' });
            }
            pic.status = decision;
            pic.moderationReason = body.reason || null;
            writeAudit(ctx.admin, `picture.${decision}`, 'puzzle', pic.id, {
              title: pic.title,
              reason: body.reason || null,
            });
            return json(res, 200, { picture: pic });
          }

          if (op === 'delete' && req.method === 'POST') {
            const body = await readJson(req);
            pic.deletedAt = new Date().toISOString();
            pic.status = 'hidden';
            pic.moderationReason = body.reason || 'Soft-deleted by admin';
            writeAudit(ctx.admin, 'picture.soft_delete', 'puzzle', pic.id, {
              title: pic.title,
              reason: pic.moderationReason,
            });
            return json(res, 200, { picture: pic });
          }

          if (op === 'restore' && req.method === 'POST') {
            pic.deletedAt = null;
            pic.status = 'approved';
            pic.moderationReason = null;
            writeAudit(ctx.admin, 'picture.restore', 'puzzle', pic.id, { title: pic.title });
            return json(res, 200, { picture: pic });
          }
        }

        // 3. Reports
        if (sub === '/reports' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          const st = urlObj.searchParams.get('status');
          const list = reports
            .filter((r) => (!st || st === 'all' ? true : r.status === st))
            .map(enrichReport);
          return json(res, 200, { reports: list });
        }

        const repMatch = sub.match(/^\/reports\/([^/]+)\/resolve$/);
        if (repMatch && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const rep = reports.find((r) => r.id === decodeURIComponent(repMatch[1]));
          if (!rep) return json(res, 404, { error: 'Report not found' });
          const body = await readJson(req);
          const action = String(body.action || '');
          const note = body.note ? String(body.note).trim() : null;
          const pic = pictures.find((p) => p.id === rep.puzzleId);

          if (action === 'hide_picture' && pic) {
            pic.status = 'hidden';
            rep.status = 'resolved';
          } else if (action === 'delete_picture' && pic) {
            pic.deletedAt = new Date().toISOString();
            pic.status = 'hidden';
            rep.status = 'resolved';
          } else if (action === 'dismiss') {
            rep.status = 'dismissed';
          } else if (action === 'warn_uploader' && pic) {
            const pl = players.get(pic.authorId);
            if (pl) pl.warningsCount += 1;
            warnings.unshift({
              id: crypto.randomUUID(),
              userId: pic.authorId,
              adminId: ctx.user.id,
              reason: note || `Report warning (${rep.reason})`,
              createdAt: new Date().toISOString(),
            });
            rep.status = 'resolved';
          } else if (action === 'ban_uploader' && pic) {
            const pl = players.get(pic.authorId);
            if (pl) {
              pl.banned = true;
              pl.banReason = note || `Banned from report (${rep.reason})`;
            }
            rep.status = 'resolved';
          } else if (action === 'add_note') {
            rep.resolutionNote = note;
          } else {
            return json(res, 400, { error: 'Unsupported report action' });
          }

          if (note) rep.resolutionNote = note;
          if (action !== 'add_note') {
            rep.resolvedBy = ctx.user.id;
            rep.resolvedAt = new Date().toISOString();
          }
          writeAudit(ctx.admin, `report.${action}`, 'report', rep.id, {
            puzzleId: rep.puzzleId,
            note,
          });
          return json(res, 200, { ok: true });
        }

        // 4. Players
        if (sub === '/players' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
          const list = Array.from(players.values())
            .map(enrichPlayer)
            .filter((p) =>
              !q
                ? true
                : p.username.toLowerCase().includes(q) ||
                  p.id.toLowerCase().includes(q) ||
                  (p.email || '').toLowerCase().includes(q)
            );
          return json(res, 200, { players: list });
        }

        const plMatch = sub.match(/^\/players\/([^/]+)(?:\/(warn|mute|ban|coins))?$/);
        if (plMatch) {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const [, rawId, op] = plMatch;
          const pl = players.get(decodeURIComponent(rawId));
          if (!pl) return json(res, 404, { error: 'Player not found' });

          if (!op && req.method === 'GET') {
            const uploads = pictures.filter((p) => p.authorId === pl.id);
            const uploadIds = new Set(uploads.map((u) => u.id));
            return json(res, 200, {
              player: enrichPlayer(pl),
              uploads,
              reportsAgainst: reports.filter((r) => uploadIds.has(r.puzzleId)).map(enrichReport),
              warnings: warnings.filter((w) => w.userId === pl.id),
              recentTransactions: coinTransactions.filter((t) => t.userId === pl.id),
            });
          }

          const body = await readJson(req);
          if (op === 'warn' && req.method === 'POST') {
            const reason = String(body.reason || '').trim();
            if (reason.length < 2) return json(res, 400, { error: 'Reason required' });
            pl.warningsCount += 1;
            warnings.unshift({
              id: crypto.randomUUID(),
              userId: pl.id,
              adminId: ctx.user.id,
              reason,
              createdAt: new Date().toISOString(),
            });
            writeAudit(ctx.admin, 'player.warn', 'player', pl.id, { reason });
            return json(res, 200, { ok: true });
          }

          if (op === 'mute' && req.method === 'POST') {
            pl.uploadsMuted = Boolean(body.muted);
            writeAudit(
              ctx.admin,
              pl.uploadsMuted ? 'player.mute_uploads' : 'player.unmute_uploads',
              'player',
              pl.id,
              { muted: pl.uploadsMuted }
            );
            return json(res, 200, { ok: true });
          }

          if (op === 'ban' && req.method === 'POST') {
            pl.banned = Boolean(body.banned);
            pl.banReason = pl.banned ? body.reason || 'Policy violation' : null;
            writeAudit(ctx.admin, pl.banned ? 'player.ban' : 'player.unban', 'player', pl.id, {
              banned: pl.banned,
              reason: pl.banReason,
            });
            return json(res, 200, { ok: true });
          }

          if (op === 'coins' && req.method === 'POST') {
            const delta = parseInt(body.delta, 10);
            const reason = String(body.reason || '').trim();
            if (!Number.isFinite(delta) || delta === 0) {
              return json(res, 400, { error: 'Non-zero coin delta required' });
            }
            if (reason.length < 3) {
              return json(res, 400, { error: 'Reason required for coin adjustments' });
            }
            const prev = pl.coins;
            pl.coins = Math.max(0, prev + delta);
            const applied = pl.coins - prev;
            coinTransactions.unshift({
              id: crypto.randomUUID(),
              userId: pl.id,
              username: pl.username,
              delta: applied,
              balanceAfter: pl.coins,
              txType: 'admin_adjustment',
              referenceId: `admin:${Date.now()}`,
              note: reason,
              isOutlier: Math.abs(applied) >= 250,
              outlierReason: Math.abs(applied) >= 250 ? 'Large admin adjustment' : null,
              createdAt: new Date().toISOString(),
            });
            writeAudit(ctx.admin, 'player.adjust_coins', 'player', pl.id, {
              delta: applied,
              newBalance: pl.coins,
              reason,
            });
            return json(res, 200, { ok: true, newBalance: pl.coins });
          }
        }

        // 5. Duels
        if (sub === '/duels' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          return json(res, 200, { duels });
        }

        const duelMatch = sub.match(/^\/duels\/([^/]+)\/(flag|end)$/);
        if (duelMatch && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const room = duels.find((d) => d.id === decodeURIComponent(duelMatch[1]));
          if (!room) return json(res, 404, { error: 'Duel room not found' });
          const body = await readJson(req);
          if (duelMatch[2] === 'flag') {
            room.flaggedSuspicious = Boolean(body.flagged);
            room.suspiciousReason = room.flaggedSuspicious ? body.reason || 'Flagged by admin' : null;
            writeAudit(
              ctx.admin,
              room.flaggedSuspicious ? 'duel.flag_suspicious' : 'duel.clear_suspicious',
              'duel',
              room.id,
              { code: room.code, reason: room.suspiciousReason }
            );
            return json(res, 200, { ok: true });
          }
          room.status = 'ended';
          room.updatedAt = new Date().toISOString();
          writeAudit(ctx.admin, 'duel.end_room', 'duel', room.id, {
            code: room.code,
            reason: body.reason || 'Ended stuck room',
          });
          return json(res, 200, { ok: true });
        }

        // 6. Coins
        if (sub === '/coins' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          return json(res, 200, { transactions: coinTransactions });
        }

        // 7. Sponsors
        if (sub === '/sponsors' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          return json(res, 200, { sponsors });
        }

        if (sub === '/sponsors' && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const body = await readJson(req);
          let item = body.id ? sponsors.find((s) => s.id === body.id) : null;
          if (item) {
            Object.assign(item, {
              name: body.name || item.name,
              logoUrl: body.logoUrl ?? item.logoUrl,
              creditLink: body.creditLink ?? item.creditLink,
              placement: body.placement || item.placement,
              startsAt: body.startsAt || item.startsAt,
              endsAt: body.endsAt ?? item.endsAt,
              isActive: typeof body.isActive === 'boolean' ? body.isActive : item.isActive,
              notes: body.notes ?? item.notes,
            });
            writeAudit(ctx.admin, 'sponsor.update', 'sponsor', item.id, { name: item.name });
          } else {
            item = {
              id: crypto.randomUUID(),
              name: String(body.name || '').trim(),
              logoUrl: body.logoUrl || null,
              creditLink: body.creditLink || null,
              placement: body.placement || 'sponsored_pack',
              startsAt: body.startsAt || new Date().toISOString(),
              endsAt: body.endsAt || null,
              isActive: body.isActive !== false,
              notes: body.notes || null,
              deletedAt: null,
              createdAt: new Date().toISOString(),
            };
            sponsors.unshift(item);
            writeAudit(ctx.admin, 'sponsor.create', 'sponsor', item.id, { name: item.name });
          }
          return json(res, 200, { sponsor: item });
        }

        const spMatch = sub.match(/^\/sponsors\/([^/]+)\/(delete|restore)$/);
        if (spMatch && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const item = sponsors.find((s) => s.id === decodeURIComponent(spMatch[1]));
          if (!item) return json(res, 404, { error: 'Sponsor not found' });
          const restore = spMatch[2] === 'restore';
          item.deletedAt = restore ? null : new Date().toISOString();
          writeAudit(ctx.admin, restore ? 'sponsor.restore' : 'sponsor.soft_delete', 'sponsor', item.id, { name: item.name });
          return json(res, 200, { ok: true });
        }

        // 8. Announcements
        if (sub === '/announcements' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          return json(res, 200, { announcements });
        }

        if (sub === '/announcements' && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const body = await readJson(req);
          let item = body.id ? announcements.find((a) => a.id === body.id) : null;
          if (item) {
            Object.assign(item, {
              title: body.title || item.title,
              message: body.message || item.message,
              startsAt: body.startsAt || item.startsAt,
              endsAt: body.endsAt ?? item.endsAt,
              isEnabled: typeof body.isEnabled === 'boolean' ? body.isEnabled : item.isEnabled,
            });
            writeAudit(ctx.admin, 'announcement.update', 'announcement', item.id, { title: item.title });
          } else {
            item = {
              id: crypto.randomUUID(),
              title: String(body.title || '').trim(),
              message: String(body.message || '').trim(),
              startsAt: body.startsAt || new Date().toISOString(),
              endsAt: body.endsAt || null,
              isEnabled: body.isEnabled !== false,
              deletedAt: null,
              createdAt: new Date().toISOString(),
            };
            announcements.unshift(item);
            writeAudit(ctx.admin, 'announcement.create', 'announcement', item.id, { title: item.title });
          }
          return json(res, 200, { announcement: item });
        }

        const annMatch = sub.match(/^\/announcements\/([^/]+)\/(delete|restore)$/);
        if (annMatch && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const item = announcements.find((a) => a.id === decodeURIComponent(annMatch[1]));
          if (!item) return json(res, 404, { error: 'Announcement not found' });
          const restore = annMatch[2] === 'restore';
          item.deletedAt = restore ? null : new Date().toISOString();
          writeAudit(ctx.admin, restore ? 'announcement.restore' : 'announcement.soft_delete', 'announcement', item.id, { title: item.title });
          return json(res, 200, { ok: true });
        }

        // 9. Admins Roster & Owner-only Role Management
        if (sub === '/admins' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          return json(res, 200, { admins: Array.from(admins.values()) });
        }

        if (sub === '/admins/invite' && req.method === 'POST') {
          const ctx = requireOwner(req, res);
          if (!ctx) return;
          const body = await readJson(req);
          const email = String(body.email || '').trim().toLowerCase();
          if (!email || !email.includes('@')) {
            return json(res, 400, { error: 'Valid email is required' });
          }
          let target = Array.from(users.values()).find((u) => u.email === email);
          if (!target) {
            target = { id: crypto.randomUUID(), email, password: 'InvitedModPassword123!' };
            users.set(target.id, target);
          }
          const existing = admins.get(target.id);
          if (existing?.role === 'owner') {
            return json(res, 409, { error: 'User is already an owner' });
          }
          const entry = {
            userId: target.id,
            email,
            role: 'moderator',
            createdAt: new Date().toISOString(),
          };
          admins.set(target.id, entry);
          writeAudit(ctx.admin, 'admin.invite_moderator', 'admin', target.id, { email });
          return json(res, 200, { admin: entry });
        }

        const admDelMatch = sub.match(/^\/admins\/([^/]+)$/);
        if (admDelMatch && req.method === 'DELETE') {
          const ctx = requireOwner(req, res);
          if (!ctx) return;
          const uid = decodeURIComponent(admDelMatch[1]);
          const target = admins.get(uid);
          if (!target) return json(res, 404, { error: 'Admin not found' });
          if (target.role === 'owner' || uid === ctx.user.id) {
            return json(res, 403, { error: 'Cannot remove owner account' });
          }
          admins.delete(uid);
          writeAudit(ctx.admin, 'admin.remove_moderator', 'admin', uid, { email: target.email });
          return json(res, 200, { ok: true });
        }

        // 10. Audit Log (Strictly Read-Only — DELETE/PATCH always 403)
        if (sub.startsWith('/audit-log')) {
          if (req.method !== 'GET') {
            if (!requireAdmin(req, res)) return;
            return json(res, 403, {
              error: 'Forbidden: audit_log is immutable and cannot be modified or deleted',
            });
          }
          if (!requireAdmin(req, res)) return;
          const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
          const entries = !q
            ? auditLog
            : auditLog.filter(
                (e) =>
                  e.action.toLowerCase().includes(q) ||
                  e.targetType.toLowerCase().includes(q) ||
                  (e.adminEmail || '').toLowerCase().includes(q) ||
                  JSON.stringify(e.details).toLowerCase().includes(q)
              );
          return json(res, 200, { entries });
        }

        return json(res, 404, { error: 'Not found' });
      } catch (err) {
        return json(res, 400, { error: err instanceof Error ? err.message : 'Bad request' });
      }
    }

    // =========================================================================
    // STATIC EXPO WEB DIST/ SERVING + SPA FALLBACK
    // =========================================================================
    const cleanRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    let filePath = path.join(DIST_DIR, cleanRel);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      const indexInside = path.join(filePath, 'index.html');
      filePath = fs.existsSync(indexInside) ? indexInside : path.join(DIST_DIR, 'index.html');
    }
    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('dist/index.html not found. Run npm run build:pwa first.');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  const port = options.port ?? Number(process.env.ADMIN_PREVIEW_PORT || 4173);
  return {
    server,
    port,
    credentials: {
      owner: { email: ownerEmail, password: ownerPassword },
      moderator: { email: modEmail, password: modPassword },
      player: { email: playerEmail, password: playerPassword },
    },
    start: () =>
      new Promise((resolve) => {
        server.listen(port, '127.0.0.1', () => {
          const addr = server.address();
          resolve(typeof addr === 'object' && addr ? addr.port : port);
        });
      }),
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}

// Run directly as CLI server
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const srv = createLocalAdminServer();
  srv.start().then((port) => {
    console.log(`TileCraft Local Admin Preview Server running at http://127.0.0.1:${port}`);
    console.log(`  Player App: http://127.0.0.1:${port}/`);
    console.log(`  Admin App:  http://127.0.0.1:${port}/admin`);
    console.log(`  Preview Accounts (local-only):`);
    console.log(`    Owner:     ${srv.credentials.owner.email} / ${srv.credentials.owner.password}`);
    console.log(`    Moderator: ${srv.credentials.moderator.email} / ${srv.credentials.moderator.password}`);
    console.log(`    Player:    ${srv.credentials.player.email} / ${srv.credentials.player.password}`);
  });
}
