/**
 * 倒数日新增 / 编辑页（2026-11-24）。
 *
 * - 目标日期用既有的 `DateWheelSheet`（年 / 月 / 日三列滚轮），**不手填**；
 *   倒数日允许未来日期，所以传 `yearRange`（今年往前 10 年 → 往后 10 年）与
 *   `allowFuture`，出生日期页的既有行为不受影响（DateWheelSheet 默认值不变）；
 * - 标题非空、长度上限由纯逻辑 `validateCountdownTitle` 校验（配负例单测）；
 * - 「起始日算第 1 天」= 已过去的项目显示 N+1（计数规则见 src/logic/countdown.ts）；
 * - 置顶写入时由 queries.setCountdownPinned / insertCountdown 保证同一时间最多一个；
 * - 删除走自绘 ConfirmDialog（红色「删除」）+ 软删（绝不 DELETE）；撤销条在列表页。
 *
 * 只使用既有 token，不引入新色值。
 */

import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ConfirmDialog } from '../../src/components/ConfirmDialog.tsx';
import { DateWheelSheet } from '../../src/components/DateWheelSheet.tsx';
import { getDb } from '../../src/db/expoAdapter.ts';
import {
  getCountdown,
  insertCountdown,
  nextCountdownSortOrder,
  updateCountdown,
} from '../../src/db/queries.ts';
import type { CountdownRow } from '../../src/db/types.ts';
import { BIRTHDAY_YEARS_BACK, COUNTDOWN_YEARS_FORWARD, formatBirthdayDate } from '../../src/logic/birthdayWheel.ts';
import {
  countdownToday,
  isValidCountdownDate,
  normalizeCountdownTitle,
  validateCountdownTitle,
} from '../../src/logic/countdown.ts';
import { useAppStore } from '../../src/store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../../src/theme/tokens.ts';
import { useTokens } from '../../src/theme/useTokens.ts';

/** 新建倒数日的 id：时间戳 + 随机段（本地单机，与记录 id 同一策略） */
function newCountdownId(): string {
  return `cd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function CountdownEditScreen() {
  const { tokens } = useTokens();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id?: string }>();
  const editingId = typeof params.id === 'string' && params.id.length > 0 ? params.id : null;

  const offsetMinutes = useMemo(() => -new Date().getTimezoneOffset(), []);
  const [sheetNowMs, setSheetNowMs] = useState(() => Date.now());
  const [sheetOpen, setSheetOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 删除走 store 的软删动作（与列表页长按删除同一套）：退回列表页后 5 秒内可撤销。
  const deleteCountdown = useAppStore((s) => s.deleteCountdown);

  // 编辑模式的初始值：从库读一次。
  // - 正常返回 null（已被软删 / 脏 id）→ notFound 错误态，不白屏也不当新增处理；
  // - 抛错（数据库故障）→ 单独记下错误信息，**不能**当成「已不存在」糊弄过去。
  const loaded = useMemo<{ row: CountdownRow | null; loadError: string | null }>(() => {
    if (editingId === null) return { row: null, loadError: null };
    try {
      return { row: getCountdown(getDb(), editingId), loadError: null };
    } catch (e) {
      return { row: null, loadError: e instanceof Error ? e.message : String(e) };
    }
  }, [editingId]);
  const existing = loaded.row;
  const loadError = loaded.loadError;
  const notFound = editingId !== null && loadError === null && existing === null;
  // 读库失败或条目已不存在：两者都不进编辑表单，也不允许保存
  const loadBlocked = notFound || loadError !== null;

  const [title, setTitle] = useState(existing?.title ?? '');
  const [targetDate, setTargetDate] = useState(existing?.target_date ?? '');
  const [countFromOne, setCountFromOne] = useState(existing?.count_from_one === 1);
  const [pinned, setPinned] = useState(existing?.pinned === 1);

  const dateText = targetDate === '' ? null : formatBirthdayDate(targetDate, offsetMinutes);
  const thisYear = Number(countdownToday(sheetNowMs, offsetMinutes).slice(0, 4));
  const yearRange = useMemo(
    () => ({ minYear: thisYear - BIRTHDAY_YEARS_BACK, maxYear: thisYear + COUNTDOWN_YEARS_FORWARD }),
    [thisYear],
  );

  const goBack = () => {
    if (router.canDismiss()) router.back();
    else router.replace('/countdown');
  };

  const openSheet = () => {
    setSheetNowMs(Date.now());
    setSheetOpen(true);
  };

  const onSave = () => {
    // 已被删 / 读库失败的条目不允许保存（错误态已经上屏，这里再兜一层）
    if (loadBlocked) return;
    const titleError = validateCountdownTitle(title);
    if (titleError !== null) {
      setError(titleError);
      return;
    }
    if (targetDate === '' || !isValidCountdownDate(targetDate)) {
      setError('请选择目标日期');
      return;
    }
    setError(null);
    const trimmed = normalizeCountdownTitle(title);
    try {
      if (editingId === null) {
        insertCountdown(getDb(), {
          id: newCountdownId(),
          title: trimmed,
          targetDate,
          countFromOne,
          pinned,
          sortOrder: nextCountdownSortOrder(getDb()),
        });
      } else {
        updateCountdown(getDb(), editingId, { title: trimmed, targetDate, countFromOne, pinned });
      }
      goBack();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const onDelete = () => {
    setConfirmDelete(false);
    if (loadBlocked) return;
    if (editingId === null) return;
    deleteCountdown(editingId);
    goBack();
  };

  return (
    <View
      testID="countdown-edit-screen"
      style={[styles.container, { backgroundColor: tokens.bg, paddingTop: insets.top + spacing.md }]}>
      <View style={styles.topBar}>
        <Pressable
          testID="countdown-edit-back"
          accessibilityRole="button"
          onPress={goBack}
          hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}>
          <Text style={[styles.backText, { color: tokens.primaryText }]}>‹ 返回</Text>
        </Pressable>
        <Text testID="countdown-edit-title" style={[styles.title, { color: tokens.textPrimary }]}>
          {editingId === null ? '新增倒数日' : '编辑倒数日'}
        </Text>
        <View style={styles.topBarSpacer} />
      </View>

      {loadBlocked ? (
        <View style={styles.missing}>
          <Text testID="countdown-error" style={[styles.error, { color: tokens.danger }]}>
            {loadError !== null
              ? `读取倒数日失败：${loadError}`
              : '这个倒数日已不存在，可能已被删除。'}
          </Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <Text style={[styles.label, { color: tokens.textSecondary }]}>标题</Text>
          <TextInput
            testID="countdown-title-input"
            value={title}
            onChangeText={setTitle}
            placeholder="如：结婚纪念日"
            placeholderTextColor={tokens.textMuted}
            style={[
              styles.input,
              { backgroundColor: tokens.surface, borderColor: tokens.border, color: tokens.textPrimary },
            ]}
          />

          <Text style={[styles.label, { color: tokens.textSecondary }]}>目标日期</Text>
          <Pressable
            testID="countdown-date-field"
            accessibilityRole="button"
            accessibilityLabel={`目标日期，${dateText ?? '点此选择目标日期'}`}
            onPress={openSheet}
            style={[
              styles.input,
              styles.dateField,
              { backgroundColor: tokens.surface, borderColor: tokens.border },
            ]}>
            <Text
              style={[
                styles.dateText,
                { color: dateText === null ? tokens.textMuted : tokens.textPrimary },
              ]}>
              {dateText ?? '点此选择目标日期'}
            </Text>
          </Pressable>

          <View style={[styles.toggleRow, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
            <View style={styles.toggleTexts}>
              <Text style={[styles.toggleTitle, { color: tokens.textPrimary }]}>起始日算第 1 天</Text>
              <Text style={[styles.toggleHint, { color: tokens.textSecondary }]}>
                开启后，已经过去的日子会显示为「第 N+1 天」
              </Text>
            </View>
            <Switch
              testID="countdown-from-one"
              value={countFromOne}
              onValueChange={setCountFromOne}
              trackColor={{ false: tokens.sunken, true: tokens.primary }}
              thumbColor={tokens.onPrimary}
            />
          </View>

          <View style={[styles.toggleRow, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
            <View style={styles.toggleTexts}>
              <Text style={[styles.toggleTitle, { color: tokens.textPrimary }]}>置顶</Text>
              <Text style={[styles.toggleHint, { color: tokens.textSecondary }]}>
                置顶后显示在列表顶部的大卡里（同一时间只有一个置顶）
              </Text>
            </View>
            <Switch
              testID="countdown-pinned"
              value={pinned}
              onValueChange={setPinned}
              trackColor={{ false: tokens.sunken, true: tokens.primary }}
              thumbColor={tokens.onPrimary}
            />
          </View>

          {error !== null && (
            <Text testID="countdown-error" style={[styles.error, { color: tokens.danger }]}>
              {error}
            </Text>
          )}

          <Pressable
            testID="countdown-save"
            accessibilityRole="button"
            onPress={onSave}
            style={[styles.saveBtn, { backgroundColor: tokens.primary }]}>
            <Text style={[styles.saveText, { color: tokens.onPrimary }]}>保存</Text>
          </Pressable>

          {editingId !== null && (
            <Pressable
              testID="countdown-delete"
              accessibilityRole="button"
              onPress={() => setConfirmDelete(true)}
              style={styles.deleteBtn}>
              <Text style={[styles.deleteText, { color: tokens.danger }]}>删除这条倒数日</Text>
            </Pressable>
          )}
        </ScrollView>
      )}

      {/* 目标日期滚轮：允许未来日期（倒数日的目标日通常在未来），年列前后各 10 年 */}
      <DateWheelSheet
        visible={sheetOpen}
        title="目标日期"
        initialDate={targetDate === '' ? null : targetDate}
        nowMs={sheetNowMs}
        offsetMinutes={offsetMinutes}
        yearRange={yearRange}
        allowFuture
        onCancel={() => setSheetOpen(false)}
        onConfirm={(date) => {
          setTargetDate(date);
          setSheetOpen(false);
        }}
      />

      <ConfirmDialog
        visible={confirmDelete}
        title="删除这条倒数日？"
        message="删除后 5 秒内可以撤销。"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={onDelete}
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
  topBarSpacer: {
    width: 48,
  },
  content: {
    paddingBottom: spacing.xxl,
    gap: spacing.sm,
  },
  label: {
    fontSize: fontSize.md,
    marginTop: spacing.sm,
  },
  input: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: fontSize.lg,
  },
  dateField: {
    minHeight: 44,
    justifyContent: 'center',
  },
  dateText: {
    fontSize: fontSize.lg,
    fontVariant: ['tabular-nums'],
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 56,
    marginTop: spacing.sm,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
  },
  toggleTexts: {
    flex: 1,
    gap: 2,
  },
  toggleTitle: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
  },
  toggleHint: {
    fontSize: fontSize.sm,
  },
  error: {
    fontSize: fontSize.md,
    marginTop: spacing.sm,
  },
  missing: {
    paddingVertical: spacing.lg,
  },
  saveBtn: {
    minHeight: 48,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.lg,
  },
  saveText: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
  },
  deleteBtn: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.sm,
  },
  deleteText: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
  },
});
