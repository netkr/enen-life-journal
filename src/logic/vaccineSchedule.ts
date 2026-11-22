/**
 * 疫苗计划表逻辑（PRD §4.6 / D5，纯逻辑）。
 *
 * 不得引入任何 React Native / Expo 模块（tests/purity.test.ts 守卫）。
 *
 * 职责：
 * - 按 VACCINE_SCHEDULE（src/data/vaccine-schedule.ts，唯一数据权威）与宝宝
 *   生日推算每个剂次的参考日期（addCalendarMonths，月末收敛）；
 * - 把 record 表的疫苗记录（detail JSON 字符串）匹配到剂次上：
 *   大小写 / 空格不敏感地按别名「包含」匹配 vaccineName，剂次按
 *   「取第一段数字」解析（'1' / '第1剂' / '1剂' / 1）；
 * - 状态判定：有匹配记录 → done；否则参考日期早于今天 → overdue；
 *   否则（含参考日期 === 今天）→ upcoming。今天由调用方注入，本模块不读时钟。
 *
 * 匹配边界（如实行为，页面同文说明）：
 * - 记录里只写泛称「乙脑疫苗」「甲肝疫苗」时不自动匹配——数据文件刻意不提供
 *   泛称别名（无法区分减毒 / 灭活）；
 * - detail 为 null / 非法 JSON / 数组 / 缺字段 → 该条记录不参与匹配，不抛错；
 * - 同一剂次有多条匹配记录时取 startedAt 最早的一条。
 */

import { addCalendarMonths, ymdDayNumber } from './age.ts';
import {
  VACCINE_SCHEDULE,
  type VaccineDef,
  type VaccineDoseDef,
} from '../data/vaccine-schedule.ts';

export type VaccineStatus = 'done' | 'overdue' | 'upcoming';

/** 疫苗记录的最小形状（record 表行；detail 是 JSON 字符串或 null） */
export interface VaccineRecordLike {
  id: string;
  startedAt: number;
  detail: string | null;
}

export interface VaccineDoseView {
  /** `${vaccineId}-${doseNumber}` */
  id: string;
  vaccineId: string;
  name: string;
  doseNumber: number;
  note?: string;
  /** 参考日期 YYYY-MM-DD（生日 + 月龄 [+ 额外天数]，月末收敛） */
  dueDate: string;
  status: VaccineStatus;
  /** 已接种时对应记录 id */
  recordId: string | null;
  /** 已接种时的实际日期（本地 YYYY-MM-DD） */
  doneDate: string | null;
  /** status==='overdue' 时的逾期天数（按日历日），否则 0 */
  overdueDays: number;
  /** 该剂次的参考月龄（页面显示用，来自数据表） */
  ageMonths: number;
}

export interface VaccinePlan {
  doses: VaccineDoseView[];
  counts: { done: number; overdue: number; upcoming: number };
  /**
   * 性别未设置 → HPV 未纳入（页面显示提示），true 表示「因缺性别被隐藏」；
   * 男孩不纳入但为 false（不提示）。
   */
  hpvHiddenBecauseGenderUnknown: boolean;
}

export interface VaccinePlanInput {
  birthday: string | null;
  gender: string | null;
  /** 本地今天 YYYY-MM-DD（由调用方注入，本模块不读当前时间） */
  today: string;
  records: readonly VaccineRecordLike[];
}

/** 匹配用的名字归一化：小写 + 去所有空白（含全角空格），「包含」比较用 */
function normName(s: string): string {
  return s.toLowerCase().replace(/\s+/g, '');
}

/** 剂次解析：取第一段数字。'1' / '第1剂' / '1剂' / 1 → 1；无数字 → null */
function parseDoseNumber(value: string | number): number | null {
  const m = /\d+/.exec(String(value));
  if (m === null) return null;
  return Number(m[0]);
}

/** 解析后的记录（只保留参与匹配所需的字段；无法解析的字段为 null → 不匹配） */
interface ParsedRecord {
  id: string;
  startedAt: number;
  /** 归一化后的 vaccineName；缺失 / 非字符串 → null */
  nameNorm: string | null;
  /** 剂次数字；缺失 / 类型不符 / 解析不出数字 → null */
  doseNumber: number | null;
}

/**
 * 把一条记录的 detail JSON 解析成匹配候选。
 * detail === null / JSON 非法 / 非对象（含数组）→ 返回 nameNorm=null 的候选
 * （不会命中任何剂次），绝不抛错。
 */
function parseRecord(rec: VaccineRecordLike): ParsedRecord {
  const out: ParsedRecord = { id: rec.id, startedAt: rec.startedAt, nameNorm: null, doseNumber: null };
  if (rec.detail === null) return out;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rec.detail);
  } catch {
    return out;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.vaccineName === 'string') out.nameNorm = normName(obj.vaccineName);
  if (typeof obj.doseNumber === 'string' || typeof obj.doseNumber === 'number') {
    out.doseNumber = parseDoseNumber(obj.doseNumber);
  }
  return out;
}

/** epoch 毫秒 → 本地日 YYYY-MM-DD（已接种实际日期的显示口径） */
function localDateKey(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 该记录的 vaccineName 是否命中该疫苗（归一化后包含任一别名） */
function matchesVaccine(rec: ParsedRecord, aliasNorms: readonly string[]): boolean {
  if (rec.nameNorm === null) return false;
  return aliasNorms.some((a) => rec.nameNorm!.includes(a));
}

function buildView(
  def: VaccineDef,
  dose: VaccineDoseDef,
  birthday: string,
  today: string,
  records: readonly ParsedRecord[],
): VaccineDoseView {
  const aliasNorms = def.aliases.map(normName);
  const dueDate = addCalendarMonths(birthday, dose.ageMonths, dose.extraDays);
  // 同一剂次多条命中 → 取 startedAt 最早的一条（严格 < 保证并列时取先出现的）
  let best: ParsedRecord | null = null;
  for (const rec of records) {
    if (rec.doseNumber !== dose.doseNumber) continue;
    if (!matchesVaccine(rec, aliasNorms)) continue;
    if (best === null || rec.startedAt < best.startedAt) best = rec;
  }
  let status: VaccineStatus;
  let recordId: string | null = null;
  let doneDate: string | null = null;
  let overdueDays = 0;
  if (best !== null) {
    status = 'done';
    recordId = best.id;
    doneDate = localDateKey(best.startedAt);
  } else if (dueDate < today) {
    // YYYY-MM-DD 字符串字典序 = 时间序；天数差按日历日（UTC 序号相减）
    status = 'overdue';
    overdueDays = ymdDayNumber(today) - ymdDayNumber(dueDate);
  } else {
    // 含 dueDate === today：当天到期不算逾期
    status = 'upcoming';
  }
  return {
    id: `${def.id}-${dose.doseNumber}`,
    vaccineId: def.id,
    name: def.name,
    doseNumber: dose.doseNumber,
    note: def.note,
    dueDate,
    status,
    recordId,
    doneDate,
    overdueDays,
    ageMonths: dose.ageMonths,
  };
}

/** 生成疫苗计划（纯函数；today 注入，不读当前时间） */
export function buildVaccinePlan(input: VaccinePlanInput): VaccinePlan {
  const { birthday, gender, today, records } = input;
  if (birthday === null) {
    // 无生日无法推算参考日期：空计划，页面提示去档案页
    return {
      doses: [],
      counts: { done: 0, overdue: 0, upcoming: 0 },
      hpvHiddenBecauseGenderUnknown: false,
    };
  }
  const parsed = records.map(parseRecord);
  let hpvHiddenBecauseGenderUnknown = false;
  const doses: VaccineDoseView[] = [];
  for (const def of VACCINE_SCHEDULE) {
    if (def.onlyGender === 'female') {
      if (gender === null) {
        hpvHiddenBecauseGenderUnknown = true;
        continue;
      }
      if (gender !== 'female') continue; // 男孩：不纳入也不提示
    }
    for (const dose of def.doses) {
      doses.push(buildView(def, dose, birthday, today, parsed));
    }
  }
  // 确定性排序：参考日期升序，同日期按 vaccineId、doseNumber 升序
  doses.sort((a, b) => {
    if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
    if (a.vaccineId !== b.vaccineId) return a.vaccineId < b.vaccineId ? -1 : 1;
    return a.doseNumber - b.doseNumber;
  });
  const counts = { done: 0, overdue: 0, upcoming: 0 };
  for (const d of doses) counts[d.status] += 1;
  return { doses, counts, hpvHiddenBecauseGenderUnknown };
}

/** 参考月龄的显示文案：0→出生时，1..23→N月龄，整岁→N周岁，非整岁→X岁Y个月 */
export function formatDoseAge(ageMonths: number): string {
  if (ageMonths === 0) return '出生时';
  if (ageMonths < 24) return `${ageMonths}月龄`;
  const years = Math.floor(ageMonths / 12);
  const months = ageMonths % 12;
  if (months === 0) return `${years}周岁`;
  return `${years}岁${months}个月`;
}

/**
 * 剂次按月龄分组的组标题（2026-11-22 改版第二轮）。
 *
 * 规则按顺序判定（与 tests/vaccineSchedule.test.ts 一起锁死）：
 *  1) 0 月龄 → 「出生」；
 *  2) 1..23 月龄 → 「N 月龄」（12 落在这一档，仍是「12 月龄」）；
 *  3) ≥24 且整岁（ageMonths % 12 === 0）→ 「N 周岁」（24 → 2 周岁，72 → 6 周岁，
 *     HPV 第 1 剂的 156 → 13 周岁）；
 *  4) ≥24 且非整岁（数据表里只有 HPV 第 2 剂的 162）→ 「N岁M个月」，
 *     与 formatDoseAge 的既有写法一致。
 * 负数 / 非有限值不在数据表范围内：按 0 月龄处理（「出生」），不抛错。
 */
export function ageGroupLabel(ageMonths: number): string {
  if (!Number.isFinite(ageMonths) || ageMonths < 1) return '出生';
  if (ageMonths < 24) return `${ageMonths} 月龄`;
  const years = Math.floor(ageMonths / 12);
  const months = ageMonths % 12;
  return months === 0 ? `${years} 周岁` : `${years}岁${months}个月`;
}

/** 按月龄分组后的一组剂次（组内保持传入顺序） */
export interface AgeGroup {
  /** 该组的参考月龄（数据表原值，分组键） */
  ageMonths: number;
  /** 组标题（ageGroupLabel 的结果） */
  label: string;
  doses: VaccineDoseView[];
}

/**
 * 按 ageMonths 分组：组顺序 = 传入顺序中该月龄首次出现的顺序
 * （传入的 doses 已按参考日期排序，组序因此与页面既有排序一致），组内顺序不变。
 */
export function groupDosesByAge(doses: readonly VaccineDoseView[]): AgeGroup[] {
  const byAge = new Map<number, AgeGroup>();
  const out: AgeGroup[] = [];
  for (const dose of doses) {
    const existing = byAge.get(dose.ageMonths);
    if (existing === undefined) {
      const group: AgeGroup = { ageMonths: dose.ageMonths, label: ageGroupLabel(dose.ageMonths), doses: [dose] };
      byAge.set(dose.ageMonths, group);
      out.push(group);
    } else {
      existing.doses.push(dose);
    }
  }
  return out;
}

/** 状态徽标文案 */
export function describeStatus(view: VaccineDoseView): string {
  if (view.status === 'done') return '已接种';
  if (view.status === 'overdue') return `逾期${view.overdueDays}天`;
  return '未到期';
}
