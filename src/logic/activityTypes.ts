/**
 * 项目管理（新建 / 删除 / 首页显示）的纯逻辑（2026-11-23 提交 3）。
 *
 * 不引入任何 React Native / Expo 模块（tests/purity.test.ts 守卫）。
 * 分组与组名复用 src/logic/groups.ts 的 7 个内置分组，不另写一份。
 *
 * 设计约束（PRD §4.2）：
 * - 名称必填、去首尾空格、不能与**未删除**的项目重名（已删除项目不占名字，
 *   便于「删掉重建」；恢复时若撞名由调用方按恢复顺序决定，本模块不管）；
 * - 颜色跟随分组（`groupColor`），不让用户自选——这样对比度守卫（118 对）
 *   继续成立，不会引入未复算的颜色；
 * - 新项目排到所在分组的末尾（sort_order = 组内最大值 + STEP），
 *   组顺序仍由「组内最小 sort_order」决定（groups.ts）；
 * - id 沿用仓库现有风格：前缀 + 时间戳 36 进制 + 随机段（见 store 的 newRecordId）。
 */

import type { ActivityTypeRow, MetricKind } from '../db/types.ts';
import { GROUP_LABELS } from './groups.ts';

/** 新建项目可选的记录方式（PRD §4.2 自定义项目） */
export interface MetricKindOption {
  kind: MetricKind;
  label: string;
  /** 是否需要填单位（只有 volume 需要） */
  needsUnit: boolean;
}

export const METRIC_KIND_OPTIONS: readonly MetricKindOption[] = [
  { kind: 'count', label: '次数', needsUnit: false },
  { kind: 'duration', label: '时长', needsUnit: false },
  { kind: 'volume', label: '数值', needsUnit: true },
  { kind: 'text', label: '文字', needsUnit: false },
];

/** 分组键（顺序 = PRD §4.2 的七个分组，与 groups.ts 的 GROUP_LABELS 同源） */
export const GROUP_KEYS: readonly string[] = Object.keys(GROUP_LABELS);

/** 新建项目可选的预设图标（语义键 → MaterialCommunityIcons，经 iconMap.ts 映射） */
export const PRESET_ICON_KEYS: readonly string[] = [
  'sleep',
  'bottle',
  'solid_food',
  'water',
  'supplement',
  'bath',
  'temperature',
  'medication',
  'symptom',
  'weight',
  'heart',
  'star',
];

/** 预设图标的中文名（项目管理页图标网格的无障碍标签 / 小字） */
export const PRESET_ICON_LABELS: Readonly<Record<string, string>> = {
  sleep: '睡眠',
  bottle: '奶瓶',
  solid_food: '辅食',
  water: '喝水',
  supplement: '营养品',
  bath: '洗澡',
  temperature: '体温',
  medication: '用药',
  symptom: '就医',
  weight: '体重',
  heart: '爱心',
  star: '星星',
};

/** 新项目排到组内末尾时，与组内最大 sort_order 的步长（与 seed 的 10 间隔一致） */
export const SORT_ORDER_STEP = 10;

/** 名称归一：去掉首尾空格（内部空格保留） */
export function normalizeTypeName(raw: string): string {
  return raw.trim();
}

export type DraftValidation =
  | { ok: true; name: string; unit: string | null }
  | { ok: false; message: string };

/** 新建项目的输入（页面表单的原样值） */
export interface NewTypeDraft {
  name: string;
  metricKind: MetricKind;
  groupKey: string;
  unit: string;
  iconKey: string;
}

/**
 * 校验新建项目草稿。返回归一后的名称与单位（非 volume 一律 null）。
 * liveTypes 只传**未删除**的项目（重名判定不含已删除项）。
 */
export function validateNewTypeDraft(
  draft: NewTypeDraft,
  liveTypes: ReadonlyArray<Pick<ActivityTypeRow, 'name'>>,
): DraftValidation {
  const name = normalizeTypeName(draft.name);
  if (name === '') return { ok: false, message: '请填写项目名称' };
  const duplicated = liveTypes.some((t) => normalizeTypeName(t.name) === name);
  if (duplicated) return { ok: false, message: '已有同名项目，请换一个名称' };

  if (!METRIC_KIND_OPTIONS.some((o) => o.kind === draft.metricKind)) {
    return { ok: false, message: '请选择记录方式' };
  }
  if (!GROUP_KEYS.includes(draft.groupKey)) {
    return { ok: false, message: '请选择分组' };
  }
  if (!PRESET_ICON_KEYS.includes(draft.iconKey)) {
    return { ok: false, message: '请选择一个图标' };
  }

  const needsUnit = METRIC_KIND_OPTIONS.find((o) => o.kind === draft.metricKind)?.needsUnit ?? false;
  if (needsUnit) {
    const unit = draft.unit.trim();
    if (unit === '') return { ok: false, message: '数值型项目请填写单位（如 ml / g）' };
    return { ok: true, name, unit };
  }
  return { ok: true, name, unit: null };
}

/**
 * 新项目在所在分组末尾的 sort_order：组内最大 + STEP；
 * 该分组还没有项目时，用全体最大值 + STEP（此时它也是该组唯一一项，
 * 组顺序按 groups.ts 的规则自然排到最后）。
 */
export function nextSortOrderForGroup(
  allTypes: ReadonlyArray<Pick<ActivityTypeRow, 'group_key' | 'sort_order'>>,
  groupKey: string,
): number {
  let maxInGroup: number | null = null;
  let maxOverall: number | null = null;
  for (const t of allTypes) {
    if (maxOverall === null || t.sort_order > maxOverall) maxOverall = t.sort_order;
    if (t.group_key !== groupKey) continue;
    if (maxInGroup === null || t.sort_order > maxInGroup) maxInGroup = t.sort_order;
  }
  const base = maxInGroup ?? maxOverall ?? 0;
  return base + SORT_ORDER_STEP;
}

/**
 * 生成新项目 id：`custom_` + 时间戳 36 进制 + 随机段。
 * 与现有 id 冲突时追加序号（单机自增场景下不会发生，但绝不返回重复 id）。
 */
export function makeCustomTypeId(
  existingIds: ReadonlyArray<string>,
  nowMs: number,
  randomSuffix: string,
): string {
  const taken = new Set(existingIds);
  const base = `custom_${nowMs.toString(36)}_${randomSuffix}`;
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}_${n}`)) n += 1;
  return `${base}_${n}`;
}

/** 项目是否可删除（本仓库允许删除内置项，这里只排除「已经删除」的重复操作） */
export function canDeleteType(type: Pick<ActivityTypeRow, 'is_deleted'>): boolean {
  return type.is_deleted === 0;
}
