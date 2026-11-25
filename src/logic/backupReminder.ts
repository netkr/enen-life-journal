/**
 * 「该备份了」提醒的纯逻辑（2026-11-25）。
 *
 * 唯一权威口径：首页顶部提醒条与数据页提醒条都只调用本文件，
 * 不再各自写一套判断（此前数据页内联的 7 天判断已改为引用这里）。
 *
 * 纯逻辑：不引入任何 React Native / Expo 模块（tests/purity.test.ts 守卫），
 * 也不碰数据库——记录条数与上次导出时间由调用方读好后传入。
 *
 * 规则（PRD §4.10）：
 *  - 一条记录都没有 → 不提醒（新装 / 空库时打扰没有意义）；
 *  - 有记录、从没导出过（lastExportIso 为 null）→ 提醒，daysSince = null；
 *  - 有记录、lastExportIso 解析失败（脏数据）→ 提醒，daysSince = null
 *    （宁可多提醒，不静默漏提醒）；
 *  - 有记录、距上次导出 ≥ 7 天 → 提醒，daysSince = 整天数（向下取整）；
 *    < 7 天 → 不提醒；
 *  - 未来时间（时钟回拨）→ 视为「刚备份过」，不提醒且不抛错。
 */

/** settings 表里记录最近一次导出时间的键（值 'lastExportAt' 不能改：用户手机里已有该键） */
export const LAST_EXPORT_KEY = 'lastExportAt';

/** 超过 7 天未备份 → 提醒（PRD §4.10 通用要求） */
export const BACKUP_STALE_MS = 7 * 24 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

/** 提醒状态：show = 是否显示；daysSince = 距上次导出整天数（从没导出 / 脏数据 / 不提醒时为 null） */
export interface BackupReminderState {
  show: boolean;
  daysSince: number | null;
}

/** 计算提醒状态（口径见文件头注释） */
export function backupReminderState(input: {
  recordCount: number;
  lastExportIso: string | null;
  nowMs: number;
}): BackupReminderState {
  const { recordCount, lastExportIso, nowMs } = input;
  // 没有记录不打扰（非正数同样按「没有记录」处理，防御脏值）
  if (!(recordCount > 0)) return { show: false, daysSince: null };
  // 从没导出过：提醒
  if (lastExportIso === null) return { show: true, daysSince: null };
  const exportedMs = Date.parse(lastExportIso);
  // 脏数据（解析失败）：宁可多提醒
  if (!Number.isFinite(exportedMs)) return { show: true, daysSince: null };
  const elapsed = nowMs - exportedMs;
  // 未来时间（时钟回拨）：当作刚备份过，不提醒
  if (elapsed < 0) return { show: false, daysSince: null };
  if (elapsed < BACKUP_STALE_MS) return { show: false, daysSince: null };
  return { show: true, daysSince: Math.floor(elapsed / DAY_MS) };
}

/** 提醒条文案：首页整条可点，文案自带「›」提示可进入数据页 */
export function backupReminderText(state: BackupReminderState): string {
  if (state.daysSince === null) return '还没备份过，点这里备份 ›';
  return `已 ${state.daysSince} 天没备份，点这里备份 ›`;
}
