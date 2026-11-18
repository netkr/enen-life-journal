/**
 * expo-sqlite 适配层：把 SQLiteDatabase 适配成统一的 Db 接口（src/db/db.ts），
 * 并提供应用启动时的数据库初始化（迁移 + 首次运行种子）、状态查询与单例连接。
 *
 * 实际使用的 expo-sqlite API（已在 SDK 57 / expo-sqlite ~57.0.5 的类型定义里核对）：
 * - openDatabaseSync(name): SQLiteDatabase
 * - db.execSync(sql): void（可执行多条语句）
 * - db.getAllSync<T>(sql, params): T[]
 * - db.getFirstSync<T>(sql, params): T | null（PRAGMA / COUNT 读取）
 * - db.runSync(sql, params): SQLiteRunResult（参数化写入）
 * - db.withTransactionSync(task): BEGIN/COMMIT，出错 ROLLBACK 并抛出
 */

import { openDatabaseSync, type SQLiteDatabase, type SQLiteBindValue } from 'expo-sqlite';
// M4a 追加（导出 / 导入的沙盒文件辅助）：SDK 57 起 expo-file-system 的经典
// 函数 API 收敛到 expo-file-system/legacy 子路径（主入口只剩 File/Directory 新
// API），以下三个函数名已在本仓库 SDK 57.0.7 的 legacy 类型定义里核对。
import * as LegacyFS from 'expo-file-system/legacy';

import type { Db } from './db.ts';
import { runMigrations } from './migrations.ts';
import { insertBuiltinActivityTypes, type SeedDb } from './seed.ts';

/** 数据库文件名（应用沙盒内） */
export const DB_FILE_NAME = 'enen.db';

/**
 * SQLiteBindValue 收敛：expo-sqlite 只接受 null/string/number/boolean 等绑定值。
 * Db 接口的参数是宽类型（readonly unknown[]），这里做显式运行时收敛：
 * 遇到不支持的类型直接抛错，而不是静默绑错值。
 * （当前所有调用点的参数都只含 null/string/number，此守卫是防线而非瓶颈。）
 */
function toBindValues(params: readonly unknown[] | undefined, sql: string): SQLiteBindValue[] {
  return (params ?? []).map((v) => {
    if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      return v;
    }
    throw new Error(`收到不支持的绑定参数类型 ${typeof v}（SQL: ${sql}）`);
  });
}

/**
 * 把 expo-sqlite 的 SQLiteDatabase 适配成统一的 Db 接口。
 *
 * - exec：db.execSync(sql)，不接受绑定参数（传入即抛错，绝不静默丢弃）；
 * - getUserVersion：PRAGMA user_version 返回行对象，字段名为 user_version；
 * - setUserVersion：v 只能来自内部迁移列表（整数常量），绝不拼接外部输入；
 * - transaction：withTransactionSync（BEGIN/COMMIT，出错 ROLLBACK 并抛出）。
 */
export function makeExpoDb(db: SQLiteDatabase): Db {
  return {
    exec(sql: string, params?: readonly unknown[]): void {
      if (params !== undefined && params.length > 0) {
        throw new Error('Db.exec 不支持绑定参数（请改用 run / all / get）');
      }
      db.execSync(sql);
    },
    all<T>(sql: string, params?: readonly unknown[]): T[] {
      return db.getAllSync<T>(sql, toBindValues(params, sql));
    },
    get<T>(sql: string, params?: readonly unknown[]): T | undefined {
      return db.getFirstSync<T>(sql, toBindValues(params, sql)) ?? undefined;
    },
    run(sql: string, params?: readonly unknown[]): void {
      db.runSync(sql, toBindValues(params, sql));
    },
    getUserVersion(): number {
      const row = db.getFirstSync<{ user_version: number }>('PRAGMA user_version');
      return row?.user_version ?? 0;
    },
    setUserVersion(v: number): void {
      db.execSync(`PRAGMA user_version = ${v}`);
    },
    transaction(fn: () => void): void {
      db.withTransactionSync(fn);
    },
  };
}

/**
 * 旧名字（runMigrations 适配器）：Db 已是 MigrationDb 的超集
 * （exec / getUserVersion / setUserVersion 形状一致），直接复用同一份适配。
 */
export const makeExpoDbAdapter = makeExpoDb;

/** 让 SQLiteDatabase 满足 seed.ts 的 SeedDb（run(sql, params)）接口 */
function asSeedDb(db: SQLiteDatabase): SeedDb {
  return {
    run(sql: string, params?: readonly unknown[]): void {
      db.runSync(sql, toBindValues(params, sql));
    },
  };
}

/** activity_type 表为空时插入全部内置活动类型（参数化插入，幂等） */
function seedBuiltinActivityTypesIfEmpty(db: SQLiteDatabase): void {
  const row = db.getFirstSync<{ n: number }>('SELECT COUNT(*) AS n FROM activity_type');
  if ((row?.n ?? 0) > 0) return;
  db.withTransactionSync(() => {
    insertBuiltinActivityTypes(asSeedDb(db));
  });
}

/** initDatabase 成功后的连接（模块内持有，避免每次查询重复开连接） */
let activeDb: SQLiteDatabase | null = null;

/** 与 activeDb 配对的单例 Db 适配（getDb 的缓存） */
let sharedDb: Db | null = null;

/** 取连接：未打开时惰性打开（与依赖注入前 queries.ts 的 getDb 行为一致） */
function ensureConnection(): SQLiteDatabase {
  if (activeDb === null) activeDb = openDatabaseSync(DB_FILE_NAME);
  return activeDb;
}

/**
 * 应用内单例 Db：store 与直接调用 queries 的组件从这里取 Db 传入。
 * 未 initDatabase 时惰性打开（此时尚未跑迁移，与旧行为一致；
 * 根布局保证在任何路由渲染前 initDatabase 已完成）。
 */
export function getDb(): Db {
  if (sharedDb === null) sharedDb = makeExpoDb(ensureConnection());
  return sharedDb;
}

/**
 * 打开数据库并完成迁移；activity_type 为空时做首次运行种子。
 * 所有迁移语句包在一个事务里（withTransactionSync），失败整体回滚并抛出。
 * 成功后把连接与其 Db 适配保存在模块内，供 getDb() / getDbStatus() 使用。
 */
export function initDatabase(): SQLiteDatabase {
  const db = ensureConnection();
  const adapter = makeExpoDb(db);
  db.withTransactionSync(() => {
    runMigrations(adapter);
  });
  seedBuiltinActivityTypesIfEmpty(db);
  sharedDb = adapter;
  return db;
}

export interface DbStatus {
  userVersion: number;
  activityTypeCount: number;
  recordCount: number;
  babyProfileCount: number;
}

/** 读取数据库状态，供「我的」页展示（证明迁移与种子真实生效）；须在 initDatabase 之后调用 */
export function getDbStatus(): DbStatus {
  if (!activeDb) {
    throw new Error('数据库尚未初始化：initDatabase() 未完成或失败');
  }
  const db = activeDb;
  const userVersion = makeExpoDb(db).getUserVersion();
  const countOf = (sql: string): number => db.getFirstSync<{ n: number }>(sql)?.n ?? 0;
  return {
    userVersion,
    activityTypeCount: countOf('SELECT COUNT(*) AS n FROM activity_type'),
    recordCount: countOf('SELECT COUNT(*) AS n FROM record'),
    babyProfileCount: countOf('SELECT COUNT(*) AS n FROM baby_profile'),
  };
}

/* --------------------- M4a 追加：沙盒文件辅助（导出 / 导入） --------------------- */

/** 数据库文件在沙盒内的绝对路径（expo-sqlite 默认目录：documentDirectory/SQLite/<文件名>） */
export function getDbFilePath(): string {
  return `${LegacyFS.documentDirectory ?? ''}SQLite/${DB_FILE_NAME}`;
}

/** 读取数据库文件大小（字节）；文件不存在 / 大小不可读时抛错（由调用方决定如何呈现） */
export async function getDbFileSizeBytes(): Promise<number> {
  const info = await LegacyFS.getInfoAsync(getDbFilePath());
  if (!info.exists || typeof info.size !== 'number') {
    throw new Error(`数据库文件不存在或大小不可读：${getDbFilePath()}`);
  }
  return info.size;
}

/** 写入沙盒的结果：文件 uri 与实际字节大小（写后回读核对，不用「请求值」冒充「实际值」） */
export interface SandboxFile {
  uri: string;
  sizeBytes: number;
}

/**
 * 把文本（UTF-8）或二进制（Uint8Array，经 Base64）写入 App 沙盒 cache 目录。
 * 文件名由调用方构造（含日期，如 enen-backup-2026-11-18.json），本函数只负责
 * 落盘并回报实际大小。目录用 cache：分享用的临时文件可被系统按需清理。
 */
export async function writeSandboxFile(
  fileName: string,
  content: string | Uint8Array,
): Promise<SandboxFile> {
  const base = LegacyFS.cacheDirectory;
  if (base === null) throw new Error('cacheDirectory 不可用（无法写沙盒文件）');
  const uri = `${base}${fileName}`;
  if (typeof content === 'string') {
    await LegacyFS.writeAsStringAsync(uri, content, { encoding: LegacyFS.EncodingType.UTF8 });
  } else {
    await LegacyFS.writeAsStringAsync(uri, bytesToBase64(content), {
      encoding: LegacyFS.EncodingType.Base64,
    });
  }
  const info = await LegacyFS.getInfoAsync(uri);
  if (!info.exists || typeof info.size !== 'number') {
    throw new Error(`写入后无法读取文件信息：${uri}`);
  }
  return { uri, sizeBytes: info.size };
}

/**
 * Uint8Array → Base64。RN 运行时不保证有 atob/btoa（Hermes 未承诺），
 * 这里手写标准 Base64（含 = 填充）；仅用于把 zip 等二进制内容交给
 * writeAsStringAsync 的 Base64 通道。
 */
function bytesToBase64(bytes: Uint8Array): string {
  const table = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const b1 = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    out += table[b0 >> 2];
    out += table[((b0 & 3) << 4) | (b1 >> 4)];
    out += i + 1 < bytes.length ? table[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    out += i + 2 < bytes.length ? table[b2 & 63] : '=';
  }
  return out;
}
