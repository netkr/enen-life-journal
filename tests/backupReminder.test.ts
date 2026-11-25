/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  BACKUP_STALE_MS,
  LAST_EXPORT_KEY,
  backupReminderState,
  backupReminderText,
} from '../src/logic/backupReminder.ts';

/**
 * 「该备份了」提醒的纯逻辑单测（2026-11-25）。
 *
 * 口径（首页提醒条与数据页共用，唯一权威在 src/logic/backupReminder.ts）：
 *  - 一条记录都没有 → 不打扰（新装用户）；
 *  - 有记录、从没导出 / 导出时间脏数据 → 提醒（宁可多提醒）；
 *  - 有记录、距上次导出 ≥ 7 天 → 提醒；< 7 天 → 不提醒；
 *  - 未来时间（时钟回拨）→ 不提醒且不抛错。
 * 每条规则都配边界 / 负例（AGENTS.md 硬规则 3）。
 */

const DAY = 24 * 60 * 60 * 1000;
/** 固定「现在」：2026-11-25 12:00 UTC，测试不依赖运行时刻 */
const NOW = Date.UTC(2026, 10, 25, 12, 0, 0);

/** 距 NOW 前 ms 毫秒的 ISO 时间串 */
function isoBefore(ms: number): string {
  return new Date(NOW - ms).toISOString();
}

/* ------------------------------ 常量 ------------------------------ */

test('常量：7 天阈值与设置键名（键名与用户手机里的既有数据保持一致）', () => {
  assert.equal(BACKUP_STALE_MS, 7 * DAY);
  assert.equal(LAST_EXPORT_KEY, 'lastExportAt');
});

/* --------------------------- 记录条数门槛 --------------------------- */

test('0 条记录：即使从没导出过也不提醒（新装不打扰）', () => {
  const state = backupReminderState({ recordCount: 0, lastExportIso: null, nowMs: NOW });
  assert.deepEqual(state, { show: false, daysSince: null });
});

test('负例：记录数异常（-1）也不提醒，不抛错', () => {
  const state = backupReminderState({ recordCount: -1, lastExportIso: null, nowMs: NOW });
  assert.equal(state.show, false);
});

/* --------------------------- 从没导出 / 脏数据 --------------------------- */

test('有记录但从没导出（null）：提醒，daysSince 为 null', () => {
  const state = backupReminderState({ recordCount: 3, lastExportIso: null, nowMs: NOW });
  assert.deepEqual(state, { show: true, daysSince: null });
});

test('负例：导出时间是脏数据（空串 / 乱码 / 非日期）：提醒，daysSince 为 null', () => {
  for (const dirty of ['', 'not-a-date', '2026-13-45T99:99:99Z', '昨天']) {
    const state = backupReminderState({ recordCount: 3, lastExportIso: dirty, nowMs: NOW });
    assert.deepEqual(state, { show: true, daysSince: null }, `脏值「${dirty}」应按未备份处理`);
  }
});

/* ----------------------------- 7 天边界 ----------------------------- */

test('恰好 7 天：提醒，daysSince = 7', () => {
  const state = backupReminderState({ recordCount: 1, lastExportIso: isoBefore(7 * DAY), nowMs: NOW });
  assert.deepEqual(state, { show: true, daysSince: 7 });
});

test('边界负例：6 天 23 小时不提醒（差 1 小时到阈值）', () => {
  const state = backupReminderState({
    recordCount: 1,
    lastExportIso: isoBefore(7 * DAY - 60 * 60 * 1000),
    nowMs: NOW,
  });
  assert.deepEqual(state, { show: false, daysSince: null });
});

test('超过 7 天：daysSince 向下取整（8 天 5 小时 → 8）', () => {
  const state = backupReminderState({
    recordCount: 1,
    lastExportIso: isoBefore(8 * DAY + 5 * 60 * 60 * 1000),
    nowMs: NOW,
  });
  assert.deepEqual(state, { show: true, daysSince: 8 });
});

test('负例：未来时间（时钟回拨）不提醒且不抛错', () => {
  let state: ReturnType<typeof backupReminderState> | null = null;
  assert.doesNotThrow(() => {
    state = backupReminderState({ recordCount: 1, lastExportIso: isoBefore(-DAY), nowMs: NOW });
  });
  assert.deepEqual(state, { show: false, daysSince: null });
});

/* ------------------------------ 文案 ------------------------------ */

test('文案：从没备份过 → 「还没备份过，点这里备份 ›」', () => {
  assert.equal(backupReminderText({ show: true, daysSince: null }), '还没备份过，点这里备份 ›');
});

test('文案：N 天没备份 → 「已 N 天没备份，点这里备份 ›」', () => {
  assert.equal(backupReminderText({ show: true, daysSince: 1 }), '已 1 天没备份，点这里备份 ›');
  assert.equal(backupReminderText({ show: true, daysSince: 7 }), '已 7 天没备份，点这里备份 ›');
});

test('文案负例：daysSince = 0 也走「已 0 天」分支，不误用「还没备份过」', () => {
  assert.equal(backupReminderText({ show: true, daysSince: 0 }), '已 0 天没备份，点这里备份 ›');
});
