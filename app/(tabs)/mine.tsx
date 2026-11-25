/**
 * 「我的」页（2026-11-25 重排）：给宝妈用的功能入口列表。
 *
 * - 最上面一行「宝宝档案」（testID mine-profile-link）：头像 + 名字 + 副标题（实际生日
 *   「2025年4月25日」· 男宝/女宝；都未填时回退固定文案「生日、性别」），
 *   点击进入档案页；头像与首页同一组件（BabyAvatar，按档案性别显示形象）。
 * - 其余入口统一成列表行：左图标 + 文字（+ 可选小字）+ 右 chevron-right，
 *   每行最小高 56dp、整行可点。testID 全部保持不变（冒烟脚本按 testID 定位）。
 * - 「数据库状态」卡（schema 版本 / 活动类型数 / 记录数 / 档案数）已挪到「关于」页
 *   最底部（技术信息，排查问题用）——宝妈看不懂，不该出现在「我的」首页。
 */

import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import type { ComponentProps } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BabyAvatar } from '../../src/components/BabyAvatar.tsx';
import { formatBirthdayDate } from '../../src/logic/birthdayWheel.ts';
import { useAppStore } from '../../src/store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../../src/theme/tokens.ts';
import { useTokens } from '../../src/theme/useTokens.ts';

export default function MineScreen() {
  const { tokens } = useTokens();
  // 顶部安全区：标题原先是固定 marginTop: spacing.xl，实测 top=94px 落进
  // 136px 的状态栏条内（被状态栏图标压住）→ 叠加 insets.top
  const insets = useSafeAreaInsets();
  // 档案与首页同源（store.baby）：在档案页保存后 saveBaby 会 refresh，返回本页即最新
  const baby = useAppStore((s) => s.baby);
  // 头像形象：只认 boy / girl，其余按未设置（与首页同一口径）
  const avatarGender = baby?.gender === 'boy' || baby?.gender === 'girl' ? baby.gender : null;

  // 副标题（2026-11-25）：显示实际生日 / 性别，替代固定文案「生日、性别」。
  // 时区口径同 app/search.tsx / app/profile.tsx：+08:00 → 480
  const offsetMinutes = -new Date().getTimezoneOffset();
  const birthdayText = baby?.birthdayDate
    ? formatBirthdayDate(baby.birthdayDate, offsetMinutes)
    : null;
  const genderText = baby?.gender === 'boy' ? '男宝' : baby?.gender === 'girl' ? '女宝' : null;
  // 非空部分用 ' · ' 连接；两部分都没有时回退固定文案（未填档案的引导）
  const profileSubtitle =
    [birthdayText, genderText].filter((part): part is string => part !== null).join(' · ') ||
    '生日、性别';

  /** 统一列表行：左图标 + 文字（+ 小字）+ 右 chevron；整行可点、最小高 56dp */
  const linkRow = (opts: {
    testID: string;
    icon: ComponentProps<typeof MaterialCommunityIcons>['name'];
    title: string;
    subtitle?: string;
    route: string;
    accessibilityLabel: string;
  }) => (
    <Pressable
      key={opts.testID}
      testID={opts.testID}
      accessibilityRole="button"
      accessibilityLabel={opts.accessibilityLabel}
      onPress={() => router.push(opts.route)}
      style={[styles.linkRow, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
      <MaterialCommunityIcons name={opts.icon} size={24} color={tokens.primaryText} />
      <View style={styles.linkTexts}>
        <Text style={[styles.linkTitle, { color: tokens.textPrimary }]}>{opts.title}</Text>
        {opts.subtitle !== undefined && (
          <Text style={[styles.linkSubtitle, { color: tokens.textSecondary }]}>{opts.subtitle}</Text>
        )}
      </View>
      <MaterialCommunityIcons name="chevron-right" size={22} color={tokens.textMuted} />
    </Pressable>
  );

  return (
    <View style={[styles.container, { backgroundColor: tokens.bg }]}>
      <Text
        testID="mine-title"
        style={[styles.title, { color: tokens.textPrimary, marginTop: spacing.xl + insets.top }]}>
        我的
      </Text>

      <ScrollView contentContainerStyle={styles.content}>
        {/* 宝宝档案（最上面一行）：头像 + 名字 + 生日 / 性别 */}
        <Pressable
          testID="mine-profile-link"
          accessibilityRole="button"
          accessibilityLabel={`宝宝档案，${baby?.name || '未设置'}`}
          onPress={() => router.push('/profile')}
          style={[styles.linkRow, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <BabyAvatar gender={avatarGender} size={48} />
          <View style={styles.linkTexts}>
            <Text style={[styles.linkTitle, { color: tokens.textPrimary }]}>
              {baby?.name || '宝宝档案'}
            </Text>
            <Text
              testID="mine-profile-subtitle"
              style={[styles.linkSubtitle, { color: tokens.textSecondary }]}>
              {profileSubtitle}
            </Text>
          </View>
          <MaterialCommunityIcons name="chevron-right" size={22} color={tokens.textMuted} />
        </Pressable>

        {/* 数据管理入口（M4a）：导出 JSON / CSV zip、导入 JSON */}
        {linkRow({
          testID: 'mine-data-link',
          icon: 'cloud-upload-outline',
          title: '备份与恢复',
          route: '/data',
          accessibilityLabel: '备份与恢复',
        })}

        {/* 项目管理入口（2026-11-23）：新增 / 删除 / 恢复 / 首页显示 */}
        {linkRow({
          testID: 'mine-activity-types-link',
          icon: 'view-grid-plus-outline',
          title: '首页显示哪些项目',
          route: '/activity-types',
          accessibilityLabel: '首页显示哪些项目',
        })}

        {/* 疫苗计划入口（PRD §4.6 / D5）：2026 年版国家免疫规划程序表 */}
        {linkRow({
          testID: 'mine-vaccines-link',
          icon: 'needle',
          title: '疫苗计划',
          route: '/vaccines',
          accessibilityLabel: '疫苗计划',
        })}

        {/* 设置入口（M5a）：深色模式 / 时间格式 */}
        {linkRow({
          testID: 'mine-settings-link',
          icon: 'cog-outline',
          title: '设置',
          subtitle: '外观、时间格式',
          route: '/settings',
          accessibilityLabel: '设置，外观、时间格式',
        })}

        {/* 关于入口（M5b）：版本 / 隐私 / 免责声明 / 数据来源 / 开源许可 / 技术信息 */}
        {linkRow({
          testID: 'mine-about-link',
          icon: 'information-outline',
          title: '关于',
          subtitle: '版本、隐私、免责声明',
          route: '/about',
          accessibilityLabel: '关于，版本、隐私、免责声明',
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  title: {
    fontSize: fontSize.xxl,
    fontWeight: fontWeight.bold,
    // marginTop 的 insets.top 部分由组件内联叠加（顶部安全区）
    paddingHorizontal: spacing.lg,
  },
  content: {
    padding: spacing.lg,
    gap: spacing.sm,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 56,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  linkTexts: {
    flex: 1,
    gap: 2,
  },
  linkTitle: {
    fontSize: fontSize.lg,
  },
  linkSubtitle: {
    fontSize: fontSize.sm,
  },
});
