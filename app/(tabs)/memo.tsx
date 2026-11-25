/**
 * 备忘 tab（2026-11-24 新增底栏中间入口；2026-11-25 加「备忘录」子项目）。
 *
 * 结构刻意做成「子项目列表」，目前是「倒数日」与「备忘录」两项；以后加新的子项目
 * 只需往 SUB_PROJECTS 里追加一条（每个子项目 = 图标 + 名称 + 一行摘要 + 目标路由）。
 *
 * 数据直接从库读（与「我的」页同策略：每次聚焦重读，不做缓存）；摘要口径分别由纯逻辑
 * `memoCountdownSummary`（src/logic/countdown.ts）与 `memoNoteSummary`
 * （src/logic/note.ts）给出，各自没有数据时显示自己的空态提示。
 * 只使用既有 token（bg / surface / border / textPrimary / textSecondary /
 * textMuted / primaryText / group.*），不引入新色值。
 */

import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { listCountdowns, listNotes } from '../../src/db/queries.ts';
import { getDb } from '../../src/db/expoAdapter.ts';
import {
  countdownToday,
  memoCountdownSummary,
  type CountdownItem,
} from '../../src/logic/countdown.ts';
import { memoNoteSummary, type NoteItem } from '../../src/logic/note.ts';
import { useAppStore } from '../../src/store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../../src/theme/tokens.ts';
import { useTokens } from '../../src/theme/useTokens.ts';

/** 子项目定义（以后新增子项目只往这里追加） */
const SUB_PROJECTS: ReadonlyArray<{
  testID: string;
  summaryTestID: string;
  name: string;
  icon: 'calendar-heart' | 'note-text-outline';
  route: string;
  /** 该子项目没有内容时的一行提示 */
  emptyText: string;
}> = [
  {
    testID: 'memo-countdown-link',
    summaryTestID: 'memo-countdown-summary',
    name: '倒数日',
    icon: 'calendar-heart',
    route: '/countdown',
    emptyText: '还没有倒数日，点进去添加',
  },
  {
    testID: 'memo-notes-link',
    summaryTestID: 'memo-notes-summary',
    name: '备忘录',
    icon: 'note-text-outline',
    route: '/notes',
    emptyText: '还没有备忘录，点进去添加',
  },
];

/** DB 行（snake_case）→ 纯逻辑条目（camelCase） */
function toItem(row: ReturnType<typeof listCountdowns>[number]): CountdownItem {
  return {
    id: row.id,
    title: row.title,
    targetDate: row.target_date,
    countFromOne: row.count_from_one === 1,
    pinned: row.pinned === 1,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    isDeleted: row.is_deleted === 1 ? 1 : 0,
  };
}

/** DB 行（snake_case）→ 备忘录纯逻辑条目（camelCase） */
function toNoteItem(row: ReturnType<typeof listNotes>[number]): NoteItem {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    isDeleted: row.is_deleted === 1 ? 1 : 0,
  };
}

export default function MemoScreen() {
  const { tokens } = useTokens();
  const insets = useSafeAreaInsets();
  const baby = useAppStore((s) => s.baby);
  const [countdowns, setCountdowns] = useState<CountdownItem[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      try {
        const db = getDb();
        setCountdowns(listCountdowns(db).map(toItem));
        setNotes(listNotes(db).map(toNoteItem));
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    }, []),
  );

  const offsetMinutes = -new Date().getTimezoneOffset();
  const today = countdownToday(Date.now(), offsetMinutes);
  const countdownSummary =
    error === null
      ? memoCountdownSummary({
          items: countdowns,
          babyName: baby?.name ?? null,
          birthdayDate: baby?.birthdayDate ?? null,
          today,
        })
      : null;
  const notesSummary = error === null ? memoNoteSummary(notes) : null;

  /** 每个子项目渲染时带上自己的摘要（null = 该子项目还没有内容） */
  const projects = SUB_PROJECTS.map((p) => ({
    ...p,
    summary:
      p.testID === 'memo-countdown-link'
        ? countdownSummary
        : p.testID === 'memo-notes-link'
          ? notesSummary
          : null,
  }));

  const group = tokens.group.supplement;
  const allEmpty = countdownSummary === null && notesSummary === null;

  return (
    <View
      testID="memo-screen"
      style={[styles.container, { backgroundColor: tokens.bg, paddingTop: insets.top + spacing.md }]}>
      <Text testID="memo-title" style={[styles.title, { color: tokens.textPrimary }]}>
        备忘
      </Text>

      <View style={styles.list}>
        {projects.map((p) => {
          const summary = p.summary;
          return (
            <Pressable
              key={p.testID}
              testID={p.testID}
              accessibilityRole="button"
              accessibilityLabel={`${p.name}，${summary ?? '还没有内容'}`}
              onPress={() => router.push(p.route)}
              style={[styles.row, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
              <View style={[styles.iconCircle, { backgroundColor: group.tint }]}>
                <MaterialCommunityIcons name={p.icon} size={24} color={group.deep} />
              </View>
              <View style={styles.rowTexts}>
                <Text style={[styles.rowName, { color: tokens.textPrimary }]}>{p.name}</Text>
                <Text
                  testID={p.summaryTestID}
                  style={[
                    styles.rowSummary,
                    { color: summary === null ? tokens.textMuted : tokens.textSecondary },
                  ]}>
                  {summary ?? p.emptyText}
                </Text>
              </View>
              <MaterialCommunityIcons name="chevron-right" size={22} color={tokens.textMuted} />
            </Pressable>
          );
        })}
      </View>

      {error !== null && (
        <Text testID="memo-error" style={[styles.error, { color: tokens.danger }]}>
          数据加载失败：{error}
        </Text>
      )}

      {error === null && allEmpty && (
        <Text testID="memo-empty" style={[styles.empty, { color: tokens.textMuted }]}>
          倒数日记生日、纪念日；备忘录随手记要记住的事。
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    gap: spacing.lg,
  },
  title: {
    fontSize: fontSize.xxl,
    fontWeight: fontWeight.bold,
  },
  list: {
    gap: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 64,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
  },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTexts: {
    flex: 1,
    gap: 2,
  },
  rowName: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
  },
  rowSummary: {
    fontSize: fontSize.sm,
  },
  error: {
    fontSize: fontSize.md,
  },
  empty: {
    fontSize: fontSize.sm,
    lineHeight: 20,
  },
});
