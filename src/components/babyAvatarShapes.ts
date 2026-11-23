/**
 * 首页 / 档案页宝宝头像的纯几何与配色（2026-11-24：重绘男宝 / 女宝 / 未设置）。
 *
 * 动机：首页头区原来是 `MaterialCommunityIcons baby-face-outline` 放在灰圆底里，
 * 用户原话「实在太丑」。改成自绘的扁平小头像：三种形象共用同一张脸（圆润脸型、
 * 两个深棕小圆眼、粉色小腮红、小弧线微笑），只靠**发型 / 配饰 / 圆底色**区分：
 *  - 男宝：头顶一撮翘起的小卷毛（深棕），圆底浅蓝紫；
 *  - 女宝：头顶两个小揪揪 + 品牌树莓红蝴蝶结（#C33F58），圆底柔粉；
 *  - 未设置：只有一小撮胎毛，圆底蜜桃色。
 * 深色模式单独一套圆底色（更暗的 tint）；脸的颜色两套相同（在深色头区上依然清楚）。
 *
 * 为什么单独一个模块：**颜色常量集中在一处**、几何用同一份数据描述，
 * 组件 `BabyAvatar.tsx`（react-native-svg）与 256px PNG 预览
 * （用 macOS sips 离线渲染，见 docs/DESIGN.md §6.11）都从本文件导出，
 * 不会出现「预览和 App 长得不一样」的两份几何。
 *
 * 颜色不进 `ThemeTokens`：头像色是插画用色、不承载文字，不需要也不应该进
 * contrast.test.ts 的对比度配对（tests/contrast.test.ts 的配对数因此不变）。
 * 禁止渐变 / 阴影 / 高光 / 粗描边：所有元素都是单色实心 / 单笔触图形，
 * 唯一的「半透明」是腮红的 fillOpacity（不是渐变）。
 */

export type AvatarGender = 'boy' | 'girl' | null;
export type AvatarScheme = 'light' | 'dark';

/** 头像插画配色（不承载文字，不进 tokens） */
export interface AvatarColors {
  /** 圆底（三种性别各一色） */
  ring: { boy: string; girl: string; none: string };
  /** 脸：暖杏色（浅 / 深色模式相同） */
  face: string;
  /** 眼睛与嘴（深棕） */
  ink: string;
  /** 腮红（半透明椭圆） */
  cheek: string;
  cheekOpacity: number;
  /** 头发（深棕） */
  hair: string;
  /** 蝴蝶结（品牌树莓红，与 tokens.primary 同色相） */
  bow: string;
}

/** 浅色：圆底是各自 tint；深色：圆底是更暗的 tint（脸与头发两套相同） */
export const AVATAR_COLORS: Record<AvatarScheme, AvatarColors> = {
  light: {
    ring: { boy: '#DCE4FB', girl: '#F7BFCB', none: '#FFD3B0' },
    face: '#FFE1D2',
    ink: '#4A342C',
    cheek: '#F2808F',
    cheekOpacity: 0.45,
    hair: '#6B4A38',
    bow: '#C33F58',
  },
  dark: {
    ring: { boy: '#333C63', girl: '#5A3240', none: '#5A4331' },
    face: '#FFE1D2',
    ink: '#4A342C',
    cheek: '#F2808F',
    cheekOpacity: 0.45,
    hair: '#6B4A38',
    bow: '#C33F58',
  },
};

/**
 * 图形描述（viewBox 0 0 100 100）：
 * 只允许 circle / ellipse / path 三种，且没有 transform、没有渐变引用——
 * 组件与 PNG 预览都能一一对应地渲染出来。
 */
export type AvatarShape =
  | { kind: 'circle'; cx: number; cy: number; r: number; fill: string; fillOpacity?: number }
  | {
      kind: 'ellipse';
      cx: number;
      cy: number;
      rx: number;
      ry: number;
      fill: string;
      fillOpacity?: number;
    }
  | {
      kind: 'path';
      d: string;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
    };

/** 脸的位置（三种性别完全相同） */
const FACE = { cx: 50, cy: 54, rx: 27, ry: 26 };

/** 共用的一张脸：脸型 → 腮红 → 眼睛 → 微笑 */
function faceShapes(c: AvatarColors): AvatarShape[] {
  return [
    { kind: 'ellipse', ...FACE, fill: c.face },
    // 腮红：两个半透明椭圆（不是渐变）
    { kind: 'ellipse', cx: 34, cy: 62, rx: 6, ry: 3.8, fill: c.cheek, fillOpacity: c.cheekOpacity },
    { kind: 'ellipse', cx: 66, cy: 62, rx: 6, ry: 3.8, fill: c.cheek, fillOpacity: c.cheekOpacity },
    // 眼睛：两个深棕小圆点
    { kind: 'circle', cx: 41, cy: 53, r: 3.4, fill: c.ink },
    { kind: 'circle', cx: 59, cy: 53, r: 3.4, fill: c.ink },
    // 微笑：一条小弧线
    { kind: 'path', d: 'M 44.5 62 Q 50 67.5 55.5 62', fill: 'none', stroke: c.ink, strokeWidth: 2.6 },
  ];
}

/** 男宝：头顶一撮翘起的小卷毛 */
function boyHair(c: AvatarColors): AvatarShape[] {
  return [
    {
      kind: 'path',
      d: 'M 49.5 31 C 43 29 40.5 21.5 45.5 17.5 C 50.5 13.5 57 16.5 56 21.5 C 55.5 24.5 52 25 51 23',
      fill: 'none',
      stroke: c.hair,
      strokeWidth: 3.8,
    },
  ];
}

/** 女宝：头顶两个小揪揪（画在脸之前 = 后层，被脸沿压住下半，露在头顶两侧） */
function girlBuns(c: AvatarColors): AvatarShape[] {
  return [
    { kind: 'circle', cx: 31, cy: 30.5, r: 7.5, fill: c.hair },
    { kind: 'circle', cx: 69, cy: 30.5, r: 7.5, fill: c.hair },
  ];
}

/** 女宝：品牌树莓红蝴蝶结（画在最后 = 最上层） */
function girlBow(c: AvatarColors): AvatarShape[] {
  return [
    {
      kind: 'path',
      d: 'M 48.5 22.5 C 45 17.5 39.5 15.5 36.5 18 C 33.5 20.5 33.5 25 36.5 27 C 39.5 29.5 45 27.5 48.5 22.5 Z',
      fill: c.bow,
    },
    {
      kind: 'path',
      d: 'M 51.5 22.5 C 55 17.5 60.5 15.5 63.5 18 C 66.5 20.5 66.5 25 63.5 27 C 60.5 29.5 55 27.5 51.5 22.5 Z',
      fill: c.bow,
    },
    { kind: 'circle', cx: 50, cy: 22.5, r: 3.1, fill: c.bow },
  ];
}

/** 未设置：只有一小撮胎毛（一个小的发旋，比男宝的卷毛小一圈、不翘那么高） */
function noneHair(c: AvatarColors): AvatarShape[] {
  return [
    { kind: 'path', d: 'M 50.5 30.5 C 47 29.5 46 25.5 48.8 23.8 C 50.8 22.6 52.6 24.2 51.4 25.6', fill: 'none', stroke: c.hair, strokeWidth: 3.1 },
  ];
}

/** 完整图形列表（绘制顺序 = 数组顺序：圆底 → 后层头发 → 脸 → 前层头发 / 配饰） */
export function avatarShapes(gender: AvatarGender, scheme: AvatarScheme): AvatarShape[] {
  const c = AVATAR_COLORS[scheme];
  const ring = gender === 'boy' ? c.ring.boy : gender === 'girl' ? c.ring.girl : c.ring.none;

  if (gender === 'girl') {
    return [
      { kind: 'circle', cx: 50, cy: 50, r: 50, fill: ring },
      ...girlBuns(c),
      ...faceShapes(c),
      ...girlBow(c),
    ];
  }
  // 男宝的卷毛与未设置的胎毛都画在脸之后（压在脸的上沿，像真的长在头顶）
  return [
    { kind: 'circle', cx: 50, cy: 50, r: 50, fill: ring },
    ...faceShapes(c),
    ...(gender === 'boy' ? boyHair(c) : noneHair(c)),
  ];
}

/** 无障碍文案：「男宝头像」/「女宝头像」/「宝宝头像」 */
export function avatarAccessibilityLabel(gender: AvatarGender): string {
  if (gender === 'boy') return '男宝头像';
  if (gender === 'girl') return '女宝头像';
  return '宝宝头像';
}
