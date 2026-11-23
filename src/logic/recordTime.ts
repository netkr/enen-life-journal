/**
 * 记录时间的选择与校验（2026-11-23 提交 2：补记 / 修改历史时间）。
 *
 * 纯逻辑：不引入任何 React Native / Expo 模块（tests/purity.test.ts 守卫），
 * 日期边界复用 src/logic/duration.ts 的 localDayStartMs，钟点文案复用
 * src/logic/format.ts 的 formatClock。时区一律用显式 offsetMinutes
 * （相对 UTC 的偏移分钟数，+08:00 → 480），单测不受运行环境时区影响。
 *
 * 校验项（每项都有负例，见 tests/recordTime.test.ts）：
 *  1. 不允许未来时间（容差 FUTURE_TOLERANCE_MS = 1 分钟）；
 *  2. 不早于宝宝生日（档案没填生日时不校验）；
 *  3. 结束时间不早于开始时间（跨零点由 resolveEndMs 归一到次日）；
 *  4. 单条时长不超过 MAX_RECORD_DURATION_MS（24 小时）；
 *  5. 只有**新建进行中记录**才走「已有进行中记录」的唯一性检查——
 *     当天已有一条进行中记录时，补记一条**已结束**的历史记录不构成冲突。
 *
 * 有意不校验：结束时间是否在未来。半夜 23:59 补记「22:30 → 次日 06:10」
 * 是正常用法，若拿 endedAt 和 now 比就会把这种记录拦掉。
 */

import type { MetricKind } from '../db/types.ts';
import { localDayStartMs } from './duration.ts';
import { formatClock } from './format.ts';

const DAY_MS = 86_400_000;

/** 未来时间的容差：允许比「现在」晚 1 分钟（点「现在」到点保存的天然延迟） */
export const FUTURE_TOLERANCE_MS = 60_000;

/** 单条时长记录的上限：24 小时 */
export const MAX_RECORD_DURATION_MS = 24 * 3_600_000;

/** 时间校验失败的分类（测试按 code 断言，文案可调整而不动测试语义） */
export type TimeErrorCode =
  | 'future'
  | 'before_birthday'
  | 'end_before_start'
  | 'zero_duration'
  | 'too_long'
  | 'ongoing_conflict';

export type TimeValidation =
  | { ok: true }
  | { ok: false; code: TimeErrorCode; message: string };

/* ------------------------------ 日期工具 ------------------------------ */

/** 本地自然日的日期键 YYYY-MM-DD */
export function localDayKey(ms: number, offsetMinutes: number): string {
  const dayStart = localDayStartMs(ms, offsetMinutes);
  // 用 UTC 读回「本地日」的日期部分：dayStart + offset 就是该日的 UTC 零点
  const d = new Date(dayStart + offsetMinutes * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** 本地墙上时间的各分量（选择器回填用） */
export interface LocalParts {
  year: number;
  month: number; // 1–12
  day: number;
  hour: number;
  minute: number;
}

/** 毫秒 → 本地墙上时间分量 */
export function localParts(ms: number, offsetMinutes: number): LocalParts {
  const shifted = new Date(ms + offsetMinutes * 60_000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

/**
 * 把「某个本地日的零点 + 时:分」组合成毫秒时间戳。
 * dayStartMs 必须是 localDayStartMs 的结果（本地日零点）。
 */
export function composeLocalTime(dayStartMs: number, hour: number, minute: number): number {
  return dayStartMs + hour * 3_600_000 + minute * 60_000;
}

/** 本地日零点（导出给选择器用，边界口径与 duration.ts 完全一致） */
export function localDayStart(ms: number, offsetMinutes: number): number {
  return localDayStartMs(ms, offsetMinutes);
}

/**
 * 解析 HH:MM 文本，得到时 / 分；格式非法（含 24:00、个位数不补零以外的写法）返回 null。
 * 允许 `9:05` 这种单数字小时，与旧表单的 hhmmToMs 口径一致。
 */
export function parseHHMM(text: string): { hour: number; minute: number } | null {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text.trim());
  if (m === null) return null;
  return { hour: Number(m[1]), minute: Number(m[2]) };
}

/* ------------------------------ 显示文案 ------------------------------ */

/** 日期部分：今天 / 昨天 / M月D日 */
export function dayLabel(ms: number, nowMs: number, offsetMinutes: number): string {
  const key = localDayKey(ms, offsetMinutes);
  if (key === localDayKey(nowMs, offsetMinutes)) return '今天';
  if (key === localDayKey(nowMs - DAY_MS, offsetMinutes)) return '昨天';
  const p = localParts(ms, offsetMinutes);
  return `${p.month}月${p.day}日`;
}

/** 开始时间（或瞬时记录的时间）：「今天 22:30」/「昨天 09:05」/「3月5日 07:00」 */
export function formatTimeLabel(
  ms: number,
  nowMs: number,
  offsetMinutes: number,
  clockFormat: '12' | '24',
): string {
  return `${dayLabel(ms, nowMs, offsetMinutes)} ${formatClock(ms, clockFormat, offsetMinutes)}`;
}

/**
 * 结束时间：「次日 06:10」表示与开始时间同一轮跨零点；
 * 其他情况按「今天 / 昨天 / M月D日 + 时:分」显示（相对今天）。
 */
export function formatEndLabel(
  startMs: number,
  endMs: number,
  nowMs: number,
  offsetMinutes: number,
  clockFormat: '12' | '24',
): string {
  const clock = formatClock(endMs, clockFormat, offsetMinutes);
  if (localDayKey(endMs, offsetMinutes) === localDayKey(startMs + DAY_MS, offsetMinutes)) {
    return `次日 ${clock}`;
  }
  return `${dayLabel(endMs, nowMs, offsetMinutes)} ${clock}`;
}

/* ------------------------------ 跨零点归一 ------------------------------ */

/**
 * 结束时刻归一化：与开始时刻在**同一本地日**且不晚于开始时刻时，顺延一天
 * （「只选了时间、没动日期」的跨零点睡眠：22:30 → 06:10 判为次日 06:10）。
 * 用户显式选了别的日期（含次日）时保持原样，不擅自改写。
 */
export function resolveEndMs(startMs: number, pickedMs: number, offsetMinutes: number): number {
  const sameDay = localDayKey(pickedMs, offsetMinutes) === localDayKey(startMs, offsetMinutes);
  if (!sameDay) return pickedMs;
  return pickedMs <= startMs ? pickedMs + DAY_MS : pickedMs;
}

/**
 * 文本兜底输入的解析：HH:MM 文本 → 绝对毫秒（锚在开始时间的同一本地日，
 * 早于开始时刻按次日处理）。格式非法返回 null。
 */
export function parseEndText(
  startMs: number,
  text: string,
  offsetMinutes: number,
): number | null {
  const hm = parseHHMM(text);
  if (hm === null) return null;
  const dayStart = localDayStartMs(startMs, offsetMinutes);
  return resolveEndMs(startMs, composeLocalTime(dayStart, hm.hour, hm.minute), offsetMinutes);
}

/* ------------------------------ 生日边界 ------------------------------ */

/**
 * 生日（YYYY-MM-DD）→ 该本地日的零点毫秒；未填 / 格式非法 / 不存在的日历日返回 null
 * （null = 不做生日校验，见 validateRecordTime）。
 */
export function birthdayStartMs(birthdayDate: string | null, offsetMinutes: number): number | null {
  if (birthdayDate === null) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthdayDate.trim());
  if (m === null) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  // 用 UTC 校验日历日真实存在（2 月 30 日这类脏数据不参与校验）
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return Date.UTC(year, month - 1, day) - offsetMinutes * 60_000;
}

/* ------------------------------ 主校验 ------------------------------ */

export interface RecordTimeInput {
  metricKind: MetricKind;
  startedAt: number;
  /** null = 进行中（只对 duration 有意义） */
  endedAt: number | null;
  /** 校验基准「现在」 */
  nowMs: number;
  /** 宝宝生日 YYYY-MM-DD；档案没填传 null → 不校验生日 */
  birthdayDate: string | null;
  /** 相对 UTC 的偏移分钟数（+08:00 → 480） */
  offsetMinutes: number;
  /** 库里是否已有进行中记录（只有新建进行中记录时才用） */
  ongoingExists: boolean;
  /** true = 新建记录，false = 编辑既有记录 */
  isNew: boolean;
}

/**
 * 记录时间校验。返回 { ok: true } 或带分类 code 的失败结果；调用方直接展示 message。
 * 校验顺序：未来 → 生日 → 结束时间关系 → 时长上限 → 进行中唯一性。
 */
export function validateRecordTime(input: RecordTimeInput): TimeValidation {
  const { startedAt, endedAt, nowMs, metricKind } = input;

  if (startedAt > nowMs + FUTURE_TOLERANCE_MS) {
    return {
      ok: false,
      code: 'future',
      message: '不能记录未来的时间（最多比现在晚 1 分钟）',
    };
  }

  const birthdayMs = birthdayStartMs(input.birthdayDate, input.offsetMinutes);
  if (birthdayMs !== null && startedAt < birthdayMs) {
    return {
      ok: false,
      code: 'before_birthday',
      message: '时间早于宝宝的出生日期',
    };
  }

  if (metricKind === 'duration' && endedAt !== null) {
    if (endedAt < startedAt) {
      return {
        ok: false,
        code: 'end_before_start',
        message: '结束时间不能早于开始时间',
      };
    }
    if (endedAt === startedAt) {
      return {
        ok: false,
        code: 'zero_duration',
        message: '结束时间必须晚于开始时间',
      };
    }
    if (endedAt - startedAt > MAX_RECORD_DURATION_MS) {
      return {
        ok: false,
        code: 'too_long',
        message: '单条记录的时长不能超过 24 小时',
      };
    }
  }

  // 只有「新建进行中记录」才需要唯一性检查：补记已结束的历史记录不冲突
  if (metricKind === 'duration' && endedAt === null && input.isNew && input.ongoingExists) {
    return {
      ok: false,
      code: 'ongoing_conflict',
      message: '已有一条进行中的记录，请先结束它再新建进行中记录',
    };
  }

  return { ok: true };
}
