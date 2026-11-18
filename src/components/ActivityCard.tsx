/**
 * 首页活动卡片（M2b-2）。
 *
 * 布局（PRD §4.3）：左分组色圆底图标；中间主行「上次距今（关键值）」+
 * 副行「今天 / 最近24小时」两个口径（今天 = 本地自然日；近24小时 = 滑动窗口，
 * 两者必须分开标注）；右侧圆形 + 打开录入弹窗；duration 类型另有开始计时按钮，
 * 已有进行中记录时弹确认（Alert 两选一），绝不静默产生第二条进行中。
 *
 * 文案纯函数（formatSince / formatDurationText / lastValueText / statTexts）
 * 抽到 src/logic/format.ts：可用 node:test 直接单测，且受纯度守卫约束。
 */

import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { iconNameFor } from './iconMap.ts';
import { useAppStore } from '../store/useAppStore.ts';
import {
  fontSize,
  fontWeight,
  groupColor,
  radius,
  spacing,
} from '../theme/tokens.ts';
import { useTokens } from '../theme/useTokens.ts';
import type { ActivityTypeRow } from '../db/types.ts';
import type { TypeSummary } from '../db/queries.ts';
import {
  formatSince,
  formatDurationText,
  lastValueText,
  statTexts,
} from '../logic/format.ts';

export function ActivityCard({
  type,
  summary,
}: {
  type: ActivityTypeRow;
  summary: TypeSummary | null;
}) {
  const { tokens } = useTokens();
  const group = groupColor(tokens, type.group_key);
  const startTiming = useAppStore((s) => s.startTiming);
  const stopOngoing = useAppStore((s) => s.stopOngoing);

  const nowMs = Date.now();
  const last = summary?.lastRecord ?? null;
  const lastValue = lastValueText(type, last);
  const lastText =
    last === null
      ? '暂无记录'
      : `${formatSince(last.started_at, nowMs)}${lastValue === '' ? '' : `（${lastValue}）`}`;
  const stats = statTexts(type, summary);

  const onStartPress = () => {
    if (startTiming(type.id)) return;
    // 已有进行中记录：弹确认让用户先抉择，不静默产生第二条
    Alert.alert('已有进行中记录', '先结束上一条？', [
      { text: '取消', style: 'cancel' },
      {
        text: '先结束上一条',
        onPress: () => {
          stopOngoing();
          startTiming(type.id);
        },
      },
    ]);
  };

  return (
    <View
      testID={`card-${type.id}`}
      style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
      <View style={[styles.badge, { backgroundColor: group.tint }]}>
        <MaterialCommunityIcons name={iconNameFor(type.icon_key)} size={18} color={group.deep} />
      </View>

      <View style={styles.middle}>
        <Text
          testID={`card-${type.id}-last`}
          numberOfLines={1}
          style={[styles.last, { color: tokens.textPrimary }]}>
          {lastText}
        </Text>
        <View style={styles.statsRow}>
          <Text testID={`card-${type.id}-today`} style={[styles.stat, { color: tokens.textSecondary }]}>
            {stats.today}
          </Text>
          <Text style={[styles.statDot, { color: tokens.textMuted }]}>·</Text>
          <Text testID={`card-${type.id}-24h`} style={[styles.stat, { color: tokens.textSecondary }]}>
            {stats.last24h}
          </Text>
        </View>
      </View>

      {type.metric_kind === 'duration' && (
        <Pressable
          testID={`card-${type.id}-start`}
          onPress={onStartPress}
          hitSlop={5}
          style={[styles.roundBtn, { backgroundColor: group.tint }]}>
          <MaterialCommunityIcons name="play" size={18} color={group.deep} />
        </Pressable>
      )}
      <Pressable
        testID={`card-${type.id}-add`}
        onPress={() => router.push(`/record/${type.id}`)}
        hitSlop={5}
        style={[styles.roundBtn, { backgroundColor: tokens.primary }]}>
        <MaterialCommunityIcons name="plus" size={20} color={tokens.onPrimary} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    // 紧凑竖排：依据 PRD §4.2 —— 首页要保持短、高频项一眼可见，避免退化成对标产品那种
    // 「一半是暂无记录」的长列表。卡片信息按「上次距今 / 今天 / 最近24小时」三档收敛为两行。
    paddingVertical: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    gap: spacing.md,
  },
  badge: {
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  middle: {
    flex: 1,
    gap: 1,
  },
  last: {
    fontSize: fontSize.md,
    lineHeight: 18,
    fontWeight: fontWeight.semibold,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  stat: {
    fontSize: fontSize.sm,
    lineHeight: 15,
  },
  statDot: {
    fontSize: fontSize.sm,
    lineHeight: 15,
  },
  roundBtn: {
    // 视觉 34dp + hitSlop 5 → 有效触控区 44dp，满足 PRD §10（触控目标 ≥44dp）；
    // 两个相邻按钮圆心间距 34 + 12(gap) = 46dp > 44dp，触控区不会重叠。
    width: 34,
    height: 34,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
