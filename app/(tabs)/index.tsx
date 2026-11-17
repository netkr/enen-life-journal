/**
 * 首页（M2b-1 阶段：只做宝宝头区 + 明确占位）。
 *
 * - 头区：hero 渐变（expo-linear-gradient）+ 头像占位（MaterialCommunityIcons
 *   baby-face-outline，圆形半透明白底）+ 昵称 + 精确年龄（ageTextFor，比较日=今天）。
 * - 未填档案时头区显示「点击设置宝宝档案」，点击跳档案页（整个头区都可点击，
 *   填过档案后点击即编辑）。
 * - 头区下方仅一行占位文字，不伪造任何未实现的功能入口（后续里程碑再做卡片流）。
 */

import { MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { StyleSheet, Text, Pressable, View, useColorScheme } from 'react-native';

import { ageTextFor } from '../../src/logic/age.ts';
import { useAppStore } from '../../src/store/useAppStore.ts';
import { fontSize, fontWeight, getTokens, radius, spacing } from '../../src/theme/tokens.ts';

/** 本地时区的今天，格式 YYYY-MM-DD（ageTextFor 的比较日） */
function todayLocal(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function HomeScreen() {
  const tokens = getTokens(useColorScheme());
  const baby = useAppStore((s) => s.baby);
  const storeError = useAppStore((s) => s.error);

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
    <View style={[styles.container, { backgroundColor: tokens.bg }]}>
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
        <Text style={[styles.error, { color: tokens.primary }]}>数据加载失败：{storeError}</Text>
      )}

      <Text testID="home-placeholder" style={[styles.placeholder, { color: tokens.textSecondary }]}>
        首页内容建设中
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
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
  placeholder: {
    fontSize: fontSize.md,
    padding: spacing.lg,
  },
});
