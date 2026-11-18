/**
 * CSV 导出（PRD §4.10 轨道 2：给人看 / 给 Excel 用的「干净 CSV」）。
 *
 * 纯逻辑：不 import RN/Expo，只依赖 Db 接口（src/db/db.ts）与行类型。
 *
 * 按 PRD §4.10 的 8 个类型族给列；固定输出全部类型（含空表头）；
 * 文件内容以 UTF-8 BOM（\uFEFF）开头（防 Excel 中文乱码）。
 *
 * 对标产品缺陷的修正（PRD §4.10 表）在本文件的落点：
 * - 缺陷 1（数值与单位混一格）→ 数值（amount）与单位（unit）分列；
 * - 缺陷 2（次数塞进备注）→ 独立的 `次数` 列（record.count），备注只放 note；
 * - 缺陷 3（同一列两种语义）→ 量 / 性状 / 颜色各自独立成列，来自 detail 的对应键；
 * - 缺陷 5（列冗余）→ 每个类型族固定最小必要列集；
 * - 缺陷 7（时间无时区）→ ISO 8601 带本地偏移（2026-03-01T02:45:00+08:00）。
 *
 * 注意（与 PRD 缺陷 6 的取舍）：PRD 建议「导出前清洗换行符」，但本任务规范
 * 明确要求含换行的字段按 RFC 4180 加引号原样保留（见 csvField），故此处
 * **不做**换行转空格的清洗，转义层保证安全性；PRD 措辞需相应对齐。
 *
 * 未映射进 CSV 列的 detail 键（如用药 route、疫苗 site、症状 severity）不在
 * CSV 中输出、也不塞进备注（缺陷 2/3 的教训）；它们在轨道 1 的 JSON 完整备份里
 * 无损保留。
 */

import type { Db } from '../db/db.ts';
import type { ActivityTypeRow, MetricKind, RecordRow } from '../db/types.ts';

/** 相对 UTC 的偏移分钟数（+08:00 → 480），与 splitByLocalDay 同一约定 */
export type OffsetMinutes = number;

/** 设备当前时区的偏移分钟数（Date#getTimezoneOffset 西半球为正，故取负） */
export function deviceOffsetMinutes(): OffsetMinutes {
  return -new Date().getTimezoneOffset();
}

/* ------------------------------ 时间格式化 ------------------------------ */

const pad2 = (n: number): string => String(n).padStart(2, '0');

/**
 * epoch 毫秒 → ISO 8601 带本地偏移（2026-03-01T02:45:00+08:00）。
 * offsetMinutes 由调用方注入（App 用设备时区，测试注入固定值），
 * 不依赖运行环境的时区设置。
 */
export function formatIsoLocal(ms: number, offsetMinutes: OffsetMinutes): string {
  const shifted = new Date(ms + offsetMinutes * 60_000);
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  return (
    `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}` +
    `T${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}:${pad2(shifted.getUTCSeconds())}` +
    `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`
  );
}

/* ------------------------------ CSV 基础件 ------------------------------ */

/** RFC 4180 转义：含 `,` `"` 换行（\n / \r）时加引号，字段内的 `"` 双写 */
function csvField(value: string): string {
  if (/[,"\n\r]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}

/** 数字 → CSV 单元格：整数原样，小数最多保留 3 位并去掉浮点尾差 */
function csvNum(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}

/** detail JSON → 对象；脏 JSON / 非对象一律收敛为 {}（绝不让导出崩掉） */
function parseDetail(detail: string | null): Record<string, unknown> {
  if (detail === null) return {};
  try {
    const parsed: unknown = JSON.parse(detail);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** detail 值 → 字符串（只接受基本类型；对象 / 数组等脏值按空处理） */
function detailStr(obj: Record<string, unknown>, key: string): string {
  const v = obj[key];
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return csvNum(v);
  return '';
}

/** detail 数值 → number | null（leftMinutes 等分钟字段） */
function detailNum(obj: Record<string, unknown>, key: string): number | null {
  const v = obj[key];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  return null;
}

/* ------------------------------ 类型族映射 ------------------------------ */

/** 8 个类型族（PRD §4.10）；每个族一组固定列 */
type CsvFamily = 'duration' | 'duration_side' | 'numeric' | 'measure' | 'stool' | 'count' | 'named' | 'text';

const NUMERIC_TYPES: ReadonlySet<string> = new Set(['formula', 'breastmilk_bottle', 'water', 'pump']);
const MEASURE_TYPES: ReadonlySet<string> = new Set(['height', 'weight', 'head_circumference', 'temperature']);
const NAMED_TYPES: ReadonlySet<string> = new Set(['solid', 'medication', 'vaccine']);
const COUNT_TYPES: ReadonlySet<string> = new Set([
  'pee', 'diaper', 'vitamin_ad', 'iron', 'bath', 'puree', 'calcium', 'dha',
]);

/**
 * 类型 → 类型族。内置类型按 PRD §4.10 的归属写死；自定义类型（及不在
 * 上表中的内置类型，如 symptom）按 metric_kind 落族：duration → 时长型、
 * volume → 数值型、measure → 测量型、count → 计数型、text → 文本型。
 */
function familyForType(type: CsvTypeInput): CsvFamily {
  if (type.id === 'sleep') return 'duration';
  if (type.id === 'breastfeed') return 'duration_side';
  if (type.id === 'stool') return 'stool';
  if (NUMERIC_TYPES.has(type.id)) return 'numeric';
  if (MEASURE_TYPES.has(type.id)) return 'measure';
  if (NAMED_TYPES.has(type.id)) return 'named';
  if (COUNT_TYPES.has(type.id)) return 'count';
  const byKind: Record<MetricKind, CsvFamily> = {
    duration: 'duration',
    volume: 'numeric',
    measure: 'measure',
    count: 'count',
    text: 'text',
  };
  return byKind[type.metric_kind];
}

/* ------------------------------ 行构造 ------------------------------ */

/** buildCsvForType 需要的类型字段（ActivityTypeRow 的结构化子集） */
export interface CsvTypeInput {
  id: string;
  name: string;
  metric_kind: MetricKind;
  unit: string | null;
}

const FAMILY_HEADERS: Record<CsvFamily, readonly string[]> = {
  duration: ['记录类型', '开始时间', '结束时间', '时长(分钟)', '备注'],
  duration_side: ['记录类型', '开始时间', '结束时间', '时长(分钟)', '左侧时长(分钟)', '右侧时长(分钟)', '起始侧', '备注'],
  numeric: ['记录类型', '时间', '数值', '单位', '备注'],
  measure: ['记录类型', '时间', '数值', '单位', '测量方式', '备注'],
  stool: ['记录类型', '时间', '量', '性状', '颜色', '备注'],
  count: ['记录类型', '时间', '次数', '量', '备注'],
  named: ['记录类型', '时间', '名称', '剂量', '单位', '备注'],
  text: ['记录类型', '时间', '标题', '内容'],
};

/** 单行数据（已按族映射）；统一在此收口，列数与表头严格一致 */
function dataRowFor(family: CsvFamily, type: CsvTypeInput, rec: RecordRow, offset: OffsetMinutes): string[] {
  const note = rec.note ?? '';
  const started = formatIsoLocal(rec.started_at, offset);
  const detail = parseDetail(rec.detail);
  switch (family) {
    case 'duration': {
      const minutes = rec.ended_at === null ? null : (rec.ended_at - rec.started_at) / 60_000;
      return [
        type.name,
        started,
        rec.ended_at === null ? '' : formatIsoLocal(rec.ended_at, offset),
        minutes === null ? '' : csvNum(minutes),
        note,
      ];
    }
    case 'duration_side': {
      const minutes = rec.ended_at === null ? null : (rec.ended_at - rec.started_at) / 60_000;
      const left = detailNum(detail, 'leftMinutes');
      const right = detailNum(detail, 'rightMinutes');
      return [
        type.name,
        started,
        rec.ended_at === null ? '' : formatIsoLocal(rec.ended_at, offset),
        minutes === null ? '' : csvNum(minutes),
        left === null ? '' : csvNum(left),
        right === null ? '' : csvNum(right),
        detailStr(detail, 'startSide'),
        note,
      ];
    }
    case 'numeric':
      return [type.name, started, rec.amount === null ? '' : csvNum(rec.amount), rec.unit ?? '', note];
    case 'measure':
      return [
        type.name,
        started,
        rec.amount === null ? '' : csvNum(rec.amount),
        rec.unit ?? '',
        detailStr(detail, 'method'),
        note,
      ];
    case 'stool':
      return [
        type.name,
        started,
        detailStr(detail, 'amountRatio'),
        detailStr(detail, 'consistency'),
        detailStr(detail, 'color'),
        note,
      ];
    case 'count':
      return [
        type.name,
        started,
        rec.count === null ? '' : String(rec.count),
        detailStr(detail, 'amountRatio') || detailStr(detail, 'diaperKind') || detailStr(detail, 'dosage'),
        note,
      ];
    case 'named':
      return [
        type.name,
        started,
        detailStr(detail, 'foodName') || detailStr(detail, 'drugName') || detailStr(detail, 'vaccineName'),
        detailStr(detail, 'dosage') || detailStr(detail, 'doseNumber') || detailStr(detail, 'amountRatio'),
        rec.unit ?? '',
        note,
      ];
    case 'text':
      return [type.name, started, detailStr(detail, 'symptom'), note];
  }
}

/**
 * 生成单个类型的 CSV 文本（BOM 开头；每行 CRLF 结尾，含表头）。
 * records 须已由调用方过滤（本函数只渲染，不再筛 is_deleted）。
 */
export function buildCsvForType(
  type: CsvTypeInput,
  records: ReadonlyArray<RecordRow>,
  offsetMinutes: OffsetMinutes = deviceOffsetMinutes(),
): string {
  const family = familyForType(type);
  const lines: string[] = [FAMILY_HEADERS[family].join(',')];
  for (const rec of records) {
    lines.push(dataRowFor(family, type, rec, offsetMinutes).map(csvField).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/* ------------------------------ 全量导出 ------------------------------ */

/** 一个待打包的 CSV 文件 */
export interface CsvFile {
  typeId: string;
  fileName: string;
  content: string;
}

/**
 * 全部类型（未软删，含未启用，按 sort_order 升序）各生成一个 CSV。
 * 固定输出全部类型：没有任何记录的类型也输出只有表头的文件（PRD §4.10）。
 * 每个类型的记录按 started_at 升序（时间正序，方便人读）。
 */
export function buildAllCsvFiles(db: Db, offsetMinutes: OffsetMinutes = deviceOffsetMinutes()): CsvFile[] {
  const types = db.all<ActivityTypeRow>(
    'SELECT * FROM activity_type WHERE is_deleted = 0 ORDER BY sort_order ASC',
  );
  const files: CsvFile[] = [];
  for (const type of types) {
    const records = db.all<RecordRow>(
      'SELECT * FROM record WHERE type_id = ? AND is_deleted = 0 ORDER BY started_at ASC, created_at ASC',
      [type.id],
    );
    files.push({
      typeId: type.id,
      fileName: `${type.id}.csv`,
      content: buildCsvForType(type, records, offsetMinutes),
    });
  }
  return files;
}
