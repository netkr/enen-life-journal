/**
 * 进行中计时条（M2b-2）：仅有进行中记录时显示在首页头区下方、卡片流上方。
 * 时长 = now - started_at 实时计算（PRD §6：不跑后台任务），每秒重渲染一次。
 */

import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useColorScheme } from 'react-native';

import { iconNameFor } from './iconMap.ts';
import { useAppStore } from '../store/useAppStore.ts';
import {
  fontSize,
  fontWeight,
  getTokens,
  groupColor,
  radius,
  spacing,
} from '../theme/tokens.ts';

/** 毫秒 → HH:MM:SS（小时不封顶，跨天计时也不回绕） */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

export function OngoingBar() {
  const tokens = getTokens(useColorScheme());
  const ongoing = useAppStore((s) => s.ongoing);
  const homeTypes = useAppStore((s) => s.homeTypes);
  const stopOngoing = useAppStore((s) => s.stopOngoing);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // 每秒重算 now - started_at；ongoing 变化（开始 / 结束）时立刻对齐一次
  useEffect(() => {
    if (ongoing === null) return undefined;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ongoing]);

  if (ongoing === null) return null;

  const type = homeTypes.find((t) => t.id === ongoing.type_id) ?? null;
  const group = groupColor(tokens, type?.group_key ?? 'sleep');
  const elapsed = formatElapsed(nowMs - ongoing.started_at);

  return (
    <View
      testID="ongoing-bar"
      style={[styles.bar, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
      <View style={[styles.badge, { backgroundColor: group.tint }]}>
        <MaterialCommunityIcons name={iconNameFor(type?.icon_key ?? null)} size={18} color={group.deep} />
      </View>
      <Text numberOfLines={1} style={[styles.name, { color: tokens.textPrimary }]}>
        {type === null ? '记录' : type.name} · 进行中
      </Text>
      <Text testID="ongoing-elapsed" style={[styles.elapsed, { color: tokens.primary }]}>
        {elapsed}
      </Text>
      <Pressable
        testID="ongoing-stop"
        onPress={stopOngoing}
        style={[styles.stopBtn, { backgroundColor: tokens.primary }]}>
        <Text style={[styles.stopText, { color: tokens.onPrimary }]}>结束</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: spacing.lg,
    marginTop: spacing.lg,
    paddingVertical: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    gap: spacing.sm,
  },
  badge: {
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: {
    flex: 1,
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
  elapsed: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.bold,
    fontVariant: ['tabular-nums'],
  },
  stopBtn: {
    borderRadius: radius.md,
    paddingVertical: spacing.xs + 2,
    paddingHorizontal: spacing.md,
  },
  stopText: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
});
