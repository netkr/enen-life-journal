/**
 * 首页状态栏遮挡条的判定（2026-11-26 真机/冒烟反馈修复）。
 *
 * 头区（hero 渐变）edge-to-edge 顶到屏幕顶端，滚动后头区下方的内容会钻到
 * 状态栏底下。遮挡条高度 = 系统状态栏 inset，必须在这块内容进入
 * [0, insetTop) 之前就盖上。
 *
 * 内容进入状态栏的条件：滚动量 > 头区高度 − insetTop。
 * 例：头区 450px、状态栏 136px，滚到 320px 时头区底边到 130px，
 * 下方内容（进行中计时条）已进入状态栏；此时必须已盖上。
 * 旧逻辑用的是 `scrollY > heroHeight`（= 要滚到 450px 才盖），
 * 中间这 130px 就是状态栏时间叠在计时条上的 bug。
 *
 * 边界：
 *  - insetTop <= 0（无状态栏 / 尚未解析）：永不盖（没有可遮挡的区域）；
 *  - heroHeight <= 0（onLayout 还没量出来，首页初始值就是 0）：
 *    永不盖，避免一打开就盖住头区顶部（旧逻辑在 scrollY=0 时也不盖）；
 *  - 恰好 scrollY === heroHeight - insetTop：不盖（严格大于才盖，
 *    与旧逻辑的严格大于保持一致）。
 *
 * 纯逻辑：不引入 RN / Expo（tests/purity.test.ts 守卫）。
 */
export function shouldCoverStatusBar(
  scrollY: number,
  heroHeight: number,
  insetTop: number,
): boolean {
  if (!(insetTop > 0)) return false;
  if (!(heroHeight > 0)) return false;
  return scrollY > heroHeight - insetTop;
}
