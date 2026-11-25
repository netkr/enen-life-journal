/**
 * 软删撤销条（2026-11-23 抽出：时间轴与单项目记录列表共用一套）。
 *
 * 逻辑全部在 store 里（deleteRecord 置 undoId 并开 5 秒窗口，undoDelete 恢复
 * is_deleted = 0 + 重读）——本组件只负责渲染，不复制任何软删 / 撤销逻辑。
 * testID（undo-bar / undo-button）保持与时间轴原实现一致，冒烟脚本不受影响。
 *
 * 2026-11-24：倒数日页的删除撤销复用本组件（传入 `source` 走页面自己的
 * undoId / onUndo），视图与 testID 完全一致，不出现第二套撤销条。
 */

import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useAppStore } from '../store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../theme/tokens.ts';
import { useTokens } from '../theme/useTokens.ts';

export interface UndoBarProps {
  onUndone?: () => void;
  /**
   * 覆盖撤销来源：不传 = store 里的记录软删（时间轴 / 单项目列表）。
   * 传了就完全以它为准（倒数日页的软删撤销）。
   */
  source?: { undoId: string | null; onUndo: () => void; label?: string };
}

export function UndoBar({ onUndone, source }: UndoBarProps) {
  const { tokens } = useTokens();
  const storeUndoId = useAppStore((s) => s.undoId);
  const storeUndoDelete = useAppStore((s) => s.undoDelete);

  const undoId = source === undefined ? storeUndoId : source.undoId;
  const undo = () => {
    if (source === undefined) storeUndoDelete();
    else source.onUndo();
  };
  const label = source?.label ?? '已删除 1 条记录';

  if (undoId === null) return null;

  return (
    <View
      testID="undo-bar"
      style={[styles.undoBar, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
      <Text style={[styles.undoText, { color: tokens.textPrimary }]}>{label}</Text>
      <Pressable
        testID="undo-button"
        onPress={() => {
          undo();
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
