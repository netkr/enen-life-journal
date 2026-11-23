/**
 * 软删撤销条（2026-11-23 抽出：时间轴与单项目记录列表共用一套）。
 *
 * 逻辑全部在 store 里（deleteRecord 置 undoId 并开 5 秒窗口，undoDelete 恢复
 * is_deleted = 0 + 重读）——本组件只负责渲染，不复制任何软删 / 撤销逻辑。
 * testID（undo-bar / undo-button）保持与时间轴原实现一致，冒烟脚本不受影响。
 */

import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useAppStore } from '../store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../theme/tokens.ts';
import { useTokens } from '../theme/useTokens.ts';

export function UndoBar({ onUndone }: { onUndone?: () => void }) {
  const { tokens } = useTokens();
  const undoId = useAppStore((s) => s.undoId);
  const undoDelete = useAppStore((s) => s.undoDelete);

  if (undoId === null) return null;

  return (
    <View
      testID="undo-bar"
      style={[styles.undoBar, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
      <Text style={[styles.undoText, { color: tokens.textPrimary }]}>已删除 1 条记录</Text>
      <Pressable
        testID="undo-button"
        onPress={() => {
          undoDelete();
          onUndone?.();
        }}
        style={[styles.undoBtn, { backgroundColor: tokens.primary }]}>
        <Text style={[styles.undoBtnText, { color: tokens.onPrimary }]}>撤销</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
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
});
