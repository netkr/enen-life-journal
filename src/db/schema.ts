/**
 * 建表与建索引语句（供 migrations.ts 按版本使用）。
 *
 * 约定：
 * - 时间戳一律为 Unix 毫秒整数（INTEGER）。
 * - 布尔语义存 0/1 整数。
 * - 本仓库不使用 DELETE 语句：删除语义一律 UPDATE ... SET is_deleted = 1。
 */

export const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS baby_profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL DEFAULT '',
  gender TEXT,
  birthday_date TEXT,
  birthday_time TEXT,
  avatar_key TEXT,
  note TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);`,
  `CREATE TABLE IF NOT EXISTS activity_type (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  group_key TEXT NOT NULL,
  icon_key TEXT,
  color_key TEXT,
  metric_kind TEXT NOT NULL,
  unit TEXT,
  input_schema TEXT,
  sort_order INTEGER NOT NULL,
  show_on_home INTEGER NOT NULL DEFAULT 0,
  is_builtin INTEGER NOT NULL DEFAULT 1,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  user_modified INTEGER NOT NULL DEFAULT 0,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);`,
  `CREATE TABLE IF NOT EXISTS record (
  id TEXT PRIMARY KEY,
  type_id TEXT NOT NULL REFERENCES activity_type(id),
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  amount REAL,
  unit TEXT,
  count INTEGER,
  side TEXT,
  detail TEXT,
  note TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0
);`,
  `CREATE TABLE IF NOT EXISTS reminder (
  id TEXT PRIMARY KEY,
  type_id TEXT REFERENCES activity_type(id),
  kind TEXT NOT NULL,
  interval_min INTEGER,
  at_time TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_fired_at INTEGER
);`,
  `CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);`,
  `CREATE INDEX IF NOT EXISTS idx_record_type_started ON record (type_id, started_at);`,
  `CREATE INDEX IF NOT EXISTS idx_record_started ON record (started_at);`,
  `CREATE INDEX IF NOT EXISTS idx_record_deleted ON record (is_deleted);`,
  `CREATE INDEX IF NOT EXISTS idx_activity_sort ON activity_type (sort_order);`,
];

/**
 * v2（2026-11-24）：备忘 → 倒数日。
 *
 * 只用 CREATE TABLE / CREATE INDEX IF NOT EXISTS：对已有 v1 数据库幂等可升级
 * （重复执行不报错），也允许在空库上直接跑 v1 → v2。
 * 仍是只软删：本表同样没有 DELETE 语句，删除语义一律 is_deleted = 1。
 */
export const COUNTDOWN_SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS countdown (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  target_date TEXT NOT NULL,
  count_from_one INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0
);`,
  `CREATE INDEX IF NOT EXISTS idx_countdown_sort ON countdown (sort_order);`,
  `CREATE INDEX IF NOT EXISTS idx_countdown_deleted ON countdown (is_deleted);`,
];

/**
 * v3（2026-11-25）：备忘 → 备忘录。
 *
 * 与 v2 同一约定：只用 CREATE TABLE / CREATE INDEX IF NOT EXISTS，对已有库
 * 幂等可升级；只软删，本表同样没有 DELETE 语句（删除语义一律 is_deleted = 1）。
 */
export const NOTE_SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS note (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0
);`,
  `CREATE INDEX IF NOT EXISTS idx_note_updated ON note (updated_at);`,
  `CREATE INDEX IF NOT EXISTS idx_note_deleted ON note (is_deleted);`,
];
