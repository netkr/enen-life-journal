/**
 * 「我的」页：M2a 的数据库验证载体。
 * 把迁移结果（user_version）与种子结果（活动类型数）等真实数据渲染出来，
 * 由 smoke-android.sh 通过 uiautomator 读取 testID 断言。
 */

import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getDbStatus, type DbStatus } from '../../src/db/expoAdapter.ts';
import { fontSize, fontWeight, spacing } from '../../src/theme/tokens.ts';
import { useTokens } from '../../src/theme/useTokens.ts';

export default function MineScreen() {
  const { tokens } = useTokens();
  // 顶部安全区：标题原先是固定 marginTop: spacing.xl，实测 top=94px 落进
  // 136px 的状态栏条内（被状态栏图标压住）→ 叠加 insets.top
  const insets = useSafeAreaInsets();
  // getDbStatus 是同步读；初始化已由根布局保证。异常时显示错误而不是白屏。
  // 每次聚焦都重读：useMemo([]) 是挂载期快照，数据页导入若干条后回到本页
  // 仍显示旧数字（实测导入历史数据后仍显示「记录 0」，须重启才更新）——
  // 改为 useFocusEffect 在页面获得焦点时重新读取。
  const [status, setStatus] = useState<{ status: DbStatus | null; error: string | null }>({
    status: null,
    error: null,
  });
  useFocusEffect(
    useCallback(() => {
      try {
        setStatus({ status: getDbStatus(), error: null });
      } catch (e) {
        setStatus({ status: null, error: e instanceof Error ? e.message : String(e) });
      }
    }, []),
  );

  return (
    <View style={[styles.container, { backgroundColor: tokens.bg }]}>
      <Text
        testID="mine-title"
        style={[styles.title, { color: tokens.textPrimary, marginTop: spacing.xl + insets.top }]}>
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
          <Text style={[styles.row, { color: tokens.danger }]}>{status.error}</Text>
        )}
      </View>

      {/* 数据管理入口（M4a）：导出 JSON / CSV zip、导入 JSON */}
      <Pressable
        testID="mine-data-link"
        style={[styles.linkRow, { backgroundColor: tokens.surface, borderColor: tokens.border }]}
        onPress={() => router.push('/data')}>
        <Text style={[styles.linkText, { color: tokens.primaryText }]}>数据（导出 / 导入）</Text>
      </Pressable>

      {/* 设置入口（M5a）：深色模式 / 时间格式 */}
      <Pressable
        testID="mine-settings-link"
        style={[styles.linkRow, { backgroundColor: tokens.surface, borderColor: tokens.border }]}
        onPress={() => router.push('/settings')}>
        <Text style={[styles.linkText, { color: tokens.primaryText }]}>设置（外观 / 时间格式）</Text>
      </Pressable>

      {/* 关于入口（M5b）：版本 / 隐私 / 免责声明 / 数据来源 / 开源许可 */}
      <Pressable
        testID="mine-about-link"
        style={[styles.linkRow, { backgroundColor: tokens.surface, borderColor: tokens.border }]}
        onPress={() => router.push('/about')}>
        <Text style={[styles.linkText, { color: tokens.primaryText }]}>关于（版本 / 隐私 / 免责声明）</Text>
      </Pressable>

      {/* 项目管理入口（2026-11-23）：新增 / 删除 / 恢复 / 首页显示 */}
      <Pressable
        testID="mine-activity-types-link"
        style={[styles.linkRow, { backgroundColor: tokens.surface, borderColor: tokens.border }]}
        onPress={() => router.push('/activity-types')}>
        <Text style={[styles.linkText, { color: tokens.primaryText }]}>项目管理（新增 / 删除 / 首页显示）</Text>
      </Pressable>

      {/* 疫苗计划入口（PRD §4.6 / D5）：2026 年版国家免疫规划程序表 */}
      <Pressable
        testID="mine-vaccines-link"
        style={[styles.linkRow, { backgroundColor: tokens.surface, borderColor: tokens.border }]}
        onPress={() => router.push('/vaccines')}>
        <Text style={[styles.linkText, { color: tokens.primaryText }]}>疫苗计划（2026 版）</Text>
      </Pressable>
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
    // marginTop 的 insets.top 部分由组件内联叠加（顶部安全区）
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
  linkRow: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.lg,
  },
  linkText: {
    fontSize: fontSize.lg,
  },
});
