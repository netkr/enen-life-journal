/**
 * 疫苗计划页（PRD §4.6 / D5）：2026 年版国家免疫规划疫苗计划表。
 *
 * - 数据只来自 src/data/vaccine-schedule.ts（官方程序表，13 种疫苗 / 30 个剂次），
 *   页面不手写疫苗数据；参考日期由 buildVaccinePlan 按生日推算（月末收敛）；
 * - 状态：有匹配记录 → 已接种（显示实际日期）；参考日期早于今天 → 逾期 N 天；
 *   否则（含当天到期）→ 未到期；
 * - 无生日：提示去档案页（推算无从谈起）；性别未设置：HPV（仅女孩）不纳入，
 *   提示设置性别后显示——生日 / 性别在档案页保存后返回，useFocusEffect 的
 *   loadVaccines 会重读，立即生效；
 * - 「记录」按钮跳既有疫苗记录表单并预填疫苗名与剂次（新增模式）；
 * - 必须如实呈现的边界（与数据文件注释一致）：白破疫苗仅用于 7–11 周岁补种、
 *   乙脑 / 甲肝减毒与灭活二选一、记录里只写泛称（乙脑疫苗 / 甲肝疫苗）时不自动匹配；
 * - 「本计划表仅供参考，以接种单位实际安排为准。」为对外承诺（docs/PROMISES.md P4），
 *   文案由 tests/vaccineSchedule.test.ts 守卫，不得改动。
 */

import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { iconNameFor } from '../src/components/iconMap.ts';
import {
  buildVaccinePlan,
  describeStatus,
  formatDoseAge,
  groupDosesByAge,
  type VaccineDoseView,
} from '../src/logic/vaccineSchedule.ts';
import { VACCINE_SCHEDULE_META } from '../src/data/vaccine-schedule.ts';
import { useAppStore } from '../src/store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../src/theme/tokens.ts';
import { useTokens } from '../src/theme/useTokens.ts';

/** 本地时区的今天，格式 YYYY-MM-DD（buildVaccinePlan 的比较日） */
function todayLocal(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function VaccinesScreen() {
  const { tokens } = useTokens();
  const insets = useSafeAreaInsets();
  const baby = useAppStore((s) => s.baby);
  const vaccineRecords = useAppStore((s) => s.vaccineRecords);
  const loadVaccines = useAppStore((s) => s.loadVaccines);
  // 项目管理（2026-11-23）：「疫苗接种」项目被删除后，「记录」按钮置灰并给出恢复提示。
  // 计划表本身仍显示（历史记录与参考日期不受影响）。
  const liveTypeIds = useAppStore((s) => s.liveTypeIds);
  const vaccineTypeDeleted = !liveTypeIds.includes('vaccine');

  useFocusEffect(
    useCallback(() => {
      loadVaccines();
    }, [loadVaccines]),
  );

  // 今天按挂载时计算一次（页面语义 = 「打开页面那天」）；不注入实时时钟到逻辑层
  const [today] = useState(todayLocal);

  const birthday = baby?.birthdayDate ?? null;
  const gender = baby?.gender ?? null;

  const plan = useMemo(
    () =>
      buildVaccinePlan({
        birthday,
        gender,
        today,
        // RecordRow（snake_case）→ VaccineRecordLike（camelCase）的最小适配
        records: vaccineRecords.map((r) => ({ id: r.id, startedAt: r.started_at, detail: r.detail })),
      }),
    [birthday, gender, today, vaccineRecords],
  );

  const goBack = () => {
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  const header = (
    <View style={styles.topBar}>
      <Pressable testID="vaccines-back" onPress={goBack} hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}>
        <Text style={[styles.backText, { color: tokens.primaryText }]}>‹ 返回</Text>
      </Pressable>
      <Text testID="vaccines-title" style={[styles.title, { color: tokens.textPrimary }]}>
        疫苗计划
      </Text>
      <View style={styles.topBarSpacer} />
    </View>
  );

  // 无生日：参考日期无从推算，提示去档案页（不渲染列表）
  if (birthday === null) {
    return (
      <View
        testID="vaccines-screen"
        style={[styles.container, { backgroundColor: tokens.bg, paddingTop: insets.top + spacing.md }]}>
        {header}
        <View style={[styles.needCard, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <Text testID="vaccines-need-birthday" style={[styles.needText, { color: tokens.textPrimary }]}>
            还没有填写宝宝生日。疫苗剂次的参考日期按出生日期推算，需要先在档案里填写生日。
          </Text>
          <Pressable
            testID="vaccines-goto-profile"
            onPress={() => router.push('/profile')}
            style={[styles.needBtn, { backgroundColor: tokens.primary }]}>
            <Text style={[styles.needBtnText, { color: tokens.onPrimary }]}>去设置档案</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const statusColor = (view: VaccineDoseView): string => {
    if (view.status === 'done') return tokens.group.care.deep;
    if (view.status === 'overdue') return tokens.danger;
    return tokens.textSecondary;
  };

  // 行左侧 44dp 圆底（2026-11-22 第二轮）：已接种 = care、逾期 = 中性色、
  // 未到期 = sunken 底 + textMuted 图标（不抢眼，状态差异靠色相与明度区分）
  //
  // 2026-11-24 修「整页一片红」：逾期行原本用 group.health（樱粉 tint + 红系 deep），
  // 20 剂全逾期时整页偏红，宝妈看着紧张。逾期行改为中性色
  // （sunken 底 + textSecondary 图标，与「未到期」同一套中性 token，只用明度差），
  // **只让右侧「逾期 N 天」文字保持 danger**；顶部汇总三格的逾期数字仍是 danger。
  const iconColors = (view: VaccineDoseView): { bg: string; fg: string } => {
    if (view.status === 'done') return { bg: tokens.group.care.tint, fg: tokens.group.care.deep };
    if (view.status === 'overdue') return { bg: tokens.sunken, fg: tokens.textSecondary };
    return { bg: tokens.sunken, fg: tokens.textMuted };
  };

  // 按月龄分组（组顺序 = 参考日期排序中首次出现的顺序，组内顺序不变）
  const groups = useMemo(() => groupDosesByAge(plan.doses), [plan.doses]);

  // 已接种占总数的比例（进度条）；总数为 0 时宽度 0
  const total = plan.counts.done + plan.counts.overdue + plan.counts.upcoming;
  const doneRatio = total === 0 ? 0 : plan.counts.done / total;

  return (
    <View
      testID="vaccines-screen"
      style={[styles.container, { backgroundColor: tokens.bg, paddingTop: insets.top + spacing.md }]}>
      {header}

      <ScrollView contentContainerStyle={styles.content}>
        {/* 顶部汇总（2026-11-22 第二轮）：三格大数字 + 细进度条；
            vaccines-summary 的原文案保留为卡片底部辅助行（冒烟只断言它存在） */}
        <View
          testID="vaccines-summary-card"
          style={[styles.summaryCard, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <View style={styles.summaryRow}>
            <View style={styles.summaryCell}>
              <Text style={[styles.summaryNumber, { color: tokens.group.care.deep }]}>{plan.counts.done}</Text>
              <Text style={[styles.summaryLabel, { color: tokens.textSecondary }]}>已接种</Text>
            </View>
            <View style={[styles.summaryDivider, { backgroundColor: tokens.border }]} />
            <View style={styles.summaryCell}>
              <Text style={[styles.summaryNumber, { color: tokens.danger }]}>{plan.counts.overdue}</Text>
              <Text style={[styles.summaryLabel, { color: tokens.textSecondary }]}>逾期</Text>
            </View>
            <View style={[styles.summaryDivider, { backgroundColor: tokens.border }]} />
            <View style={styles.summaryCell}>
              <Text style={[styles.summaryNumber, { color: tokens.textSecondary }]}>{plan.counts.upcoming}</Text>
              <Text style={[styles.summaryLabel, { color: tokens.textSecondary }]}>未到期</Text>
            </View>
          </View>
          <View
            testID="vaccines-progress"
            style={[styles.progressTrack, { backgroundColor: tokens.sunken }]}>
            <View
              style={[
                styles.progressFill,
                { backgroundColor: tokens.group.care.deep, width: `${Math.round(doneRatio * 100)}%` },
              ]}
            />
          </View>
          <Text testID="vaccines-summary" style={[styles.summaryAux, { color: tokens.textMuted }]}>
            {`已接种 ${plan.counts.done} · 逾期 ${plan.counts.overdue} · 未到期 ${plan.counts.upcoming}`}
          </Text>
        </View>

        {plan.hpvHiddenBecauseGenderUnknown && (
          <View testID="vaccines-need-gender" style={[styles.notice, { borderColor: tokens.border, backgroundColor: tokens.surface }]}>
            <Text style={[styles.noticeText, { color: tokens.textSecondary }]}>
              还没有设置宝宝性别。双价 HPV 疫苗仅女孩接种，设置性别后会显示这一项。
            </Text>
          </View>
        )}

        {vaccineTypeDeleted && (
          <View
            testID="vaccines-type-deleted"
            style={[styles.notice, { borderColor: tokens.border, backgroundColor: tokens.surface }]}>
            <Text style={[styles.noticeText, { color: tokens.textSecondary }]}>
              疫苗接种项目已删除，可在『我的 → 首页显示哪些项目』中恢复
            </Text>
          </View>
        )}

        {groups.map((group) => (
          <View key={group.ageMonths}>
            <Text
              testID={`vaccines-group-${group.ageMonths}`}
              style={[styles.groupTitle, { color: tokens.textSecondary }]}>
              {group.label}
            </Text>
            {group.doses.map((view) => {
              const icon = iconColors(view);
              return (
                <View
                  key={view.id}
                  testID={`vaccine-row-${view.id}`}
                  style={[styles.row, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
                  <View style={[styles.rowIcon, { backgroundColor: icon.bg }]}>
                    <MaterialCommunityIcons name={iconNameFor('vaccine')} size={24} color={icon.fg} />
                  </View>
                  <View style={styles.rowMain}>
                    <Text style={[styles.rowTitle, { color: tokens.textPrimary }]}>
                      {view.name} · 第{view.doseNumber}剂（{formatDoseAge(view.ageMonths)}）
                    </Text>
                    <Text style={[styles.rowSub, { color: tokens.textSecondary }]}>
                      参考日期 {view.dueDate}
                      {view.status === 'done' && view.doneDate !== null ? ` · 已接种 ${view.doneDate}` : ''}
                    </Text>
                    {view.note !== undefined && (
                      <Text style={[styles.rowNote, { color: tokens.textMuted }]}>{view.note}</Text>
                    )}
                  </View>
                  <View style={styles.rowRight}>
                    <Text style={[styles.badge, { color: statusColor(view) }]}>{describeStatus(view)}</Text>
                    <Pressable
                      testID={`vaccine-record-${view.id}`}
                      disabled={vaccineTypeDeleted}
                      onPress={() =>
                        router.push(
                          `/record/vaccine?vaccineName=${encodeURIComponent(view.name)}&doseNumber=${view.doseNumber}`,
                        )
                      }
                      style={[
                        styles.recordBtn,
                        {
                          backgroundColor: vaccineTypeDeleted ? tokens.sunken : tokens.surface,
                          borderColor: tokens.border,
                        },
                      ]}>
                      <Text
                        style={[
                          styles.recordBtnText,
                          { color: vaccineTypeDeleted ? tokens.textMuted : tokens.textPrimary },
                        ]}>
                        记录
                      </Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}
          </View>
        ))}

        <View style={[styles.notice, { borderColor: tokens.border, backgroundColor: tokens.surface }]}>
          <Text style={[styles.noticeText, { color: tokens.textSecondary }]}>
            乙脑、甲肝各有减毒 / 灭活两种，为「二选一」程序（乙脑减毒 2 剂 / 乙脑灭活 4 剂；甲肝减毒 1 剂 / 甲肝灭活 2 剂），按接种单位实际使用的种类记录；白破疫苗仅用于 7–11 周岁补种，不在常规剂次里；记录里只写「乙脑疫苗」「甲肝疫苗」这类泛称时不会自动匹配（请写清减毒 / 灭活）。
          </Text>
        </View>

        <Text testID="vaccines-disclaimer" style={[styles.meta, { color: tokens.textMuted }]}>
          {VACCINE_SCHEDULE_META.disclaimer}
        </Text>
        <Text testID="vaccines-source" style={[styles.meta, { color: tokens.textMuted }]}>
          {`来源：国家免疫规划疫苗儿童免疫程序（${VACCINE_SCHEDULE_META.version}），${VACCINE_SCHEDULE_META.issuer}，${VACCINE_SCHEDULE_META.documentNo}`}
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
    paddingBottom: spacing.xxl,
  },
  // 顶部汇总卡（2026-11-22 第二轮）：三格大数字 + 细进度条 + 原文案辅助行
  summaryCard: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    marginBottom: spacing.md,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    gap: spacing.sm,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  summaryCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  summaryDivider: {
    width: StyleSheet.hairlineWidth,
    alignSelf: 'stretch',
  },
  summaryNumber: {
    fontSize: fontSize.xxl,
    fontWeight: fontWeight.semibold,
    fontVariant: ['tabular-nums'],
  },
  summaryLabel: {
    fontSize: fontSize.xs,
  },
  progressTrack: {
    height: 6,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  progressFill: {
    height: 6,
    borderRadius: radius.pill,
  },
  summaryAux: {
    fontSize: fontSize.xs,
  },
  groupTitle: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
  },
  notice: {
    marginHorizontal: spacing.lg,
    marginBottom: spacing.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
  },
  noticeText: {
    fontSize: fontSize.sm,
    lineHeight: fontSize.sm + 6,
  },
  row: {
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    // 2026-11-22 第二轮：圆角 md(12) → xl(20)，与首页卡片一致
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  rowIcon: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowRight: {
    alignItems: 'flex-end',
    gap: spacing.xs,
  },
  rowMain: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
  },
  rowSub: {
    fontSize: fontSize.sm,
  },
  rowNote: {
    fontSize: fontSize.xs,
    lineHeight: fontSize.xs + 5,
  },
  badge: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
  },
  recordBtn: {
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    minWidth: 64,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordBtnText: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
  },
  meta: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    fontSize: fontSize.xs,
    lineHeight: fontSize.xs + 5,
  },
  needCard: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.xxl,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.lg,
    gap: spacing.md,
  },
  needText: {
    fontSize: fontSize.md,
    lineHeight: 22,
  },
  needBtn: {
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  needBtnText: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
});
