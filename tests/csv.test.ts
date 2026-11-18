/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildCsvForType, formatIsoLocal } from '../src/logic/csv.ts';
import type { CsvTypeInput } from '../src/logic/csv.ts';
import type { RecordRow } from '../src/db/types.ts';

/** 测试固定注入 +08:00（offsetMinutes = 480），绝不依赖运行环境时区 */
const OFFSET = 480;

/** 某时刻在 +08:00 本地时间下的 epoch 毫秒：2026-03-01 H:MI（本地） */
function localMs(hour: number, minute: number): number {
  return Date.UTC(2026, 2, 1, hour, minute, 0) - OFFSET * 60_000;
}

function mkType(
  id: string,
  name: string,
  metric_kind: CsvTypeInput['metric_kind'],
  unit: string | null,
): CsvTypeInput {
  return { id, name, metric_kind, unit };
}

function mkRec(over: Partial<RecordRow> & Pick<RecordRow, 'id' | 'started_at'>): RecordRow {
  return {
    id: over.id,
    type_id: over.type_id ?? 'sleep',
    started_at: over.started_at,
    ended_at: over.ended_at ?? null,
    amount: over.amount ?? null,
    unit: over.unit ?? null,
    count: over.count ?? null,
    side: over.side ?? null,
    detail: over.detail ?? null,
    note: over.note ?? null,
    created_at: 1_000,
    updated_at: 1_000,
    is_deleted: 0,
  };
}

/** 去掉 BOM 后按 CRLF 切行：第 0 行是表头，数据行从下标 1 开始 */
function rowsOf(csv: string): string[] {
  return csv.slice(1).split('\r\n');
}

test('formatIsoLocal：带本地偏移的 ISO 8601（+08:00 / -05:30 / 零偏移）', () => {
  assert.equal(formatIsoLocal(localMs(2, 45), 480), '2026-03-01T02:45:00+08:00');
  // 2026-03-01T02:45:00-05:30 = UTC 08:15
  assert.equal(formatIsoLocal(Date.UTC(2026, 2, 1, 8, 15, 0), -330), '2026-03-01T02:45:00-05:30');
  assert.equal(formatIsoLocal(Date.UTC(2026, 2, 1, 2, 45, 0), 0), '2026-03-01T02:45:00+00:00');
});

test('时长型（睡眠）：表头与一行数据逐列核对', () => {
  const type = mkType('sleep', '睡眠', 'duration', null);
  const csv = buildCsvForType(
    type,
    [mkRec({ id: 'r1', started_at: localMs(2, 45), ended_at: localMs(10, 45) })],
    OFFSET,
  );
  const lines = rowsOf(csv);
  assert.equal(lines[0], '记录类型,开始时间,结束时间,时长(分钟),备注');
  assert.equal(lines[1], '睡眠,2026-03-01T02:45:00+08:00,2026-03-01T10:45:00+08:00,480,');
});

test('时长+侧别（母乳亲喂）：左/右时长与起始侧独立成列', () => {
  const type = mkType('breastfeed', '母乳亲喂', 'duration', null);
  const csv = buildCsvForType(
    type,
    [
      mkRec({
        id: 'r1',
        type_id: 'breastfeed',
        started_at: localMs(5, 0),
        ended_at: localMs(5, 20),
        detail: JSON.stringify({ leftMinutes: 12, rightMinutes: 8, startSide: 'left' }),
      }),
    ],
    OFFSET,
  );
  const lines = rowsOf(csv);
  assert.equal(lines[0], '记录类型,开始时间,结束时间,时长(分钟),左侧时长(分钟),右侧时长(分钟),起始侧,备注');
  assert.equal(lines[1], '母乳亲喂,2026-03-01T05:00:00+08:00,2026-03-01T05:20:00+08:00,20,12,8,left,');
});

test('数值型（配方奶）：数值与单位分列（缺陷 1 修正）', () => {
  const type = mkType('formula', '配方奶', 'volume', 'ml');
  const csv = buildCsvForType(
    type,
    [mkRec({ id: 'r1', type_id: 'formula', started_at: localMs(8, 0), amount: 100.5, unit: 'ml' })],
    OFFSET,
  );
  const lines = rowsOf(csv);
  assert.equal(lines[0], '记录类型,时间,数值,单位,备注');
  assert.equal(lines[1], '配方奶,2026-03-01T08:00:00+08:00,100.5,ml,');
});

test('测量型（体重/体温）：测量方式独立成列', () => {
  const weight = mkType('weight', '体重', 'measure', 'kg');
  const wcsv = buildCsvForType(
    weight,
    [mkRec({ id: 'r1', type_id: 'weight', started_at: localMs(10, 0), amount: 9.5, unit: 'kg' })],
    OFFSET,
  );
  let lines = rowsOf(wcsv);
  assert.equal(lines[0], '记录类型,时间,数值,单位,测量方式,备注');
  assert.equal(lines[1], '体重,2026-03-01T10:00:00+08:00,9.5,kg,,');

  const temp = mkType('temperature', '体温', 'measure', '℃');
  const tcsv = buildCsvForType(
    temp,
    [
      mkRec({
        id: 'r2',
        type_id: 'temperature',
        started_at: localMs(10, 0),
        amount: 37.2,
        unit: '℃',
        detail: JSON.stringify({ method: '腋' }),
      }),
    ],
    OFFSET,
  );
  lines = rowsOf(tcsv);
  assert.equal(lines[1], '体温,2026-03-01T10:00:00+08:00,37.2,℃,腋,');
});

test('事件型（大便）：量/性状/颜色独立成列（缺陷 3/4 修正）', () => {
  const type = mkType('stool', '大便', 'count', null);
  const csv = buildCsvForType(
    type,
    [
      mkRec({
        id: 'r1',
        type_id: 'stool',
        started_at: localMs(9, 0),
        count: 1,
        detail: JSON.stringify({ amountRatio: '多', consistency: '膏', color: '黄' }),
      }),
    ],
    OFFSET,
  );
  const lines = rowsOf(csv);
  assert.equal(lines[0], '记录类型,时间,量,性状,颜色,备注');
  assert.equal(lines[1], '大便,2026-03-01T09:00:00+08:00,多,膏,黄,');
});

test('计数型（小便/换尿布）：次数独立成列，不塞备注（缺陷 2 修正）', () => {
  const pee = mkType('pee', '小便', 'count', null);
  const pcsv = buildCsvForType(
    pee,
    [
      mkRec({
        id: 'r1',
        type_id: 'pee',
        started_at: localMs(9, 0),
        count: 2,
        detail: JSON.stringify({ amountRatio: '中' }),
      }),
    ],
    OFFSET,
  );
  let lines = rowsOf(pcsv);
  assert.equal(lines[0], '记录类型,时间,次数,量,备注');
  assert.equal(lines[1], '小便,2026-03-01T09:00:00+08:00,2,中,');

  const diaper = mkType('diaper', '换尿布', 'count', null);
  const dcsv = buildCsvForType(
    diaper,
    [
      mkRec({
        id: 'r2',
        type_id: 'diaper',
        started_at: localMs(9, 0),
        count: 1,
        detail: JSON.stringify({ diaperKind: '尿不湿' }),
      }),
    ],
    OFFSET,
  );
  lines = rowsOf(dcsv);
  assert.equal(lines[1], '换尿布,2026-03-01T09:00:00+08:00,1,尿不湿,');
});

test('命名型（辅食/用药/疫苗）：名称/剂量独立成列', () => {
  const solid = mkType('solid', '辅食', 'text', null);
  const scsv = buildCsvForType(
    solid,
    [
      mkRec({
        id: 'r1',
        type_id: 'solid',
        started_at: localMs(11, 0),
        detail: JSON.stringify({ foodName: '米粉', amountRatio: '多' }),
      }),
    ],
    OFFSET,
  );
  let lines = rowsOf(scsv);
  assert.equal(lines[0], '记录类型,时间,名称,剂量,单位,备注');
  assert.equal(lines[1], '辅食,2026-03-01T11:00:00+08:00,米粉,多,,');

  const med = mkType('medication', '用药', 'text', null);
  const mcsv = buildCsvForType(
    med,
    [
      mkRec({
        id: 'r2',
        type_id: 'medication',
        started_at: localMs(12, 0),
        detail: JSON.stringify({ drugName: '布洛芬', dosage: '5ml', route: '口服' }),
      }),
    ],
    OFFSET,
  );
  lines = rowsOf(mcsv);
  assert.equal(lines[1], '用药,2026-03-01T12:00:00+08:00,布洛芬,5ml,,');

  const vac = mkType('vaccine', '疫苗接种', 'text', null);
  const vcsv = buildCsvForType(
    vac,
    [
      mkRec({
        id: 'r3',
        type_id: 'vaccine',
        started_at: localMs(13, 0),
        detail: JSON.stringify({ vaccineName: '乙肝疫苗', doseNumber: '第1剂' }),
      }),
    ],
    OFFSET,
  );
  lines = rowsOf(vcsv);
  assert.equal(lines[1], '疫苗接种,2026-03-01T13:00:00+08:00,乙肝疫苗,第1剂,,');
});

test('文本型（症状/就医）：标题取自 detail.symptom，内容为备注', () => {
  const type = mkType('symptom', '症状/就医', 'text', null);
  const csv = buildCsvForType(
    type,
    [
      mkRec({
        id: 'r1',
        type_id: 'symptom',
        started_at: localMs(14, 0),
        detail: JSON.stringify({ symptom: '发烧', severity: '轻' }),
        note: '低烧观察',
      }),
    ],
    OFFSET,
  );
  const lines = rowsOf(csv);
  assert.equal(lines[0], '记录类型,时间,标题,内容');
  assert.equal(lines[1], '症状/就医,2026-03-01T14:00:00+08:00,发烧,低烧观察');
});

test('CSV 转义（RFC 4180）：含逗号 / 含引号 / 含换行的备注正确加引号与双写', () => {
  const type = mkType('sleep', '睡眠', 'duration', null);
  const csv = buildCsvForType(
    type,
    [
      mkRec({
        id: 'r1',
        started_at: localMs(1, 0),
        ended_at: localMs(2, 0),
        note: '含,逗号',
      }),
      mkRec({
        id: 'r2',
        started_at: localMs(3, 0),
        ended_at: localMs(4, 0),
        note: '说"你好"',
      }),
      mkRec({
        id: 'r3',
        started_at: localMs(5, 0),
        ended_at: localMs(6, 0),
        note: '第一行\n第二行',
      }),
    ],
    OFFSET,
  );
  const lines = rowsOf(csv);
  assert.equal(lines[1], '睡眠,2026-03-01T01:00:00+08:00,2026-03-01T02:00:00+08:00,60,"含,逗号"');
  assert.equal(lines[2], '睡眠,2026-03-01T03:00:00+08:00,2026-03-01T04:00:00+08:00,60,"说""你好"""');
  assert.equal(lines[3], '睡眠,2026-03-01T05:00:00+08:00,2026-03-01T06:00:00+08:00,60,"第一行\n第二行"');
});

test('每段 CSV 以 UTF-8 BOM 开头；空数据仍输出表头', () => {
  const sleep = mkType('sleep', '睡眠', 'duration', null);
  const withData = buildCsvForType(sleep, [mkRec({ id: 'r1', started_at: localMs(1, 0) })], OFFSET);
  assert.ok(withData.startsWith('\uFEFF'), '含数据的 CSV 必须以 BOM 开头');

  const empty = buildCsvForType(sleep, [], OFFSET);
  assert.ok(empty.startsWith('\uFEFF'), '空数据的 CSV 也必须以 BOM 开头');
  assert.equal(empty, '\uFEFF记录类型,开始时间,结束时间,时长(分钟),备注\r\n');
});
