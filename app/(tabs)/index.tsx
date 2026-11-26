/**
 * 首页（M2b-2；2026-11-22 首页改版：分组 + 活动名称 + 今日概览 + 入口网格）。
 *
 * 自上而下：
 * 1. 头区：hero 渐变（expo-linear-gradient）+ 宝宝头像（BabyAvatar，56dp 不变：
 *    男宝 / 女宝 / 未设置三种形象，按档案里的性别切换）+ 昵称 + 精确年龄
 *    （ageTextFor，比较日=今天）。未填档案时显示「点击设置宝宝档案」，点击跳档案页。
 * 2. 进行中计时条：仅有进行中记录时出现（OngoingBar，时长每秒实时刷新）。
 * 3. 今日概览卡（TodayOverview）：奶量 / 睡眠 / 换尿布，口径见 src/logic/overview.ts。
 * 4. 入口行：今日概览正下方一排 5 个图标按钮（搜索 / 更多项目 / 生长曲线 /
 *    疫苗计划 / 历史记录，图标在上、文字在下，每项 ≥48dp 点击区）。2026-11-26
 *    P2（用户选择）从页面最底部的 2 列网格前移到这里：目标用户不需要滑到底
 *    才找得到入口；testID 全部保持不变。
 * 5. 活动卡片流：按 group_key 分组（组顺序 = 组内最小 sort_order），每组上方一个
 *    13px 小标题；组内每个类型一张 ActivityCard（名称 + 上次 + 今天/近24小时 +
 *    快捷录入 + 一键计时）。12 张卡的 testID 全部保持不变。
 *
 * 2026-11-26 取消首页「该备份了」提醒条（用户真机反馈）：不再在首页提示备份，
 * 导出入口仍在「我的 → 备份与恢复」。
 */

import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import {
  ScrollView,
  StyleSheet,
  Text,
  Pressable,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActivityCard } from '../../src/components/ActivityCard.tsx';
import { BabyAvatar } from '../../src/components/BabyAvatar.tsx';
import { OngoingBar } from '../../src/components/OngoingBar.tsx';
import { SavedBar } from '../../src/components/SavedBar.tsx';
import { TodayOverview } from '../../src/components/TodayOverview.tsx';
import { ageTextFor } from '../../src/logic/age.ts';
import { groupHomeTypes } from '../../src/logic/groups.ts';
import { shouldCoverStatusBar } from '../../src/logic/statusBarCover.ts';
import { useAppStore } from '../../src/store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../../src/theme/tokens.ts';
import { useTokens } from '../../src/theme/useTokens.ts';

/** 概览下方入口行（PRD §4.3 第二排 V1 保留项 + §4.8 搜索）；testID 保持不变。
 *  5 个按钮同排，宽度约 60dp/项（360dp 屏）：文字用 12px 并缩短到 4 个字以内
 *  （「更多记录项目」→「更多项目」），完整名称仍在无障碍标签里。 */
const ENTRIES: ReadonlyArray<{
  testID: string;
  label: string;
  accessibilityLabel: string;
  icon: 'magnify' | 'view-grid-outline' | 'chart-line' | 'needle' | 'timeline-text-outline';
  route: string;
}> = [
  { testID: 'search-entry', label: '搜索', accessibilityLabel: '搜索', icon: 'magnify', route: '/search' },
  { testID: 'home-all-activities-link', label: '更多项目', accessibilityLabel: '更多记录项目', icon: 'view-grid-outline', route: '/all-activities' },
  { testID: 'home-growth-link', label: '生长曲线', accessibilityLabel: '生长曲线', icon: 'chart-line', route: '/growth' },
  { testID: 'home-vaccines-link', label: '疫苗计划', accessibilityLabel: '疫苗计划', icon: 'needle', route: '/vaccines' },
  { testID: 'home-timeline-link', label: '历史记录', accessibilityLabel: '历史记录', icon: 'timeline-text-outline', route: '/timeline' },
];

/** 本地时区的今天，格式 YYYY-MM-DD（ageTextFor 的比较日） */
function todayLocal(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function HomeScreen() {
  const { tokens } = useTokens();
  const insets = useSafeAreaInsets();
  const baby = useAppStore((s) => s.baby);
  const storeError = useAppStore((s) => s.error);
  const homeTypes = useAppStore((s) => s.homeTypes);
  const summaries = useAppStore((s) => s.summaries);

  // 头区实际高度（onLayout 量，不写死 padding 之和）：头区下方内容一进入
  // 状态栏区域（滚动量 > 头区高度 − insets.top）就用遮挡条盖住（见下方
  // statusBarCover；判定在 src/logic/statusBarCover.ts，有单测）
  const heroHeightRef = useRef(0);
  const [coverStatusBar, setCoverStatusBar] = useState(false);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const cover = shouldCoverStatusBar(
      e.nativeEvent.contentOffset.y,
      heroHeightRef.current,
      insets.top,
    );
    // 只在跨过阈值时 setState，避免每帧重渲染（不做动画）
    setCoverStatusBar((prev) => (prev === cover ? prev : cover));
  };

  const summaryById = useMemo(() => new Map(summaries.map((s) => [s.typeId, s])), [summaries]);
  // 按分组呈现：组顺序 = 组内最小 sort_order（纯逻辑 + 单测 tests/groups.test.ts）
  const groups = useMemo(() => groupHomeTypes(homeTypes), [homeTypes]);

  // 2026-11-26 取消首页备份提醒条：不再读库算提醒状态，读库错误只来自 store。
  const loadError = storeError;

  // 生日在保存时已校验过；防御性捕获避免脏数据导致白屏（显示为无年龄行）
  let ageText: string | null = null;
  if (baby?.birthdayDate) {
    try {
      ageText = ageTextFor(baby.birthdayDate, todayLocal());
    } catch {
      ageText = null;
    }
  }

  // 头像形象：档案里的性别（旧数据可能是任意字符串 → 只认 boy / girl，其余按未设置）
  const avatarGender = baby?.gender === 'boy' || baby?.gender === 'girl' ? baby.gender : null;

  return (
    <View style={styles.screen}>
      <ScrollView
        style={[styles.container, { backgroundColor: tokens.bg }]}
        contentContainerStyle={styles.content}
        scrollEventThrottle={16}
        onScroll={onScroll}>
      <Pressable
        testID="home-hero"
        onPress={() => router.push('/profile')}
        onLayout={(e) => {
          heroHeightRef.current = e.nativeEvent.layout.height;
        }}>
        <LinearGradient
          colors={[tokens.hero.gradStart, tokens.hero.gradEnd]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={styles.hero}>
          <View style={styles.heroRow}>
            {/* 头像 56dp：尺寸与替换前一致，头区布局高度不变（冒烟 hero_at_top 依赖） */}
            <BabyAvatar gender={avatarGender} size={56} testID="hero-avatar" />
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

      {loadError !== null && (
        <Text style={[styles.error, { color: tokens.danger }]}>数据加载失败：{loadError}</Text>
      )}

      {/* 进行中计时条：仅有进行中记录时渲染，位置在头区下方、概览卡上方 */}
      <OngoingBar />

      {/* 今日概览：奶量 / 睡眠 / 换尿布（PRD §4.3） */}
      <TodayOverview />

      {/* 入口行：概览正下方一排 5 个图标按钮（2026-11-26 P2 前移；原先在页面
          最底部的 2 列网格已删除，避免两处重复）。每项 flex:1（约 60dp 宽），
          minHeight 56dp ≥ 48dp 热区；图标在上、文字在下，单行不换行。 */}
      <View testID="home-entries" style={styles.entryRow}>
        {ENTRIES.map((e) => (
          <Pressable
            key={e.testID}
            testID={e.testID}
            accessibilityRole="button"
            accessibilityLabel={e.accessibilityLabel}
            onPress={() => router.push(e.route)}
            style={[styles.entryItem, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
            <MaterialCommunityIcons name={e.icon} size={22} color={tokens.primaryText} />
            <Text
              numberOfLines={1}
              style={[styles.entryText, { color: tokens.textPrimary }]}>
              {e.label}
            </Text>
          </Pressable>
        ))}
      </View>

      {/* 活动卡片流：按分组，每组上方一个小标题 */}
      {groups.map((g) => (
        <View key={g.groupKey} style={styles.group}>
          <Text style={[styles.groupTitle, { color: tokens.textSecondary }]}>{g.label}</Text>
          <View style={styles.cards}>
            {g.types.map((t) => (
              <ActivityCard key={t.id} type={t} summary={summaryById.get(t.id) ?? null} />
            ))}
          </View>
        </View>
      ))}
      </ScrollView>
      {/* 状态栏遮挡条：头区渐变 edge-to-edge 顶到屏幕顶端，滚动后头区下方内容
          （进行中计时条 / 分组小标题）会压在状态栏时间上。一旦内容进入状态栏
          区域（scrollY > 头区高度 − insets.top）就盖一条高度 = insets.top、
          底色 tokens.bg、不接收触摸的条；未滚动 / 头区尚未测得时不渲染，
          头区观感不变（不改头区布局高度） */}
      {coverStatusBar && (
        <View
          testID="statusbar-cover"
          pointerEvents="none"
          style={[styles.statusBarCover, { height: insets.top, backgroundColor: tokens.bg }]}
        />
      )}
      {/* 新增记录成功后的底部提示条（可修改 / 撤销，5 秒自动消失） */}
      <SavedBar />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  /** 状态栏遮挡条：绝对定位贴顶，只在滚过头区后渲染（pointerEvents none） */
  statusBarCover: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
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
  group: {
    marginTop: spacing.lg,
  },
  groupTitle: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.sm,
  },
  cards: {
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  entryRow: {
    // 一排 5 项，不换行：每项 flex:1，间距 4dp（5 项 × ~60dp + 4 × 4dp + 边距
    // 16dp×2 在 360dp 屏上正好放下）
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: spacing.xs,
    marginTop: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  entryItem: {
    flex: 1,
    minHeight: 56, // ≥48dp 点击区（DESIGN.md §4）
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingVertical: spacing.sm,
    paddingHorizontal: 2,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  entryText: {
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    textAlign: 'center',
  },
});
