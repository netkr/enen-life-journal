/**
 * 今日概览（首页头区下方三栏卡）的纯逻辑（2026-11-22 首页改版）。
 *
 * 不得引入任何 React Native / Expo 模块，只能依赖纯 TypeScript
 * （受 tests/purity.test.ts 守卫）。数据获取在 src/db/queries.ts，
 * 本文件只做口径计算与文案格式化。
 *
 * 三项口径（PRD §4.3 首页今日概览）：
 *  - 奶量 = 今天的 `formula` + `breastmilk_bottle` 的 amount 合计。
 *    **不含** `water`（喝水不是奶）、**不含** `pump`（挤奶是产出不是摄入）、
 *    也**不含**亲喂 `breastfeed`（只有时长没有毫升）。
 *  - 睡眠 = 今天的 `sleep` 时长合计，按本地自然日裁剪（跨零点只算今天那部分，
 *    复用 duration.ts 的 splitByLocalDay）；进行中的记录算到当前时刻。
 *  - 换尿布 = 今天的 `diaper` 记录条数。
 *
 * 「今天」= 本地自然日 [今天零点, 明天零点)，与 queries.ts 的 getTypeSummaries 一致。
 * offsetMinutes 是相对 UTC 的偏移分钟数（+08:00 → 480），显式传入以保证可测。
 */

import { splitByLocalDay } from './duration.ts';

const DAY_MS = 86_400_000;

/** 计入「奶量」的类型 id（不含 water / pump / 亲喂） */
export const MILK_TYPE_IDS: ReadonlyArray<string> = ['formula', 'breastmilk_bottle'];

/** 概览计算所需的单条记录（只取口径用得到的字段） */
export interface OverviewRecord {
  typeId: string;
  startedAt: number;
  /** null = 进行中 */
  endedAt: number | null;
  amount: number | null;
}

/** 今日概览结果（毫秒 / 毫升 / 条数） */
export interface OverviewResult {
  /** 今天的奶量合计（ml） */
  milkMl: number;
  /** 今天的睡眠时长（毫秒，已按本地自然日裁剪） */
  sleepMs: number;
  /** 今天的换尿布条数 */
  diaperCount: number;
}

/** 本地自然日 [今天零点, 明天零点) 的毫秒边界 */
export function localDayRange(nowMs: number, offsetMinutes: number): { fromMs: number; toMs: number } {
  const [slice] = splitByLocalDay(nowMs, nowMs + 1, offsetMinutes);
  const fromMs = slice.dayStartMs;
  return { fromMs, toMs: fromMs + DAY_MS };
}

/** 是否落在半开区间 [fromMs, toMs) 内 */
function inRange(ms: number, fromMs: number, toMs: number): boolean {
  return ms >= fromMs && ms < toMs;
}

/** 概览卡的一栏（2026-11-23 项目管理：项目被删除时对应栏隐藏） */
export type OverviewColumn = 'milk' | 'sleep' | 'diaper';

/**
 * 按「未删除的项目」决定概览卡显示哪几栏：
 * - 奶量栏 = formula 或 breastmilk_bottle 至少一个还在；
 * - 睡眠栏 = sleep 还在；
 * - 换尿布栏 = diaper 还在。
 * 返回顺序固定为 奶量 → 睡眠 → 换尿布（与 UI 一致）；一栏都不剩时返回空数组，
 * 由调用方整卡隐藏。布局上各栏 `flex: 1`，所以「剩下的栏平分宽度」是自然结果。
 */
export function visibleOverviewColumns(liveTypeIds: ReadonlyArray<string>): OverviewColumn[] {
  const live = new Set(liveTypeIds);
  const out: OverviewColumn[] = [];
  if (MILK_TYPE_IDS.some((id) => live.has(id))) out.push('milk');
  if (live.has('sleep')) out.push('sleep');
  if (live.has('diaper')) out.push('diaper');
  return out;
}

/**
 * 计算今日概览。
 *
 * - 奶量 / 尿布按 started_at 归属当天（与卡片「今天」口径一致）；
 * - 睡眠按区间与当天求交（跨零点只算今天那部分）：进行中的记录 endMs 取 nowMs，
 *   结束时间早于开始时间的脏数据按 0 处理（不产生负时长，也不抛错打断整页渲染——
 *   该记录由时间轴编辑修正；口径与 splitByLocalDay 的「倒置抛错」不同，这里
 *   是**展示层容错**，不静默隐藏：负值归零后仍会计入记录本身的存在）。
 * - amount 为 null 按 0 计。
 */
export function computeOverview(
  records: ReadonlyArray<OverviewRecord>,
  nowMs: number,
  offsetMinutes: number,
): OverviewResult {
  const { fromMs, toMs } = localDayRange(nowMs, offsetMinutes);
  let milkMl = 0;
  let sleepMs = 0;
  let diaperCount = 0;

  for (const r of records) {
    if (r.typeId === 'diaper') {
      if (inRange(r.startedAt, fromMs, toMs)) diaperCount += 1;
      continue;
    }
    if (MILK_TYPE_IDS.includes(r.typeId)) {
      if (inRange(r.startedAt, fromMs, toMs) && r.amount !== null) milkMl += r.amount;
      continue;
    }
    if (r.typeId === 'sleep') {
      // 进行中记录算到当前时刻
      const endMs = r.endedAt === null ? nowMs : r.endedAt;
      if (endMs <= r.startedAt) continue; // 时间倒置 / 零长度：不计入，也不产生负值
      // 只切今天这一段：先把区间夹到 [fromMs, toMs] 再切，避免逐日展开整段历史
      const clampedStart = Math.max(r.startedAt, fromMs);
      const clampedEnd = Math.min(endMs, toMs);
      if (clampedEnd <= clampedStart) continue;
      for (const slice of splitByLocalDay(clampedStart, clampedEnd, offsetMinutes)) {
        sleepMs += slice.ms;
      }
    }
  }

  return { milkMl, sleepMs, diaperCount };
}

/**
 * 睡眠时长文案：「X小时Y分」，不足 1 小时只显示「Y分」，整点小时省略「0分」。
 * 0 → 「0分」；大于 0 但不足 1 分钟 → 「<1分」（2026-11-22 第二轮：
 * 原来秒级记录一律显示「0分」，让人以为没记上）；负值按 0 处理（防御，正常路径不会出现）。
 */
export function formatSleepText(ms: number): string {
  const safeMs = Math.max(0, ms);
  const totalMin = Math.floor(safeMs / 60_000);
  if (totalMin === 0) return safeMs > 0 ? '<1分' : '0分';
  if (totalMin < 60) return `${totalMin}分`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m === 0 ? `${h}小时` : `${h}小时${m}分`;
}
