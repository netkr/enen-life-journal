/**
 * 备份「形状」描述器与金标准比对（复盘落地 A：备份形状金标准）。
 *
 * 背景：同一个数据契约（BackupFile）在 App（TS）与迁移脚本（Python）两侧
 * 各自实现，靠人肉保持一致，24 小时内因此产生 4 个真实缺陷（缺 appVersion、
 * settings 对象 vs 数组、detail 对象 vs 字符串等）。本模块把「形状」变成
 * 可机器比对的值：对 buildBackup 的真实产物做 describeShape，落成金标准文件
 * tests/golden/backup-min.shape.json；两侧测试都对着同一份金标准断言——
 * TS 侧由 App 自己的 buildBackup 产出（tests/backupShape.test.ts），
 * Python 侧由迁移脚本的真实组装路径产出
 * （scripts/test_migrate_babylife_xlsx.py 的 TestBackupGoldenShape）。
 *
 * 规则（两侧必须完全一致，任何一侧不得单方面加规则）：
 * - null           → 字符串 "null"
 * - string/number/boolean → "string" / "number" / "boolean"
 * - 数组           → { array: 首个元素的形状 }；空数组 → { array: "empty" }
 * - 对象           → { object: { 键按字典序: 形状 } }
 * - 其他（undefined / function / bigint / symbol）→ 抛错，绝不静默归为某类
 *
 * 纯逻辑：不 import RN/Expo / node 模块（受 tests/purity.test.ts 守卫）；
 * 文件读写只发生在测试里。
 */

/** 形状节点："null" / "string" / "number" / "boolean"，
 *  或 { array: 形状 | "empty" }，或 { object: { 键: 形状 } }。 */
export type ShapeNode =
  | 'null'
  | 'string'
  | 'number'
  | 'boolean'
  | { array: ShapeNode | 'empty' }
  | { object: Record<string, ShapeNode> };

/** 按模块头部的规则描述任意值的数据形状。 */
export function describeShape(value: unknown): ShapeNode {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
      return 'string';
    case 'number':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'object': {
      if (Array.isArray(value)) {
        return { array: value.length === 0 ? 'empty' : describeShape(value[0]!) };
      }
      const out: Record<string, ShapeNode> = {};
      // 键按字典序：同一对象的两侧形状不因键的书写顺序不同而不同
      for (const key of Object.keys(value).sort()) {
        out[key] = describeShape((value as Record<string, unknown>)[key]);
      }
      return { object: out };
    }
    default:
      throw new Error(
        `describeShape 收到不支持的值（${typeof value}）：${String(value)}——形状未知，绝不静默归类`,
      );
  }
}

/** 第一处形状差异：路径（如 "records[0].detail"）+ 两侧在该路径上的形状节点 */
export interface ShapeDiff {
  path: string;
  actual: ShapeNode;
  golden: ShapeNode;
}

/** 顶层路径（root 的直接键名不带前缀点） */
function joinKey(path: string, key: string): string {
  return path === '' ? key : `${path}.${key}`;
}

/**
 * 返回 actual 与 golden 的第一处形状差异；完全一致返回 null。
 * 路径以原始数据结构表示：对象的键用 `a.b`，数组元素（形状只取首个）
 * 用 `a[0].b`，数组「有元素 vs 空」差异报告在数组本身的路径上。
 */
export function firstShapeDiff(actual: ShapeNode, golden: ShapeNode, path = ''): ShapeDiff | null {
  const aPrim = typeof actual === 'string';
  const gPrim = typeof golden === 'string';
  if (aPrim || gPrim) {
    return actual === golden
      ? null
      : { path: path === '' ? '<root>' : path, actual, golden };
  }
  const aArr = 'array' in actual;
  const gArr = 'array' in golden;
  if (aArr !== gArr) {
    return { path: path === '' ? '<root>' : path, actual, golden };
  }
  if (aArr && gArr) {
    const a = (actual as { array: ShapeNode | 'empty' }).array;
    const g = (golden as { array: ShapeNode | 'empty' }).array;
    if (a === 'empty' || g === 'empty') {
      // 一侧是空数组（无元素形状可比）：差异报告在数组本身
      return a === g ? null : { path: path === '' ? '<root>' : path, actual, golden };
    }
    return firstShapeDiff(a, g, `${path}[0]`);
  }
  // 两侧都是 { object: ... }：键集合先比，再逐键递归（键按字典序遍历，
  // 保证「第一处差异」是确定性的）
  const aObj = (actual as { object: Record<string, ShapeNode> }).object;
  const gObj = (golden as { object: Record<string, ShapeNode> }).object;
  const keys = [...new Set([...Object.keys(aObj), ...Object.keys(gObj)])].sort();
  for (const key of keys) {
    const childPath = joinKey(path, key);
    const a = aObj[key];
    const g = gObj[key];
    if (a === undefined || g === undefined) {
      return {
        path: childPath,
        actual: a ?? '<键缺失>',
        golden: g ?? '<键缺失>',
      };
    }
    const deeper = firstShapeDiff(a, g, childPath);
    if (deeper !== null) return deeper;
  }
  return null;
}

/** 比对失败时抛出带第一处差异路径的错误（测试里用；平时只比对）。 */
export function assertShapeMatches(actual: ShapeNode, golden: ShapeNode): void {
  const diff = firstShapeDiff(actual, golden);
  if (diff !== null) {
    throw new Error(
      `形状与金标准不一致，第一处差异在 ${diff.path}：`
      + `实际 ${JSON.stringify(diff.actual)}，金标准 ${JSON.stringify(diff.golden)}`,
    );
  }
}
