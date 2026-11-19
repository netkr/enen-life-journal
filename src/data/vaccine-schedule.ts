/**
 * 2026 年版国家免疫规划疫苗儿童免疫程序表（PRD §4.6 / D5）。
 *
 * 纯数据：零 import（不得引入任何模块）。
 *
 * 来源（已从国家疾控局原文逐条核对，非凭记忆）：
 * - 国家疾病预防控制局《国家免疫规划疫苗儿童免疫程序及说明（2026 年版）》
 *   国疾控卫免发〔2026〕16 号，2026-06-17
 * - 原文：https://www.ndcpa.gov.cn/jbkzzx/c100014/2073005020766703616/BXZA3kH5.pdf
 * - 交叉核对：中国疾控中心转载页、东莞市卫健局 2026-05-27 汇总表，三者一致。
 *
 * 13 种疫苗 / 30 个剂次（合计必须 = 30，tests/vaccineSchedule.test.ts 断言）。
 * ageMonths 为自出生起的月龄；4 周岁 = 48 月龄、6 周岁 = 72 月龄、
 * 3 周岁 = 36 月龄、13 周岁 = 156 月龄。
 *
 * 必须如实呈现的两条边界（页面同文说明，不许省略）：
 * 1. 白破疫苗（DT）不在常规程序里：2026 年版注明「仅用于 7–11 周岁儿童补种」，
 *    因此不作为常规剂次列入本表，只在说明里提示一句。
 * 2. 乙脑、甲肝各有减毒 / 灭活两种，官方程序为「二选一」：
 *    乙脑减毒 2 剂 / 乙脑灭活 4 剂；甲肝减毒 1 剂 / 甲肝灭活 2 剂。
 *
 * 别名（aliases）用于匹配记录 detail.vaccineName：匹配时双方小写、去空白后做
 * 「包含」比较。刻意**不**提供泛称「乙脑」「甲肝」——它们无法区分减毒 / 灭活，
 * 会造成错误匹配（记录里只写泛称时不自动匹配，页面如实说明）。
 */

export interface VaccineDoseDef {
  doseNumber: number;
  ageMonths: number;
  /** 加月之后额外叠加的天数（如乙脑灭活第 2 剂 = 第 1 剂后 10 天） */
  extraDays?: number;
}

export interface VaccineDef {
  id: string;
  /** 官方程序表内名称 */
  name: string;
  /** 记录里 vaccineName 的匹配别名（小写、去空格后比较） */
  aliases: readonly string[];
  /** 说明（如「二选一」）；页面原样显示 */
  note?: string;
  /** 仅该性别需要（'female' = 仅女孩） */
  onlyGender?: 'female';
  doses: readonly VaccineDoseDef[];
}

export const VACCINE_SCHEDULE: readonly VaccineDef[] = [
  {
    id: 'hepb',
    name: '乙肝疫苗',
    aliases: ['乙肝疫苗', '乙肝', '乙型肝炎', 'hepb'],
    doses: [
      { doseNumber: 1, ageMonths: 0 },
      { doseNumber: 2, ageMonths: 1 },
      { doseNumber: 3, ageMonths: 6 },
    ],
  },
  {
    id: 'bcg',
    name: '卡介苗',
    aliases: ['卡介苗', 'bcg', '皮内注射用卡介苗'],
    doses: [{ doseNumber: 1, ageMonths: 0 }],
  },
  {
    id: 'ipv',
    name: '脊灰灭活疫苗',
    aliases: ['脊灰灭活疫苗', 'ipv', '脊髓灰质炎灭活疫苗'],
    doses: [
      { doseNumber: 1, ageMonths: 2 },
      { doseNumber: 2, ageMonths: 3 },
    ],
  },
  {
    id: 'bopv',
    name: '脊灰减毒活疫苗',
    aliases: ['脊灰减毒活疫苗', 'bopv', '脊髓灰质炎减毒活疫苗', '二价脊灰'],
    doses: [
      { doseNumber: 1, ageMonths: 4 },
      { doseNumber: 2, ageMonths: 48 },
    ],
  },
  {
    id: 'dtap',
    name: '百白破疫苗',
    aliases: ['百白破疫苗', '百白破', 'dtap', '吸附无细胞百白破'],
    doses: [
      { doseNumber: 1, ageMonths: 2 },
      { doseNumber: 2, ageMonths: 4 },
      { doseNumber: 3, ageMonths: 6 },
      { doseNumber: 4, ageMonths: 18 },
      { doseNumber: 5, ageMonths: 72 },
    ],
  },
  {
    id: 'mmr',
    name: '麻腮风疫苗',
    aliases: ['麻腮风疫苗', '麻腮风', '麻腮风联合减毒活疫苗', 'mmr'],
    doses: [
      { doseNumber: 1, ageMonths: 8 },
      { doseNumber: 2, ageMonths: 18 },
    ],
  },
  {
    id: 'je_l',
    name: '乙脑减毒活疫苗',
    aliases: ['乙脑减毒活疫苗', '乙脑减毒', '流行性乙型脑炎减毒活疫苗'],
    note: '乙脑减毒（2 剂）与乙脑灭活（4 剂）二选一，按接种单位实际使用的种类记录',
    doses: [
      { doseNumber: 1, ageMonths: 8 },
      { doseNumber: 2, ageMonths: 24 },
    ],
  },
  {
    id: 'je_i',
    name: '乙脑灭活疫苗',
    aliases: ['乙脑灭活疫苗', '乙脑灭活', '流行性乙型脑炎灭活疫苗'],
    note: '乙脑减毒（2 剂）与乙脑灭活（4 剂）二选一，按接种单位实际使用的种类记录',
    doses: [
      { doseNumber: 1, ageMonths: 8 },
      // 官方程序：第 2 剂在第 1 剂后 7–10 天，表内按 +10 天
      { doseNumber: 2, ageMonths: 8, extraDays: 10 },
      { doseNumber: 3, ageMonths: 24 },
      { doseNumber: 4, ageMonths: 72 },
    ],
  },
  {
    id: 'mpsv_a',
    name: 'A群流脑多糖疫苗',
    aliases: ['A群流脑多糖疫苗', 'A群流脑', 'A群脑膜炎球菌多糖疫苗'],
    doses: [
      { doseNumber: 1, ageMonths: 6 },
      { doseNumber: 2, ageMonths: 9 },
    ],
  },
  {
    id: 'mpsv_ac',
    name: 'A群C群流脑多糖疫苗',
    aliases: ['A群C群流脑多糖疫苗', 'A+C群流脑多糖疫苗', 'A群C群脑膜炎球菌多糖疫苗', 'AC流脑'],
    doses: [
      { doseNumber: 1, ageMonths: 36 },
      { doseNumber: 2, ageMonths: 72 },
    ],
  },
  {
    id: 'hepa_l',
    name: '甲肝减毒活疫苗',
    aliases: ['甲肝减毒活疫苗', '甲肝减毒', '甲型肝炎减毒活疫苗'],
    note: '甲肝减毒（1 剂）与甲肝灭活（2 剂）二选一，按接种单位实际使用的种类记录',
    doses: [{ doseNumber: 1, ageMonths: 18 }],
  },
  {
    id: 'hepa_i',
    name: '甲肝灭活疫苗',
    aliases: ['甲肝灭活疫苗', '甲肝灭活', '甲型肝炎灭活疫苗'],
    note: '甲肝减毒（1 剂）与甲肝灭活（2 剂）二选一，按接种单位实际使用的种类记录',
    doses: [
      { doseNumber: 1, ageMonths: 18 },
      { doseNumber: 2, ageMonths: 24 },
    ],
  },
  {
    id: 'hpv2',
    name: '双价HPV疫苗',
    aliases: ['双价hpv疫苗', '双价人乳头瘤病毒疫苗', 'hpv'],
    note: '仅女孩接种；13 周岁第 1 剂，13 周岁 + 6 个月第 2 剂',
    onlyGender: 'female',
    doses: [
      { doseNumber: 1, ageMonths: 156 },
      { doseNumber: 2, ageMonths: 162 },
    ],
  },
];

export const VACCINE_SCHEDULE_META = {
  version: '2026年版',
  issuer: '国家疾病预防控制局',
  documentNo: '国疾控卫免发〔2026〕16号',
  publishedDate: '2026-06-17',
  sourceUrl:
    'https://www.ndcpa.gov.cn/jbkzzx/c100014/2073005020766703616/BXZA3kH5.pdf',
  retrievedDate: '2026-11-20',
  disclaimer: '本计划表仅供参考，以接种单位实际安排为准。',
} as const;
