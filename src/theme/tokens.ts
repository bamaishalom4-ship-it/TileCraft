import type { FrameThemeId } from '../types/puzzle';

export interface FrameTheme {
  id: FrameThemeId;
  label: string;
  frameOuter: string;
  frameBevelLight: string;
  frameBevelDark: string;
  cavityBg: string;
  cavityBorder: string;
  accent: string;
}

/**
 * Arcade Graphite Core Palette + 16-bit City Art / Optional Tray Skin Accents.
 */
export const PALETTE = {
  // Arcade Graphite neutral chrome
  graphitePage: '#191A1C',
  graphitePanel: '#26282B',
  graphiteRaised: '#2F3236',
  graphiteDeep: '#121315',
  graphiteBorder: '#55585C',
  graphiteBorderSubtle: '#3A3D42',
  textMain: '#F4F3EF',
  textSub: '#BBC0C4',
  textDim: '#8E949A',

  // Primary arcade accent & card stock
  ink: '#161820',
  arcadeOrange: '#FF8A16',
  arcadeOrangeDeep: '#C95E08',
  cream: '#FFF0D0',
  dustyCream: '#EAD8B4',

  // Retained for city pixel art & optional tray skins
  cityTeal: '#257F8C',
  cityTealDark: '#1A535E',
  brickRed: '#B74A3C',
  brickRedDark: '#822F26',
  sunsetPeach: '#F3B78E',
  dustyBlue: '#486684',
  dustyMauve: '#725C76',
  amberWindow: '#FFBE55',
} as const;

/**
 * Typography families bundled locally in `assets/fonts/` and `public/fonts/`.
 * - `display`: Silkscreen Bold — oversized wordmark / big display headings
 * - `pixel`: Pixel Operator Bold — START, mode labels, short HUD labels, card headers
 * - `body`: System sans-serif — instructions, settings, dialogs, error messages, readable copy
 */
export const FONTS = {
  display: 'SilkscreenBold',
  pixel: 'PixelOperatorBold',
  body: undefined,
} as const;

/**
 * Tactile Classic tray skins preserving existing FrameThemeId keys & unlocks.
 * Teal, brick red, sunset peach, and mauve remain available as optional tray skins.
 */
export const FRAME_THEMES: Record<FrameThemeId, FrameTheme> = {
  'classic-black': {
    id: 'classic-black',
    label: 'Gym Teal',
    frameOuter: '#257F8C',
    frameBevelLight: '#4CA2AE',
    frameBevelDark: '#161820',
    cavityBg: '#161820',
    cavityBorder: '#0B0D12',
    accent: '#B74A3C',
  },
  'arcade-red': {
    id: 'arcade-red',
    label: 'Brick Red',
    frameOuter: '#B74A3C',
    frameBevelLight: '#D86C5D',
    frameBevelDark: '#6B241C',
    cavityBg: '#161820',
    cavityBorder: '#0B0D12',
    accent: '#FFF0D0',
  },
  'retro-yellow': {
    id: 'retro-yellow',
    label: 'Sunset Peach',
    frameOuter: '#C47746',
    frameBevelLight: '#F3B78E',
    frameBevelDark: '#6E3C1D',
    cavityBg: '#161820',
    cavityBorder: '#0B0D12',
    accent: '#FFF0D0',
  },
  'cobalt-blue': {
    id: 'cobalt-blue',
    label: 'Dusk Mauve',
    frameOuter: '#5D4C66',
    frameBevelLight: '#8B7491',
    frameBevelDark: '#2A2130',
    cavityBg: '#161820',
    cavityBorder: '#0B0D12',
    accent: '#F3B78E',
  },
};

/**
 * Neutral Arcade Graphite tray for Photo puzzles so uploaded photos supply
 * all the color without clashing trim or dark pieces vanishing into the cavity.
 */
export const PHOTO_GRAPHITE_TRAY: FrameTheme = {
  id: 'classic-black',
  label: 'Arcade Graphite',
  frameOuter: PALETTE.graphitePanel,
  frameBevelLight: '#3C3F44',
  frameBevelDark: '#141517',
  cavityBg: '#1E2023',
  cavityBorder: PALETTE.graphiteBorder,
  accent: PALETTE.graphiteBorder,
};

export const COLORS = {
  // Arcade Graphite neutral chrome
  background: PALETTE.graphitePage,
  surface: PALETTE.graphitePanel,
  surfaceElevated: PALETTE.graphiteRaised,
  surfaceDeep: PALETTE.graphiteDeep,
  border: PALETTE.graphiteBorder,
  borderSubtle: PALETTE.graphiteBorderSubtle,
  hardBorder: PALETTE.ink,

  // Screen aliases unified on Arcade Graphite
  classicBg: PALETTE.graphitePage,
  classicSurface: PALETTE.graphitePanel,
  classicBorder: PALETTE.graphiteBorder,

  photoBg: PALETTE.graphitePage,
  photoSurface: PALETTE.graphitePanel,
  photoSurfaceAlt: PALETTE.graphiteRaised,
  photoBorder: PALETTE.graphiteBorder,

  nightBg: PALETTE.graphitePage,
  nightSurface: PALETTE.graphitePanel,
  nightSurfacePurple: PALETTE.graphiteRaised,

  // Typography
  textPrimary: PALETTE.textMain,
  textSecondary: PALETTE.textSub,
  textMuted: PALETTE.textDim,
  textDark: PALETTE.ink,

  // Chunky Dusty Cream Classic Tiles
  tileFace: '#FFF0D0',
  tileHighlight: '#FFF8E8',
  tileShadow: '#B9A37C',
  tileCorrectBg: '#F6E2BA',
  tileCorrectBorder: '#B74A3C',
  tileHintBg: '#FFD39E',
  tileHintBorder: '#FF8A16',
  tileText: PALETTE.ink,

  // Card Stock (Saved photo puzzle cards)
  cardStock: '#FFF0D0',
  cardStockMuted: '#EAD8B4',

  // Accents
  success: '#38A382',
  gold: PALETTE.arcadeOrange,
  accentOrange: PALETTE.arcadeOrange,
  accentTeal: PALETTE.cityTeal,
  accentBrick: PALETTE.brickRed,
  accentPeach: PALETTE.sunsetPeach,
  accentMauve: PALETTE.dustyMauve,
  amber: PALETTE.amberWindow,
} as const;
