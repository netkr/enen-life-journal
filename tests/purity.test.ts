/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 架构守卫：src/logic 下的所有 .ts 必须保持纯逻辑——
 * 不得引入 React Native / Expo 模块，也不得使用 CommonJS 的 require。
 * 出现违禁引用时测试失败，并列出具体文件与行号。
 */
test('纯度守卫：src/logic 不引用 react-native / expo / require', () => {
  const dir = join(import.meta.dirname, '..', 'src', 'logic');
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
  assert.ok(files.length > 0, 'src/logic 下未找到任何 .ts 文件');

  const forbidden: ReadonlyArray<readonly [RegExp, string]> = [
    [/from ['"]react-native['"]/, "import from 'react-native'"],
    [/from ['"]expo/, "import from 'expo…'"],
    [/require\(/, 'require(...)'],
  ];

  const violations: string[] = [];
  for (const file of files) {
    const lines = readFileSync(join(dir, file), 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      for (const [pattern, label] of forbidden) {
        if (pattern.test(lines[i])) {
          violations.push(`${file}:${i + 1}（${label}）：${lines[i].trim()}`);
        }
      }
    }
  }
  assert.equal(violations.length, 0, `src/logic 出现违禁引用：\n${violations.join('\n')}`);
});
