/**
 * 迁移 runner。
 *
 * MigrationDb 是我们自定义的最小接口：同一份 runner 既能被 expo-sqlite 适配
 * （见文件末尾 EXPO_SQLITE_ADAPTER 说明块），也能被测试里的 node:sqlite 适配。
 */

import { COUNTDOWN_SCHEMA_STATEMENTS, NOTE_SCHEMA_STATEMENTS, SCHEMA_STATEMENTS } from './schema.ts';

export interface Migration {
  version: number;
  statements: readonly string[];
}

export const MIGRATIONS: ReadonlyArray<Migration> = [
  { version: 1, statements: SCHEMA_STATEMENTS },
  // v2（2026-11-24）：备忘 → 倒数日。只新增表 / 索引，不改 v1 的任何语句，
  // 已有 v1 数据库跑到这里幂等升级（全部 IF NOT EXISTS）。
  { version: 2, statements: COUNTDOWN_SCHEMA_STATEMENTS },
  // v3（2026-11-25）：备忘 → 备忘录。只新增表 / 索引，不改 v1 / v2 的任何语句。
  { version: 3, statements: NOTE_SCHEMA_STATEMENTS },
];

/** 迁移 runner 需要的最小数据库接口（由调用方适配） */
export interface MigrationDb {
  /** 执行一段 SQL（可含单条 DDL/DML）；不读取结果 */
  exec(sql: string): void;
  /** 读取 PRAGMA user_version 的当前值 */
  getUserVersion(): number;
  /** 写入 PRAGMA user_version */
  setUserVersion(v: number): void;
}

export interface RunMigrationsOptions {
  /** 要执行的迁移列表，默认 MIGRATIONS；测试可注入自定义列表 */
  migrations?: ReadonlyArray<Migration>;
}

/**
 * 依次执行 version > 当前 user_version 的迁移（按 version 升序），
 * 每完成一个迁移就把 user_version 设为该 version。
 *
 * - 幂等：重复调用不会重复执行已完成的迁移；
 * - 迁移数组的 version 必须严格递增，否则在执行任何语句之前抛出清晰错误；
 * - 返回执行完成后的 user_version。
 */
export function runMigrations(db: MigrationDb, opts: RunMigrationsOptions = {}): number {
  const migrations = opts.migrations ?? MIGRATIONS;
  for (let i = 1; i < migrations.length; i++) {
    if (migrations[i].version <= migrations[i - 1].version) {
      throw new Error(
        `迁移版本必须严格递增：index ${i - 1} 的 version=${migrations[i - 1].version}，` +
          `index ${i} 的 version=${migrations[i].version}`,
      );
    }
  }
  const current = db.getUserVersion();
  let version = current;
  for (const migration of migrations) {
    if (migration.version <= current) continue;
    for (const statement of migration.statements) {
      db.exec(statement);
    }
    db.setUserVersion(migration.version);
    version = migration.version;
  }
  return version;
}

/**
 * EXPO_SQLITE_ADAPTER（说明性注释块，M2 落地，此处不实现）
 *
 * expo-sqlite 的 SQLiteDatabase 可按如下方式适配成 MigrationDb：
 * - exec:            db.execSync(sql)（或异步 execAsync）
 * - getUserVersion:  执行 `PRAGMA user_version` 并读取结果行
 * - setUserVersion:  执行 `PRAGMA user_version = <n>`
 *
 * expo-sqlite 没有内建的 user_version 读写 API，统一用 `PRAGMA user_version` 读写即可；
 * 适配之后与测试中 node:sqlite 的适配器走完全相同的 runMigrations 路径。
 */
