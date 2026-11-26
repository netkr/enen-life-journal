/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { confirmButtonColors } from '../src/theme/confirmVariant.ts';
import { darkTokens, lightTokens } from '../src/theme/tokens.ts';

/**
 * 确认弹窗 variant 配色守卫（2026-11-26）。
 *
 * 背景：恢复备份的确认框从系统 Alert 换成自绘 ConfirmDialog，但恢复不会删除数据，
 * 不是危险操作，不能用红色。ConfirmDialog 新增可选 variant：默认 'danger'
 * （既有删除确认的外观与 testID 必须完全不变），'primary' 给恢复确认用。
 *
 * 断言逐项对 token 取等（不抄色值）：
 *  - danger：透明底 + 描边与文字都 == tokens.danger（与改版前一致）；
 *  - primary：主色填充按钮——底与描边 == tokens.primary，文字 == tokens.onPrimary
 *    （与页面「立即备份」主按钮同款）。**绝不能**退化成 danger 红，也不能把
 *    primary 当文字色（小字对比度不足，tests/themeRoles.test.ts 同一规则）；
 *  - 两套主题都要成立（深色下同样不能退化成 danger）。
 */

for (const [name, tokens] of [
  ['light', lightTokens],
  ['dark', darkTokens],
] as const) {
  test(`确认弹窗配色（${name}）：默认 danger 与既有删除确认完全一致`, () => {
    // 不传 variant 与显式 'danger' 必须给出同一结果（默认值守卫）
    assert.deepEqual(confirmButtonColors(tokens), {
      backgroundColor: 'transparent',
      borderColor: tokens.danger,
      textColor: tokens.danger,
    });
    assert.deepEqual(confirmButtonColors(tokens, 'danger'), {
      backgroundColor: 'transparent',
      borderColor: tokens.danger,
      textColor: tokens.danger,
    });
  });

  test(`确认弹窗配色（${name}）：primary 用主色填充 + onPrimary 文字，不用 danger / primary 文字`, () => {
    const colors = confirmButtonColors(tokens, 'primary');
    assert.equal(colors.backgroundColor, tokens.primary);
    assert.equal(colors.borderColor, tokens.primary);
    assert.equal(colors.textColor, tokens.onPrimary);
    // 负例方向：恢复不是危险操作，不能退化成红色；文字也不能用 primary
    assert.notEqual(colors.textColor, tokens.danger);
    assert.notEqual(colors.textColor, tokens.primary);
    assert.notEqual(colors.borderColor, tokens.danger);
    assert.notEqual(colors.backgroundColor, tokens.danger);
  });
}
