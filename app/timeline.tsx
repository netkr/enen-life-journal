/**
 * 时间轴（M2c，PRD §4.4）：按本地自然日倒序分组的记录。
 *
 * - 数据来自 store：首次聚焦 loadTimeline() 加载首页，之后聚焦 / 编辑返回
 *   refreshTimeline() 原地刷新（不缩回第一页）；滚动到底 loadMoreTimeline()
 *   按「整天」加载更早的页（src/logic/timelinePaging.ts），不在组件里写 SQL；
 * - FlatList 只渲染可见部分，记录多时也不会一次性挂载全部天的卡片；
 * - 只显示有记录的日期；无任何记录时显示空状态「还没有记录」；
 * - 每天一张汇总卡（TimelineDayCard：日期 + 该日宝宝年龄 + 按类型汇总的摘要行，
 *   可展开逐条明细；点明细条进入该条记录的编辑弹窗）；
 * - 删除为软删：删除后 5 秒内在顶部显示撤销条（undo-bar / undo-button），
 *   点撤销经 store.undoDelete 恢复（is_deleted 置回 0）并立即消失。
 */

import { useFocusEffect, router } from 'expo-router';
import { useCallback } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { TimelineDayCard } from '../src/components/TimelineDayCard.tsx';
import { UndoBar } from '../src/components/UndoBar.tsx';
import type { RecordRow } from '../src/db/types.ts';
import type { TimelineDay } from '../src/logic/timelinePaging.ts';
import { useAppStore } from '../src/store/useAppStore.ts';
import { fontSize, fontWeight, spacing } from '../src/theme/tokens.ts';
import { useTokens } from '../src/theme/useTokens.ts';

export default function TimelineScreen() {
  const { tokens } = useTokens();
  const baby = useAppStore((s) => s.baby);
  const timelineDays = useAppStore((s) => s.timelineDays);
  const timelineTypes = useAppStore((s) => s.timelineTypes);
  const timelineHasMore = useAppStore((s) => s.timelineHasMore);
  const loadMoreTimeline = useAppStore((s) => s.loadMoreTimeline);
  const refreshTimeline = useAppStore((s) => s.refreshTimeline);
  const undoId = useAppStore((s) => s.undoId);

  // 每次聚焦（含从编辑弹窗返回）都从库重读：编辑时间后统计立即按新时间重算。
  // 尚未加载过 → 加载首页；已加载过 → 原地刷新已加载区间（不缩回第一页）。
  useFocusEffect(
    useCallback(() => {
      refreshTimeline();
    }, [refreshTimeline]),
  );

  const onEditRecord = useCallback((record: RecordRow) => {
    router.push(`/record/${record.type_id}?recordId=${record.id}`);
  }, []);

  const goBack = () => {
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  const renderDay = useCallback(
    ({ item }: { item: TimelineDay }) => (
      <TimelineDayCard
        dateKey={item.dateKey}
        records={item.records}
        types={timelineTypes}
        birthday={baby?.birthdayDate ?? null}
        onEditRecord={onEditRecord}
      />
    ),
    [timelineTypes, baby?.birthdayDate, onEditRecord],
  );

  return (
    <View testID="timeline-screen" style={[styles.container, { backgroundColor: tokens.bg }]}>
      <View style={styles.topBar}>
        <Pressable testID="timeline-back" onPress={goBack} hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}>
          <Text style={[styles.backText, { color: tokens.primaryText }]}>‹ 返回</Text>
        </Pressable>
        <Text style={[styles.title, { color: tokens.textPrimary }]}>历史记录</Text>
        {/* 与返回按钮等宽的占位，让标题居中 */}
        <View style={styles.topBarSpacer} />
      </View>

      {undoId !== null && <UndoBar />}

      <FlatList
        data={timelineDays}
        keyExtractor={(day) => day.dateKey}
        renderItem={renderDay}
        contentContainerStyle={styles.content}
        ItemSeparatorComponent={DaySeparator}
        onEndReached={loadMoreTimeline}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={
          <Text testID="timeline-empty" style={[styles.empty, { color: tokens.textSecondary }]}>
            还没有记录
          </Text>
        }
        ListFooterComponent={
          timelineHasMore ? (
            <Pressable testID="timeline-load-more" onPress={loadMoreTimeline} style={styles.loadMore}>
              <Text style={[styles.loadMoreText, { color: tokens.textMuted }]}>加载更多</Text>
            </Pressable>
          ) : null
        }
      />
    </View>
  );
}

/** 卡片间距（原 ScrollView 版是 days 容器的 gap: spacing.sm） */
function DaySeparator() {
  return <View style={styles.separator} />;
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
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  separator: {
    height: spacing.sm,
  },
  loadMore: {
    alignItems: 'center',
    paddingVertical: spacing.md,
  },
  loadMoreText: {
    fontSize: fontSize.sm,
  },
  empty: {
    fontSize: fontSize.lg,
    textAlign: 'center',
    marginTop: spacing.xxxl * 2,
  },
});
