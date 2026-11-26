/**
 * 单项目记录列表（2026-11-23：让「修改 / 删除任意一条历史记录」容易找到）。
 *
 * 背景：编辑表单（app/record/[typeId].tsx 带 recordId）本来就能改全部字段并软删，
 * 但唯一入口是首页 → 全部记录 → 展开某天 → 点某条，路径太深。本页从首页卡片 /
 * 全部活动 / 项目维度直达本项目的历史记录。
 *
 * - 数据：queries.listRecordsByType（db 层分页查询，首屏 TYPE_RECORDS_PAGE_SIZE
 *   条，底部「加载更多」按 offset 追加），不走 DELETE、不含已软删记录；
 * - 分组：src/logic/typeRecords.ts 的 groupRecordsByDay（本地自然日倒序），
 *   小标题「今天 / 昨天 / M月D日 周X」；
 * - 点一行 → 编辑表单（/record/{typeId}?recordId=…）；长按一行 → 确认框 →
 *   store.deleteRecord（软删 + 5 秒撤销窗口，撤销条复用 UndoBar，不另写一套）；
 * - 项目已被软删也能打开（getActivityTypeIncludingDeleted），历史记录不丢。
 */

import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ConfirmDialog } from '../../src/components/ConfirmDialog.tsx';
import { UndoBar } from '../../src/components/UndoBar.tsx';
import { getDb } from '../../src/db/expoAdapter.ts';
import {
  countRecordsByType,
  getActivityTypeIncludingDeleted,
  listRecordsByType,
} from '../../src/db/queries.ts';
import type { ActivityTypeRow, RecordRow } from '../../src/db/types.ts';
import { formatClock } from '../../src/logic/format.ts';
import { LIST_HINT_TEXT } from '../../src/logic/listHint.ts';
import {
  dayHeading,
  groupRecordsByDay,
  hasMore,
  recordSubLineText,
  recordValueText,
  todayAndYesterdayKeys,
  TYPE_RECORDS_PAGE_SIZE,
} from '../../src/logic/typeRecords.ts';
import { resolveClockFormat, useAppStore } from '../../src/store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../../src/theme/tokens.ts';
import { useTokens } from '../../src/theme/useTokens.ts';

/** 偏移分钟数（相对 UTC，+08:00 → 480）：日期分组按本地自然日 */
const offsetMinutes = -new Date().getTimezoneOffset();

export default function TypeRecordsScreen() {
  const { tokens } = useTokens();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ typeId?: string | string[] }>();
  const typeId = Array.isArray(params.typeId) ? params.typeId[0] : params.typeId;

  const deleteRecord = useAppStore((s) => s.deleteRecord);
  const undoId = useAppStore((s) => s.undoId);
  const clockFormat = resolveClockFormat(useAppStore((s) => s.settings.timeFormat));

  // 类型定义允许已软删（项目被删后历史记录仍要能看能改）
  const [type] = useState<ActivityTypeRow | null>(() => {
    if (typeId === undefined) return null;
    try {
      return getActivityTypeIncludingDeleted(getDb(), typeId);
    } catch {
      return null;
    }
  });

  // 已加载条数上限（首屏 200，加载更多 += 200）
  const [limit, setLimit] = useState(TYPE_RECORDS_PAGE_SIZE);
  const [records, setRecords] = useState<RecordRow[]>([]);
  const [total, setTotal] = useState(0);
  // 长按待删的记录（null = 确认框关闭）；确认框是自绘 Modal（danger 按钮）
  const [pendingDelete, setPendingDelete] = useState<RecordRow | null>(null);

  // 「今天 / 昨天」的基准时刻：页面一直开着跨零点、或 App 从后台回到前台时刷新，
  // 否则昨天写的记录会一直标「今天」（2026-11-25 修）。
  const [nowMs, setNowMs] = useState(() => Date.now());

  const reload = useCallback(() => {
    if (typeId === undefined) return;
    try {
      const db = getDb();
      setRecords(listRecordsByType(db, typeId, limit, 0));
      setTotal(countRecordsByType(db, typeId));
    } catch {
      // 读取失败保留上一次的列表（与 all-activities 同策略），错误由根布局全局呈现
    }
  }, [typeId, limit]);

  // 每次聚焦（含从编辑弹窗返回）都重读：编辑时间 / 删除后列表与首页立即一致
  useFocusEffect(
    useCallback(() => {
      reload();
      setNowMs(Date.now());
    }, [reload]),
  );

  // App 从后台回到前台不会触发 focus，用 AppState 补一次（卸载时移除监听）
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setNowMs(Date.now());
    });
    return () => sub.remove();
  }, []);

  const days = useMemo(() => groupRecordsByDay(records, offsetMinutes), [records]);
  const { todayKey, yesterdayKey } = useMemo(
    () => todayAndYesterdayKeys(nowMs),
    [nowMs],
  );

  const goBack = () => {
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  const onEdit = useCallback(
    (record: RecordRow) => {
      router.push(`/record/${record.type_id}?recordId=${record.id}`);
    },
    [],
  );

  const onLongPress = useCallback(
    (record: RecordRow) => {
      setPendingDelete(record);
    },
    [],
  );

  const confirmDelete = useCallback(() => {
    const record = pendingDelete;
    setPendingDelete(null);
    if (record === null) return;
    deleteRecord(record.id);
    reload();
  }, [deleteRecord, pendingDelete, reload]);

  if (type === null) {
    return (
      <View
        testID="type-records-screen"
        style={[styles.container, { backgroundColor: tokens.bg, paddingTop: insets.top + spacing.md }]}>
        <Text testID="type-records-error" style={[styles.error, { color: tokens.danger }]}>
          未找到该活动类型
        </Text>
        <Pressable testID="type-records-back" onPress={() => router.replace('/')} style={styles.backLink}>
          <Text style={[styles.backText, { color: tokens.primaryText }]}>‹ 返回</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View
      testID="type-records-screen"
      style={[styles.container, { backgroundColor: tokens.bg, paddingTop: insets.top + spacing.md }]}>
      <View style={styles.topBar}>
        <Pressable
          testID="type-records-back"
          onPress={goBack}
          hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}>
          <Text style={[styles.backText, { color: tokens.primaryText }]}>‹ 返回</Text>
        </Pressable>
        <Text testID="type-records-title" style={[styles.title, { color: tokens.textPrimary }]}>
          {type.name}记录
        </Text>
        <View style={styles.topBarSpacer} />
      </View>

      {/* 操作提示行（2026-11-26 P2）：列表非空时顶部常驻一行小字，空列表不显示。
          文案与其他两个列表页共用 src/logic/listHint.ts 的同一常量。 */}
      {records.length > 0 && (
        <Text testID="list-hint-records" style={[styles.listHint, { color: tokens.textSecondary }]}>
          {LIST_HINT_TEXT}
        </Text>
      )}

      {/* 撤销条：软删 / 撤销逻辑全在 store（与时间轴共用 UndoBar） */}
      {undoId !== null && <UndoBar onUndone={reload} />}

      <ScrollView contentContainerStyle={styles.content}>
        {records.length === 0 ? (
          <Text testID="type-records-empty" style={[styles.empty, { color: tokens.textSecondary }]}>
            还没有记录
          </Text>
        ) : (
          <View style={styles.days}>
            {days.map((day) => (
              <View key={day.dateKey} style={styles.day}>
                <Text
                  testID={`type-day-${day.dateKey}`}
                  style={[styles.dayHeading, { color: tokens.textSecondary }]}>
                  {dayHeading(day.dateKey, todayKey, yesterdayKey)}
                </Text>
                {day.records.map((r) => {
                  const value = recordValueText(type, r);
                  const sub = recordSubLineText(type, r, clockFormat, offsetMinutes);
                  return (
                    <Pressable
                      key={r.id}
                      testID={`type-rec-${r.id}`}
                      onPress={() => onEdit(r)}
                      onLongPress={() => onLongPress(r)}
                      delayLongPress={400}
                      accessibilityLabel={`${formatClock(r.started_at, clockFormat)} ${value}，点击修改，长按删除`}
                      style={[styles.row, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
                      <View style={styles.rowMain}>
                        <Text style={[styles.rowClock, { color: tokens.textPrimary }]}>
                          {formatClock(r.started_at, clockFormat)}
                        </Text>
                        <Text numberOfLines={1} style={[styles.rowValue, { color: tokens.textPrimary }]}>
                          {value === '' ? '—' : value}
                        </Text>
                      </View>
                      {sub !== '' && (
                        <Text numberOfLines={1} style={[styles.rowSub, { color: tokens.textSecondary }]}>
                          {sub}
                        </Text>
                      )}
                    </Pressable>
                  );
                })}
              </View>
            ))}

            {hasMore(records.length, total) && (
              <Pressable
                testID="type-records-more"
                onPress={() => setLimit((prev) => prev + TYPE_RECORDS_PAGE_SIZE)}
                style={[styles.moreBtn, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
                <Text style={[styles.moreBtnText, { color: tokens.primaryText }]}>加载更多</Text>
              </Pressable>
            )}
          </View>
        )}
      </ScrollView>

      {/* 删除确认：自绘 Modal（danger 描边 / 文字），系统返回键 = 取消 */}
      <ConfirmDialog
        visible={pendingDelete !== null}
        title="删除这条记录？"
        message="删除后 5 秒内可以撤销。"
        onCancel={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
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
  listHint: {
    fontSize: fontSize.xs,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  error: {
    fontSize: fontSize.md,
    padding: spacing.lg,
  },
  backLink: {
    padding: spacing.lg,
  },
  content: {
    paddingBottom: spacing.xxl,
  },
  days: {
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  day: {
    gap: spacing.xs,
  },
  dayHeading: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
    marginTop: spacing.xs,
  },
  row: {
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 52,
    justifyContent: 'center',
    gap: 2,
  },
  rowMain: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.sm,
  },
  rowClock: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
    fontVariant: ['tabular-nums'],
  },
  rowValue: {
    flex: 1,
    fontSize: fontSize.lg,
  },
  rowSub: {
    fontSize: fontSize.xs,
  },
  empty: {
    fontSize: fontSize.lg,
    textAlign: 'center',
    marginTop: spacing.xxxl * 2,
  },
  moreBtn: {
    marginTop: spacing.md,
    minHeight: 48,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreBtnText: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
});
