/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  NOTE_BODY_MAX,
  NOTE_TITLE_MAX,
  memoNoteSummary,
  noteDisplayTitle,
  notePreview,
  validateNoteInput,
  type NoteItem,
} from '../src/logic/note.ts';

/**
 * 备忘录纯逻辑单测（2026-11-25）。每条校验规则都配至少一条负例
 * （CLAUDE.md 硬规则 3：每个校验函数必须有负例）。
 */

/* ------------------------------ 校验：正例 ------------------------------ */

test('validateNoteInput：合法输入返回归一后的 title / body（首尾空白去掉，正文内部换行保留）', () => {
  assert.deepEqual(validateNoteInput({ title: '  标题  ', body: '\n第一行\n第二行\n' }), {
    ok: true,
    title: '标题',
    body: '第一行\n第二行',
  });
});

test('validateNoteInput：只有标题 / 只有正文都算合法', () => {
  assert.deepEqual(validateNoteInput({ title: '只有标题', body: '' }), {
    ok: true,
    title: '只有标题',
    body: '',
  });
  assert.deepEqual(validateNoteInput({ title: '   ', body: '只有正文' }), {
    ok: true,
    title: '',
    body: '只有正文',
  });
});

test('validateNoteInput：恰好 50 / 5000 字通过（边界值）', () => {
  const title = 'a'.repeat(NOTE_TITLE_MAX);
  const body = 'b'.repeat(NOTE_BODY_MAX);
  assert.deepEqual(validateNoteInput({ title, body }), { ok: true, title, body });
});

test('validateNoteInput：按码点计数——50 / 5000 个 emoji 也算恰好达到上限', () => {
  const title = '🎂'.repeat(NOTE_TITLE_MAX);
  const body = '🎂'.repeat(NOTE_BODY_MAX);
  // UTF-16 长度是 100 / 10000，按码点计数必须判为合法
  assert.equal(title.length, NOTE_TITLE_MAX * 2);
  assert.deepEqual(validateNoteInput({ title, body }), { ok: true, title, body });
});

/* ------------------------------ 校验：负例 ------------------------------ */

test('validateNoteInput 负例：标题与正文都为空 / 仅空白 → 拒绝', () => {
  assert.deepEqual(validateNoteInput({ title: '', body: '' }), {
    ok: false,
    error: '标题和正文不能都为空',
  });
  assert.deepEqual(validateNoteInput({ title: '   ', body: '\n\t  \n' }), {
    ok: false,
    error: '标题和正文不能都为空',
  });
});

test('validateNoteInput 负例：标题 51 字 / 正文 5001 字 → 拒绝并给出上限文案', () => {
  const longTitle = validateNoteInput({ title: 'a'.repeat(NOTE_TITLE_MAX + 1), body: '' });
  assert.deepEqual(longTitle, { ok: false, error: '标题最多 50 个字' });

  const longBody = validateNoteInput({ title: '', body: 'b'.repeat(NOTE_BODY_MAX + 1) });
  assert.deepEqual(longBody, { ok: false, error: '正文最多 5000 个字' });
});

test('validateNoteInput 负例：按码点计数的超长（51 / 5001 个 emoji）同样被拒', () => {
  assert.equal(validateNoteInput({ title: '🎂'.repeat(NOTE_TITLE_MAX + 1), body: '' }).ok, false);
  assert.equal(validateNoteInput({ title: '', body: '🎂'.repeat(NOTE_BODY_MAX + 1) }).ok, false);
});

/* ------------------------------ 显示标题 ------------------------------ */

test('noteDisplayTitle：标题非空优先（trim 后使用）', () => {
  assert.equal(noteDisplayTitle({ title: '  我的标题  ', body: '正文' }), '我的标题');
});

test('noteDisplayTitle：标题为空时取正文第一行非空行，超过 30 码点截断加「…」', () => {
  assert.equal(noteDisplayTitle({ title: '', body: '\n\n  第一行  \n第二行' }), '第一行');
  const long = '一'.repeat(31);
  assert.equal(noteDisplayTitle({ title: '', body: long }), '一'.repeat(30) + '…');
  // 恰好 30 码点不截断
  const exact = '一'.repeat(30);
  assert.equal(noteDisplayTitle({ title: '', body: exact }), exact);
});

test('noteDisplayTitle：都为空 → 「无标题」；纯空白同理', () => {
  assert.equal(noteDisplayTitle({ title: '', body: '' }), '无标题');
  assert.equal(noteDisplayTitle({ title: '   ', body: '\n  \n' }), '无标题');
});

test('noteDisplayTitle：emoji 按码点截断，不产生半个字符', () => {
  const body = '🎂'.repeat(31);
  assert.equal(noteDisplayTitle({ title: '', body }), '🎂'.repeat(30) + '…');
});

/* ------------------------------ 预览 ------------------------------ */

test('notePreview：标题非空 → 取正文第一行非空行', () => {
  assert.equal(notePreview({ title: '标题', body: '\n第一行\n第二行' }), '第一行');
});

test('notePreview：标题为空 → 取正文第二行非空行（第一行已当标题）', () => {
  assert.equal(notePreview({ title: '', body: '第一行\n第二行\n第三行' }), '第二行');
  // 第一行前后有空行也不影响「第一行非空行」的口径
  assert.equal(notePreview({ title: '', body: '\n\n第一行\n第二行' }), '第二行');
});

test('notePreview：折叠连续空白，超过 60 码点截断加「…」', () => {
  assert.equal(notePreview({ title: 'T', body: 'a   b\t\tc' }), 'a b c');
  const long = '字'.repeat(61);
  assert.equal(notePreview({ title: 'T', body: long }), '字'.repeat(60) + '…');
  assert.equal(notePreview({ title: 'T', body: '字'.repeat(60) }), '字'.repeat(60));
});

test('notePreview：没有可用行 → 空串', () => {
  assert.equal(notePreview({ title: '只有标题', body: '' }), '');
  assert.equal(notePreview({ title: '', body: '只有一行' }), '');
  assert.equal(notePreview({ title: 'T', body: '\n   \n' }), '');
});

/* ------------------------------ 摘要 ------------------------------ */

const NOTE = (over: Partial<NoteItem> & { id: string }): NoteItem => ({
  title: '',
  body: '',
  createdAt: 0,
  updatedAt: 0,
  isDeleted: 0,
  ...over,
});

test('memoNoteSummary：空数组 → null（负例：不是空串）', () => {
  assert.equal(memoNoteSummary([]), null);
});

test('memoNoteSummary：共 N 条 + 最近更新的那条显示标题', () => {
  const notes = [
    NOTE({ id: 'a', title: '旧', updatedAt: 100, createdAt: 10 }),
    NOTE({ id: 'b', title: '最新', updatedAt: 300, createdAt: 20 }),
    NOTE({ id: 'c', body: '正文标题', updatedAt: 200, createdAt: 30 }),
  ];
  assert.equal(memoNoteSummary(notes), '共 3 条 · 最近：最新');
});

test('memoNoteSummary：最近一条标题为空时用正文首行派生标题', () => {
  const notes = [NOTE({ id: 'a', title: '旧', updatedAt: 100 }), NOTE({ id: 'b', body: '派生标题\n正文', updatedAt: 300 })];
  assert.equal(memoNoteSummary(notes), '共 2 条 · 最近：派生标题');
});
