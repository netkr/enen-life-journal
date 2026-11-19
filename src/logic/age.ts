/**
 * 年龄计算（纯逻辑）。
 *
 * 不得引入任何 React Native / Expo 模块，只能依赖纯 TypeScript。
 *
 * 计算规则（按本地日历日计算，「日对齐加月」，不是除以 30 或 365）：
 * - 满 N 个月 = 生日 + N 个日历月；目标月没有同一天时收敛到该月最后一天
 *   （例如 1/31 加 1 个月 = 2/28）。
 * - 若 birthday 晚于 on，抛出 Error（本实现选择抛错而不是返回 null，
 *   调用方应保证比较日不早于生日；两条路径里抛错能让 bug 尽早暴露）。
 * - 日期字符串必须是真实存在的日历日（如 2025-02-30 会抛错，不允许静默进位）。
 *
 * 显示格式（唯一格式；「零」是月段与天段之间的连接词，只要 天 > 0 且 月 > 0
 * 就出现；月为 0 时也用它连接「岁」与「天」）：
 * - y=0, m=0      → `X天`
 * - y=0, m>0, d=0 → `X个月`
 * - y=0, m>0, d>0 → `X个月零Y天`
 * - y>0, m=0, d=0 → `X岁`
 * - y>0, m>0, d=0 → `X岁Y个月`
 * - y>0, m=0, d>0 → `X岁零Y天`
 * - y>0, m>0, d>0 → `X岁Y个月零Z天`
 *
 * 「零」的用法依据：对标 App 实际显示 `1岁6个月零23天`；
 * 其中「y=0, m>0, d>0 也用零」（即 `5个月零3天`）是按一致性推断，没有直接证据。
 */

export interface AgeParts {
  years: number;
  months: number;
  days: number;
  /** 生日到 on 的总日历天数 */
  totalDays: number;
}

const DAY_MS = 86_400_000;

interface Ymd {
  y: number;
  m: number;
  d: number;
}

function parseYmd(s: string): Ymd {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (match === null) throw new Error(`日期格式应为 YYYY-MM-DD：${s}`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    throw new Error(`不存在的日历日期：${s}`);
  }
  return { y, m, d };
}

function daysInMonth(y: number, m: number): number {
  // m 取 1..12；「次月 0 日」即当月最后一天
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function toDayNumber({ y, m, d }: Ymd): number {
  return Date.UTC(y, m - 1, d) / DAY_MS;
}

/** 生日 + n 个日历月的锚点（日对齐，超出目标月天数时收敛到月末），返回天数序号 */
function monthAnchor(b: Ymd, n: number): number {
  const total = b.y * 12 + (b.m - 1) + n;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  const d = Math.min(b.d, daysInMonth(y, m));
  return Date.UTC(y, m - 1, d) / DAY_MS;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 天数序号 → YYYY-MM-DD（UTC 语义，与 toDayNumber / monthAnchor 同一套） */
function dayNumberToYmd(day: number): string {
  const d = new Date(day * DAY_MS);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/**
 * 日期 + n 个日历月（目标月无同日 → 收敛到该月最后一天）+ 额外天数；
 * 返回 YYYY-MM-DD。与 diffCalendar / monthAnchor 复用同一套日期规则，
 * 是疫苗计划表（PRD §4.6）参考日期的唯一推算入口，不允许另写一套加月逻辑。
 * 额外天数在加月之后按天叠加（跨月 / 跨年自然进位）。
 * 格式非法或日期不存在时抛出 Error。
 */
export function addCalendarMonths(date: string, months: number, extraDays?: number): string {
  const base = monthAnchor(parseYmd(date), months);
  return dayNumberToYmd(base + (extraDays ?? 0));
}

/** YYYY-MM-DD → 天数序号（UTC 语义）；两个日期相差天数 = 序号相减（按日历日） */
export function ymdDayNumber(date: string): number {
  return toDayNumber(parseYmd(date));
}

/**
 * 按本地日历日计算生日到 on 的年/月/日分段与总天数。
 * birthday 晚于 on、日期格式非法或日期不存在时抛出 Error。
 */
export function diffCalendar(birthday: string, on: string): AgeParts {
  const b = parseYmd(birthday);
  const o = parseYmd(on);
  const bDay = toDayNumber(b);
  const oDay = toDayNumber(o);
  if (oDay < bDay) {
    throw new Error(`比较日（${on}）早于生日（${birthday}）`);
  }
  let totalMonths = (o.y - b.y) * 12 + (o.m - b.m);
  // 锚点超过 on（只在月末收敛时可能发生），回退一个月；回退一次必然足够，
  // 因为锚点必与 on 同月（日对齐后可能越界到该月月末），再往前一个月一定不晚于 on。
  if (monthAnchor(b, totalMonths) > oDay) totalMonths -= 1;
  const days = oDay - monthAnchor(b, totalMonths);
  return {
    years: Math.floor(totalMonths / 12),
    months: totalMonths % 12,
    days,
    totalDays: oDay - bDay,
  };
}

/** 把年龄分段格式化为中文文案（唯一格式，规范见文件头） */
export function formatAge(parts: AgeParts): string {
  const { years, months, days } = parts;
  if (years === 0) {
    if (months === 0) return `${days}天`;
    return days === 0 ? `${months}个月` : `${months}个月零${days}天`;
  }
  if (months === 0) {
    return days === 0 ? `${years}岁` : `${years}岁零${days}天`;
  }
  return days === 0 ? `${years}岁${months}个月` : `${years}岁${months}个月零${days}天`;
}

/** 组合函数：直接得到年龄文案 */
export function ageTextFor(birthday: string, on: string): string {
  return formatAge(diffCalendar(birthday, on));
}
