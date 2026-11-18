/**
 * 数据库最小接口（依赖注入的接缝）。
 *
 * queries.ts / backup.ts / csv.ts 等数据层与纯逻辑只依赖本接口，不再直接
 * import expo-sqlite——同一份代码既能跑在 expo-sqlite（expoAdapter.ts 提供
 * 实现）上，也能在 Node 测试里跑在 node:sqlite（tests/dbAdapter.node.ts
 * 提供 makeNodeDb）上。
 *
 * 约定与 migrations.ts 的 MigrationDb 一脉相承：
 * - SQL 一律 `?` 占位符参数化；exec 仅用于多条 DDL / PRAGMA 等无参数语句，
 *   传入 params 时实现方应报错而不是静默丢弃；
 * - getUserVersion / setUserVersion 与 runMigrations 已用的形状保持一致
 *   （PRAGMA user_version）；
 * - transaction(fn)：fn 内全部语句包在一个事务里，出错回滚并抛出。
 */

export interface Db {
  /** 执行一段 SQL（可含多条语句）；不读取结果。不接受绑定参数。 */
  exec(sql: string, params?: readonly unknown[]): void;
  /** 参数化查询，返回全部结果行 */
  all<T>(sql: string, params?: readonly unknown[]): T[];
  /** 参数化查询，返回首行；无行时返回 undefined */
  get<T>(sql: string, params?: readonly unknown[]): T | undefined;
  /** 参数化写入（INSERT / UPDATE / DELETE 以外的 DDL 等），不读取结果 */
  run(sql: string, params?: readonly unknown[]): void;
  /** 读取 PRAGMA user_version */
  getUserVersion(): number;
  /** 写入 PRAGMA user_version（v 只应来自内部迁移版本常量） */
  setUserVersion(v: number): void;
  /** 在一个事务里执行 fn；出错回滚并把异常抛出 */
  transaction(fn: () => void): void;
}
