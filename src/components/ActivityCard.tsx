/**
 * 首页活动卡片（M2b-2；2026-11-22 首页改版：补活动名称 + 分组色按钮）。
 *
 * 布局（PRD §4.3）：左分组色圆底图标（44dp / 图标 24px）；中间三行：
 * 1) 活动名称（16px semibold，可用性缺陷修复：原来卡片没有名字，只能靠图标辨认）；
 * 2) 上次距今 + 关键值（没有记录时「还没有记录，点 + 开始」，用 textMuted 弱化）；
 * 3) 今天 / 最近24小时两个口径（今天 = 本地自然日；近24小时 = 滑动窗口，
 *    两者必须分开标注）；**从来没有记录（last === null）时这一行不渲染**——
 *    第二行已经是「还没有记录，点 + 开始」，再显示两个 0 只是重复信息
 *    （纯函数 showStatsRow，见 src/logic/format.ts）。
 * 右侧按钮：duration 类型有开始计时、所有类型有 +，都用分组色浅底（group.tint）
 * + 分组深色图标（group.deep），不再用实心 primary；视觉 40dp + hitSlop 4 →
 * 有效 48dp，两按钮间距 12dp 使触控区不重叠。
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
  showStatsRow,
  statTexts,
} from '../logic/format.ts';

/** 没有记录时的副行文案（弱化色，见下方 lastEmpty 样式） */
export const EMPTY_LAST_TEXT = '还没有记录，点 + 开始';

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
  const isEmpty = last === null;
  const lastValue = lastValueText(type, last);
  const lastText = isEmpty
    ? EMPTY_LAST_TEXT
    : `${formatSince(last.started_at, nowMs)}${lastValue === '' ? '' : `（${lastValue}）`}`;
  const stats = statTexts(type, summary);
  // 从来没有记录时第二行已经是「还没有记录，点 + 开始」，第三行的
  // 「今天 0 次 · 最近24小时 0 次」是重复信息 → 整行不渲染（纯函数 showStatsRow）。
  const withStats = showStatsRow(last);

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
      {/* 卡片主体（图标 + 名称 + 副行）点击进入该项目的记录列表：
          修改 / 删除历史记录的入口从「全部记录 → 展开某天 → 点某条」缩短到 1 步。
          右侧 + / 开始计时按钮不在这个 Pressable 内（testID 全部保持不变）。 */}
      <Pressable
        testID={`card-${type.id}-open`}
        onPress={() => router.push(`/records/${type.id}`)}
        accessibilityLabel={`查看${type.name}的记录`}
        style={styles.openArea}>
        <View
          style={[
            styles.badge,
            { backgroundColor: group.tint },
            // 没有记录时图标圆底整体降透明度，视觉上弱化（不影响任何文字对比度）
            isEmpty && styles.badgeEmpty,
          ]}>
          <MaterialCommunityIcons name={iconNameFor(type.icon_key)} size={24} color={group.deep} />
        </View>

        <View style={styles.middle}>
          <Text
            numberOfLines={1}
            style={[styles.name, { color: tokens.textPrimary }]}>
            {type.name}
          </Text>
          <Text
            testID={`card-${type.id}-last`}
            numberOfLines={1}
            style={[styles.last, { color: isEmpty ? tokens.textMuted : tokens.textSecondary }]}>
            {lastText}
          </Text>
          {withStats && (
            <View style={styles.statsRow}>
              <Text testID={`card-${type.id}-today`} style={[styles.stat, { color: tokens.textSecondary }]}>
                {stats.today}
              </Text>
              <Text style={[styles.statDot, { color: tokens.textMuted }]}>·</Text>
              <Text testID={`card-${type.id}-24h`} style={[styles.stat, { color: tokens.textSecondary }]}>
                {stats.last24h}
              </Text>
            </View>
          )}
        </View>
      </Pressable>

      <View style={styles.btnRow}>
        {type.metric_kind === 'duration' && (
          <Pressable
            testID={`card-${type.id}-start`}
            onPress={onStartPress}
            hitSlop={4}
            accessibilityLabel={`开始计时：${type.name}`}
            style={[styles.roundBtn, { backgroundColor: group.tint }]}>
            <MaterialCommunityIcons name="play" size={20} color={group.deep} />
          </Pressable>
        )}
        <Pressable
          testID={`card-${type.id}-add`}
          onPress={() => router.push(`/record/${type.id}`)}
          hitSlop={4}
          accessibilityLabel={`记录${type.name}`}
          style={[styles.roundBtn, { backgroundColor: group.tint }]}>
          <MaterialCommunityIcons name="plus" size={20} color={group.deep} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    // 2026-11-22：圆角 lg(16) → xl(20)，配合柔和马卡龙配色
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    // 三行信息（名称 / 上次 / 今天·24小时）：依据 PRD §4.2 —— 首页要保持短、
    // 高频项一眼可见，避免退化成对标产品那种「一半是暂无记录」的长列表。
    paddingVertical: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    gap: spacing.md,
  },
  badge: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  openArea: {
    // 卡片主体（图标 + 文字三行）是独立热区：点它进记录列表，
    // 右侧 + / 开始计时按钮在这个 Pressable 之外，互不重叠。
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  badgeEmpty: {
    opacity: 0.55,
  },
  middle: {
    flex: 1,
    gap: 2,
  },
  name: {
    fontSize: fontSize.lg,
    lineHeight: 21,
    fontWeight: fontWeight.semibold,
  },
  last: {
    fontSize: fontSize.sm,
    lineHeight: 17,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  stat: {
    fontSize: fontSize.xs,
    lineHeight: 15,
  },
  statDot: {
    fontSize: fontSize.xs,
    lineHeight: 15,
  },
  btnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    // 两按钮间距 12dp：视觉 40 + 12 = 圆心距 52dp > 有效触控 48dp，热区不重叠
    gap: spacing.md,
  },
  roundBtn: {
    // 视觉 40dp + hitSlop 4 → 有效触控区 48dp，满足 PRD §10（触控目标 ≥44dp）
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
