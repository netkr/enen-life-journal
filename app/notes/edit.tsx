/**
 * 备忘录新增 / 编辑页（2026-11-25，备忘 → 备忘录）。
 *
 * - 标题单行（上限 50）、正文多行（上限 5000），长度上限与校验口径以纯逻辑
 *   `src/logic/note.ts` 为唯一权威（两者不能都空；按码点计数），失败时页面内
 *   显示错误文案，不写库；
 * - 编辑模式的初始值从库读一次；**id 已不存在（已被删）时显示错误态**而不是
 *   崩溃或静默变成新增；读取本身抛错（数据库故障）时显示具体错误，**不伪装成
 *   「已不存在」**；
 * - 保存：insertNote / updateNote（update 会刷新 updated_at）→ 返回列表；
 * - 删除：自绘 ConfirmDialog（红色「删除」）+ 软删（store.deleteNote，5 秒撤销），
 *   撤销条在列表页（与倒数日编辑页同一套交互，绝不 DELETE）；
 * - 键盘弹出时输入区与保存按钮不被遮住：iOS 与 Android 都用 KeyboardAvoidingView 的
 *   padding，键盘高度由 RN 的 keyboardDidShow 上报的键盘顶部位置算出。本项目
 *   targetSdk 36 + edge-to-edge 下 adjustResize 不再缩小窗口，所以 Android 不能
 *   依赖窗口 resize，否则底部按钮会被键盘盖住。收缩后的剩余高度交给可滚动内容：
 *   正文框撑满、保存按钮可滚动到键盘上方。
 *
 * 只使用既有 token，不引入新色值。
 */

import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ConfirmDialog } from '../../src/components/ConfirmDialog.tsx';
import { getDb } from '../../src/db/expoAdapter.ts';
import { getNote, insertNote, updateNote } from '../../src/db/queries.ts';
import type { NoteRow } from '../../src/db/types.ts';
import { NOTE_BODY_MAX, NOTE_TITLE_MAX, validateNoteInput } from '../../src/logic/note.ts';
import { useAppStore } from '../../src/store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../../src/theme/tokens.ts';
import { useTokens } from '../../src/theme/useTokens.ts';

/** 新建备忘录的 id：时间戳 + 随机段（本地单机，与记录 / 倒数日 id 同一策略） */
function newNoteId(): string {
  return `note-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function NoteEditScreen() {
  const { tokens } = useTokens();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id?: string }>();
  const editingId = typeof params.id === 'string' && params.id.length > 0 ? params.id : null;

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 删除走 store 的软删动作（与列表页长按删除同一套）：退回列表页后 5 秒内可撤销。
  const deleteNote = useAppStore((s) => s.deleteNote);

  // 编辑模式的初始值：从库读一次。
  // - 正常返回 null（已被删 / 脏 id）→ notFound 错误态，不白屏也不崩溃；
  // - 抛错（数据库故障）→ 单独记下错误信息，**不能**当成「已不存在」糊弄过去。
  const loaded = useMemo<{ row: NoteRow | null; loadError: string | null }>(() => {
    if (editingId === null) return { row: null, loadError: null };
    try {
      return { row: getNote(getDb(), editingId), loadError: null };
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
  const [body, setBody] = useState(existing?.body ?? '');

  const goBack = () => {
    if (router.canDismiss()) router.back();
    else router.replace('/notes');
  };

  const onSave = () => {
    // 已被删 / 读库失败的条目不允许保存（错误态已经上屏，这里再兜一层）
    if (loadBlocked) return;
    const result = validateNoteInput({ title, body });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    try {
      if (editingId === null) {
        insertNote(getDb(), { id: newNoteId(), title: result.title, body: result.body });
      } else {
        updateNote(getDb(), editingId, { title: result.title, body: result.body });
      }
      goBack();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const onDelete = () => {
    setConfirmDelete(false);
    if (editingId === null) return;
    deleteNote(editingId);
    goBack();
  };

  return (
    <KeyboardAvoidingView
      testID="note-edit-screen"
      behavior="padding"
      style={[
        styles.container,
        { backgroundColor: tokens.bg, paddingTop: insets.top + spacing.md },
      ]}>
      <View style={styles.topBar}>
        <Pressable
          testID="note-edit-back"
          accessibilityRole="button"
          onPress={goBack}
          hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}>
          <Text style={[styles.backText, { color: tokens.primaryText }]}>‹ 返回</Text>
        </Pressable>
        <Text testID="note-edit-title" style={[styles.title, { color: tokens.textPrimary }]}>
          {editingId === null ? '新增备忘录' : '编辑备忘录'}
        </Text>
        <View style={styles.topBarSpacer} />
      </View>

      {loadBlocked ? (
        <View style={styles.missing}>
          <Text testID="note-error" style={[styles.error, { color: tokens.danger }]}>
            {loadError !== null
              ? `读取备忘录失败：${loadError}`
              : '这条备忘录已不存在，可能已被删除。'}
          </Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <TextInput
            testID="note-title-input"
            value={title}
            onChangeText={setTitle}
            placeholder="标题（可不填）"
            placeholderTextColor={tokens.textMuted}
            maxLength={NOTE_TITLE_MAX}
            style={[
              styles.titleInput,
              { backgroundColor: tokens.surface, borderColor: tokens.border, color: tokens.textPrimary },
            ]}
          />

          <TextInput
            testID="note-body-input"
            value={body}
            onChangeText={setBody}
            placeholder="写点什么…"
            placeholderTextColor={tokens.textMuted}
            maxLength={NOTE_BODY_MAX}
            multiline
            textAlignVertical="top"
            style={[
              styles.bodyInput,
              { backgroundColor: tokens.surface, borderColor: tokens.border, color: tokens.textPrimary },
            ]}
          />

          {error !== null && (
            <Text testID="note-error" style={[styles.error, { color: tokens.danger }]}>
              {error}
            </Text>
          )}

          <Pressable
            testID="note-save"
            accessibilityRole="button"
            onPress={onSave}
            style={[styles.saveBtn, { backgroundColor: tokens.primary }]}>
            <Text style={[styles.saveText, { color: tokens.onPrimary }]}>保存</Text>
          </Pressable>

          {editingId !== null && (
            <Pressable
              testID="note-delete"
              accessibilityRole="button"
              onPress={() => setConfirmDelete(true)}
              style={styles.deleteBtn}>
              <Text style={[styles.deleteText, { color: tokens.danger }]}>删除这条备忘录</Text>
            </Pressable>
          )}
        </ScrollView>
      )}

      <ConfirmDialog
        visible={confirmDelete}
        title="删除这条备忘录？"
        message="删除后 5 秒内可以撤销。"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={onDelete}
      />
    </KeyboardAvoidingView>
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
    flexGrow: 1,
    paddingBottom: spacing.xxl,
    gap: spacing.sm,
  },
  titleInput: {
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: fontSize.lg,
  },
  bodyInput: {
    flexGrow: 1,
    minHeight: 200,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: fontSize.lg,
    lineHeight: fontSize.lg + 8,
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
