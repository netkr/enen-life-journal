/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  lastBackupLabel,
  restoreConfirmMessage,
  restoreResultText,
  type DataCounts,
} from '../src/logic/backupStatus.ts';

/**
 * 备份页文案纯逻辑（2026-11-26 数据页改版）。
 * 每组正常 / 边界都配负例（CLAUDE.md 硬规则 3）：脏数据、未来时间、
 * 跳过数为 0 时不得出现「没能恢复」的解释。
 */

/** 中国大陆固定偏移 +08:00，与产品口径一致（duration.ts 注释：不支持 DST） */
const OFFSET = 480;

/* ------------------------------ 上次备份 ------------------------------ */

test('lastBackupLabel：同一天 → 今天', () => {
  const now = Date.parse('2026-11-26T10:30:00+08:00');
  assert.equal(lastBackupLabel('2026-11-26T08:00:00.000Z', now, OFFSET), '今天');
});

test('lastBackupLabel：同一天但时刻在未来 → 仍显示今天（时钟抖动不误报）', () => {
  const now = Date.parse('2026-11-26T10:30:00+08:00');
  assert.equal(lastBackupLabel('2026-11-26T11:30:00+08:00', now, OFFSET), '今天');
});

test('lastBackupLabel：昨天 → 1 天前（按本地自然日，不是 24 小时）', () => {
  const now = Date.parse('2026-11-26T00:30:00+08:00');
  // 仅相隔 1 小时，但跨了本地零点 → 1 天前
  assert.equal(lastBackupLabel('2026-11-25T23:30:00+08:00', now, OFFSET), '1 天前');
});

test('lastBackupLabel：N 天前（含跨时区换算：UTC 日期与本地日期不同）', () => {
  const now = Date.parse('2026-11-26T10:00:00+08:00');
  assert.equal(lastBackupLabel('2026-11-21T10:00:00+08:00', now, OFFSET), '5 天前');
  // 2026-11-25T16:30Z = 本地 2026-11-26 00:30 → 今天（UTC 是 25 日）
  assert.equal(lastBackupLabel('2026-11-25T16:30:00.000Z', now, OFFSET), '今天');
});

test('lastBackupLabel 负例：没有备份过（null / 空串）→ 还没有备份过', () => {
  const now = Date.parse('2026-11-26T10:00:00+08:00');
  assert.equal(lastBackupLabel(null, now, OFFSET), '还没有备份过');
  assert.equal(lastBackupLabel(undefined, now, OFFSET), '还没有备份过');
  assert.equal(lastBackupLabel('', now, OFFSET), '还没有备份过');
  assert.equal(lastBackupLabel('   ', now, OFFSET), '还没有备份过');
});

test('lastBackupLabel 负例：脏数据不抛错、不伪造天数 → 还没有备份过', () => {
  const now = Date.parse('2026-11-26T10:00:00+08:00');
  for (const dirty of ['not-a-date', '2026-13-40', 'abc123', '0000-00-00T00:00:00Z']) {
    assert.equal(lastBackupLabel(dirty, now, OFFSET), '还没有备份过', `脏数据 ${dirty}`);
  }
});

test('lastBackupLabel 负例：未来时间（时钟回拨 / 手改库）→ 还没有备份过', () => {
  const now = Date.parse('2026-11-26T10:00:00+08:00');
  assert.equal(lastBackupLabel('2026-11-28T10:00:00+08:00', now, OFFSET), '还没有备份过');
  assert.equal(lastBackupLabel('2027-01-01T00:00:00+08:00', now, OFFSET), '还没有备份过');
});

/* ------------------------------ 恢复确认框 ------------------------------ */

test('restoreConfirmMessage：如实列出备份与手机两侧的记录 / 倒数日 / 备忘录条数', () => {
  const current: DataCounts = { records: 10, countdowns: 2, notes: 3 };
  const backup: DataCounts = { records: 4, countdowns: 0, notes: 1 };
  const text = restoreConfirmMessage(current, backup);
  assert.ok(text.includes('备份里有 4 条记录、0 条倒数日、1 条备忘录'), text);
  assert.ok(text.includes('手机上现在有 10 条记录、2 条倒数日、3 条备忘录'), text);
  assert.ok(text.includes('相同的记录会用备份里的版本'), text);
  assert.ok(text.includes('不会删除任何数据'), text);
});

test('restoreConfirmMessage 负例：不出现「覆盖」「替换」这类会吓到用户且不准确的措辞', () => {
  const text = restoreConfirmMessage(
    { records: 0, countdowns: 0, notes: 0 },
    { records: 0, countdowns: 0, notes: 0 },
  );
  assert.ok(!text.includes('覆盖'), text);
  assert.ok(!text.includes('替换'), text);
  assert.ok(text.includes('备份里有 0 条记录、0 条倒数日、0 条备忘录'), text);
});

/* ------------------------------ 恢复结果 ------------------------------ */

test('restoreResultText：新加入 / 更新，且跳过 0 时不出现解释', () => {
  const text = restoreResultText({ inserted: 2, updated: 0, skipped: 0 });
  assert.equal(text, '恢复好了 ✓ 新加入 2 条，更新 0 条');
  assert.ok(!text.includes('没能恢复'), text);
});

test('restoreResultText 负例：跳过数 > 0 时用大白话解释原因，并保留数字', () => {
  const text = restoreResultText({ inserted: 1, updated: 3, skipped: 2 });
  assert.ok(text.includes('恢复好了 ✓ 新加入 1 条，更新 3 条'), text);
  assert.ok(text.includes('另有 2 条没能恢复'), text);
  assert.ok(text.includes('找不到'), text);
});
