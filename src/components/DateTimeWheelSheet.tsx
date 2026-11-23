/**
 * 底部滚轮时间面板（2026-11-23：用户反馈「添加时间的设计太不科学，应该是内置的
 * 日期 / 时间选择器」）。
 *
 * 动机：旧实现点「今天 21:54」会依次弹出系统日期弹窗与系统时钟（两步、配色是系统
 * 青绿，与 App 不搭），旁边还有 -5 / -10 / -15 分钟快捷按钮、结束时间靠 HH:MM
 * 手输框——三套交互并存。改成一次点开、三列滚轮（日期 / 时 / 分）一次选完。
 *
 * 视觉规范（docs/DESIGN.md §6.5）：遮罩 / 圆角面板 / 取消-标题-确定 / 48dp 行高 /
 * sunken 选中行 / 松手吸附全部由 `WheelSheet`（共用外壳 + 滚轮列）提供，
 * 与宝宝档案的「出生日期」面板（DateWheelSheet）共用同一份实现；
 * 本文件只做「日期 / 时 / 分」三列的状态与未来判定。
 *
 * - 开始时间 / 瞬时记录：选中时刻晚于现在时禁用「确定」并给出提示（口径与
 *   `src/logic/recordTime.ts` 的 FUTURE_TOLERANCE_MS 一致）；结束时间不判未来
 *   （半夜补记「22:30 → 次日 06:10」是正常用法，见 recordTime.ts 注释）。
 *
 * 全部索引 ↔ 时间戳换算在纯逻辑 `src/logic/wheelPicker.ts`（配单测与负例）。
 * **不新增依赖**（RN 自带 Modal + FlatList）。
 */

import { useMemo, useState } from 'react';

import {
  buildWheelDays,
  composeWheelMs,
  isFutureWheelPick,
  wheelClockLabel,
  wheelDayLabel,
  wheelSelectionFor,
  type WheelSelection,
} from '../logic/wheelPicker.ts';
import { useTokens } from '../theme/useTokens.ts';
import { WheelCol, WheelSheetShell, wheelTextStyles } from './WheelSheet.tsx';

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
    <WheelSheetShell
      visible={visible}
      title={title}
      preview={`${wheelDayLabel(selectedDay?.dayStartMs ?? nowMs, nowMs, offsetMinutes)} ${wheelClockLabel(
        selectedMs,
        clockFormat,
        offsetMinutes,
      )}`}
      confirmDisabled={future}
      hint={future ? '不能选未来的时间，请往回拨' : null}
      onCancel={onCancel}
      onConfirm={() => onConfirm(selectedMs)}>
      <WheelCol
        key={`day-${openSeq}`}
        testID="wheel-col-day"
        flex={1.6}
        labels={days.map((d) => d.label)}
        index={dayIndex}
        initialIndex={opened.dayIndex}
        onIndexChange={(i) => setSel((prev) => ({ ...prev, dayIndex: i }))}
        textStyle={wheelTextStyles.day}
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
        textStyle={wheelTextStyles.digit}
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
        textStyle={wheelTextStyles.digit}
        selectedColor={tokens.textPrimary}
        idleColor={tokens.textSecondary}
      />
    </WheelSheetShell>
  );
}
