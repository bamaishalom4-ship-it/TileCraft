import type { Board, GridSize } from '../types/puzzle';
import { generateSeededDuelBoard } from '../engine/seededDuel';

/** Epoch date for Daily Puzzle #1 (UTC). */
export const DAILY_EPOCH_UTC = '2026-12-01';

export interface DailyArtworkTheme {
  id: string;
  title: string;
  bgTop: string;
  bgBottom: string;
  accentA: string;
  accentB: string;
  accentC: string;
  motif:
    | 'skyline'
    | 'sunset'
    | 'mountain'
    | 'comet'
    | 'lighthouse'
    | 'eclipse'
    | 'highway'
    | 'cassette'
    | 'valley'
    | 'express'
    | 'torii'
    | 'pyramid'
    | 'reef'
    | 'lunar';
}

export interface DailyPuzzleSpec {
  dateKey: string;
  puzzleNumber: number;
  seed: number;
  gridSize: GridSize;
  theme: DailyArtworkTheme;
  title: string;
  imageUri: string;
  board: Board;
}

export interface DailyCompletionEntry {
  dateKey: string;
  puzzleNumber: number;
  gridSize: GridSize;
  moves: number;
  elapsedSeconds: number;
  stars: 1 | 2 | 3;
  completedAt: string;
}

export interface DailyProgressState {
  currentStreak: number;
  bestStreak: number;
  lastCompletedDate: string | null;
  history: DailyCompletionEntry[];
}

export const EMPTY_DAILY_PROGRESS: DailyProgressState = {
  currentStreak: 0,
  bestStreak: 0,
  lastCompletedDate: null,
  history: [],
};

export const DAILY_ARTWORK_THEMES: DailyArtworkTheme[] = [
  {
    id: 'midnight-skyline',
    title: 'Midnight Skyline',
    bgTop: '#162038',
    bgBottom: '#2B3A67',
    accentA: '#FF8A16',
    accentB: '#F3B78E',
    accentC: '#38A382',
    motif: 'skyline',
  },
  {
    id: 'neon-sunset',
    title: 'Neon Sunset',
    bgTop: '#2D1436',
    bgBottom: '#A63A50',
    accentA: '#FFB74D',
    accentB: '#FF6F61',
    accentC: '#4ECDC4',
    motif: 'sunset',
  },
  {
    id: 'pixel-mountain',
    title: 'Pixel Mountain',
    bgTop: '#183046',
    bgBottom: '#355C7D',
    accentA: '#F67280',
    accentB: '#F8B195',
    accentC: '#6CE0B8',
    motif: 'mountain',
  },
  {
    id: 'arcade-comet',
    title: 'Arcade Comet',
    bgTop: '#11162B',
    bgBottom: '#243B55',
    accentA: '#FF8A16',
    accentB: '#FFD166',
    accentC: '#5BC0EB',
    motif: 'comet',
  },
  {
    id: 'harbor-lighthouse',
    title: 'Harbor Lighthouse',
    bgTop: '#1B2D45',
    bgBottom: '#2E5984',
    accentA: '#E85D5A',
    accentB: '#F4F3EF',
    accentC: '#FFD166',
    motif: 'lighthouse',
  },
  {
    id: 'solar-eclipse',
    title: 'Solar Eclipse',
    bgTop: '#191326',
    bgBottom: '#3B1F4B',
    accentA: '#FF8A16',
    accentB: '#FFE082',
    accentC: '#80CBC4',
    motif: 'eclipse',
  },
  {
    id: 'cyber-highway',
    title: 'Cyber Highway',
    bgTop: '#1A1334',
    bgBottom: '#3A1C71',
    accentA: '#FF8A16',
    accentB: '#D76D77',
    accentC: '#4DD0E1',
    motif: 'highway',
  },
  {
    id: 'retro-cassette',
    title: 'Retro Cassette',
    bgTop: '#242933',
    bgBottom: '#3B4252',
    accentA: '#FF8A16',
    accentB: '#EBCB8B',
    accentC: '#88C0D0',
    motif: 'cassette',
  },
  {
    id: 'emerald-valley',
    title: 'Emerald Valley',
    bgTop: '#13312E',
    bgBottom: '#26605A',
    accentA: '#F4A261',
    accentB: '#E9C46A',
    accentC: '#6CE0B8',
    motif: 'valley',
  },
  {
    id: 'starlight-express',
    title: 'Starlight Express',
    bgTop: '#141A2E',
    bgBottom: '#2E3B59',
    accentA: '#FF8A16',
    accentB: '#F4F3EF',
    accentC: '#64B5F6',
    motif: 'express',
  },
  {
    id: 'crimson-torii',
    title: 'Crimson Torii',
    bgTop: '#23192D',
    bgBottom: '#5E2B41',
    accentA: '#E63946',
    accentB: '#FFB703',
    accentC: '#F4F3EF',
    motif: 'torii',
  },
  {
    id: 'golden-pyramid',
    title: 'Golden Pyramid',
    bgTop: '#1F2442',
    bgBottom: '#6D4C3D',
    accentA: '#F4A261',
    accentB: '#FFD166',
    accentC: '#48CAE4',
    motif: 'pyramid',
  },
  {
    id: 'deep-reef',
    title: 'Deep Reef',
    bgTop: '#0F2940',
    bgBottom: '#1B5E7A',
    accentA: '#FF7F50',
    accentB: '#FFD166',
    accentC: '#6CE0B8',
    motif: 'reef',
  },
  {
    id: 'lunar-base',
    title: 'Lunar Base',
    bgTop: '#121420',
    bgBottom: '#282C3E',
    accentA: '#FF8A16',
    accentB: '#90E0EF',
    accentC: '#F4F3EF',
    motif: 'lunar',
  },
];

/**
 * Returns the canonical UTC date string `YYYY-MM-DD` for a given timestamp.
 */
export function getUtcDateKey(date: Date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addUtcDaysToKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return getUtcDateKey(dt);
}

/**
 * Deterministic 32-bit FNV-1a hash used to turn a UTC date key into an integer seed.
 */
export function hashStringToSeed(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h === 0 ? 1 : h >>> 0;
}

/**
 * Returns the 1-based Daily Puzzle number since `DAILY_EPOCH_UTC`.
 */
export function getDailyPuzzleNumber(dateKey: string): number {
  const [ey, em, ed] = DAILY_EPOCH_UTC.split('-').map(Number);
  const [y, m, d] = dateKey.split('-').map(Number);
  const epochMs = Date.UTC(ey, em - 1, ed);
  const targetMs = Date.UTC(y, m - 1, d);
  const diffDays = Math.floor((targetMs - epochMs) / 86_400_000);
  return Math.max(1, diffDays + 1);
}

/**
 * Grid size schedule:
 * - Mon–Fri: 3×3 (fast daily sprint)
 * - Sat–Sun: 4×4 (weekend challenge)
 * Both 3×3 and 4×4 are unlocked for every player by default.
 */
export function getDailyGridSize(dateKey: string): GridSize {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun, 6=Sat
  return dow === 0 || dow === 6 ? 4 : 3;
}

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeAsciiBase64(input: string): string {
  if (typeof btoa === 'function') {
    return btoa(input);
  }
  let out = '';
  for (let i = 0; i < input.length; i += 3) {
    const a = input.charCodeAt(i) & 0xff;
    const b = i + 1 < input.length ? input.charCodeAt(i + 1) & 0xff : 0;
    const c = i + 2 < input.length ? input.charCodeAt(i + 2) & 0xff : 0;
    const triplet = (a << 16) | (b << 8) | c;
    out += BASE64_ALPHABET[(triplet >> 18) & 63];
    out += BASE64_ALPHABET[(triplet >> 12) & 63];
    out += i + 1 < input.length ? BASE64_ALPHABET[(triplet >> 6) & 63] : '=';
    out += i + 2 < input.length ? BASE64_ALPHABET[triplet & 63] : '=';
  }
  return out;
}

function encodeSvgDataUri(svg: string): string {
  const compact = svg.replace(/\s+/g, ' ').trim();
  return `data:image/svg+xml;base64,${encodeAsciiBase64(compact)}`;
}

/**
 * Builds a high-contrast 512×512 retro-arcade artwork SVG with distinct landmarks
 * across all four quadrants so every sliding tile is visually unique and fun to solve.
 */
export function buildDailyArtworkDataUri(
  theme: DailyArtworkTheme,
  puzzleNumber: number
): string {
  const { bgTop, bgBottom, accentA, accentB, accentC, motif } = theme;

  let scene = '';
  switch (motif) {
    case 'skyline':
      scene = `
        <circle cx="388" cy="112" r="52" fill="${accentB}"/>
        <circle cx="408" cy="100" r="46" fill="${bgTop}"/>
        <rect x="34" y="210" width="76" height="270" fill="#161820"/>
        <rect x="122" y="150" width="92" height="330" fill="#1D2230"/>
        <rect x="228" y="185" width="84" height="295" fill="#161820"/>
        <rect x="326" y="128" width="98" height="352" fill="#21283B"/>
        <rect x="434" y="232" width="54" height="248" fill="#161820"/>
        <rect x="52" y="232" width="16" height="16" fill="${accentA}"/>
        <rect x="78" y="232" width="16" height="16" fill="${accentB}"/>
        <rect x="52" y="274" width="16" height="16" fill="${accentC}"/>
        <rect x="142" y="178" width="20" height="20" fill="${accentA}"/>
        <rect x="176" y="178" width="20" height="20" fill="${accentB}"/>
        <rect x="142" y="220" width="20" height="20" fill="${accentC}"/>
        <rect x="176" y="262" width="20" height="20" fill="${accentA}"/>
        <rect x="248" y="214" width="18" height="18" fill="${accentB}"/>
        <rect x="278" y="252" width="18" height="18" fill="${accentC}"/>
        <rect x="348" y="158" width="20" height="20" fill="${accentA}"/>
        <rect x="384" y="196" width="20" height="20" fill="${accentB}"/>
        <rect x="348" y="238" width="20" height="20" fill="${accentC}"/>
        <rect x="0" y="424" width="512" height="88" fill="${accentA}"/>
        <rect x="0" y="446" width="512" height="12" fill="#161820"/>
      `;
      break;
    case 'sunset':
      scene = `
        <circle cx="256" cy="236" r="128" fill="${accentA}"/>
        <rect x="110" y="250" width="292" height="12" fill="${bgBottom}"/>
        <rect x="110" y="276" width="292" height="16" fill="${bgBottom}"/>
        <rect x="110" y="306" width="292" height="22" fill="${bgBottom}"/>
        <polygon points="0,350 150,210 280,350" fill="#161820"/>
        <polygon points="210,350 368,188 512,350" fill="#201929"/>
        <rect x="0" y="350" width="512" height="162" fill="#141320"/>
        <line x1="0" y1="382" x2="512" y2="382" stroke="${accentC}" stroke-width="5"/>
        <line x1="0" y1="420" x2="512" y2="420" stroke="${accentB}" stroke-width="5"/>
        <line x1="0" y1="464" x2="512" y2="464" stroke="${accentA}" stroke-width="6"/>
        <line x1="256" y1="350" x2="40" y2="512" stroke="${accentC}" stroke-width="4"/>
        <line x1="256" y1="350" x2="472" y2="512" stroke="${accentC}" stroke-width="4"/>
      `;
      break;
    case 'mountain':
      scene = `
        <circle cx="116" cy="112" r="46" fill="${accentB}"/>
        <polygon points="10,410 185,126 360,410" fill="#1B2A3A"/>
        <polygon points="185,126 140,200 185,186 226,204" fill="#F4F3EF"/>
        <polygon points="196,410 356,162 508,410" fill="#243B55"/>
        <polygon points="356,162 320,224 358,210 394,228" fill="${accentB}"/>
        <rect x="0" y="400" width="512" height="112" fill="${accentC}"/>
        <polygon points="60,400 94,322 128,400" fill="#14292B"/>
        <polygon points="400,400 434,316 468,400" fill="#14292B"/>
        <circle cx="256" cy="456" r="24" fill="${accentA}"/>
      `;
      break;
    case 'comet':
      scene = `
        <polygon points="80,380 390,94 426,134 128,424" fill="${accentA}" opacity="0.88"/>
        <polygon points="132,390 396,110 416,130 166,416" fill="${accentB}"/>
        <circle cx="394" cy="120" r="46" fill="#F4F3EF"/>
        <circle cx="394" cy="120" r="26" fill="${accentA}"/>
        <circle cx="106" cy="118" r="34" fill="${accentC}"/>
        <ellipse cx="106" cy="118" rx="64" ry="14" fill="none" stroke="${accentB}" stroke-width="7"/>
        <rect x="380" y="340" width="24" height="24" fill="${accentC}"/>
        <rect x="424" y="388" width="18" height="18" fill="${accentB}"/>
        <rect x="64" y="250" width="16" height="16" fill="#F4F3EF"/>
        <polygon points="0,460 120,412 260,454 400,404 512,462 512,512 0,512" fill="#161820"/>
      `;
      break;
    case 'lighthouse':
      scene = `
        <polygon points="274,148 512,56 512,244" fill="${accentC}" opacity="0.42"/>
        <circle cx="110" cy="108" r="40" fill="${accentB}"/>
        <rect x="210" y="138" width="68" height="248" fill="#F4F3EF"/>
        <rect x="210" y="182" width="68" height="44" fill="${accentA}"/>
        <rect x="210" y="274" width="68" height="44" fill="${accentA}"/>
        <polygon points="196,138 244,76 292,138" fill="${accentA}"/>
        <rect x="228" y="114" width="32" height="24" fill="${accentC}"/>
        <polygon points="60,386 244,332 452,386 452,430 60,430" fill="#161820"/>
        <rect x="0" y="408" width="512" height="104" fill="#184E77"/>
        <rect x="40" y="440" width="124" height="14" rx="7" fill="${accentB}"/>
        <rect x="290" y="468" width="164" height="14" rx="7" fill="${accentC}"/>
      `;
      break;
    case 'eclipse':
      scene = `
        <circle cx="256" cy="224" r="124" fill="${accentA}"/>
        <circle cx="256" cy="224" r="102" fill="${accentB}"/>
        <circle cx="256" cy="224" r="88" fill="#12101A"/>
        <rect x="44" y="64" width="18" height="18" fill="${accentC}"/>
        <rect x="442" y="84" width="20" height="20" fill="${accentB}"/>
        <rect x="78" y="318" width="16" height="16" fill="${accentA}"/>
        <polygon points="0,420 120,336 256,404 392,326 512,418 512,512 0,512" fill="#161820"/>
        <polygon points="200,512 256,374 312,512" fill="${accentC}"/>
      `;
      break;
    case 'highway':
      scene = `
        <circle cx="256" cy="176" r="78" fill="${accentA}"/>
        <polygon points="0,256 140,174 256,256 382,166 512,256" fill="#161820"/>
        <rect x="0" y="256" width="512" height="256" fill="#141126"/>
        <polygon points="212,256 300,256 446,512 66,512" fill="#26282B"/>
        <polygon points="248,268 264,268 270,318 242,318" fill="${accentA}"/>
        <polygon points="244,344 268,344 276,406 236,406" fill="${accentA}"/>
        <polygon points="238,434 274,434 282,504 230,504" fill="${accentA}"/>
        <line x1="212" y1="256" x2="66" y2="512" stroke="${accentC}" stroke-width="8"/>
        <line x1="300" y1="256" x2="446" y2="512" stroke="${accentB}" stroke-width="8"/>
      `;
      break;
    case 'cassette':
      scene = `
        <rect x="52" y="106" width="408" height="292" rx="22" fill="#161820" stroke="${accentC}" stroke-width="8"/>
        <rect x="82" y="136" width="348" height="148" rx="10" fill="${accentA}"/>
        <rect x="82" y="136" width="348" height="44" rx="10" fill="${accentB}"/>
        <circle cx="174" cy="230" r="34" fill="#161820"/>
        <circle cx="338" cy="230" r="34" fill="#161820"/>
        <circle cx="174" cy="230" r="14" fill="#F4F3EF"/>
        <circle cx="338" cy="230" r="14" fill="#F4F3EF"/>
        <rect x="218" y="212" width="76" height="36" rx="6" fill="#26282B"/>
        <polygon points="122,398 150,322 362,322 390,398" fill="#2D313A"/>
        <circle cx="186" cy="364" r="14" fill="${accentC}"/>
        <circle cx="326" cy="364" r="14" fill="${accentB}"/>
      `;
      break;
    case 'valley':
      scene = `
        <circle cx="394" cy="108" r="48" fill="${accentB}"/>
        <polygon points="0,340 162,150 326,340" fill="#1B4332"/>
        <polygon points="210,350 374,174 512,350" fill="#2D6A4F"/>
        <rect x="0" y="330" width="512" height="182" fill="#14362B"/>
        <polygon points="216,330 296,330 398,512 114,512" fill="${accentC}"/>
        <circle cx="96" cy="396" r="44" fill="${accentA}"/>
        <rect x="88" y="426" width="16" height="58" fill="#161820"/>
        <circle cx="430" cy="402" r="38" fill="${accentB}"/>
        <rect x="422" y="428" width="16" height="54" fill="#161820"/>
      `;
      break;
    case 'express':
      scene = `
        <circle cx="102" cy="106" r="42" fill="${accentB}"/>
        <rect x="34" y="216" width="444" height="156" rx="18" fill="${accentC}"/>
        <rect x="34" y="284" width="444" height="34" fill="${accentA}"/>
        <rect x="70" y="242" width="78" height="44" rx="6" fill="#161820"/>
        <rect x="170" y="242" width="78" height="44" rx="6" fill="#161820"/>
        <rect x="270" y="242" width="78" height="44" rx="6" fill="#161820"/>
        <rect x="370" y="242" width="74" height="44" rx="6" fill="${accentB}"/>
        <circle cx="112" cy="382" r="30" fill="#161820" stroke="${accentB}" stroke-width="8"/>
        <circle cx="256" cy="382" r="30" fill="#161820" stroke="${accentB}" stroke-width="8"/>
        <circle cx="400" cy="382" r="30" fill="#161820" stroke="${accentB}" stroke-width="8"/>
        <rect x="0" y="420" width="512" height="92" fill="#161820"/>
        <rect x="0" y="438" width="512" height="12" fill="${accentA}"/>
      `;
      break;
    case 'torii':
      scene = `
        <circle cx="256" cy="186" r="96" fill="${accentB}"/>
        <rect x="74" y="138" width="364" height="32" rx="6" fill="${accentA}"/>
        <rect x="104" y="198" width="304" height="24" fill="${accentA}"/>
        <rect x="136" y="158" width="34" height="264" fill="${accentA}"/>
        <rect x="342" y="158" width="34" height="264" fill="${accentA}"/>
        <rect x="238" y="164" width="36" height="48" fill="#161820"/>
        <rect x="0" y="410" width="512" height="102" fill="#1D263B"/>
        <rect x="120" y="446" width="272" height="14" rx="7" fill="${accentC}" opacity="0.65"/>
        <rect x="166" y="476" width="180" height="12" rx="6" fill="${accentB}" opacity="0.7"/>
      `;
      break;
    case 'pyramid':
      scene = `
        <circle cx="388" cy="112" r="52" fill="${accentB}"/>
        <polygon points="36,404 202,148 368,404" fill="${accentA}"/>
        <polygon points="202,148 368,404 268,404" fill="#B56537"/>
        <polygon points="248,404 378,208 498,404" fill="${accentB}"/>
        <polygon points="378,208 498,404 426,404" fill="#C98A3A"/>
        <rect x="0" y="400" width="512" height="112" fill="#2A1E1B"/>
        <rect x="52" y="442" width="136" height="18" rx="6" fill="${accentC}"/>
        <rect x="292" y="458" width="166" height="18" rx="6" fill="${accentA}"/>
      `;
      break;
    case 'reef':
      scene = `
        <circle cx="122" cy="114" r="36" fill="${accentC}" opacity="0.55"/>
        <circle cx="176" cy="76" r="18" fill="${accentC}" opacity="0.75"/>
        <ellipse cx="298" cy="204" rx="94" ry="52" fill="${accentA}"/>
        <polygon points="184,204 128,150 128,258" fill="${accentB}"/>
        <circle cx="348" cy="192" r="14" fill="#161820"/>
        <circle cx="352" cy="188" r="5" fill="#F4F3EF"/>
        <rect x="262" y="156" width="18" height="96" fill="${accentB}"/>
        <rect x="0" y="388" width="512" height="124" fill="#123045"/>
        <rect x="64" y="308" width="28" height="124" rx="14" fill="${accentC}"/>
        <rect x="410" y="294" width="32" height="138" rx="16" fill="${accentA}"/>
        <circle cx="242" cy="442" r="28" fill="${accentB}"/>
      `;
      break;
    case 'lunar':
      scene = `
        <circle cx="124" cy="116" r="60" fill="${accentB}"/>
        <path d="M90 100 Q124 72 160 112 Q128 144 92 126 Z" fill="#38A382"/>
        <rect x="378" y="76" width="18" height="18" fill="#F4F3EF"/>
        <rect x="434" y="132" width="14" height="14" fill="${accentA}"/>
        <path d="M0 388 Q256 320 512 388 L512 512 L0 512 Z" fill="#3A3E4C"/>
        <ellipse cx="140" cy="446" rx="48" ry="18" fill="#232632"/>
        <ellipse cx="388" cy="458" rx="58" ry="20" fill="#232632"/>
        <path d="M180 374 A76 76 0 0 1 332 374 Z" fill="${accentC}"/>
        <rect x="228" y="328" width="56" height="46" rx="6" fill="${accentA}"/>
        <rect x="252" y="250" width="8" height="54" fill="${accentB}"/>
        <circle cx="256" cy="244" r="12" fill="${accentA}"/>
      `;
      break;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${bgTop}"/>
        <stop offset="100%" stop-color="${bgBottom}"/>
      </linearGradient>
    </defs>
    <rect width="512" height="512" fill="url(#bg)"/>
    ${scene}
    <rect x="8" y="8" width="496" height="496" fill="none" stroke="rgba(244,243,239,0.22)" stroke-width="6"/>
    <rect x="22" y="22" width="112" height="32" rx="6" fill="rgba(22,24,32,0.78)"/>
    <text x="78" y="44" text-anchor="middle" font-family="monospace" font-size="18" font-weight="bold" fill="#F4F3EF">DAY #${puzzleNumber}</text>
  </svg>`;

  return encodeSvgDataUri(svg);
}

/**
 * Returns today's (or any UTC date's) deterministic Daily Puzzle specification.
 * Guaranteed 100% identical across every device, browser, and offline state.
 */
export function getDailyPuzzleSpec(dateKey: string = getUtcDateKey()): DailyPuzzleSpec {
  const puzzleNumber = getDailyPuzzleNumber(dateKey);
  const gridSize = getDailyGridSize(dateKey);
  const seed = hashStringToSeed(`tilecraft-daily:${dateKey}`);
  const theme = DAILY_ARTWORK_THEMES[(puzzleNumber - 1) % DAILY_ARTWORK_THEMES.length];
  const board = generateSeededDuelBoard(gridSize, seed);
  const imageUri = buildDailyArtworkDataUri(theme, puzzleNumber);

  return {
    dateKey,
    puzzleNumber,
    seed,
    gridSize,
    theme,
    title: `Daily #${puzzleNumber} · ${theme.title}`,
    imageUri,
    board,
  };
}

/**
 * Records a Daily Puzzle completion idempotently and computes the updated streak.
 */
export function recordDailyCompletionInProgress(
  prev: DailyProgressState,
  entry: DailyCompletionEntry
): DailyProgressState {
  const existingIdx = prev.history.findIndex((h) => h.dateKey === entry.dateKey);

  // If already completed today, preserve streak & keep best move/time stats
  if (existingIdx >= 0) {
    const cur = prev.history[existingIdx];
    const better =
      entry.moves < cur.moves ||
      (entry.moves === cur.moves && entry.elapsedSeconds < cur.elapsedSeconds);
    const updatedHistory = [...prev.history];
    if (better) {
      updatedHistory[existingIdx] = {
        ...cur,
        moves: entry.moves,
        elapsedSeconds: entry.elapsedSeconds,
        stars: Math.max(cur.stars, entry.stars) as 1 | 2 | 3,
      };
    }
    return {
      ...prev,
      history: updatedHistory,
    };
  }

  const yesterdayKey = addUtcDaysToKey(entry.dateKey, -1);
  const nextStreak =
    prev.lastCompletedDate === yesterdayKey ? prev.currentStreak + 1 : 1;
  const nextBest = Math.max(prev.bestStreak, nextStreak);
  const nextHistory = [entry, ...prev.history]
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey))
    .slice(0, 60);

  return {
    currentStreak: nextStreak,
    bestStreak: nextBest,
    lastCompletedDate: entry.dateKey,
    history: nextHistory,
  };
}

/**
 * Returns the live active streak as of `todayDateKey` (resets visually to 0
 * if the player missed yesterday and hasn't solved today yet).
 */
export function getActiveDailyStreak(
  progress: DailyProgressState,
  todayDateKey: string = getUtcDateKey()
): number {
  if (!progress.lastCompletedDate || progress.currentStreak <= 0) return 0;
  const yesterdayKey = addUtcDaysToKey(todayDateKey, -1);
  if (
    progress.lastCompletedDate === todayDateKey ||
    progress.lastCompletedDate === yesterdayKey
  ) {
    return progress.currentStreak;
  }
  return 0;
}

export function getDailyCompletionForDate(
  progress: DailyProgressState,
  dateKey: string = getUtcDateKey()
): DailyCompletionEntry | null {
  return progress.history.find((h) => h.dateKey === dateKey) ?? null;
}

/**
 * Formats remaining time until next UTC midnight reset (e.g. "14h 22m").
 */
export function formatTimeUntilNextDailyUtc(nowMs: number = Date.now()): string {
  const now = new Date(nowMs);
  const nextMidnightMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1
  );
  const diffSec = Math.max(0, Math.floor((nextMidnightMs - nowMs) / 1000));
  const hours = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

/**
 * Builds a spoiler-free shareable Daily Puzzle result text block.
 */
export function buildDailyShareText(params: {
  puzzleNumber: number;
  gridSize: GridSize;
  moves: number;
  elapsedSeconds: number;
  stars: 1 | 2 | 3;
  streak: number;
  url?: string;
}): string {
  const starsStr = '★'.repeat(params.stars) + '☆'.repeat(3 - params.stars);
  const mins = Math.floor(params.elapsedSeconds / 60);
  const secs = params.elapsedSeconds % 60;
  const timeStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  const gridLines: string[] = [];
  for (let r = 0; r < params.gridSize; r++) {
    let row = '';
    for (let c = 0; c < params.gridSize; c++) {
      const isCornerBlank = r === params.gridSize - 1 && c === params.gridSize - 1;
      row += isCornerBlank ? '⬛' : '🟧';
    }
    gridLines.push(row);
  }

  const streakPart = params.streak > 1 ? ` · 🔥 ${params.streak}-day streak` : '';
  const url = params.url ?? 'https://tilecraft-five.vercel.app';

  return [
    `TileCraft Daily #${params.puzzleNumber} (${params.gridSize}×${params.gridSize}) ${starsStr}`,
    `⏱ ${timeStr} · ${params.moves} moves${streakPart}`,
    ...gridLines,
    url,
  ].join('\n');
}
