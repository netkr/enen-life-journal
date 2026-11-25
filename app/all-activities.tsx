/**
 * 全部活动页（M3a，PRD §4.6）：所有启用且未软删的活动类型（23 项）。
 *
 * 这是身高 / 体重 / 头围（以及体温 / 用药 / 疫苗等首页不展示的类型）
 * 唯一的录入入口：每块点击进入对应的录入弹窗（app/record/[typeId]）。
 * 数据来自 listActivityTypes()（默认全量、仅启用、按 sort_order 升序），
 * useFocusEffect 每次聚焦重读（类型列表当前不可改，重读是低成本的一致性保障）。
 *
 * 2026-11-22 改版第二轮：按 group_key 分组（复用 src/logic/groups.ts 的组名映射
 * 与组顺序），每组上方 13px textSecondary 小标题，组内改成 2 列网格方块：
 * 44dp 分类色圆底图标 + 活动名称（16px semibold）+ 单位小字，每块最小高度 88dp、
 * 圆角 radius.xl、surface 底 + 发丝边框。整块都是点击热区（testID 仍在块上，
 * 冒烟 scroll_until_visible activity-row-weight → 点块中心）。
 */

import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { iconNameFor } from '../src/components/iconMap.ts';
import { getDb } from '../src/db/expoAdapter.ts';
import { listActivityTypes } from '../src/db/queries.ts';
import type { ActivityTypeRow } from '../src/db/types.ts';
import { groupHomeTypes } from '../src/logic/groups.ts';
import { fontSize, fontWeight, groupColor, radius, spacing } from '../src/theme/tokens.ts';
import { useTokens } from '../src/theme/useTokens.ts';

export default function AllActivitiesScreen() {
  const { tokens } = useTokens();
  const insets = useSafeAreaInsets();
  // 根布局保证进入任何路由前 DB 已初始化；首帧同步读一次，聚焦时重读
  const [types, setTypes] = useState<ActivityTypeRow[]>(() => {
    try {
      return listActivityTypes(getDb());
    } catch {
      return [];
    }
  });

  useFocusEffect(
    useCallback(() => {
      try {
        setTypes(listActivityTypes(getDb()));
      } catch {
        // 读取失败保留现有列表（首帧已兜底为空数组），错误由根布局的全局 error 呈现
      }
    }, []),
  );

  // 分组复用首页卡片流的同一套逻辑（组名映射 + 组顺序 = 组内最小 sort_order）
  const groups = useMemo(() => groupHomeTypes(types), [types]);

  const goBack = () => {
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  return (
    <View
      testID="all-activities-screen"
      style={[styles.container, { backgroundColor: tokens.bg, paddingTop: insets.top + spacing.md }]}>
      <View style={styles.topBar}>
        <Pressable testID="all-activities-back" onPress={goBack} hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}>
          <Text style={[styles.backText, { color: tokens.primaryText }]}>‹ 返回</Text>
        </Pressable>
        <Text style={[styles.title, { color: tokens.textPrimary }]}>更多记录项目</Text>
        <View style={styles.topBarSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {groups.map((group) => (
          <View key={group.groupKey}>
            <Text style={[styles.groupTitle, { color: tokens.textSecondary }]}>{group.label}</Text>
            <View style={styles.grid}>
              {group.types.map((t) => {
                const g = groupColor(tokens, t.group_key);
                return (
                  <Pressable
                    key={t.id}
                    testID={`activity-row-${t.id}`}
                    onPress={() => router.push(`/record/${t.id}`)}
                    style={[styles.tile, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
                    <View style={[styles.badge, { backgroundColor: g.tint }]}>
                      <MaterialCommunityIcons name={iconNameFor(t.icon_key)} size={24} color={g.deep} />
                    </View>
                    <Text numberOfLines={1} style={[styles.tileName, { color: tokens.textPrimary }]}>
                      {t.name}
                    </Text>
                    {t.unit !== null && (
                      <Text numberOfLines={1} style={[styles.tileUnit, { color: tokens.textSecondary }]}>
                        单位 {t.unit}
                      </Text>
                    )}
                    {/* 右上角小按钮：进入该项目的记录列表（点方块本身仍是新增记录，
                        冒烟测试 [11c] 依赖这一点）。热区 44×44dp。 */}
                    <Pressable
                      testID={`activity-list-${t.id}`}
                      onPress={() => router.push(`/records/${t.id}`)}
                      accessibilityLabel={`${t.name}的记录列表`}
                      style={styles.listBtn}>
                      <MaterialCommunityIcons name="format-list-bulleted" size={20} color={g.deep} />
                    </Pressable>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  backText: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
    minWidth: 64,
  },
  title: {
    flex: 1,
    textAlign: 'center',
    fontSize: fontSize.xl,
    fontWeight: fontWeight.bold,
  },
  topBarSpacer: {
    minWidth: 64,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  groupTitle: {
    fontSize: fontSize.sm,
    marginTop: spacing.md,
    marginBottom: spacing.xs,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: spacing.sm,
  },
  tile: {
    // 2 列方块：每块 48% 宽（space-between 留出中间缝），最后一块单数时不拉伸
    width: '48%',
    minHeight: 88,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
    gap: spacing.xs,
  },
  badge: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileName: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
  },
  tileUnit: {
    fontSize: fontSize.xs,
  },
  listBtn: {
    // 方块右上角的「记录列表」按钮：视觉 44×44dp（满足 DESIGN.md §4 的热区下限）
    position: 'absolute',
    top: 0,
    right: 0,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
