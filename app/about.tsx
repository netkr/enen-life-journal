/**
 * 关于页（M5b，合规项集中展示）：
 *
 * - 版本号从 app.json 读取（expo-constants 的 expoConfig，构建时由 prebuild
 *   嵌入应用），绝不硬编码——显示形如 v1.0.0 (2)；
 * - 隐私说明：不申请网络权限、数据保存在本机；系统级云备份是否包含本应用
 *   数据由用户手机设置决定（allowBackup=true 保留，见 PRD §10）；
 * - 免责声明：非医疗器械、不提供医疗建议；
 * - 数据来源：生长曲线参考线 = WHO Child Growth Standards (2006)；
 *   免疫程序 = 国家免疫规划疫苗儿童免疫程序及说明（2026 年版），国家疾控局；
 * - 开源许可：列出主要依赖；
 * - 页面自绘头部（返回 + 标题），与 settings / growth 同策略。
 */

import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { fontSize, fontWeight, radius, spacing } from '../src/theme/tokens.ts';
import { useTokens } from '../src/theme/useTokens.ts';

/** 版本行文本：v<version> (<versionCode>)，取不到时给出明确降级文案 */
function versionLabel(): string {
  const version = Constants.expoConfig?.version;
  const rawCode = Constants.expoConfig?.android?.versionCode;
  const code = typeof rawCode === 'number' ? rawCode : Number(rawCode);
  if (version && Number.isFinite(code)) return `v${version} (${code})`;
  return '版本信息不可用';
}

export default function AboutScreen() {
  const { tokens } = useTokens();
  const insets = useSafeAreaInsets();

  const goBack = () => {
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  return (
    <View
      testID="about-screen"
      style={[styles.container, { backgroundColor: tokens.bg, paddingTop: insets.top + spacing.md }]}>
      <View style={styles.topBar}>
        <Pressable testID="about-back" onPress={goBack} hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}>
          <Text style={[styles.backText, { color: tokens.primaryText }]}>‹ 返回</Text>
        </Pressable>
        <Text style={[styles.title, { color: tokens.textPrimary }]}>关于</Text>
        {/* 与返回按钮等宽的占位，让标题居中 */}
        <View style={styles.topBarSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <Text style={[styles.label, { color: tokens.textSecondary }]}>版本</Text>
          <Text testID="about-version" style={[styles.version, { color: tokens.textPrimary }]}>
            {versionLabel()}
          </Text>
        </View>

        <View style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <Text style={[styles.label, { color: tokens.textSecondary }]}>隐私</Text>
          <Text testID="about-privacy" style={[styles.body, { color: tokens.textPrimary }]}>
            本应用不申请网络权限，不联网；数据保存在本机，应用不主动上传。手机系统自带的云备份是否包含本应用的数据，由你的手机设置决定。
          </Text>
        </View>

        <View style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <Text style={[styles.label, { color: tokens.textSecondary }]}>免责声明</Text>
          <Text testID="about-disclaimer" style={[styles.body, { color: tokens.textPrimary }]}>
            本应用不是医疗器械，不提供医疗建议；生长曲线仅作参考，任何健康问题请咨询医生。
          </Text>
        </View>

        <View style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <Text style={[styles.label, { color: tokens.textSecondary }]}>数据来源</Text>
          <Text testID="about-sources" style={[styles.body, { color: tokens.textPrimary }]}>
            {'生长曲线参考线：WHO Child Growth Standards (2006)。\n免疫程序：国家免疫规划疫苗儿童免疫程序及说明（2026 年版），国家疾病预防控制局，国疾控卫免发〔2026〕16 号。'}
          </Text>
        </View>

        <View style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <Text style={[styles.label, { color: tokens.textSecondary }]}>开源许可</Text>
          <Text testID="about-licenses" style={[styles.body, { color: tokens.textPrimary }]}>
            {'react-native-svg\nfflate\n@expo/vector-icons\nexpo、expo-router、expo-sqlite 等 expo-* 组件'}
          </Text>
          <Text style={[styles.licenseNote, { color: tokens.textMuted }]}>
            以上组件依据各自的开源许可（MIT / Apache-2.0 等）使用，感谢原作者。
          </Text>
        </View>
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
  card: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  label: {
    fontSize: fontSize.sm,
  },
  version: {
    fontSize: fontSize.xl,
    fontWeight: fontWeight.bold,
  },
  body: {
    fontSize: fontSize.lg,
    lineHeight: fontSize.lg + 6,
  },
  licenseNote: {
    fontSize: fontSize.sm,
    lineHeight: fontSize.sm + 6,
  },
});
