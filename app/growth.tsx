/**
 * 生长曲线页（M3a，PRD §4.5）：WHO 2006 标准参考线 + 宝宝测量点。
 *
 * - 性别缺失（或生日缺失）时显示提示与跳档案页按钮，不渲染图表；
 *   性别在档案页设置后返回，本页 useFocusEffect 里的 loadGrowth 会重读档案，
 *   图表立即出现（无需手动刷新）；
 * - 指标选择器：体重-年龄 / 身高-年龄 / 头围-年龄 三个胶囊；
 * - 图表（GrowthChart，react-native-svg 自绘）：5 条参考线 + 测量点 +
 *   点详情（数值 / 百分位 / 月龄）；纵轴按 P3~P97 包络定标并对越界点夹取
 *   标注（策略与理由见 src/components/growthModel.ts 文件头）；
 * - 无测量点时图表上叠加空状态提示（去「全部活动」记录身高/体重/头围）；
 * - 测量点数据：record 表中 typeId 为 weight / height / head_circumference
 *   的未软删记录（store.loadGrowth → listGrowthMeasurements）；
 *   这三类是首页不展示的活动，唯一录入入口在「全部活动」页。
 * - 2026-11-22 改版第二轮：图表下方新增「最新一次测量」卡（testID growth-latest，
 *   数值 + 约 P 几 + 日期 · 月龄 + 「仅供参考，不作诊断」）与「测量历史」列表
 *   （testID growth-history，日期倒序、最多 10 条，点行 = 点图上那个点；
 *   超过 10 条给「查看全部」跳时间轴）。取数与文案规则在
 *   src/logic/growthSummary.ts（纯函数 + tests/growthSummary.test.ts）。
 * - 2026-11-25：图表上方新增「记身高 / 记体重 / 记头围」三个记录按钮
 *   （testID growth-add-height / growth-add-weight / growth-add-head，≥48dp），
 *   点开既有录入弹窗，保存返回后 useFocusEffect 的 loadGrowth 重读，曲线立即更新。
 *   对应活动类型被软删时该按钮置灰并提示可在「首页显示哪些项目」恢复
 *   （与疫苗页判断 vaccine 被删同一套 liveTypeIds 口径）。
 */

import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GrowthChart } from '../src/components/GrowthChart.tsx';
import {
  buildGrowthPoints,
  computeChartGeometry,
  clampToY,
  INDICATOR_LABEL,
  INDICATOR_SHORT,
  pointDetailText,
  sexOfGender,
} from '../src/components/growthModel.ts';
import type { Indicator } from '../src/logic/who.ts';
import { ageTextFor } from '../src/logic/age.ts';
import {
  headlineText,
  historyPreview,
  latestMeasurement,
  sublineText,
  type MeasurementLike,
} from '../src/logic/growthSummary.ts';
import { useAppStore } from '../src/store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../src/theme/tokens.ts';
import { useTokens } from '../src/theme/useTokens.ts';

/** 指标选项卡（testID 后缀 + 指标 key） */
const TABS: ReadonlyArray<{ key: string; indicator: Indicator }> = [
  { key: 'weight', indicator: 'weight_for_age' },
  { key: 'height', indicator: 'height_for_age' },
  { key: 'head', indicator: 'head_circumference_for_age' },
];

/**
 * 指标 → 记录类型 id（每行「编辑」按钮要跳 /record/{typeId}?recordId=…）。
 * 与 src/components/growthModel.ts 的 INDICATOR_BY_TYPE 互逆；写在本页是因为
 * 那个映射是私有常量，这里只需要「编辑跳转」这一件事。
 */
const TYPE_BY_INDICATOR: Readonly<Record<Indicator, string>> = {
  weight_for_age: 'weight',
  height_for_age: 'height',
  head_circumference_for_age: 'head_circumference',
};

/**
 * 记录按钮（2026-11-25）：身高 / 体重 / 头围 → 既有录入弹窗。
 * testID 固定（冒烟可定位）；类型 id 与活动类型的 id 一致（seed 约定）。
 */
const ADD_BUTTONS: ReadonlyArray<{ typeId: string; testID: string; label: string }> = [
  { typeId: 'height', testID: 'growth-add-height', label: '记身高' },
  { typeId: 'weight', testID: 'growth-add-weight', label: '记体重' },
  { typeId: 'head_circumference', testID: 'growth-add-head', label: '记头围' },
];

export default function GrowthScreen() {
  const { tokens } = useTokens();
  const insets = useSafeAreaInsets();
  const baby = useAppStore((s) => s.baby);
  const growthRecords = useAppStore((s) => s.growthRecords);
  const loadGrowth = useAppStore((s) => s.loadGrowth);
  // 记录按钮的可用性：身高 / 体重 / 头围项目被软删后按钮置灰（与疫苗页同一口径）。
  // liveTypeIds 来自 store（首页 refresh / 项目管理写操作后刷新）。
  const liveTypeIds = useAppStore((s) => s.liveTypeIds);

  useFocusEffect(
    useCallback(() => {
      loadGrowth();
    }, [loadGrowth]),
  );

  const [indicator, setIndicator] = useState<Indicator>('weight_for_age');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const sex = sexOfGender(baby?.gender);
  const birthday = baby?.birthdayDate ?? null;

  const points = useMemo(
    () => (sex === null || birthday === null ? [] : buildGrowthPoints(growthRecords, birthday, sex)),
    [growthRecords, birthday, sex],
  );
  const indicatorPoints = useMemo(
    () => points.filter((p) => p.indicator === indicator),
    [points, indicator],
  );
  const selected = useMemo(
    () => indicatorPoints.find((p) => p.recordId === selectedId) ?? null,
    [indicatorPoints, selectedId],
  );
  // 图表几何（轴范围 + 参考线采样）：页面与图表共享，点详情的
  // 「超出范围」标注据此计算，保证与绘制一致
  const geometry = useMemo(
    () => (sex === null || birthday === null ? null : computeChartGeometry(indicator, sex, points)),
    [sex, birthday, indicator, points],
  );

  // 当前指标的「最新一次」与「测量历史」（2026-11-22 第二轮）：
  // 取数与文案规则全在 src/logic/growthSummary.ts（纯函数 + 单测）。
  // 必须放在下面「性别未设置」早返回之前，保持 hooks 调用顺序稳定。
  const measurements = useMemo<MeasurementLike[]>(
    () =>
      indicatorPoints.map((p) => ({
        recordId: p.recordId,
        indicator: p.indicator,
        ageMonths: p.ageMonths,
        amount: p.value,
        unit: p.unit,
        dateKey: p.dateKey,
        percentile: p.percentile,
      })),
    [indicatorPoints],
  );
  const latest = useMemo(() => latestMeasurement(measurements, indicator), [measurements, indicator]);
  const history = useMemo(() => historyPreview(measurements, indicator), [measurements, indicator]);

  const goBack = () => {
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  const header = (
    <View style={styles.topBar}>
      <Pressable testID="growth-back" onPress={goBack} hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}>
        <Text style={[styles.backText, { color: tokens.primaryText }]}>‹ 返回</Text>
      </Pressable>
      <Text style={[styles.title, { color: tokens.textPrimary }]}>生长曲线</Text>
      <View style={styles.topBarSpacer} />
    </View>
  );

  // 性别未设置：WHO 男女标准不同，必须先设置才能对照；不渲染图表。
  // （生日由档案页保存校验保证存在；null 分支只是防御脏数据，提示同一入口。）
  if (sex === null || birthday === null) {
    return (
      <View
        testID="growth-screen"
        style={[styles.container, { backgroundColor: tokens.bg, paddingTop: insets.top + spacing.md }]}>
        {header}
        <View style={[styles.needGender, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <Text testID="growth-need-gender" style={[styles.needGenderText, { color: tokens.textPrimary }]}>
            还没有设置宝宝性别。WHO 生长标准分男女两套，需要先在档案里设置性别，才能对照生长曲线。
          </Text>
          <Pressable
            testID="growth-goto-profile"
            onPress={() => router.push('/profile')}
            style={[styles.needGenderBtn, { backgroundColor: tokens.primary }]}>
            <Text style={[styles.needGenderBtnText, { color: tokens.onPrimary }]}>去设置档案</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const onSelectPoint = (recordId: string | null) => setSelectedId(recordId);

  let detailText: string | null = null;
  if (selected !== null && geometry !== null) {
    try {
      const clampState = clampToY(selected.value, geometry.yDomain.min, geometry.yDomain.max).state;
      detailText = pointDetailText(
        selected,
        INDICATOR_SHORT[selected.indicator],
        ageTextFor(birthday, selected.dateKey),
        clampState,
      );
    } catch {
      detailText = null;
    }
  }

  return (
    <View
      testID="growth-screen"
      style={[styles.container, { backgroundColor: tokens.bg, paddingTop: insets.top + spacing.md }]}>
      {header}

      <View style={styles.tabs}>
        {TABS.map((t) => {
          const active = t.indicator === indicator;
          return (
            <Pressable
              key={t.key}
              testID={`curve-tab-${t.key}`}
              onPress={() => {
                setIndicator(t.indicator);
                setSelectedId(null);
              }}
              style={[
                styles.tab,
                { borderColor: tokens.border },
                active ? { backgroundColor: tokens.primary, borderColor: tokens.primary } : { backgroundColor: tokens.surface },
              ]}>
              <Text
                style={[
                  styles.tabText,
                  active ? { color: tokens.onPrimary, fontWeight: fontWeight.semibold } : { color: tokens.textPrimary },
                ]}>
                {INDICATOR_LABEL[t.indicator]}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {/* 记录按钮（2026-11-25）：图表上方一排三个，≥48dp；不论有没有数据都可见。
            对应项目被软删时置灰并提示恢复入口（恢复后回到本页按钮恢复可点）。 */}
        <View style={styles.addRow}>
          {ADD_BUTTONS.map((btn) => {
            const deleted = !liveTypeIds.includes(btn.typeId);
            return (
              <Pressable
                key={btn.typeId}
                testID={btn.testID}
                disabled={deleted}
                accessibilityRole="button"
                accessibilityLabel={deleted ? `${btn.label}（项目已删除）` : btn.label}
                onPress={() => router.push(`/record/${btn.typeId}`)}
                style={[
                  styles.addBtn,
                  {
                    backgroundColor: deleted ? tokens.sunken : tokens.surface,
                    borderColor: tokens.border,
                  },
                ]}>
                <Text
                  style={[
                    styles.addBtnText,
                    { color: deleted ? tokens.textMuted : tokens.primaryText },
                  ]}>
                  {btn.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {ADD_BUTTONS.some((btn) => !liveTypeIds.includes(btn.typeId)) && (
          <Text testID="growth-add-deleted-hint" style={[styles.addHint, { color: tokens.textSecondary }]}>
            测量项目已在『首页显示哪些项目』中删除，可在那里恢复。
          </Text>
        )}

        <View>
          {/* geometry 为 null 仅在性别/生日缺失时可能（上面已拦截），此处
              恒非空；条件渲染只为满足类型，不改变行为 */}
          {geometry !== null && (
            <GrowthChart
              indicator={indicator}
              label={INDICATOR_LABEL[indicator]}
              points={points}
              geometry={geometry}
              selectedId={selectedId}
              onSelectPoint={onSelectPoint}
            />
          )}
          {indicatorPoints.length === 0 && (
            <View pointerEvents="none" style={styles.emptyOverlay}>
              <Text testID="growth-empty" style={[styles.emptyText, { color: tokens.textSecondary }]}>
                还没有测量记录。点上面的按钮记一次身高或体重，这里就会画出宝宝的曲线。
              </Text>
            </View>
          )}
        </View>

        {selected !== null && detailText !== null && (
          <View
            testID="growth-point-detail"
            style={[styles.detail, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
            <Text style={[styles.detailText, { color: tokens.textPrimary }]}>{detailText}</Text>
          </View>
        )}

        <Text testID="growth-point-count" style={[styles.pointCount, { color: tokens.textSecondary }]}>
          {indicatorPoints.length} 个测量点
        </Text>

        {/* 最新一次测量（2026-11-22 第二轮）：数值 + 单位 + 约 P 几 + 日期 · 月龄。
            百分位只显示「约 P*」，并配一行「仅供参考，不作诊断」小字；
            没有测量点（latest === null）时整块不渲染。 */}
        {latest !== null && (
          <View
            testID="growth-latest"
            style={[styles.latestCard, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
            <Text style={[styles.latestHeadline, { color: tokens.textPrimary }]}>{headlineText(latest)}</Text>
            <Text style={[styles.latestSubline, { color: tokens.textSecondary }]}>{sublineText(latest)}</Text>
            <Text style={[styles.latestNote, { color: tokens.textMuted }]}>仅供参考，不作诊断</Text>
          </View>
        )}

        {/* 测量历史（当前指标，日期倒序，最多 10 条；点某行 = 点图上那个点） */}
        {history.rows.length > 0 && (
          <View testID="growth-history" style={styles.history}>
            <Text style={[styles.historyTitle, { color: tokens.textSecondary }]}>测量历史</Text>
            {history.rows.map((row) => {
              const isSelected = row.recordId === selectedId;
              return (
                <View
                  key={row.recordId}
                  style={[
                    styles.historyRow,
                    { backgroundColor: tokens.surface, borderColor: isSelected ? tokens.primary : tokens.border },
                  ]}>
                  <Pressable
                    testID={`growth-history-row-${row.recordId}`}
                    onPress={() => setSelectedId(row.recordId)}
                    accessibilityLabel={`${row.dateKey}，${headlineText(row)}`}
                    style={styles.historyRowMain}>
                    <Text style={[styles.historyDate, { color: tokens.textSecondary }]}>{row.dateKey}</Text>
                    <Text style={[styles.historyValue, { color: tokens.textPrimary }]}>{headlineText(row)}</Text>
                  </Pressable>
                  {/* 每行右侧的「编辑」：直接进编辑表单改这次测量（录错了不用先去时间轴找） */}
                  <Pressable
                    testID={`growth-history-edit-${row.recordId}`}
                    onPress={() =>
                      router.push(`/record/${TYPE_BY_INDICATOR[row.indicator]}?recordId=${row.recordId}`)
                    }
                    accessibilityLabel={`编辑 ${row.dateKey} 的测量`}
                    style={styles.historyEditBtn}>
                    <Text style={[styles.historyEditText, { color: tokens.primaryText }]}>编辑</Text>
                  </Pressable>
                </View>
              );
            })}
            {history.hiddenCount > 0 && (
              <Pressable
                testID="growth-history-more"
                onPress={() => router.push('/timeline')}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={[styles.moreBtn, { borderColor: tokens.border, backgroundColor: tokens.surface }]}>
                <Text style={[styles.moreBtnText, { color: tokens.primaryText }]}>
                  查看全部（共 {history.rows.length + history.hiddenCount} 条）
                </Text>
              </Pressable>
            )}
          </View>
        )}

        <Text style={[styles.attribution, { color: tokens.textMuted }]}>
          参考线数据来源：WHO Child Growth Standards (2006)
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
  tabs: {
    flexDirection: 'row',
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  tab: {
    flex: 1,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingVertical: spacing.sm,
    alignItems: 'center',
  },
  tabText: {
    fontSize: fontSize.md,
  },
  content: {
    paddingBottom: spacing.xxl,
  },
  // 记录按钮（2026-11-25）：图表上方一排三格，每格 ≥48dp 高、整格可点
  addRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
  },
  addBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtnText: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
  addHint: {
    marginTop: spacing.sm,
    marginHorizontal: spacing.lg,
    fontSize: fontSize.sm,
    lineHeight: 18,
  },
  emptyOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  emptyText: {
    fontSize: fontSize.md,
    textAlign: 'center',
    backgroundColor: 'rgba(255,255,255,0.85)',
    borderRadius: radius.md,
    padding: spacing.md,
  },
  detail: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
  },
  detailText: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
  pointCount: {
    marginTop: spacing.md,
    marginHorizontal: spacing.lg,
    fontSize: fontSize.md,
  },
  // 最新一次测量卡（2026-11-22 第二轮）：surface + 发丝边框 + radius.xl，不加阴影
  latestCard: {
    marginTop: spacing.md,
    marginHorizontal: spacing.lg,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
    gap: 2,
  },
  latestHeadline: {
    fontSize: fontSize.xxl,
    lineHeight: 26,
    fontWeight: fontWeight.semibold,
  },
  latestSubline: {
    fontSize: fontSize.sm,
    lineHeight: 18,
  },
  latestNote: {
    fontSize: fontSize.xs,
    lineHeight: 16,
  },
  // 测量历史：小标题 13px textSecondary（沿用首页分组小标题），行卡片 surface + 发丝边框
  history: {
    marginTop: spacing.lg,
    marginHorizontal: spacing.lg,
    gap: spacing.xs,
  },
  historyTitle: {
    fontSize: fontSize.sm,
    marginBottom: spacing.xs,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: 48,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
  },
  historyRowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 44,
  },
  historyEditBtn: {
    // 44dp 热区（DESIGN.md §4）：视觉上只是一个文字按钮，热区靠 min 尺寸保证
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyEditText: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
  },
  historyDate: {
    fontSize: fontSize.sm,
  },
  historyValue: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
  moreBtn: {
    marginTop: spacing.sm,
    minHeight: 48,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreBtnText: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
  attribution: {
    marginTop: spacing.sm,
    marginHorizontal: spacing.lg,
    fontSize: fontSize.xs,
  },
  needGender: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.xxl,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.lg,
    gap: spacing.md,
  },
  needGenderText: {
    fontSize: fontSize.md,
    lineHeight: 22,
  },
  needGenderBtn: {
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  needGenderBtnText: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
});
