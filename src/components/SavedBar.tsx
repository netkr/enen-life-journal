/**
 * 「已记录 {项目名} {关键值}」提示条（2026-11-23：录完立刻能改）。
 *
 * 新增记录保存成功、回到首页后出现在底部导航栏上方，带「修改」「撤销」两个按钮，
 * 5 秒后自动消失（计时器在 store，模块级，不进渲染状态）。
 *
 * 不遮挡下层：外层容器 pointerEvents="box-none"，只有这条提示条本身接收触摸，
 * 背景区域不拦截首页的点击（冒烟脚本大量按 dump 坐标 tap，不能被浮层吞掉）。
 * 「撤销」= softDeleteRecord + 刷新（store.undoLastSaved，绝不 DELETE）。
 */

import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useAppStore } from '../store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../theme/tokens.ts';
import { useTokens } from '../theme/useTokens.ts';

export function SavedBar() {
  const { tokens } = useTokens();
  const saved = useAppStore((s) => s.savedBanner);
  const dismiss = useAppStore((s) => s.dismissSavedBanner);
  const undo = useAppStore((s) => s.undoLastSaved);

  if (saved === null) return null;

  return (
    <View pointerEvents="box-none" style={styles.wrap}>
      <View
        testID="saved-bar"
        pointerEvents="box-none"
        style={[styles.bar, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
        <Text
          testID="saved-bar-text"
          numberOfLines={2}
          style={[styles.text, { color: tokens.textPrimary }]}>
          {`已记录 ${saved.typeName}${saved.valueText === '' ? '' : ` ${saved.valueText}`}`}
        </Text>
        <Pressable
          testID="saved-edit"
          onPress={() => {
            router.push(`/record/${saved.typeId}?recordId=${saved.recordId}`);
            dismiss();
          }}
          hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
          style={[styles.btn, { borderColor: tokens.border }]}>
          <Text style={[styles.btnText, { color: tokens.primaryText }]}>修改</Text>
        </Pressable>
        <Pressable
          testID="saved-undo"
          onPress={undo}
          hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
          style={[styles.btn, { borderColor: tokens.border }]}>
          <Text style={[styles.btnText, { color: tokens.danger }]}>撤销</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    // 需要盖在滚动内容之上（同免责横幅的层级策略，不加阴影）
    elevation: 6,
  },
  text: {
    flex: 1,
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
  btn: {
    minHeight: 44,
    minWidth: 56,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  btnText: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
});
