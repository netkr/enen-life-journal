/**
 * 数据访问层（依赖注入：所有函数的第一个参数是 Db，见 src/db/db.ts）。
 *
 * 约定：
 * - 所有 SQL 一律用 `?` 占位符参数化，绝不拼接外部输入；
 *   仅有的动态部分（listActivityTypes 的过滤子句、updateRecord 的 SET 列名）
 *   由**代码内固定字面量**组成，不包含任何运行时外部字符串。
 * - 时间戳一律 epoch 毫秒；区间查询统一按**半开区间 [fromMs, toMs)** 处理
 *   （started_at >= ? AND started_at < ?），与 src/logic/duration.ts 的
 *   splitByLocalDay「含起点、不含终点」约定一致。
 * - 本仓库不使用 DELETE 语句：删除语义一律 UPDATE ... SET is_deleted = 1。
 * - 自然日边界复用 src/logic/duration.ts 的 splitByLocalDay，不另写边界逻辑。
 * - 本层不持有连接、不 import expo-sqlite：expo 环境的单例 Db 由
 *   src/db/expoAdapter.ts 的 getDb() 提供，Node 测试用 tests/dbAdapter.node.ts
 *   的 makeNodeDb 适配 node:sqlite。
 */

import { splitByLocalDay } from '../logic/duration.ts';
import type { OverviewRecord } from '../logic/overview.ts';
import { buildSearchWhere, type SearchResultRow } from '../logic/search.ts';
import type { Db } from './db.ts';
import type { ActivityTypeRow, CountdownRow, NoteRow, RecordRow } from './types.ts';

/* ---------------------------- 宝宝档案 ---------------------------- */

/** 宝宝档案（单行表 baby_profile 的业务视图，id 恒为 1） */
export interface BabyProfile {
  name: string;
  gender: string | null;
  birthdayDate: string | null;
  birthdayTime: string | null;
  avatarKey: string | null;
  note: string | null;
}

/** 读取宝宝档案；未填过时返回 null */
export function getBabyProfile(db: Db): BabyProfile | null {
  const row = db.get<{
    name: string;
    gender: string | null;
    birthday_date: string | null;
    birthday_time: string | null;
    avatar_key: string | null;
    note: string | null;
  }>(
    'SELECT name, gender, birthday_date, birthday_time, avatar_key, note FROM baby_profile WHERE id = 1',
  );
  if (!row) return null;
  return {
    name: row.name,
    gender: row.gender,
    birthdayDate: row.birthday_date,
    birthdayTime: row.birthday_time,
    avatarKey: row.avatar_key,
    note: row.note,
  };
}

/** 保存宝宝档案的字段（M2b 只开放这三项） */
export interface SaveBabyProfileInput {
  name: string;
  gender: string | null;
  birthdayDate: string | null;
}

/** upsert 单行档案（INSERT ... ON CONFLICT(id) DO UPDATE），updated_at 用当前毫秒 */
export function saveBabyProfile(db: Db, profile: SaveBabyProfileInput): void {
  const now = Date.now();
  db.run(
    `INSERT INTO baby_profile (
      id, name, gender, birthday_date, birthday_time, avatar_key, note, created_at, updated_at
    ) VALUES (1, ?, ?, ?, NULL, NULL, NULL, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      gender = excluded.gender,
      birthday_date = excluded.birthday_date,
      updated_at = excluded.updated_at`,
    [profile.name, profile.gender, profile.birthdayDate, now, now],
  );
}

/* ---------------------------- 活动类型 ---------------------------- */

export interface ListActivityTypesOptions {
  /** 只取首页展示的（show_on_home = 1），默认 false */
  homeOnly?: boolean;
  /** 只取启用的（is_enabled = 1），默认 true */
  enabledOnly?: boolean;
}

/** 列出未软删的活动类型，按 sort_order 升序；过滤子句全部为固定字面量 */
export function listActivityTypes(
  db: Db,
  opts: ListActivityTypesOptions = {},
): ActivityTypeRow[] {
  const { homeOnly = false, enabledOnly = true } = opts;
  const clauses: string[] = ['is_deleted = 0'];
  if (homeOnly) clauses.push('show_on_home = 1');
  if (enabledOnly) clauses.push('is_enabled = 1');
  return db.all<ActivityTypeRow>(
    `SELECT * FROM activity_type WHERE ${clauses.join(' AND ')} ORDER BY sort_order ASC`,
  );
}

/* ------------------------------ 记录 ------------------------------ */

/** 读取某类型最近一条未软删记录（按开始时间倒序）；无记录返回 null */
export function getLatestRecord(db: Db, typeId: string): RecordRow | null {
  return (
    db.get<RecordRow>(
      'SELECT * FROM record WHERE type_id = ? AND is_deleted = 0 ORDER BY started_at DESC, created_at DESC LIMIT 1',
      [typeId],
    ) ?? null
  );
}

/** [fromMs, toMs) 内某类型的未软删记录条数 */
export function countRecords(db: Db, typeId: string, fromMs: number, toMs: number): number {
  const row = db.get<{ n: number }>(
    'SELECT COUNT(*) AS n FROM record WHERE type_id = ? AND is_deleted = 0 AND started_at >= ? AND started_at < ?',
    [typeId, fromMs, toMs],
  );
  return row?.n ?? 0;
}

/** [fromMs, toMs) 内某类型的 amount 合计；无记录 / 全为 null 时返回 0 */
export function sumAmount(db: Db, typeId: string, fromMs: number, toMs: number): number {
  const row = db.get<{ s: number }>(
    'SELECT COALESCE(SUM(amount), 0) AS s FROM record WHERE type_id = ? AND is_deleted = 0 AND started_at >= ? AND started_at < ?',
    [typeId, fromMs, toMs],
  );
  return row?.s ?? 0;
}

/** [fromMs, toMs) 内某类型的 count 合计；无记录 / 全为 null 时返回 0 */
export function sumCount(db: Db, typeId: string, fromMs: number, toMs: number): number {
  const row = db.get<{ s: number }>(
    'SELECT COALESCE(SUM(count), 0) AS s FROM record WHERE type_id = ? AND is_deleted = 0 AND started_at >= ? AND started_at < ?',
    [typeId, fromMs, toMs],
  );
  return row?.s ?? 0;
}

/**
 * [fromMs, toMs) 内某类型的时长合计（ended_at - started_at）；
 * 只统计 ended_at 非空的行。
 */
export function sumDurationMs(db: Db, typeId: string, fromMs: number, toMs: number): number {
  const row = db.get<{ s: number }>(
    'SELECT COALESCE(SUM(ended_at - started_at), 0) AS s FROM record WHERE type_id = ? AND is_deleted = 0 AND ended_at IS NOT NULL AND started_at >= ? AND started_at < ?',
    [typeId, fromMs, toMs],
  );
  return row?.s ?? 0;
}

/** 唯一一条进行中记录（ended_at IS NULL 且未软删）；没有则返回 null */
export function getOngoingRecord(db: Db): RecordRow | null {
  return (
    db.get<RecordRow>(
      'SELECT * FROM record WHERE ended_at IS NULL AND is_deleted = 0 ORDER BY started_at DESC LIMIT 1',
    ) ?? null
  );
}

/** 新建记录的输入（id 由调用方生成，如 UUID；created_at/updated_at 由本层填当前毫秒） */
export interface NewRecordInput {
  id: string;
  typeId: string;
  startedAt: number;
  endedAt: number | null;
  amount: number | null;
  unit: string | null;
  count: number | null;
  side: string | null;
  /** JSON 字符串或 null */
  detail: string | null;
  note: string | null;
}

/** 插入一条未软删记录 */
export function insertRecord(db: Db, rec: NewRecordInput): void {
  const now = Date.now();
  db.run(
    `INSERT INTO record (
      id, type_id, started_at, ended_at, amount, unit, count, side, detail, note,
      created_at, updated_at, is_deleted
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    [
      rec.id,
      rec.typeId,
      rec.startedAt,
      rec.endedAt,
      rec.amount,
      rec.unit,
      rec.count,
      rec.side,
      rec.detail,
      rec.note,
      now,
      now,
    ],
  );
}

/** 可被 updateRecord 修改的字段（列名到补丁键的映射，固定白名单） */
export interface RecordPatch {
  typeId?: string;
  startedAt?: number;
  endedAt?: number | null;
  amount?: number | null;
  unit?: string | null;
  count?: number | null;
  side?: string | null;
  detail?: string | null;
  note?: string | null;
}

const RECORD_PATCH_COLUMNS: ReadonlyArray<readonly [keyof RecordPatch, string]> = [
  ['typeId', 'type_id'],
  ['startedAt', 'started_at'],
  ['endedAt', 'ended_at'],
  ['amount', 'amount'],
  ['unit', 'unit'],
  ['count', 'count'],
  ['side', 'side'],
  ['detail', 'detail'],
  ['note', 'note'],
];

/** 按补丁更新记录（SET 列名来自上面的固定白名单，值参数化）；updated_at 总是刷新 */
export function updateRecord(db: Db, id: string, patch: RecordPatch): void {
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [key, column] of RECORD_PATCH_COLUMNS) {
    if (patch[key] === undefined) continue;
    sets.push(`${column} = ?`);
    params.push(patch[key]);
  }
  sets.push('updated_at = ?');
  params.push(Date.now());
  params.push(id);
  db.run(`UPDATE record SET ${sets.join(', ')} WHERE id = ?`, params);
}

/** 软删：UPDATE ... SET is_deleted = 1（本仓库绝不 DELETE） */
export function softDeleteRecord(db: Db, id: string): void {
  db.run('UPDATE record SET is_deleted = 1, updated_at = ? WHERE id = ?', [
    Date.now(),
    id,
  ]);
}

/** 撤销软删：UPDATE ... SET is_deleted = 0（时间轴撤销条用；同样绝不 DELETE） */
export function restoreRecord(db: Db, id: string): void {
  db.run('UPDATE record SET is_deleted = 0, updated_at = ? WHERE id = ?', [
    Date.now(),
    id,
  ]);
}

/** 按 id 读取单个未软删记录；无则返回 null（编辑预填用） */
export function getRecordById(db: Db, id: string): RecordRow | null {
  return (
    db.get<RecordRow>(
      'SELECT * FROM record WHERE id = ? AND is_deleted = 0',
      [id],
    ) ?? null
  );
}

/**
 * [fromMs, toMs) 内全部未软删记录（不限类型），started_at 倒序（时间轴分组用：
 * 倒序遍历即天然按日期从近到远分组，日内条目也保持倒序）。
 */
export function listRecordsBetween(db: Db, fromMs: number, toMs: number): RecordRow[] {
  return db.all<RecordRow>(
    'SELECT * FROM record WHERE is_deleted = 0 AND started_at >= ? AND started_at < ? ORDER BY started_at DESC, created_at DESC',
    [fromMs, toMs],
  );
}

/**
 * 时间轴分页探测：`started_at` **严格早于** beforeMs 的未软删记录，取前 limit 条。
 *
 * 排序与 listRecordsBetween 同一口径（started_at DESC, created_at DESC），
 * 再用 id DESC 作为最后的确定性次序键——批量导入时多条记录的 created_at
 * 可能落在同一毫秒，没有它同毫秒内的顺序就不确定，分页边界也就无法复现。
 *
 * limit 必须是正整数：非法值（0 / 负数 / 小数 / NaN）直接抛错，绝不静默绑成
 * SQLite 的「LIMIT -1 = 无上限」——那会让「一次只读一页」的保护悄悄失效。
 */
export function listRecordsStartedBefore(db: Db, beforeMs: number, limit: number): RecordRow[] {
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new Error(`时间轴分页 limit 必须是正整数（收到 ${String(limit)}）`);
  }
  return db.all<RecordRow>(
    'SELECT * FROM record WHERE is_deleted = 0 AND started_at < ? ORDER BY started_at DESC, created_at DESC, id DESC LIMIT ?',
    [beforeMs, limit],
  );
}

/* ----------------------- 单项目记录列表（2026-11-23） ----------------------- */

/**
 * 单项目记录分页参数的校验（导出给调用方与单测）。
 * 非法（非整数 / 负数）直接抛错，绝不静默绑成 SQLite 的「LIMIT -1 = 无上限」——
 * 那会让「只渲染最近 200 条」的保护悄悄失效。
 */
export function assertPageArgs(limit: number, offset: number): void {
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new Error(`分页 limit 必须是正整数（收到 ${String(limit)}）`);
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw new Error(`分页 offset 必须是非负整数（收到 ${String(offset)}）`);
  }
}

/**
 * 某项目的未软删记录，started_at 倒序（同毫秒按 created_at 倒序），
 * 分页取 [offset, offset + limit)。
 *
 * 不 JOIN activity_type：项目被软删后，它的历史记录仍要能在这个列表里打开
 * （与时间轴 listRecordsBetween 的口径一致）。
 */
export function listRecordsByType(
  db: Db,
  typeId: string,
  limit: number,
  offset: number,
): RecordRow[] {
  assertPageArgs(limit, offset);
  return db.all<RecordRow>(
    'SELECT * FROM record WHERE type_id = ? AND is_deleted = 0 ORDER BY started_at DESC, created_at DESC LIMIT ? OFFSET ?',
    [typeId, limit, offset],
  );
}

/** 某项目未软删记录的总条数（判断「加载更多」是否还有下一页） */
export function countRecordsByType(db: Db, typeId: string): number {
  const row = db.get<{ n: number }>(
    'SELECT COUNT(*) AS n FROM record WHERE type_id = ? AND is_deleted = 0',
    [typeId],
  );
  return row?.n ?? 0;
}

/** 全部未软删记录的总条数（首页「该备份了」提醒的门槛：0 条记录不打扰） */
export function countLiveRecords(db: Db): number {
  const row = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM record WHERE is_deleted = 0');
  return row?.n ?? 0;
}

/* ----------------------------- 搜索（PRD §4.8） ----------------------------- */

/** 搜索条件（页面输入框的原样文本；归一化与转义由 logic/search.ts 负责） */
export interface SearchOptions {
  keyword: string;
  fromDate: string;
  toDate: string;
}

/**
 * 搜索未软删记录：关键词（note / detail / 活动类型中文名）+ 日期范围，
 * started_at 倒序（同秒按 created_at 倒序，与时间轴一致）。
 * where 片段由 buildSearchWhere 生成（固定结构 + ? 占位符，LIKE 已转义）；
 * LEFT JOIN 保证类型被软删后其历史记录仍可按 note/detail 搜到。
 * offsetMinutes 是相对 UTC 的偏移分钟数（+08:00 → 480），由调用方按设备时区传入。
 */
export function searchRecords(
  db: Db,
  opts: SearchOptions,
  offsetMinutes: number,
): SearchResultRow[] {
  const { where, params } = buildSearchWhere(opts, offsetMinutes);
  return db.all<SearchResultRow>(
    `SELECT r.*, t.name AS type_name, t.metric_kind AS type_metric_kind, t.unit AS type_unit
     FROM record r LEFT JOIN activity_type t ON t.id = r.type_id
     WHERE r.is_deleted = 0${where}
     ORDER BY r.started_at DESC, r.created_at DESC`,
    params,
  );
}

/* --------------------------- 统计汇总 --------------------------- */

/** 按 id 读取单个未软删活动类型；无则返回 null（快捷录入弹窗用） */
export function getActivityType(db: Db, id: string): ActivityTypeRow | null {
  return (
    db.get<ActivityTypeRow>(
      'SELECT * FROM activity_type WHERE id = ? AND is_deleted = 0',
      [id],
    ) ?? null
  );
}

/**
 * 按 id 读取活动类型，**包含已软删的**（2026-11-23 项目管理）。
 * 只给「编辑 / 查看历史记录」用：项目被删除后，它的历史记录仍要能打开编辑，
 * 表单需要类型定义（名称 / 单位 / input_schema / metric_kind）。
 * **新增记录**必须继续用 getActivityType（拒绝已删除项目）。
 */
export function getActivityTypeIncludingDeleted(db: Db, id: string): ActivityTypeRow | null {
  return db.get<ActivityTypeRow>('SELECT * FROM activity_type WHERE id = ?', [id]) ?? null;
}

/**
 * 全部活动类型（含未启用与已软删），sort_order 升序。
 * - 项目管理页要列出「已删除」区（恢复入口）；
 * - 时间轴用它解析类型名/图标——项目被删后历史记录仍需显示名字。
 */
export function listAllActivityTypes(db: Db): ActivityTypeRow[] {
  return db.all<ActivityTypeRow>('SELECT * FROM activity_type ORDER BY sort_order ASC');
}

/* ------------------------ 项目管理（2026-11-23） ------------------------ */

/** 新建活动类型的输入（颜色跟随分组，由调用方按 groupColor 渲染，不入库色值） */
export interface NewActivityTypeInput {
  id: string;
  name: string;
  groupKey: string;
  iconKey: string;
  /** 分组色键（与 group_key 一致，仅作展示语义保留） */
  colorKey: string;
  metricKind: string;
  unit: string | null;
  sortOrder: number;
  showOnHome: 0 | 1;
}

/** 插入一个用户新建的活动类型（is_builtin=0、启用、未软删、user_modified=0） */
export function insertCustomActivityType(db: Db, input: NewActivityTypeInput): void {
  const now = Date.now();
  db.run(
    `INSERT INTO activity_type (
      id, name, group_key, icon_key, color_key, metric_kind, unit, input_schema,
      sort_order, show_on_home, is_builtin, is_enabled, user_modified, is_deleted,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 0, 1, 0, 0, ?, ?)`,
    [
      input.id,
      input.name,
      input.groupKey,
      input.iconKey,
      input.colorKey,
      input.metricKind,
      input.unit,
      input.sortOrder,
      input.showOnHome,
      now,
      now,
    ],
  );
}

/**
 * 软删活动类型（UPDATE is_deleted = 1，本仓库不使用 DELETE）。
 * 内置项目同时置 user_modified = 1：标记「用户动过」，升级种子不会把它复活
 * （seed.ts 的 INSERT ... ON CONFLICT DO NOTHING）。历史记录不受影响。
 */
export function softDeleteActivityType(db: Db, id: string): void {
  db.run(
    `UPDATE activity_type SET
       is_deleted = 1,
       user_modified = CASE WHEN is_builtin = 1 THEN 1 ELSE user_modified END,
       updated_at = ?
     WHERE id = ?`,
    [Date.now(), id],
  );
}

/** 恢复软删的活动类型（is_deleted = 0）；保留 user_modified 标记 */
export function restoreActivityType(db: Db, id: string): void {
  db.run('UPDATE activity_type SET is_deleted = 0, updated_at = ? WHERE id = ?', [
    Date.now(),
    id,
  ]);
}

/**
 * 首页显示开关（show_on_home）。内置项目同时置 user_modified = 1：
 * 用户改过「首页显示」后，升级逻辑不得用内置默认值覆盖。
 */
export function setActivityTypeShowOnHome(db: Db, id: string, show: boolean): void {
  db.run(
    `UPDATE activity_type SET
       show_on_home = ?,
       user_modified = CASE WHEN is_builtin = 1 THEN 1 ELSE user_modified END,
       updated_at = ?
     WHERE id = ?`,
    [show ? 1 : 0, Date.now(), id],
  );
}

/** 单个活动类型的首页统计摘要 */
export interface TypeSummary {
  typeId: string;
  lastRecord: RecordRow | null;
  /** 「今天」（本地日 [零点, 明天零点)）的记录条数 */
  todayCount: number;
  /** 「今天」的 amount 合计 */
  todayAmount: number;
  /** 「近24小时」（半开 [nowMs - 86400000, nowMs + 1)，含恰好落在 now 的记录）的记录条数 */
  last24hCount: number;
  /** 「近24小时」的 amount 合计 */
  last24hAmount: number;
}

const DAY_MS = 86_400_000;

/**
 * 对每个类型汇总首页卡片所需统计。
 * 口径（PRD §4.7，两者不同，UI 必须分别标注）：
 * - 「今天」= 本地自然日 [今天零点, 明天零点)；
 * - 「近24小时」= 滑动窗口 [nowMs - 86400000, nowMs + 1)（整数毫秒下等价于
 *   闭区间 [.., nowMs]，仍包含恰好落在 now 的记录）。
 * 自然日边界由 src/logic/duration.ts 的 splitByLocalDay 计算。
 */
export function getTypeSummaries(
  db: Db,
  types: ReadonlyArray<{ id: string }>,
  nowMs: number,
): TypeSummary[] {
  // offsetMinutes：splitByLocalDay 约定相对 UTC 的偏移分钟数（+08:00 → 480）；
  // Date#getTimezoneOffset 是「西半球为正」的相反符号，故取负。
  const offsetMinutes = -new Date(nowMs).getTimezoneOffset();
  const [todaySlice] = splitByLocalDay(nowMs, nowMs + 1, offsetMinutes);
  const dayStart = todaySlice.dayStartMs;
  const todayTo = dayStart + DAY_MS; // 半开 [今天零点, 明天零点)
  const from24h = nowMs - DAY_MS;
  // 半开上界取 nowMs + 1：started_at == nowMs 的记录仍计入近24小时
  const to24h = nowMs + 1;

  return types.map((t) => ({
    typeId: t.id,
    lastRecord: getLatestRecord(db, t.id),
    todayCount: countRecords(db, t.id, dayStart, todayTo),
    todayAmount: sumAmount(db, t.id, dayStart, todayTo),
    last24hCount: countRecords(db, t.id, from24h, to24h),
    last24hAmount: sumAmount(db, t.id, from24h, to24h),
  }));
}

/* --------------------------- 今日概览（首页改版） --------------------------- */

/** listOverviewRecords 的原始行（列名与 record 表一致，映射在函数内完成） */
interface OverviewRow {
  type_id: string;
  started_at: number;
  ended_at: number | null;
  amount: number | null;
}

/**
 * 今日概览口径所需的记录（2026-11-22 首页改版）：奶量两类型（formula /
 * breastmilk_bottle）、睡眠、换尿布。**不含** water / pump / 亲喂。
 *
 * 取的是「与 [fromMs, toMs) 有交集」的记录：即时记录按 started_at 落在当天，
 * 时长记录（睡眠）按区间与当天相交（跨零点睡眠的昨天那一段也要取到，裁剪由
 * 纯逻辑 computeOverview 负责）。IN 列表是代码内固定字面量，值参数化。
 */
export function listOverviewRecords(db: Db, fromMs: number, toMs: number): OverviewRecord[] {
  return db
    .all<OverviewRow>(
      `SELECT type_id, started_at, ended_at, amount FROM record
       WHERE is_deleted = 0
         AND type_id IN ('formula', 'breastmilk_bottle', 'sleep', 'diaper')
         AND (
           (started_at >= ? AND started_at < ?)
           OR (started_at < ? AND (ended_at IS NULL OR ended_at > ?))
         )
       ORDER BY started_at ASC`,
      [fromMs, toMs, fromMs, fromMs],
    )
    .map((row) => ({
      typeId: row.type_id,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      amount: row.amount,
    }));
}

/* --------------------------- 生长曲线（M3a） --------------------------- */

/**
 * 全部三类生长测量（体重 / 身高 / 头围）的未软删记录，started_at 升序。
 * IN 列表的三个类型 id 是代码内固定字面量（与 seed.ts 的 growth 组一致），
 * 经 ? 占位符参数化传入，不做任何拼接。
 */
export function listGrowthMeasurements(db: Db): RecordRow[] {
  return db.all<RecordRow>(
    'SELECT * FROM record WHERE is_deleted = 0 AND type_id IN (?, ?, ?) ORDER BY started_at ASC, created_at ASC',
    ['weight', 'height', 'head_circumference'],
  );
}

/* --------------------------- 疫苗计划（PRD §4.6 / D5） --------------------------- */

/**
 * 全部疫苗接种的未软删记录（type_id='vaccine'），started_at 升序、
 * 同秒按 created_at 升序（计划表匹配取最早 startedAt，SQL 升序保证确定性）。
 */
export function listVaccineRecords(db: Db): RecordRow[] {
  return db.all<RecordRow>(
    'SELECT * FROM record WHERE is_deleted = 0 AND type_id = ? ORDER BY started_at ASC, created_at ASC',
    ['vaccine'],
  );
}

/* --------------------- 倒数日（2026-11-24：备忘子项目） --------------------- */

/** 全部未软删的倒数日，sort_order 升序（same-order 按 created_at 升序；配 logic 层再排一次） */
export function listCountdowns(db: Db): CountdownRow[] {
  return db.all<CountdownRow>(
    'SELECT * FROM countdown WHERE is_deleted = 0 ORDER BY sort_order ASC, created_at ASC',
  );
}

/** 按 id 读取单个未软删倒数日；无则返回 null（编辑预填用） */
export function getCountdown(db: Db, id: string): CountdownRow | null {
  return db.get<CountdownRow>('SELECT * FROM countdown WHERE id = ? AND is_deleted = 0', [id]) ?? null;
}

/** 新建倒数日；pinned=true 时同一事务内先清掉其他置顶（同一时间最多一个置顶） */
export interface NewCountdownInput {
  id: string;
  title: string;
  targetDate: string;
  countFromOne: boolean;
  pinned: boolean;
  sortOrder: number;
}

export function insertCountdown(db: Db, input: NewCountdownInput): void {
  const now = Date.now();
  db.transaction(() => {
    if (input.pinned) {
      db.run('UPDATE countdown SET pinned = 0, updated_at = ? WHERE pinned = 1', [now]);
    }
    db.run(
      `INSERT INTO countdown (
        id, title, target_date, count_from_one, pinned, sort_order,
        created_at, updated_at, is_deleted
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        input.id,
        input.title,
        input.targetDate,
        input.countFromOne ? 1 : 0,
        input.pinned ? 1 : 0,
        input.sortOrder,
        now,
        now,
      ],
    );
  });
}

/** 可被 updateCountdown 修改的字段（列名白名单，值参数化） */
export interface CountdownPatch {
  title?: string;
  targetDate?: string;
  countFromOne?: boolean;
  pinned?: boolean;
  sortOrder?: number;
}

const COUNTDOWN_PATCH_COLUMNS: ReadonlyArray<readonly [keyof CountdownPatch, string]> = [
  ['title', 'title'],
  ['targetDate', 'target_date'],
  ['countFromOne', 'count_from_one'],
  ['pinned', 'pinned'],
  ['sortOrder', 'sort_order'],
];

/**
 * 按补丁更新倒数日（置顶成 true 时先清掉其他置顶；updated_at 总是刷新）。
 *
 * 先校验目标行存在且未软删，再动任何数据：对已删除 / 不存在的 id 一律抛错，
 * 且必须在清理其他置顶之前抛——否则会白清掉别人的置顶。UPDATE 语句也带上
 * `AND is_deleted = 0` 作为双保险（本层没有影响行数可用，只能先查再改）。
 */
export function updateCountdown(db: Db, id: string, patch: CountdownPatch): void {
  const now = Date.now();
  db.transaction(() => {
    const row = db.get<{ is_deleted: number }>('SELECT is_deleted FROM countdown WHERE id = ?', [id]);
    if (!row || row.is_deleted === 1) {
      throw new Error('这个倒数日已不存在，可能已被删除。');
    }
    if (patch.pinned === true) {
      db.run('UPDATE countdown SET pinned = 0, updated_at = ? WHERE pinned = 1 AND id <> ?', [now, id]);
    }
    const sets: string[] = [];
    const params: unknown[] = [];
    for (const [key, column] of COUNTDOWN_PATCH_COLUMNS) {
      const value = patch[key];
      if (value === undefined) continue;
      sets.push(`${column} = ?`);
      params.push(typeof value === 'boolean' ? (value ? 1 : 0) : value);
    }
    if (sets.length === 0) return;
    sets.push('updated_at = ?');
    params.push(now, id);
    db.run(`UPDATE countdown SET ${sets.join(', ')} WHERE id = ? AND is_deleted = 0`, params);
  });
}

/**
 * 软删倒数日（只置 is_deleted = 1；绝不 DELETE）。
 *
 * 不动 pinned / updated_at：撤销删除后要回到原来的位置与置顶状态。
 * 已删除行的 pinned 不会影响界面——listCountdowns 只查未删行，
 * resolvePinnedItem 也过滤了 isDeleted。删除期间若用户置顶了别的条目，
 * 那次 UPDATE 会清掉本行的 pinned，撤销后不会出现两个置顶。
 */
export function softDeleteCountdown(db: Db, id: string): void {
  db.run('UPDATE countdown SET is_deleted = 1 WHERE id = ?', [id]);
}

/** 撤销软删（只置 is_deleted = 0，不动 pinned / updated_at；同样绝不 DELETE） */
export function restoreCountdown(db: Db, id: string): void {
  db.run('UPDATE countdown SET is_deleted = 0 WHERE id = ?', [id]);
}

/** 新建倒数日的默认排序值：当前最大值 + 10（与 seed 的 sort_order 步长一致） */
export function nextCountdownSortOrder(db: Db): number {
  const row = db.get<{ s: number | null }>('SELECT MAX(sort_order) AS s FROM countdown');
  return (row?.s ?? 0) + 10;
}

/* --------------------- 备忘录（2026-11-25：备忘子项目） --------------------- */

/** 全部未软删的备忘录，最近更新的在前（同 updated_at 按 created_at 倒序，再按 id 升序保证确定） */
export function listNotes(db: Db): NoteRow[] {
  return db.all<NoteRow>(
    'SELECT * FROM note WHERE is_deleted = 0 ORDER BY updated_at DESC, created_at DESC, id ASC',
  );
}

/** 按 id 读取单个未软删备忘录；无则返回 null（编辑预填用） */
export function getNote(db: Db, id: string): NoteRow | null {
  return db.get<NoteRow>('SELECT * FROM note WHERE id = ? AND is_deleted = 0', [id]) ?? null;
}

/** 新建备忘录（title / body 由调用方先经 logic/note.ts 归一与校验） */
export interface NewNoteInput {
  id: string;
  title: string;
  body: string;
}

export function insertNote(db: Db, input: NewNoteInput): void {
  const now = Date.now();
  db.run(
    `INSERT INTO note (
      id, title, body, created_at, updated_at, is_deleted
    ) VALUES (?, ?, ?, ?, ?, 0)`,
    [input.id, input.title, input.body, now, now],
  );
}

/** 可被 updateNote 修改的字段（列名白名单，值参数化） */
export interface NotePatch {
  title?: string;
  body?: string;
}

const NOTE_PATCH_COLUMNS: ReadonlyArray<readonly [keyof NotePatch, string]> = [
  ['title', 'title'],
  ['body', 'body'],
];

/**
 * 按补丁更新备忘录（updated_at 总是刷新；空补丁不写库）。
 *
 * 先校验目标行存在且未软删，再动任何数据：对已删除 / 不存在的 id 一律抛错，
 * 且校验在空补丁提前 return 之前——空补丁对不存在的 id 也要抛。UPDATE 语句也带上
 * `AND is_deleted = 0` 作为双保险（本层没有影响行数可用，只能先查再改）。
 */
export function updateNote(db: Db, id: string, patch: NotePatch): void {
  const now = Date.now();
  db.transaction(() => {
    const row = db.get<{ is_deleted: number }>('SELECT is_deleted FROM note WHERE id = ?', [id]);
    if (!row || row.is_deleted === 1) {
      throw new Error('这条备忘录已不存在，可能已被删除。');
    }
    const sets: string[] = [];
    const params: unknown[] = [];
    for (const [key, column] of NOTE_PATCH_COLUMNS) {
      const value = patch[key];
      if (value === undefined) continue;
      sets.push(`${column} = ?`);
      params.push(value);
    }
    if (sets.length === 0) return;
    sets.push('updated_at = ?');
    params.push(now, id);
    db.run(`UPDATE note SET ${sets.join(', ')} WHERE id = ? AND is_deleted = 0`, params);
  });
}

/**
 * 软删备忘录（只置 is_deleted = 1；绝不 DELETE）。
 *
 * 不刷新 updated_at：列表按 updated_at 倒序，若删除 / 撤销时刷新时间戳，
 * 撤销删除的条目会跳到列表最前面，而不是回到原来的位置。
 */
export function softDeleteNote(db: Db, id: string): void {
  db.run('UPDATE note SET is_deleted = 1 WHERE id = ?', [id]);
}

/** 撤销软删（只置 is_deleted = 0，不刷新 updated_at；同样绝不 DELETE） */
export function restoreNote(db: Db, id: string): void {
  db.run('UPDATE note SET is_deleted = 0 WHERE id = ?', [id]);
}

/* ----------------------------- 设置（M5a） ----------------------------- */
/** 读单个设置键；键不存在时返回 null（调用方按默认值处理） */
export function getSetting(db: Db, key: string): string | null {
  return (
    db.get<{ value: string | null }>('SELECT value FROM settings WHERE key = ?', [key])?.value ??
    null
  );
}

/** 读全部设置键值（store 启动时一次性加载）；键名来自库内实况 */
export function getAllSettings(db: Db): Record<string, string> {
  const rows = db.all<{ key: string; value: string }>('SELECT key, value FROM settings');
  const out: Record<string, string> = {};
  for (const row of rows) out[row.key] = row.value;
  return out;
}

/** upsert 单个设置键（INSERT ... ON CONFLICT DO UPDATE，参数化） */
export function setSetting(db: Db, key: string, value: string): void {
  db.run(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, value],
  );
}
