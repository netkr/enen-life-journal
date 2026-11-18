/**
 * 搜索纯逻辑（PRD §4.8）。
 *
 * 不得引入任何 React Native / Expo 模块（tests/purity.test.ts 守卫）。
 * 职责：
 * - 关键词 → LIKE 通配符转义与参数（用户输入 % / _ / \ 一律按字面匹配，
 *   绝不让 `%` 变成"匹配全部"）；
 * - 日期范围归一化：YYYY-MM-DD → 本地日半开区间 [零点, 次日零点)（毫秒）；
 * - 关键词 + 日期 → SQL where 片段（固定结构 + ? 占位符）与参数；
 * - 结果行的日期时间文案与值摘要（复用 format.ts 的既有格式化，不另造一套）。
 */

import type { ActivityTypeRow, MetricKind, RecordRow } from '../db/types.ts';
import { lastValueText } from './format.ts';

const DAY_MS = 86_400_000;

/* --------------------------- LIKE 通配符转义 --------------------------- */

/**
 * LIKE 通配符转义：`\` `%` `_` 三个字符前加 `\`，SQL 侧必须配套 `ESCAPE '\'`。
 * 用户输入的 `%` / `_` 从此只按字面匹配，不会被当成通配符。
 */
export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * 关键词 → LIKE 参数 `%kw%`；trim 后为空返回 null（表示关键词不限）。
 * 调用方对返回值必须配合 `ESCAPE '\'` 使用。
 */
export function likePatternFor(keyword: string): string | null {
  const kw = keyword.trim();
  if (kw === '') return null;
  return `%${escapeLike(kw)}%`;
}

/* --------------------------- 日期范围归一化 --------------------------- */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * 归一化日期输入：'' → null（该端不限）；合法 YYYY-MM-DD → 原样返回；
 * 格式不对或不是真实日历日（如 2026-02-30）→ 抛 Error（文案含 label，UI 直接显示）。
 */
export function normalizeDateText(text: string, label: string): string | null {
  const t = text.trim();
  if (t === '') return null;
  const m = DATE_RE.exec(t);
  if (m === null) throw new Error(`${label}格式应为 YYYY-MM-DD`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  // 用 UTC 构造再反查，拒绝 2026-02-30 这类不存在的日历日（含闰年正确性）
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (
    probe.getUTCFullYear() !== y ||
    probe.getUTCMonth() !== mo - 1 ||
    probe.getUTCDate() !== d
  ) {
    throw new Error(`${label}不是有效日期：${t}`);
  }
  return t;
}

/** 本地日 YYYY-MM-DD → 该日本地零点的毫秒时间戳（offsetMinutes 相对 UTC 偏移，同 duration.ts 约定） */
export function localDayStartMs(dateText: string, offsetMinutes: number): number {
  const m = DATE_RE.exec(dateText);
  if (m === null) throw new Error(`日期格式应为 YYYY-MM-DD（收到：${dateText}）`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - offsetMinutes * 60_000;
}

/** 归一化后的日期范围（毫秒）；null 表示该端不限 */
export interface DateRangeMs {
  fromMs: number | null;
  toMsExclusive: number | null;
}

/**
 * 起始日 / 结束日文本 → 半开区间 [起始日零点, 结束日次日零点)。
 * - 两端都不限 → { null, null }；
 * - 只给起始日 → [起始日零点, ∞)（结束不限）；
 * - 只给结束日 → (-∞, 结束日次日零点)；
 * - 起始晚于结束 → 原样返回（fromMs >= toMsExclusive，区间为空），
 *   查询语义为**空结果**（不交换两端，让用户看到条件确实无交集）。
 */
export function dateRangeToMs(
  fromText: string,
  toText: string,
  offsetMinutes: number,
): DateRangeMs {
  const from = normalizeDateText(fromText, '起始日期');
  const to = normalizeDateText(toText, '结束日期');
  if (from === null && to === null) return { fromMs: null, toMsExclusive: null };
  const fromMs = from === null ? null : localDayStartMs(from, offsetMinutes);
  const toMsExclusive =
    to === null ? null : localDayStartMs(to, offsetMinutes) + DAY_MS;
  return { fromMs, toMsExclusive };
}

/* --------------------------- where 片段与参数 --------------------------- */

/** 搜索条件输入（页面三个输入框的原样文本） */
export interface SearchQueryInput {
  keyword: string;
  fromDate: string;
  toDate: string;
}

/** buildSearchWhere 的产物：where 以 ' AND' 开头（可为空串），params 与 ? 一一对应 */
export interface BuiltSearchWhere {
  where: string;
  params: unknown[];
}

/**
 * 关键词 + 日期范围 → where 片段与参数。
 * - 关键词匹配 note / detail（JSON 字符串，含 foodName / drugName /
 *   vaccineName / dosage 等任意值）/ 活动类型中文名（t.name）；
 * - 片段结构全部为代码内固定字面量，外部输入只经 ? 占位符进入；
 * - 起始晚于结束 → fromMs >= toMsExclusive，半开区间条件天然恒假（空结果）。
 */
export function buildSearchWhere(
  input: SearchQueryInput,
  offsetMinutes: number,
): BuiltSearchWhere {
  const clauses: string[] = [];
  const params: unknown[] = [];

  const pattern = likePatternFor(input.keyword);
  if (pattern !== null) {
    clauses.push(
      "(r.note LIKE ? ESCAPE '\\' OR r.detail LIKE ? ESCAPE '\\' OR t.name LIKE ? ESCAPE '\\')",
    );
    params.push(pattern, pattern, pattern);
  }

  const { fromMs, toMsExclusive } = dateRangeToMs(
    input.fromDate,
    input.toDate,
    offsetMinutes,
  );
  if (fromMs !== null) {
    clauses.push('r.started_at >= ?');
    params.push(fromMs);
  }
  if (toMsExclusive !== null) {
    clauses.push('r.started_at < ?');
    params.push(toMsExclusive);
  }
  return { where: clauses.length === 0 ? '' : ` AND ${clauses.join(' AND ')}`, params };
}

/* --------------------------- 结果行文案 --------------------------- */

/** 搜索结果行：record 行 + JOIN 出的展示用类型字段（queries.searchRecords 产生） */
export interface SearchResultRow extends RecordRow {
  type_name: string | null;
  type_metric_kind: string | null;
  type_unit: string | null;
}

/** 结果行的时间文案：本地时区 YYYY-MM-DD HH:mm（offsetMinutes 缺省取设备时区） */
export function resultDateTimeText(ms: number, offsetMinutes?: number): string {
  const offset = offsetMinutes ?? -new Date(ms).getTimezoneOffset();
  const shifted = new Date(ms + offset * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())} ` +
    `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`
  );
}

/**
 * 结果行的值摘要：复用 format.lastValueText（与首页卡片 / 时间轴同一套格式化）。
 * 类型字段由 JOIN 得到；类型已被软删 / 不存在时返回空串（仍显示类型 id 兜底由 UI 处理）。
 */
export function resultValueSummary(row: SearchResultRow): string {
  if (row.type_metric_kind === null) return '';
  const type: ActivityTypeRow = {
    id: row.type_id,
    name: row.type_name ?? '',
    group_key: '',
    icon_key: null,
    color_key: null,
    metric_kind: row.type_metric_kind as MetricKind,
    unit: row.type_unit,
    input_schema: null,
    sort_order: 0,
    show_on_home: 0,
    is_builtin: 1,
    is_enabled: 1,
    user_modified: 0,
    is_deleted: 0,
    created_at: 0,
    updated_at: 0,
  };
  return lastValueText(type, row);
}
