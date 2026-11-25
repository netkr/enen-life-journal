/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  EXPECTED_ABIS,
  checkApkAbis,
  type ApkAbiCheckResult,
} from '../scripts/check-apk-abis.ts';
import { applyAndroidAbis as applyAndroidAbisJs } from '../plugins/withAndroidAbis.js';

/**
 * APK ABI 守卫 + prebuild 插件（2026-11-25）。
 *
 * 目标：APK 只打包 arm64-v8a，去掉 armeabi-v7a（该版本缺 libexpo-sqlite.so）
 * 与 x86 / x86_64（模拟器专用）。
 * 两层检查：
 *   1. 纯函数 checkApkAbis：输入 APK 条目路径列表 → 实际 lib/<abi>/ 集合与
 *      期望集合比较，多了少了都失败（每个失败分支各配负例）；
 *   2. CLI 集成：临时目录用系统 zip 造两个小 APK，一个合规 exit 0，一个多 armeabi-v7a exit 1；
 *   3. 插件纯函数 applyAndroidAbis：已有 4 ABI 行被替换 / 缺行时追加 / 连续两次幂等。
 */

/* ------------------------------ 纯函数 ------------------------------ */

test('正例：只有 arm64-v8a 的条目 → ok', () => {
  const r = checkApkAbis([
    'AndroidManifest.xml',
    'lib/arm64-v8a/libappmodules.so',
  ]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.actual, ['arm64-v8a']);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.unexpected, []);
});

test('负例：多出 armeabi-v7a → 失败并列出 armeabi-v7a', () => {
  const r = checkApkAbis([
    'lib/arm64-v8a/liba.so',
    'lib/armeabi-v7a/liba.so',
  ]);
  assert.equal(r.ok, false);
  assert.deepEqual(r.unexpected, ['armeabi-v7a']);
  assert.ok(
    r.unexpected.includes('armeabi-v7a'),
    `unexpected 未列出 armeabi-v7a：${r.unexpected.join(',')}`,
  );
});

test('负例：多出 x86 → 失败并列出 x86', () => {
  const r = checkApkAbis([
    'lib/arm64-v8a/liba.so',
    'lib/x86/liba.so',
  ]);
  assert.equal(r.ok, false);
  assert.deepEqual(r.unexpected, ['x86']);
  assert.ok(r.unexpected.includes('x86'), `unexpected 未列出 x86：${r.unexpected.join(',')}`);
});

test('负例：多出 x86_64 → 失败并列出 x86_64', () => {
  const r = checkApkAbis([
    'lib/arm64-v8a/liba.so',
    'lib/x86_64/liba.so',
  ]);
  assert.equal(r.ok, false);
  assert.deepEqual(r.unexpected, ['x86_64']);
});

test('负例：完全没有 lib/ 条目 → 失败，arm64-v8a 算缺失', () => {
  const r = checkApkAbis(['AndroidManifest.xml', 'classes.dex', 'assets/index.android.bundle']);
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ['arm64-v8a']);
  assert.equal(r.actual.length, 0);
});

test('目录条目与深层文件都算：lib/<abi>/ 自身也算该 ABI 存在', () => {
  const r = checkApkAbis(['lib/arm64-v8a/', 'lib/arm64-v8a/liba.so']);
  assert.equal(r.ok, true);
});

/* ------------------------------ 插件纯函数 ------------------------------ */

/** 与 @expo/config-plugins parsePropertiesFile 同形的条目 */
type PropItem =
  | { type: 'empty' }
  | { type: 'comment'; value: string }
  | { type: 'property'; key: string; value: string };

function keysOf(props: readonly PropItem[]): string[] {
  return props.filter((p) => p.type === 'property').map((p) => p.key);
}

/** JS 插件导出的是无类型纯函数，这里按测试用的条目形状收窄 */
const applyAndroidAbis = applyAndroidAbisJs as (props: readonly PropItem[]) => PropItem[];

test('插件：已有 4 个 ABI 的行 → 被替换为 arm64-v8a，且只剩一行', () => {
  const input: PropItem[] = [
    { type: 'comment', value: 'Architectures to build for' },
    { type: 'property', key: 'reactNativeArchitectures', value: 'armeabi-v7a,arm64-v8a,x86,x86_64' },
    { type: 'property', key: 'otherProp', value: 'keep-me' },
    { type: 'empty' },
  ];
  const out = applyAndroidAbis(input);
  const abiProps = out.filter(
    (p) => p.type === 'property' && p.key === 'reactNativeArchitectures',
  );
  assert.equal(abiProps.length, 1);
  assert.deepEqual(abiProps[0], {
    type: 'property',
    key: 'reactNativeArchitectures',
    value: 'arm64-v8a',
  });
  // 负例：旧的 armeabi-v7a / x86 / x86_64 不能残留
  assert.ok(
    !JSON.stringify(out).includes('armeabi-v7a'),
    `输出仍含 armeabi-v7a：${JSON.stringify(out)}`,
  );
  assert.ok(!JSON.stringify(out).includes('x86'), `输出仍含 x86：${JSON.stringify(out)}`);
  // 其他属性原样保留
  assert.deepEqual(
    out.filter((p) => p.type === 'property' && p.key === 'otherProp'),
    [{ type: 'property', key: 'otherProp', value: 'keep-me' }],
  );
  assert.deepEqual(keysOf(out), ['reactNativeArchitectures', 'otherProp']);
});

test('插件：没有这一行时 → 追加一行，尾部空行保留在最后', () => {
  const input: PropItem[] = [
    { type: 'property', key: 'org.gradle.jvmargs', value: '-Xmx2048m' },
    { type: 'empty' },
  ];
  const out = applyAndroidAbis(input);
  const abiProps = out.filter(
    (p) => p.type === 'property' && p.key === 'reactNativeArchitectures',
  );
  assert.equal(abiProps.length, 1);
  assert.deepEqual(abiProps[0], {
    type: 'property',
    key: 'reactNativeArchitectures',
    value: 'arm64-v8a',
  });
  assert.deepEqual(out.at(-1), { type: 'empty' }, '尾部空行必须仍在最后（保持文件末尾换行）');
  assert.deepEqual(keysOf(out), ['org.gradle.jvmargs', 'reactNativeArchitectures']);
});

test('插件：连续执行两次 → 结果完全不变（幂等）', () => {
  const withLine: PropItem[] = [
    { type: 'property', key: 'reactNativeArchitectures', value: 'armeabi-v7a,arm64-v8a,x86,x86_64' },
    { type: 'empty' },
  ];
  const withoutLine: PropItem[] = [{ type: 'property', key: 'a', value: 'b' }, { type: 'empty' }];
  for (const input of [withLine, withoutLine]) {
    const once = applyAndroidAbis(input);
    const twice = applyAndroidAbis(once);
    assert.deepEqual(twice, once);
    assert.equal(
      twice.filter((p) => p.type === 'property' && p.key === 'reactNativeArchitectures').length,
      1,
      '重复执行不能产生重复行',
    );
  }
});

/* ------------------------------ CLI 集成 ------------------------------ */

const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'check-apk-abis.ts');

/** 造一个只含给定 ABI 的极小 APK（zip 里放 lib/<abi>/libfake.so） */
function makeApk(dir: string, name: string, abis: readonly string[]): string {
  for (const abi of abis) {
    const abiDir = join(dir, 'lib', abi);
    mkdirSync(abiDir, { recursive: true });
    writeFileSync(join(abiDir, 'libfake.so'), 'fake');
  }
  const apkPath = join(dir, name);
  execFileSync('zip', ['-q', '-r', name, 'lib'], { cwd: dir });
  return apkPath;
}

function runCli(apkPath: string) {
  return spawnSync(process.execPath, [SCRIPT, apkPath], { encoding: 'utf8' });
}

test('CLI：只有 arm64-v8a 的 APK → exit 0 且打印 OK', () => {
  const dir = mkdtempSync(join(tmpdir(), 'apk-abis-ok-'));
  try {
    const apk = makeApk(dir, 'ok.apk', ['arm64-v8a']);
    const r = runCli(apk);
    assert.equal(r.status, 0, `stdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.ok(r.stdout.includes('OK'), `stdout 未打印 OK：${r.stdout}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI：多一个 armeabi-v7a 的 APK → exit 1 且输出列出 armeabi-v7a', () => {
  const dir = mkdtempSync(join(tmpdir(), 'apk-abis-bad-'));
  try {
    const apk = makeApk(dir, 'bad.apk', ['arm64-v8a', 'armeabi-v7a']);
    const r = runCli(apk);
    assert.equal(r.status, 1, `stdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.ok(
      (r.stdout + r.stderr).includes('armeabi-v7a'),
      `输出未列出 armeabi-v7a：stdout=${r.stdout}\nstderr=${r.stderr}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
