/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { shouldCoverStatusBar } from '../src/logic/statusBarCover.ts';

/**
 * 首页状态栏遮挡条判定（2026-11-26 修复）：
 * 头区下方内容一进入 [0, insetTop) 就必须盖上，而不是等滚过整个头区。
 *
 * 参考量（与冒烟 emulator 一致）：头区 450px、状态栏 inset 136px
 * → 阈值 314px；滚到 320px 时计时条已进入状态栏，必须已盖上。
 */
const HERO = 450;
const INSET = 136;

test('未滚动：不盖（首页一打开观感不变）', () => {
  assert.equal(shouldCoverStatusBar(0, HERO, INSET), false);
});

test('刚好进入状态栏：必须盖（旧逻辑 scrollY > heroHeight 在这条上失败）', () => {
  // 阈值 314：滚到 320 时头区底边只剩 130px，计时条已在 136px 的状态栏下
  assert.equal(shouldCoverStatusBar(320, HERO, INSET), true);
  // 再深一点也一样
  assert.equal(shouldCoverStatusBar(400, HERO, INSET), true);
});

test('恰好等于阈值：不盖（严格大于，边界不抖动）', () => {
  assert.equal(shouldCoverStatusBar(HERO - INSET, HERO, INSET), false);
  assert.equal(shouldCoverStatusBar(HERO - INSET + 1, HERO, INSET), true);
});

test('滚过整个头区：盖', () => {
  assert.equal(shouldCoverStatusBar(HERO + 1, HERO, INSET), true);
  assert.equal(shouldCoverStatusBar(5000, HERO, INSET), true);
});

test('insetTop = 0：永不盖', () => {
  assert.equal(shouldCoverStatusBar(0, HERO, 0), false);
  assert.equal(shouldCoverStatusBar(5000, HERO, 0), false);
  assert.equal(shouldCoverStatusBar(5000, HERO, -10), false);
});

test('heroHeight 尚未测得（onLayout 未触发，初始值 0）：永不盖', () => {
  // 初始值 0 时若按公式算，scrollY=0 也满足 0 > -136 → 会一打开就盖上，
  // 所以必须显式排除。
  assert.equal(shouldCoverStatusBar(0, 0, INSET), false);
  assert.equal(shouldCoverStatusBar(100, 0, INSET), false);
  assert.equal(shouldCoverStatusBar(5000, 0, INSET), false);
});

test('NaN（量测值缺失）：不盖、不抛错', () => {
  assert.equal(shouldCoverStatusBar(Number.NaN, HERO, INSET), false);
  assert.equal(shouldCoverStatusBar(320, Number.NaN, INSET), false);
  assert.equal(shouldCoverStatusBar(320, HERO, Number.NaN), false);
});
