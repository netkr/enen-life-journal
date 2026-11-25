/**
 * 出生日期滚轮面板（2026-11-24：宝宝档案不再手填 YYYY-MM-DD）。
 *
 * 外壳与滚轮列复用 `WheelSheet`（与录入表单的时间面板是同一份实现：遮罩、圆角、
 * 取消 / 确定、48dp 行高、sunken 选中行、松手吸附、深浅色全部一致）。
 * 本文件只做「年 / 月 / 日」三列的状态；全部规则在纯逻辑
 * `src/logic/birthdayWheel.ts`（配单测与负例）：
 *  - 年份列默认 = 今年往前 10 年到今年；传 `yearRange` 可换成任意区间
 *    （倒数日编辑器：往前 10 年 → 往后 10 年，未来日期合法）；
 *  - 日列随年月变化（闰年 2 月 29、平年 28、小月 30），换月 / 换年后原来选的日
 *    超出新月天数时收敛到月末；
 *  - 默认定位：已有日期 → 日期；没有 → 今天；
 *  - 选中日期晚于今天且未开 `allowFuture` → 禁用「确定」并提示（口径同记录表单）；
 *  - 确认后由 composeBirthday 输出 'YYYY-MM-DD'，数据层与备份契约不变。
 */

import { useMemo, useState } from 'react';

import {
  birthdayDayLabel,
  birthdayLabel,
  birthdayMonthLabel,
  birthdaySelectionFor,
  birthdayYearLabel,
  buildBirthdayYears,
  buildBirthdayDays,
  buildYearsInRange,
  clampBirthdayDay,
  composeBirthday,
  isFutureBirthday,
  type BirthdaySelection,
  type BirthdayYearRange,
} from '../logic/birthdayWheel.ts';
import { useTokens } from '../theme/useTokens.ts';
import { WheelCol, WheelSheetShell, wheelTextStyles } from './WheelSheet.tsx';

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

export interface DateWheelSheetProps {
  visible: boolean;
  /** 标题（「出生日期」/「目标日期」） */
  title: string;
  /** 打开面板时的初始日期；null / 空串 / 脏数据 → 定位到今天 */
  initialDate: string | null;
  /** 「现在」（页面侧取一次，用于年份范围与未来判定） */
  nowMs: number;
  /** 相对 UTC 的偏移分钟数（+08:00 → 480） */
  offsetMinutes: number;
  /**
   * 可选年份区间（含两端）。不传 = 出生日期的「今年往回 10 年 → 今年」；
   * 倒数日编辑器传「今年往回 10 年 → 往后 10 年」，并配 allowFuture。
   */
  yearRange?: BirthdayYearRange;
  /** 允许选未来日期（默认 false：未来日期禁用「确定」并给出提示） */
  allowFuture?: boolean;
  onCancel: () => void;
  /** 确认：返回 'YYYY-MM-DD' */
  onConfirm: (date: string) => void;
}

export function DateWheelSheet({
  visible,
  title,
  initialDate,
  nowMs,
  offsetMinutes,
  yearRange,
  allowFuture = false,
  onCancel,
  onConfirm,
}: DateWheelSheetProps) {
  const { tokens } = useTokens();

  // 年份列：默认今年往前 10 年 → 今年；传了 yearRange 则用传入区间（升序）
  const years = useMemo(
    () =>
      yearRange === undefined
        ? buildBirthdayYears(nowMs, offsetMinutes)
        : buildYearsInRange(yearRange.minYear, yearRange.maxYear),
    [nowMs, offsetMinutes, yearRange],
  );

  // 每次打开都重新定位：opened 进各列 FlatList 的 key → remount 到新位置
  const [openSeq, setOpenSeq] = useState(0);
  const [opened, setOpened] = useState<BirthdaySelection>(() =>
    birthdaySelectionFor(initialDate, nowMs, offsetMinutes, yearRange),
  );
  const [sel, setSel] = useState<BirthdaySelection>(opened);
  const [lastVisible, setLastVisible] = useState(visible);

  if (visible !== lastVisible) {
    setLastVisible(visible);
    if (visible) {
      const next = birthdaySelectionFor(initialDate, nowMs, offsetMinutes, yearRange);
      setOpened(next);
      setSel(next);
      setOpenSeq((n) => n + 1);
    }
  }

  // 年份列索引（年份范围由纯函数保证包含 sel.year）
  const yearIndex = Math.min(Math.max(years.indexOf(sel.year), 0), Math.max(years.length - 1, 0));
  const days = useMemo(() => buildBirthdayDays(sel.year, sel.month), [sel.year, sel.month]);
  const dayIndex = Math.min(Math.max(sel.day - 1, 0), Math.max(days.length - 1, 0));
  const future = allowFuture ? false : isFutureBirthday(sel, nowMs, offsetMinutes);

  return (
    <WheelSheetShell
      visible={visible}
      title={title}
      preview={birthdayLabel(sel)}
      confirmDisabled={future}
      hint={future ? '不能选未来的日期，请往回拨' : null}
      overlayLabel="关闭日期面板"
      onCancel={onCancel}
      onConfirm={() => onConfirm(composeBirthday(sel))}>
      <WheelCol
        key={`year-${openSeq}`}
        testID="wheel-year"
        itemTestID={(i) => `wheel-year-${years[i]}`}
        flex={1.1}
        labels={years.map(birthdayYearLabel)}
        index={yearIndex}
        initialIndex={Math.max(years.indexOf(opened.year), 0)}
        onIndexChange={(i) => {
          const year = years[i] ?? sel.year;
          // 换年可能让 2 月 29 日变成不存在的日期 → 日收敛到该月月末
          setSel({ year, month: sel.month, day: clampBirthdayDay(year, sel.month, sel.day) });
        }}
        textStyle={wheelTextStyles.day}
        selectedColor={tokens.textPrimary}
        idleColor={tokens.textSecondary}
      />
      <WheelCol
        key={`month-${openSeq}`}
        testID="wheel-month"
        itemTestID={(i) => `wheel-month-${MONTHS[i]}`}
        flex={0.8}
        labels={MONTHS.map(birthdayMonthLabel)}
        index={sel.month - 1}
        initialIndex={opened.month - 1}
        onIndexChange={(i) => {
          const month = MONTHS[i] ?? sel.month;
          // 换月后原来选的日超出新月份的天数 → 收敛到月末（3.31 → 2 月 28/29）
          setSel({ year: sel.year, month, day: clampBirthdayDay(sel.year, month, sel.day) });
        }}
        textStyle={wheelTextStyles.digit}
        selectedColor={tokens.textPrimary}
        idleColor={tokens.textSecondary}
      />
      <WheelCol
        // 日列长度随年月变化：换年月后 remount，让列表直接停在收敛后的日上
        key={`day-${openSeq}-${sel.year}-${sel.month}`}
        testID="wheel-day"
        itemTestID={(i) => `wheel-day-${days[i]}`}
        flex={0.8}
        labels={days.map(birthdayDayLabel)}
        index={dayIndex}
        initialIndex={dayIndex}
        onIndexChange={(i) => setSel({ ...sel, day: days[i] ?? sel.day })}
        textStyle={wheelTextStyles.digit}
        selectedColor={tokens.textPrimary}
        idleColor={tokens.textSecondary}
      />
    </WheelSheetShell>
  );
}
