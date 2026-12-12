import React, { useEffect, useRef } from 'react';
import {
  Animated,
  BackHandler,
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import type { ScreenName, TabId } from './src/types/app';
import { useAppStore } from './src/store/useAppStore';
import { usePuzzleStore } from './src/store/usePuzzleStore';
import { useOnlineDuelStore } from './src/store/useOnlineDuelStore';
import { useCommunityPicksStore } from './src/store/useCommunityPicksStore';
import { useSponsorsStore } from './src/store/useSponsorsStore';
import { MainMenuScreen } from './src/screens/MainMenuScreen';
import { BoardsTabScreen } from './src/screens/BoardsTabScreen';
import { PhotosTabScreen } from './src/screens/PhotosTabScreen';
import { ShopScreen } from './src/screens/ShopScreen';
import { MoreTabScreen } from './src/screens/MoreTabScreen';
import { GameScreen } from './src/screens/GameScreen';
import { WinScreen } from './src/screens/WinScreen';
import { ImageCropperScreen } from './src/screens/ImageCropperScreen';
import { MarketplaceScreen } from './src/screens/MarketplaceScreen';
import { OnlineCropperScreen } from './src/screens/OnlineCropperScreen';
import { OnlineLobbyScreen } from './src/screens/OnlineLobbyScreen';
import { OnlineCodeEntryScreen } from './src/screens/OnlineCodeEntryScreen';
import { OnlinePlayScreen } from './src/screens/OnlinePlayScreen';
import { OnlineResultsScreen } from './src/screens/OnlineResultsScreen';
import { OnlineHistoryScreen } from './src/screens/OnlineHistoryScreen';
import { PrivacyPolicyScreen } from './src/screens/PrivacyPolicyScreen';
import { TermsOfUseScreen } from './src/screens/TermsOfUseScreen';
import { OnlineEntryModal } from './src/components/OnlineEntryModal';
import { NavigationTray } from './src/components/NavigationTray';
import { AppDialogHost } from './src/components/AppDialogHost';
import { evaluateDailyStreak } from './src/utils/economyUtils';
import {
  countActiveLiveRaces,
  shouldShowBoardsTabDot,
} from './src/utils/liveRacesWidgetUtils';
import { registerPwa } from './src/utils/pwa';
import { trackAppOpen } from './src/services/analyticsService';
import { COLORS } from './src/theme/tokens';
import { AdminApp } from './src/admin/AdminApp';

const VALID_TABS: TabId[] = ['photos', 'boards', 'home', 'shop', 'more'];

function isAdminWebPath(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  const p = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  return p === '/admin' || p.startsWith('/admin/');
}

function TileCraftRoot() {
  const { width: screenWidth } = useWindowDimensions();
  const isWideDesktop = screenWidth >= 900;

  const currentScreen = useAppStore((s) => s.currentScreen);
  const activeTab = useAppStore((s) => s.activeTab);
  const scrollTopSignals = useAppStore((s) => s.scrollTopSignals);
  const economyHydrated = useAppStore((s) => s.economyHydrated);
  const dailyStreak = useAppStore((s) => s.dailyStreak);
  const lastDailyClaimDate = useAppStore((s) => s.lastDailyClaimDate);
  const reducedMotion = useAppStore((s) => s.reducedMotion);

  const hydrateApp = useAppStore((s) => s.hydrateApp);
  const selectTab = useAppStore((s) => s.selectTab);
  const stepBackInTabs = useAppStore((s) => s.stepBackInTabs);

  const boardRoomEnabled = useOnlineDuelStore((s) => s.boardRoomEnabled);
  const boardListings = useOnlineDuelStore((s) => s.boardListings);
  const boardServerOffsetMs = useOnlineDuelStore((s) => s.boardServerOffsetMs);

  const tabFade = useRef(new Animated.Value(1)).current;

  useFonts({
    SilkscreenBold: require('./assets/fonts/Silkscreen-Bold.ttf'),
    PixelOperatorBold: require('./assets/fonts/PixelOperator-Bold.ttf'),
  });

  useEffect(() => {
    registerPwa();
    trackAppOpen();
    hydrateApp();
    // Kick off Community Picks list + first-4 thumbnail preload at app startup (before Home settles)
    useCommunityPicksStore.getState().loadCommunityPicks().catch(() => {});
    useSponsorsStore.getState().loadSponsors().catch(() => {});
    useOnlineDuelStore.getState().hydrateOnlineDuel().catch(() => {});
    useOnlineDuelStore.getState().hydratePushAlerts().catch(() => {});

    const handleBoardRequestLink = async (payload: {
      sessionId: string;
      requestId?: string;
      expiresAt?: string;
    }) => {
      const outcome = await useOnlineDuelStore.getState().openHostSessionFromPush(payload);
      if (outcome.openedLobby) {
        useAppStore.getState().navigate('online-lobby');
      } else {
        useAppStore.getState().selectTab('boards');
      }
    };

    // Deep link handling for /play?code=123456 invite links & push notification taps on Web
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        const params = new URLSearchParams(window.location.search);
        const rawCode = params.get('code')?.replace(/\D/g, '') ?? '';
        const boardRequestFlag = params.get('boardRequest');
        const pushSessionId = params.get('sessionId') ?? '';
        const pushRequestId = params.get('requestId') ?? '';
        const pushExpiresAt = params.get('expiresAt') ?? '';

        if (boardRequestFlag === '1' && pushSessionId) {
          if (window.history?.replaceState) {
            window.history.replaceState({ tcScreen: 'menu', tcTab: 'boards' }, '', '/');
          }
          handleBoardRequestLink({
            sessionId: pushSessionId,
            requestId: pushRequestId || undefined,
            expiresAt: pushExpiresAt || undefined,
          }).catch(() => {});
        } else if (rawCode.length === 6) {
          if (window.history?.replaceState) {
            window.history.replaceState({ tcScreen: 'menu', tcTab: 'home' }, '', '/');
          }
          // Fix A: Ask server whether caller is the creator (host) before opening join screen
          useOnlineDuelStore
            .getState()
            .openDuelFromInviteCode(rawCode)
            .then((outcome) => {
              if (outcome.session && (outcome.role === 'host' || outcome.role === 'guest')) {
                const snap = outcome.session;
                if (snap.status === 'race_finished' || snap.status === 'ended') {
                  useAppStore.getState().navigate('online-results');
                  return;
                }
                const nowServer = Date.now() + useOnlineDuelStore.getState().serverOffsetMs;
                const playStartMs = snap.race.playStartsAt
                  ? new Date(snap.race.playStartsAt).getTime()
                  : Infinity;
                if (snap.status === 'playing' || nowServer >= playStartMs) {
                  useAppStore.getState().navigate('online-play');
                } else {
                  useAppStore.getState().navigate('online-lobby');
                }
              } else {
                useOnlineDuelStore.getState().setPrefillCode(rawCode);
                useAppStore.getState().navigate('online-code');
              }
            })
            .catch(() => {
              useOnlineDuelStore.getState().setPrefillCode(rawCode);
              useAppStore.getState().navigate('online-code');
            });
        }
      } catch {
        // Ignore malformed URLs
      }

      if ('serviceWorker' in window.navigator) {
        const onSwMessage = (ev: MessageEvent) => {
          const msg = ev.data as {
            type?: string;
            sessionId?: string;
            requestId?: string;
            expiresAt?: string;
          } | null;
          if (msg?.type === 'TILECRAFT_OPEN_BOARD_REQUEST' && msg.sessionId) {
            handleBoardRequestLink({
              sessionId: msg.sessionId,
              requestId: msg.requestId || undefined,
              expiresAt: msg.expiresAt || undefined,
            }).catch(() => {});
          }
        };
        window.navigator.serviceWorker.addEventListener('message', onSwMessage);
        return () => {
          window.navigator.serviceWorker.removeEventListener('message', onSwMessage);
        };
      }
    }
    return undefined;
  }, [hydrateApp]);

  // Keep browser document title & meta description synced during in-app navigation
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    let nextTitle = 'TileCraft — Sliding Tile Puzzle & Custom Photo Puzzles';
    let nextDesc =
      'Play classic 3×3, 4×4, and 5×5 sliding tile puzzles or turn any photo into a custom sliding puzzle. Plays offline in your browser or as an installable app.';

    if (currentScreen === 'privacy') {
      nextTitle = 'Privacy Policy | TileCraft';
      nextDesc =
        'Learn what TileCraft stores locally on your device, how Marketplace and Play Online photo uploads are handled, and how to delete your data.';
    } else if (currentScreen === 'terms') {
      nextTitle = 'Terms of Use | TileCraft';
      nextDesc =
        'TileCraft Terms of Use covering upload responsibilities, copyright rules and takedowns, prohibited content, moderation, and virtual coins.';
    }

    document.title = nextTitle;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) {
      metaDesc.setAttribute('content', nextDesc);
    }
  }, [currentScreen]);

  // Subtle 110ms fade on tab switches (skipped immediately when reduced motion is enabled)
  useEffect(() => {
    if (reducedMotion || currentScreen !== 'menu') {
      tabFade.setValue(1);
      return;
    }
    tabFade.setValue(0.86);
    Animated.timing(tabFade, {
      toValue: 1,
      duration: 110,
      useNativeDriver: true,
    }).start();
  }, [activeTab, currentScreen, reducedMotion, tabFade]);

  // Browser back / forward history support on Web (never traps user at root)
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.history) {
      return;
    }

    try {
      const existing = window.history.state as { tcScreen?: ScreenName; tcTab?: TabId } | null;
      if (!existing?.tcScreen) {
        const cur = useAppStore.getState();
        window.history.replaceState(
          { tcScreen: cur.currentScreen, tcTab: cur.activeTab, tcAnchor: cur.legalAnchor },
          ''
        );
      }
    } catch {
      // Ignore restricted history API contexts
    }

    const handlePopState = (event: PopStateEvent) => {
      const app = useAppStore.getState();
      if (app.currentScreen === 'game') {
        usePuzzleStore.getState().persistSnapshot().catch(() => {});
      }

      const pathname = window.location.pathname.replace(/\/+$/, '').toLowerCase();
      if (pathname === '/privacy') {
        app.openLegalPage('privacy', null, { fromHistory: true });
        return;
      }
      if (pathname === '/terms') {
        const hash = window.location.hash.replace(/^#/, '').toLowerCase();
        app.openLegalPage('terms', hash === 'copyright' ? 'copyright' : null, {
          fromHistory: true,
        });
        return;
      }

      const st = event.state as { tcScreen?: ScreenName; tcTab?: TabId } | null;
      if (st?.tcScreen === 'menu' && st.tcTab && VALID_TABS.includes(st.tcTab)) {
        app.selectTab(st.tcTab, { fromHistory: true });
        return;
      }

      if (
        st?.tcScreen &&
        st.tcScreen !== 'menu' &&
        st.tcScreen !== 'cropper' &&
        st.tcScreen !== 'win'
      ) {
        useAppStore.setState({ currentScreen: st.tcScreen });
        return;
      }

      // Return cleanly to origin tab / home when popping back to root
      app.selectTab(st?.tcTab && VALID_TABS.includes(st.tcTab) ? st.tcTab : 'home', {
        fromHistory: true,
      });
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Android hardware back button moves sensibly between tabs / exits play without trapping
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const app = useAppStore.getState();
      if (app.currentScreen === 'game') {
        usePuzzleStore.getState().persistSnapshot().catch(() => {});
      }
      return stepBackInTabs();
    });
    return () => sub.remove();
  }, [stepBackInTabs]);

  const streakStatus = evaluateDailyStreak(lastDailyClaimDate, dailyStreak);
  const hasUnclaimedDailyReward =
    economyHydrated && streakStatus.canClaimToday;
  const liveRaceCount = countActiveLiveRaces(
    boardListings,
    boardRoomEnabled,
    Date.now() + boardServerOffsetMs
  );
  const hasLiveRaces = shouldShowBoardsTabDot({
    openCount: liveRaceCount,
    boardRoomEnabled,
  });

  const isTabShellVisible = currentScreen === 'menu';

  const renderFullScreenRoute = () => {
    switch (currentScreen) {
      case 'game':
        return <GameScreen />;
      case 'win':
        return <WinScreen />;
      case 'cropper':
        return <ImageCropperScreen />;
      case 'marketplace':
        return <MarketplaceScreen />;
      case 'online-cropper':
        return <OnlineCropperScreen />;
      case 'online-lobby':
        return <OnlineLobbyScreen />;
      case 'online-code':
        return <OnlineCodeEntryScreen />;
      case 'online-play':
        return <OnlinePlayScreen />;
      case 'online-results':
        return <OnlineResultsScreen />;
      case 'online-history':
        return <OnlineHistoryScreen />;
      case 'privacy':
        return <PrivacyPolicyScreen />;
      case 'terms':
        return <TermsOfUseScreen />;
      default:
        return null;
    }
  };

  return (
    <SafeAreaView
      edges={isTabShellVisible && !isWideDesktop ? ['top', 'left', 'right'] : undefined}
      style={styles.safeArea}
    >
      <StatusBar style="light" />

      {isTabShellVisible ? (
        <View
          style={[
            styles.shell,
            isWideDesktop ? styles.shellDesktop : styles.shellMobile,
          ]}
        >
          {/* Left Rail on >= 900px desktop */}
          {isWideDesktop ? (
            <NavigationTray
              activeTab={activeTab}
              onSelectTab={selectTab}
              hasUnclaimedDailyReward={hasUnclaimedDailyReward}
              hasLiveRaces={hasLiveRaces}
              variant="rail"
            />
          ) : null}

          {/* Persistent 5-tab viewport preserving each tab's independent scroll position */}
          <Animated.View style={[styles.tabViewport, { opacity: tabFade }]}>
            <View
              style={[
                styles.tabPane,
                activeTab !== 'photos' && styles.tabPaneHidden,
              ]}
              accessibilityElementsHidden={activeTab !== 'photos'}
              importantForAccessibility={
                activeTab === 'photos' ? 'auto' : 'no-hide-descendants'
              }
            >
              <PhotosTabScreen scrollTopSignal={scrollTopSignals.photos} />
            </View>

            <View
              style={[
                styles.tabPane,
                activeTab !== 'boards' && styles.tabPaneHidden,
              ]}
              accessibilityElementsHidden={activeTab !== 'boards'}
              importantForAccessibility={
                activeTab === 'boards' ? 'auto' : 'no-hide-descendants'
              }
            >
              <BoardsTabScreen scrollTopSignal={scrollTopSignals.boards} />
            </View>

            <View
              style={[
                styles.tabPane,
                activeTab !== 'home' && styles.tabPaneHidden,
              ]}
              accessibilityElementsHidden={activeTab !== 'home'}
              importantForAccessibility={
                activeTab === 'home' ? 'auto' : 'no-hide-descendants'
              }
            >
              <MainMenuScreen scrollTopSignal={scrollTopSignals.home} />
            </View>

            <View
              style={[
                styles.tabPane,
                activeTab !== 'shop' && styles.tabPaneHidden,
              ]}
              accessibilityElementsHidden={activeTab !== 'shop'}
              importantForAccessibility={
                activeTab === 'shop' ? 'auto' : 'no-hide-descendants'
              }
            >
              <ShopScreen scrollTopSignal={scrollTopSignals.shop} />
            </View>

            <View
              style={[
                styles.tabPane,
                activeTab !== 'more' && styles.tabPaneHidden,
              ]}
              accessibilityElementsHidden={activeTab !== 'more'}
              importantForAccessibility={
                activeTab === 'more' ? 'auto' : 'no-hide-descendants'
              }
            >
              <MoreTabScreen scrollTopSignal={scrollTopSignals.more} />
            </View>
          </Animated.View>

          {/* Bottom Navigation Tray on < 900px screens */}
          {!isWideDesktop ? (
            <NavigationTray
              activeTab={activeTab}
              onSelectTab={selectTab}
              hasUnclaimedDailyReward={hasUnclaimedDailyReward}
              hasLiveRaces={hasLiveRaces}
              variant="bottom"
            />
          ) : null}
        </View>
      ) : (
        <View style={styles.fullScreen}>{renderFullScreenRoute()}</View>
      )}

      <OnlineEntryModal />
      <AppDialogHost />
    </SafeAreaView>
  );
}

export default function App() {
  if (isAdminWebPath()) {
    return (
      <SafeAreaProvider>
        <AdminApp />
      </SafeAreaProvider>
    );
  }
  return (
    <SafeAreaProvider>
      <TileCraftRoot />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  shell: {
    flex: 1,
    width: '100%',
    backgroundColor: COLORS.background,
  },
  shellMobile: {
    flexDirection: 'column',
  },
  shellDesktop: {
    flexDirection: 'row',
  },
  tabViewport: {
    flex: 1,
    width: '100%',
    minWidth: 0,
  },
  tabPane: {
    flex: 1,
    width: '100%',
  },
  tabPaneHidden: {
    display: 'none',
  },
  fullScreen: {
    flex: 1,
    width: '100%',
  },
});
