/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { checkProgress, parsePorcelainZ, type ProgressInput } from '../scripts/check-progress.ts';

/**
 * PROGRESS.md 机器守卫测试（2026-11-25）。
 * 纯函数三条失败规则各配负例（CLAUDE.md 硬规则 3/4），
 * 再用临时 git 仓库跑真实 CLI，覆盖默认模式与 Stop hook 模式。
 */

/* ------------------------------ 纯函数 ------------------------------ */

function base(overrides: Partial<ProgressInput> = {}): ProgressInput {
  return {
    progressExists: true,
    progressText: '当前 HEAD abc1234\n',
    progressMtimeMs: 1_000_000,
    dirtyFiles: [],
    headShort: 'abc1234',
    headTouchesProgress: false,
    ...overrides,
  };
}

test('全新状态：无 dirty、进度含 HEAD → 通过', () => {
  assert.deepEqual(checkProgress(base()), { ok: true, problems: [] });
});

test('规则 a：PROGRESS.md 不存在 → 失败', () => {
  const r = checkProgress(base({ progressExists: false, progressText: '', progressMtimeMs: null }));
  assert.equal(r.ok, false);
  assert.ok(
    r.problems.some((p) => p.includes('PROGRESS.md') && p.includes('不存在')),
    `problems 未命中「PROGRESS.md 不存在」：${r.problems.join('；')}`,
  );
});

test('规则 b：dirty 文件晚于 PROGRESS.md → 失败并列出该路径', () => {
  const r = checkProgress(
    base({
      dirtyFiles: [
        { path: 'src/db/queries.ts', mtimeMs: 1_000_100 },
        { path: 'tests/noteDb.test.ts', mtimeMs: 999_000 },
      ],
    }),
  );
  assert.equal(r.ok, false);
  assert.ok(
    r.problems.some((p) => p.includes('src/db/queries.ts')),
    `problems 未列出更新的路径：${r.problems.join('；')}`,
  );
  assert.ok(
    !r.problems.some((p) => p.includes('tests/noteDb.test.ts')),
    `更旧的文件不应误报：${r.problems.join('；')}`,
  );
});

test('规则 b：PROGRESS.md 自身、已删除文件（mtime null）、更旧文件都不误报', () => {
  const r = checkProgress(
    base({
      dirtyFiles: [
        { path: 'PROGRESS.md', mtimeMs: 1_000_100 },
        { path: 'src/gone.ts', mtimeMs: null },
        { path: 'src/old.ts', mtimeMs: 999_999 },
      ],
    }),
  );
  assert.deepEqual(r, { ok: true, problems: [] });
});

test('规则 b：handoff 不再是忽略项，晚于 PROGRESS.md 会报（负例）', () => {
  const r = checkProgress(
    base({ dirtyFiles: [{ path: 'enen-life-journal-handoff.md', mtimeMs: 1_000_100 }] }),
  );
  assert.equal(r.ok, false, 'handoff 已删除 / 不再忽略，晚于 PROGRESS.md 时必须报错');
  assert.ok(
    r.problems.some((p) => p.includes('enen-life-journal-handoff.md')),
    `problems 未列出 handoff：${r.problems.join('；')}`,
  );
});

test('规则 c：进度未登记 HEAD 且 HEAD 未改 PROGRESS.md → 失败并提示 hash', () => {
  const r = checkProgress(
    base({ progressText: '这里没有任何哈希', headShort: 'deadbee', headTouchesProgress: false }),
  );
  assert.equal(r.ok, false);
  assert.ok(
    r.problems.some((p) => p.includes('deadbee') && p.includes('未登记')),
    `problems 未命中「最新提交 deadbee 未登记」：${r.problems.join('；')}`,
  );
});

test('规则 c：progressText 含 HEAD 短哈希 → 不报', () => {
  const r = checkProgress(base({ progressText: 'HEAD 是 deadbee', headShort: 'deadbee' }));
  assert.deepEqual(r, { ok: true, problems: [] });
});

test('规则 c：HEAD 提交改过 PROGRESS.md（headTouchesProgress=true）→ 不报', () => {
  const r = checkProgress(
    base({ progressText: '这里没有任何哈希', headShort: 'deadbee', headTouchesProgress: true }),
  );
  assert.deepEqual(r, { ok: true, problems: [] });
});

/* ------------------------------ porcelain 解析 ------------------------------ */

test('parsePorcelainZ：重命名只取新路径、跳过原路径；普通修改 / 未跟踪照常解析', () => {
  const raw = ['R  b.txt', 'a.txt', ' M src.ts', '?? new.ts', ''].join('\0');
  assert.deepEqual(parsePorcelainZ(raw), ['b.txt', 'src.ts', 'new.ts']);
});

/* ------------------------------ CLI 集成 ------------------------------ */

const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'check-progress.ts');
const GIT_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
};
/** mtime 基准（秒）；文件系统精度按秒，差值足够大 */
const BASE_SEC = 1_600_000_000;

function git(dir: string, args: string[]): string {
  return execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args],
    { cwd: dir, env: GIT_ENV, encoding: 'utf8' },
  ).trim();
}

function setMtime(path: string, sec: number): void {
  utimesSync(path, sec, sec);
}

/**
 * 建临时仓库：一个空初始提交 + 含当前 HEAD 哈希的 PROGRESS.md 提交。
 * 因此 headTouchesProgress=true，规则 c 不会干扰 a/b 的集成测试。
 */
function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'check-progress-'));
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['commit', '-q', '--allow-empty', '-m', 'init']);
  const head = git(dir, ['rev-parse', '--short=7', 'HEAD']);
  writeFileSync(join(dir, 'PROGRESS.md'), `# 进度\n\n当前 HEAD ${head}\n`);
  git(dir, ['add', 'PROGRESS.md']);
  git(dir, ['commit', '-q', '-m', 'progress']);
  return dir;
}

function run(dir: string, args: string[], input?: string) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: dir,
    env: GIT_ENV,
    encoding: 'utf8',
    input,
  });
}

test('CLI：dirty 文件比 PROGRESS.md 新 → exit 1 且 stderr 含该路径', () => {
  const dir = makeRepo();
  try {
    writeFileSync(join(dir, 'src.ts'), 'x\n');
    setMtime(join(dir, 'PROGRESS.md'), BASE_SEC);
    setMtime(join(dir, 'src.ts'), BASE_SEC + 60);

    const r = run(dir, []);
    assert.equal(r.status, 1, `stdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.ok(r.stderr.includes('src.ts'), `stderr 未列出 src.ts：${r.stderr}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI：更新 PROGRESS.md 后 → exit 0 且打印 OK', () => {
  const dir = makeRepo();
  try {
    writeFileSync(join(dir, 'src.ts'), 'x\n');
    setMtime(join(dir, 'src.ts'), BASE_SEC + 60);
    setMtime(join(dir, 'PROGRESS.md'), BASE_SEC + 120);

    const r = run(dir, []);
    assert.equal(r.status, 0, `stdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.equal(r.stdout.trim(), 'OK');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI --hook：过期 → exit 2 且 stderr 含「PROGRESS.md 未更新」', () => {
  const dir = makeRepo();
  try {
    writeFileSync(join(dir, 'src.ts'), 'x\n');
    setMtime(join(dir, 'PROGRESS.md'), BASE_SEC);
    setMtime(join(dir, 'src.ts'), BASE_SEC + 60);

    const r = run(dir, ['--hook']);
    assert.equal(r.status, 2, `stdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.ok(
      r.stderr.includes('PROGRESS.md 未更新'),
      `stderr 未含中文提示：${r.stderr}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI --hook：stdin 为 {"stop_hook_active":true} → exit 0（防死循环）', () => {
  const dir = makeRepo();
  try {
    writeFileSync(join(dir, 'src.ts'), 'x\n');
    setMtime(join(dir, 'PROGRESS.md'), BASE_SEC);
    setMtime(join(dir, 'src.ts'), BASE_SEC + 60);

    const r = run(dir, ['--hook'], JSON.stringify({ stop_hook_active: true }));
    assert.equal(r.status, 0, `stdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.ok(r.stderr.includes('src.ts'), `stderr 应把 problems 作提醒输出：${r.stderr}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
