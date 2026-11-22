/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  VACCINE_SCHEDULE,
  VACCINE_SCHEDULE_META,
  type VaccineDef,
  type VaccineDoseDef,
} from '../src/data/vaccine-schedule.ts';
import {
  ageGroupLabel,
  buildVaccinePlan,
  describeStatus,
  formatDoseAge,
  groupDosesByAge,
  type VaccineRecordLike,
} from '../src/logic/vaccineSchedule.ts';
import { addCalendarMonths } from '../src/logic/age.ts';

/* ---------------------------- 数据自检（可复用校验） ---------------------------- */

/**
 * 程序表数据自检：13 种疫苗、恰好 30 剂、剂次 id 唯一、同疫苗内 ageMonths
 * 非递减、别名非空。抽出来是为了负例：同一套断言吃进坏数据必须失败（证明
 * 断言有效，不是真空通过）。
 */
function assertScheduleValid(defs: readonly VaccineDef[]): void {
  assert.equal(defs.length, 13, `应为 13 种疫苗，实际 ${defs.length}`);
  const totalDoses = defs.reduce((n, d) => n + d.doses.length, 0);
  assert.equal(totalDoses, 30, `应为恰好 30 个剂次，实际 ${totalDoses}`);
  const ids = new Set<string>();
  for (const def of defs) {
    assert.ok(def.aliases.length >= 1, `${def.id} 别名为空（无法匹配记录）`);
    let prev = -1;
    for (const dose of def.doses) {
      const id = `${def.id}-${dose.doseNumber}`;
      assert.ok(!ids.has(id), `剂次 id 重复：${id}`);
      ids.add(id);
      assert.ok(
        dose.ageMonths >= prev,
        `${def.id} 第 ${dose.doseNumber} 剂 ageMonths ${dose.ageMonths} 递减（前值 ${prev}）`,
      );
      prev = dose.ageMonths;
    }
  }
}

test('数据自检：13 种疫苗 / 恰好 30 剂 / id 唯一 / 月龄非递减 / 别名非空', () => {
  assertScheduleValid(VACCINE_SCHEDULE);
});

test('负例：把某剂 ageMonths 改小（递减）后，数据自检必须失败', () => {
  const bad = VACCINE_SCHEDULE.map((d) => ({
    ...d,
    aliases: [...d.aliases] as string[],
    doses: [...d.doses] as VaccineDoseDef[],
  }));
  // dtap 第 3 剂 6 月龄 → 改成 1 月龄（小于第 2 剂的 4 月龄）
  const dtap = bad.find((d) => d.id === 'dtap');
  assert.ok(dtap);
  dtap.doses[2] = { ...dtap.doses[2], ageMonths: 1 };
  assert.throws(() => assertScheduleValid(bad), /递减/);
});

test('负例：删掉一剂（总剂次 ≠ 30）后，数据自检必须失败', () => {
  const bad = VACCINE_SCHEDULE.map((d) => ({
    ...d,
    aliases: [...d.aliases] as string[],
    doses: [...d.doses] as VaccineDoseDef[],
  }));
  const hepb = bad.find((d) => d.id === 'hepb');
  assert.ok(hepb);
  hepb.doses.pop();
  assert.throws(() => assertScheduleValid(bad), /30 个剂次/);
});

test('负例：清空别名后，数据自检必须失败', () => {
  const bad: VaccineDef[] = VACCINE_SCHEDULE.map((d) => ({ ...d, aliases: [] }));
  assert.throws(() => assertScheduleValid(bad), /别名/);
});

test('来源元数据与免责声明（P4 承诺原文）', () => {
  assert.equal(VACCINE_SCHEDULE_META.version, '2026年版');
  assert.equal(VACCINE_SCHEDULE_META.issuer, '国家疾病预防控制局');
  assert.equal(VACCINE_SCHEDULE_META.documentNo, '国疾控卫免发〔2026〕16号');
  assert.equal(VACCINE_SCHEDULE_META.publishedDate, '2026-06-17');
  assert.equal(
    VACCINE_SCHEDULE_META.disclaimer,
    '本计划表仅供参考，以接种单位实际安排为准。',
  );
});

test('承诺守卫：疫苗页逐字包含 P4 免责文案与 vaccines-disclaimer testID', () => {
  const src = readFileSync(join(import.meta.dirname, '..', 'app', 'vaccines.tsx'), 'utf8');
  assert.ok(src.includes('testID="vaccines-disclaimer"'), '疫苗页缺 vaccines-disclaimer');
  assert.ok(
    src.includes('VACCINE_SCHEDULE_META.disclaimer'),
    '疫苗页免责文案必须直接取自数据文件（不得另写一份）',
  );
  assert.ok(src.includes('testID="vaccines-summary"'), '疫苗页缺 vaccines-summary');
  assert.ok(src.includes('testID="vaccines-source"'), '疫苗页缺 vaccines-source');
  // 数据文件里的免责声明原文（P4 承诺的最终落点）
  const data = readFileSync(
    join(import.meta.dirname, '..', 'src', 'data', 'vaccine-schedule.ts'),
    'utf8',
  );
  assert.ok(data.includes('本计划表仅供参考，以接种单位实际安排为准。'));
});

/* ---------------------------- addCalendarMonths（月末收敛） ---------------------------- */

test('addCalendarMonths：月末收敛与额外天数', () => {
  assert.equal(addCalendarMonths('2025-01-31', 1), '2025-02-28');
  assert.equal(addCalendarMonths('2024-02-29', 12), '2025-02-28'); // 闰年出生满 1 岁
  assert.equal(addCalendarMonths('2025-01-31', 1, 1), '2025-03-01'); // 2/28 + 1 天跨月
  assert.equal(addCalendarMonths('2025-08-31', 6), '2026-02-28'); // 跨年 + 月末收敛
});

test('addCalendarMonths：负例——非法日期必须抛错（不静默进位）', () => {
  assert.throws(() => addCalendarMonths('2025-02-30', 1), /不存在/);
  assert.throws(() => addCalendarMonths('2025-6-1', 1), /YYYY-MM-DD/);
});

test('乙脑灭活第 2 剂 = 出生 + 8 月 + 10 天（固定生日断言具体日期）', () => {
  // 生日 2025-04-25：8 月龄锚点 2025-12-25，+10 天 = 2026-01-04
  assert.equal(addCalendarMonths('2025-04-25', 8, 10), '2026-01-04');
  const plan = buildVaccinePlan({
    birthday: '2025-04-25',
    gender: 'male',
    today: '2025-05-01',
    records: [],
  });
  const je2 = plan.doses.find((d) => d.id === 'je_i-2');
  assert.ok(je2);
  assert.equal(je2.dueDate, '2026-01-04');
  assert.equal(je2.ageMonths, 8);
});

/* ---------------------------- 状态判定 ---------------------------- */

const BIRTHDAY = '2025-04-25';
const rec = (
  id: string,
  vaccineName: string,
  doseNumber: string | number,
  startedAt: number,
): VaccineRecordLike => ({
  id,
  startedAt,
  detail: JSON.stringify({ vaccineName, doseNumber }),
});

// 本地构造 startedAt（本地时区 2025-04-25 09:00），doneDate 必为 '2025-04-25'，
// 与测试机的时区无关
const LOCAL_MS = new Date(2025, 3, 25, 9, 0, 0).getTime();
/** 两个 YYYY-MM-DD 之间的日历日差（独立于被测代码的参照实现） */
function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000,
  );
}

test('状态：done / overdue / upcoming 三态与 overdueDays', () => {
  const today = '2026-11-20';
  const plan = buildVaccinePlan({
    birthday: BIRTHDAY,
    gender: 'male',
    today,
    records: [rec('r1', '乙肝疫苗', '第1剂', LOCAL_MS)],
  });
  const done = plan.doses.find((d) => d.id === 'hepb-1');
  assert.ok(done);
  assert.equal(done.status, 'done');
  assert.equal(done.recordId, 'r1');
  assert.equal(done.doneDate, '2025-04-25');
  assert.equal(done.overdueDays, 0);

  // 乙肝第 2 剖参考日期 = 2025-05-25 < today → 逾期
  const overdue = plan.doses.find((d) => d.id === 'hepb-2');
  assert.ok(overdue);
  assert.equal(overdue.status, 'overdue');
  assert.equal(overdue.overdueDays, daysBetween('2025-05-25', today));
  assert.ok(overdue.overdueDays > 0);

  // dtap 第 5 剂 = 6 周岁（2031-04-25）> today → 未到期
  const upcoming = plan.doses.find((d) => d.id === 'dtap-5');
  assert.ok(upcoming);
  assert.equal(upcoming.status, 'upcoming');
  assert.equal(upcoming.overdueDays, 0);
  assert.equal(describeStatus(upcoming), '未到期');
  assert.equal(describeStatus(done), '已接种');
  assert.equal(describeStatus(overdue), `逾期${overdue.overdueDays}天`);
});

test('状态：参考日期 === 今天 → upcoming（不提前判逾期）', () => {
  const due = addCalendarMonths(BIRTHDAY, 1); // hepb-2 = 2025-05-25
  const plan = buildVaccinePlan({ birthday: BIRTHDAY, gender: 'male', today: due, records: [] });
  const view = plan.doses.find((d) => d.id === 'hepb-2');
  assert.ok(view);
  assert.equal(view.dueDate, due);
  assert.equal(view.status, 'upcoming');
  assert.equal(view.overdueDays, 0);
});

test('counts 与排序（dueDate 升序，同日期按 vaccineId、doseNumber）', () => {
  const plan = buildVaccinePlan({
    birthday: BIRTHDAY,
    gender: 'male',
    today: '2026-11-20',
    records: [rec('r1', '乙肝疫苗', '第1剂', LOCAL_MS), rec('r2', '百白破', '1', LOCAL_MS)],
  });
  assert.equal(plan.counts.done, 2);
  assert.equal(plan.counts.done + plan.counts.overdue + plan.counts.upcoming, plan.doses.length);
  for (let i = 1; i < plan.doses.length; i++) {
    const a = plan.doses[i - 1];
    const b = plan.doses[i];
    assert.ok(a.dueDate <= b.dueDate, '未按 dueDate 升序');
    if (a.dueDate === b.dueDate) {
      assert.ok(
        a.vaccineId < b.vaccineId ||
          (a.vaccineId === b.vaccineId && a.doseNumber < b.doseNumber),
        `同日期排序不稳定：${a.id} vs ${b.id}`,
      );
    }
  }
});

/* ---------------------------- 记录匹配 ---------------------------- */

test('匹配：百白破 + 4 命中第 4 剂；剂次不符不命中', () => {
  const plan = buildVaccinePlan({
    birthday: BIRTHDAY,
    gender: 'male',
    today: '2026-11-20',
    records: [rec('r-dtap4', '百白破', '4', LOCAL_MS), rec('r-dtap1', '百白破疫苗', '1', LOCAL_MS)],
  });
  const dose4 = plan.doses.find((d) => d.id === 'dtap-4');
  assert.ok(dose4);
  assert.equal(dose4.status, 'done');
  assert.equal(dose4.recordId, 'r-dtap4');
  const dose5 = plan.doses.find((d) => d.id === 'dtap-5');
  assert.ok(dose5);
  assert.equal(dose5.status, 'upcoming'); // 第 5 剂（6 周岁）未记录且未到期
  const dose1 = plan.doses.find((d) => d.id === 'dtap-1');
  assert.ok(dose1);
  assert.equal(dose1.status, 'done');
});

test('匹配：乙脑减毒活疫苗不会命中灭活剂次（反之亦然）', () => {
  const plan = buildVaccinePlan({
    birthday: BIRTHDAY,
    gender: 'male',
    today: '2026-11-20',
    records: [rec('r-jel', '乙脑减毒活疫苗', '第1剂', LOCAL_MS)],
  });
  const jel1 = plan.doses.find((d) => d.id === 'je_l-1');
  assert.ok(jel1);
  assert.equal(jel1.status, 'done');
  const jei1 = plan.doses.find((d) => d.id === 'je_i-1');
  assert.ok(jei1);
  assert.equal(jei1.status, 'overdue'); // 灭活程序未记录
});

test('匹配（如实行为）：泛称「乙脑疫苗」不命中任何乙脑剂次', () => {
  const plan = buildVaccinePlan({
    birthday: BIRTHDAY,
    gender: 'male',
    today: '2026-11-20',
    records: [rec('r-generic', '乙脑疫苗', '第1剂', LOCAL_MS)],
  });
  const hits = plan.doses.filter(
    (d) => d.vaccineId.startsWith('je_') && d.status === 'done',
  );
  assert.deepEqual(hits, []);
});

test('匹配（负例防真空）：同一记录把泛称换成正式名后必须命中 >0', () => {
  const plan = buildVaccinePlan({
    birthday: BIRTHDAY,
    gender: 'male',
    today: '2026-11-20',
    records: [rec('r-jel', '乙脑减毒活疫苗', '第1剂', LOCAL_MS)],
  });
  assert.ok(plan.doses.some((d) => d.vaccineId === 'je_l' && d.status === 'done'));
});

test('匹配：detail 为 null / 非法 JSON / 数组 → 跳过该条，不抛错', () => {
  const records: VaccineRecordLike[] = [
    { id: 'r-null', startedAt: LOCAL_MS, detail: null },
    { id: 'r-bad', startedAt: LOCAL_MS, detail: '{oops' },
    { id: 'r-arr', startedAt: LOCAL_MS, detail: '[1,2]' },
    { id: 'r-noname', startedAt: LOCAL_MS, detail: JSON.stringify({ doseNumber: '1' }) },
    { id: 'r-nodose', startedAt: LOCAL_MS, detail: JSON.stringify({ vaccineName: '乙肝疫苗' }) },
    { id: 'r-junk', startedAt: LOCAL_MS, detail: JSON.stringify({ vaccineName: '乙肝疫苗', doseNumber: '第几剂' }) },
  ];
  const plan = buildVaccinePlan({ birthday: BIRTHDAY, gender: 'male', today: '2026-11-20', records });
  assert.ok(plan.doses.every((d) => d.status !== 'done'));
});

test('匹配：大小写 / 空格不敏感（HepB / 第 2 剂）', () => {
  const plan = buildVaccinePlan({
    birthday: BIRTHDAY,
    gender: 'male',
    today: '2026-11-20',
    records: [rec('r-case', ' HepB ', '第 2 剂', LOCAL_MS)],
  });
  const dose2 = plan.doses.find((d) => d.id === 'hepb-2');
  assert.ok(dose2);
  assert.equal(dose2.status, 'done');
  assert.equal(dose2.recordId, 'r-case');
});

test('重复记录：同一剂多条命中取 startedAt 最早的一条', () => {
  const early = new Date(2025, 3, 20, 8, 0).getTime(); // 本地 2025-04-20
  const late = new Date(2025, 5, 1, 8, 0).getTime();
  const plan = buildVaccinePlan({
    birthday: BIRTHDAY,
    gender: 'male',
    today: '2026-11-20',
    records: [
      rec('r-late', '乙肝疫苗', '1', late),
      rec('r-early', '乙肝', '第1剂', early),
    ],
  });
  const dose1 = plan.doses.find((d) => d.id === 'hepb-1');
  assert.ok(dose1);
  assert.equal(dose1.recordId, 'r-early');
  assert.equal(dose1.doneDate, '2025-04-20');
});

/* ---------------------------- HPV 性别过滤 ---------------------------- */

function hpvPlan(gender: string | null) {
  return buildVaccinePlan({ birthday: BIRTHDAY, gender, today: '2026-11-20', records: [] });
}

test('HPV：女孩纳入 30 剂；男孩不纳入（28 剂，不提示）；未设置不纳入且提示', () => {
  const girl = hpvPlan('female');
  assert.ok(girl.doses.some((d) => d.vaccineId === 'hpv2'));
  assert.equal(girl.doses.length, 30);
  assert.equal(girl.hpvHiddenBecauseGenderUnknown, false);

  const boy = hpvPlan('male');
  assert.ok(!boy.doses.some((d) => d.vaccineId === 'hpv2'));
  assert.equal(boy.doses.length, 28);
  assert.equal(boy.hpvHiddenBecauseGenderUnknown, false);

  const unknown = hpvPlan(null);
  assert.ok(!unknown.doses.some((d) => d.vaccineId === 'hpv2'));
  assert.equal(unknown.doses.length, 28);
  assert.equal(unknown.hpvHiddenBecauseGenderUnknown, true);
});

/* ---------------------------- 无生日 ---------------------------- */

test('无生日：doses 为空、counts 全 0、不误报性别提示', () => {
  const plan = buildVaccinePlan({ birthday: null, gender: 'female', today: '2026-11-20', records: [] });
  assert.deepEqual(plan.doses, []);
  assert.deepEqual(plan.counts, { done: 0, overdue: 0, upcoming: 0 });
  assert.equal(plan.hpvHiddenBecauseGenderUnknown, false);
});

/* ---------------------------- 显示小函数 ---------------------------- */

test('formatDoseAge：出生时 / 月龄 / 周岁 / 岁月组合', () => {
  assert.equal(formatDoseAge(0), '出生时');
  assert.equal(formatDoseAge(1), '1月龄');
  assert.equal(formatDoseAge(8), '8月龄');
  assert.equal(formatDoseAge(18), '18月龄');
  assert.equal(formatDoseAge(24), '2周岁');
  assert.equal(formatDoseAge(36), '3周岁');
  assert.equal(formatDoseAge(72), '6周岁');
  assert.equal(formatDoseAge(156), '13周岁');
  assert.equal(formatDoseAge(162), '13岁6个月');
});

/* ---------------------------- 按月龄分组（2026-11-22 第二轮） ---------------------------- */

test('ageGroupLabel：0 / 1 / 12 / 18 / 24 / 48 / 72 / 156 的组标题', () => {
  assert.equal(ageGroupLabel(0), '出生');
  assert.equal(ageGroupLabel(1), '1 月龄');
  assert.equal(ageGroupLabel(12), '12 月龄');
  assert.equal(ageGroupLabel(18), '18 月龄');
  assert.equal(ageGroupLabel(24), '2 周岁');
  assert.equal(ageGroupLabel(48), '4 周岁');
  assert.equal(ageGroupLabel(72), '6 周岁');
  // HPV 第 1 剂：13 周岁（156 月 = 13 × 12）
  assert.equal(ageGroupLabel(156), '13 周岁');
});

test('ageGroupLabel：≥24 非整岁按「N岁M个月」（数据表里只有 HPV 第 2 剂的 162）', () => {
  assert.equal(ageGroupLabel(162), '13岁6个月');
});

test('ageGroupLabel：负数 / 非有限值按 0 月龄（「出生」）处理，不抛错', () => {
  assert.equal(ageGroupLabel(-1), '出生');
  assert.equal(ageGroupLabel(Number.NaN), '出生');
});

test('groupDosesByAge：组顺序 = 首次出现顺序，组内保持传入顺序', () => {
  const plan = buildVaccinePlan({ birthday: BIRTHDAY, gender: 'female', today: '2026-11-20', records: [] });
  const groups = groupDosesByAge(plan.doses);
  // 组标题互不重复，且每组内的剂次保持 plan.doses 的既有顺序
  const labels = groups.map((g) => g.label);
  assert.equal(new Set(labels).size, labels.length, `组标题出现重复：${labels.join(' / ')}`);
  const flat = groups.flatMap((g) => g.doses.map((d) => d.id));
  assert.deepEqual(flat, plan.doses.map((d) => d.id), '分组后按组展开的顺序必须与 plan.doses 一致');
  // 每组内 ageMonths 与组键一致
  for (const g of groups) {
    assert.ok(g.doses.every((d) => d.ageMonths === g.ageMonths), `${g.label} 组内混入其他月龄`);
    assert.equal(g.label, ageGroupLabel(g.ageMonths));
  }
});

test('groupDosesByAge：空输入返回空数组', () => {
  assert.deepEqual(groupDosesByAge([]), []);
});
