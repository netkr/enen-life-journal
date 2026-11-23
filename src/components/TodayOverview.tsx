/**
 * 今日概览卡（2026-11-22 首页改版；2026-11-23 项目管理：项目被删除时隐藏对应栏）。
 *
 * 一张 surface 卡，按「还在的项目」分栏：分类色小圆图标 + 大号数字 + 小标签。
 * 口径见 src/logic/overview.ts（纯逻辑 + 单测）：
 *  - 奶量 = 今天 formula + breastmilk_bottle 的 ml 合计（不含 water / pump / 亲喂）
 *  - 睡眠 = 今天睡眠时长（跨零点只算今天那段；进行中算到当前时刻）
 *  - 换尿布 = 今天 diaper 的条数
 *
 * 某一栏对应的项目全部被删除时隐藏该栏（visibleOverviewColumns），
 * 剩下的栏 flex:1 平分宽度；一栏都不剩时整卡不渲染。
 *
 * 数值刷新时机与现有 summaries 一致（store.refresh()），不做每秒刷新。
 */

import { MaterialCommunityIcons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';

import { iconNameFor } from './iconMap.ts';
import { fmtNum } from '../logic/format.ts';
import {
  formatSleepText,
  visibleOverviewColumns,
  type OverviewColumn,
} from '../logic/overview.ts';
import { useAppStore } from '../store/useAppStore.ts';
import { fontSize, fontWeight, groupColor, radius, spacing } from '../theme/tokens.ts';
import { useTokens } from '../theme/useTokens.ts';

export function TodayOverview() {
  const { tokens } = useTokens();
  const overview = useAppStore((s) => s.overview);
  const liveTypeIds = useAppStore((s) => s.liveTypeIds);

  const columns = visibleOverviewColumns(liveTypeIds);
  if (columns.length === 0) return null;

  const content: Record<
    OverviewColumn,
    { iconKey: string; groupKey: string; testID: string; value: string; label: string }
  > = {
    milk: {
      iconKey: 'bottle',
      groupKey: 'feeding',
      testID: 'overview-milk',
      value: `${fmtNum(overview.milkMl)} ml`,
      label: '奶量',
    },
    sleep: {
      iconKey: 'sleep',
      groupKey: 'sleep',
      testID: 'overview-sleep',
      value: formatSleepText(overview.sleepMs),
      label: '睡眠',
    },
    diaper: {
      iconKey: 'diaper',
      groupKey: 'diaper',
      testID: 'overview-diaper',
      value: `${overview.diaperCount} 次`,
      label: '换尿布',
    },
  };

  return (
    <View
      testID="home-overview"
      style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
      {columns.map((key, i) => {
        const item = content[key];
        const group = groupColor(tokens, item.groupKey);
        return (
          <View key={key} style={styles.itemWrap}>
            {i > 0 && <View style={[styles.divider, { backgroundColor: tokens.border }]} />}
            <View style={styles.column}>
              <View style={[styles.iconCircle, { backgroundColor: group.tint }]}>
                <MaterialCommunityIcons name={iconNameFor(item.iconKey)} size={20} color={group.deep} />
              </View>
              <Text testID={item.testID} style={[styles.value, { color: tokens.textPrimary }]}>
                {item.value}
              </Text>
              <Text style={[styles.label, { color: tokens.textSecondary }]}>{item.label}</Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'stretch',
    marginHorizontal: spacing.lg,
    marginTop: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
  },
  itemWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  column: {
    flex: 1,
    alignItems: 'center',
    gap: spacing.xs,
  },
  divider: {
    width: StyleSheet.hairlineWidth,
    marginVertical: spacing.xs,
  },
  iconCircle: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  value: {
    fontSize: fontSize.xxl,
    fontWeight: fontWeight.semibold,
    fontVariant: ['tabular-nums'],
  },
  label: {
    fontSize: fontSize.xs,
  },
});
