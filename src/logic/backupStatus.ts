/**
 * 备份与恢复页的文案纯逻辑（2026-11-26 改版，面向不熟悉手机的用户）。
 *
 * 纯逻辑：不引入任何 React Native / Expo 模块（tests/purity.test.ts 守卫）。
 * 日期口径不另写一套：
 *  - 本地自然日键 → src/logic/recordTime.ts 的 localDayKey（与时间轴 / 概览同一口径）；
 *  - 自然日相差天数 → src/logic/age.ts 的 ymdDayNumber（与疫苗页「逾期 N 天」同一个函数）。
 *
 * 「上次备份」只是一行中性信息，不是提醒：文案里不出现催促 / 警告措辞，
 * 页面也不给它 danger 等警告色（变色决定在 app/data.tsx）。
 */

import { ymdDayNumber } from './age.ts';
import { localDayKey } from './recordTime.ts';

/**
 * 「上次备份」后面的文案：
 *  - 今天 / 1 天前 / N 天前（按**本地自然日**差，不是 24 小时差）；
 *  - 没有记录 / 空串 / 无法解析 / 未来时间 → 「还没有备份过」。
 *    未来时间来自时钟回拨或手改库，无法判断真实的上次备份时刻，
 *    按「没有可信记录」处理，绝不伪造天数。
 */
export function lastBackupLabel(
  lastExportAt: string | null | undefined,
  nowMs: number,
  offsetMinutes: number,
): string {
  if (typeof lastExportAt !== 'string' || lastExportAt.trim() === '') return '还没有备份过';
  const exportedMs = Date.parse(lastExportAt);
  if (!Number.isFinite(exportedMs)) return '还没有备份过';
  let diffDays: number;
  try {
    diffDays =
      ymdDayNumber(localDayKey(nowMs, offsetMinutes)) -
      ymdDayNumber(localDayKey(exportedMs, offsetMinutes));
  } catch {
    return '还没有备份过';
  }
  if (diffDays < 0) return '还没有备份过'; // 未来时间：不可信
  if (diffDays === 0) return '今天';
  return `${diffDays} 天前`;
}

/** 恢复确认框里两侧的条数 */
export interface DataCounts {
  records: number;
  countdowns: number;
  notes: number;
}

/**
 * 恢复确认框正文（大白话，如实列出两侧条数；不含「覆盖 / 替换」这类
 * 让用户以为会丢数据的措辞）。
 */
export function restoreConfirmMessage(current: DataCounts, backup: DataCounts): string {
  return (
    `备份里有 ${backup.records} 条记录、${backup.countdowns} 条倒数日、${backup.notes} 条备忘录。\n` +
    `手机上现在有 ${current.records} 条记录、${current.countdowns} 条倒数日、${current.notes} 条备忘录。\n\n` +
    '相同的记录会用备份里的版本，手机上其他记录都会保留，不会删除任何数据。'
  );
}

/** restoreBackup 的计数（结构上可赋值给 backup.ts 的 RestoreResult） */
export interface RestoreCounts {
  inserted: number;
  updated: number;
  skipped: number;
}

/**
 * 恢复结果文案：跳过数为 0 时不提；不为 0 时用大白话解释
 * （restoreBackup 只在记录类型在手机上不存在时跳过，见 backup.ts）。
 */
export function restoreResultText(result: RestoreCounts): string {
  const base = `恢复好了 ✓ 新加入 ${result.inserted} 条，更新 ${result.updated} 条`;
  if (result.skipped <= 0) return base;
  return `${base}\n另有 ${result.skipped} 条没能恢复：它们的记录类型在手机上找不到。`;
}
