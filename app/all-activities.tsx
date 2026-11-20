/**
 * 全部活动页（M3a，PRD §4.6）：所有启用且未软删的活动类型（23 项）。
 *
 * 这是身高 / 体重 / 头围（以及体温 / 用药 / 疫苗等首页不展示的类型）
 * 唯一的录入入口：每行点击进入对应的录入弹窗（app/record/[typeId]）。
 * 数据来自 listActivityTypes()（默认全量、仅启用、按 sort_order 升序），
 * useFocusEffect 每次聚焦重读（类型列表当前不可改，重读是低成本的一致性保障）。
 */

import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { iconNameFor } from '../src/components/iconMap.ts';
import { getDb } from '../src/db/expoAdapter.ts';
import { listActivityTypes } from '../src/db/queries.ts';
import type { ActivityTypeRow } from '../src/db/types.ts';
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
        <Text style={[styles.title, { color: tokens.textPrimary }]}>全部活动</Text>
        <View style={styles.topBarSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {types.map((t) => {
          const group = groupColor(tokens, t.group_key);
          return (
            <Pressable
              key={t.id}
              testID={`activity-row-${t.id}`}
              onPress={() => router.push(`/record/${t.id}`)}
              style={[styles.row, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
              <View style={[styles.badge, { backgroundColor: group.tint }]}>
                <MaterialCommunityIcons name={iconNameFor(t.icon_key)} size={20} color={group.deep} />
              </View>
              <Text style={[styles.rowName, { color: tokens.textPrimary }]}>{t.name}</Text>
              <Text style={[styles.rowUnit, { color: tokens.textMuted }]}>
                {t.unit === null ? '' : `单位 ${t.unit}`}
              </Text>
              <Text style={[styles.rowChevron, { color: tokens.textMuted }]}>›</Text>
            </Pressable>
          );
        })}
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
    gap: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    gap: spacing.md,
  },
  badge: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowName: {
    flex: 1,
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
  },
  rowUnit: {
    fontSize: fontSize.sm,
  },
  rowChevron: {
    fontSize: fontSize.xl,
  },
});
