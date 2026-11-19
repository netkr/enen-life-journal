/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 承诺守卫（复盘落地 C）：docs/PROMISES.md 登记所有对用户做出的可验证承诺。
 * 三条守卫：
 * 1. 登记表不悬空——每条「承诺原文」必须逐字出现在它声明的文件里；
 * 2. 未登记的绝对化承诺——扫描 PRD.md / README.md / docs/*.md，
 *    绝对化词表命中的行必须已登记（逐字片段）或已豁免（逐字片段 + 理由）；
 * 3. 词表不能被悄悄放空——防止把词表删空让本测试恒过。
 */

const ROOT = join(import.meta.dirname, '..');
const PROMISES_FILE = 'docs/PROMISES.md';
const PROMISES_PATH = join(ROOT, PROMISES_FILE);

/** 绝对化词表（守卫 3：不得删空；守卫 2 用它扫描） */
const ABSOLUTE_WORDS: readonly string[] = [
  '保证',
  '绝不',
  '绝对不会',
  '永远',
  '一定',
  '100%',
  '零风险',
  '万无一失',
  '永不',
  '绝对',
];

type RegisteredPromise = { id: string; fragment: string; file: string };
type Exemption = { fragment: string; reason: string };

/** 被扫描的文件：PRD.md、README.md（若存在）、docs/*.md（排除 PROMISES.md 自身，避免自证循环） */
function scannedFiles(): readonly { file: string; lines: readonly string[] }[] {
  const paths = [join(ROOT, 'PRD.md'), join(ROOT, 'README.md')];
  const docsDir = join(ROOT, 'docs');
  if (existsSync(docsDir)) {
    for (const name of readdirSync(docsDir)) {
      if (name.endsWith('.md') && name !== 'PROMISES.md') paths.push(join(docsDir, name));
    }
  }
  return paths
    .filter((p) => existsSync(p))
    .map((p) => ({ file: p.slice(ROOT.length + 1), lines: readFileSync(p, 'utf8').split('\n') }));
}

/** 解析登记表：| Pn | `承诺原文` | 出现位置 | ... |（其余列不得含反引号，见 PROMISES.md 表头说明） */
function parsePromises(content: string): readonly RegisteredPromise[] {
  const out: RegisteredPromise[] = [];
  for (const line of content.split('\n')) {
    const m = /^\| (P\d+) \| `(.+)` \|/.exec(line);
    if (!m) continue;
    const rest = line.slice(m[0].length);
    const location = rest.split(' | ')[0] ?? '';
    const file = /([A-Za-z][A-Za-z0-9_-]*\.md)/.exec(location)?.[1] ?? '';
    out.push({ id: m[1], fragment: m[2], file });
  }
  return out;
}

/** 解析豁免小节：| `逐字片段` | 理由 |（片段内不得含 `|`） */
function parseExemptions(content: string): readonly Exemption[] {
  const out: Exemption[] = [];
  let inSection = false;
  for (const line of content.split('\n')) {
    if (line.startsWith('## ')) inSection = line.startsWith('## 豁免');
    if (!inSection || !line.startsWith('| ') || line.startsWith('| ---')) continue;
    const cells = line.split('|');
    if (cells.length < 3) continue;
    const fragment = (cells[1]?.trim().replace(/^`(.*)`$/, '$1') ?? '').replace(/\\`/g, '`');
    const reason = cells[2]?.trim() ?? '';
    if (fragment === '逐字片段' && reason === '理由') continue; // 表头行
    if (fragment && reason) out.push({ fragment, reason });
  }
  return out;
}

test('承诺守卫 1：登记表不悬空——每条承诺原文必须逐字出现在它声明的文件里', () => {
  const content = readFileSync(PROMISES_PATH, 'utf8');
  const promises = parsePromises(content);
  assert.ok(promises.length >= 4, `登记表至少要登记 P1–P4，当前仅 ${promises.length} 条`);

  const problems: string[] = [];
  for (const { id, fragment, file } of promises) {
    const path = join(ROOT, file);
    if (!file || !existsSync(path)) {
      problems.push(`${id}：声明的文件「${file}」不存在或未在「出现位置」列写清 md 文件名`);
      continue;
    }
    if (!readFileSync(path, 'utf8').includes(fragment)) {
      problems.push(`${id}：承诺原文未逐字出现在 ${file}：\n    ${fragment}`);
    }
  }
  assert.equal(problems.length, 0, `登记表与文件不符（文案改了、登记表没改？）：\n${problems.join('\n')}`);
});

test('承诺守卫 2：未登记的绝对化承诺——词表命中的行必须已登记或已豁免', () => {
  const content = readFileSync(PROMISES_PATH, 'utf8');
  const promises = parsePromises(content);
  const exemptions = parseExemptions(content);

  // 豁免必须真实存在：每个豁免片段必须能在被扫描文件里逐字找到（不许写通配或死条目）
  const allText = scannedFiles().map((f) => ({ file: f.file, text: f.lines.join('\n') }));
  for (const { fragment, reason } of exemptions) {
    assert.ok(
      allText.some((f) => f.text.includes(fragment)),
      `豁免片段在被扫描文件中找不到（疑似通配或过期条目）：\n    片段：${fragment}\n    理由：${reason}`,
    );
  }
  assert.ok(exemptions.length > 0, '豁免小节为空或解析失败（格式：| `逐字片段` | 理由 |）');

  const fragments = [
    ...promises.map((p) => p.fragment),
    ...exemptions.map((e) => e.fragment),
  ];
  const promisesLines = new Set(content.split('\n'));
  const wordPattern = new RegExp(ABSOLUTE_WORDS.join('|'));

  const violations: string[] = [];
  for (const { file, lines } of scannedFiles()) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (!wordPattern.test(line)) continue;
      if (promisesLines.has(line)) continue; // 整行已登记
      if (fragments.some((f) => line.includes(f))) continue; // 登记片段或豁免片段逐字命中
      violations.push(`${file}:${i + 1}：${line.trim()}`);
    }
  }
  assert.equal(
    violations.length,
    0,
    `发现未登记的绝对化措辞（登记进 ${PROMISES_FILE} 并给出验证方式，或删掉绝对化措辞；实现原则类可加入豁免小节——逐字片段 + 理由）：\n${violations.join('\n')}`,
  );
});

test('承诺守卫 3：绝对化词表不能被悄悄放空', () => {
  assert.ok(ABSOLUTE_WORDS.length >= 5, `词表至少 5 个词，当前仅 ${ABSOLUTE_WORDS.length} 个`);
  for (const required of ['保证', '绝不'] as const) {
    assert.ok(ABSOLUTE_WORDS.includes(required), `词表不得删除「${required}」`);
  }
});
