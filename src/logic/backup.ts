/**
 * 完整备份 JSON（PRD §4.10 轨道 1）的构造 / 严格解析 / 恢复。纯逻辑：
 * 不 import RN/Expo，数据库访问全部经由 Db 接口（src/db/db.ts）。
 *
 * ── 语义：合并而非替换（merge-on-id），理由是「永不丢数据」──────────────
 * restoreBackup 按 id upsert：
 * - 备份中存在的 id → 用备份里的版本覆盖该行；
 * - 备份中没有的现有记录 / 自定义类型 / 提醒 / 设置 → **原样保留**；
 * - 全程没有任何 DELETE 语句（本仓库铁律），也绝不先清库再导入。
 * 理由：备份/恢复是「出事时的最后保险」。若采用「清空后导入」的替换语义，
 * 一次选错文件、或导入半途中断（进程被杀 / 断电），就会把用户在备份之后
 * 新产生的数据彻底抹掉且无法挽回；合并语义下最坏结果只是「旧值覆盖新值」
 * 的逐行冲突，用户仍能在 App 内看到并改回。代价是备份与本地可能有行级分歧，
 * 由恢复完成后的计数（inserted/updated/skipped）向用户如实呈现。
 *
 * baby 档案是唯一的例外：不是整行覆盖，而是**字段级非空合并**。迁移工具
 * 产出的备份总是带 baby（只是 gender / birthdayDate 等常为 null），若整行
 * 覆盖，「先填好档案、再导入历史备份」就会把刚填的性别与生日清成 null——
 * 这直接违反导入确认对话框「不会删除任何数据」的承诺。因此：可空字段
 * （gender / birthdayDate / birthdayTime / avatarKey / note）备份为 null 时
 * 保留库中现有值；name（NOT NULL）备份为空串时保留库中现有值、非空则
 * 覆盖；created_at 冲突时保持库中现有值（备份里的建档时间属于「那个库」）；
 * updated_at 取备份值（与本文件其余 upsert 一致，重复导入幂等）。
 * 详见 BABY_UPSERT_SQL 处的注释。
 *
 * ※ PRD §4.10 若把导入描述为「覆盖 / 替换恢复」，措辞需相应更新为
 *   「合并恢复（按 id upsert，绝不删除现有数据）」。
 *
 * 校验原则：绝不静默接受可疑数据。parseBackup 对每个字段做类型检查并给出
 * 带下标定位的可读错误；记录级错误最多列出前 20 条，其余以汇总行表示。
 */

import type { Db } from '../db/db.ts';
import type {
  ActivityTypeRow,
  BabyProfileRow,
  CountdownRow,
  MetricKind,
  NoteRow,
  RecordRow,
  ReminderRow,
} from '../db/types.ts';
import { isValidCountdownDate } from './countdown.ts';
import { BUILTIN_ACTIVITY_TYPES } from '../db/seed.ts';

/**
 * 备份格式标识与 schema 版本（schemaVersion 变更意味着结构不兼容）。
 *
 * 2026-11-24 新增 countdowns、2026-11-25 新增 notes 字段后**都不升版本**：
 * parseBackup 对 schemaVersion 做的是全等校验（`!== 1` 即拒绝），升到 2 会让
 * 用户手里的全部旧备份（v1）导入失败——那正是「换机不丢数据」最怕的情况。
 * countdowns / notes 都是可缺省字段（缺失视为空数组），对旧备份与旧 App 都
 * 向后兼容，因此结构上不是不兼容变更，版本保持 1。
 */
export const BACKUP_FORMAT = 'enen-life-journal-backup' as const;
export const BACKUP_SCHEMA_VERSION = 1 as const;

/* ------------------------------ 备份数据形状 ------------------------------ */

/** 宝宝档案（单行，id 恒为 1；备份里为 null 表示未设置过档案） */
export interface BackupBaby {
  name: string;
  gender: string | null;
  birthdayDate: string | null;
  birthdayTime: string | null;
  avatarKey: string | null;
  note: string | null;
  createdAt: number;
  updatedAt: number;
}

/** 活动类型（只含自定义：is_builtin=0 或 user_modified=1；内置类型由 App seed） */
export interface BackupActivityType {
  id: string;
  name: string;
  groupKey: string;
  iconKey: string | null;
  colorKey: string | null;
  metricKind: MetricKind;
  unit: string | null;
  inputSchema: string | null;
  sortOrder: number;
  showOnHome: 0 | 1;
  isBuiltin: 0 | 1;
  isEnabled: 0 | 1;
  userModified: 0 | 1;
  isDeleted: 0 | 1;
  createdAt: number;
  updatedAt: number;
}

/** 一次活动记录（含已软删的行：备份的职责是完整，恢复后是否可见由 is_deleted 决定） */
export interface BackupRecord {
  id: string;
  typeId: string;
  startedAt: number;
  endedAt: number | null;
  amount: number | null;
  unit: string | null;
  count: number | null;
  side: string | null;
  detail: string | null;
  note: string | null;
  createdAt: number;
  updatedAt: number;
  isDeleted: 0 | 1;
}

/** 提醒规则 */
export interface BackupReminder {
  id: string;
  typeId: string | null;
  kind: string;
  intervalMin: number | null;
  atTime: string | null;
  enabled: 0 | 1;
  lastFiredAt: number | null;
}

/** 设置键值对 */
export interface BackupSetting {
  key: string;
  value: string | null;
}

/**
 * 倒数日（2026-11-24：备忘子项目）。
 * 与 DB 行一一对应（camelCase），含已软删的行（备份的职责是完整）。
 */
export interface BackupCountdown {
  id: string;
  title: string;
  targetDate: string;
  countFromOne: 0 | 1;
  pinned: 0 | 1;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  isDeleted: 0 | 1;
}

/**
 * 备忘录（2026-11-25：备忘子项目）。
 * 与 DB 行一一对应（camelCase），含已软删的行（备份的职责是完整）。
 */
export interface BackupNote {
  id: string;
  title: string;
  body: string;
  createdAt: number;
  updatedAt: number;
  isDeleted: 0 | 1;
}

/** 备份文件顶层结构 */
export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  exportedAt: string;
  appVersion: string;
  baby: BackupBaby | null;
  activityTypes: BackupActivityType[];
  records: BackupRecord[];
  reminders: BackupReminder[];
  settings: BackupSetting[];
  /** 倒数日：旧备份没有这个字段 → parseBackup 视为空数组（见 parseBackup 注释） */
  countdowns: BackupCountdown[];
  /** 备忘录：旧备份没有这个字段 → parseBackup 视为空数组（同上） */
  notes: BackupNote[];
}

/* ------------------------------ 构造 ------------------------------ */

/**
 * 从库构造完整备份。
 * - baby：未设置过档案时为 null；
 * - activityTypes：只含自定义类型（is_builtin = 0 或 user_modified = 1），
 *   内置类型的定义由 App 自己 seed（与 M2 的约定一致）；**含已软删的自定义
 *   类型**——它们的记录可能仍在（只软删铁律），丢了类型定义记录就没法归档；
 * - records / reminders / settings / countdowns / notes：全量（records、countdowns
 *   与 notes 含 is_deleted = 1 的行）。
 * 全部查询用 ? 参数化。
 */
export function buildBackup(db: Db, appVersion: string): BackupFile {
  const babyRow = db.get<BabyProfileRow>('SELECT * FROM baby_profile WHERE id = 1');
  const typeRows = db.all<ActivityTypeRow>(
    'SELECT * FROM activity_type WHERE is_builtin = ? OR user_modified = ? ORDER BY sort_order ASC',
    [0, 1],
  );
  const recordRows = db.all<RecordRow>('SELECT * FROM record');
  const reminderRows = db.all<ReminderRow>('SELECT * FROM reminder');
  const settingRows = db.all<BackupSetting>('SELECT * FROM settings');
  const countdownRows = db.all<CountdownRow>('SELECT * FROM countdown ORDER BY sort_order ASC');
  const noteRows = db.all<NoteRow>('SELECT * FROM note ORDER BY updated_at DESC, created_at DESC, id ASC');

  const flag = (v: number): 0 | 1 => (v === 1 ? 1 : 0);

  return {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    appVersion,
    baby:
      babyRow === undefined
        ? null
        : {
            name: babyRow.name,
            gender: babyRow.gender,
            birthdayDate: babyRow.birthday_date,
            birthdayTime: babyRow.birthday_time,
            avatarKey: babyRow.avatar_key,
            note: babyRow.note,
            createdAt: babyRow.created_at,
            updatedAt: babyRow.updated_at,
          },
    activityTypes: typeRows.map((t) => ({
      id: t.id,
      name: t.name,
      groupKey: t.group_key,
      iconKey: t.icon_key,
      colorKey: t.color_key,
      metricKind: t.metric_kind,
      unit: t.unit,
      inputSchema: t.input_schema,
      sortOrder: t.sort_order,
      showOnHome: flag(t.show_on_home),
      isBuiltin: flag(t.is_builtin),
      isEnabled: flag(t.is_enabled),
      userModified: flag(t.user_modified),
      isDeleted: flag(t.is_deleted),
      createdAt: t.created_at,
      updatedAt: t.updated_at,
    })),
    records: recordRows.map((r) => ({
      id: r.id,
      typeId: r.type_id,
      startedAt: r.started_at,
      endedAt: r.ended_at,
      amount: r.amount,
      unit: r.unit,
      count: r.count,
      side: r.side,
      detail: r.detail,
      note: r.note,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      isDeleted: flag(r.is_deleted),
    })),
    reminders: reminderRows.map((r) => ({
      id: r.id,
      typeId: r.type_id,
      kind: r.kind,
      intervalMin: r.interval_min,
      atTime: r.at_time,
      enabled: flag(r.enabled),
      lastFiredAt: r.last_fired_at,
    })),
    settings: settingRows.map((s) => ({ key: s.key, value: s.value })),
    countdowns: countdownRows.map((c) => ({
      id: c.id,
      title: c.title,
      targetDate: c.target_date,
      countFromOne: flag(c.count_from_one),
      pinned: flag(c.pinned),
      sortOrder: c.sort_order,
      createdAt: c.created_at,
      updatedAt: c.updated_at,
      isDeleted: flag(c.is_deleted),
    })),
    notes: noteRows.map((n) => ({
      id: n.id,
      title: n.title,
      body: n.body,
      createdAt: n.created_at,
      updatedAt: n.updated_at,
      isDeleted: flag(n.is_deleted),
    })),
  };
}

/* ------------------------------ 摘要 ------------------------------ */

/** 供导入前二次确认对话框展示的摘要（"当前 N 条记录将被…"） */
export interface BackupSummary {
  recordCount: number;
  /** 各 typeId 的记录条数（含已软删的行，与恢复计数口径一致） */
  byType: Record<string, number>;
  activityTypeCount: number;
  hasBaby: boolean;
}

/** 备份摘要（纯计算，不查库） */
export function summarizeBackup(backup: BackupFile): BackupSummary {
  const byType: Record<string, number> = {};
  for (const r of backup.records) {
    byType[r.typeId] = (byType[r.typeId] ?? 0) + 1;
  }
  return {
    recordCount: backup.records.length,
    byType,
    activityTypeCount: backup.activityTypes.length,
    hasBaby: backup.baby !== null,
  };
}

/* ------------------------------ 导出摘要 ------------------------------ */

/** 导出结果摘要（数据页导出结果的 accessibilityLabel「备份好了，共 N 条记录」里数字的来源） */
export interface ExportSummary {
  /** 记录总数（含已软删的行，与备份文件内容口径一致） */
  recordCount: number;
  /** 备份携带的自定义 / 被用户改动过的活动类型数 */
  activityTypeCount: number;
  /** 提醒规则数 */
  reminderCount: number;
  /** 设置键值对数 */
  settingCount: number;
  /** 是否携带宝宝档案 */
  hasBaby: boolean;
  /** 倒数日条数（含已软删的行） */
  countdownCount: number;
  /** 备忘录条数（含已软删的行） */
  noteCount: number;
}

/** 导出摘要（纯计算，不查库；与 summarizeBackup 对应，供导出后的结果展示） */
export function summarizeExport(backup: BackupFile): ExportSummary {
  return {
    recordCount: backup.records.length,
    activityTypeCount: backup.activityTypes.length,
    reminderCount: backup.reminders.length,
    settingCount: backup.settings.length,
    hasBaby: backup.baby !== null,
    countdownCount: backup.countdowns.length,
    noteCount: backup.notes.length,
  };
}

/* ------------------------------ 严格解析 ------------------------------ */

export type ParseBackupResult =
  | { ok: true; backup: BackupFile }
  | { ok: false; errors: string[] };

/** 记录级错误最多列出前 N 条，其余汇总（避免 1000 条脏数据刷爆对话框） */
const MAX_ITEM_ERRORS = 20;

const isStr = (v: unknown): v is string => typeof v === 'string';
const isNonEmptyStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const is01 = (v: unknown): v is 0 | 1 => v === 0 || v === 1;
const isStrOrNull = (v: unknown): v is string | null => v === null || isStr(v);
const isIntOrNull = (v: unknown): v is number | null => v === null || isInt(v);

const METRIC_KIND_VALUES: ReadonlySet<string> = new Set([
  'duration',
  'volume',
  'count',
  'measure',
  'text',
]);

/** 已知内置类型的 id 集合（typeId 校验用；内置类型定义由 App seed） */
const BUILTIN_TYPE_IDS: ReadonlySet<string> = new Set(BUILTIN_ACTIVITY_TYPES.map((t) => t.id));

/** 把各路错误拼成最终列表：记录级 / typeId 级错误超限时截断并附汇总行 */
function composeErrors(
  structural: string[],
  recordErrors: string[],
  typeErrors: string[],
  reminderErrors: string[],
  settingErrors: string[],
  countdownErrors: string[] = [],
  noteErrors: string[] = [],
): string[] {
  const out = [...structural];
  if (recordErrors.length > MAX_ITEM_ERRORS) {
    out.push(...recordErrors.slice(0, MAX_ITEM_ERRORS));
    out.push(`……另有 ${recordErrors.length - MAX_ITEM_ERRORS} 条记录级错误未逐条列出`);
  } else {
    out.push(...recordErrors);
  }
  if (typeErrors.length > MAX_ITEM_ERRORS) {
    out.push(...typeErrors.slice(0, MAX_ITEM_ERRORS));
    out.push(`……另有 ${typeErrors.length - MAX_ITEM_ERRORS} 条未知 typeId 错误未逐条列出`);
  } else {
    out.push(...typeErrors);
  }
  out.push(...reminderErrors, ...settingErrors);
  if (countdownErrors.length > MAX_ITEM_ERRORS) {
    out.push(...countdownErrors.slice(0, MAX_ITEM_ERRORS));
    out.push(`……另有 ${countdownErrors.length - MAX_ITEM_ERRORS} 条倒数日错误未逐条列出`);
  } else {
    out.push(...countdownErrors);
  }
  if (noteErrors.length > MAX_ITEM_ERRORS) {
    out.push(...noteErrors.slice(0, MAX_ITEM_ERRORS));
    out.push(`……另有 ${noteErrors.length - MAX_ITEM_ERRORS} 条备忘录错误未逐条列出`);
  } else {
    out.push(...noteErrors);
  }
  return out;
}

/** 截断汇总行的判定要用的 records[ 前缀（错误文案的定位约定） */
const RECORD_ERROR_PREFIX = 'records[';

/**
 * 严格解析备份 JSON 文本。任何可疑输入都以 ok:false + 可读错误拒绝，
 * 绝不「尽力修复」后静默导入。
 */
export function parseBackup(text: string): ParseBackupResult {
  const structural: string[] = [];
  const recordErrors: string[] = [];
  const typeErrors: string[] = [];
  const reminderErrors: string[] = [];
  const settingErrors: string[] = [];
  const countdownErrors: string[] = [];
  const noteErrors: string[] = [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (e) {
    return {
      ok: false,
      errors: [`不是合法的 JSON：${e instanceof Error ? e.message : String(e)}`],
    };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, errors: ['备份顶层必须是 JSON 对象'] };
  }
  const root = parsed as Record<string, unknown>;

  // format
  if (!('format' in root)) {
    structural.push('缺少 format 字段（期望 "enen-life-journal-backup"）');
  } else if (root.format !== BACKUP_FORMAT) {
    structural.push(`format 不匹配：期望 "enen-life-journal-backup"，实际 ${JSON.stringify(root.format)}`);
  }

  // schemaVersion
  if (root.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    structural.push(`schemaVersion 必须是数字 ${BACKUP_SCHEMA_VERSION}，实际 ${JSON.stringify(root.schemaVersion)}`);
  }

  // exportedAt / appVersion
  if (!isStr(root.exportedAt)) structural.push('exportedAt 必须是字符串（ISO 8601）');
  if (!isStr(root.appVersion)) structural.push('appVersion 必须是字符串');

  // baby（未设置过档案时允许 null / 缺省）
  if (root.baby !== null && root.baby !== undefined) {
    if (typeof root.baby !== 'object' || Array.isArray(root.baby)) {
      structural.push('baby 必须是对象或 null');
    } else {
      const b = root.baby as Record<string, unknown>;
      if (!isStr(b.name)) structural.push('baby 缺少 name 字段（或不是字符串）');
      if (!isStrOrNull(b.gender)) structural.push('baby.gender 必须是字符串或 null');
      if (!isStrOrNull(b.birthdayDate)) structural.push('baby.birthdayDate 必须是字符串或 null');
      if (!isStrOrNull(b.birthdayTime)) structural.push('baby.birthdayTime 必须是字符串或 null');
      if (!isStrOrNull(b.avatarKey)) structural.push('baby.avatarKey 必须是字符串或 null');
      if (!isStrOrNull(b.note)) structural.push('baby.note 必须是字符串或 null');
      if (!isInt(b.createdAt)) structural.push('baby.createdAt 必须是整数毫秒');
      if (!isInt(b.updatedAt)) structural.push('baby.updatedAt 必须是整数毫秒');
    }
  }

  // activityTypes（自定义类型；可为空数组，不能缺失）
  const backupTypeIds = new Set<string>();
  if (!Array.isArray(root.activityTypes)) {
    structural.push('activityTypes 必须是数组');
  } else {
    root.activityTypes.forEach((item, i) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        structural.push(`activityTypes[${i}]：必须是对象`);
        return;
      }
      const t = item as Record<string, unknown>;
      if (!isNonEmptyStr(t.id)) structural.push(`activityTypes[${i}]：缺少 id（或不是非空字符串）`);
      else backupTypeIds.add(t.id);
      if (!isStr(t.name)) structural.push(`activityTypes[${i}]：缺少 name（或不是字符串）`);
      if (!isStr(t.groupKey)) structural.push(`activityTypes[${i}]：缺少 groupKey（或不是字符串）`);
      if (!isStrOrNull(t.iconKey)) structural.push(`activityTypes[${i}]：iconKey 必须是字符串或 null`);
      if (!isStrOrNull(t.colorKey)) structural.push(`activityTypes[${i}]：colorKey 必须是字符串或 null`);
      if (!isStr(t.metricKind) || !METRIC_KIND_VALUES.has(t.metricKind)) {
        structural.push(`activityTypes[${i}]：metricKind 必须是 duration/volume/count/measure/text 之一`);
      }
      if (!isStrOrNull(t.unit)) structural.push(`activityTypes[${i}]：unit 必须是字符串或 null`);
      if (!isStrOrNull(t.inputSchema)) structural.push(`activityTypes[${i}]：inputSchema 必须是字符串或 null`);
      if (!isInt(t.sortOrder)) structural.push(`activityTypes[${i}]：sortOrder 必须是整数`);
      if (!is01(t.showOnHome)) structural.push(`activityTypes[${i}]：showOnHome 必须是 0 或 1`);
      if (!is01(t.isBuiltin)) structural.push(`activityTypes[${i}]：isBuiltin 必须是 0 或 1`);
      if (!is01(t.isEnabled)) structural.push(`activityTypes[${i}]：isEnabled 必须是 0 或 1`);
      if (!is01(t.userModified)) structural.push(`activityTypes[${i}]：userModified 必须是 0 或 1`);
      if (!is01(t.isDeleted)) structural.push(`activityTypes[${i}]：isDeleted 必须是 0 或 1`);
      if (!isInt(t.createdAt)) structural.push(`activityTypes[${i}]：createdAt 必须是整数毫秒`);
      if (!isInt(t.updatedAt)) structural.push(`activityTypes[${i}]：updatedAt 必须是整数毫秒`);
    });
  }

  // records（结构 + 类型）
  const recordTypeIds: string[] = [];
  if (!Array.isArray(root.records)) {
    structural.push(`records 必须是数组，实际 ${root.records === undefined ? '缺失' : typeof root.records}`);
  } else {
    root.records.forEach((item, i) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        recordErrors.push(`${RECORD_ERROR_PREFIX}${i}]：必须是对象`);
        return;
      }
      const r = item as Record<string, unknown>;
      if (!isNonEmptyStr(r.id)) recordErrors.push(`${RECORD_ERROR_PREFIX}${i}]：缺少 id（或不是非空字符串）`);
      if (!isNonEmptyStr(r.typeId)) recordErrors.push(`${RECORD_ERROR_PREFIX}${i}]：缺少 typeId（或不是非空字符串）`);
      else recordTypeIds.push(r.typeId);
      if (!isInt(r.startedAt)) {
        recordErrors.push(`${RECORD_ERROR_PREFIX}${i}]：startedAt 必须是整数毫秒，实际 ${JSON.stringify(r.startedAt)}`);
      }
      if (!isIntOrNull(r.endedAt)) recordErrors.push(`${RECORD_ERROR_PREFIX}${i}]：endedAt 必须是整数毫秒或 null`);
      if (r.amount !== null && typeof r.amount !== 'number') {
        recordErrors.push(`${RECORD_ERROR_PREFIX}${i}]：amount 必须是数字或 null`);
      }
      if (!isStrOrNull(r.unit)) recordErrors.push(`${RECORD_ERROR_PREFIX}${i}]：unit 必须是字符串或 null`);
      if (!isIntOrNull(r.count)) recordErrors.push(`${RECORD_ERROR_PREFIX}${i}]：count 必须是整数或 null`);
      if (!isStrOrNull(r.side)) recordErrors.push(`${RECORD_ERROR_PREFIX}${i}]：side 必须是字符串或 null`);
      if (!isStrOrNull(r.detail)) recordErrors.push(`${RECORD_ERROR_PREFIX}${i}]：detail 必须是字符串或 null`);
      if (!isStrOrNull(r.note)) recordErrors.push(`${RECORD_ERROR_PREFIX}${i}]：note 必须是字符串或 null`);
      if (!isInt(r.createdAt)) recordErrors.push(`${RECORD_ERROR_PREFIX}${i}]：createdAt 必须是整数毫秒`);
      if (!isInt(r.updatedAt)) recordErrors.push(`${RECORD_ERROR_PREFIX}${i}]：updatedAt 必须是整数毫秒`);
      if (!is01(r.isDeleted)) recordErrors.push(`${RECORD_ERROR_PREFIX}${i}]：isDeleted 必须是 0 或 1`);
    });
  }

  // typeId 必须可归属：内置类型，或备份自带的自定义类型
  for (const typeId of recordTypeIds) {
    if (BUILTIN_TYPE_IDS.has(typeId) || backupTypeIds.has(typeId)) continue;
    typeErrors.push(`records：未知 typeId "${typeId}"——既不是内置类型，也不在备份的 activityTypes 里`);
  }

  // reminders
  if (!Array.isArray(root.reminders)) {
    structural.push('reminders 必须是数组');
  } else {
    root.reminders.forEach((item, i) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        reminderErrors.push(`reminders[${i}]：必须是对象`);
        return;
      }
      const r = item as Record<string, unknown>;
      if (!isNonEmptyStr(r.id)) reminderErrors.push(`reminders[${i}]：缺少 id（或不是非空字符串）`);
      if (r.typeId !== null && !isNonEmptyStr(r.typeId)) {
        reminderErrors.push(`reminders[${i}]：typeId 必须是非空字符串或 null`);
      }
      if (!isNonEmptyStr(r.kind)) reminderErrors.push(`reminders[${i}]：缺少 kind（或不是非空字符串）`);
      if (!isIntOrNull(r.intervalMin)) reminderErrors.push(`reminders[${i}]：intervalMin 必须是整数或 null`);
      if (!isStrOrNull(r.atTime)) reminderErrors.push(`reminders[${i}]：atTime 必须是字符串或 null`);
      if (!is01(r.enabled)) reminderErrors.push(`reminders[${i}]：enabled 必须是 0 或 1`);
      if (!isIntOrNull(r.lastFiredAt)) reminderErrors.push(`reminders[${i}]：lastFiredAt 必须是整数毫秒或 null`);
    });
  }

  // settings
  if (!Array.isArray(root.settings)) {
    structural.push('settings 必须是数组');
  } else {
    root.settings.forEach((item, i) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        settingErrors.push(`settings[${i}]：必须是对象`);
        return;
      }
      const s = item as Record<string, unknown>;
      if (!isNonEmptyStr(s.key)) settingErrors.push(`settings[${i}]：缺少 key（或不是非空字符串）`);
      if (!isStrOrNull(s.value)) settingErrors.push(`settings[${i}]：value 必须是字符串或 null`);
    });
  }

  // countdowns（2026-11-24 新增；**可缺省**：旧备份没有这个字段 → 视为空数组，
  // 保证「导入旧备份」仍然成功。一旦出现就必须是数组，元素逐字段校验。）
  if (root.countdowns !== undefined && !Array.isArray(root.countdowns)) {
    structural.push('countdowns 必须是数组（旧备份可以没有这个字段）');
  } else if (Array.isArray(root.countdowns)) {
    root.countdowns.forEach((item, i) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        countdownErrors.push(`countdowns[${i}]：必须是对象`);
        return;
      }
      const c = item as Record<string, unknown>;
      if (!isNonEmptyStr(c.id)) countdownErrors.push(`countdowns[${i}]：缺少 id（或不是非空字符串）`);
      // 标题只要求非空：长度上限是 App 内录入的限制，不拿它拒绝用户手里的旧备份
      if (!isNonEmptyStr(c.title)) countdownErrors.push(`countdowns[${i}]：缺少 title（或不是非空字符串）`);
      if (!isStr(c.targetDate) || !isValidCountdownDate(c.targetDate)) {
        countdownErrors.push(
          `countdowns[${i}]：targetDate 必须是真实存在的 YYYY-MM-DD，实际 ${JSON.stringify(c.targetDate)}`,
        );
      }
      if (!is01(c.countFromOne)) countdownErrors.push(`countdowns[${i}]：countFromOne 必须是 0 或 1`);
      if (!is01(c.pinned)) countdownErrors.push(`countdowns[${i}]：pinned 必须是 0 或 1`);
      if (!isInt(c.sortOrder)) countdownErrors.push(`countdowns[${i}]：sortOrder 必须是整数`);
      if (!isInt(c.createdAt)) countdownErrors.push(`countdowns[${i}]：createdAt 必须是整数毫秒`);
      if (!isInt(c.updatedAt)) countdownErrors.push(`countdowns[${i}]：updatedAt 必须是整数毫秒`);
      if (!is01(c.isDeleted)) countdownErrors.push(`countdowns[${i}]：isDeleted 必须是 0 或 1`);
    });
  }

  // notes（2026-11-25 新增；**可缺省**：旧备份没有这个字段 → 视为空数组，
  // 保证「导入旧备份」仍然成功。一旦出现就必须是数组，元素逐字段校验。
  // title / body 允许空串：长度与「不能都为空」是 App 内录入的限制，
  // 不拿它拒绝用户手里的旧备份。
  if (root.notes !== undefined && !Array.isArray(root.notes)) {
    structural.push('notes 必须是数组（旧备份可以没有这个字段）');
  } else if (Array.isArray(root.notes)) {
    root.notes.forEach((item, i) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        noteErrors.push(`notes[${i}]：必须是对象`);
        return;
      }
      const n = item as Record<string, unknown>;
      if (!isNonEmptyStr(n.id)) noteErrors.push(`notes[${i}]：缺少 id（或不是非空字符串）`);
      if (!isStr(n.title)) noteErrors.push(`notes[${i}]：title 必须是字符串`);
      if (!isStr(n.body)) noteErrors.push(`notes[${i}]：body 必须是字符串`);
      if (!isInt(n.createdAt)) noteErrors.push(`notes[${i}]：createdAt 必须是整数毫秒`);
      if (!isInt(n.updatedAt)) noteErrors.push(`notes[${i}]：updatedAt 必须是整数毫秒`);
      if (!is01(n.isDeleted)) noteErrors.push(`notes[${i}]：isDeleted 必须是 0 或 1`);
    });
  }

  const errors = composeErrors(
    structural,
    recordErrors,
    typeErrors,
    reminderErrors,
    settingErrors,
    countdownErrors,
    noteErrors,
  );
  if (errors.length > 0) return { ok: false, errors };

  // 校验已逐字段通过，此处才把原始 JSON 收敛为 BackupFile（validate-then-cast）
  return {
    ok: true,
    backup: {
      format: BACKUP_FORMAT,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: root.exportedAt as string,
      appVersion: root.appVersion as string,
      baby: root.baby === null || root.baby === undefined ? null : (root.baby as unknown as BackupBaby),
      activityTypes: root.activityTypes as unknown as BackupActivityType[],
      records: root.records as unknown as BackupRecord[],
      reminders: root.reminders as unknown as BackupReminder[],
      settings: root.settings as unknown as BackupSetting[],
      countdowns: Array.isArray(root.countdowns)
        ? (root.countdowns as unknown as BackupCountdown[])
        : [],
      notes: Array.isArray(root.notes) ? (root.notes as unknown as BackupNote[]) : [],
    },
  };
}

/* ------------------------------ 恢复（合并） ------------------------------ */

/** 恢复结果计数（针对 records；inserted + updated + skipped = 备份记录总数） */
export interface RestoreResult {
  /** 备份里有、库里原本没有的记录数 */
  inserted: number;
  /** 备份与库里同 id、被备份版本覆盖的记录数 */
  updated: number;
  /** 无法恢复的记录数（其 typeId 在恢复后仍不存在；合法备份不应出现） */
  skipped: number;
}

const TYPE_UPSERT_SQL = `INSERT INTO activity_type (
  id, name, group_key, icon_key, color_key, metric_kind, unit, input_schema,
  sort_order, show_on_home, is_builtin, is_enabled, user_modified, is_deleted,
  created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  name = excluded.name,
  group_key = excluded.group_key,
  icon_key = excluded.icon_key,
  color_key = excluded.color_key,
  metric_kind = excluded.metric_kind,
  unit = excluded.unit,
  input_schema = excluded.input_schema,
  sort_order = excluded.sort_order,
  show_on_home = excluded.show_on_home,
  is_builtin = excluded.is_builtin,
  is_enabled = excluded.is_enabled,
  user_modified = excluded.user_modified,
  is_deleted = excluded.is_deleted,
  created_at = excluded.created_at,
  updated_at = excluded.updated_at`;

const RECORD_UPSERT_SQL = `INSERT INTO record (
  id, type_id, started_at, ended_at, amount, unit, count, side, detail, note,
  created_at, updated_at, is_deleted
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  type_id = excluded.type_id,
  started_at = excluded.started_at,
  ended_at = excluded.ended_at,
  amount = excluded.amount,
  unit = excluded.unit,
  count = excluded.count,
  side = excluded.side,
  detail = excluded.detail,
  note = excluded.note,
  created_at = excluded.created_at,
  updated_at = excluded.updated_at,
  is_deleted = excluded.is_deleted`;

const REMINDER_UPSERT_SQL = `INSERT INTO reminder (
  id, type_id, kind, interval_min, at_time, enabled, last_fired_at
) VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  type_id = excluded.type_id,
  kind = excluded.kind,
  interval_min = excluded.interval_min,
  at_time = excluded.at_time,
  enabled = excluded.enabled,
  last_fired_at = excluded.last_fired_at`;

const SETTING_UPSERT_SQL = `INSERT INTO settings (key, value) VALUES (?, ?)
ON CONFLICT(key) DO UPDATE SET value = excluded.value`;

const COUNTDOWN_UPSERT_SQL = `INSERT INTO countdown (
  id, title, target_date, count_from_one, pinned, sort_order,
  created_at, updated_at, is_deleted
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  title = excluded.title,
  target_date = excluded.target_date,
  count_from_one = excluded.count_from_one,
  pinned = excluded.pinned,
  sort_order = excluded.sort_order,
  created_at = excluded.created_at,
  updated_at = excluded.updated_at,
  is_deleted = excluded.is_deleted`;

const NOTE_UPSERT_SQL = `INSERT INTO note (
  id, title, body, created_at, updated_at, is_deleted
) VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  title = excluded.title,
  body = excluded.body,
  created_at = excluded.created_at,
  updated_at = excluded.updated_at,
  is_deleted = excluded.is_deleted`;

/**
 * baby 的 upsert 是「字段级非空合并」，不是整行覆盖（语义见文件头与
 * restoreBackup 的注释；迁移产出的备份总带 baby，但可空字段常为 null，
 * 整行覆盖会把「先填档案再导入」的本机档案清空）。ON CONFLICT 分支：
 * - 可空字段（gender / birthday_date / birthday_time / avatar_key / note）：
 *   COALESCE(excluded.x, baby_profile.x) —— 备份为 null → 保留库中现有值，
 *   绝不把本机已填的非空值改成空；
 * - name（NOT NULL）：备份为空串 → 保留库中现有值（空串视为「备份没有
 *   这个信息」，与 null 同类），非空 → 覆盖；
 * - created_at：保持库中现有值 —— 备份里的 created_at 是「那个库」的建档
 *   时间，不是本机的；
 * - updated_at：取备份值 —— 与本文件其余 upsert（record / activity_type /
 *   reminder 的 updated_at = excluded.updated_at）语义一致，且同一备份
 *   重复导入结果幂等（不会一再刷新时间戳）。
 * 首次插入（本机原本无档案，正常迁移路径）不受影响：全部取备份值。
 */
const BABY_UPSERT_SQL = `INSERT INTO baby_profile (
  id, name, gender, birthday_date, birthday_time, avatar_key, note, created_at, updated_at
) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE baby_profile.name END,
  gender = COALESCE(excluded.gender, baby_profile.gender),
  birthday_date = COALESCE(excluded.birthday_date, baby_profile.birthday_date),
  birthday_time = COALESCE(excluded.birthday_time, baby_profile.birthday_time),
  avatar_key = COALESCE(excluded.avatar_key, baby_profile.avatar_key),
  note = COALESCE(excluded.note, baby_profile.note),
  created_at = baby_profile.created_at,
  updated_at = excluded.updated_at`;

/**
 * 把备份合并进库（按 id upsert，见文件头的语义说明）。
 *
 * - 顺序：先 activityTypes（保证 records 的 type_id 可归属），再 records、
 *   reminders、settings、countdowns、notes，最后 baby；
 * - 备份里没有的现有行一律保留；绝不 DELETE；
 * - 整个恢复包在一个事务里：任何一条失败整体回滚，库里不会留下半份备份；
 * - baby 为 null（备份没带档案）时**保留**库里现有档案，不覆盖为空；
 * - baby 非 null 时按**字段级非空合并** upsert（BABY_UPSERT_SQL）：可空字段
 *   （gender / birthdayDate / birthdayTime / avatarKey / note）备份为 null →
 *   保留库中现有值；name 备份为空串 → 保留库中现有值，非空 → 覆盖——
 *   绝不把本机已填的非空值改成空（迁移备份总带 baby 而可空字段常为 null，
 *   整行覆盖会把「先填档案再导入」的数据清空，违反「不会删除任何数据」
 *   的承诺）；created_at 冲突时保持库中现有值（建档时间属于本库），
 *   updated_at 取备份值（与其余表 upsert 一致，重复导入幂等）；
 * - reminders 的 typeId 非空但无法归属时跳过该条（外键不可满足），
 *   不计入记录口径的 skipped。
 */
export function restoreBackup(db: Db, backup: BackupFile): RestoreResult {
  let inserted = 0;
  let updated = 0;
  let skipped = 0;

  db.transaction(() => {
    for (const t of backup.activityTypes) {
      db.run(TYPE_UPSERT_SQL, [
        t.id, t.name, t.groupKey, t.iconKey, t.colorKey, t.metricKind, t.unit,
        t.inputSchema, t.sortOrder, t.showOnHome, t.isBuiltin, t.isEnabled,
        t.userModified, t.isDeleted, t.createdAt, t.updatedAt,
      ]);
    }

    for (const r of backup.records) {
      // typeId 必须已存在（合法备份在 parse 时已校验；直调时兜底防外键失败）
      const typeExists = db.get('SELECT 1 AS ok FROM activity_type WHERE id = ?', [r.typeId]);
      if (typeExists === undefined) {
        skipped++;
        continue;
      }
      const exists = db.get('SELECT 1 AS ok FROM record WHERE id = ?', [r.id]);
      db.run(RECORD_UPSERT_SQL, [
        r.id, r.typeId, r.startedAt, r.endedAt, r.amount, r.unit, r.count,
        r.side, r.detail, r.note, r.createdAt, r.updatedAt, r.isDeleted,
      ]);
      if (exists === undefined) inserted++;
      else updated++;
    }

    for (const rem of backup.reminders) {
      if (rem.typeId !== null) {
        const typeExists = db.get('SELECT 1 AS ok FROM activity_type WHERE id = ?', [rem.typeId]);
        if (typeExists === undefined) continue;
      }
      db.run(REMINDER_UPSERT_SQL, [
        rem.id, rem.typeId, rem.kind, rem.intervalMin, rem.atTime, rem.enabled, rem.lastFiredAt,
      ]);
    }

    for (const s of backup.settings) {
      db.run(SETTING_UPSERT_SQL, [s.key, s.value]);
    }

    // 倒数日：按 id upsert 合并，备份里没有的现有条目原样保留（绝不 DELETE）。
    // 置顶「同一时间最多一个」由 App 写入时保证；导入按备份原样恢复（软删行也恢复）。
    for (const c of backup.countdowns) {
      db.run(COUNTDOWN_UPSERT_SQL, [
        c.id, c.title, c.targetDate, c.countFromOne, c.pinned, c.sortOrder,
        c.createdAt, c.updatedAt, c.isDeleted,
      ]);
    }

    // 备忘录：按 id upsert 合并，备份里没有的现有条目原样保留（绝不 DELETE）。
    for (const n of backup.notes) {
      db.run(NOTE_UPSERT_SQL, [
        n.id, n.title, n.body, n.createdAt, n.updatedAt, n.isDeleted,
      ]);
    }

    if (backup.baby !== null) {
      db.run(BABY_UPSERT_SQL, [
        backup.baby.name, backup.baby.gender, backup.baby.birthdayDate,
        backup.baby.birthdayTime, backup.baby.avatarKey, backup.baby.note,
        backup.baby.createdAt, backup.baby.updatedAt,
      ]);
    }
  });

  return { inserted, updated, skipped };
}
