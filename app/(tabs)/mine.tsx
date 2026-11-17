/**
 * 「我的」页：M2a 的数据库验证载体。
 * 把迁移结果（user_version）与种子结果（活动类型数）等真实数据渲染出来，
 * 由 smoke-android.sh 通过 uiautomator 读取 testID 断言。
 */

import { useMemo } from 'react';
import { StyleSheet, Text, View, useColorScheme } from 'react-native';

import { getDbStatus, type DbStatus } from '../../src/db/expoAdapter.ts';
import { fontSize, fontWeight, getTokens, spacing } from '../../src/theme/tokens.ts';

export default function MineScreen() {
  const tokens = getTokens(useColorScheme());
  // getDbStatus 是同步读；初始化已由根布局保证。异常时显示错误而不是白屏。
  const status = useMemo<{ status: DbStatus | null; error: string | null }>(() => {
    try {
      return { status: getDbStatus(), error: null };
    } catch (e) {
      return { status: null, error: e instanceof Error ? e.message : String(e) };
    }
  }, []);

  return (
    <View style={[styles.container, { backgroundColor: tokens.bg }]}>
      <Text testID="mine-title" style={[styles.title, { color: tokens.textPrimary }]}>
        我的
      </Text>

      <View style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
        <Text style={[styles.sectionTitle, { color: tokens.textSecondary }]}>数据库状态</Text>
        {status.status ? (
          <>
            <Text testID="db-user-version" style={[styles.row, { color: tokens.textPrimary }]}>
              {`schema v${status.status.userVersion}`}
            </Text>
            <Text
              testID="db-activity-types"
              style={[styles.row, { color: tokens.textPrimary }]}>
              {`活动类型 ${status.status.activityTypeCount}`}
            </Text>
            <Text testID="db-record-count" style={[styles.row, { color: tokens.textPrimary }]}>
              {`记录 ${status.status.recordCount}`}
            </Text>
            <Text style={[styles.row, { color: tokens.textPrimary }]}>
              {`宝宝档案 ${status.status.babyProfileCount}`}
            </Text>
          </>
        ) : (
          <Text style={[styles.row, { color: tokens.primary }]}>{status.error}</Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: spacing.lg,
    gap: spacing.lg,
  },
  title: {
    fontSize: fontSize.xxl,
    fontWeight: fontWeight.bold,
    marginTop: spacing.xl,
  },
  card: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  sectionTitle: {
    fontSize: fontSize.sm,
  },
  row: {
    fontSize: fontSize.lg,
  },
});
