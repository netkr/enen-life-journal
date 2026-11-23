/**
 * 内置活动类型种子数据（恰好 23 项）。
 *
 * - iconKey / colorKey 是语义键，不是任何图标库的名字；UI 层据此映射到
 *   @expo/vector-icons。本文件使用的语义键：
 *   iconKey: sleep / breastfeed / bottle / pump / solid_food / water / pee /
 *            diaper / stool / supplement / bath / temperature / medication /
 *            vaccine / symptom / height / weight / head_circumference
 *   colorKey: indigo / rose / amber / pink / orange / blue / yellow / teal /
 *             brown / green / red / cyan / purple / lime / emerald / sky /
 *             fuchsia / violet
 * - inputSchema 只描述该类型额外的 record.detail 字段，为 JSON 数组字符串；
 *   没有额外字段的写 null。
 * - createdAt / updatedAt 不写死在数据里，由 insertBuiltinActivityTypes 运行时填。
 */

import type { MetricKind } from './types.ts';

export interface BuiltinActivityType {
  id: string;
  name: string;
  groupKey: string;
  iconKey: string;
  colorKey: string;
  metricKind: MetricKind;
  unit: string | null;
  sortOrder: number;
  showOnHome: 0 | 1;
  /** JSON 数组字符串，列出 record.detail 的额外键；无额外字段为 null */
  inputSchema: string | null;
}

export const BUILTIN_ACTIVITY_TYPES: readonly BuiltinActivityType[] = [
  { id: 'sleep', name: '睡眠', groupKey: 'sleep', iconKey: 'sleep', colorKey: 'indigo', metricKind: 'duration', unit: null, sortOrder: 10, showOnHome: 1, inputSchema: null },
  { id: 'breastfeed', name: '母乳亲喂', groupKey: 'feeding', iconKey: 'breastfeed', colorKey: 'rose', metricKind: 'duration', unit: null, sortOrder: 20, showOnHome: 1, inputSchema: '["leftMinutes","rightMinutes","startSide"]' },
  { id: 'formula', name: '配方奶', groupKey: 'feeding', iconKey: 'bottle', colorKey: 'amber', metricKind: 'volume', unit: 'ml', sortOrder: 30, showOnHome: 1, inputSchema: null },
  { id: 'breastmilk_bottle', name: '母乳瓶喂', groupKey: 'feeding', iconKey: 'bottle', colorKey: 'pink', metricKind: 'volume', unit: 'ml', sortOrder: 40, showOnHome: 1, inputSchema: null },
  { id: 'solid', name: '辅食', groupKey: 'feeding', iconKey: 'solid_food', colorKey: 'orange', metricKind: 'text', unit: null, sortOrder: 50, showOnHome: 1, inputSchema: '["foodName","amountRatio"]' },
  { id: 'water', name: '喝水', groupKey: 'feeding', iconKey: 'water', colorKey: 'blue', metricKind: 'volume', unit: 'ml', sortOrder: 60, showOnHome: 1, inputSchema: null },
  { id: 'pee', name: '小便', groupKey: 'diaper', iconKey: 'pee', colorKey: 'yellow', metricKind: 'count', unit: null, sortOrder: 70, showOnHome: 1, inputSchema: '["amountRatio"]' },
  { id: 'diaper', name: '换尿布', groupKey: 'diaper', iconKey: 'diaper', colorKey: 'teal', metricKind: 'count', unit: null, sortOrder: 80, showOnHome: 1, inputSchema: '["diaperKind"]' },
  { id: 'stool', name: '大便', groupKey: 'diaper', iconKey: 'stool', colorKey: 'brown', metricKind: 'count', unit: null, sortOrder: 90, showOnHome: 1, inputSchema: '["amountRatio","consistency","color"]' },
  { id: 'vitamin_ad', name: '维生素 AD', groupKey: 'supplement', iconKey: 'supplement', colorKey: 'green', metricKind: 'count', unit: null, sortOrder: 100, showOnHome: 1, inputSchema: '["dosage"]' },
  { id: 'iron', name: '铁', groupKey: 'supplement', iconKey: 'supplement', colorKey: 'red', metricKind: 'count', unit: null, sortOrder: 110, showOnHome: 1, inputSchema: '["dosage"]' },
  { id: 'bath', name: '洗澡', groupKey: 'care', iconKey: 'bath', colorKey: 'cyan', metricKind: 'count', unit: null, sortOrder: 120, showOnHome: 1, inputSchema: null },
  { id: 'pump', name: '挤奶', groupKey: 'feeding', iconKey: 'pump', colorKey: 'purple', metricKind: 'volume', unit: 'ml', sortOrder: 130, showOnHome: 0, inputSchema: '["durationMinutes"]' },
  { id: 'puree', name: '果泥', groupKey: 'supplement', iconKey: 'supplement', colorKey: 'lime', metricKind: 'count', unit: null, sortOrder: 140, showOnHome: 0, inputSchema: '["dosage"]' },
  { id: 'calcium', name: '钙', groupKey: 'supplement', iconKey: 'supplement', colorKey: 'emerald', metricKind: 'count', unit: null, sortOrder: 150, showOnHome: 0, inputSchema: '["dosage"]' },
  { id: 'dha', name: 'DHA', groupKey: 'supplement', iconKey: 'supplement', colorKey: 'sky', metricKind: 'count', unit: null, sortOrder: 160, showOnHome: 0, inputSchema: '["dosage"]' },
  { id: 'temperature', name: '体温', groupKey: 'health', iconKey: 'temperature', colorKey: 'red', metricKind: 'measure', unit: '℃', sortOrder: 170, showOnHome: 0, inputSchema: '["method"]' },
  { id: 'medication', name: '用药', groupKey: 'health', iconKey: 'medication', colorKey: 'fuchsia', metricKind: 'text', unit: null, sortOrder: 180, showOnHome: 0, inputSchema: '["drugName","dosage","route"]' },
  { id: 'vaccine', name: '疫苗接种', groupKey: 'health', iconKey: 'vaccine', colorKey: 'green', metricKind: 'text', unit: null, sortOrder: 190, showOnHome: 0, inputSchema: '["vaccineName","doseNumber","site"]' },
  { id: 'symptom', name: '症状/就医', groupKey: 'health', iconKey: 'symptom', colorKey: 'orange', metricKind: 'text', unit: null, sortOrder: 200, showOnHome: 0, inputSchema: '["symptom","severity"]' },
  { id: 'height', name: '身高', groupKey: 'growth', iconKey: 'height', colorKey: 'violet', metricKind: 'measure', unit: 'cm', sortOrder: 210, showOnHome: 0, inputSchema: null },
  { id: 'weight', name: '体重', groupKey: 'growth', iconKey: 'weight', colorKey: 'blue', metricKind: 'measure', unit: 'kg', sortOrder: 220, showOnHome: 0, inputSchema: null },
  { id: 'head_circumference', name: '头围', groupKey: 'growth', iconKey: 'head_circumference', colorKey: 'cyan', metricKind: 'measure', unit: 'cm', sortOrder: 230, showOnHome: 0, inputSchema: null },
];

/** 插入种子所需的最小数据库接口（与 expo-sqlite / node:sqlite 均可适配） */
export interface SeedDb {
  run(sql: string, params?: readonly unknown[]): void;
}

/**
 * 内置活动类型的插入语句。
 *
 * `ON CONFLICT(id) DO NOTHING` 是**升级对账**的关键（PRD §4.2「升级对账规则」）：
 * 版本升级再跑种子时，已存在的内置项（尤其是用户删过 / 改过的 `user_modified=1`
 * 项）**不得被复活或覆盖**——用户改过名 / 隐藏过 / 删过的意图优先于内置默认值。
 * 新版本新增的内置项 id 不存在，才会被插入。seed.ts 与 migrations 都不做 UPDATE。
 */
const INSERT_SQL = `INSERT INTO activity_type (
  id, name, group_key, icon_key, color_key, metric_kind, unit, input_schema,
  sort_order, show_on_home, is_builtin, is_enabled, user_modified, is_deleted,
  created_at, updated_at
) VALUES (
  ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 0, 0, ?, ?
) ON CONFLICT(id) DO NOTHING`;

/** 插入全部内置活动类型；时间戳用 now（缺省取当前时间），is_builtin=1、启用、未软删。
 *  已存在的 id 跳过（不覆盖用户改动，见上面的对账说明）。 */
export function insertBuiltinActivityTypes(db: SeedDb, now: number = Date.now()): void {
  for (const t of BUILTIN_ACTIVITY_TYPES) {
    db.run(INSERT_SQL, [
      t.id,
      t.name,
      t.groupKey,
      t.iconKey,
      t.colorKey,
      t.metricKind,
      t.unit,
      t.inputSchema,
      t.sortOrder,
      t.showOnHome,
      now,
      now,
    ]);
  }
}
