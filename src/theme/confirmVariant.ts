/**
 * 自绘确认弹窗（src/components/ConfirmDialog.tsx）的按钮配色（2026-11-26）。
 *
 * 动机：恢复备份的二次确认原来是系统 `Alert`（按钮是系统青绿色），和 App 配色
 * 不一致；改用 ConfirmDialog 后需要区分两种语义：
 *  - 'danger'（默认）= 删除类确认，幽灵按钮：透明底 + `danger` 文字 + `danger`
 *    发丝描边，与 2026-11-23 起的删除确认**逐字节一致**（既有调用方不传 variant，
 *    外观与 testID 都不变）；
 *  - 'primary' = 非危险的确认（恢复备份）：**主色填充**按钮（`primary` 底 +
 *    `onPrimary` 文字，与页面上的「立即备份 / 选择备份文件」主按钮同款）。
 *    不用 `danger`：恢复不会删除数据，不是危险操作；也不把 `primary` 当文字色
 *    （tests/themeRoles.test.ts 守卫：小字一律 primaryText）。
 *
 * 纯函数：只依赖 token 表，不引入 React Native / Expo（可被 node:test 直接单测）。
 */

import type { ThemeTokens } from './tokens.ts';

export type ConfirmVariant = 'danger' | 'primary';

export interface ConfirmButtonColors {
  /** 确认按钮底色（danger = 透明，走幽灵按钮） */
  backgroundColor: string;
  /** 确认按钮的发丝描边色 */
  borderColor: string;
  /** 确认按钮的文字色 */
  textColor: string;
}

/** variant → 确认按钮（底色 / 描边 / 文字）色；未知值按默认 'danger' 处理 */
export function confirmButtonColors(
  tokens: ThemeTokens,
  variant: ConfirmVariant = 'danger',
): ConfirmButtonColors {
  if (variant === 'primary') {
    return {
      backgroundColor: tokens.primary,
      borderColor: tokens.primary,
      textColor: tokens.onPrimary,
    };
  }
  return { backgroundColor: 'transparent', borderColor: tokens.danger, textColor: tokens.danger };
}
