/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { type ThemeTokens, darkTokens, lightTokens } from '../src/theme/tokens.ts';

/**
 * 对比度回归守卫（M5a，经验沉淀「对比度必须复算」的自动化形式）。
 *
 * 色值全部从 src/theme/tokens.ts **读取**（不抄数字进测试）：任何人改动色板，
 * 这个测试都会用 WCAG 2.x 公式重算并拦截不达标的组合。
 *
 * 覆盖的配对（light / dark 各一套，共 118 对）：
 *  - textPrimary / textSecondary / textMuted 压在 bg / surface / sunken 上 ≥ 4.5（正文）
 *  - onPrimary 压在 primary 上 ≥ 4.5（按钮文字）
 *  - primaryText / danger 压在 bg / surface / sunken 上 ≥ 4.5（可读强调文字 / 危险语义：
 *    这两个 token 就是「文字版」的品牌色与危险色——页面 `color:` 禁用 primary，
 *    一律走这两个，因此必须按正文 4.5 守卫，而不是图形 3.0）
 *  - light：每个分组 deep 压在对应 tint 上、以及压在 bg 上 ≥ 4.5
 *    dark：每个分组 deep 压在对应 tint 上、以及压在 surface 上 ≥ 4.5
 *    （dark 的 deep 即深色下的分组 glyph：图标 / 强调文字）
 *  - textPrimary / primaryText 压在 7 个分组 tint 上 ≥ 4.5（7 × 2 对）
 *    （2026-11-22 首页改版：分组小标题用 textPrimary、入口图标用 primaryText，
 *    两者都可能落在分组色浅底上——例如「今日概览」的分类色小圆图标）
 *  - 头区 hero.textPrimary / hero.textSecondary 压在渐变两端与中点 ≥ 4.5
 *    （中点 = LinearGradient 的 sRGB 逐通道插值中点）
 *  - primary 压在 bg / surface 上 ≥ 3.0（图形 / 大字对比，WCAG 1.4.11）
 *  - 图表色（chart）：lines 5 色 / point / pointOutOfRange 压在 surface 上
 *    ≥ 4.5（lines 同色兼作线尾 P* 标签文字；point / pointOutOfRange 是图形，
 *    但按 ≥ 4.5 统一守卫——测量点是图表视觉焦点，图形最低线 3.0 余量不足）。
 *    图表背景 = 图表卡片底 = surface（GrowthChart 容器 backgroundColor）。
 *
 * 容差：断言为 `ratio + 1e-9 >= required`——只吸收浮点运算误差，不做任何
 * 实质放宽（对比度按惯例保留两位小数报告）。
 */

/** WCAG 2.x 相对亮度：sRGB 通道线性化后按 0.2126/0.7152/0.0722 加权 */
function luminance(hex: string): number {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
  assert.ok(m !== null, `色值不是 6 位 hex：${hex}`);
  const int = parseInt(m[1], 16);
  const channels = [(int >> 16) & 0xff, (int >> 8) & 0xff, int & 0xff];
  const [r, g, b] = channels.map((c) => {
    const x = c / 255;
    return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 对比度比值（亮者加 0.05 作分子） */
function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = luminance(fgHex);
  const l2 = luminance(bgHex);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

/** 渐变中点色：LinearGradient 在 sRGB 空间逐通道线性插值，中点即两端的均值 */
function gradientMidpoint(startHex: string, endHex: string): string {
  const parse = (hex: string): number[] => {
    const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
    assert.ok(m !== null, `色值不是 6 位 hex：${hex}`);
    const int = parseInt(m[1], 16);
    return [(int >> 16) & 0xff, (int >> 8) & 0xff, int & 0xff];
  };
  const a = parse(startHex);
  const b = parse(endHex);
  return (
    '#' +
    a.map((v, i) => Math.round((v + b[i]) / 2).toString(16).padStart(2, '0')).join('')
  );
}

const TEXT_RATIO = 4.5;
const GRAPHIC_RATIO = 3.0;
const EPSILON = 1e-9;

test('对比度回归守卫：tokens 全部 118 对配对达到 WCAG 要求', () => {
  const failures: string[] = [];
  let checked = 0;

  const check = (scheme: string, fgLabel: string, fgHex: string, bgLabel: string, bgHex: string, required: number) => {
    checked++;
    const ratio = contrastRatio(fgHex, bgHex);
    if (!(ratio + EPSILON >= required)) {
      failures.push(
        `${scheme}：${fgLabel}(${fgHex}) 压在 ${bgLabel}(${bgHex}) 上 = ${ratio.toFixed(2)}，要求 ≥ ${required}`,
      );
    }
  };

  const checkScheme = (scheme: string, t: ThemeTokens, groupSecondBase: 'bg' | 'surface') => {
    // 正文三级文字压在三种底色上（9 对）
    for (const textKey of ['textPrimary', 'textSecondary', 'textMuted'] as const) {
      for (const bgKey of ['bg', 'surface', 'sunken'] as const) {
        check(scheme, textKey, t[textKey], bgKey, t[bgKey], TEXT_RATIO);
      }
    }
    // 按钮文字（1 对）
    check(scheme, 'onPrimary', t.onPrimary, 'primary', t.primary, TEXT_RATIO);
    // 分组强调色压在对应 tint 与第二底色上（7 × 2 对）
    for (const key of Object.keys(t.group) as Array<keyof ThemeTokens['group']>) {
      check(scheme, `group.${key}.deep`, t.group[key].deep, `group.${key}.tint`, t.group[key].tint, TEXT_RATIO);
      check(scheme, `group.${key}.deep`, t.group[key].deep, groupSecondBase, t[groupSecondBase], TEXT_RATIO);
    }
    // 通用文字压在 7 个分组 tint 上（7 × 2 对）：分组小标题用 textPrimary，
    // 入口图标 / 分类色小图标用 primaryText，两者都可能落在分组浅底上
    for (const key of Object.keys(t.group) as Array<keyof ThemeTokens['group']>) {
      for (const textKey of ['textPrimary', 'primaryText'] as const) {
        check(scheme, textKey, t[textKey], `group.${key}.tint`, t.group[key].tint, TEXT_RATIO);
      }
    }
    // 头区文字压在渐变两端与中点（2 × 3 对）
    const mid = gradientMidpoint(t.hero.gradStart, t.hero.gradEnd);
    for (const textKey of ['textPrimary', 'textSecondary'] as const) {
      check(scheme, `hero.${textKey}`, t.hero[textKey], 'hero.gradStart', t.hero.gradStart, TEXT_RATIO);
      check(scheme, `hero.${textKey}`, t.hero[textKey], 'hero.渐变中点', mid, TEXT_RATIO);
      check(scheme, `hero.${textKey}`, t.hero[textKey], 'hero.gradEnd', t.hero.gradEnd, TEXT_RATIO);
    }
    // 主色形状压在 bg / surface 上（图形对比，2 对）
    for (const bgKey of ['bg', 'surface'] as const) {
      check(scheme, 'primary', t.primary, bgKey, t[bgKey], GRAPHIC_RATIO);
    }
    // 可读强调文字 / 危险语义压在三种底色上（2 × 3 对）——文字一律 4.5，不走图形 3.0
    for (const textKey of ['primaryText', 'danger'] as const) {
      for (const bgKey of ['bg', 'surface', 'sunken'] as const) {
        check(scheme, textKey, t[textKey], bgKey, t[bgKey], TEXT_RATIO);
      }
    }
    // 图表色压在图表卡片底 surface 上（5 + 2 对）
    for (const lineKey of ['p3', 'p15', 'p50', 'p85', 'p97'] as const) {
      check(scheme, `chart.lines.${lineKey}`, t.chart.lines[lineKey], 'surface', t.surface, TEXT_RATIO);
    }
    check(scheme, 'chart.point', t.chart.point, 'surface', t.surface, TEXT_RATIO);
    check(scheme, 'chart.pointOutOfRange', t.chart.pointOutOfRange, 'surface', t.surface, TEXT_RATIO);
  };

  checkScheme('light', lightTokens, 'bg');
  checkScheme('dark', darkTokens, 'surface');

  // 两个 scheme 各 59 对 = 118 对；若 tokens.ts 新增/删减分组键，配对数会变化，
  // 这里断言计数防止「漏检」静默发生（新增键自动被上面的循环覆盖，但计数锚点
  // 保证有人改结构时必须回来看这份清单）。
  assert.equal(checked, 118, `配对数应为 118（两套各 59），实际 ${checked}`);
  assert.equal(
    failures.length,
    0,
    `以下 ${failures.length} 对配对不达标（token 对 / 实际比值 / 要求值）：\n${failures.join('\n')}`,
  );
});

/**
 * 疫苗页逾期行的图标组合（2026-11-24）：
 * 逾期行左侧 44dp 圆底改为中性色 —— `sunken` 底 + `textSecondary` 图标
 * （原本是 group.health 樱粉 tint + 红系 deep，20 剂全逾期时整页偏红）。
 * 这两个 token 已经在上面 118 对里按 4.5 守卫（textSecondary 压 sunken），
 * 这里单独再断言一次 ≥3.0 的图形门槛：图标是承载「这一行是哪一剂」的图形，
 * 一旦将来有人把 iconColors 换成更浅的组合，这条测试会直接报出比值。
 */
test('疫苗逾期行图标：sunken 底 + textSecondary 图标在两套主题下 ≥ 3.0（图形门槛）', () => {
  for (const [scheme, t] of [
    ['light', lightTokens],
    ['dark', darkTokens],
  ] as const) {
    const ratio = contrastRatio(t.textSecondary, t.sunken);
    assert.ok(
      ratio + 1e-9 >= GRAPHIC_RATIO,
      `${scheme}：textSecondary(${t.textSecondary}) 压在 sunken(${t.sunken}) 上 = ${ratio.toFixed(2)}，要求 ≥ ${GRAPHIC_RATIO}`,
    );
  }
});
