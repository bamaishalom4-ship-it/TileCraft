import type { PuzzleCategory } from '../types/marketplace';
import type { GridSize } from '../types/puzzle';

export type AdminRole = 'owner' | 'moderator';

export type AdminSectionId =
  | 'overview'
  | 'stats'
  | 'daily'
  | 'pictures'
  | 'reports'
  | 'players'
  | 'duels'
  | 'coins'
  | 'sponsors'
  | 'sponsor-reports'
  | 'announcements'
  | 'settings'
  | 'audit';

export interface AdminSession {
  userId: string;
  email: string;
  role: AdminRole;
}

export interface AdminMfaChallenge {
  mode: 'enroll' | 'verify';
  factorId: string;
  qrCodeUri?: string;
  secret?: string;
  previewHint?: string;
}

export type AdminAuthState =
  | { status: 'checking' }
  | { status: 'signed_out' }
  | { status: 'forbidden' }
  | { status: 'mfa_required'; session: AdminSession; mfa: AdminMfaChallenge }
  | { status: 'authorized'; session: AdminSession };

export interface OverviewCounts {
  players: number;
  newPlayersToday: number;
  puzzlesPlayed: number;
  duelsToday: number;
  openReports: number;
  pendingPhotos: number;
  suspiciousDuels: number;
}

export interface NeedsAttentionItem {
  id: string;
  kind: 'pending_photo' | 'open_report' | 'stuck_duel' | 'suspicious_duel' | 'coin_outlier';
  title: string;
  subtitle: string;
  severity: 'high' | 'medium' | 'low';
  createdAt: string;
}

export interface OverviewData {
  counts: OverviewCounts;
  needsAttention: NeedsAttentionItem[];
}

export type PictureStatus = 'pending' | 'approved' | 'rejected' | 'hidden' | 'flagged';
export type PictureSource = 'admin' | 'community';

export interface AdminPicture {
  id: string;
  authorId: string;
  authorName: string;
  title: string;
  category: PuzzleCategory;
  tags: string[];
  imageUrl: string;
  thumbnailUrl: string | null;
  storagePath: string;
  recommendedGridSize: GridSize;
  coinPrice: number;
  downloadCount: number;
  flagCount: number;
  status: PictureStatus;
  moderationReason: string | null;
  creditName: string | null;
  creditLink: string | null;
  source: PictureSource;
  rightsConfirmed: boolean;
  isFeatured: boolean;
  communityPickOrder: number | null;
  sponsorId?: string | null;
  deletedAt: string | null;
  createdAt: string;
}

export interface UploadPictureInput {
  file: File;
  title: string;
  creditName: string;
  creditLink: string;
  source: PictureSource;
  rightsConfirmed: boolean;
  category: PuzzleCategory;
  tags: string[];
  recommendedGridSize: GridSize;
  coinPrice: number;
  isFeatured: boolean;
}

export type ReportStatus = 'open' | 'resolved' | 'dismissed';
export type ReportAction =
  | 'hide_picture'
  | 'delete_picture'
  | 'dismiss'
  | 'warn_uploader'
  | 'ban_uploader'
  | 'add_note';

export interface AdminReport {
  id: string;
  puzzleId: string;
  puzzleTitle: string;
  puzzleImageUrl: string;
  puzzleStatus: PictureStatus;
  uploaderId: string | null;
  uploaderName: string;
  reporterId: string | null;
  reporterName: string;
  reporterDeviceId: string;
  reason: string;
  details: string | null;
  status: ReportStatus;
  reportCountForPicture: number;
  resolutionNote: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface AdminPlayer {
  id: string;
  username: string;
  email: string | null;
  coins: number;
  dailyStreak: number;
  gamesPlayed: number;
  duelWins: number;
  duelLosses: number;
  uploadsCount: number;
  reportsAgainstCount: number;
  warningsCount: number;
  uploadsMuted: boolean;
  banned: boolean;
  banReason: string | null;
  createdAt: string;
}

export interface PlayerWarning {
  id: string;
  reason: string;
  adminId: string;
  createdAt: string;
}

export interface AdminPlayerRecoveryStatus {
  hasCode: boolean;
  createdAt: string | null;
  lastRestoredAt: string | null;
}

export interface AdminPlayerDetail {
  player: AdminPlayer;
  uploads: AdminPicture[];
  reportsAgainst: AdminReport[];
  warnings: PlayerWarning[];
  recentTransactions: AdminCoinTransaction[];
  recoveryCode?: AdminPlayerRecoveryStatus;
}

export interface AdminDuelRoom {
  id: string;
  code: string;
  gridSize: GridSize;
  status: string;
  hostName: string;
  hostUserId: string | null;
  guestName: string;
  guestUserId: string | null;
  hostWins: number;
  guestWins: number;
  winnerName: string | null;
  winningTimeMs: number | null;
  flaggedSuspicious: boolean;
  suspiciousReason: string | null;
  autoSuspicious: boolean;
  autoSuspiciousReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminCoinTransaction {
  id: string;
  userId: string;
  username: string;
  delta: number;
  balanceAfter: number;
  txType: string;
  referenceId: string | null;
  note: string | null;
  isOutlier: boolean;
  outlierReason: string | null;
  createdAt: string;
}

export type SponsorPlacement =
  | 'sponsored_pack'
  | 'featured_community_pick'
  | 'branded_race_room';

export interface AdminSponsor {
  id: string;
  name: string;
  logoUrl: string | null;
  creditLink: string | null;
  placement: SponsorPlacement;
  startsAt: string;
  endsAt: string | null;
  isActive: boolean;
  notes: string | null;
  deletedAt: string | null;
  createdAt: string;
}

export interface AdminAnnouncement {
  id: string;
  title: string;
  message: string;
  startsAt: string;
  endsAt: string | null;
  isEnabled: boolean;
  deletedAt: string | null;
  createdAt: string;
}

export interface AdminMember {
  userId: string;
  email: string;
  role: AdminRole;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  adminId: string;
  adminEmail: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

export type AnalyticsRange = 'today' | '7d' | '30d' | 'all';

export interface AnalyticsSummary {
  totalEvents: number;
  activeDevices: number;
  newDevices: number;
  puzzlesStarted: number;
  puzzlesCompleted: number;
  puzzlesAbandoned: number;
  completionRate: number;
  avgPuzzlesPerActiveDevice: number;
  day1ReturnRate: number;
  day1Eligible: number;
  day7ReturnRate: number;
  day7Eligible: number;
  duelsCreated: number;
  duelsFinished: number;
  duelsAbandoned: number;
}

export interface AnalyticsDailyPoint {
  day: string;
  activeDevices: number;
  newDevices: number;
  puzzlesStarted: number;
  puzzlesCompleted: number;
  duelsCreated: number;
  duelsFinished: number;
}

export interface AnalyticsSponsorRow {
  sponsorId: string;
  sponsorName: string;
  placement: string;
  impressions: number;
  clicks: number;
  ctr: number;
}

export interface AnalyticsBoardRoomFunnel {
  listings: number;
  requests: number;
  accepted: number;
  rejected: number;
  expired: number;
  acceptanceRate: number | null;
}

export interface AnalyticsRaceAlertsFunnel {
  promptsShown: number;
  granted: number;
  denied: number;
  dismissed: number;
  grantedRate: number | null;
  widgetTaps: number;
}

export interface AnalyticsRecoveryCodesFunnel {
  codesCreated: number;
  restoresSucceeded: number;
  restoresFailed: number;
}

export interface AnalyticsStatsData {
  range: AnalyticsRange;
  summary: AnalyticsSummary;
  boardRoomFunnel?: AnalyticsBoardRoomFunnel;
  raceAlertsFunnel?: AnalyticsRaceAlertsFunnel;
  recoveryCodesFunnel?: AnalyticsRecoveryCodesFunnel;
  dailySeries: AnalyticsDailyPoint[];
  sponsorReport: AnalyticsSponsorRow[];
}

export interface AdminBoardRoomListing {
  sessionId: string;
  code: string;
  hostName: string;
  gridSize: GridSize;
  status: string;
  isPublicBoard: boolean;
  boardPostedAt: string | null;
  boardExpiresAt: string | null;
  boardHiddenAt: string | null;
  boardHiddenReason: string | null;
  reportCount: number;
  pendingRequests: number;
  communitySponsorId: string | null;
  hostBanned: boolean;
}

export interface AdminDailyScheduleDay {
  date: string;
  isToday: boolean;
  puzzleId: string | null;
  gridSize: GridSize;
  title: string | null;
  imageUrl: string | null;
  thumbnailUrl: string | null;
  authorName: string;
  category: string;
  sponsorId?: string | null;
  isScheduled: boolean;
  isAutoFallback: boolean;
  completionsCount: number;
}

export interface AdminDailyScheduleData {
  today: string;
  timezone: string;
  days: AdminDailyScheduleDay[];
}

export type SponsorReportRange =
  | '7d'
  | '30d'
  | 'this_month'
  | 'last_month'
  | 'all';

export interface SponsorReportPlacementMeta {
  id: string;
  placement: SponsorPlacement;
  isActive: boolean;
  startsAt: string;
  endsAt: string | null;
}

export interface SponsorReportPlacementRow {
  placement: 'pack' | 'featured' | 'race_room' | 'daily_share';
  label: string;
  configured: boolean;
  notTracked: boolean;
  impressions: number | null;
  clicks: number | null;
  ctr: number | null;
}

export interface SponsorReportPhotoPlacementRow {
  placement: string;
  label: string;
  starts: number;
  solves: number;
  completionRate: number | null;
}

export interface SponsorReportPhotoEngagement {
  status: 'not_tracked' | 'partial' | 'tracked';
  trackedFromDate: string | null;
  starts: number | null;
  solves: number | null;
  completionRate: number | null;
  byPlacement: SponsorReportPhotoPlacementRow[];
}

export interface SponsorReportDailyPoint {
  day: string; // YYYY-MM-DD in Africa/Lagos
  impressions: number;
  clicks: number;
}

export interface SponsorReportShareTypeRow {
  type: string;
  label: string;
  shares: number;
}

export interface SponsorReportData {
  sponsorName: string;
  sponsorIds: string[];
  range: SponsorReportRange;
  timezone: string;
  dateFrom: string;
  dateTo: string;
  generatedAt: string;
  placements: SponsorReportPlacementMeta[];
  totals: {
    impressions: number;
    clicks: number;
    ctr: number | null;
  };
  placementBreakdown: SponsorReportPlacementRow[];
  photoEngagement: SponsorReportPhotoEngagement;
  duelsOnSponsorPhotos: {
    notTracked: boolean;
    status: 'not_tracked' | 'partial' | 'tracked';
    trackedFromDate: string | null;
    started?: number | null;
    created: number | null;
    finished: number | null;
    races: number | null;
  };
  sponsorShares: {
    status: 'not_tracked' | 'partial' | 'tracked';
    trackedFromDate: string | null;
    total: number | null;
    byType: SponsorReportShareTypeRow[];
  };
  dailyShares: {
    shares: number;
    linkedDays: number;
  };
  dailyTrend: SponsorReportDailyPoint[];
}

export interface SponsorReportPdfManualFields {
  instagramShares: string;
  instagramSaves: string;
  notes: string;
}
