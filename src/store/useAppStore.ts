import { create } from 'zustand';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  CoinPack,
  CustomPuzzleItem,
  LegalAnchor,
  PickedImageAsset,
  ScreenName,
  ShopUpgrade,
  TabId,
  WinSummary,
} from '../types/app';
import type { CoinTransaction, LocalWalletSnapshot } from '../types/economy';
import type { GridSize } from '../types/puzzle';
import {
  buyCoinPackSynced,
  claimDailyLoginReward,
  creditPuzzleWinSynced,
  hydrateAndSyncEconomy,
  spendCoinsForHint,
  unlockUpgradeSynced,
  watchRewardedAdForCoins,
} from '../services/economyService';
import { saveLocalWallet } from '../services/localWalletDb';
import {
  deleteCraftedPuzzle,
  loadCraftedPuzzleById,
  loadCraftedPuzzles,
  saveCraftedPuzzle,
} from '../services/craftedPuzzleDb';
import {
  clearActiveGame,
  loadActiveGame,
  loadCompletedRunIds,
  loadOnboardingFlags,
  markRunCompleted,
  saveOnboardingFlags,
  type SavedActiveGame,
} from '../services/activeGameStorage';
import { resolveIdempotentWinCoins } from '../utils/activeGameUtils';
import { upsertCoinTransaction } from '../utils/coinLedgerUtils';
import { evaluateCappedSoloWinReward } from '../utils/soloRewardCap';
import {
  loadSavedDuelNickname,
  recordPersonalBestMs,
} from '../services/personalBestsStorage';
import { trackEvent } from '../services/analyticsService';
import {
  EMPTY_DAILY_PROGRESS,
  evaluateDailyWinCoins,
  getDailyCompletionForDate,
  getDailyPuzzleNumber,
  getDailyPuzzleSpec,
  getLagosDateKey,
  recordDailyCompletionInProgress,
  type DailyProgressState,
  type DailyTodayPayload,
} from '../utils/dailyPuzzleUtils';
import {
  loadDailyProgress,
  saveDailyProgress,
} from '../services/dailyPuzzleStorage';
import {
  fetchDailyPuzzleToday,
  submitDailyPuzzleCompletion,
} from '../services/dailyPuzzleService';

export const HINT_COIN_COST = 25;
const PREFS_STORAGE_KEY = 'tilecraft_ui_prefs_v1';

export const COIN_PACKS: CoinPack[] = [
  {
    id: 'pack_starter',
    sku: 'com.tilecraft.coins.250',
    title: 'Starter Pouch',
    coins: 250,
    bonusCoins: 0,
    priceDisplay: '$0.99',
  },
  {
    id: 'pack_vault',
    sku: 'com.tilecraft.coins.800',
    title: 'Crafter Vault',
    coins: 800,
    bonusCoins: 150,
    priceDisplay: '$2.99',
    badge: 'POPULAR',
  },
  {
    id: 'pack_chest',
    sku: 'com.tilecraft.coins.2500',
    title: 'Master Chest',
    coins: 2500,
    bonusCoins: 600,
    priceDisplay: '$6.99',
    badge: 'BEST VALUE',
  },
];

export const SHOP_UPGRADES: ShopUpgrade[] = [
  {
    id: 'unlock_5x5',
    title: '5×5 Master Grid',
    description:
      'Unlock 24-tile master boards for both classic and custom photo puzzles.',
    coinCost: 150,
  },
  {
    id: 'frame_pack',
    title: 'Retro Arcade Frames',
    description:
      'Unlock Brick Red, Sunset Peach, and Dusk Mauve molded vintage puzzle trays.',
    coinCost: 100,
  },
];

interface UiPrefs {
  soundEnabled: boolean;
  reducedMotion: boolean;
  hideActionArt: boolean;
}

async function loadUiPrefs(): Promise<UiPrefs> {
  let defaultReduced = false;
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.matchMedia) {
    defaultReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  try {
    const raw =
      Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage
        ? window.localStorage.getItem(PREFS_STORAGE_KEY)
        : await AsyncStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) {
      return {
        soundEnabled: true,
        reducedMotion: defaultReduced,
        hideActionArt: false,
      };
    }
    const parsed = JSON.parse(raw) as Partial<UiPrefs>;
    return {
      soundEnabled: typeof parsed.soundEnabled === 'boolean' ? parsed.soundEnabled : true,
      reducedMotion:
        typeof parsed.reducedMotion === 'boolean'
          ? parsed.reducedMotion
          : defaultReduced,
      hideActionArt:
        typeof parsed.hideActionArt === 'boolean' ? parsed.hideActionArt : false,
    };
  } catch {
    return {
      soundEnabled: true,
      reducedMotion: defaultReduced,
      hideActionArt: false,
    };
  }
}

async function saveUiPrefs(prefs: UiPrefs): Promise<void> {
  try {
    const serialized = JSON.stringify(prefs);
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(PREFS_STORAGE_KEY, serialized);
    } else {
      await AsyncStorage.setItem(PREFS_STORAGE_KEY, serialized);
    }
  } catch {
    // Best-effort preference persistence
  }
}

interface AppStoreState {
  currentScreen: ScreenName;
  legalAnchor: LegalAnchor;
  activeTab: TabId;
  returnTab: TabId;
  tabHistory: TabId[];
  scrollTopSignals: Record<TabId, number>;
  photosCommunityScrollSignal: number;
  activePuzzleTitle: string;
  isCustomPuzzle: boolean;

  // UI Preferences (Settings tab)
  soundEnabled: boolean;
  reducedMotion: boolean;
  hideActionArt: boolean;

  // Hydration & Synced Wallet State
  economyHydrated: boolean;
  syncedWithCloud: boolean;
  coins: number;
  unlockedGridSizes: GridSize[];
  unlockedAllFrames: boolean;
  dailyStreak: number;
  lastDailyClaimDate: string | null;
  rewardedAdsWatchedToday: number;
  rewardedAdsDate: string | null;
  soloCoinsEarnedToday: number;
  soloWinsToday: number;
  soloRewardDate: string | null;
  soloRewardHighWaterDate: string | null;
  transactions: CoinTransaction[];

  // Durable Crafted Puzzles & Active Game Save
  customPuzzles: CustomPuzzleItem[];
  storageWarning: string | null;
  savedActiveGame: SavedActiveGame | null;
  completedRunIds: string[];
  dailyProgress: DailyProgressState;
  dailyToday: DailyTodayPayload | null;
  dailyLoading: boolean;
  dailyServerOffsetMs: number;

  // First-Time Onboarding
  hasCompletedFirstNumberedGame: boolean;
  freeIntroHintUsed: boolean;

  // Flow Payloads
  pendingCropAsset: PickedImageAsset | null;
  lastWinSummary: WinSummary | null;

  // Navigation & Lifecycle
  navigate: (screen: ScreenName) => void;
  openLegalPage: (
    page: 'privacy' | 'terms',
    anchor?: LegalAnchor,
    options?: { fromHistory?: boolean }
  ) => void;
  closeLegalPage: () => void;
  selectTab: (tab: TabId, options?: { fromHistory?: boolean }) => void;
  openPhotosCommunity: () => void;
  returnToOriginTab: () => void;
  stepBackInTabs: () => boolean;
  openCropperWithAsset: (asset: PickedImageAsset) => void;
  setActivePuzzleMeta: (title: string, isCustom: boolean) => void;
  setSoundEnabled: (enabled: boolean) => void;
  setReducedMotion: (enabled: boolean) => void;
  setHideActionArt: (enabled: boolean) => void;

  // Durable Crafted Puzzles & Active Game Helpers
  saveAndAddCraftedPuzzle: (input: {
    title: string;
    sourceImageUri: string;
    preferredGridSize: GridSize;
  }) => Promise<{ ok: boolean; item?: CustomPuzzleItem; error?: string }>;
  removeCraftedPuzzle: (id: string) => Promise<void>;
  refreshSavedActiveGame: () => Promise<SavedActiveGame | null>;
  clearSavedActiveGame: () => Promise<void>;
  resolveImageForSavedGame: (saved: SavedActiveGame) => Promise<string | null>;
  refreshDailyToday: () => Promise<DailyTodayPayload>;

  // Onboarding
  consumeFreeIntroHint: () => Promise<void>;
  markFirstNumberedGameCompleted: () => Promise<void>;

  // Economy Actions
  hydrateApp: () => Promise<void>;
  recordWin: (summary: WinSummary & { runId: string }) => Promise<void>;
  spendHintCoins: () => Promise<boolean>;
  spendCoins: (amount: number) => boolean;
  setCoinsFromServer: (balance: number) => void;
  claimDailyReward: () => Promise<{ ok: boolean; coinsAwarded: number; error?: string }>;
  watchRewardedAd: () => Promise<{
    ok: boolean;
    coinsAwarded: number;
    adMode?: 'admob-native' | 'expo-preview';
    error?: string;
  }>;
  buyUpgrade: (upgradeId: ShopUpgrade['id']) => Promise<{ ok: boolean; error?: string }>;
  buyCoinPack: (pack: CoinPack) => Promise<{
    ok: boolean;
    coinsAwarded: number;
    mode?: 'revenuecat-native' | 'sandbox-simulator';
    cancelled?: boolean;
    error?: string;
  }>;
}

function toWalletSnapshot(s: AppStoreState): LocalWalletSnapshot {
  return {
    coins: s.coins,
    unlockedGridSizes: s.unlockedGridSizes,
    unlockedAllFrames: s.unlockedAllFrames,
    dailyStreak: s.dailyStreak,
    lastDailyClaimDate: s.lastDailyClaimDate,
    rewardedAdsWatchedToday: s.rewardedAdsWatchedToday,
    rewardedAdsDate: s.rewardedAdsDate,
    soloCoinsEarnedToday: s.soloCoinsEarnedToday,
    soloWinsToday: s.soloWinsToday,
    soloRewardDate: s.soloRewardDate,
    soloRewardHighWaterDate: s.soloRewardHighWaterDate,
    updatedAt: new Date().toISOString(),
  };
}

function pushBrowserHistoryState(
  screen: ScreenName,
  tab: TabId,
  anchor?: LegalAnchor
) {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.history) {
    return;
  }
  try {
    const targetUrl =
      screen === 'privacy'
        ? '/privacy'
        : screen === 'terms'
        ? anchor === 'copyright'
          ? '/terms#copyright'
          : '/terms'
        : window.location.pathname === '/privacy' ||
          window.location.pathname === '/terms'
        ? '/'
        : undefined;

    const current = window.history.state as {
      tcScreen?: ScreenName;
      tcTab?: TabId;
      tcAnchor?: LegalAnchor;
    } | null;
    if (
      current?.tcScreen === screen &&
      current?.tcTab === tab &&
      (current?.tcAnchor ?? null) === (anchor ?? null) &&
      (!targetUrl || `${window.location.pathname}${window.location.hash}` === targetUrl)
    ) {
      return;
    }
    if (targetUrl) {
      window.history.pushState(
        { tcScreen: screen, tcTab: tab, tcAnchor: anchor ?? null },
        '',
        targetUrl
      );
    } else {
      window.history.pushState(
        { tcScreen: screen, tcTab: tab, tcAnchor: null },
        ''
      );
    }
  } catch {
    // Ignore restricted history API contexts
  }
}

function getInitialWebLegalRoute(): { screen: ScreenName; anchor: LegalAnchor } {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return { screen: 'menu', anchor: null };
  }
  const pathname = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  if (pathname === '/privacy') {
    return { screen: 'privacy', anchor: null };
  }
  if (pathname === '/terms') {
    const hash = window.location.hash.replace(/^#/, '').toLowerCase();
    return {
      screen: 'terms',
      anchor: hash === 'copyright' ? 'copyright' : null,
    };
  }
  return { screen: 'menu', anchor: null };
}

const INITIAL_ROUTE = getInitialWebLegalRoute();

export const useAppStore = create<AppStoreState>((set, get) => ({
  currentScreen: INITIAL_ROUTE.screen,
  legalAnchor: INITIAL_ROUTE.anchor,
  activeTab: 'home',
  returnTab: 'home',
  tabHistory: ['home'],
  scrollTopSignals: {
    photos: 0,
    boards: 0,
    home: 0,
    shop: 0,
    more: 0,
  },
  photosCommunityScrollSignal: 0,
  activePuzzleTitle: 'Classic 4×4',
  isCustomPuzzle: false,

  soundEnabled: true,
  reducedMotion: false,
  hideActionArt: false,

  economyHydrated: false,
  syncedWithCloud: false,
  coins: 200,
  unlockedGridSizes: [3, 4],
  unlockedAllFrames: false,
  dailyStreak: 0,
  lastDailyClaimDate: null,
  rewardedAdsWatchedToday: 0,
  rewardedAdsDate: null,
  soloCoinsEarnedToday: 0,
  soloWinsToday: 0,
  soloRewardDate: null,
  soloRewardHighWaterDate: null,
  transactions: [],

  customPuzzles: [],
  storageWarning: null,
  savedActiveGame: null,
  completedRunIds: [],
  dailyProgress: EMPTY_DAILY_PROGRESS,
  dailyToday: null,
  dailyLoading: false,
  dailyServerOffsetMs: 0,

  hasCompletedFirstNumberedGame: false,
  freeIntroHintUsed: false,

  pendingCropAsset: null,
  lastWinSummary: null,

  navigate: (targetScreen) => {
    const state = get();
    // Map legacy 'shop' screen navigation directly into the Shop tab
    if (targetScreen === 'shop') {
      state.selectTab('shop');
      return;
    }

    if (targetScreen === 'menu') {
      const nextTab = state.activeTab;
      set({ currentScreen: 'menu' });
      pushBrowserHistoryState('menu', nextTab);
      loadActiveGame()
        .then((saved) => set({ savedActiveGame: saved }))
        .catch(() => {});
      return;
    }

    // Entering full-screen play / cropper / marketplace from the tab shell remembers origin tab
    const nextReturnTab =
      state.currentScreen === 'menu' ? state.activeTab : state.returnTab;
    set({
      currentScreen: targetScreen,
      legalAnchor: targetScreen === 'terms' ? state.legalAnchor : null,
      returnTab: nextReturnTab,
    });
    pushBrowserHistoryState(targetScreen, nextReturnTab);
  },

  openLegalPage: (page, anchor = null, options) => {
    const state = get();
    const nextReturnTab =
      state.currentScreen === 'menu' ? state.activeTab : state.returnTab;
    set({
      currentScreen: page,
      legalAnchor: page === 'terms' ? anchor : null,
      returnTab: nextReturnTab,
    });
    if (!options?.fromHistory) {
      pushBrowserHistoryState(page, nextReturnTab, page === 'terms' ? anchor : null);
    }
  },

  closeLegalPage: () => {
    const state = get();
    const dest = state.returnTab || 'home';
    set({
      currentScreen: 'menu',
      legalAnchor: null,
      activeTab: dest,
    });
    pushBrowserHistoryState('menu', dest, null);
  },

  selectTab: (tab, options) => {
    const state = get();
    const isSameVisibleTab = state.currentScreen === 'menu' && state.activeTab === tab;

    if (isSameVisibleTab) {
      // Tapping the active tab scrolls it back to the top
      set((s) => ({
        scrollTopSignals: {
          ...s.scrollTopSignals,
          [tab]: s.scrollTopSignals[tab] + 1,
        },
      }));
      return;
    }

    const nextHistory = options?.fromHistory
      ? state.tabHistory
      : [...state.tabHistory.filter((t) => t !== tab), tab].slice(-8);

    set({
      currentScreen: 'menu',
      activeTab: tab,
      tabHistory: nextHistory,
    });

    if (!options?.fromHistory) {
      pushBrowserHistoryState('menu', tab);
    }

    if (tab === 'home') {
      loadActiveGame()
        .then((saved) => set({ savedActiveGame: saved }))
        .catch(() => {});
    }
  },

  openPhotosCommunity: () => {
    get().selectTab('photos');
    set((state) => ({
      photosCommunityScrollSignal: state.photosCommunityScrollSignal + 1,
    }));
  },

  returnToOriginTab: () => {
    const state = get();
    const dest = state.returnTab || 'home';
    set({
      currentScreen: 'menu',
      activeTab: dest,
    });
    pushBrowserHistoryState('menu', dest);
    loadActiveGame()
      .then((saved) => set({ savedActiveGame: saved }))
      .catch(() => {});
  },

  stepBackInTabs: () => {
    const state = get();
    if (state.currentScreen !== 'menu') {
      state.returnToOriginTab();
      return true;
    }
    if (state.tabHistory.length > 1) {
      const trimmed = state.tabHistory.slice(0, -1);
      const prevTab = trimmed[trimmed.length - 1];
      set({
        activeTab: prevTab,
        tabHistory: trimmed,
      });
      return true;
    }
    if (state.activeTab !== 'home') {
      set({
        activeTab: 'home',
        tabHistory: ['home'],
      });
      return true;
    }
    // Already at Home root: let Android/browser exit normally without trapping user
    return false;
  },

  openCropperWithAsset: (asset) => {
    const state = get();
    const nextReturnTab =
      state.currentScreen === 'menu' ? state.activeTab : state.returnTab;
    set({
      pendingCropAsset: asset,
      currentScreen: 'cropper',
      returnTab: nextReturnTab,
    });
    pushBrowserHistoryState('cropper', nextReturnTab);
  },

  setActivePuzzleMeta: (activePuzzleTitle, isCustomPuzzle) =>
    set({ activePuzzleTitle, isCustomPuzzle }),

  setSoundEnabled: (soundEnabled) => {
    set({ soundEnabled });
    saveUiPrefs({
      soundEnabled,
      reducedMotion: get().reducedMotion,
      hideActionArt: get().hideActionArt,
    }).catch(() => {});
  },

  setReducedMotion: (reducedMotion) => {
    set({ reducedMotion });
    saveUiPrefs({
      soundEnabled: get().soundEnabled,
      reducedMotion,
      hideActionArt: get().hideActionArt,
    }).catch(() => {});
  },

  setHideActionArt: (hideActionArt) => {
    set({ hideActionArt });
    saveUiPrefs({
      soundEnabled: get().soundEnabled,
      reducedMotion: get().reducedMotion,
      hideActionArt,
    }).catch(() => {});
  },

  saveAndAddCraftedPuzzle: async ({ title, sourceImageUri, preferredGridSize }) => {
    const id = `crafted_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const createdAt = new Date().toISOString();

    const res = await saveCraftedPuzzle({
      id,
      title,
      sourceImageUri,
      preferredGridSize,
      createdAt,
      isLocalUpload: true,
    });

    if (!res.ok || !res.item) {
      return {
        ok: false,
        error:
          res.error ??
          'Could not save your photo puzzle to device storage. Please check available browser storage.',
      };
    }

    set((state) => ({
      customPuzzles: [res.item!, ...state.customPuzzles],
      pendingCropAsset: null,
      storageWarning: null,
    }));

    return { ok: true, item: res.item };
  },

  removeCraftedPuzzle: async (id) => {
    await deleteCraftedPuzzle(id);
    set((state) => ({
      customPuzzles: state.customPuzzles.filter((p) => p.id !== id),
    }));
  },

  refreshSavedActiveGame: async () => {
    const saved = await loadActiveGame();
    set({ savedActiveGame: saved });
    return saved;
  },

  clearSavedActiveGame: async () => {
    await clearActiveGame();
    set({ savedActiveGame: null });
  },

  resolveImageForSavedGame: async (saved) => {
    if (saved.mode === 'classic') return null;
    if (saved.mode === 'daily') {
      if (saved.remoteImageUrl) return saved.remoteImageUrl;
      const dailyToday = get().dailyToday;
      if (
        dailyToday &&
        (!saved.dailyDateKey || dailyToday.date === saved.dailyDateKey) &&
        dailyToday.puzzle.imageUrl
      ) {
        return dailyToday.puzzle.imageUrl;
      }
      return getDailyPuzzleSpec(saved.dailyDateKey ?? undefined, saved.gridSize).imageUri;
    }
    if (saved.mode === 'marketplace') return saved.remoteImageUrl;
    if (saved.craftedPuzzleId) {
      const inMem = get().customPuzzles.find(
        (p) => p.id === saved.craftedPuzzleId
      );
      if (inMem) return inMem.imageUri;
      const fromDb = await loadCraftedPuzzleById(saved.craftedPuzzleId);
      if (fromDb) {
        set((state) => ({
          customPuzzles: [
            fromDb,
            ...state.customPuzzles.filter((p) => p.id !== fromDb.id),
          ],
        }));
        return fromDb.imageUri;
      }
    }
    return null;
  },

  refreshDailyToday: async () => {
    set({ dailyLoading: true });
    try {
      const payload = await fetchDailyPuzzleToday();
      const serverOffsetMs = payload.serverNow
        ? new Date(payload.serverNow).getTime() - Date.now()
        : 0;

      // Keep local daily progress cache reconciled with server streak/completion
      let nextProgress = get().dailyProgress;
      if (payload.syncedWithServer) {
        const mergedHistory = [...nextProgress.history];
        if (payload.myCompletion) {
          const exists = mergedHistory.some((h) => h.dateKey === payload.date);
          if (!exists) {
            mergedHistory.unshift({
              dateKey: payload.date,
              puzzleNumber: getDailyPuzzleNumber(payload.date),
              gridSize: payload.myCompletion.gridSize,
              moves: payload.myCompletion.moves,
              elapsedSeconds: payload.myCompletion.elapsedSeconds,
              stars: payload.myCompletion.stars,
              rank: payload.myCompletion.rank,
              usedStreakSave: payload.myCompletion.usedStreakSave,
              completedAt: payload.myCompletion.completedAt,
            });
          }
        }
        nextProgress = {
          currentStreak: payload.streak.currentStreak,
          bestStreak: Math.max(nextProgress.bestStreak, payload.streak.bestStreak),
          lastCompletedDate: payload.streak.lastCompletedDate,
          lastStreakSaveDate: payload.streak.lastStreakSaveDate,
          history: mergedHistory
            .sort((a, b) => b.dateKey.localeCompare(a.dateKey))
            .slice(0, 60),
        };
        saveDailyProgress(nextProgress).catch(() => {});
      }

      set({
        dailyToday: payload,
        dailyProgress: nextProgress,
        dailyLoading: false,
        dailyServerOffsetMs: Number.isFinite(serverOffsetMs) ? serverOffsetMs : 0,
      });
      return payload;
    } catch {
      const fallback = await fetchDailyPuzzleToday();
      set({ dailyToday: fallback, dailyLoading: false });
      return fallback;
    }
  },

  consumeFreeIntroHint: async () => {
    const nextFlags = {
      hasCompletedFirstNumberedGame: get().hasCompletedFirstNumberedGame,
      freeIntroHintUsed: true,
    };
    set({ freeIntroHintUsed: true });
    await saveOnboardingFlags(nextFlags);
  },

  markFirstNumberedGameCompleted: async () => {
    if (get().hasCompletedFirstNumberedGame) return;
    const nextFlags = {
      hasCompletedFirstNumberedGame: true,
      freeIntroHintUsed: get().freeIntroHintUsed,
    };
    set({ hasCompletedFirstNumberedGame: true });
    await saveOnboardingFlags(nextFlags);
  },

  hydrateApp: async () => {
    const [
      economyRes,
      craftedRes,
      savedGame,
      completedRuns,
      onboarding,
      prefs,
      dailyProgress,
      dailyToday,
    ] = await Promise.all([
      hydrateAndSyncEconomy(),
      loadCraftedPuzzles(),
      loadActiveGame(),
      loadCompletedRunIds(),
      loadOnboardingFlags(),
      loadUiPrefs(),
      loadDailyProgress(),
      fetchDailyPuzzleToday().catch(() => null),
    ]);

    const serverOffsetMs = dailyToday?.serverNow
      ? new Date(dailyToday.serverNow).getTime() - Date.now()
      : 0;

    let reconciledProgress = dailyProgress;
    if (dailyToday?.syncedWithServer) {
      const mergedHistory = [...dailyProgress.history];
      if (
        dailyToday.myCompletion &&
        !mergedHistory.some((h) => h.dateKey === dailyToday.date)
      ) {
        mergedHistory.unshift({
          dateKey: dailyToday.date,
          puzzleNumber: getDailyPuzzleNumber(dailyToday.date),
          gridSize: dailyToday.myCompletion.gridSize,
          moves: dailyToday.myCompletion.moves,
          elapsedSeconds: dailyToday.myCompletion.elapsedSeconds,
          stars: dailyToday.myCompletion.stars,
          rank: dailyToday.myCompletion.rank,
          usedStreakSave: dailyToday.myCompletion.usedStreakSave,
          completedAt: dailyToday.myCompletion.completedAt,
        });
      }
      reconciledProgress = {
        currentStreak: dailyToday.streak.currentStreak,
        bestStreak: Math.max(dailyProgress.bestStreak, dailyToday.streak.bestStreak),
        lastCompletedDate: dailyToday.streak.lastCompletedDate,
        lastStreakSaveDate: dailyToday.streak.lastStreakSaveDate,
        history: mergedHistory
          .sort((a, b) => b.dateKey.localeCompare(a.dateKey))
          .slice(0, 60),
      };
      saveDailyProgress(reconciledProgress).catch(() => {});
    }

    set({
      economyHydrated: true,
      syncedWithCloud: economyRes.syncedWithCloud,
      coins: economyRes.wallet.coins,
      unlockedGridSizes: economyRes.wallet.unlockedGridSizes,
      unlockedAllFrames: economyRes.wallet.unlockedAllFrames,
      dailyStreak: economyRes.wallet.dailyStreak,
      lastDailyClaimDate: economyRes.wallet.lastDailyClaimDate,
      rewardedAdsWatchedToday: economyRes.wallet.rewardedAdsWatchedToday,
      rewardedAdsDate: economyRes.wallet.rewardedAdsDate,
      soloCoinsEarnedToday: economyRes.wallet.soloCoinsEarnedToday ?? 0,
      soloWinsToday: economyRes.wallet.soloWinsToday ?? 0,
      soloRewardDate: economyRes.wallet.soloRewardDate ?? null,
      soloRewardHighWaterDate: economyRes.wallet.soloRewardHighWaterDate ?? null,
      transactions: economyRes.transactions,
      customPuzzles: craftedRes.items,
      storageWarning: craftedRes.ok ? null : (craftedRes.error ?? null),
      savedActiveGame: savedGame,
      completedRunIds: completedRuns,
      dailyProgress: reconciledProgress,
      dailyToday,
      dailyServerOffsetMs: Number.isFinite(serverOffsetMs) ? serverOffsetMs : 0,
      hasCompletedFirstNumberedGame: onboarding.hasCompletedFirstNumberedGame,
      freeIntroHintUsed: onboarding.freeIntroHintUsed,
      soundEnabled: prefs.soundEnabled,
      reducedMotion: prefs.reducedMotion,
      hideActionArt: prefs.hideActionArt,
    });
  },

  recordWin: async (summary) => {
    const state = get();
    await clearActiveGame();

    const { coinsToGrant: idempotentBaseCoins, alreadyRewarded, updatedCompletedRunIds } =
      resolveIdempotentWinCoins(
        summary.runId,
        state.completedRunIds,
        summary.coinsEarned
      );

    if (!alreadyRewarded) {
      await markRunCompleted(summary.runId);
    }

    if (!summary.isCustomPuzzle) {
      await get().markFirstNumberedGameCompleted();
    }

    if (summary.elapsedSeconds > 0) {
      recordPersonalBestMs(summary.gridSize, summary.elapsedSeconds * 1000).catch(
        () => {}
      );
    }

    const storedCapProgress = {
      soloCoinsEarnedToday: state.soloCoinsEarnedToday,
      soloWinsToday: state.soloWinsToday,
      soloRewardDate: state.soloRewardDate,
      soloRewardHighWaterDate: state.soloRewardHighWaterDate,
    };

    let nextDailyProgress = state.dailyProgress;
    let nextDailyToday = state.dailyToday;
    let resolvedDailyDateKey = summary.dailyDateKey ?? null;
    let resolvedDailyNumber = summary.dailyPuzzleNumber ?? null;
    let resolvedDailyStreak: number | undefined = undefined;
    let resolvedDailyBestStreak: number | undefined = undefined;
    let resolvedStreakBonusCoins = 0;
    let resolvedUsedStreakSave = false;
    let resolvedWasReplay = false;
    let resolvedDailyRank: number | null = null;
    let resolvedDailyPuzzleId =
      summary.dailyPuzzleId ?? state.dailyToday?.puzzle.puzzleId ?? null;
    let serverAuthoritativeDailyBalance: number | null = null;

    let rewardEval: ReturnType<typeof evaluateCappedSoloWinReward>;

    if (summary.isDailyPuzzle) {
      const dateKey =
        summary.dailyDateKey ||
        state.dailyToday?.date ||
        getLagosDateKey(Date.now() + state.dailyServerOffsetMs);
      resolvedDailyDateKey = dateKey;
      const puzzleNumber = resolvedDailyNumber ?? getDailyPuzzleNumber(dateKey);
      resolvedDailyNumber = puzzleNumber;

      const hadServerCompletion = Boolean(
        state.dailyToday?.date === dateKey && state.dailyToday.myCompletion
      );
      const hadLocalCompletion = Boolean(
        getDailyCompletionForDate(state.dailyProgress, dateKey)
      );
      const alreadyCompletedBefore = hadServerCompletion || hadLocalCompletion;

      const savedNick = (await loadSavedDuelNickname()) || 'Player';
      const serverRes = alreadyRewarded
        ? null
        : await submitDailyPuzzleCompletion({
            gridSize: summary.gridSize,
            elapsedSeconds: summary.elapsedSeconds,
            moves: summary.moves,
            stars: summary.stars,
            nickname: savedNick,
          });

      const serverRejectedImplausible =
        serverRes?.ok === false &&
        (serverRes.rejectedReason === 'implausible_time' ||
          serverRes.rejectedReason === 'implausible_solve' ||
          serverRes.rejectedReason === 'grid_size_mismatch' ||
          serverRes.rejectedReason === 'missing_attempt');

      // Preview coin evaluation first to also enforce local minimum-time rule
      const wasReplay =
        alreadyCompletedBefore || Boolean(serverRes?.alreadyCompleted);
      resolvedWasReplay = wasReplay;

      let candidateBonus = 0;
      if (!serverRejectedImplausible && !wasReplay) {
        if (serverRes?.ok && serverRes.streak) {
          candidateBonus = serverRes.streakBonusCoins;
          resolvedUsedStreakSave = Boolean(serverRes.usedStreakSave);
          resolvedDailyStreak = serverRes.streak.currentStreak;
          resolvedDailyBestStreak = serverRes.streak.bestStreak;
          resolvedDailyRank = serverRes.rank ?? serverRes.completion?.rank ?? null;
        } else {
          const localRec = recordDailyCompletionInProgress(state.dailyProgress, {
            dateKey,
            puzzleNumber,
            gridSize: summary.gridSize,
            moves: summary.moves,
            elapsedSeconds: summary.elapsedSeconds,
            stars: summary.stars,
            completedAt: new Date().toISOString(),
          });
          candidateBonus = localRec.streakBonusCoins;
          resolvedUsedStreakSave = localRec.usedStreakSave;
          resolvedDailyStreak = localRec.progress.currentStreak;
          resolvedDailyBestStreak = localRec.progress.bestStreak;
          resolvedDailyRank = 1;
        }
      } else if (wasReplay) {
        resolvedDailyStreak =
          serverRes?.streak?.currentStreak ??
          state.dailyToday?.streak.currentStreak ??
          state.dailyProgress.currentStreak;
        resolvedDailyBestStreak =
          serverRes?.streak?.bestStreak ??
          state.dailyToday?.streak.bestStreak ??
          state.dailyProgress.bestStreak;
        resolvedDailyRank =
          serverRes?.rank ??
          state.dailyToday?.myCompletion?.rank ??
          getDailyCompletionForDate(state.dailyProgress, dateKey)?.rank ??
          null;
      }

      const serverCreditedDailyCoins = Boolean(
        serverRes?.ok &&
          serverRes.syncedWithServer &&
          typeof serverRes.totalCoinsAwarded === 'number' &&
          typeof serverRes.newBalance === 'number'
      );

      const dailyCoinEval =
        alreadyRewarded || serverRejectedImplausible
          ? {
              coinsToAward: 0,
              bonusCoinsAwarded: 0,
              scaleApplied: 'capped' as const,
              dailyCapReached: false,
              wasAlreadyAtCap: false,
              implausibleSolve: serverRejectedImplausible,
              nextProgress: storedCapProgress,
            }
          : serverCreditedDailyCoins
          ? {
              coinsToAward: Math.max(0, Number(serverRes!.totalCoinsAwarded ?? 0)),
              bonusCoinsAwarded: Math.max(0, Number(serverRes!.streakBonusCoins ?? 0)),
              scaleApplied: (serverRes!.wasAlreadyAtCap ? 'capped' : 'full') as
                | 'capped'
                | 'full',
              dailyCapReached: Boolean(serverRes!.dailyCapReached),
              wasAlreadyAtCap: Boolean(serverRes!.wasAlreadyAtCap),
              implausibleSolve: false,
              nextProgress: {
                soloCoinsEarnedToday:
                  typeof serverRes!.coinsToday === 'number'
                    ? serverRes!.coinsToday
                    : storedCapProgress.soloCoinsEarnedToday,
                soloWinsToday:
                  typeof serverRes!.winsToday === 'number'
                    ? serverRes!.winsToday
                    : storedCapProgress.soloWinsToday,
                soloRewardDate: dateKey,
                soloRewardHighWaterDate: dateKey,
              },
            }
          : evaluateDailyWinCoins({
              baseCoins: idempotentBaseCoins,
              streakBonusCoins: candidateBonus,
              alreadyCompletedToday: wasReplay,
              gridSize: summary.gridSize,
              moves: summary.moves,
              elapsedSeconds: summary.elapsedSeconds,
              storedProgress: storedCapProgress,
            });

      rewardEval = dailyCoinEval;
      resolvedStreakBonusCoins = dailyCoinEval.bonusCoinsAwarded;
      if (serverCreditedDailyCoins) {
        serverAuthoritativeDailyBalance = Number(serverRes!.newBalance);
      }

      if (!dailyCoinEval.implausibleSolve && !wasReplay) {
        const completedAt =
          serverRes?.completion?.completedAt ?? new Date().toISOString();
        if (serverRes?.ok && serverRes.streak) {
          const nextEntry = {
            dateKey,
            puzzleNumber,
            gridSize: summary.gridSize,
            moves: summary.moves,
            elapsedSeconds: summary.elapsedSeconds,
            stars: summary.stars,
            rank: resolvedDailyRank,
            usedStreakSave: resolvedUsedStreakSave,
            completedAt,
          };
          nextDailyProgress = {
            currentStreak: serverRes.streak.currentStreak,
            bestStreak: Math.max(
              state.dailyProgress.bestStreak,
              serverRes.streak.bestStreak
            ),
            lastCompletedDate: serverRes.streak.lastCompletedDate ?? dateKey,
            lastStreakSaveDate: serverRes.streak.lastStreakSaveDate ?? null,
            history: [
              nextEntry,
              ...state.dailyProgress.history.filter((h) => h.dateKey !== dateKey),
            ].slice(0, 60),
          };
        } else {
          const localRec = recordDailyCompletionInProgress(state.dailyProgress, {
            dateKey,
            puzzleNumber,
            gridSize: summary.gridSize,
            moves: summary.moves,
            elapsedSeconds: summary.elapsedSeconds,
            stars: summary.stars,
            rank: resolvedDailyRank,
            completedAt,
          });
          nextDailyProgress = localRec.progress;
        }
        saveDailyProgress(nextDailyProgress).catch(() => {});

        if (state.dailyToday && state.dailyToday.date === dateKey) {
          nextDailyToday = {
            ...state.dailyToday,
            totalSolvesToday: state.dailyToday.totalSolvesToday + 1,
            myCompletion: {
              date: dateKey,
              gridSize: summary.gridSize,
              elapsedSeconds: summary.elapsedSeconds,
              moves: summary.moves,
              stars: summary.stars,
              rank: resolvedDailyRank,
              usedStreakSave: resolvedUsedStreakSave,
              completedAt,
            },
            streak: {
              currentStreak: resolvedDailyStreak ?? nextDailyProgress.currentStreak,
              bestStreak: resolvedDailyBestStreak ?? nextDailyProgress.bestStreak,
              lastCompletedDate: dateKey,
              lastStreakSaveDate: nextDailyProgress.lastStreakSaveDate,
              streakSaveAvailable:
                serverRes?.streak?.streakSaveAvailable ??
                !resolvedUsedStreakSave,
            },
          };
        }
      }
    } else {
      // Apply solo daily coin cap (150/day, full for first 5 wins, 50% after, 0 at cap, plausible solve check)
      rewardEval = alreadyRewarded
        ? {
            coinsToAward: 0,
            scaleApplied: 'capped' as const,
            dailyCapReached: false,
            wasAlreadyAtCap: false,
            implausibleSolve: false,
            nextProgress: storedCapProgress,
          }
        : evaluateCappedSoloWinReward({
            gridSize: summary.gridSize,
            moves: summary.moves,
            elapsedSeconds: summary.elapsedSeconds,
            baseCoins: idempotentBaseCoins,
            storedProgress: storedCapProgress,
          });
    }

    const coinsToGrant = rewardEval.coinsToAward;
    const isScaledOrCapped =
      coinsToGrant !== idempotentBaseCoins || Boolean(summary.isDailyPuzzle);

    const preWinSnapshot: LocalWalletSnapshot = {
      ...toWalletSnapshot(get()),
      soloCoinsEarnedToday: rewardEval.nextProgress.soloCoinsEarnedToday,
      soloWinsToday: rewardEval.nextProgress.soloWinsToday,
      soloRewardDate: rewardEval.nextProgress.soloRewardDate,
      soloRewardHighWaterDate: rewardEval.nextProgress.soloRewardHighWaterDate,
    };

    set({
      savedActiveGame: null,
      completedRunIds: updatedCompletedRunIds,
      dailyProgress: nextDailyProgress,
      dailyToday: nextDailyToday,
      soloCoinsEarnedToday: rewardEval.nextProgress.soloCoinsEarnedToday,
      soloWinsToday: rewardEval.nextProgress.soloWinsToday,
      soloRewardDate: rewardEval.nextProgress.soloRewardDate,
      soloRewardHighWaterDate: rewardEval.nextProgress.soloRewardHighWaterDate,
      lastWinSummary: {
        ...summary,
        dailyDateKey: resolvedDailyDateKey,
        dailyPuzzleNumber: resolvedDailyNumber,
        dailyStreak: resolvedDailyStreak,
        dailyBestStreak: resolvedDailyBestStreak,
        dailyStreakBonusCoins: resolvedStreakBonusCoins,
        dailyUsedStreakSave: resolvedUsedStreakSave,
        dailyWasReplay: resolvedWasReplay,
        dailyRank: resolvedDailyRank,
        dailyPuzzleId: resolvedDailyPuzzleId,
        dailyAuthorName:
          summary.dailyAuthorName ?? state.dailyToday?.puzzle.authorName ?? null,
        dailyCategory:
          summary.dailyCategory ?? state.dailyToday?.puzzle.category ?? null,
        dailySponsorId:
          summary.dailySponsorId ?? state.dailyToday?.puzzle.sponsorId ?? null,
        coinsEarned: coinsToGrant,
        dailyCapReached: rewardEval.dailyCapReached,
        wasAlreadyAtCap: rewardEval.wasAlreadyAtCap,
        implausibleSolve: rewardEval.implausibleSolve,
      },
      coins:
        serverAuthoritativeDailyBalance !== null
          ? serverAuthoritativeDailyBalance
          : state.coins + coinsToGrant,
      currentScreen: 'win',
    });

    if (!alreadyRewarded) {
      const completeSource = summary.isDailyPuzzle
        ? 'daily'
        : summary.isCustomPuzzle
        ? 'custom'
        : summary.imageUri?.startsWith('http')
        ? 'community'
        : 'quick';
      const completeProps: Record<string, unknown> = {
        size: summary.gridSize,
        source: completeSource,
        seconds: summary.elapsedSeconds,
        moves: summary.moves,
        coins_awarded: coinsToGrant,
      };
      if (summary.sponsorId) {
        completeProps.sponsor_id = summary.sponsorId;
      }
      trackEvent('puzzle_complete', completeProps);
      if (coinsToGrant > 0) {
        trackEvent('coins_earned', { reason: 'puzzle_win' });
      }
    }

    if (!alreadyRewarded && serverAuthoritativeDailyBalance !== null) {
      // Audit F6: `submit_daily_completion` already credited base + streak coins
      // atomically in `coin_transactions`; persist the synced local mirror only.
      saveLocalWallet({
        ...preWinSnapshot,
        coins: serverAuthoritativeDailyBalance,
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    } else if (!alreadyRewarded && (coinsToGrant > 0 || !summary.isDailyPuzzle)) {
      try {
        const res = await creditPuzzleWinSynced(
          preWinSnapshot,
          summary.gridSize,
          summary.stars,
          coinsToGrant,
          summary.runId,
          {
            isScaledOrCapped,
            isDailyPuzzle: Boolean(summary.isDailyPuzzle),
          }
        );
        set((s) => ({
          coins: res.wallet.coins,
          soloCoinsEarnedToday:
            res.wallet.soloCoinsEarnedToday ?? s.soloCoinsEarnedToday,
          soloWinsToday: res.wallet.soloWinsToday ?? s.soloWinsToday,
          lastWinSummary:
            s.lastWinSummary && res.serverAuthoritative
              ? {
                  ...s.lastWinSummary,
                  coinsEarned: res.coinsAwarded,
                  dailyCapReached: res.dailyCapReached ?? s.lastWinSummary.dailyCapReached,
                  wasAlreadyAtCap: res.wasAlreadyAtCap ?? s.lastWinSummary.wasAlreadyAtCap,
                  implausibleSolve: res.implausibleSolve ?? s.lastWinSummary.implausibleSolve,
                }
              : s.lastWinSummary,
          transactions: res.tx
            ? upsertCoinTransaction(s.transactions, res.tx, 30)
            : s.transactions,
        }));
      } catch {
        // Optimistic local state already saved
        saveLocalWallet({
          ...preWinSnapshot,
          coins: state.coins + coinsToGrant,
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }
    } else if (!alreadyRewarded) {
      // Persist updated solo cap counters/high-water date even when 0 coins awarded
      saveLocalWallet({
        ...preWinSnapshot,
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    }
  },

  spendHintCoins: async () => {
    if (!get().economyHydrated) return false;
    const snapshot = toWalletSnapshot(get());
    const res = await spendCoinsForHint(snapshot, HINT_COIN_COST);
    if (!res.ok) return false;

    set((state) => ({
      coins: res.wallet.coins,
      transactions: res.tx
        ? upsertCoinTransaction(state.transactions, res.tx, 30)
        : state.transactions,
    }));
    trackEvent('coins_spent', { reason: 'hint' });
    return true;
  },

  spendCoins: (amount) => {
    const state = get();
    if (!state.economyHydrated || state.coins < amount) return false;
    const nextCoins = state.coins - amount;
    set({ coins: nextCoins });
    saveLocalWallet({ ...toWalletSnapshot(state), coins: nextCoins }).catch(() => {});
    return true;
  },

  setCoinsFromServer: (balance) => {
    if (!get().economyHydrated) return;
    const safeBalance = Math.max(0, Math.floor(balance));
    const state = get();
    set({ coins: safeBalance });
    saveLocalWallet({ ...toWalletSnapshot(state), coins: safeBalance }).catch(() => {});
  },

  claimDailyReward: async () => {
    if (!get().economyHydrated) {
      return { ok: false, coinsAwarded: 0, error: 'Loading wallet...' };
    }
    const res = await claimDailyLoginReward(toWalletSnapshot(get()));
    set((state) => ({
      coins: res.wallet.coins,
      dailyStreak: res.wallet.dailyStreak,
      lastDailyClaimDate: res.wallet.lastDailyClaimDate,
      transactions: res.tx
        ? upsertCoinTransaction(state.transactions, res.tx, 30)
        : state.transactions,
    }));
    if (res.ok && res.coinsAwarded > 0) {
      trackEvent('coins_earned', { reason: 'daily_reward' });
    }
    return { ok: res.ok, coinsAwarded: res.coinsAwarded, error: res.error };
  },

  watchRewardedAd: async () => {
    if (!get().economyHydrated) {
      return { ok: false, coinsAwarded: 0, error: 'Loading wallet...' };
    }
    const res = await watchRewardedAdForCoins(toWalletSnapshot(get()));
    if (res.ok) {
      if (res.coinsAwarded > 0) {
        trackEvent('coins_earned', { reason: 'rewarded_ad' });
      }
      set((state) => ({
        coins: res.wallet.coins,
        rewardedAdsWatchedToday: res.wallet.rewardedAdsWatchedToday,
        rewardedAdsDate: res.wallet.rewardedAdsDate,
        transactions: res.tx
          ? [res.tx, ...state.transactions].slice(0, 30)
          : state.transactions,
      }));
    }
    return {
      ok: res.ok,
      coinsAwarded: res.coinsAwarded,
      adMode: res.adMode,
      error: res.error,
    };
  },

  buyUpgrade: async (upgradeId) => {
    if (!get().economyHydrated) return { ok: false, error: 'Loading wallet...' };
    const upgrade = SHOP_UPGRADES.find((u) => u.id === upgradeId);
    if (!upgrade) return { ok: false, error: 'Unknown upgrade' };

    const res = await unlockUpgradeSynced(toWalletSnapshot(get()), upgrade);
    if (res.ok) {
      trackEvent('coins_spent', { reason: 'upgrade_unlock' });
      set((state) => ({
        coins: res.wallet.coins,
        unlockedGridSizes: res.wallet.unlockedGridSizes,
        unlockedAllFrames: res.wallet.unlockedAllFrames,
        transactions: res.tx
          ? [res.tx, ...state.transactions].slice(0, 30)
          : state.transactions,
      }));
    }
    return { ok: res.ok, error: res.error };
  },

  buyCoinPack: async (pack) => {
    if (!get().economyHydrated) {
      return { ok: false, coinsAwarded: 0, error: 'Loading wallet...' };
    }
    const res = await buyCoinPackSynced(toWalletSnapshot(get()), pack);
    if (res.ok) {
      if (res.coinsAwarded > 0) {
        trackEvent('coins_earned', { reason: 'iap_pack' });
      }
      set((state) => ({
        coins: res.wallet.coins,
        transactions: res.tx
          ? [res.tx, ...state.transactions].slice(0, 30)
          : state.transactions,
      }));
    }
    return {
      ok: res.ok,
      coinsAwarded: res.coinsAwarded,
      mode: res.mode,
      cancelled: res.cancelled,
      error: res.error,
    };
  },
}));
