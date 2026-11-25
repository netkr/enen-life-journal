/**
 * 「备忘 → 倒数日」的纯计算（2026-11-24）。
 *
 * 纯逻辑：不引入任何 React Native / Expo 模块（tests/purity.test.ts 守卫）。
 * 日期口径**不另写一套**：
 *  - 自然日相差天数 → src/logic/age.ts 的 ymdDayNumber（UTC 日历日序号相减，
 *    与疫苗页「逾期 N 天」完全同一个函数，见 src/logic/vaccineSchedule.ts）；
 *  - 今天的本地日期键 → src/logic/recordTime.ts 的 localDayKey（本地自然日，
 *    与时间轴 / 概览同一口径）。
 *
 * 计数规则（PRD「备忘 / 倒数日」一节是唯一权威描述）：
 *  - 目标日已过 → 相差自然日数为 N：默认「<标题>已经 N 天」；
 *    开了「起始日算第 1 天」→「<标题>第 N+1 天」；
 *  - 目标日在未来 → 「距<标题>还有 N 天」；
 *  - 目标日就是今天 → 「<标题>就是今天」（不显示大数字）。
 *  - 数字一律按本地自然日计算，与时分无关。
 *
 * 派生项「<宝宝名>出生第 N 天」由宝宝生日推出（N = 相差天数 + 1，出生当天是
 * 第 1 天），不入库、不可改标题；生日未填 / 脏数据时不产生派生项。
 */

import { ymdDayNumber } from './age.ts';
import { localDayKey } from './recordTime.ts';

/** 标题长度上限（按码点计数，避免把 emoji 拆成两半判定超长） */
export const COUNTDOWN_TITLE_MAX = 30;

/** 派生项（出生第 N 天）的固定 id：不入库，只用于渲染 key / testID 拼接 */
export const DERIVED_BIRTHDAY_ID = 'derived-birthday';

const WEEKDAYS: readonly string[] = [
  '星期日',
  '星期一',
  '星期二',
  '星期三',
  '星期四',
  '星期五',
  '星期六',
];

/* ------------------------------ 校验 ------------------------------ */

/**
 * 目标日期是否为合法的 'YYYY-MM-DD' 真实日历日。
 * 用 ymdDayNumber 做唯一判定（格式 + 2 月 30 日这类不存在的日期都会被拒），
 * 不另写正则之外的日历逻辑。
 */
export function isValidCountdownDate(date: string): boolean {
  try {
    ymdDayNumber(date);
    return true;
  } catch {
    return false;
  }
}

/**
 * 标题校验：返回错误文案；合法返回 null。
 * 规则只有两条：去首尾空白后不能为空、长度 ≤ COUNTDOWN_TITLE_MAX。
 */
export function validateCountdownTitle(title: string): string | null {
  const trimmed = title.trim();
  if (trimmed.length === 0) return '请填写标题';
  if (Array.from(trimmed).length > COUNTDOWN_TITLE_MAX) {
    return `标题最多 ${COUNTDOWN_TITLE_MAX} 个字`;
  }
  return null;
}

/** 写入前的标题归一（与校验同一份 trim 规则） */
export function normalizeCountdownTitle(title: string): string {
  return title.trim();
}

/* ------------------------------ 日期工具 ------------------------------ */

/** 今天（本地自然日）的 'YYYY-MM-DD'，口径同时间轴 / 概览 */
export function countdownToday(nowMs: number, offsetMinutes: number): string {
  return localDayKey(nowMs, offsetMinutes);
}

/**
 * 目标日与今天相差的自然日数：today - target。
 * 正数 = 目标日已过去 N 天；0 = 今天；负数 = 未来。
 * 日期非法（格式错 / 不存在的日历日）时抛出 Error——绝不静默进位。
 */
export function countdownDays(targetDate: string, today: string): number {
  return ymdDayNumber(today) - ymdDayNumber(targetDate);
}

/** 「2025-4-25 星期五」（不补零，与参考截图的「起始日」行一致） */
export function countdownDateLabel(date: string): string {
  const dayNumber = ymdDayNumber(date);
  const d = new Date(dayNumber * 86_400_000);
  return `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()} ${WEEKDAYS[d.getUTCDay()]}`;
}

/* ------------------------------ 展示文案 ------------------------------ */

export type CountdownDirection = 'past' | 'today' | 'future';

export interface CountdownParts {
  direction: CountdownDirection;
  /** 左侧标签（不含数字），如「戒烟已经」「距结婚纪念日还有」；今天时就是标题 */
  label: string;
  /** 右侧大数字；今天为 null（不显示数字） */
  days: number | null;
  /** 数字单位（「天」）；今天为「今天」 */
  unit: string;
  /** 完整一句话：无障碍文案 + 冒烟断言用（如「戒烟已经 579 天」） */
  text: string;
  /** 日期说明行：「起始日: 2025-4-25 星期五」/「目标日: …」 */
  dateNote: string;
}

/** 计算展示所需的标题 / 目标日 / 计数口径 */
export interface CountdownLike {
  title: string;
  /** 目标日期 'YYYY-MM-DD' */
  targetDate: string;
  /** 起始日算第 1 天：已过去的项目显示 N+1 */
  countFromOne: boolean;
}

/** 单条倒数日的展示分段（日期非法时抛出，调用方须保证已校验） */
export function countdownParts(item: CountdownLike, today: string): CountdownParts {
  const diff = countdownDays(item.targetDate, today);
  const title = item.title;
  const dateNote = `${diff < 0 ? '目标日' : '起始日'}: ${countdownDateLabel(item.targetDate)}`;
  if (diff === 0) {
    return {
      direction: 'today',
      label: title,
      days: null,
      unit: '今天',
      text: `${title}就是今天`,
      dateNote,
    };
  }
  if (diff < 0) {
    const days = -diff;
    return {
      direction: 'future',
      label: `距${title}还有`,
      days,
      unit: '天',
      text: `距${title}还有 ${days} 天`,
      dateNote,
    };
  }
  if (item.countFromOne) {
    const days = diff + 1;
    return {
      direction: 'past',
      label: `${title}第`,
      days,
      unit: '天',
      text: `${title}第 ${days} 天`,
      dateNote,
    };
  }
  return {
    direction: 'past',
    label: `${title}已经`,
    days: diff,
    unit: '天',
    text: `${title}已经 ${diff} 天`,
    dateNote,
  };
}

/* ------------------------------ 派生项 ------------------------------ */

export interface DerivedCountdown {
  id: typeof DERIVED_BIRTHDAY_ID;
  /** 左侧标签：「<宝宝名>出生第」 */
  title: string;
  /** 出生当天算第 1 天 */
  days: number;
  /** 完整一句话：「<宝宝名>出生第 N 天」 */
  text: string;
  /** 「起始日: 2025-4-25 星期五」 */
  dateNote: string;
}

/**
 * 内置派生项「<宝宝名>出生第 N 天」。
 * - 生日未填 / 非法 / 晚于今天 → null（不显示，也不入库）；
 * - N = 出生日到今天相差的自然日数 + 1（出生当天 = 第 1 天），口径与疫苗页
 *   的 ymdDayNumber 一致；
 * - 宝宝名为空时回退「宝宝」。
 */
export function derivedBirthdayCountdown(params: {
  babyName: string | null | undefined;
  birthdayDate: string | null | undefined;
  today: string;
}): DerivedCountdown | null {
  const birthday = params.birthdayDate;
  if (birthday === null || birthday === undefined || birthday.length === 0) return null;
  if (!isValidCountdownDate(birthday)) return null;
  const diff = countdownDays(birthday, params.today);
  if (diff < 0) return null;
  const name = (params.babyName ?? '').trim() === '' ? '宝宝' : (params.babyName ?? '').trim();
  const days = diff + 1;
  return {
    id: DERIVED_BIRTHDAY_ID,
    title: `${name}出生第`,
    days,
    text: `${name}出生第 ${days} 天`,
    dateNote: `起始日: ${countdownDateLabel(birthday)}`,
  };
}

/* ------------------------------ 列表 / 置顶 ------------------------------ */

/** 用户自己建的倒数日（与 DB 行一一对应，snake_case 行由 queries 层转换） */
export interface CountdownItem {
  id: string;
  title: string;
  /** 目标日期 'YYYY-MM-DD' */
  targetDate: string;
  countFromOne: boolean;
  pinned: boolean;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  isDeleted: 0 | 1;
}

/** 列表顺序：sort_order 升序，同序按 created_at 升序（稳定、可复现） */
export function sortCountdowns(items: readonly CountdownItem[]): CountdownItem[] {
  return [...items].sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/**
 * 用户置顶项：同一时间最多一个（写入时由 queries.setCountdownPinned 保证）。
 * 脏数据（多条 pinned=1）时取排序最靠前的一条，绝不抛错也不渲染两个置顶。
 */
export function resolvePinnedItem(items: readonly CountdownItem[]): CountdownItem | null {
  const pinned = sortCountdowns(items.filter((it) => it.pinned && it.isDeleted === 0));
  return pinned[0] ?? null;
}

export interface CountdownHero {
  /** 'derived' = 内置出生天数；'item' = 用户置顶项 */
  kind: 'derived' | 'item';
  /** 派生项固定为 DERIVED_BIRTHDAY_ID；用户项为其 id */
  id: string;
  label: string;
  days: number | null;
  unit: string;
  text: string;
  dateNote: string;
}

/**
 * 置顶大卡取哪一条：用户显式置顶项优先；没有置顶项时用内置出生天数派生项
 * （用户没设置其他置顶时它默认置顶）；两者都没有时返回 null。
 */
export function resolveCountdownHero(params: {
  items: readonly CountdownItem[];
  babyName: string | null | undefined;
  birthdayDate: string | null | undefined;
  today: string;
}): CountdownHero | null {
  const pinned = resolvePinnedItem(params.items);
  if (pinned !== null) {
    const parts = countdownParts(pinned, params.today);
    return {
      kind: 'item',
      id: pinned.id,
      label: parts.label,
      days: parts.days,
      unit: parts.unit,
      text: parts.text,
      dateNote: parts.dateNote,
    };
  }
  const derived = derivedBirthdayCountdown({
    babyName: params.babyName,
    birthdayDate: params.birthdayDate,
    today: params.today,
  });
  if (derived === null) return null;
  return {
    kind: 'derived',
    id: derived.id,
    label: derived.title,
    days: derived.days,
    unit: '天',
    text: derived.text,
    dateNote: derived.dateNote,
  };
}

/** 大卡下方的横条列表：去掉已置顶的那一条，其余按 sort_order 排 */
export function countdownRows(
  items: readonly CountdownItem[],
  hero: CountdownHero | null,
): CountdownItem[] {
  const live = sortCountdowns(items.filter((it) => it.isDeleted === 0));
  if (hero === null || hero.kind === 'derived') return live;
  return live.filter((it) => it.id !== hero.id);
}

/**
 * 派生项在列表里的补充位置：用户置顶项占了大卡时，内置「出生第 N 天」仍要能看到，
 * 所以它以普通横条行出现在列表最上方（不可编辑 / 不可删除）。
 * 大卡已经是派生项、或没有宝宝生日时返回 null。
 */
export function countdownDerivedRow(params: {
  items: readonly CountdownItem[];
  babyName: string | null | undefined;
  birthdayDate: string | null | undefined;
  today: string;
}): DerivedCountdown | null {
  const hero = resolveCountdownHero(params);
  if (hero === null || hero.kind !== 'item') return null;
  return derivedBirthdayCountdown({
    babyName: params.babyName,
    birthdayDate: params.birthdayDate,
    today: params.today,
  });
}

/** 备忘页子项目摘要：优先显示置顶项文案；没有置顶但有条目时用第一条；全空 → null */
export function memoCountdownSummary(params: {
  items: readonly CountdownItem[];
  babyName: string | null | undefined;
  birthdayDate: string | null | undefined;
  today: string;
}): string | null {
  const hero = resolveCountdownHero(params);
  if (hero !== null) return hero.text;
  const rows = sortCountdowns(params.items.filter((it) => it.isDeleted === 0));
  const first = rows[0];
  if (first === undefined) return null;
  return countdownParts(first, params.today).text;
}
