import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useFonts } from 'expo-font';
import {
  checkAdminAuth,
  isLocalPreviewMode,
  signInAdmin,
  signOutAdmin,
} from './adminApi';
import type { AdminAuthState, AdminSectionId } from './types';
import { OverviewSection } from './sections/OverviewSection';
import { StatsSection } from './sections/StatsSection';
import { DailyScheduleSection } from './sections/DailyScheduleSection';
import { PicturesSection } from './sections/PicturesSection';
import { ReportsSection } from './sections/ReportsSection';
import { PlayersSection } from './sections/PlayersSection';
import { DuelsSection } from './sections/DuelsSection';
import { CoinsSection } from './sections/CoinsSection';
import { SponsorsSection } from './sections/SponsorsSection';
import { AnnouncementsSection } from './sections/AnnouncementsSection';
import { SettingsSection } from './sections/SettingsSection';
import { AuditLogSection } from './sections/AuditLogSection';
import { AdminButton, ErrorBanner, StatusPill } from './components/AdminPrimitives';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

const NAV_ITEMS: { id: AdminSectionId; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'stats', label: 'Stats' },
  { id: 'daily', label: 'Daily Puzzle' },
  { id: 'pictures', label: 'Pictures' },
  { id: 'reports', label: 'Reports' },
  { id: 'players', label: 'Players' },
  { id: 'duels', label: 'Duels' },
  { id: 'coins', label: 'Coins & Rewards' },
  { id: 'sponsors', label: 'Sponsors' },
  { id: 'announcements', label: 'Announcements' },
  { id: 'settings', label: 'Settings & Data' },
  { id: 'audit', label: 'Audit Log' },
];

export const AdminApp: React.FC = () => {
  const { width } = useWindowDimensions();
  const isDesktop = width >= 900;

  useFonts({
    SilkscreenBold: require('../../assets/fonts/Silkscreen-Bold.ttf'),
    PixelOperatorBold: require('../../assets/fonts/PixelOperator-Bold.ttf'),
  });

  const [auth, setAuth] = useState<AdminAuthState>({ status: 'checking' });
  const [activeSection, setActiveSection] = useState<AdminSectionId>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Sign-in form state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);

  // Prevent search engine indexing of /admin
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    let meta = document.querySelector('meta[name="robots"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'robots');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', 'noindex, nofollow');
    document.title =
      auth.status === 'forbidden' ? 'Not found' : 'TileCraft Admin';
  }, [auth.status]);

  useEffect(() => {
    let active = true;
    checkAdminAuth().then((res) => {
      if (active) setAuth(res);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSignIn = async () => {
    setSignInError(null);
    setSigningIn(true);
    try {
      const next = await signInAdmin(email, password);
      setAuth(next);
      setPassword('');
    } catch (err) {
      setSignInError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOutAdmin();
    setAuth({ status: 'signed_out' });
    setEmail('');
    setPassword('');
    setActiveSection('overview');
  };

  // 1. Loading verification state
  if (auth.status === 'checking') {
    return (
      <View style={styles.centerPage}>
        <ActivityIndicator color={PALETTE.arcadeOrange} size="large" />
      </View>
    );
  }

  // 2. Non-admin authenticated user: plain "Not found" page and NOTHING else
  if (auth.status === 'forbidden') {
    return (
      <View style={styles.notFoundPage} testID="admin-not-found">
        <Text style={styles.notFoundText}>Not found</Text>
      </View>
    );
  }

  // 3. Sign-in screen (unauthenticated visitor)
  if (auth.status === 'signed_out') {
    return (
      <View style={styles.centerPage} testID="admin-signin-page">
        <View style={styles.loginCard}>
          <Text style={styles.brandWordmark}>TILECRAFT</Text>
          <Text style={styles.loginSub}>Admin Sign In</Text>

          {isLocalPreviewMode() ? (
            <View style={styles.previewTag}>
              <Text style={styles.previewTagText}>LOCAL PREVIEW BUILD</Text>
            </View>
          ) : null}

          {signInError ? <ErrorBanner message={signInError} /> : null}

          <View style={styles.field}>
            <Text style={styles.label}>Email</Text>
            <TextInput
              testID="admin-email-input"
              value={email}
              onChangeText={setEmail}
              placeholder="name@domain.com"
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="none"
              keyboardType="email-address"
              style={styles.input}
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Password</Text>
            <TextInput
              testID="admin-password-input"
              value={password}
              onChangeText={setPassword}
              onSubmitEditing={handleSignIn}
              placeholder="Password"
              placeholderTextColor={COLORS.textMuted}
              secureTextEntry
              style={styles.input}
            />
          </View>

          <AdminButton
            testID="admin-signin-submit"
            label={signingIn ? 'Signing in…' : 'Sign in'}
            variant="primary"
            disabled={signingIn}
            onPress={handleSignIn}
          />
        </View>
      </View>
    );
  }

  // 4. Verified Admin Dashboard (owner | moderator)
  const { session } = auth;
  const selectSection = (id: AdminSectionId) => {
    setActiveSection(id);
    setMobileMenuOpen(false);
  };

  const renderSection = () => {
    switch (activeSection) {
      case 'overview':
        return <OverviewSection onNavigate={selectSection} />;
      case 'stats':
        return <StatsSection />;
      case 'daily':
        return <DailyScheduleSection />;
      case 'pictures':
        return <PicturesSection />;
      case 'reports':
        return <ReportsSection />;
      case 'players':
        return <PlayersSection />;
      case 'duels':
        return <DuelsSection />;
      case 'coins':
        return <CoinsSection />;
      case 'sponsors':
        return <SponsorsSection />;
      case 'announcements':
        return <AnnouncementsSection />;
      case 'settings':
        return (
          <SettingsSection
            currentRole={session.role}
            currentUserId={session.userId}
          />
        );
      case 'audit':
        return <AuditLogSection />;
    }
  };

  const sidebarContent = (
    <View style={styles.sidebarInner}>
      <View style={styles.sidebarBrand}>
        <Text style={styles.sidebarTitle}>TILECRAFT</Text>
        <Text style={styles.sidebarSub}>ADMIN CONSOLE</Text>
      </View>
      <ScrollView style={styles.navScroll} contentContainerStyle={styles.navList}>
        {NAV_ITEMS.map((item) => {
          const active = activeSection === item.id;
          return (
            <Pressable
              key={item.id}
              testID={`admin-nav-${item.id}`}
              onPress={() => selectSection(item.id)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [
                styles.navItem,
                active && styles.navItemActive,
                pressed && styles.navItemPressed,
              ]}
            >
              <Text style={[styles.navText, active && styles.navTextActive]}>
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );

  return (
    <View style={styles.shell} testID="admin-dashboard-shell">
      {/* Desktop Left Sidebar */}
      {isDesktop ? <View style={styles.sidebar}>{sidebarContent}</View> : null}

      {/* Main Column: Top Bar + Scrollable Section */}
      <View style={styles.mainColumn}>
        <View style={styles.topBar} testID="admin-top-bar">
          <View style={styles.topBarLeft}>
            {!isDesktop ? (
              <AdminButton
                testID="admin-mobile-menu-btn"
                label={mobileMenuOpen ? 'Close' : 'Menu'}
                onPress={() => setMobileMenuOpen((v) => !v)}
                compact
              />
            ) : null}
            <Text style={styles.topBarTitle}>
              {NAV_ITEMS.find((i) => i.id === activeSection)?.label.toUpperCase()}
            </Text>
            {isLocalPreviewMode() ? (
              <StatusPill label="LOCAL PREVIEW" tone="warning" />
            ) : null}
          </View>

          <View style={styles.topBarRight}>
            <StatusPill
              label={session.role}
              tone={session.role === 'owner' ? 'accent' : 'neutral'}
            />
            <Text style={styles.emailText} numberOfLines={1} testID="admin-signed-in-email">
              {session.email}
            </Text>
            <AdminButton
              testID="admin-signout-btn"
              label="Sign out"
              onPress={handleSignOut}
              compact
            />
          </View>
        </View>

        {/* Mobile Collapsible Drawer */}
        {!isDesktop && mobileMenuOpen ? (
          <View style={styles.mobileDrawer}>{sidebarContent}</View>
        ) : null}

        <ScrollView
          style={styles.contentScroll}
          contentContainerStyle={styles.contentInner}
        >
          {renderSection()}
        </ScrollView>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  centerPage: {
    flex: 1,
    minHeight: '100%' as unknown as number,
    backgroundColor: COLORS.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  notFoundPage: {
    flex: 1,
    minHeight: '100%' as unknown as number,
    backgroundColor: COLORS.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  notFoundText: {
    fontSize: 18,
    color: COLORS.textSecondary,
    fontWeight: '600',
  },
  loginCard: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 10,
    padding: 24,
    gap: 14,
  },
  brandWordmark: {
    fontFamily: FONTS.display,
    fontSize: 22,
    color: PALETTE.arcadeOrange,
    letterSpacing: 1.5,
  },
  loginSub: {
    fontFamily: FONTS.pixel,
    fontSize: 20,
    color: COLORS.textPrimary,
    marginBottom: 4,
  },
  previewTag: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: PALETTE.amberWindow,
    backgroundColor: '#2F2516',
  },
  previewTagText: {
    fontSize: 11,
    fontWeight: '700',
    color: PALETTE.amberWindow,
  },
  field: {
    gap: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  input: {
    minHeight: 44,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
    color: COLORS.textPrimary,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  shell: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: COLORS.background,
    width: '100%',
    height: '100%',
  },
  sidebar: {
    width: 236,
    backgroundColor: COLORS.surface,
    borderRightWidth: 2,
    borderRightColor: COLORS.border,
  },
  sidebarInner: {
    flex: 1,
  },
  sidebarBrand: {
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderBottomWidth: 2,
    borderBottomColor: COLORS.borderSubtle,
    gap: 2,
  },
  sidebarTitle: {
    fontFamily: FONTS.display,
    fontSize: 17,
    color: PALETTE.arcadeOrange,
    letterSpacing: 1,
  },
  sidebarSub: {
    fontFamily: FONTS.pixel,
    fontSize: 14,
    color: COLORS.textSecondary,
    letterSpacing: 1,
  },
  navScroll: {
    flex: 1,
  },
  navList: {
    padding: 10,
    gap: 6,
  },
  navItem: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: 'transparent',
    justifyContent: 'center',
  },
  navItemActive: {
    backgroundColor: '#312010',
    borderColor: PALETTE.arcadeOrange,
  },
  navItemPressed: {
    opacity: 0.85,
  },
  navText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  navTextActive: {
    color: PALETTE.arcadeOrange,
    fontWeight: '700',
  },
  mainColumn: {
    flex: 1,
    minWidth: 0,
    backgroundColor: COLORS.background,
  },
  topBar: {
    minHeight: 60,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: COLORS.surface,
    borderBottomWidth: 2,
    borderBottomColor: COLORS.border,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  topBarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  topBarTitle: {
    fontFamily: FONTS.pixel,
    fontSize: 20,
    color: COLORS.textPrimary,
    letterSpacing: 0.8,
  },
  topBarRight: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  emailText: {
    fontSize: 13,
    color: COLORS.textPrimary,
    fontWeight: '600',
    maxWidth: 220,
  },
  mobileDrawer: {
    maxHeight: 360,
    backgroundColor: COLORS.surface,
    borderBottomWidth: 2,
    borderBottomColor: COLORS.border,
  },
  contentScroll: {
    flex: 1,
  },
  contentInner: {
    padding: 20,
    paddingBottom: 48,
    maxWidth: 1120,
    width: '100%',
    alignSelf: 'center',
  },
});
