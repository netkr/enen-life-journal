/**
 * 首页（M2b-2；2026-11-22 首页改版：分组 + 活动名称 + 今日概览 + 入口网格）。
 *
 * 自上而下：
 * 1. 头区：hero 渐变（expo-linear-gradient）+ 宝宝头像（BabyAvatar，56dp 不变：
 *    男宝 / 女宝 / 未设置三种形象，按档案里的性别切换）+ 昵称 + 精确年龄
 *    （ageTextFor，比较日=今天）。未填档案时显示「点击设置宝宝档案」，点击跳档案页。
 * 2. 备份提醒条：有记录且距上次导出 ≥ 7 天（或从没导出过）时出现，整条可点进
 *    数据页；口径见 src/logic/backupReminder.ts，每次聚焦重算。
 * 3. 进行中计时条：仅有进行中记录时出现（OngoingBar，时长每秒实时刷新）。
 * 4. 今日概览卡（TodayOverview）：奶量 / 睡眠 / 换尿布，口径见 src/logic/overview.ts。
 * 5. 活动卡片流：按 group_key 分组（组顺序 = 组内最小 sort_order），每组上方一个
 *    13px 小标题；组内每个类型一张 ActivityCard（名称 + 上次 + 今天/近24小时 +
 *    快捷录入 + 一键计时）。12 张卡的 testID 全部保持不变。
 * 6. 底部入口：2 列小方块网格（搜索 / 更多记录项目 / 生长曲线 / 疫苗计划 / 历史记录）。
 */

import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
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
import { getDb } from '../../src/db/expoAdapter.ts';
import { countLiveRecords, getSetting } from '../../src/db/queries.ts';
import { ageTextFor } from '../../src/logic/age.ts';
import {
  LAST_EXPORT_KEY,
  backupReminderState,
  backupReminderText,
  type BackupReminderState,
} from '../../src/logic/backupReminder.ts';
import { groupHomeTypes } from '../../src/logic/groups.ts';
import { useAppStore } from '../../src/store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../../src/theme/tokens.ts';
import { useTokens } from '../../src/theme/useTokens.ts';

/** 底部入口（PRD §4.3 第二排 V1 保留项 + §4.8 搜索）；testID 保持不变 */
const ENTRIES: ReadonlyArray<{
  testID: string;
  label: string;
  icon: 'magnify' | 'view-grid-outline' | 'chart-line' | 'needle' | 'timeline-text-outline';
  route: string;
}> = [
  { testID: 'search-entry', label: '搜索', icon: 'magnify', route: '/search' },
  { testID: 'home-all-activities-link', label: '更多记录项目', icon: 'view-grid-outline', route: '/all-activities' },
  { testID: 'home-growth-link', label: '生长曲线', icon: 'chart-line', route: '/growth' },
  { testID: 'home-vaccines-link', label: '疫苗计划', icon: 'needle', route: '/vaccines' },
  { testID: 'home-timeline-link', label: '历史记录', icon: 'timeline-text-outline', route: '/timeline' },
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

  // 头区实际高度（onLayout 量，不写死 padding 之和）：滚动超过它之后，
  // 分组小标题会滑进状态栏条 → 用遮挡条盖住（见下方 statusBarCover）
  const heroHeightRef = useRef(0);
  const [scrolledPastHero, setScrolledPastHero] = useState(false);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const past = e.nativeEvent.contentOffset.y > heroHeightRef.current;
    // 只在跨过阈值时 setState，避免每帧重渲染（不做动画）
    setScrolledPastHero((prev) => (prev === past ? prev : past));
  };

  const summaryById = useMemo(() => new Map(summaries.map((s) => [s.typeId, s])), [summaries]);
  // 按分组呈现：组顺序 = 组内最小 sort_order（纯逻辑 + 单测 tests/groups.test.ts）
  const groups = useMemo(() => groupHomeTypes(homeTypes), [homeTypes]);

  // 「该备份了」提醒：每次聚焦重算（从数据页导出完返回后立刻消失）。
  // 读库失败时不显示提醒，但错误如实呈现（与 store 错误同一行位置）。
  const [backupReminder, setBackupReminder] = useState<BackupReminderState>({
    show: false,
    daysSince: null,
  });
  const [backupError, setBackupError] = useState<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      try {
        const db = getDb();
        setBackupReminder(
          backupReminderState({
            recordCount: countLiveRecords(db),
            lastExportIso: getSetting(db, LAST_EXPORT_KEY),
            nowMs: Date.now(),
          }),
        );
        setBackupError(null);
      } catch (e) {
        setBackupReminder({ show: false, daysSince: null });
        setBackupError(e instanceof Error ? e.message : String(e));
      }
    }, []),
  );
  const loadError = storeError ?? backupError;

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

      {/* 「该备份了」提醒条：头区之外（不改变 hero 布局高度），整条可点进数据页 */}
      {backupReminder.show && (
        <Pressable
          testID="home-backup-reminder"
          accessibilityRole="button"
          onPress={() => router.push('/data')}
          style={[styles.reminder, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <MaterialCommunityIcons name="cloud-upload-outline" size={20} color={tokens.primaryText} />
          <Text style={[styles.reminderText, { color: tokens.primaryText }]}>
            {backupReminderText(backupReminder)}
          </Text>
        </Pressable>
      )}

      {/* 进行中计时条：仅有进行中记录时渲染，位置在头区下方、概览卡上方 */}
      <OngoingBar />

      {/* 今日概览：奶量 / 睡眠 / 换尿布（PRD §4.3） */}
      <TodayOverview />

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

      {/* 底部入口：2 列小方块网格（图标 + 文字），每块 ≥56dp 高 */}
      <View style={styles.entryGrid}>
        {ENTRIES.map((e) => (
          <Pressable
            key={e.testID}
            testID={e.testID}
            onPress={() => router.push(e.route)}
            style={[styles.entryTile, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
            <MaterialCommunityIcons name={e.icon} size={22} color={tokens.primaryText} />
            <Text style={[styles.entryText, { color: tokens.textPrimary }]}>{e.label}</Text>
          </Pressable>
        ))}
      </View>
      </ScrollView>
      {/* 状态栏遮挡条：头区渐变 edge-to-edge 顶到屏幕顶端，下滑后分组小标题会
          压在状态栏时间上。滚过头区高度后盖一条高度 = insets.top、底色 tokens.bg、
          不接收触摸的条；未滚动时不渲染，头区观感不变（不改头区布局高度） */}
      {scrolledPastHero && insets.top > 0 && (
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
  /** 「该备份了」提醒条：surface 底 + 发丝边 + primaryText 字（与数据页提醒同款） */
  reminder: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
    marginHorizontal: spacing.lg,
    marginTop: spacing.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  reminderText: {
    flex: 1,
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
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
  entryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.lg,
    paddingHorizontal: spacing.lg,
  },
  entryTile: {
    // 2 列：(容器宽 - 列间距) / 2；用百分比避免固定屏宽假设
    width: '48.5%',
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.md,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  entryText: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
});
