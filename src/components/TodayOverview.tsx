/**
 * 今日概览卡（2026-11-22 首页改版）：首页头区 / 进行中计时条下方、卡片流上方。
 *
 * 一张 surface 卡，三等分：分类色小圆图标 + 大号数字 + 小标签。
 * 口径见 src/logic/overview.ts（纯逻辑 + 单测）：
 *  - 奶量 = 今天 formula + breastmilk_bottle 的 ml 合计（不含 water / pump / 亲喂）
 *  - 睡眠 = 今天睡眠时长（跨零点只算今天那段；进行中算到当前时刻）
 *  - 换尿布 = 今天 diaper 的条数
 *
 * 数值刷新时机与现有 summaries 一致（store.refresh()），不做每秒刷新。
 */

import { MaterialCommunityIcons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';

import { iconNameFor } from './iconMap.ts';
import { fmtNum } from '../logic/format.ts';
import { formatSleepText } from '../logic/overview.ts';
import { useAppStore } from '../store/useAppStore.ts';
import { fontSize, fontWeight, groupColor, radius, spacing } from '../theme/tokens.ts';
import { useTokens } from '../theme/useTokens.ts';

export function TodayOverview() {
  const { tokens } = useTokens();
  const overview = useAppStore((s) => s.overview);

  const feeding = groupColor(tokens, 'feeding');
  const sleep = groupColor(tokens, 'sleep');
  const diaper = groupColor(tokens, 'diaper');

  return (
    <View
      testID="home-overview"
      style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
      <View style={styles.column}>
        <View style={[styles.iconCircle, { backgroundColor: feeding.tint }]}>
          <MaterialCommunityIcons name={iconNameFor('bottle')} size={20} color={feeding.deep} />
        </View>
        <Text testID="overview-milk" style={[styles.value, { color: tokens.textPrimary }]}>
          {`${fmtNum(overview.milkMl)} ml`}
        </Text>
        <Text style={[styles.label, { color: tokens.textSecondary }]}>奶量</Text>
      </View>

      <View style={[styles.divider, { backgroundColor: tokens.border }]} />

      <View style={styles.column}>
        <View style={[styles.iconCircle, { backgroundColor: sleep.tint }]}>
          <MaterialCommunityIcons name={iconNameFor('sleep')} size={20} color={sleep.deep} />
        </View>
        <Text testID="overview-sleep" style={[styles.value, { color: tokens.textPrimary }]}>
          {formatSleepText(overview.sleepMs)}
        </Text>
        <Text style={[styles.label, { color: tokens.textSecondary }]}>睡眠</Text>
      </View>

      <View style={[styles.divider, { backgroundColor: tokens.border }]} />

      <View style={styles.column}>
        <View style={[styles.iconCircle, { backgroundColor: diaper.tint }]}>
          <MaterialCommunityIcons name={iconNameFor('diaper')} size={20} color={diaper.deep} />
        </View>
        <Text testID="overview-diaper" style={[styles.value, { color: tokens.textPrimary }]}>
          {`${overview.diaperCount} 次`}
        </Text>
        <Text style={[styles.label, { color: tokens.textSecondary }]}>换尿布</Text>
      </View>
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
