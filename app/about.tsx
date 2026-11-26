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
 * - 技术信息（排查问题用，2026-11-25 从「我的」页挪来）：schema 版本 / 活动类型数 /
 *   记录数 / 宝宝档案数，testID 与文字格式原样保留（冒烟脚本 [7] / [11e3] 按它断言），
 *   用 textMuted / 较小字号放在页面最底部，不抢眼；每次聚焦重读（导入数据后回到
 *   本页数字即为最新，与「我的」页原先的 useFocusEffect 行为一致）；
 * - 页面自绘头部（返回 + 标题），与 settings / growth 同策略。
 */

import Constants from 'expo-constants';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getDbFileSizeBytes, getDbStatus, type DbStatus } from '../src/db/expoAdapter.ts';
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

  // 技术信息：数据来源与刷新方式照搬原「我的」页——getDbStatus 同步读，
  // 每次聚焦重读（导入数据后回到本页立即显示最新记录数）。
  const [status, setStatus] = useState<{ status: DbStatus | null; error: string | null }>({
    status: null,
    error: null,
  });
  useFocusEffect(
    useCallback(() => {
      try {
        setStatus({ status: getDbStatus(), error: null });
      } catch (e) {
        setStatus({ status: null, error: e instanceof Error ? e.message : String(e) });
      }
    }, []),
  );

  // 数据库文件大小（2026-11-26 从备份页挪来）：备份页改版后不再展示技术数字，
  // 但排查问题仍需要它，放进「技术信息」；读不到时如实显示，不冒充 0。
  const [dbFileSize, setDbFileSize] = useState<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      getDbFileSizeBytes()
        .then((bytes) => {
          if (!cancelled) setDbFileSize(`${Math.max(1, Math.round(bytes / 1024))} KB`);
        })
        .catch(() => {
          if (!cancelled) setDbFileSize('读取失败');
        });
      return () => {
        cancelled = true;
      };
    }, []),
  );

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

        {/* 技术信息（排查问题用）：原「我的」页顶部的数据库状态卡整块挪来。
            testID 与文字格式（schema vN / 活动类型 N / 记录 N / 宝宝档案 N）完全不变，
            冒烟脚本 [7] / [11e3] 靠它证明迁移与种子真实生效；textMuted + 小字号不抢眼。 */}
        <View
          testID="about-tech-info"
          style={[styles.techCard, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <Text style={[styles.techTitle, { color: tokens.textMuted }]}>技术信息（排查问题用）</Text>
          {status.status ? (
            <>
              <Text testID="db-user-version" style={[styles.techRow, { color: tokens.textMuted }]}>
                {`schema v${status.status.userVersion}`}
              </Text>
              <Text testID="db-activity-types" style={[styles.techRow, { color: tokens.textMuted }]}>
                {`活动类型 ${status.status.activityTypeCount}`}
              </Text>
              <Text testID="db-record-count" style={[styles.techRow, { color: tokens.textMuted }]}>
                {`记录 ${status.status.recordCount}`}
              </Text>
              <Text style={[styles.techRow, { color: tokens.textMuted }]}>
                {`宝宝档案 ${status.status.babyProfileCount}`}
              </Text>
              <Text testID="db-file-size" style={[styles.techRow, { color: tokens.textMuted }]}>
                {`数据库文件 ${dbFileSize ?? '读取中…'}`}
              </Text>
            </>
          ) : (
            <Text style={[styles.techRow, { color: tokens.danger }]}>{status.error}</Text>
          )}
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
  // 技术信息：surface 底 + 发丝边框，但文字全部 textMuted + xs，视觉上退到最底层
  techCard: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
    gap: 2,
    marginTop: spacing.md,
  },
  techTitle: {
    fontSize: fontSize.xs,
    marginBottom: 2,
  },
  techRow: {
    fontSize: fontSize.xs,
  },
});
