/**
 * 底部滚轮时间面板（2026-11-23：用户反馈「添加时间的设计太不科学，应该是内置的
 * 日期 / 时间选择器」）。
 *
 * 动机：旧实现点「今天 21:54」会依次弹出系统日期弹窗与系统时钟（两步、配色是系统
 * 青绿，与 App 不搭），旁边还有 -5 / -10 / -15 分钟快捷按钮、结束时间靠 HH:MM
 * 手输框——三套交互并存。改成一次点开、三列滚轮（日期 / 时 / 分）一次选完。
 *
 * 视觉规范（docs/DESIGN.md §6.5）：
 * - 半透明遮罩（rgba(0,0,0,0.45)，两套主题共用，不承载文字）+ surface 底面板、
 *   顶部圆角 `radius.xl`；深浅色全部走 token，不引入新色值；
 * - 顶部一行：左「取消」、中标题、右「确定」——「确定」用 `primaryText` 文字色
 *   （**不用** `tokens.primary`：primary 是填充 / 图形色，见 tests/themeRoles.test.ts）；
 * - 三列滚轮：日期（今天 / 昨天 / M月D日 周X，跨年带年份）/ 时 00–23 / 分 00–59，
 *   行高 48dp（≥44dp 热区）、选中行居中（sunken 底条 + 上下两条发丝线）；
 * - 松手吸附到整行（`snapToInterval` + `decelerationRate="fast"`）；
 * - 开始时间 / 瞬时记录：选中时刻晚于现在时禁用「确定」并给出提示（口径与
 *   `src/logic/recordTime.ts` 的 FUTURE_TOLERANCE_MS 一致）；结束时间不判未来
 *   （半夜补记「22:30 → 次日 06:10」是正常用法，见 recordTime.ts 注释）；
 * - 系统返回键 / 点遮罩 = 取消（`onRequestClose`）。
 *
 * 全部索引 ↔ 时间戳换算在纯逻辑 `src/logic/wheelPicker.ts`（配单测与负例），
 * 本组件只负责渲染与手势。**不新增依赖**（RN 自带 Modal + FlatList）。
 */

import { useMemo, useRef, useState } from 'react';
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

import {
  buildWheelDays,
  composeWheelMs,
  isFutureWheelPick,
  wheelClockLabel,
  wheelDayLabel,
  wheelSelectionFor,
  type WheelSelection,
} from '../logic/wheelPicker.ts';
import { fontSize, fontWeight, radius, spacing } from '../theme/tokens.ts';
import { useTokens } from '../theme/useTokens.ts';

/** 滚轮行高（≥44dp 热区） */
const ROW_H = 48;
/** 可见行数（奇数：正中间那行是选中行） */
const VISIBLE_ROWS = 5;
const WHEEL_H = ROW_H * VISIBLE_ROWS;
/** 上下留白：让第一项 / 最后一项也能滚到正中 */
const PAD_H = (WHEEL_H - ROW_H) / 2;

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));

export interface DateTimeWheelSheetProps {
  visible: boolean;
  /** 标题：「开始时间」/「结束时间」/「时间」 */
  title: string;
  /** 打开面板时的初始时刻（毫秒） */
  initialMs: number;
  /** 「现在」（打开表单时取一次，用于未来判定与日期文案） */
  nowMs: number;
  /** 相对 UTC 的偏移分钟数（+08:00 → 480） */
  offsetMinutes: number;
  /** 日期列下界（本地日零点）：宝宝生日当天，或「今天往前 2 年」 */
  minDayStartMs: number;
  clockFormat: '12' | '24';
  /** 选中时刻晚于现在时是否禁用「确定」（开始时间 true，结束时间 false） */
  forbidFuture: boolean;
  onCancel: () => void;
  onConfirm: (ms: number) => void;
}

interface WheelColProps {
  /** 列内各项文案（索引即取值） */
  labels: string[];
  /** 当前选中项索引 */
  index: number;
  /** 打开面板时定位到的索引（面板每次打开都 remount，见 key） */
  initialIndex: number;
  onIndexChange: (index: number) => void;
  testID: string;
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
 * 一律忽略（否则打开面板就跳回今天 00:00）。
 */
function WheelCol({
  labels,
  index,
  initialIndex,
  onIndexChange,
  testID,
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
      snapToInterval={ROW_H}
      snapToAlignment="start"
      decelerationRate="fast"
      initialScrollIndex={Math.min(initialIndex, maxIndex)}
      getItemLayout={(_, i) => ({ length: ROW_H, offset: ROW_H * i, index: i })}
      contentContainerStyle={{ paddingVertical: PAD_H }}
      scrollEventThrottle={16}
      onScrollBeginDrag={() => {
        dragged.current = true;
      }}
      onScroll={(e) => {
        if (!dragged.current) return;
        const raw = Math.round(e.nativeEvent.contentOffset.y / ROW_H);
        const next = Math.min(Math.max(raw, 0), maxIndex);
        if (next !== index) onIndexChange(next);
      }}
      renderItem={({ item, index: i }) => (
        <View style={styles.row}>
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

export function DateTimeWheelSheet({
  visible,
  title,
  initialMs,
  nowMs,
  offsetMinutes,
  minDayStartMs,
  clockFormat,
  forbidFuture,
  onCancel,
  onConfirm,
}: DateTimeWheelSheetProps) {
  const { tokens } = useTokens();
  const insets = useSafeAreaInsets();

  // 日期列：下界 → 今天（升序，最后一项是今天）
  const days = useMemo(
    () => buildWheelDays({ nowMs, offsetMinutes, minDayStartMs }),
    [nowMs, offsetMinutes, minDayStartMs],
  );

  // 每次打开都重新定位：opened 同时进各列 FlatList 的 key → remount 到新位置
  const [openSeq, setOpenSeq] = useState(0);
  const [opened, setOpened] = useState<WheelSelection>(() =>
    wheelSelectionFor(initialMs, days, offsetMinutes),
  );
  const [sel, setSel] = useState<WheelSelection>(opened);
  const [lastVisible, setLastVisible] = useState(visible);

  // visible false → true：按 initialMs 重新定位（重复打开同一时刻也正确）
  if (visible !== lastVisible) {
    setLastVisible(visible);
    if (visible) {
      const next = wheelSelectionFor(initialMs, days, offsetMinutes);
      setOpened(next);
      setSel(next);
      setOpenSeq((n) => n + 1);
    }
  }

  const dayIndex = Math.min(sel.dayIndex, Math.max(days.length - 1, 0));
  const selectedDay = days[dayIndex];
  const selectedMs = composeWheelMs(selectedDay?.dayStartMs ?? nowMs, sel.hourIndex, sel.minuteIndex);
  const future = forbidFuture && isFutureWheelPick(selectedMs, nowMs);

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
          accessibilityLabel="关闭时间面板"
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
              accessibilityState={{ disabled: future }}
              disabled={future}
              hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
              onPress={() => onConfirm(selectedMs)}>
              <Text
                style={[
                  styles.headerText,
                  styles.confirmText,
                  { color: future ? tokens.textMuted : tokens.primaryText },
                ]}>
                确定
              </Text>
            </Pressable>
          </View>

          {/* 预览行：选中的完整时刻（钟点跟随 12 / 24 小时制设置） */}
          <Text testID="wheel-preview" style={[styles.preview, { color: tokens.textSecondary }]}>
            {`${wheelDayLabel(selectedDay?.dayStartMs ?? nowMs, nowMs, offsetMinutes)} ${wheelClockLabel(
              selectedMs,
              clockFormat,
              offsetMinutes,
            )}`}
          </Text>

          <View style={styles.wheels}>
            {/* 选中行高亮：sunken 底条 + 上下两条发丝线（不拦截触摸） */}
            <View pointerEvents="none" style={styles.highlightWrap}>
              <View style={[styles.highlightLine, { backgroundColor: tokens.border }]} />
              <View style={[styles.highlightBar, { backgroundColor: tokens.sunken }]} />
              <View style={[styles.highlightLine, { backgroundColor: tokens.border }]} />
            </View>

            <View style={styles.cols}>
              <WheelCol
                key={`day-${openSeq}`}
                testID="wheel-col-day"
                flex={1.6}
                labels={days.map((d) => d.label)}
                index={dayIndex}
                initialIndex={opened.dayIndex}
                onIndexChange={(i) => setSel((prev) => ({ ...prev, dayIndex: i }))}
                textStyle={styles.dayText}
                selectedColor={tokens.textPrimary}
                idleColor={tokens.textSecondary}
              />
              <WheelCol
                key={`hour-${openSeq}`}
                testID="wheel-col-hour"
                flex={0.8}
                labels={HOURS}
                index={sel.hourIndex}
                initialIndex={opened.hourIndex}
                onIndexChange={(i) => setSel((prev) => ({ ...prev, hourIndex: i }))}
                textStyle={styles.digitText}
                selectedColor={tokens.textPrimary}
                idleColor={tokens.textSecondary}
              />
              <WheelCol
                key={`minute-${openSeq}`}
                testID="wheel-col-minute"
                flex={0.8}
                labels={MINUTES}
                index={sel.minuteIndex}
                initialIndex={opened.minuteIndex}
                onIndexChange={(i) => setSel((prev) => ({ ...prev, minuteIndex: i }))}
                textStyle={styles.digitText}
                selectedColor={tokens.textPrimary}
                idleColor={tokens.textSecondary}
              />
            </View>
          </View>

          {future && (
            <Text testID="wheel-hint" style={[styles.hint, { color: tokens.danger }]}>
              不能选未来的时间，请往回拨
            </Text>
          )}
        </View>
      </View>
    </Modal>
  );
}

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
    height: ROW_H,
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
    height: ROW_H,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  dayText: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
    fontVariant: ['tabular-nums'],
  },
  digitText: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
    fontVariant: ['tabular-nums'],
  },
  hint: {
    marginTop: spacing.xs,
    textAlign: 'center',
    fontSize: fontSize.sm,
  },
});
