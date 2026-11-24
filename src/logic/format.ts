/**
 * 首页活动卡片的文案纯函数（M2b-2），及进行中计时条的 formatElapsed、
 * 钟点显示的 formatClock（M5a）。
 *
 * 从 src/components/ActivityCard.tsx、OngoingBar.tsx 抽出：这些函数不依赖任何
 * RN/Expo 模块，放到 src/logic/ 既能用 node:test 直接单测，也受
 * tests/purity.test.ts 的「src/logic 不引入 react-native / expo / require」
 * 守卫约束。类型一律 import type 引入（运行时被剥离，不会真正加载 RN/Expo 模块）。
 */

import type { ActivityTypeRow } from '../db/types.ts';
import type { TypeSummary } from '../db/queries.ts';

/**
 * 「上次距今」文案：按真实毫秒差分档（<1 分钟 / N 分钟前 / N 小时前 / N 天前），
 * 不做「几个月」近似换算；lastMs 晚于 nowMs（时钟回拨等）按刚发生处理。
 */
export function formatSince(lastMs: number, nowMs: number): string {
  const diff = nowMs - lastMs;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时前`;
  return `${Math.floor(diff / 86_400_000)}天前`;
}

/** 毫秒 → 中文短时长（45秒 / 25分钟 / 2小时25分钟） */
export function formatDurationText(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec < 60) return `${totalSec}秒`;
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) return `${totalMin}分钟`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m === 0 ? `${h}小时` : `${h}小时${m}分钟`;
}

/** 毫秒 → HH:MM:SS（小时不封顶，跨天计时也不回绕） */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

/** 数值显示：整数原样，小数最多保留两位（80 / 80.5） */
export function fmtNum(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/** 关键值文案所需的最小记录形状（RecordRow 结构上可赋值给它） */
export interface KeyValueLike {
  started_at: number;
  ended_at: number | null;
  amount: number | null;
  unit: string | null;
  count: number | null;
  detail: string | null;
}

/** 上次记录的括号内关键值；没有可展示值时返回空串 */
export function lastValueText(type: ActivityTypeRow, last: KeyValueLike | null): string {
  if (last === null) return '';
  switch (type.metric_kind) {
    case 'duration':
      return last.ended_at === null ? '进行中' : formatDurationText(last.ended_at - last.started_at);
    case 'volume':
    case 'measure':
      return last.amount === null ? '' : `${fmtNum(last.amount)}${last.unit === null ? '' : ` ${last.unit}`}`;
    case 'count':
      return last.count === null ? '' : `${last.count} 次`;
    case 'text':
      return firstDetailValue(last.detail);
  }
}

/** text 类型：detail JSON 的第一个键值（即该类型的名称字段）；脏数据按空处理 */
function firstDetailValue(detailJson: string | null): string {
  if (detailJson === null) return '';
  try {
    const parsed: unknown = JSON.parse(detailJson);
    if (parsed === null || typeof parsed !== 'object') return '';
    const first = Object.values(parsed as Record<string, unknown>)[0];
    return typeof first === 'string' ? first : '';
  } catch {
    return '';
  }
}

/**
 * formatClock（M5a）：把毫秒时间戳格式化为钟点显示，按用户设置选 12 / 24 小时制。
 *
 * - '24' → HH:mm（24 小时制，时/分都补零）；
 * - '12' → 中文习惯「上午/下午 + 不补零的 12 小时数」：00:xx → 上午 12:xx，
 *   12:xx → 下午 12:xx（hour12 = h24 % 12，为 0 时取 12；h24 < 12 为上午）；
 * - 时区：offsetMinutes 是相对 UTC 的偏移分钟数（+08:00 → 480，与
 *   duration.ts 的 splitByLocalDay 同一约定）；缺省时由 Date 的本地时区得出。
 *   显式传入使单测不受运行环境时区影响。
 */
export function formatClock(ms: number, format: '12' | '24', offsetMinutes?: number): string {
  const offset = offsetMinutes ?? -new Date(ms).getTimezoneOffset();
  const minutesOfDay = ((Math.floor(ms / 60_000) + offset) % 1440 + 1440) % 1440;
  const h24 = Math.floor(minutesOfDay / 60);
  const m = minutesOfDay % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (format === '24') return `${pad(h24)}:${pad(m)}`;
  const hour12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h24 < 12 ? '上午' : '下午'} ${hour12}:${pad(m)}`;
}

/**
 * 首页卡片第三行（今天 / 最近24小时）是否渲染。
 *
 * 卡片从来没有记录（last === null）时，第二行已经是「还没有记录，点 + 开始」，
 * 再显示「今天 0 次 · 最近24小时 0 次」只是重复信息 → 不渲染；
 * 有记录时保持原样（两个口径必须分开标注，PRD §4.3）。
 */
export function showStatsRow(last: KeyValueLike | null): boolean {
  return last !== null;
}

/** 副行两个口径的文案（今天 = 本地自然日；最近24小时 = 滑动窗口） */
export function statTexts(
  type: ActivityTypeRow,
  s: TypeSummary | null,
): { today: string; last24h: string } {
  const numeric = type.metric_kind === 'volume' || type.metric_kind === 'measure';
  if (numeric) {
    const unitSuffix = type.unit === null ? '' : ` ${type.unit}`;
    return {
      today: `今天 ${fmtNum(s?.todayAmount ?? 0)}${unitSuffix}`,
      last24h: `最近24小时 ${fmtNum(s?.last24hAmount ?? 0)}${unitSuffix}`,
    };
  }
  return {
    today: `今天 ${s?.todayCount ?? 0} 次`,
    last24h: `最近24小时 ${s?.last24hCount ?? 0} 次`,
  };
}
