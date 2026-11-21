/**
 * 首页卡片流的分组（2026-11-22 首页改版）。
 *
 * 按 `group_key` 分组，组的顺序 = 组内最小 `sort_order`；组内保持传入顺序
 * （调用方传的是 listActivityTypes 的 sort_order 升序结果）。
 * 未知 groupKey（自定义分组）回退到「其他」，排在最后，不丢卡片。
 *
 * 纯逻辑：不引入 RN / Expo（tests/purity.test.ts 守卫）。
 */

import type { ActivityTypeRow } from '../db/types.ts';

/** groupKey → 中文小标题（PRD §4.2 的七个内置分组） */
export const GROUP_LABELS: Readonly<Record<string, string>> = {
  feeding: '喂养',
  sleep: '睡眠',
  diaper: '排便',
  supplement: '补充剂',
  care: '护理',
  health: '健康',
  growth: '生长',
};

/** 未知分组的兜底标题 */
export const FALLBACK_GROUP_LABEL = '其他';

export interface TypeGroup {
  /** 分组键（未知键原样保留，用于取色时回退） */
  groupKey: string;
  /** 小标题文案 */
  label: string;
  /** 组内类型，保持传入顺序 */
  types: ActivityTypeRow[];
}

/** 分组标题；未知键回退 FALLBACK_GROUP_LABEL */
export function groupLabelFor(groupKey: string): string {
  return GROUP_LABELS[groupKey] ?? FALLBACK_GROUP_LABEL;
}

/**
 * 把首页类型按 group_key 分组：组顺序 = 组内最小 sort_order，
 * 同 sort_order 时按分组键首次出现顺序（稳定）；未知分组排最后。
 */
export function groupHomeTypes(types: ReadonlyArray<ActivityTypeRow>): TypeGroup[] {
  const byKey = new Map<string, TypeGroup>();
  const minSort = new Map<string, number>();
  const order: string[] = [];

  for (const t of types) {
    const key = t.group_key;
    const existing = byKey.get(key);
    if (existing === undefined) {
      byKey.set(key, { groupKey: key, label: groupLabelFor(key), types: [t] });
      minSort.set(key, t.sort_order);
      order.push(key);
    } else {
      existing.types.push(t);
      const prev = minSort.get(key);
      if (prev === undefined || t.sort_order < prev) minSort.set(key, t.sort_order);
    }
  }

  return order
    .map((key) => byKey.get(key) as TypeGroup)
    .sort((a, b) => {
      const ka = a.groupKey in GROUP_LABELS ? 0 : 1;
      const kb = b.groupKey in GROUP_LABELS ? 0 : 1;
      if (ka !== kb) return ka - kb; // 未知分组排最后
      const sa = minSort.get(a.groupKey) ?? Number.MAX_SAFE_INTEGER;
      const sb = minSort.get(b.groupKey) ?? Number.MAX_SAFE_INTEGER;
      return sa - sb;
    });
}
