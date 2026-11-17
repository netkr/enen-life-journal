/**
 * 语义 iconKey（seed.ts 约定）→ MaterialCommunityIcons 图标名的映射。
 *
 * iconKey 是本仓库的语义键，不是图标库的名字；未知 / 空的 iconKey 回退到
 * dots-horizontal，不抛错。图标名拼写错误会被 tsc 的字形表联合类型拦下。
 */

import type { ComponentProps } from 'react';
import { MaterialCommunityIcons } from '@expo/vector-icons';

type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

const ICON_BY_KEY: Readonly<Record<string, IconName>> = {
  sleep: 'sleep',
  breastfeed: 'heart-outline',
  bottle: 'baby-bottle-outline',
  pump: 'water-pump',
  solid_food: 'food-apple',
  water: 'water',
  pee: 'water-outline',
  diaper: 'tshirt-crew-outline',
  stool: 'emoticon-poop',
  supplement: 'pill',
  bath: 'shower',
  temperature: 'thermometer',
  medication: 'medication',
  vaccine: 'needle',
  symptom: 'stethoscope',
  height: 'ruler',
  weight: 'scale-bathroom',
  head_circumference: 'face-man-outline',
};

/** iconKey → 图标名；未知 / 空值回退 dots-horizontal */
export function iconNameFor(iconKey: string | null): IconName {
  if (iconKey !== null && iconKey in ICON_BY_KEY) return ICON_BY_KEY[iconKey];
  return 'dots-horizontal';
}
