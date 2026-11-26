/**
 * 「备忘 → 备忘录」的纯计算（2026-11-25）。
 *
 * 纯逻辑：不引入任何 React Native / Expo 模块（tests/purity.test.ts 守卫），
 * 也不直接依赖数据库——DB 行到 NoteItem 的转换由调用方完成。
 *
 * 长度一律按 **Unicode 码点**计数（`[...s].length`），避免把 emoji 拆成两半
 * 判定超长；截断同理，按码点切分后再补「…」。
 */

import { formatClock } from './format.ts';
import { localParts } from './recordTime.ts';

/** 标题长度上限（按码点计数） */
export const NOTE_TITLE_MAX = 50;

/** 正文长度上限（按码点计数） */
export const NOTE_BODY_MAX = 5000;

/** 显示标题的截断上限（从正文首行派生标题时用） */
const DISPLAY_TITLE_MAX = 30;

/** 预览行的截断上限 */
const PREVIEW_MAX = 60;

/** 备忘录条目（与 DB 行一一对应，camelCase；snake_case 行由调用方转换） */
export interface NoteItem {
  id: string;
  title: string;
  body: string;
  createdAt: number;
  updatedAt: number;
  isDeleted: 0 | 1;
}

/* ------------------------------ 工具 ------------------------------ */

/** 按码点计数 */
function codePointLength(s: string): number {
  return [...s].length;
}

/** 按码点截断，超出时补「…」（不超长时原样返回） */
function truncate(s: string, max: number): string {
  const chars = [...s];
  if (chars.length <= max) return s;
  return chars.slice(0, max).join('') + '…';
}

/** 按行切分后去掉空行（每行先 trim）；保留行内文字 */
function nonEmptyLines(s: string): string[] {
  return s
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/* ------------------------------ 校验 ------------------------------ */

export type ValidateNoteResult =
  | { ok: true; title: string; body: string }
  | { ok: false; error: string };

/**
 * 写入前的校验与归一：title / body 先 trim（body 只去首尾空白，内部换行保留），
 * 两者都为空 → 拒绝；任一超长 → 拒绝。合法时返回归一后的值。
 */
export function validateNoteInput(input: { title: string; body: string }): ValidateNoteResult {
  const title = input.title.trim();
  const body = input.body.trim();
  if (title === '' && body === '') {
    return { ok: false, error: '标题和正文不能都为空' };
  }
  if (codePointLength(title) > NOTE_TITLE_MAX) {
    return { ok: false, error: `标题最多 ${NOTE_TITLE_MAX} 个字` };
  }
  if (codePointLength(body) > NOTE_BODY_MAX) {
    return { ok: false, error: `正文最多 ${NOTE_BODY_MAX} 个字` };
  }
  return { ok: true, title, body };
}

/* ------------------------------ 展示文案 ------------------------------ */

/**
 * 列表 / 摘要用的标题：
 * - title trim 后非空 → 用它；
 * - 否则取 body 第一行非空行（trim），超过 30 码点截断加「…」；
 * - 两者都为空 → 「无标题」。
 */
export function noteDisplayTitle(note: { title: string; body: string }): string {
  const title = note.title.trim();
  if (title !== '') return title;
  const first = nonEmptyLines(note.body)[0];
  if (first === undefined) return '无标题';
  return truncate(first, DISPLAY_TITLE_MAX);
}

/**
 * 列表第二行预览：
 * - title 非空 → 取 body 第一行非空行；
 * - title 为空 → 取 body 第二行非空行（第一行已当标题）；
 * - 折叠连续空白，超过 60 码点截断加「…」；没有可用行 → ''。
 */
export function notePreview(note: { title: string; body: string }): string {
  const lines = nonEmptyLines(note.body);
  const line = note.title.trim() !== '' ? lines[0] : lines[1];
  if (line === undefined) return '';
  const collapsed = line.replace(/\s+/g, ' ').trim();
  if (collapsed === '') return '';
  return truncate(collapsed, PREVIEW_MAX);
}

/**
 * 备忘页备忘录子项目摘要：没有条目 → null；
 * 否则「共 N 条 · 最近：<最近 updatedAt 那条的显示标题>」。
 * 排序口径与 listNotes 一致（updated_at 倒序，同值按 createdAt 倒序、id 升序），
 * 保证同一份数据得到同一句摘要。
 */
export function memoNoteSummary(notes: readonly NoteItem[]): string | null {
  if (notes.length === 0) return null;
  const latest = [...notes].sort((a, b) => {
    if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
    if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  })[0]!;
  return `共 ${notes.length} 条 · 最近：${noteDisplayTitle(latest)}`;
}

/**
 * 列表卡片右下角的「最后修改时间」（2026-11-26 改，用户真机反馈）：
 * 一律完整日期 + 时间「YYYY-MM-DD HH:mm」，不再按「今天 / 其他日期」分叉
 * （旧实现今天只显示时:分、其他日期不显示年份）。
 *
 * - 日期部分用 `localParts` 按显式 offsetMinutes 取本地墙钟，月 / 日补零；
 * - 时间部分复用 `formatClock`，遵守用户的 12 / 24 小时设置（12 小时制带「上午 / 下午」）；
 * - 不依赖 nowMs：同一时刻在任何一天显示同一串文案。
 */
export function noteUpdatedAtLabel(
  updatedAtMs: number,
  offsetMinutes: number,
  clockFormat: '12' | '24',
): string {
  const p = localParts(updatedAtMs, offsetMinutes);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${p.year}-${pad(p.month)}-${pad(p.day)}`;
  return `${date} ${formatClock(updatedAtMs, clockFormat, offsetMinutes)}`;
}
