/**
 * 数据库行类型（与 src/db/schema.ts 中的表结构严格一致）。
 *
 * erasableSyntaxOnly 禁止 enum（Node 原生类型剥离无法处理），
 * 因此用 as const 对象 + typeof 联合类型代替枚举。
 */

export const METRIC_KINDS = {
  duration: 'duration',
  volume: 'volume',
  count: 'count',
  measure: 'measure',
  text: 'text',
} as const;

/** 指标类型：时长 / 容量 / 次数 / 测量值 / 文本 */
export type MetricKind = (typeof METRIC_KINDS)[keyof typeof METRIC_KINDS];

/** 婴儿档案（单行表，id 恒为 1） */
export interface BabyProfileRow {
  id: number;
  name: string;
  gender: string | null;
  birthday_date: string | null;
  birthday_time: string | null;
  avatar_key: string | null;
  note: string | null;
  created_at: number;
  updated_at: number;
}

/** 活动类型 */
export interface ActivityTypeRow {
  id: string;
  name: string;
  group_key: string;
  icon_key: string | null;
  color_key: string | null;
  metric_kind: MetricKind;
  unit: string | null;
  /** JSON 字符串，描述该类型的 record.detail 额外字段 */
  input_schema: string | null;
  sort_order: number;
  /** 1 = 首页展示（布尔语义存 0/1 整数，与 SQLite 驱动返回值一致） */
  show_on_home: number;
  is_builtin: number;
  is_enabled: number;
  user_modified: number;
  is_deleted: number;
  created_at: number;
  updated_at: number;
}

/** 一次活动记录 */
export interface RecordRow {
  id: string;
  type_id: string;
  started_at: number;
  ended_at: number | null;
  amount: number | null;
  unit: string | null;
  count: number | null;
  side: string | null;
  /** JSON 字符串，结构由 activity_type.input_schema 描述 */
  detail: string | null;
  note: string | null;
  created_at: number;
  updated_at: number;
  /** 软删标记：1 = 已删除（本仓库不使用 DELETE 语句，删除一律置 1） */
  is_deleted: number;
}

/** 提醒规则 */
export interface ReminderRow {
  id: string;
  type_id: string | null;
  kind: string;
  interval_min: number | null;
  at_time: string | null;
  enabled: number;
  last_fired_at: number | null;
}

/** 倒数日（备忘子项目，v2 新增表 countdown） */
export interface CountdownRow {
  id: string;
  title: string;
  /** 目标日期 'YYYY-MM-DD' */
  target_date: string;
  /** 1 = 起始日算第 1 天（已过去的项目显示 N+1） */
  count_from_one: number;
  /** 1 = 置顶（写入时保证同一时间最多一条为 1） */
  pinned: number;
  sort_order: number;
  created_at: number;
  updated_at: number;
  /** 软删标记：1 = 已删除（本仓库不使用 DELETE 语句） */
  is_deleted: number;
}

/** 备忘录（备忘子项目，v3 新增表 note） */
export interface NoteRow {
  id: string;
  title: string;
  body: string;
  created_at: number;
  updated_at: number;
  /** 软删标记：1 = 已删除（本仓库不使用 DELETE 语句） */
  is_deleted: number;
}
