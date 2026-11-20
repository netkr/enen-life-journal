/**
 * 首页（M2b-2）：宝宝头区 + 进行中计时条 + 活动卡片流。
 *
 * - 头区：hero 渐变（expo-linear-gradient）+ 头像占位（MaterialCommunityIcons
 *   baby-face-outline，圆形半透明白底）+ 昵称 + 精确年龄（ageTextFor，比较日=今天）。
 *   未填档案时头区显示「点击设置宝宝档案」，点击跳档案页（整个头区都可点击，
 *   填过档案后点击即编辑）。
 * - 进行中计时条：仅有进行中记录时出现（OngoingBar，时长每秒实时刷新）。
 * - 活动卡片流：listActivityTypes({ homeOnly: true }) 的每个类型一张卡
 *   （ActivityCard：上次距今 + 今天/近24小时两个口径 + 快捷录入 + 一键计时）。
 * - 卡片流下方为功能入口链接：搜索（PRD §4.8）/ 全部活动 / 生长曲线 / 全部记录。
 */

import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useMemo } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { ScrollView, StyleSheet, Text, Pressable, View } from 'react-native';

import { ActivityCard } from '../../src/components/ActivityCard.tsx';
import { OngoingBar } from '../../src/components/OngoingBar.tsx';
import { ageTextFor } from '../../src/logic/age.ts';
import { useAppStore } from '../../src/store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../../src/theme/tokens.ts';
import { useTokens } from '../../src/theme/useTokens.ts';

/** 本地时区的今天，格式 YYYY-MM-DD（ageTextFor 的比较日） */
function todayLocal(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function HomeScreen() {
  const { tokens } = useTokens();
  const baby = useAppStore((s) => s.baby);
  const storeError = useAppStore((s) => s.error);
  const homeTypes = useAppStore((s) => s.homeTypes);
  const summaries = useAppStore((s) => s.summaries);

  const summaryById = useMemo(() => new Map(summaries.map((s) => [s.typeId, s])), [summaries]);

  // 生日在保存时已校验过；防御性捕获避免脏数据导致白屏（显示为无年龄行）
  let ageText: string | null = null;
  if (baby?.birthdayDate) {
    try {
      ageText = ageTextFor(baby.birthdayDate, todayLocal());
    } catch {
      ageText = null;
    }
  }

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: tokens.bg }]}
      contentContainerStyle={styles.content}>
      <Pressable testID="home-hero" onPress={() => router.push('/profile')}>
        <LinearGradient
          colors={[tokens.hero.gradStart, tokens.hero.gradEnd]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={styles.hero}>
          <View style={styles.heroRow}>
            <View style={styles.avatar}>
              <MaterialCommunityIcons
                name="baby-face-outline"
                size={36}
                color={tokens.hero.textPrimary}
              />
            </View>
            <View style={styles.heroTexts}>
              {baby ? (
                <>
                  <Text testID="hero-name" style={[styles.heroName, { color: tokens.hero.textPrimary }]}>
                    {baby.name || '宝宝'}
                  </Text>
                  {ageText !== null && (
                    <Text testID="hero-age" style={[styles.heroAge, { color: tokens.hero.textSecondary }]}>
                      {ageText}
                    </Text>
                  )}
                </>
              ) : (
                <Text testID="hero-empty" style={[styles.heroName, { color: tokens.hero.textPrimary }]}>
                  点击设置宝宝档案
                </Text>
              )}
            </View>
          </View>
        </LinearGradient>
      </Pressable>

      {storeError !== null && (
        <Text style={[styles.error, { color: tokens.danger }]}>数据加载失败：{storeError}</Text>
      )}

      {/* 进行中计时条：仅有进行中记录时渲染，位置在头区下方、卡片流上方 */}
      <OngoingBar />

      <View style={styles.cards}>
        {homeTypes.map((t) => (
          <ActivityCard key={t.id} type={t} summary={summaryById.get(t.id) ?? null} />
        ))}
      </View>

      {/* 搜索（PRD §4.8，第二排 V1 保留项）：关键词 + 日期范围 */}
      <Pressable
        testID="search-entry"
        onPress={() => router.push('/search')}
        style={[styles.timelineLink, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
        <Text style={[styles.timelineLinkText, { color: tokens.primaryText }]}>搜索 ›</Text>
      </Pressable>

      {/* 全部记录（M2c）与全部活动（M3a）入口：各有落地页才加；
          身高/体重/头围等非首页活动的唯一录入入口在「全部活动」 */}
      <Pressable
        testID="home-all-activities-link"
        onPress={() => router.push('/all-activities')}
        style={[styles.timelineLink, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
        <Text style={[styles.timelineLinkText, { color: tokens.primaryText }]}>全部活动 ›</Text>
      </Pressable>
      <Pressable
        testID="home-growth-link"
        onPress={() => router.push('/growth')}
        style={[styles.timelineLink, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
        <Text style={[styles.timelineLinkText, { color: tokens.primaryText }]}>生长曲线 ›</Text>
      </Pressable>
      <Pressable
        testID="home-vaccines-link"
        onPress={() => router.push('/vaccines')}
        style={[styles.timelineLink, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
        <Text style={[styles.timelineLinkText, { color: tokens.primaryText }]}>疫苗计划 ›</Text>
      </Pressable>
      <Pressable
        testID="home-timeline-link"
        onPress={() => router.push('/timeline')}
        style={[styles.timelineLink, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
        <Text style={[styles.timelineLinkText, { color: tokens.primaryText }]}>全部记录 ›</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    paddingBottom: spacing.xxl,
  },
  hero: {
    // 顶部留白避开状态栏（edge-to-edge 下渐变延伸到屏幕顶端）
    paddingTop: spacing.xxxl + spacing.xl,
    paddingBottom: spacing.xl,
    paddingHorizontal: spacing.lg,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTexts: {
    flex: 1,
    gap: 2,
  },
  heroName: {
    fontSize: fontSize.title,
    fontWeight: fontWeight.bold,
  },
  heroAge: {
    fontSize: fontSize.md,
  },
  error: {
    fontSize: fontSize.md,
    padding: spacing.lg,
  },
  cards: {
    marginTop: spacing.lg,
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  timelineLink: {
    marginTop: spacing.lg,
    marginHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  timelineLinkText: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
});
