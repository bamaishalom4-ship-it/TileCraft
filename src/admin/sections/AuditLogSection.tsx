import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { fetchAuditLog } from '../adminApi';
import type { AuditLogEntry } from '../types';
import {
  AdminButton,
  EmptyBox,
  ErrorBanner,
  formatShortDate,
  LoadingBox,
  SectionHeader,
  StatusPill,
} from '../components/AdminPrimitives';
import { COLORS } from '../../theme/tokens';

export const AuditLogSection: React.FC = () => {
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (q: string) => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchAuditLog(q);
      setEntries(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load audit log.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load('');
  }, [load]);

  return (
    <View testID="admin-section-audit">
      <SectionHeader
        title="AUDIT LOG"
        subtitle="Immutable, read-only record of every admin write action. Rows cannot be edited or deleted."
        right={<AdminButton label="Refresh" onPress={() => load(search)} compact />}
      />

      {error ? <ErrorBanner message={error} onRetry={() => load(search)} /> : null}

      <View style={styles.searchRow}>
        <TextInput
          testID="admin-audit-search"
          value={search}
          onChangeText={setSearch}
          onSubmitEditing={() => load(search)}
          placeholder="Search by action, admin email, target type, or details…"
          placeholderTextColor={COLORS.textMuted}
          style={styles.searchInput}
        />
        <AdminButton label="Search" variant="primary" onPress={() => load(search)} />
      </View>

      {loading && entries.length === 0 ? (
        <LoadingBox message="Loading audit log…" />
      ) : entries.length === 0 ? (
        <EmptyBox
          title="NO AUDIT ENTRIES"
          subtitle="Admin actions will be logged here automatically."
        />
      ) : (
        <View style={styles.list}>
          {entries.map((entry) => (
            <View key={entry.id} style={styles.row} testID={`admin-audit-row-${entry.id}`}>
              <View style={styles.rowTop}>
                <StatusPill label={entry.action} tone="accent" />
                <StatusPill label={entry.targetType} tone="neutral" />
                <Text style={styles.meta}>
                  by <Text style={styles.bold}>{entry.adminEmail || entry.adminId}</Text> ·{' '}
                  {formatShortDate(entry.createdAt)}
                </Text>
              </View>
              {entry.targetId ? (
                <Text style={styles.meta}>Target ID: {entry.targetId}</Text>
              ) : null}
              <Text style={styles.details}>
                {JSON.stringify(entry.details)}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  searchRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 14,
  },
  searchInput: {
    flex: 1,
    minWidth: 220,
    minHeight: 44,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
    color: COLORS.textPrimary,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  list: {
    gap: 8,
  },
  row: {
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.borderSubtle,
    borderRadius: 8,
    padding: 12,
    gap: 6,
  },
  rowTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  meta: {
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  bold: {
    color: COLORS.textPrimary,
    fontWeight: '700',
  },
  details: {
    fontSize: 12,
    color: COLORS.textPrimary,
    backgroundColor: COLORS.surfaceDeep,
    padding: 8,
    borderRadius: 4,
    fontFamily: 'monospace',
  },
});
