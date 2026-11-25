/// <reference types="node" />
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * PROGRESS.md 机器守卫（2026-11-25）。
 *
 * 三条失败规则：
 *   a. PROGRESS.md 不存在；
 *   b. 有 dirty 文件的 mtime 晚于 PROGRESS.md（PROGRESS.md 自身、handoff 文件、
 *      已删除的文件除外）；
 *   c. 最新提交既没有出现在 PROGRESS.md 文本里，那个提交也没改过 PROGRESS.md。
 *
 * 用法：
 *   node scripts/check-progress.ts           # 自检，失败退出码 1
 *   node scripts/check-progress.ts --hook    # 给 Claude Code Stop hook 用，失败退出码 2
 */

export type DirtyFile = { path: string; mtimeMs: number | null };

export type ProgressInput = {
  progressExists: boolean;
  progressText: string;
  progressMtimeMs: number | null;
  dirtyFiles: readonly DirtyFile[];
  headShort: string;
  headTouchesProgress: boolean;
};

export type ProgressResult = { ok: boolean; problems: string[] };

/** 这些路径的改动不算「PROGRESS.md 过期」（进度文档自身与历史交接文件） */
const IGNORED_PATHS: readonly string[] = ['PROGRESS.md', 'enen-life-journal-handoff.md'];

export function checkProgress(input: ProgressInput): ProgressResult {
  const problems: string[] = [];

  if (!input.progressExists) {
    problems.push('PROGRESS.md 不存在');
  } else {
    for (const file of input.dirtyFiles) {
      if (IGNORED_PATHS.includes(file.path)) continue;
      if (file.mtimeMs === null) continue; // 已删除的文件没有 mtime
      if (input.progressMtimeMs !== null && file.mtimeMs > input.progressMtimeMs) {
        problems.push(`文件比 PROGRESS.md 新：${file.path}`);
      }
    }
  }

  if (!input.progressText.includes(input.headShort) && !input.headTouchesProgress) {
    problems.push(`最新提交 ${input.headShort} 未登记到 PROGRESS.md`);
  }

  return { ok: problems.length === 0, problems };
}

/** 解析 `git status --porcelain -z` 的输出，返回变更路径（重命名项取新路径，跳过原路径） */
export function parsePorcelainZ(raw: string): string[] {
  const parts = raw.split('\0');
  const paths: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (!entry) continue;
    const status = entry.slice(0, 2);
    paths.push(entry.slice(3));
    // 重命名 / 复制：XY 后跟新路径，再跟一个原路径
    if (status[0] === 'R' || status[0] === 'C' || status[1] === 'R' || status[1] === 'C') {
      i++;
    }
  }
  return paths;
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

function collectInput(root: string): ProgressInput {
  const progressPath = join(root, 'PROGRESS.md');
  const progressExists = existsSync(progressPath);
  const progressText = progressExists ? readFileSync(progressPath, 'utf8') : '';
  const progressMtimeMs = progressExists ? statSync(progressPath).mtimeMs : null;

  const porcelain = git(root, ['status', '--porcelain', '-z', '--untracked-files=all']);
  const dirtyFiles: DirtyFile[] = parsePorcelainZ(porcelain).map((path) => {
    try {
      return { path, mtimeMs: statSync(join(root, path)).mtimeMs };
    } catch {
      return { path, mtimeMs: null };
    }
  });

  const headShort = git(root, ['rev-parse', '--short=7', 'HEAD']).trim();
  const headFiles = git(root, ['diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD'])
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  return {
    progressExists,
    progressText,
    progressMtimeMs,
    dirtyFiles,
    headShort,
    headTouchesProgress: headFiles.includes('PROGRESS.md'),
  };
}

/** 读取 Stop hook 的 stdin JSON；空 / 非法 JSON 视为 stop_hook_active=false */
function readStopHookActive(): boolean {
  if (process.stdin.isTTY) return false;
  let raw = '';
  try {
    raw = readFileSync(0, 'utf8');
  } catch {
    return false;
  }
  if (raw.trim() === '') return false;
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && 'stop_hook_active' in parsed
      ? (parsed as { stop_hook_active?: unknown }).stop_hook_active === true
      : false;
  } catch {
    return false;
  }
}

function main(): void {
  const hookMode = process.argv.slice(2).includes('--hook');
  const root = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
  const result = checkProgress(collectInput(root));

  if (hookMode) {
    if (result.ok) return;
    if (readStopHookActive()) {
      process.stderr.write(`${result.problems.join('\n')}\n`);
      return;
    }
    process.stderr.write(
      `PROGRESS.md 未更新：${result.problems.join('；')}。请先按 PROGRESS.md「更新规则」更新进度，再结束本轮。\n`,
    );
    process.exitCode = 2;
    return;
  }

  if (result.ok) {
    process.stdout.write('OK\n');
    return;
  }
  process.stderr.write(`${result.problems.join('\n')}\n`);
  process.exitCode = 1;
}

if (import.meta.main) {
  main();
}
