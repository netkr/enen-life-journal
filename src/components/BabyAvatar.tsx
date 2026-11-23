/**
 * 宝宝头像（2026-11-24 重绘）：react-native-svg 手写纯几何，扁平 / 简约 / 可爱。
 *
 * - 三种形象共用同一张脸（暖杏色脸型 + 两个深棕小圆眼 + 粉色小腮红 + 小弧线微笑），
 *   只靠发型 / 配饰 / 圆底色区分：男宝 = 一撮翘起的小卷毛 + 浅蓝紫圆底；
 *   女宝 = 两个小揪揪 + 品牌树莓红蝴蝶结 + 柔粉圆底；未设置 = 一小撮胎毛 + 蜜桃圆底。
 * - 深色模式单独一套圆底色（更暗的 tint，见 babyAvatarShapes.ts 的 AVATAR_COLORS），
 *   脸色两套相同，保证在深色头区渐变上依然清楚。
 * - 颜色是插画用色、不承载文字 → **不进 ThemeTokens**、不动 contrast 配对；
 *   全部常量集中在 babyAvatarShapes.ts（几何与配色同一份，PNG 预览也从这里导出）。
 * - 无障碍：外层 View 带 accessibilityLabel（「男宝头像」/「女宝头像」/「宝宝头像」），
 *   SVG 内部图形不进入无障碍树。
 *
 * 尺寸由调用方决定（首页 56dp、档案页性别按钮 32dp），布局高度与传参一致，
 * 首页头区高度因此不变（冒烟 `hero_at_top` 依赖 `home-hero` 的 bounds）。
 */

import { useMemo } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Ellipse, Path } from 'react-native-svg';

import {
  avatarAccessibilityLabel,
  avatarShapes,
  type AvatarGender,
} from './babyAvatarShapes.ts';
import { useTokens } from '../theme/useTokens.ts';

export interface BabyAvatarProps {
  /** 档案里选的性别；null = 未设置 */
  gender: AvatarGender;
  /** 头像边长（dp） */
  size: number;
  /** 需要断言 / 定位时传（如首页 `hero-avatar`） */
  testID?: string;
}

export function BabyAvatar({ gender, size, testID }: BabyAvatarProps) {
  const { scheme } = useTokens();
  const shapes = useMemo(() => avatarShapes(gender, scheme), [gender, scheme]);

  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="image"
      accessibilityLabel={avatarAccessibilityLabel(gender)}
      style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 100 100">
        {shapes.map((s, i) => {
          if (s.kind === 'circle') {
            return (
              <Circle key={i} cx={s.cx} cy={s.cy} r={s.r} fill={s.fill} fillOpacity={s.fillOpacity} />
            );
          }
          if (s.kind === 'ellipse') {
            return (
              <Ellipse
                key={i}
                cx={s.cx}
                cy={s.cy}
                rx={s.rx}
                ry={s.ry}
                fill={s.fill}
                fillOpacity={s.fillOpacity}
              />
            );
          }
          return (
            <Path
              key={i}
              d={s.d}
              fill={s.fill ?? 'none'}
              stroke={s.stroke}
              strokeWidth={s.strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        })}
      </Svg>
    </View>
  );
}
