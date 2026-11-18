/**
 * 测试辅助（非测试文件，命名避开 *.test.ts 以免被 node --test 当用例执行）：
 * 把 node:sqlite 的 DatabaseSync 适配成 src/db/db.ts 的 Db 接口，
 * 让 src/db/queries.ts、src/logic/{backup,csv}.ts 能在 Node 里直接测试。
 */

import type { DatabaseSync } from 'node:sqlite';

import type { Db } from '../src/db/db.ts';

/** node:sqlite 可接受的绑定参数形状 */
type SqlParam = null | number | bigint | string | Uint8Array;

/** Db 的宽参数（readonly unknown[]）→ node:sqlite 参数：不支持的类型抛错，绝不静默绑错值 */
function toBindValues(params: readonly unknown[] | undefined, sql: string): SqlParam[] {
  return (params ?? []).map((v) => {
    if (
      v === null ||
      typeof v === 'number' ||
      typeof v === 'string' ||
      typeof v === 'bigint' ||
      v instanceof Uint8Array
    ) {
      return v;
    }
    throw new Error(`收到不支持的绑定参数类型 ${typeof v}（SQL: ${sql}）`);
  });
}

/** 把 node:sqlite 的 DatabaseSync 适配成统一的 Db 接口 */
export function makeNodeDb(databaseSync: DatabaseSync): Db {
  return {
    exec(sql: string, params?: readonly unknown[]): void {
      if (params !== undefined && params.length > 0) {
        throw new Error('Db.exec 不支持绑定参数（请改用 run / all / get）');
      }
      databaseSync.exec(sql);
    },
    all<T>(sql: string, params?: readonly unknown[]): T[] {
      return databaseSync.prepare(sql).all(...toBindValues(params, sql)) as T[];
    },
    get<T>(sql: string, params?: readonly unknown[]): T | undefined {
      return databaseSync.prepare(sql).get(...toBindValues(params, sql)) as T | undefined;
    },
    run(sql: string, params?: readonly unknown[]): void {
      databaseSync.prepare(sql).run(...toBindValues(params, sql));
    },
    getUserVersion(): number {
      const row = databaseSync.prepare('PRAGMA user_version').get() as
        | { user_version: number }
        | undefined;
      if (row === undefined) throw new Error('读取 PRAGMA user_version 失败');
      return row.user_version;
    },
    setUserVersion(v: number): void {
      if (!Number.isInteger(v) || v < 0) throw new Error(`非法 user_version：${v}`);
      databaseSync.exec(`PRAGMA user_version = ${v}`);
    },
    transaction(fn: () => void): void {
      databaseSync.exec('BEGIN');
      try {
        fn();
        databaseSync.exec('COMMIT');
      } catch (e) {
        databaseSync.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
