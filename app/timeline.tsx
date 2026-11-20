/**
 * 时间轴（M2c，PRD §4.4）：按本地自然日倒序分组的全部记录。
 *
 * - 数据来自 store.loadTimeline()（listRecordsBetween 全量查 + 本地日分组，
 *   不在组件里写 SQL）；useFocusEffect 每次聚焦重读，编辑/删除返回后即为最新；
 * - 只显示有记录的日期；无任何记录时显示空状态「还没有记录」；
 * - 每天一张汇总卡（TimelineDayCard：日期 + 该日宝宝年龄 + 按类型汇总的摘要行，
 *   可展开逐条明细；点明细条进入该条记录的编辑弹窗）；
 * - 删除为软删：删除后 5 秒内在顶部显示撤销条（undo-bar / undo-button），
 *   点撤销经 store.undoDelete 恢复（is_deleted 置回 0）并立即消失。
 */

import { useFocusEffect, router } from 'expo-router';
import { useCallback } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { TimelineDayCard } from '../src/components/TimelineDayCard.tsx';
import type { RecordRow } from '../src/db/types.ts';
import { useAppStore } from '../src/store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../src/theme/tokens.ts';
import { useTokens } from '../src/theme/useTokens.ts';

export default function TimelineScreen() {
  const { tokens } = useTokens();
  const baby = useAppStore((s) => s.baby);
  const timelineDays = useAppStore((s) => s.timelineDays);
  const timelineTypes = useAppStore((s) => s.timelineTypes);
  const loadTimeline = useAppStore((s) => s.loadTimeline);
  const undoId = useAppStore((s) => s.undoId);
  const undoDelete = useAppStore((s) => s.undoDelete);

  // 每次聚焦（含从编辑弹窗返回）都从库重读：编辑时间后统计立即按新时间重算
  useFocusEffect(
    useCallback(() => {
      loadTimeline();
    }, [loadTimeline]),
  );

  const onEditRecord = useCallback((record: RecordRow) => {
    router.push(`/record/${record.type_id}?recordId=${record.id}`);
  }, []);

  const goBack = () => {
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  return (
    <View testID="timeline-screen" style={[styles.container, { backgroundColor: tokens.bg }]}>
      <View style={styles.topBar}>
        <Pressable testID="timeline-back" onPress={goBack} hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}>
          <Text style={[styles.backText, { color: tokens.primaryText }]}>‹ 返回</Text>
        </Pressable>
        <Text style={[styles.title, { color: tokens.textPrimary }]}>全部记录</Text>
        {/* 与返回按钮等宽的占位，让标题居中 */}
        <View style={styles.topBarSpacer} />
      </View>

      {undoId !== null && (
        <View
          testID="undo-bar"
          style={[styles.undoBar, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <Text style={[styles.undoText, { color: tokens.textPrimary }]}>已删除 1 条记录</Text>
          <Pressable
            testID="undo-button"
            onPress={undoDelete}
            style={[styles.undoBtn, { backgroundColor: tokens.primary }]}>
            <Text style={[styles.undoBtnText, { color: tokens.onPrimary }]}>撤销</Text>
          </Pressable>
        </View>
      )}

      <ScrollView contentContainerStyle={styles.content}>
        {timelineDays.length === 0 ? (
          <Text testID="timeline-empty" style={[styles.empty, { color: tokens.textSecondary }]}>
            还没有记录
          </Text>
        ) : (
          <View style={styles.days}>
            {timelineDays.map((day) => (
              <TimelineDayCard
                key={day.dateKey}
                dateKey={day.dateKey}
                records={day.records}
                types={timelineTypes}
                birthday={baby?.birthdayDate ?? null}
                onEditRecord={onEditRecord}
              />
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    // headerShown=false，顶部留白避开状态栏（与档案页同策略）
    paddingTop: spacing.xxxl * 2,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  backText: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
    minWidth: 64,
  },
  title: {
    flex: 1,
    textAlign: 'center',
    fontSize: fontSize.xl,
    fontWeight: fontWeight.bold,
  },
  topBarSpacer: {
    minWidth: 64,
  },
  undoBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    paddingVertical: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    gap: spacing.sm,
  },
  undoText: {
    flex: 1,
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
  undoBtn: {
    borderRadius: radius.md,
    paddingVertical: spacing.xs + 2,
    paddingHorizontal: spacing.md,
  },
  undoBtnText: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
  content: {
    paddingBottom: spacing.xxl,
  },
  days: {
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  empty: {
    fontSize: fontSize.lg,
    textAlign: 'center',
    marginTop: spacing.xxxl * 2,
  },
});
