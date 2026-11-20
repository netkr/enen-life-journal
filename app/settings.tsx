/**
 * 设置页（M5a，PRD §4.9 的可访问性子集）：深色模式与时间格式。
 *
 * - 两组选项各三个胶囊（跟随系统 / 浅色 / 深色；跟随系统 / 12 / 24 小时制），
 *   选中项用 primary 底 + onPrimary 字（与生长曲线页的指标胶囊同视觉语言）；
 * - 设置写入 store（先持久化到 settings 表再更新内存），全局即时生效：
 *   themeMode 经 useTokens 作用于全部界面，timeFormat 作用于 formatClock 的
 *   所有调用点（时间轴行时间、录入页开始时间）；
 * - 字号不做 App 内开关（底部一行说明）：字号跟随系统设置，避免与系统设置
 *   形成两个真相来源（该三项扩展——字号开关 / 主题色 / 横屏——已明确延后）；
 * - 页面自绘头部（返回 + 标题），与 timeline / growth 同策略。
 */

import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAppStore, type AppSettings } from '../src/store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../src/theme/tokens.ts';
import { useTokens } from '../src/theme/useTokens.ts';

/** 深色模式的三个选项 */
const THEME_OPTIONS: ReadonlyArray<{ mode: AppSettings['themeMode']; label: string; testID: string }> = [
  { mode: 'system', label: '跟随系统', testID: 'theme-system' },
  { mode: 'light', label: '浅色', testID: 'theme-light' },
  { mode: 'dark', label: '深色', testID: 'theme-dark' },
];

/** 时间格式的三个选项 */
const TIME_OPTIONS: ReadonlyArray<{ format: AppSettings['timeFormat']; label: string; testID: string }> = [
  { format: 'system', label: '跟随系统', testID: 'timeformat-system' },
  { format: '12', label: '12 小时制', testID: 'timeformat-12' },
  { format: '24', label: '24 小时制', testID: 'timeformat-24' },
];

export default function SettingsScreen() {
  const { tokens } = useTokens();
  const insets = useSafeAreaInsets();
  const themeMode = useAppStore((s) => s.settings.themeMode);
  const timeFormat = useAppStore((s) => s.settings.timeFormat);
  const setThemeMode = useAppStore((s) => s.setThemeMode);
  const setTimeFormat = useAppStore((s) => s.setTimeFormat);

  const goBack = () => {
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  return (
    <View
      testID="settings-screen"
      style={[styles.container, { backgroundColor: tokens.bg, paddingTop: insets.top + spacing.md }]}>
      <View style={styles.topBar}>
        <Pressable testID="settings-back" onPress={goBack} hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}>
          <Text style={[styles.backText, { color: tokens.primaryText }]}>‹ 返回</Text>
        </Pressable>
        <Text style={[styles.title, { color: tokens.textPrimary }]}>设置</Text>
        {/* 与返回按钮等宽的占位，让标题居中 */}
        <View style={styles.topBarSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.sectionTitle, { color: tokens.textSecondary }]}>外观</Text>

        <View style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <Text style={[styles.label, { color: tokens.textPrimary }]}>深色模式</Text>
          <View style={styles.pillRow}>
            {THEME_OPTIONS.map((opt) => {
              const active = opt.mode === themeMode;
              return (
                <Pressable
                  key={opt.testID}
                  testID={opt.testID}
                  onPress={() => setThemeMode(opt.mode)}
                  style={[
                    styles.pill,
                    { borderColor: tokens.border },
                    active ? { backgroundColor: tokens.primary, borderColor: tokens.primary } : { backgroundColor: tokens.bg },
                  ]}>
                  <Text
                    style={[
                      styles.pillText,
                      active ? { color: tokens.onPrimary, fontWeight: fontWeight.semibold } : { color: tokens.textPrimary },
                    ]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.label, { color: tokens.textPrimary }]}>时间格式</Text>
          <View style={styles.pillRow}>
            {TIME_OPTIONS.map((opt) => {
              const active = opt.format === timeFormat;
              return (
                <Pressable
                  key={opt.testID}
                  testID={opt.testID}
                  onPress={() => setTimeFormat(opt.format)}
                  style={[
                    styles.pill,
                    { borderColor: tokens.border },
                    active ? { backgroundColor: tokens.primary, borderColor: tokens.primary } : { backgroundColor: tokens.bg },
                  ]}>
                  <Text
                    style={[
                      styles.pillText,
                      active ? { color: tokens.onPrimary, fontWeight: fontWeight.semibold } : { color: tokens.textPrimary },
                    ]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <Text testID="settings-font-note" style={[styles.fontNote, { color: tokens.textMuted }]}>
          字号跟随系统设置：在系统设置的「显示 → 字体大小与显示大小」中调整即可，App 内不单独提供字号开关。
        </Text>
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
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: spacing.xxl,
  },
  sectionTitle: {
    fontSize: fontSize.sm,
  },
  card: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.lg,
    gap: spacing.md,
  },
  label: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
  },
  pillRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  pill: {
    flex: 1,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingVertical: spacing.sm,
    alignItems: 'center',
  },
  pillText: {
    fontSize: fontSize.md,
  },
  fontNote: {
    fontSize: fontSize.sm,
    lineHeight: fontSize.sm + 6,
  },
});
