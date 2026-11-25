/// <reference types="node" />
import { execFileSync } from 'node:child_process';

/**
 * APK ABI 守卫（2026-11-25）。
 *
 * 发布 APK 只应包含 arm64-v8a（见 plugins/withAndroidAbis.js）。
 * 2026-11-25 用户决定去掉 armeabi-v7a：该版本没有 32 位 ARM 的 libexpo-sqlite.so，
 * 32 位设备打开数据库会失败。本脚本读取 APK 的条目列表，统计实际出现的
 * `lib/<abi>/` 目录，与期望集合比较：
 * 多出任何 ABI（如 armeabi-v7a / x86 / x86_64）或缺少 arm64-v8a 都算失败。
 *
 * 用法：
 *   node scripts/check-apk-abis.ts <path/to/app.apk>   # 通过 exit 0，失败 exit 1
 *
 * build-release.sh 在产物校验阶段调用它。
 */

/** 期望出现在 APK 里的 ABI（已按字典序排列，便于直接与排序后的结果比较）。 */
export const EXPECTED_ABIS: readonly string[] = ['arm64-v8a'];

export type ApkAbiCheckResult = {
  ok: boolean;
  /** 实际出现的 ABI（排序后） */
  actual: string[];
  /** 期望但缺失的 ABI（排序后） */
  missing: string[];
  /** 出现但不在期望集合里的 ABI（排序后） */
  unexpected: string[];
};

/** 从 APK 条目路径列表提取 `lib/<abi>/` 下的 ABI 名（排序、去重）。 */
export function extractApkAbis(entries: readonly string[]): string[] {
  const abis = new Set<string>();
  for (const entry of entries) {
    if (!entry.startsWith('lib/')) continue;
    const parts = entry.split('/');
    // 需要 lib/<abi>/ 或 lib/<abi>/<file>；`lib/` 本身与 `lib/<abi>`（无尾斜杠）都不算
    if (parts.length < 3) continue;
    const abi = parts[1];
    if (abi) abis.add(abi);
  }
  return [...abis].sort();
}

/** 比较 APK 实际 ABI 集合与期望集合；多了或少了都失败。 */
export function checkApkAbis(entries: readonly string[]): ApkAbiCheckResult {
  const actual = extractApkAbis(entries);
  const expected = new Set(EXPECTED_ABIS);
  const seen = new Set(actual);
  const missing = EXPECTED_ABIS.filter((abi) => !seen.has(abi)).sort();
  const unexpected = actual.filter((abi) => !expected.has(abi));
  return { ok: missing.length === 0 && unexpected.length === 0, actual, missing, unexpected };
}

/** 用 `unzip -Z1` 读取 APK 条目列表（数组参数，不经过 shell）。 */
export function readApkEntries(apkPath: string): string[] {
  const raw = execFileSync('unzip', ['-Z1', apkPath], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return raw.split('\n').map((line) => line.trim()).filter(Boolean);
}

function main(): void {
  const apkPath = process.argv[2];
  if (!apkPath) {
    process.stderr.write('用法：node scripts/check-apk-abis.ts <path/to/app.apk>\n');
    process.exitCode = 1;
    return;
  }

  let entries: string[];
  try {
    entries = readApkEntries(apkPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`ERROR: 无法读取 APK 条目：${apkPath}\n${message}\n`);
    process.exitCode = 1;
    return;
  }

  const result = checkApkAbis(entries);
  if (result.ok) {
    process.stdout.write(
      `check: APK ABI 集合 = {${result.actual.join(', ')}}（期望 {${EXPECTED_ABIS.join(', ')}}）：OK\n`,
    );
    return;
  }

  process.stderr.write(
    `ERROR: APK ABI 与期望不符（期望 {${EXPECTED_ABIS.join(', ')}}，实际 {${result.actual.join(', ') || '无'}}）\n`,
  );
  if (result.unexpected.length > 0) {
    process.stderr.write(`  多出的 ABI（应去掉）：${result.unexpected.join(', ')}\n`);
  }
  if (result.missing.length > 0) {
    process.stderr.write(`  缺失的 ABI（应包含）：${result.missing.join(', ')}\n`);
  }
  process.exitCode = 1;
}

if (import.meta.main) {
  main();
}
