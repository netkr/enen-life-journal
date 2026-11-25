/**
 * 时间轴分页（按「整天」分批读取，2026-11-25）。
 *
 * 历史记录页原来一次性 listRecordsBetween(db, 0, MAX) 全量读库，记录多时卡顿。
 * 这里把读取拆成按天的页：
 * - `loadTimelinePage` 先用 `listRecordsStartedBefore` 探测 probeLimit 条，
 *   再按**探测结果里最旧那条记录的本地当天零点 D** 把 [D, cursor) 一次读全——
 *   保证页边界落在一天中间时，那一天仍完整地出现在同一页（某一天记录数超过
 *   probeLimit 也不会拆页、更不会死循环）。
 * - `reloadTimelineRange` 原地刷新已加载区间 [loadedCursor, +∞)，不缩回第一页
 *   （聚焦、删除、撤销后用）。
 *
 * 不引入 React Native / Expo 模块（受 tests/purity.test.ts 守卫）；
 * 自然日口径与时间轴分组一致：本地时区，YYYY-MM-DD。
 */

import type { Db } from '../db/db.ts';
import { listRecordsBetween, listRecordsStartedBefore } from '../db/queries.ts';
import type { RecordRow } from '../db/types.ts';

/** 每页探测条数（导出常量，测试与 store 共用同一口径） */
export const TIMELINE_PAGE_PROBE_LIMIT = 200;

/** 时间轴单日分组 */
export interface TimelineDay {
  /** 本地自然日，格式 YYYY-MM-DD（宝宝年龄按此日计算） */
  dateKey: string;
  /** 该日记录，started_at 倒序 */
  records: RecordRow[];
}

/** 一页时间轴数据 */
export interface TimelinePage {
  /** 本页记录，started_at 倒序（已包含完整的最后一天） */
  records: RecordRow[];
  /** 下一页的游标：本页最旧一天的本地零点 */
  nextCursor: number;
  /** 是否可能还有更早的记录 */
  hasMore: boolean;
}

/** 本地时区日期键 YYYY-MM-DD（时间轴按本地自然日分组） */
export function localDateKey(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** t 所在**本地**自然日的零点毫秒（与 localDateKey 同一时区口径；
 * 与 duration.ts 的 localDayStartMs(t, offsetMinutes) 不同，这里直接取本地时区，
 * 因为时间轴分组本来就按本地时区走 Date。） */
export function localMidnightMs(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * 按本地自然日把倒序记录分组（只含有记录的日期）。
 * 输入必须已按 started_at 倒序：顺序遍历即得到「日期倒序、日内倒序」。
 */
export function groupTimelineDays(records: readonly RecordRow[]): TimelineDay[] {
  const days: TimelineDay[] = [];
  let current: TimelineDay | null = null;
  for (const r of records) {
    const dateKey = localDateKey(r.started_at);
    if (current === null || current.dateKey !== dateKey) {
      current = { dateKey, records: [r] };
      days.push(current);
    } else {
      current.records.push(r);
    }
  }
  return days;
}

/**
 * 读取下一页：`started_at < cursorMs` 的记录，按整天补齐。
 *
 * - 探测为空 → 空页、游标不变、hasMore = false；
 * - 否则 D = 探测结果里最旧一条的本地当天零点，读取 [D, cursorMs) 的全部未删记录；
 * - nextCursor = D；hasMore = 探测条数是否达到 probeLimit。
 */
export function loadTimelinePage(
  db: Db,
  cursorMs: number,
  probeLimit: number = TIMELINE_PAGE_PROBE_LIMIT,
): TimelinePage {
  const probe = listRecordsStartedBefore(db, cursorMs, probeLimit);
  if (probe.length === 0) {
    return { records: [], nextCursor: cursorMs, hasMore: false };
  }
  const oldest = probe[probe.length - 1];
  const dayStartMs = localMidnightMs(oldest.started_at);
  const records = listRecordsBetween(db, dayStartMs, cursorMs);
  return { records, nextCursor: dayStartMs, hasMore: probe.length === probeLimit };
}

/** 原地刷新已加载区间 [loadedCursorMs, +∞)（聚焦 / 删除 / 撤销后） */
export function reloadTimelineRange(db: Db, loadedCursorMs: number): RecordRow[] {
  return listRecordsBetween(db, loadedCursorMs, Number.MAX_SAFE_INTEGER);
}

/**
 * 刷新时从哪里开始读（聚焦 / 删除 / 撤销后原地刷新）。
 *
 * - hasMore=true：只读已加载区间 [cursor, +∞)，不把还没加载的旧记录一次读出来；
 * - hasMore=false：已全部加载完，`cursor` 停在全库最旧一天的零点，只读 [cursor, +∞)
 *   会漏掉「编辑时间改到更早 / 导入更早记录」的数据，且 loadMoreTimeline 因
 *   hasMore=false 直接返回，这些记录将一直不可见。因此从 0 全量重读——与改动前
 *   全量刷新的行为一致。
 */
export function refreshStartMs(cursorMs: number, hasMore: boolean): number {
  return hasMore ? cursorMs : 0;
}
