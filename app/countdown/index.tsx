/**
 * 倒数日页（2026-11-24，备忘 → 倒数日）。
 *
 * 版式参考第三方 App 的信息架构（顶部置顶大卡 + 下方横条列表），但视觉全部沿用
 * 本 App 的 token（奶白底 / 马卡龙分组色 / 圆角 20 / 胶囊徽标 / 暖棕黑文字），
 * 不加插画、阴影、渐变、动效（docs/DESIGN.md §6.12）。
 *
 * 数据与计数全部走纯逻辑 src/logic/countdown.ts（配单测与负例）：
 * - 置顶大卡：用户显式置顶项优先，否则内置派生项「<宝宝名>出生第 N 天」；
 * - 横条列表：其余条目按 sort_order；
 * - 删除：自绘 ConfirmDialog 红色「删除」→ 软删（is_deleted = 1）+ 5 秒撤销条，
 *   与既有记录删除一致（绝不 DELETE）。
 */

import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ConfirmDialog } from '../../src/components/ConfirmDialog.tsx';
import { UndoBar } from '../../src/components/UndoBar.tsx';
import { getDb } from '../../src/db/expoAdapter.ts';
import { listCountdowns } from '../../src/db/queries.ts';
import {
  countdownDerivedRow,
  countdownParts,
  countdownRows,
  countdownToday,
  resolveCountdownHero,
  type CountdownItem,
} from '../../src/logic/countdown.ts';
import { useAppStore } from '../../src/store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../../src/theme/tokens.ts';
import { useTokens } from '../../src/theme/useTokens.ts';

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

export default function CountdownScreen() {
  const { tokens } = useTokens();
  const insets = useSafeAreaInsets();
  const baby = useAppStore((s) => s.baby);
  const offsetMinutes = useMemo(() => -new Date().getTimezoneOffset(), []);

  const [items, setItems] = useState<CountdownItem[]>([]);
  const [today, setToday] = useState(() => countdownToday(Date.now(), offsetMinutes));
  const [error, setError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<CountdownItem | null>(null);
  // 软删 / 撤销走 store（与记录删除同一套口径：5 秒窗口 + 同一份 UndoBar），
  // 这样从编辑页删除、退回列表页也能直接撤销。
  const countdownUndoId = useAppStore((s) => s.countdownUndoId);
  const deleteCountdown = useAppStore((s) => s.deleteCountdown);
  const undoDeleteCountdown = useAppStore((s) => s.undoDeleteCountdown);

  const reload = useCallback(() => {
    try {
      setItems(listCountdowns(getDb()).map(toItem));
      setToday(countdownToday(Date.now(), offsetMinutes));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [offsetMinutes]);

  useFocusEffect(useCallback(() => reload(), [reload]));

  const hero = resolveCountdownHero({
    items,
    babyName: baby?.name ?? null,
    birthdayDate: baby?.birthdayDate ?? null,
    today,
  });
  const rows = countdownRows(items, hero);
  // 用户置顶项占了大卡时，内置「出生第 N 天」仍在列表最上方显示（不可编辑 / 删除）
  const derivedRow = countdownDerivedRow({
    items,
    babyName: baby?.name ?? null,
    birthdayDate: baby?.birthdayDate ?? null,
    today,
  });
  const group = tokens.group.supplement;

  const goBack = () => {
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  const confirmDelete = () => {
    const target = pendingDelete;
    setPendingDelete(null);
    if (target === null) return;
    deleteCountdown(target.id);
    reload();
  };

  const undoDelete = () => {
    undoDeleteCountdown();
    reload();
  };

  return (
    <View
      testID="countdown-screen"
      style={[styles.container, { backgroundColor: tokens.bg, paddingTop: insets.top + spacing.md }]}>
      <View style={styles.topBar}>
        <Pressable
          testID="countdown-back"
          accessibilityRole="button"
          onPress={goBack}
          hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}>
          <Text style={[styles.backText, { color: tokens.primaryText }]}>‹ 返回</Text>
        </Pressable>
        <Text testID="countdown-title" style={[styles.title, { color: tokens.textPrimary }]}>
          倒数日
        </Text>
        <Pressable
          testID="countdown-add"
          accessibilityRole="button"
          accessibilityLabel="新增倒数日"
          onPress={() => router.push('/countdown/edit')}
          hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}>
          <Text style={[styles.addText, { color: tokens.primaryText }]}>+ 新增</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {error !== null && (
          <Text testID="countdown-error" style={[styles.error, { color: tokens.danger }]}>
            数据加载失败：{error}
          </Text>
        )}

        {hero !== null && (
          /* 用户置顶项（kind='item'）的大卡整块可点 → 进编辑页（取消置顶 / 改标题都在那里）；
             内置派生项不可点（它不入库、不可改）。 */
          <Pressable
            testID="countdown-hero"
            accessibilityRole={hero.kind === 'item' ? 'button' : undefined}
            accessibilityLabel={hero.text}
            disabled={hero.kind !== 'item'}
            onPress={
              hero.kind === 'item'
                ? () => router.push(`/countdown/edit?id=${encodeURIComponent(hero.id)}`)
                : undefined
            }
            style={[styles.heroCard, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
            <View style={styles.heroLeft}>
              <Text testID="countdown-hero-title" style={[styles.heroTitle, { color: tokens.textPrimary }]}>
                {hero.label}
              </Text>
              <Text style={[styles.heroDate, { color: tokens.textSecondary }]}>{hero.dateNote}</Text>
            </View>
            <View style={styles.heroRight}>
              <Text
                testID="countdown-hero-days"
                style={[styles.heroDays, { color: group.deep }]}>
                {hero.days === null ? '今天' : String(hero.days)}
              </Text>
              {hero.days !== null && (
                <View style={[styles.unitBadge, { backgroundColor: group.tint }]}>
                  <Text style={[styles.unitBadgeText, { color: group.deep }]}>{hero.unit}</Text>
                </View>
              )}
            </View>
          </Pressable>
        )}

        <View style={styles.rows}>
          {derivedRow !== null && (
            <View
              testID="countdown-row-derived"
              style={[styles.rowCard, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
              <View style={styles.rowLeft}>
                <Text style={[styles.rowTitle, { color: tokens.textPrimary }]} numberOfLines={2}>
                  {derivedRow.title}
                </Text>
                <Text style={[styles.rowDate, { color: tokens.textSecondary }]}>{derivedRow.dateNote}</Text>
              </View>
              <View style={[styles.rowBlock, { backgroundColor: group.tint }]}>
                <Text testID="countdown-row-derived-days" style={[styles.rowDays, { color: group.deep }]}>
                  {String(derivedRow.days)}
                </Text>
                <Text style={[styles.rowUnit, { color: group.deep }]}>天</Text>
              </View>
            </View>
          )}
          {rows.map((item) => {
            const parts = countdownParts(item, today);
            return (
              <Pressable
                key={item.id}
                testID={`countdown-row-${item.id}`}
                accessibilityRole="button"
                accessibilityLabel={parts.text}
                onPress={() => router.push(`/countdown/edit?id=${encodeURIComponent(item.id)}`)}
                onLongPress={() => setPendingDelete(item)}
                delayLongPress={500}
                style={[styles.rowCard, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
                <View style={styles.rowLeft}>
                  <Text
                    testID={`countdown-row-title-${item.id}`}
                    style={[styles.rowTitle, { color: tokens.textPrimary }]}
                    numberOfLines={2}>
                    {parts.label}
                  </Text>
                  <Text style={[styles.rowDate, { color: tokens.textSecondary }]}>{parts.dateNote}</Text>
                </View>
                <View style={[styles.rowBlock, { backgroundColor: group.tint }]}>
                  <Text
                    testID={`countdown-row-days-${item.id}`}
                    style={[styles.rowDays, { color: group.deep }]}>
                    {parts.days === null ? '今天' : String(parts.days)}
                  </Text>
                  {parts.days !== null && (
                    <Text style={[styles.rowUnit, { color: group.deep }]}>{parts.unit}</Text>
                  )}
                </View>
              </Pressable>
            );
          })}
        </View>

        {error === null && hero === null && rows.length === 0 && (
          <Text testID="countdown-empty" style={[styles.empty, { color: tokens.textMuted }]}>
            还没有倒数日。点右上角「+ 新增」，添加生日、纪念日或目标日，这里会显示已经 / 还有多少天。
          </Text>
        )}
      </ScrollView>

      <UndoBar source={{ undoId: countdownUndoId, onUndo: undoDelete, label: '已删除 1 条倒数日' }} />

      <ConfirmDialog
        visible={pendingDelete !== null}
        title="删除这条倒数日？"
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
    paddingHorizontal: spacing.lg,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginBottom: spacing.md,
  },
  backText: {
    fontSize: fontSize.lg,
  },
  title: {
    flex: 1,
    textAlign: 'center',
    fontSize: fontSize.xl,
    fontWeight: fontWeight.bold,
  },
  addText: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
  content: {
    paddingBottom: spacing.xxl,
    gap: spacing.md,
  },
  error: {
    fontSize: fontSize.md,
  },
  heroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
  },
  heroLeft: {
    flex: 1,
    gap: spacing.xs,
  },
  heroTitle: {
    fontSize: fontSize.xxl,
    fontWeight: fontWeight.semibold,
  },
  heroDate: {
    fontSize: fontSize.sm,
  },
  heroRight: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.xs,
  },
  heroDays: {
    fontSize: fontSize.hero,
    fontWeight: fontWeight.bold,
    fontVariant: ['tabular-nums'],
  },
  unitBadge: {
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    marginBottom: spacing.sm,
  },
  unitBadgeText: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
  },
  rows: {
    gap: spacing.sm,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 72,
    paddingVertical: spacing.md,
    paddingLeft: spacing.lg,
    paddingRight: spacing.md,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
  },
  rowLeft: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
  },
  rowDate: {
    fontSize: fontSize.sm,
  },
  rowBlock: {
    minWidth: 68,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowDays: {
    fontSize: fontSize.xxl,
    fontWeight: fontWeight.bold,
    fontVariant: ['tabular-nums'],
  },
  rowUnit: {
    fontSize: fontSize.xs,
  },
  empty: {
    fontSize: fontSize.sm,
    lineHeight: 20,
    paddingVertical: spacing.md,
  },
});
