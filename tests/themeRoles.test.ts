/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 色彩角色守卫（frontend-aesthetics 复盘落地）：
 *
 * primary（#C33F58）只按图形 ≥ 3.0 守卫（见 tests/contrast.test.ts），对 sunken
 * 等底色不足 4.5，**不得当文字色用**。可读强调文字一律用 tokens.primaryText，
 * 危险 / 错误 / 删除 / 逾期一律用 tokens.danger（两 token 均按 4.5 守卫）。
 *
 * 本守卫扫描 app/ 与 src/ 下所有 .ts / .tsx（排除 src/theme/tokens.ts 自身），
 * 出现 `color: tokens.primary` 即失败并报 文件:行号: 行内容。
 * 允许行首以 `*` 或 `//` 开头的注释行（说明文档里提到这个写法不算违规），
 * 但不允许任何形式的整文件白名单。
 *
 * 防空转：断言扫描到的文件数 > 20——路径写错导致扫到 0 个文件时必须失败，
 * 而不是「 vacuously 通过」。
 */

/** 递归收集目录下的 .ts / .tsx 文件（不含 node_modules 等点开头目录） */
function collectFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectFiles(full));
    } else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

test('色彩角色守卫：app/ 与 src/ 禁止 color: tokens.primary（文字一律 primaryText / danger）', () => {
  const root = join(import.meta.dirname, '..');
  const files = [...collectFiles(join(root, 'app')), ...collectFiles(join(root, 'src'))].filter(
    (f) => f !== join(root, 'src', 'theme', 'tokens.ts'),
  );

  // 防空转：路径写错 / 目录被移走时，扫描 0 个文件不能算通过
  assert.ok(
    files.length > 20,
    `扫描到的文件数异常（${files.length} 个，要求 > 20）——检查 app/ 与 src/ 路径`,
  );

  // 违规模式：color: tokens.primary（\b 保证不误伤 primaryText / onPrimary）
  const pattern = /\bcolor:\s*tokens\.primary\b/;

  const violations: string[] = [];
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      // 注释行放行（仅限行首 * 或 // 的说明文字），不做整文件白名单
      const trimmed = line.trim();
      if (trimmed.startsWith('*') || trimmed.startsWith('//')) continue;
      if (pattern.test(line)) {
        violations.push(`${file}:${i + 1}: ${trimmed}`);
      }
    }
  }

  assert.equal(
    violations.length,
    0,
    `app/ 与 src/ 出现 color: tokens.primary（primary 是填充/图形色，对部分底色不足 4.5，文字一律改用 tokens.primaryText 或 tokens.danger）：\n${violations.join('\n')}`,
  );
});
