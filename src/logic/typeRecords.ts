/**
 * 单项目记录列表的分组与文案（2026-11-23：修改 / 删除历史记录）。
 *
 * 纯逻辑：不引入任何 React Native / Expo 模块（tests/purity.test.ts 守卫）。
 * 日期键口径复用 src/logic/recordTime.ts 的 localDayKey（本地自然日），
 * 关键值文案复用 src/logic/format.ts 的 lastValueText（与首页卡片 / 时间轴同一套），
 * 不在这里重写第二份格式化。
 *
 * 单测 tests/typeRecords.test.ts（每条都有负例）。
 */

import type { ActivityTypeRow, RecordRow } from '../db/types.ts';
import { formatClock, lastValueText } from './format.ts';
import { localDayKey } from './recordTime.ts';

/** 单项目记录列表首屏条数：睡眠有 600 多条，不能一次全部渲染 */
export const TYPE_RECORDS_PAGE_SIZE = 200;

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'] as const;

/** 本地日期键 YYYY-MM-DD（跟随运行环境的本地时区） */
function localDateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * 当前时刻的「今天 / 昨天」日期键（本地时区，YYYY-MM-DD）。
 *
 * 供单项目记录页的小标题使用：页面一直开着跨过零点、或 App 从后台回到前台时，
 * 用新的 nowMs 重算即可（2026-11-25 修：原来只在挂载时算一次，跨零点后标签是错的）。
 *
 * 昨天用日历减一天（setDate(-1)），**不是** nowMs - 86400000：夏令时切换日
 * 一天只有 23 / 25 小时，减固定毫秒会跳过或重复某一天。
 */
export function todayAndYesterdayKeys(nowMs: number): {
  todayKey: string;
  yesterdayKey: string;
} {
  const today = new Date(nowMs);
  const yesterday = new Date(nowMs);
  yesterday.setDate(yesterday.getDate() - 1);
  return { todayKey: localDateKey(today), yesterdayKey: localDateKey(yesterday) };
}

/** YYYY-MM-DD → 周几（「周一」…「周日」）；格式不合法返回 null */
export function weekdayLabel(dateKey: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (m === null) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(year, month - 1, day);
  // 回读校验：2 月 30 日这类非法日期会被 Date 进位到 3 月，此时视为非法
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return `周${WEEKDAYS[d.getDay()]}`;
}

/**
 * 每天的小标题：今天 / 昨天 / M月D日 周X。
 * dateKey 非法时原样返回（不抛错，不显示「NaN月」）。
 */
export function dayHeading(dateKey: string, todayKey: string, yesterdayKey: string): string {
  if (dateKey === todayKey) return '今天';
  if (dateKey === yesterdayKey) return '昨天';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  const weekday = weekdayLabel(dateKey);
  if (m === null || weekday === null) return dateKey;
  return `${Number(m[2])}月${Number(m[3])}日 ${weekday}`;
}

/** 一天的记录分组（records 已按 started_at 倒序） */
export interface TypeRecordDay {
  /** 本地自然日 YYYY-MM-DD */
  dateKey: string;
  records: RecordRow[];
}

/**
 * 把某个项目的记录按本地自然日分组，日期倒序、日内也倒序。
 *
 * 输入不要求有序：先按 started_at 倒序（同毫秒按 created_at 倒序，与
 * queries.listRecordsByType 的 SQL 排序一致）再顺序分组——这样分页拼接
 * （首页 200 条 + 追加下一页）也不会出现同日被拆成两段。
 */
export function groupRecordsByDay(
  records: ReadonlyArray<RecordRow>,
  offsetMinutes: number,
): TypeRecordDay[] {
  const sorted = [...records].sort(
    (a, b) => b.started_at - a.started_at || b.created_at - a.created_at,
  );
  const days: TypeRecordDay[] = [];
  let current: TypeRecordDay | null = null;
  for (const r of sorted) {
    const dateKey = localDayKey(r.started_at, offsetMinutes);
    if (current === null || current.dateKey !== dateKey) {
      current = { dateKey, records: [r] };
      days.push(current);
    } else {
      current.records.push(r);
    }
  }
  return days;
}

/** 一行的关键值（复用 format.ts：时长 / 数量 / 次数 / 文本类型的首个 detail 值） */
export function recordValueText(type: ActivityTypeRow, record: RecordRow): string {
  return lastValueText(type, record);
}

/**
 * 记录行的次要行文案（2026-11-23 修：瞬时记录不再显示「结束 HH:MM」）。
 *
 * 旧实现只看 `ended_at !== null`，而配方奶 / 换尿布这类**瞬时记录**保存时
 * `ended_at === started_at`（见 app/record/[typeId].tsx 的 onSave 注释），于是每行
 * 都多出一条「结束 14:11」——和主行的 HH:mm 完全相同，纯噪音。
 *
 * 现行口径：
 * - 仅 `metric_kind === 'duration'` 的**真实时长**记录显示结束时间，
 *   且要求 `ended_at !== null && ended_at !== started_at`；
 *   跨本地零点时写「次日 HH:MM」（与录入表单结束时间框同一措辞）；
 * - 时长记录进行中（`ended_at === null`）写「进行中」；
 * - 备注（去首尾空格后非空）照常拼在末尾，用「 · 」分隔。
 *
 * 纯函数（不引 RN / Expo），单测 tests/typeRecords.test.ts。
 */
export function recordSubLineText(
  type: ActivityTypeRow,
  record: RecordRow,
  clockFormat: '12' | '24',
  offsetMinutes: number,
): string {
  const parts: string[] = [];
  if (type.metric_kind === 'duration') {
    if (record.ended_at === null) {
      parts.push('进行中');
    } else if (record.ended_at !== record.started_at) {
      const clock = formatClock(record.ended_at, clockFormat);
      // 与 src/logic/recordTime.ts 的 formatEndLabel 同一口径：
      // 结束时刻落在「开始日的次日」才写「次日」，否则就是当天结束
      const crossDay =
        localDayKey(record.ended_at, offsetMinutes) ===
        localDayKey(record.started_at + 86_400_000, offsetMinutes);
      parts.push(crossDay ? `次日 ${clock}` : `结束 ${clock}`);
    }
  }
  if (record.note !== null && record.note.trim() !== '') {
    parts.push(record.note.trim());
  }
  return parts.join(' · ');
}

/** 是否还有下一页（已加载条数 < 总条数） */
export function hasMore(loadedCount: number, totalCount: number): boolean {
  return loadedCount < totalCount;
}
