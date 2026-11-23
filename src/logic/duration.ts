/**
 * 时长计算（纯逻辑）。
 *
 * 不得引入任何 React Native / Expo 模块，只能依赖纯 TypeScript。
 *
 * 注意：不支持夏令时（DST）。offsetMinutes 是相对 UTC 的固定偏移
 * （如 +08:00 → 480），显式传入以保证可测；
 * 中国大陆不实行夏令时，该假设对本产品足够。
 */

export type Interval = readonly [number, number];

export interface DaySlice {
  /** 该自然日本地零点的毫秒时间戳 */
  dayStartMs: number;
  /** 落在这一天内的时长（毫秒） */
  ms: number;
}

const DAY_MS = 86_400_000;

/**
 * t 所在本地自然日的零点时间戳（offsetMinutes：相对 UTC 的偏移分钟数）。
 * 导出给 src/logic/recordTime.ts 复用同一套日边界口径（不另写一份）。
 */
export function localDayStartMs(t: number, offsetMinutes: number): number {
  const offsetMs = offsetMinutes * 60_000;
  return Math.floor((t + offsetMs) / DAY_MS) * DAY_MS - offsetMs;
}

/** 区间交集长度（毫秒）；无交集（含恰好相接）返回 0 */
export function overlapMs(a: Interval, b: Interval): number {
  const start = Math.max(a[0], b[0]);
  const end = Math.min(a[1], b[1]);
  return end > start ? end - start : 0;
}

/**
 * 把 [startMs, endMs] 按本地日边界切分并求和。
 * - endMs < startMs 抛出 Error；
 * - startMs === endMs（零长度）返回 []；
 * - 每片含起点、不含终点：恰好落在午夜的边界归属当日，
 *   跨多天时逐日切出，各片 ms 之和恒等于 endMs - startMs。
 */
export function splitByLocalDay(startMs: number, endMs: number, offsetMinutes: number): DaySlice[] {
  if (endMs < startMs) {
    throw new Error(`endMs（${endMs}）早于 startMs（${startMs}）`);
  }
  const slices: DaySlice[] = [];
  let cursor = startMs;
  while (cursor < endMs) {
    const dayStartMs = localDayStartMs(cursor, offsetMinutes);
    const sliceEnd = Math.min(endMs, dayStartMs + DAY_MS);
    slices.push({ dayStartMs, ms: sliceEnd - cursor });
    cursor = sliceEnd;
  }
  return slices;
}

/**
 * 合并重叠或相接的区间（例如 [0,10] 与 [10,20] 合并为 [0,20]）。
 * 输入顺序不限；不修改输入数组；返回新的区间数组。
 */
export function mergeIntervals(list: ReadonlyArray<Interval>): Array<[number, number]> {
  const sorted = [...list].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of sorted) {
    const last = merged[merged.length - 1];
    if (last !== undefined && start <= last[1]) {
      if (end > last[1]) last[1] = end;
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

/** 合并后求总时长（毫秒），避免重叠区间被重复计时 */
export function totalMergedMs(list: ReadonlyArray<Interval>): number {
  return mergeIntervals(list).reduce((sum, [start, end]) => sum + (end - start), 0);
}
