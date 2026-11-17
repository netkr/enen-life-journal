/**
 * activity_type.input_schema 的解析与已知 detail 键的展示选项（纯逻辑，无 RN 依赖）。
 */

/**
 * inputSchema（JSON 数组字符串，元素是 detail 键名，顺序即表单顺序）→ 键名数组。
 * null / 非数组 / 含非字符串元素 / 脏 JSON 一律尽量收敛（合法元素保留），
 * 绝不让录入表单崩掉。
 */
export function parseInputSchema(schemaJson: string | null): string[] {
  if (schemaJson === null) return [];
  try {
    const parsed: unknown = JSON.parse(schemaJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((k): k is string => typeof k === 'string');
  } catch {
    return [];
  }
}

/** 已知 detail 键 → 胶囊选项；不在表内的键渲染文本输入 */
export const DETAIL_PILL_OPTIONS: Readonly<Record<string, readonly string[]>> = {
  amountRatio: ['少', '中', '多'],
  consistency: ['膏', '干', '稀'],
  color: ['黄', '绿', '棕', '黑', '白'],
  method: ['腋', '额', '耳', '肛'],
  severity: ['轻', '中', '重'],
};

/** 已知 detail 键的中文表单标签；未知键直接显示键名本身 */
export const DETAIL_LABELS: Readonly<Record<string, string>> = {
  amountRatio: '量',
  consistency: '性状',
  color: '颜色',
  method: '测量部位',
  severity: '程度',
  leftMinutes: '左侧（分钟）',
  rightMinutes: '右侧（分钟）',
  startSide: '起始侧',
  dosage: '剂量',
  diaperKind: '尿布类型',
  durationMinutes: '时长（分钟）',
  foodName: '食物',
  drugName: '药名',
  vaccineName: '疫苗名称',
  doseNumber: '剂次',
  site: '接种部位',
  symptom: '症状',
  route: '给药途径',
};

/** detail 键 → 表单标签；未知键回退键名 */
export function detailLabel(key: string): string {
  return DETAIL_LABELS[key] ?? key;
}
