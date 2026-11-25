/**
 * 备忘录列表（2026-11-25，备忘 → 备忘录）。
 *
 * 版式与「备忘 → 倒数日」保持一致：自绘头部（返回 + 标题）、surface 卡片 + 发丝边框 +
 * `radius.xl`、只用既有 token，不加插画 / 阴影 / 渐变 / 动效（docs/DESIGN.md §6.13）。
 *
 * 数据与展示口径全部走既有纯逻辑：
 * - 列表顺序直接用 `listNotes` 的顺序（最近修改在前，口径见 src/db/queries.ts）；
 * - 标题 / 预览用 `noteDisplayTitle` / `notePreview`（无标题时首行作标题）；
 * - 最后修改时间用 `localDayKey` 判断是否今天，钟点复用 `formatClock`
 *   （遵守用户的 12 / 24 小时设置），不另写一套时间格式化。
 *
 * 删除：长按一行 → 自绘 ConfirmDialog 红色「删除」→ 软删（store.deleteNote，5 秒撤销）
 * → UndoBar（撤销后重读列表）；与既有记录 / 倒数日删除同一套口径（绝不 DELETE）。
 */

import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ConfirmDialog } from '../../src/components/ConfirmDialog.tsx';
import { UndoBar } from '../../src/components/UndoBar.tsx';
import { getDb } from '../../src/db/expoAdapter.ts';
import { listNotes } from '../../src/db/queries.ts';
import { formatClock } from '../../src/logic/format.ts';
import { noteDisplayTitle, notePreview, type NoteItem } from '../../src/logic/note.ts';
import { localDayKey, localParts } from '../../src/logic/recordTime.ts';
import { resolveClockFormat, useAppStore } from '../../src/store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../../src/theme/tokens.ts';
import { useTokens } from '../../src/theme/useTokens.ts';

/** DB 行（snake_case）→ 纯逻辑条目（camelCase） */
function toItem(row: ReturnType<typeof listNotes>[number]): NoteItem {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    isDeleted: row.is_deleted === 1 ? 1 : 0,
  };
}

/**
 * 最后修改时间：今天 →「HH:mm」；其他 →「M-D HH:mm」。
 * 今天判定复用 `localDayKey`，钟点复用 `formatClock`（12 小时制含「上午 / 下午」前缀）。
 */
function updatedAtLabel(
  updatedAt: number,
  nowMs: number,
  offsetMinutes: number,
  clockFormat: '12' | '24',
): string {
  const clock = formatClock(updatedAt, clockFormat, offsetMinutes);
  if (localDayKey(updatedAt, offsetMinutes) === localDayKey(nowMs, offsetMinutes)) return clock;
  const p = localParts(updatedAt, offsetMinutes);
  return `${p.month}-${p.day} ${clock}`;
}

export default function NotesScreen() {
  const { tokens } = useTokens();
  const insets = useSafeAreaInsets();
  const offsetMinutes = useMemo(() => -new Date().getTimezoneOffset(), []);
  const clockFormat = resolveClockFormat(useAppStore((s) => s.settings.timeFormat));

  const [items, setItems] = useState<NoteItem[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<NoteItem | null>(null);
  // 软删 / 撤销走 store（与记录 / 倒数日删除同一套口径：5 秒窗口 + 同一份 UndoBar），
  // 这样从编辑页删除、退回列表页也能直接撤销。
  const noteUndoId = useAppStore((s) => s.noteUndoId);
  const deleteNote = useAppStore((s) => s.deleteNote);
  const undoDeleteNote = useAppStore((s) => s.undoDeleteNote);

  const reload = useCallback(() => {
    try {
      setItems(listNotes(getDb()).map(toItem));
      setNowMs(Date.now());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useFocusEffect(useCallback(() => reload(), [reload]));

  const group = tokens.group.supplement;

  const goBack = () => {
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  const confirmDelete = () => {
    const target = pendingDelete;
    setPendingDelete(null);
    if (target === null) return;
    deleteNote(target.id);
    reload();
  };

  const undoDelete = () => {
    undoDeleteNote();
    reload();
  };

  return (
    <View
      testID="notes-screen"
      style={[styles.container, { backgroundColor: tokens.bg, paddingTop: insets.top + spacing.md }]}>
      <View style={styles.topBar}>
        <Pressable
          testID="notes-back"
          accessibilityRole="button"
          onPress={goBack}
          hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}>
          <Text style={[styles.backText, { color: tokens.primaryText }]}>‹ 返回</Text>
        </Pressable>
        <Text testID="notes-title" style={[styles.title, { color: tokens.textPrimary }]}>
          备忘录
        </Text>
        <View style={styles.topBarSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {error !== null && (
          <Text testID="notes-error" style={[styles.error, { color: tokens.danger }]}>
            数据加载失败：{error}
          </Text>
        )}

        <View style={styles.rows}>
          {items.map((item) => {
            const preview = notePreview(item);
            return (
              <Pressable
                key={item.id}
                testID={`note-row-${item.id}`}
                accessibilityRole="button"
                accessibilityLabel={`${noteDisplayTitle(item)}，${preview === '' ? '无正文预览' : preview}，点击编辑，长按删除`}
                onPress={() => router.push(`/notes/edit?id=${encodeURIComponent(item.id)}`)}
                onLongPress={() => setPendingDelete(item)}
                delayLongPress={500}
                style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
                <Text
                  testID={`note-row-title-${item.id}`}
                  numberOfLines={1}
                  style={[styles.cardTitle, { color: tokens.textPrimary }]}>
                  {noteDisplayTitle(item)}
                </Text>
                {preview !== '' && (
                  <Text
                    testID={`note-row-preview-${item.id}`}
                    numberOfLines={1}
                    style={[styles.cardPreview, { color: tokens.textSecondary }]}>
                    {preview}
                  </Text>
                )}
                <Text
                  testID={`note-row-time-${item.id}`}
                  style={[styles.cardTime, { color: tokens.textMuted }]}>
                  {updatedAtLabel(item.updatedAt, nowMs, offsetMinutes, clockFormat)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {error === null && items.length === 0 && (
          <Text testID="notes-empty" style={[styles.empty, { color: tokens.textMuted }]}>
            还没有备忘录。点右下角 ＋ 记一条。
          </Text>
        )}
      </ScrollView>

      <UndoBar source={{ undoId: noteUndoId, onUndo: undoDelete, label: '已删除 1 条备忘录' }} />

      <Pressable
        testID="notes-add"
        accessibilityRole="button"
        accessibilityLabel="新增备忘录"
        onPress={() => router.push('/notes/edit')}
        style={[
          styles.fab,
          {
            backgroundColor: group.tint,
            borderColor: tokens.border,
            // 撤销条出现时上移一个条高，避免与「撤销」按钮叠在一起
            bottom: insets.bottom + spacing.xl + (noteUndoId === null ? 0 : 56),
          },
        ]}>
        <Text style={[styles.fabText, { color: group.deep }]}>＋</Text>
      </Pressable>

      <ConfirmDialog
        visible={pendingDelete !== null}
        title="删除这条备忘录？"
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
  topBarSpacer: {
    width: 48,
  },
  content: {
    // 底部留出 FAB（56 + 20 边距）的空白，避免最后一张卡被遮住
    paddingBottom: spacing.xxxl * 3,
    gap: spacing.md,
  },
  error: {
    fontSize: fontSize.md,
  },
  rows: {
    gap: spacing.sm,
  },
  card: {
    minHeight: 72,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    gap: spacing.xs,
  },
  cardTitle: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
  },
  cardPreview: {
    fontSize: fontSize.sm,
  },
  cardTime: {
    fontSize: fontSize.xs,
    alignSelf: 'flex-end',
    fontVariant: ['tabular-nums'],
  },
  empty: {
    fontSize: fontSize.sm,
    lineHeight: 20,
    paddingVertical: spacing.md,
  },
  fab: {
    position: 'absolute',
    right: spacing.xl,
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fabText: {
    fontSize: fontSize.title,
    fontWeight: fontWeight.semibold,
  },
});
