/**
 * 底部滚轮面板的共用外壳与滚轮列（2026-11-24 从 DateTimeWheelSheet 抽出）。
 *
 * 抽出的动机：宝宝档案的出生日期也要用同一套滚轮（年 / 月 / 日）。抽成共用组件后
 * `DateTimeWheelSheet`（日期 / 时 / 分）与 `DateWheelSheet`（年 / 月 / 日）都复用这里的
 * 外壳与列，**不存在第二套滚轮实现**。
 *
 * 视觉规范（docs/DESIGN.md §6.5）：
 * - 半透明遮罩（rgba(0,0,0,0.45)，两套主题共用，不承载文字）+ surface 底面板、
 *   顶部圆角 `radius.xl`；深浅色全部走 token，不引入新色值；
 * - 顶部一行：左「取消」、中标题、右「确定」——「确定」用 `primaryText` 文字色
 *   （**不用** `tokens.primary`：primary 是填充 / 图形色，见 tests/themeRoles.test.ts）；
 * - 滚轮列行高 48dp（≥44dp 热区）、可见 5 行、选中行居中（sunken 底条 + 上下两条
 *   发丝线）；松手吸附到整行（`snapToInterval` + `decelerationRate="fast"`）；
 * - 系统返回键 / 点遮罩 = 取消（`onRequestClose`）。
 *
 * 本文件只负责渲染与手势，索引换算全部在调用方的纯逻辑里。
 * **不新增依赖**（RN 自带 Modal + FlatList）。
 */

import type { ReactNode } from 'react';
import { useRef } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { fontSize, fontWeight, radius, spacing } from '../theme/tokens.ts';
import { useTokens } from '../theme/useTokens.ts';

/** 滚轮行高（≥44dp 热区） */
export const WHEEL_ROW_H = 48;
/** 可见行数（奇数：正中间那行是选中行） */
const VISIBLE_ROWS = 5;
export const WHEEL_H = WHEEL_ROW_H * VISIBLE_ROWS;
/** 上下留白：让第一项 / 最后一项也能滚到正中 */
const PAD_H = (WHEEL_H - WHEEL_ROW_H) / 2;

export interface WheelColProps {
  /** 列内各项文案（索引即取值） */
  labels: string[];
  /** 当前选中项索引 */
  index: number;
  /** 打开面板时定位到的索引（面板每次打开都 remount，见 key） */
  initialIndex: number;
  onIndexChange: (index: number) => void;
  testID: string;
  /** 每行的 testID（冒烟脚本按行定位 / 断言；不传则行上没有 testID） */
  itemTestID?: (index: number) => string;
  flex: number;
  textStyle: StyleProp<TextStyle>;
  /** 选中行的文字色（tokens.textPrimary） */
  selectedColor: string;
  /** 未选中行的文字色（tokens.textSecondary） */
  idleColor: string;
}

/**
 * 单列滚轮：FlatList + snapToInterval，松手吸附到整行。
 *
 * `initialScrollIndex` 定位后，列表挂载瞬间的 onScroll（offset 仍为 0）会误报
 * 索引 0 —— 所以只接受「用户真的开始拖动之后」的 onScroll，挂载阶段的滚动事件
 * 一律忽略（否则打开面板就跳回第一项）。
 */
export function WheelCol({
  labels,
  index,
  initialIndex,
  onIndexChange,
  testID,
  itemTestID,
  flex,
  textStyle,
  selectedColor,
  idleColor,
}: WheelColProps) {
  const maxIndex = Math.max(labels.length - 1, 0);
  const dragged = useRef(false);

  return (
    <FlatList
      testID={testID}
      style={{ flex }}
      data={labels}
      keyExtractor={(_, i) => String(i)}
      showsVerticalScrollIndicator={false}
      snapToInterval={WHEEL_ROW_H}
      snapToAlignment="start"
      decelerationRate="fast"
      initialScrollIndex={Math.min(initialIndex, maxIndex)}
      getItemLayout={(_, i) => ({ length: WHEEL_ROW_H, offset: WHEEL_ROW_H * i, index: i })}
      contentContainerStyle={{ paddingVertical: PAD_H }}
      scrollEventThrottle={16}
      onScrollBeginDrag={() => {
        dragged.current = true;
      }}
      onScroll={(e) => {
        if (!dragged.current) return;
        const raw = Math.round(e.nativeEvent.contentOffset.y / WHEEL_ROW_H);
        const next = Math.min(Math.max(raw, 0), maxIndex);
        if (next !== index) onIndexChange(next);
      }}
      renderItem={({ item, index: i }) => (
        <View testID={itemTestID === undefined ? undefined : itemTestID(i)} style={styles.row}>
          <Text
            numberOfLines={1}
            style={[textStyle, { color: i === index ? selectedColor : idleColor }]}>
            {item}
          </Text>
        </View>
      )}
    />
  );
}

export interface WheelSheetShellProps {
  visible: boolean;
  /** 标题：「开始时间」/「结束时间」/「时间」/「出生日期」 */
  title: string;
  /** 选中值的预览行文案 */
  preview: string;
  /** 「确定」是否禁用（如选了未来时刻） */
  confirmDisabled: boolean;
  /** 禁用原因提示；null 时不渲染提示行 */
  hint: string | null;
  /** 遮罩的无障碍文案（默认「关闭时间面板」） */
  overlayLabel?: string;
  onCancel: () => void;
  onConfirm: () => void;
  /** 滚轮列（WheelCol） */
  children: ReactNode;
}

/**
 * 面板外壳：遮罩 + surface 底面板 + 取消 / 标题 / 确定 + 预览行 + 选中行高亮 + 提示行。
 * testID 与既有冒烟脚本保持一致（wheel-sheet / wheel-overlay / wheel-cancel /
 * wheel-title / wheel-confirm / wheel-preview / wheel-hint）。
 */
export function WheelSheetShell({
  visible,
  title,
  preview,
  confirmDisabled,
  hint,
  overlayLabel = '关闭时间面板',
  onCancel,
  onConfirm,
  children,
}: WheelSheetShellProps) {
  const { tokens } = useTokens();
  const insets = useSafeAreaInsets();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      // Android 系统返回键 = 取消（不关掉整个录入页）
      onRequestClose={onCancel}>
      <View style={styles.root}>
        <Pressable
          testID="wheel-overlay"
          accessibilityRole="button"
          accessibilityLabel={overlayLabel}
          onPress={onCancel}
          style={styles.backdrop}
        />
        <View
          testID="wheel-sheet"
          style={[
            styles.sheet,
            {
              backgroundColor: tokens.surface,
              borderColor: tokens.border,
              paddingBottom: insets.bottom + spacing.md,
            },
          ]}>
          <View style={styles.header}>
            <Pressable
              testID="wheel-cancel"
              accessibilityRole="button"
              hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
              onPress={onCancel}>
              <Text style={[styles.headerText, { color: tokens.textSecondary }]}>取消</Text>
            </Pressable>
            <Text
              testID="wheel-title"
              style={[styles.title, { color: tokens.textPrimary }]}
              numberOfLines={1}>
              {title}
            </Text>
            <Pressable
              testID="wheel-confirm"
              accessibilityRole="button"
              accessibilityState={{ disabled: confirmDisabled }}
              disabled={confirmDisabled}
              hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
              onPress={onConfirm}>
              <Text
                style={[
                  styles.headerText,
                  styles.confirmText,
                  { color: confirmDisabled ? tokens.textMuted : tokens.primaryText },
                ]}>
                确定
              </Text>
            </Pressable>
          </View>

          {/* 预览行：选中值的完整呈现 */}
          <Text testID="wheel-preview" style={[styles.preview, { color: tokens.textSecondary }]}>
            {preview}
          </Text>

          <View style={styles.wheels}>
            {/* 选中行高亮：sunken 底条 + 上下两条发丝线（不拦截触摸） */}
            <View pointerEvents="none" style={styles.highlightWrap}>
              <View style={[styles.highlightLine, { backgroundColor: tokens.border }]} />
              <View style={[styles.highlightBar, { backgroundColor: tokens.sunken }]} />
              <View style={[styles.highlightLine, { backgroundColor: tokens.border }]} />
            </View>

            <View style={styles.cols}>{children}</View>
          </View>

          {hint !== null && (
            <Text testID="wheel-hint" style={[styles.hint, { color: tokens.danger }]}>
              {hint}
            </Text>
          )}
        </View>
      </View>
    </Modal>
  );
}

/** 滚轮列的文字样式（两处面板共用，避免两份字号定义漂移） */
export const wheelTextStyles = StyleSheet.create({
  /** 日期列 / 年列（文字较长，sm） */
  day: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
    fontVariant: ['tabular-nums'],
  },
  /** 数字列（时 / 分 / 月 / 日，lg） */
  digit: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
    fontVariant: ['tabular-nums'],
  },
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    // 半透明遮罩：两套主题共用（不承载文字，不需要对比度守卫）
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  sheet: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  title: {
    flex: 1,
    textAlign: 'center',
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
  },
  headerText: {
    fontSize: fontSize.md,
  },
  confirmText: {
    fontWeight: fontWeight.semibold,
  },
  preview: {
    marginTop: spacing.xs,
    textAlign: 'center',
    fontSize: fontSize.sm,
    fontVariant: ['tabular-nums'],
  },
  wheels: {
    height: WHEEL_H,
    marginTop: spacing.xs,
    justifyContent: 'center',
  },
  highlightWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: PAD_H,
    height: WHEEL_ROW_H,
    justifyContent: 'space-between',
  },
  highlightLine: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: spacing.xs,
  },
  highlightBar: {
    flex: 1,
    marginHorizontal: spacing.xs,
    borderRadius: radius.md,
  },
  cols: {
    flexDirection: 'row',
    height: WHEEL_H,
  },
  row: {
    height: WHEEL_ROW_H,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  hint: {
    marginTop: spacing.xs,
    textAlign: 'center',
    fontSize: fontSize.sm,
  },
});
