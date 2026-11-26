/**
 * 数量输入框的快捷值（2026-11-26 P2，用户选择：面向不太会用 App 的人）。
 *
 * 只在「单位是 ml 的奶量类」内置项目上给固定候选，点一下直接填进输入框，
 * 用户仍可手动改。规则（唯一权威，单测 tests/amountPresets.test.ts，每条含负例）：
 *
 *  - formula（配方奶）/ breastmilk_bottle（母乳瓶喂）/ pump（挤奶）：
 *    60 / 90 / 120 / 150 / 180 ml
 *  - water（喝水）：30 / 60 / 90 / 120 ml
 *  - 其他类型（包括用户自定义的 volume 类型）：空数组，界面不显示快捷值
 *
 * 为什么按 typeId 白名单而不是按 metric_kind 一刀切：自定义 volume 类型的
 * 单位和量级完全由用户决定（比如喂药 2.5 ml），套用奶量档位会给出明显不合适的
 * 建议值。内置的四个 id 是 seed.ts 的稳定 id（testID / 导出格式都依赖它们）。
 *
 * 纯逻辑：不引入 RN / Expo（tests/purity.test.ts 守卫）。
 */

/** 奶量五档（ml） */
const ML_FIVE: ReadonlyArray<number> = [60, 90, 120, 150, 180];
/** 喝水四档（ml） */
const WATER_FOUR: ReadonlyArray<number> = [30, 60, 90, 120];
/** 空结果共用一份，避免每次渲染新建数组 */
const NONE: ReadonlyArray<number> = [];

const PRESETS_BY_TYPE: Readonly<Record<string, ReadonlyArray<number>>> = {
  formula: ML_FIVE,
  breastmilk_bottle: ML_FIVE,
  pump: ML_FIVE,
  water: WATER_FOUR,
};

/**
 * 返回该活动类型的数量快捷值；不适用时返回空数组（界面据此不渲染整排按钮）。
 * typeId / metricKind / unit 允许为 null / undefined（脏路由、旧数据），一律按
 * 「不适用」处理，不抛错。
 */
export function amountPresets(
  typeId: string | null | undefined,
  metricKind: string | null | undefined,
  unit: string | null | undefined,
): ReadonlyArray<number> {
  if (typeId === null || typeId === undefined) return NONE;
  if (metricKind !== 'volume') return NONE;
  // 快捷值以 ml 计；单位不是 ml（脏数据 / 未来自定义单位）时不显示，避免文案说谎
  if (unit !== 'ml') return NONE;
  return PRESETS_BY_TYPE[typeId] ?? NONE;
}
