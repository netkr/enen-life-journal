/**
 * 根布局：启动时初始化数据库（迁移 + 首次种子）→ 初始化全局 store（读档案等），
 * 全部完成后才渲染子路由。初始化期间显示加载态，失败显示错误信息（不白屏）。
 *
 * 首次引导：档案为空（未填过）时 router.replace('/profile')。为避免
 * 「先渲染首页再跳」的闪烁，replace 落地前首页之上覆盖一层加载态
 * （同一个 testID="root-loading"），pathname 变为 /profile 后自动消失。
 */

import { usePathname, router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { initDatabase } from '../src/db/expoAdapter.ts';
import { spacing } from '../src/theme/tokens.ts';
import { useAppStore } from '../src/store/useAppStore.ts';
import { useTokens } from '../src/theme/useTokens.ts';

type DbPhase =
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'ready' };

export default function RootLayout() {
  // useTokens 按设置（themeMode）解析生效的深浅色：'system' 跟随系统，否则强制
  const { tokens, scheme } = useTokens();
  const [dbPhase, setDbPhase] = useState<DbPhase>({ phase: 'loading' });

  const ready = useAppStore((s) => s.ready);
  const baby = useAppStore((s) => s.baby);
  const storeError = useAppStore((s) => s.error);
  const initStore = useAppStore((s) => s.init);
  const disclaimerSeen = useAppStore((s) => s.disclaimerSeen);
  const dismissDisclaimer = useAppStore((s) => s.dismissDisclaimer);
  const pathname = usePathname();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    try {
      initDatabase();
      initStore();
      setDbPhase({ phase: 'ready' });
    } catch (e) {
      setDbPhase({
        phase: 'error',
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }, [initStore]);

  /** 未填档案（且库本身没有故障）→ 首次引导去档案页 */
  const needsOnboarding = dbPhase.phase === 'ready' && ready && storeError === null && baby === null;

  useEffect(() => {
    if (needsOnboarding) router.replace('/profile');
  }, [needsOnboarding]);

  if (dbPhase.phase === 'loading') {
    return (
      <View
        testID="root-loading"
        style={[styles.center, { backgroundColor: tokens.bg }]}>
        <ActivityIndicator size="large" testID="db-loading" />
        <Text style={[styles.loadingText, { color: tokens.textSecondary }]}>正在打开数据库…</Text>
      </View>
    );
  }

  if (dbPhase.phase === 'error') {
    return (
      <View
        testID="root-error"
        style={[styles.center, { backgroundColor: tokens.bg }]}>
        <Text style={[styles.errorTitle, { color: tokens.danger }]}>数据库初始化失败</Text>
        <Text testID="db-error" style={[styles.errorText, { color: tokens.textSecondary }]}>
          {dbPhase.message}
        </Text>
      </View>
    );
  }

  // 引导跳转尚未落地时，用加载态盖住首页，防止「首页闪一下再跳」
  const coveringForOnboarding = needsOnboarding && !pathname.startsWith('/profile');

  /**
   * 首次启动一次性免责提示（M5b，非阻塞）：只在首页之上显示一条横幅，
   * 不遮挡、不阻断使用；点「知道了」写入 disclaimerSeen='1' 后永久消失。
   * 首启会先引导去档案页（pathname=/profile），回到首页时才出现。
   */
  const showDisclaimerBanner =
    dbPhase.phase === 'ready' && !coveringForOnboarding && !disclaimerSeen && pathname === '/';

  return (
    <View style={{ flex: 1, backgroundColor: tokens.bg }}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: tokens.bg } }}>
        {/* 快捷录入弹窗（M2b-2）：按 metricKind 渲染字段的模态表单 */}
        <Stack.Screen name="record/[typeId]" options={{ presentation: 'modal' }} />
        {/* 时间轴（M2c）：按本地自然日倒序的全部记录，headerShown 与全局一致 */}
        <Stack.Screen name="timeline" options={{ headerShown: false }} />
        {/* 生长曲线（M3a）：页面自绘头部（返回 + 标题） */}
        <Stack.Screen name="growth" options={{ headerShown: false }} />
        {/* 全部活动（M3a）：身高/体重/头围等非首页类型的录入入口，页面自绘头部 */}
        <Stack.Screen name="all-activities" options={{ headerShown: false }} />
        {/* 数据管理（M4a）：导出 JSON / CSV zip、导入 JSON（按 id 合并），页面自绘头部 */}
        <Stack.Screen name="data" options={{ headerShown: false }} />
        {/* 设置（M5a）：深色模式 + 时间格式，页面自绘头部 */}
        <Stack.Screen name="settings" options={{ headerShown: false }} />
        {/* 搜索（PRD §4.8）：关键词 + 日期范围，页面自绘头部 */}
        <Stack.Screen name="search" options={{ headerShown: false }} />
        {/* 关于（M5b）：版本 / 隐私 / 免责声明 / 数据来源 / 开源许可，页面自绘头部 */}
        <Stack.Screen name="about" options={{ headerShown: false }} />
        {/* 项目管理（2026-11-23）：新增 / 删除 / 恢复 / 首页显示，页面自绘头部 */}
        <Stack.Screen name="activity-types" options={{ headerShown: false }} />
        {/* 单项目记录列表（2026-11-23）：点一行改，长按删；页面自绘头部 */}
        <Stack.Screen name="records/[typeId]" options={{ headerShown: false }} />
        {/* 备忘 → 倒数日（2026-11-24）：列表页与新增 / 编辑页，页面自绘头部 */}
        <Stack.Screen name="countdown/index" options={{ headerShown: false }} />
        <Stack.Screen name="countdown/edit" options={{ headerShown: false }} />
        {/* 备忘 → 备忘录（2026-11-25）：列表页与新增 / 编辑页，页面自绘头部 */}
        <Stack.Screen name="notes/index" options={{ headerShown: false }} />
        <Stack.Screen name="notes/edit" options={{ headerShown: false }} />
      </Stack>
      {coveringForOnboarding && (
        <View
          testID="root-loading"
          style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: tokens.bg }]}>
          <ActivityIndicator size="large" testID="db-loading" />
          <Text style={[styles.loadingText, { color: tokens.textSecondary }]}>正在准备…</Text>
        </View>
      )}
      {showDisclaimerBanner && (
        <View
          testID="disclaimer-banner"
          style={[
            styles.disclaimerBanner,
            { top: insets.top + spacing.sm, backgroundColor: tokens.surface, borderColor: tokens.border },
          ]}>
          <Text style={[styles.disclaimerText, { color: tokens.textPrimary }]}>
            本应用不是医疗器械，不提供医疗建议；生长曲线仅作参考，健康问题请咨询医生。数据保存在本机。
          </Text>
          <Pressable
            testID="disclaimer-dismiss"
            onPress={dismissDisclaimer}
            style={[styles.disclaimerButton, { backgroundColor: tokens.primary }]}>
            <Text style={[styles.disclaimerButtonText, { color: tokens.onPrimary }]}>知道了</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  loadingText: {
    fontSize: 14,
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: '600',
  },
  errorText: {
    fontSize: 14,
    textAlign: 'center',
  },
  disclaimerBanner: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    // 盖在全部路由之上（含首启引导覆盖层），但只占一条横幅的高度，不阻断使用
    elevation: 8,
  },
  disclaimerText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 19,
  },
  disclaimerButton: {
    borderRadius: 999,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  disclaimerButtonText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
