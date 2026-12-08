import React, { useEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { FrameThemeId } from '../types/puzzle';
import { useAppStore } from '../store/useAppStore';
import { usePuzzleStore } from '../store/usePuzzleStore';
import { showAppDialog } from '../store/useDialogStore';
import { useOnlineDuelStore } from '../store/useOnlineDuelStore';
import { TabHeader } from '../components/TabHeader';
import { MadeByKuboFooter } from '../components/MadeByKuboFooter';
import { OnlineIcon } from '../components/OnlineIcons';
import { FeedbackSheet } from '../components/FeedbackSheet';
import {
  RecoveryCodeModal,
  type RecoveryModalMode,
} from '../components/RecoveryCodeModal';
import {
  subscribePwaInstallState,
  triggerPwaInstallPrompt,
  type PwaInstallState,
} from '../utils/pwa';
import {
  getBrowserPushPermission,
  isIosNotInstalled,
  isWebPushSupported,
} from '../services/pushAlertService';
import { COLORS, FONTS, FRAME_THEMES, PALETTE } from '../theme/tokens';

const THEME_IDS: FrameThemeId[] = [
  'classic-black',
  'arcade-red',
  'retro-yellow',
  'cobalt-blue',
];

interface MoreTabScreenProps {
  scrollTopSignal?: number;
}

/**
 * MORE Tab:
 * - How to Play (including keyboard Arrow-key hint)
 * - Settings: Sound, Reduced Motion, Hide action art, Race alerts, Tray Frame, and Install App
 * - About + existing MadeByKubo social links
 */
export const MoreTabScreen: React.FC<MoreTabScreenProps> = ({
  scrollTopSignal = 0,
}) => {
  const scrollRef = useRef<ScrollView | null>(null);
  const { width: screenWidth } = useWindowDimensions();
  const isWideDesktop = screenWidth >= 900;

  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const reducedMotion = useAppStore((s) => s.reducedMotion);
  const hideActionArt = useAppStore((s) => s.hideActionArt);
  const unlockedAllFrames = useAppStore((s) => s.unlockedAllFrames);
  const setSoundEnabled = useAppStore((s) => s.setSoundEnabled);
  const setReducedMotion = useAppStore((s) => s.setReducedMotion);
  const setHideActionArt = useAppStore((s) => s.setHideActionArt);
  const selectTab = useAppStore((s) => s.selectTab);
  const navigate = useAppStore((s) => s.navigate);
  const openLegalPage = useAppStore((s) => s.openLegalPage);

  const frameTheme = usePuzzleStore((s) => s.frameTheme);
  const setFrameTheme = usePuzzleStore((s) => s.setFrameTheme);
  const activeTheme = FRAME_THEMES[frameTheme];

  const handleSelectFrame = (id: FrameThemeId) => {
    if (id !== 'classic-black' && !unlockedAllFrames) {
      showAppDialog({
        title: 'Retro Frame Pack Locked',
        message:
          'Unlock Brick Red, Sunset Peach, and Dusk Mauve trays in the Shop for 100 coins!',
        actions: [
          { label: 'Cancel', style: 'cancel' },
          {
            label: 'Open Shop',
            style: 'primary',
            onPress: () => selectTab('shop'),
          },
        ],
      });
      return;
    }
    setFrameTheme(id);
  };

  const openOnlineModal = useOnlineDuelStore((s) => s.openOnlineModal);
  const historyCount = useOnlineDuelStore((s) => s.history.length);
  const raceAlertsEnabled = useOnlineDuelStore((s) => s.raceAlertsEnabled);
  const pushSubscribed = useOnlineDuelStore((s) => s.pushSubscribed);
  const pushBusy = useOnlineDuelStore((s) => s.pushBusy);
  const hydratePushAlerts = useOnlineDuelStore((s) => s.hydratePushAlerts);
  const enableRaceAlerts = useOnlineDuelStore((s) => s.enableRaceAlerts);
  const disableRaceAlerts = useOnlineDuelStore((s) => s.disableRaceAlerts);

  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [recoveryModalMode, setRecoveryModalMode] =
    useState<RecoveryModalMode | null>(null);
  const [alertNotice, setAlertNotice] = useState<string | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    hydratePushAlerts().catch(() => {});
  }, [hydratePushAlerts]);

  const iosNotInstalled = Platform.OS === 'web' && isIosNotInstalled();
  const pushSupported = Platform.OS === 'web' && isWebPushSupported();
  const browserPermission = Platform.OS === 'web' ? getBrowserPushPermission() : 'unsupported';

  const handleToggleRaceAlerts = async () => {
    setAlertNotice(null);
    if (pushSubscribed) {
      await disableRaceAlerts();
      return;
    }
    const res = await enableRaceAlerts('more_toggle');
    if (!res.ok && res.message) {
      setAlertNotice(res.message);
    }
  };

  const [pwaState, setPwaState] = useState<PwaInstallState>({
    canPromptNativeInstall: false,
    isIosSafariInstallable: false,
    isStandalone: false,
    isOfflineReady: false,
  });

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    return subscribePwaInstallState(setPwaState);
  }, []);

  useEffect(() => {
    if (scrollTopSignal > 0) {
      scrollRef.current?.scrollTo({ y: 0, animated: !reducedMotion });
    }
  }, [scrollTopSignal, reducedMotion]);

  const onlineCard = (
    <View style={styles.panelCard} testID="more-online-section">
      <Text style={styles.sectionEyebrow}>PLAY ONLINE</Text>

      <Pressable
        testID="more-play-online"
        onPress={openOnlineModal}
        accessibilityRole="button"
        accessibilityLabel="Play Online 2-player friend duel"
        style={({ pressed }) => [styles.actionRow, pressed && styles.actionRowPressed]}
      >
        <View style={styles.actionIconBox}>
          <OnlineIcon name="duel" color={COLORS.textPrimary} size={20} />
        </View>
        <View style={styles.settingText}>
          <Text style={styles.settingTitle}>Play Online</Text>
          <Text style={styles.settingDesc}>
            2-player head-to-head photo race (3×3, 4×4, or 5×5)
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={COLORS.textSecondary} />
      </Pressable>

      <View style={styles.rowDivider} />

      <Pressable
        testID="more-game-history"
        onPress={() => navigate('online-history')}
        accessibilityRole="button"
        accessibilityLabel={`Game History, ${historyCount} saved duels`}
        style={({ pressed }) => [styles.actionRow, pressed && styles.actionRowPressed]}
      >
        <View style={styles.actionIconBox}>
          <OnlineIcon name="history" color={COLORS.textPrimary} size={20} />
        </View>
        <View style={styles.settingText}>
          <Text style={styles.settingTitle}>Game History</Text>
          <Text style={styles.settingDesc}>
            Revisit and share side-by-side result cards (latest 50)
          </Text>
        </View>
        {historyCount > 0 ? (
          <View style={styles.historyBadge}>
            <Text style={styles.historyBadgeText}>{historyCount}</Text>
          </View>
        ) : null}
        <Ionicons name="chevron-forward" size={18} color={COLORS.textSecondary} />
      </Pressable>
    </View>
  );

  const howToPlayCard = (
    <View style={styles.panelCard} testID="more-how-to-play">
      <Text style={styles.sectionEyebrow}>HOW TO PLAY</Text>
      <View style={styles.bulletList}>
        <Text style={styles.bodyText}>
          • Tap or click any tile in the same row or column as the open gap to slide it into place.
        </Text>
        <Text style={styles.bodyText}>
          • Arrange all numbers in order (or restore your cropped photo) with the empty gap at the bottom right.
        </Text>
        <Text style={styles.bodyText}>
          • Keyboard: focus the puzzle board and press the Arrow keys (↑ ↓ ← →) to slide the adjacent tile into the gap.
        </Text>
      </View>
    </View>
  );

  const settingsCard = (
    <View style={styles.panelCard} testID="more-settings">
      <Text style={styles.sectionEyebrow}>SETTINGS</Text>

      {/* Sound Toggle */}
      <View style={styles.settingRow}>
        <View style={styles.settingText}>
          <Text style={styles.settingTitle}>Sound & Tactile Feedback</Text>
          <Text style={styles.settingDesc}>
            Enable subtle move feedback while sliding tiles.
          </Text>
        </View>
        <Pressable
          testID="setting-sound-toggle"
          onPress={() => setSoundEnabled(!soundEnabled)}
          role="switch"
          accessibilityRole="switch"
          aria-checked={soundEnabled}
          accessibilityState={{ checked: soundEnabled }}
          accessibilityLabel={`Sound and tactile feedback, ${soundEnabled ? 'on' : 'off'}`}
          style={[styles.toggleBtn, soundEnabled && styles.toggleBtnOn]}
        >
          <Text
            style={[
              styles.toggleBtnText,
              soundEnabled && styles.toggleBtnTextOn,
            ]}
          >
            {soundEnabled ? 'ON' : 'OFF'}
          </Text>
        </Pressable>
      </View>

      <View style={styles.rowDivider} />

      {/* Reduced Motion Toggle */}
      <View style={styles.settingRow}>
        <View style={styles.settingText}>
          <Text style={styles.settingTitle}>Reduced Motion</Text>
          <Text style={styles.settingDesc}>
            Disable spring slide animations and hint pulsing for instant tile updates.
          </Text>
        </View>
        <Pressable
          testID="setting-motion-toggle"
          onPress={() => setReducedMotion(!reducedMotion)}
          role="switch"
          accessibilityRole="switch"
          aria-checked={reducedMotion}
          accessibilityState={{ checked: reducedMotion }}
          accessibilityLabel={`Reduced motion, ${reducedMotion ? 'on' : 'off'}`}
          style={[styles.toggleBtn, reducedMotion && styles.toggleBtnOn]}
        >
          <Text
            style={[
              styles.toggleBtnText,
              reducedMotion && styles.toggleBtnTextOn,
            ]}
          >
            {reducedMotion ? 'ON' : 'OFF'}
          </Text>
        </Pressable>
      </View>

      <View style={styles.rowDivider} />

      {/* Hide Action Art Toggle (default OFF) */}
      <View style={styles.settingRow}>
        <View style={styles.settingText}>
          <Text style={styles.settingTitle}>Hide action art</Text>
          <Text style={styles.settingDesc}>
            Hide Marketplace and Community Picks puzzles tagged Mild cartoon action.
          </Text>
        </View>
        <Pressable
          testID="setting-hide-action-art-toggle"
          onPress={() => setHideActionArt(!hideActionArt)}
          role="switch"
          accessibilityRole="switch"
          aria-checked={hideActionArt}
          accessibilityState={{ checked: hideActionArt }}
          accessibilityLabel={`Hide action art, ${hideActionArt ? 'on' : 'off'}`}
          style={[styles.toggleBtn, hideActionArt && styles.toggleBtnOn]}
        >
          <Text
            style={[
              styles.toggleBtnText,
              hideActionArt && styles.toggleBtnTextOn,
            ]}
          >
            {hideActionArt ? 'ON' : 'OFF'}
          </Text>
        </Pressable>
      </View>

      <View style={styles.rowDivider} />

      {/* Race Alerts Toggle (hidden when owner kill switch is off) */}
      {Platform.OS === 'web' && raceAlertsEnabled ? (
        <>
          <View style={styles.settingRow} testID="setting-race-alerts-row">
            <View style={styles.settingText}>
              <Text style={styles.settingTitle}>Race alerts</Text>
              <Text style={styles.settingDesc}>
                {iosNotInstalled
                  ? 'Add TileCraft to your Home Screen to get alerts when someone asks to join your Board Room race.'
                  : browserPermission === 'denied'
                  ? 'Alerts are blocked in your browser settings. Allow notifications for TileCraft there to turn this on.'
                  : !pushSupported
                  ? 'Browser push alerts are not supported on this browser.'
                  : 'Get a browser alert when someone asks to join your open Board Room race, even if the app is closed.'}
              </Text>
              {alertNotice ? (
                <Text style={[styles.settingDesc, { color: '#5EEAD4', marginTop: 4 }]}>
                  {alertNotice}
                </Text>
              ) : null}
            </View>

            {iosNotInstalled ? (
              <View style={styles.statusChip} testID="setting-race-alerts-ios-chip">
                <Ionicons name="share-outline" size={14} color="#5EEAD4" />
                <Text style={[styles.statusChipText, { color: '#CCFBF1' }]}>HOME SCREEN</Text>
              </View>
            ) : browserPermission === 'denied' ? (
              <View style={styles.statusChip} testID="setting-race-alerts-denied-chip">
                <Ionicons name="notifications-off-outline" size={14} color={COLORS.textSecondary} />
                <Text style={styles.statusChipText}>BLOCKED</Text>
              </View>
            ) : !pushSupported ? (
              <View style={styles.statusChip}>
                <Text style={styles.statusChipText}>OFF</Text>
              </View>
            ) : (
              <Pressable
                testID="setting-race-alerts-toggle"
                disabled={pushBusy}
                onPress={handleToggleRaceAlerts}
                role="switch"
                accessibilityRole="switch"
                aria-checked={pushSubscribed}
                accessibilityState={{ checked: pushSubscribed }}
                accessibilityLabel={`Race alerts, ${pushSubscribed ? 'on' : 'off'}`}
                style={[styles.toggleBtn, pushSubscribed && styles.toggleBtnOn]}
              >
                <Text
                  style={[
                    styles.toggleBtnText,
                    pushSubscribed && styles.toggleBtnTextOn,
                  ]}
                >
                  {pushBusy ? '...' : pushSubscribed ? 'ON' : 'OFF'}
                </Text>
              </Pressable>
            )}
          </View>
          <View style={styles.rowDivider} />
        </>
      ) : null}

      {/* Install App Row */}
      <View style={styles.settingRow} testID="setting-install-row">
        <View style={styles.settingText}>
          <Text style={styles.settingTitle}>Install App</Text>
          <Text style={styles.settingDesc}>
            {pwaState.isStandalone
              ? 'TileCraft is installed and running full-screen.'
              : pwaState.canPromptNativeInstall
              ? 'Install TileCraft to your home screen for offline play.'
              : pwaState.isIosSafariInstallable
              ? 'In Safari, tap Share → "Add to Home Screen" for full-screen offline play.'
              : 'Use your browser menu ("Install app" or "Add to Home Screen") to play offline.'}
          </Text>
        </View>

        {pwaState.canPromptNativeInstall ? (
          <Pressable
            onPress={() => {
              triggerPwaInstallPrompt().catch(() => {});
            }}
            accessibilityRole="button"
            accessibilityLabel="Install TileCraft app"
            style={styles.installBtn}
          >
            <Text style={styles.installBtnText}>INSTALL</Text>
          </Pressable>
        ) : (
          <View style={styles.statusChip}>
            <Ionicons
              name={
                pwaState.isStandalone
                  ? 'checkmark-circle-outline'
                  : 'download-outline'
              }
              size={14}
              color={COLORS.textSecondary}
            />
            <Text style={styles.statusChipText}>
              {pwaState.isStandalone ? 'INSTALLED' : 'PWA'}
            </Text>
          </View>
        )}
      </View>

      <View style={styles.rowDivider} />

      {/* Tray Frame Swatch Selector */}
      <View style={styles.trayFrameSection} testID="tray-frame-panel">
        <View style={styles.trayFrameHeaderRow}>
          <Text style={styles.settingTitle}>Tray Frame</Text>
          <Text style={styles.trayFrameActiveLabel}>{activeTheme.label}</Text>
        </View>

        <View style={styles.trayRow} accessibilityRole="radiogroup">
          {THEME_IDS.map((id) => {
            const t = FRAME_THEMES[id];
            const locked = id !== 'classic-black' && !unlockedAllFrames;
            const selected = frameTheme === id;
            return (
              <Pressable
                key={id}
                onPress={() => handleSelectFrame(id)}
                accessibilityRole="radio"
                accessibilityLabel={
                  locked ? `${t.label} tray, locked` : `${t.label} tray`
                }
                accessibilityState={{ selected, disabled: locked }}
                style={({ pressed }) => [
                  styles.swatchTile,
                  selected && styles.swatchTileSelected,
                  pressed && styles.pressedScale,
                ]}
              >
                <View
                  style={[
                    styles.frameSwatch,
                    {
                      backgroundColor: t.frameOuter,
                      borderTopColor: t.frameBevelLight,
                      borderLeftColor: t.frameBevelLight,
                      borderBottomColor: t.frameBevelDark,
                      borderRightColor: t.frameBevelDark,
                    },
                  ]}
                >
                  {locked ? (
                    <Ionicons
                      name="lock-closed"
                      size={14}
                      color={PALETTE.cream}
                    />
                  ) : (
                    <View style={styles.miniPreviewTile} />
                  )}
                </View>
                <Text
                  style={[
                    styles.swatchLabel,
                    selected && styles.swatchLabelSelected,
                  ]}
                  numberOfLines={1}
                >
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {!unlockedAllFrames ? (
          <Text style={styles.settingDesc}>
            Unlock all 3 extra vintage trays in Shop for 100 ¢.
          </Text>
        ) : null}
      </View>

      <View style={styles.rowDivider} />

      {/* Recovery Code: Save my progress & Restore progress */}
      <View style={styles.recoverySection} testID="setting-recovery-code-row">
        <View style={styles.settingText}>
          <Text style={styles.settingTitle}>Progress recovery</Text>
          <Text style={styles.settingDesc}>
            Create a 12-character code to restore coins, name, streak, history, and published puzzles after clearing browser data.
          </Text>
        </View>
        <View style={styles.recoveryActionsRow}>
          <Pressable
            testID="more-save-progress-btn"
            onPress={() => setRecoveryModalMode('create')}
            accessibilityRole="button"
            accessibilityLabel="Save my progress"
            style={({ pressed }) => [styles.recoveryBtn, pressed && styles.pressedScale]}
          >
            <Ionicons name="key-outline" size={14} color="#CCFBF1" />
            <Text style={styles.recoveryBtnText}>Save my progress</Text>
          </Pressable>
          <Pressable
            testID="more-restore-progress-link"
            onPress={() => setRecoveryModalMode('restore')}
            accessibilityRole="button"
            accessibilityLabel="Restore progress"
            style={({ pressed }) => [styles.restoreLinkTap, pressed && styles.pressedScale]}
          >
            <Text style={styles.restoreLinkText}>Restore progress</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );

  const legalCard = (
    <View style={styles.panelCard} testID="more-about-legal-card">
      <Text style={styles.sectionEyebrow}>ABOUT AND LEGAL</Text>

      <Pressable
        testID="more-privacy-row"
        onPress={() => openLegalPage('privacy')}
        accessibilityRole="button"
        accessibilityLabel="Open Privacy Policy"
        style={({ pressed }) => [styles.actionRow, pressed && styles.actionRowPressed]}
      >
        <View style={styles.actionIconBox}>
          <Ionicons name="shield-checkmark-outline" size={19} color={COLORS.textPrimary} />
        </View>
        <View style={styles.settingText}>
          <Text style={styles.settingTitle}>Privacy Policy</Text>
          <Text style={styles.settingDesc}>
            What stays on your device and how uploads are handled
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={COLORS.textSecondary} />
      </Pressable>

      <View style={styles.rowDivider} />

      <Pressable
        testID="more-terms-row"
        onPress={() => openLegalPage('terms')}
        accessibilityRole="button"
        accessibilityLabel="Open Terms of Use"
        style={({ pressed }) => [styles.actionRow, pressed && styles.actionRowPressed]}
      >
        <View style={styles.actionIconBox}>
          <Ionicons name="document-text-outline" size={19} color={COLORS.textPrimary} />
        </View>
        <View style={styles.settingText}>
          <Text style={styles.settingTitle}>Terms of Use</Text>
          <Text style={styles.settingDesc}>
            Community rules, copyright takedowns, and virtual coins
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={COLORS.textSecondary} />
      </Pressable>

      <View style={styles.rowDivider} />

      <Pressable
        testID="more-feedback-row"
        onPress={() => setFeedbackOpen(true)}
        accessibilityRole="button"
        accessibilityLabel="Send Feedback"
        style={({ pressed }) => [styles.actionRow, pressed && styles.actionRowPressed]}
      >
        <View style={styles.actionIconBox}>
          <Ionicons name="chatbox-ellipses-outline" size={19} color={COLORS.textPrimary} />
        </View>
        <View style={styles.settingText}>
          <Text style={styles.settingTitle}>Send Feedback</Text>
          <Text style={styles.settingDesc}>
            Report a bug, share an idea, or reach out
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={COLORS.textSecondary} />
      </Pressable>
    </View>
  );

  const aboutCard = (
    <View style={styles.panelCard} testID="more-about">
      <Text style={styles.sectionEyebrow}>ABOUT TILECRAFT</Text>
      <Text style={styles.bodyText}>
        TileCraft is a classic sliding puzzle arcade where you can solve 3×3, 4×4, and 5×5 numbered trays or turn any photo into a private sliding puzzle saved locally on your device.
      </Text>
      <MadeByKuboFooter variant="full" />
      <View style={styles.bottomLegalLinks}>
        <Pressable
          testID="more-footer-privacy"
          onPress={() => openLegalPage('privacy')}
          accessibilityRole="link"
        >
          <Text style={styles.bottomLegalLinkText}>Privacy Policy</Text>
        </Pressable>
        <Text style={styles.bottomLegalSep}>·</Text>
        <Pressable
          testID="more-footer-terms"
          onPress={() => openLegalPage('terms')}
          accessibilityRole="link"
        >
          <Text style={styles.bottomLegalLinkText}>Terms of Use</Text>
        </Pressable>
      </View>
    </View>
  );

  return (
    <>
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={[
          styles.container,
          isWideDesktop && styles.containerDesktop,
        ]}
        showsVerticalScrollIndicator={false}
      >
        <TabHeader title="MORE" subtitle="Online duels, settings, and about" />

        {isWideDesktop ? (
          <View style={styles.desktopTwoCol}>
            <View style={styles.desktopCol}>
              {onlineCard}
              {howToPlayCard}
              {settingsCard}
            </View>
            <View style={styles.desktopCol}>
              {legalCard}
              {aboutCard}
            </View>
          </View>
        ) : (
          <View style={styles.stack}>
            {onlineCard}
            {howToPlayCard}
            {settingsCard}
            {legalCard}
            {aboutCard}
          </View>
        )}
      </ScrollView>

      <FeedbackSheet
        visible={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
      />

      <RecoveryCodeModal
        visible={recoveryModalMode !== null}
        mode={recoveryModalMode ?? 'create'}
        onClose={() => setRecoveryModalMode(null)}
      />
    </>
  );
};

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    width: '100%',
    backgroundColor: COLORS.background,
  },
  container: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 64,
    gap: 14,
    maxWidth: 480,
    width: '100%',
    alignSelf: 'center',
  },
  containerDesktop: {
    maxWidth: 920,
    paddingHorizontal: 28,
    paddingTop: 20,
    gap: 18,
  },
  desktopTwoCol: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 20,
    width: '100%',
  },
  desktopCol: {
    flex: 1,
    gap: 14,
  },
  stack: {
    width: '100%',
    gap: 14,
  },
  panelCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    padding: 14,
    gap: 10,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  sectionEyebrow: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 16,
    letterSpacing: 1,
  },
  bulletList: {
    gap: 7,
  },
  bodyText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  settingText: {
    flex: 1,
    gap: 2,
  },
  settingTitle: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
  settingDesc: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 16,
  },
  rowDivider: {
    height: 1,
    backgroundColor: COLORS.borderSubtle,
  },
  toggleBtn: {
    minWidth: 58,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 6,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleBtnOn: {
    backgroundColor: PALETTE.cream,
    borderColor: PALETTE.ink,
  },
  toggleBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 14,
    letterSpacing: 0.8,
  },
  toggleBtnTextOn: {
    color: PALETTE.ink,
  },
  installBtn: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 6,
    backgroundColor: PALETTE.cream,
    borderWidth: 1.5,
    borderColor: PALETTE.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  installBtnText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 14,
  },
  statusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.background,
    borderRadius: 6,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
  },
  statusChipText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 12,
    letterSpacing: 0.6,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 52,
    borderRadius: 6,
    paddingVertical: 4,
  },
  actionRowPressed: {
    opacity: 0.85,
  },
  actionIconBox: {
    width: 38,
    height: 38,
    borderRadius: 6,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyBadge: {
    minWidth: 26,
    height: 24,
    borderRadius: 4,
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyBadgeText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 13,
  },
  bottomLegalLinks: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingTop: 4,
  },
  bottomLegalLinkText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  bottomLegalSep: {
    color: COLORS.textMuted,
    fontSize: 12,
  },
  trayFrameSection: {
    gap: 10,
  },
  trayFrameHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  trayFrameActiveLabel: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  trayRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  swatchTile: {
    width: '48%',
    backgroundColor: COLORS.background,
    borderRadius: 7,
    padding: 9,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
  },
  swatchTileSelected: {
    borderColor: COLORS.textPrimary,
    backgroundColor: COLORS.surfaceElevated,
  },
  frameSwatch: {
    width: 32,
    height: 32,
    borderRadius: 6,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniPreviewTile: {
    width: 12,
    height: 12,
    borderRadius: 2,
    backgroundColor: PALETTE.cream,
    borderWidth: 1,
    borderColor: PALETTE.ink,
  },
  swatchLabel: {
    flex: 1,
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  swatchLabelSelected: {
    color: COLORS.textPrimary,
  },
  pressedScale: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },
  recoverySection: {
    gap: 10,
  },
  recoveryActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
  },
  recoveryBtn: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 6,
    backgroundColor: '#132627',
    borderWidth: 1.5,
    borderColor: '#2DD4BF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  recoveryBtnText: {
    fontFamily: FONTS.pixel,
    color: '#CCFBF1',
    fontSize: 13,
    letterSpacing: 0.5,
  },
  restoreLinkTap: {
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  restoreLinkText: {
    color: '#5EEAD4',
    fontSize: 13,
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
});
