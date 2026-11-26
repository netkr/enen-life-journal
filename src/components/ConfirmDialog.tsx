/**
 * 删除类确认弹窗（2026-11-23：Android 系统 Alert 无法给按钮上色）。
 *
 * 背景：`Alert.alert` 的 `style: 'destructive'` 只对 iOS 生效，Android 上「删除」
 * 按钮和「取消」长得一模一样（同为系统默认色），危险操作没有视觉区分。这里用
 * RN 自带 `Modal` 自绘一个确认框（不新增依赖、不引入 UI 库）。
 *
 * 视觉规范（docs/DESIGN.md §6.8）：
 * - 半透明遮罩（rgba(0,0,0,0.45)，两套主题共用）+ surface 底卡片 + `radius.xl` 圆角；
 * - 标题 18px bold `textPrimary`，说明 14px `textSecondary`；
 * - 「取消」= 幽灵按钮（透明底 + 发丝边框 + `textPrimary` 文字）；
 * - 「删除」= `danger` 文字 + `danger` 发丝描边（**不用** `tokens.primary`：
 *   primary 是填充 / 图形色，文字语义一律 danger）；
 * - 两个按钮最小高 48dp（Android 推荐热区），等宽平分；
 * - 系统返回键 = 取消（`onRequestClose`）。
 *
 * 冒烟兼容：`scripts/smoke-android.sh` 按 `text="删除这条记录？"` / `text="删除"` /
 * `text="取消"` 定位，所以标题 / 按钮文案必须与调用方原文一致；按钮另有
 * testID `confirm-ok` / `confirm-cancel`。
 *
 * 2026-11-26 新增可选 `variant`（'danger' | 'primary'，默认 'danger'）：
 * 恢复备份的确认框不是危险操作，用 'primary'（主色填充 + onPrimary 文字，
 * 见 src/theme/confirmVariant.ts）；不传时与既有删除确认逐字节一致。
 */

import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { confirmButtonColors, type ConfirmVariant } from '../theme/confirmVariant.ts';
import { fontSize, fontWeight, radius, spacing } from '../theme/tokens.ts';
import { useTokens } from '../theme/useTokens.ts';

export interface ConfirmDialogProps {
  /** 是否显示（false 时不渲染任何节点，也不拦截触摸） */
  visible: boolean;
  /** 标题，例如「删除这条记录？」 */
  title: string;
  /** 说明文案（可空：空串时不渲染说明行） */
  message?: string;
  /** 确认按钮文字，默认「删除」 */
  confirmText?: string;
  /** 确认按钮语义配色，默认 'danger'（删除类）；非危险确认用 'primary' */
  variant?: ConfirmVariant;
  /** 点取消 / 返回键 / 点遮罩外 */
  onCancel: () => void;
  /** 点确认按钮 */
  onConfirm: () => void;
}

export function ConfirmDialog({
  visible,
  title,
  message,
  confirmText = '删除',
  variant = 'danger',
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const { tokens } = useTokens();
  const okColors = confirmButtonColors(tokens, variant);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      // Android 系统返回键 = 取消（不关掉整个页面）
      onRequestClose={onCancel}>
      <View testID="confirm-dialog" style={styles.overlay}>
        <View
          style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <Text testID="confirm-title" style={[styles.title, { color: tokens.textPrimary }]}>
            {title}
          </Text>
          {message !== undefined && message !== '' && (
            <Text testID="confirm-message" style={[styles.message, { color: tokens.textSecondary }]}>
              {message}
            </Text>
          )}
          <View style={styles.actions}>
            <Pressable
              testID="confirm-cancel"
              accessibilityRole="button"
              onPress={onCancel}
              style={[styles.button, { backgroundColor: 'transparent', borderColor: tokens.border }]}>
              <Text style={[styles.buttonText, { color: tokens.textPrimary }]}>取消</Text>
            </Pressable>
            <Pressable
              testID="confirm-ok"
              accessibilityRole="button"
              onPress={onConfirm}
              style={[
                styles.button,
                {
                  backgroundColor: okColors.backgroundColor,
                  borderColor: okColors.borderColor,
                },
              ]}>
              <Text style={[styles.buttonText, { color: okColors.textColor }]}>{confirmText}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    // 半透明遮罩：两套主题共用（不承载文字，不需要对比度守卫）
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xxl,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    paddingTop: spacing.xl,
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.lg,
    gap: spacing.sm,
  },
  title: {
    fontSize: fontSize.xl,
    fontWeight: fontWeight.bold,
  },
  message: {
    fontSize: fontSize.md,
    lineHeight: fontSize.md + 6,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.md,
    marginTop: spacing.md,
  },
  button: {
    flex: 1,
    minHeight: 48,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  buttonText: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
  },
});
