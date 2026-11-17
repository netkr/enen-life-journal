/**
 * expo-sqlite 适配层：把 SQLiteDatabase 适配成 runMigrations 需要的 MigrationDb，
 * 并提供应用启动时的数据库初始化（迁移 + 首次运行种子）与状态查询。
 *
 * 实际使用的 expo-sqlite API（已在 SDK 57 / expo-sqlite ~57.0.5 的类型定义里核对）：
 * - openDatabaseSync(name): SQLiteDatabase
 * - db.execSync(sql): void（可执行多条语句）
 * - db.getFirstSync<T>(sql, params): T | null（PRAGMA / COUNT 读取）
 * - db.runSync(sql, params): SQLiteRunResult（参数化写入）
 * - db.withTransactionSync(task): BEGIN/COMMIT，出错 ROLLBACK 并抛出
 */

import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

import { runMigrations, type MigrationDb } from './migrations.ts';
import { insertBuiltinActivityTypes, type SeedDb } from './seed.ts';

/** 数据库文件名（应用沙盒内） */
export const DB_FILE_NAME = 'enen.db';

/**
 * 把 expo-sqlite 的 SQLiteDatabase 适配成 runMigrations 需要的 MigrationDb。
 *
 * - getUserVersion：PRAGMA user_version 返回行对象，字段名为 user_version；
 * - setUserVersion：v 只能来自内部迁移列表（整数常量），绝不拼接外部输入。
 */
export function makeExpoDbAdapter(db: SQLiteDatabase): MigrationDb {
  return {
    exec(sql: string): void {
      db.execSync(sql);
    },
    getUserVersion(): number {
      const row = db.getFirstSync<{ user_version: number }>('PRAGMA user_version');
      return row?.user_version ?? 0;
    },
    setUserVersion(v: number): void {
      db.execSync(`PRAGMA user_version = ${v}`);
    },
  };
}

/** 让 SQLiteDatabase 满足 seed.ts 的 SeedDb（run(sql, params)）接口 */
function asSeedDb(db: SQLiteDatabase): SeedDb {
  return {
    run(sql: string, params?: readonly unknown[]): void {
      // SeedDb 的参数是宽类型（readonly unknown[]）；expo-sqlite 只接受
      // SQLiteBindValue。种子参数全部来自 BUILTIN_ACTIVITY_TYPES 常量，
      // 这里做显式运行时收敛：遇到不支持的类型直接抛错，而不是静默绑错值。
      const bind = (params ?? []).map((v) => {
        if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          return v;
        }
        throw new Error(`SeedDb.run 收到不支持的绑定参数类型 ${typeof v}（SQL: ${sql}）`);
      });
      db.runSync(sql, bind);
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

/**
 * 打开数据库并完成迁移；activity_type 为空时做首次运行种子。
 * 所有迁移语句包在一个事务里（withTransactionSync），失败整体回滚并抛出。
 * 成功后把连接保存在模块内，供 getDbStatus() 使用。
 */
export function initDatabase(): SQLiteDatabase {
  const db = openDatabaseSync(DB_FILE_NAME);
  const adapter = makeExpoDbAdapter(db);
  db.withTransactionSync(() => {
    runMigrations(adapter);
  });
  seedBuiltinActivityTypesIfEmpty(db);
  activeDb = db;
  return db;
}

export interface DbStatus {
  userVersion: number;
  activityTypeCount: number;
  recordCount: number;
  babyProfileCount: number;
}

/** initDatabase 成功后的连接（模块内持有，避免每次查询重复开连接） */
let activeDb: SQLiteDatabase | null = null;

/** 读取数据库状态，供「我的」页展示（证明迁移与种子真实生效）；须在 initDatabase 之后调用 */
export function getDbStatus(): DbStatus {
  if (!activeDb) {
    throw new Error('数据库尚未初始化：initDatabase() 未完成或失败');
  }
  const db = activeDb;
  const userVersion = makeExpoDbAdapter(db).getUserVersion();
  const countOf = (sql: string): number => db.getFirstSync<{ n: number }>(sql)?.n ?? 0;
  return {
    userVersion,
    activityTypeCount: countOf('SELECT COUNT(*) AS n FROM activity_type'),
    recordCount: countOf('SELECT COUNT(*) AS n FROM record'),
    babyProfileCount: countOf('SELECT COUNT(*) AS n FROM baby_profile'),
  };
}
