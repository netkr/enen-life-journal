/**
 * 项目管理（2026-11-23）：新增 / 删除 / 恢复 / 首页显示。
 *
 * - 入口：「我的」页的「项目管理」（testID mine-activity-types-link）；
 * - 列表按 group_key 分组（复用 src/logic/groups.ts 的组名与组顺序），
 *   每行 = 分组色圆底图标 + 名称 + 「首页显示」开关 + 删除按钮；
 * - 新建：名称（必填、去首尾空格、不能与未删除项目重名）、记录方式
 *   （次数 / 时长 / 数值 + 单位 / 文字）、分组（7 个内置分组）、
 *   预设图标（12 个，经 iconMap.ts 映射）。**颜色跟随分组**，不让用户自选；
 * - 删除：软删（UPDATE is_deleted=1，本仓库不使用 DELETE），内置项目同时置
 *   user_modified=1；历史记录保留，时间轴 / 搜索里仍可查看与编辑；
 * - 恢复：页面底部「已删除的项目」折叠区；
 * - 数据读取直接走 queries（页面聚焦时重读），写操作走 store 动作（顺带 refresh()
 *   刷新首页卡片 / 今日概览 / liveTypeIds）。
 */

import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ConfirmDialog } from '../src/components/ConfirmDialog.tsx';
import { iconNameFor } from '../src/components/iconMap.ts';
import { getDb } from '../src/db/expoAdapter.ts';
import { listAllActivityTypes } from '../src/db/queries.ts';
import type { ActivityTypeRow, MetricKind } from '../src/db/types.ts';
import {
  GROUP_KEYS,
  METRIC_KIND_OPTIONS,
  PRESET_ICON_KEYS,
  PRESET_ICON_LABELS,
  makeCustomTypeId,
  nextSortOrderForGroup,
  validateNewTypeDraft,
} from '../src/logic/activityTypes.ts';
import { GROUP_LABELS, groupLabelFor } from '../src/logic/groups.ts';
import { useAppStore } from '../src/store/useAppStore.ts';
import { fontSize, fontWeight, groupColor, radius, spacing } from '../src/theme/tokens.ts';
import { useTokens } from '../src/theme/useTokens.ts';

export default function ActivityTypesScreen() {
  const { tokens } = useTokens();
  const insets = useSafeAreaInsets();

  const addActivityType = useAppStore((s) => s.addActivityType);
  const deleteActivityType = useAppStore((s) => s.deleteActivityType);
  const restoreActivityType = useAppStore((s) => s.restoreActivityType);
  const setTypeShowOnHome = useAppStore((s) => s.setTypeShowOnHome);

  const [types, setTypes] = useState<ActivityTypeRow[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  // 删除确认框待删项目（null = 关闭）；确认框是自绘 Modal（danger 按钮）
  const [pendingDelete, setPendingDelete] = useState<ActivityTypeRow | null>(null);

  /** 从库重读全部类型（含已删除）；页面聚焦与每次写操作后调用 */
  const reload = useCallback(() => {
    try {
      setTypes(listAllActivityTypes(getDb()));
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );

  // 新建表单状态
  const [name, setName] = useState('');
  const [metricKind, setMetricKind] = useState<MetricKind>('count');
  const [groupKey, setGroupKey] = useState<string>('feeding');
  const [unit, setUnit] = useState('');
  const [iconKey, setIconKey] = useState<string>('sleep');
  const [formError, setFormError] = useState<string | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);

  const liveTypes = useMemo(() => types.filter((t) => t.is_deleted === 0), [types]);
  const deletedTypes = useMemo(() => types.filter((t) => t.is_deleted === 1), [types]);

  /** 按分组呈现（组顺序 = 组内最小 sort_order，与首页同一套逻辑） */
  const grouped = useMemo(() => {
    const byKey = new Map<string, ActivityTypeRow[]>();
    for (const t of liveTypes) {
      const list = byKey.get(t.group_key);
      if (list === undefined) byKey.set(t.group_key, [t]);
      else list.push(t);
    }
    const minSort = new Map<string, number>();
    for (const [key, list] of byKey) {
      minSort.set(key, Math.min(...list.map((t) => t.sort_order)));
    }
    return [...byKey.entries()]
      .map(([key, list]) => ({ groupKey: key, label: groupLabelFor(key), types: list }))
      .sort((a, b) => (minSort.get(a.groupKey) ?? 0) - (minSort.get(b.groupKey) ?? 0));
  }, [liveTypes]);

  const needsUnit = METRIC_KIND_OPTIONS.find((o) => o.kind === metricKind)?.needsUnit ?? false;

  const onSubmit = () => {
    setFormError(null);
    const check = validateNewTypeDraft({ name, metricKind, groupKey, unit, iconKey }, liveTypes);
    if (!check.ok) {
      setFormError(check.message);
      return;
    }
    addActivityType({
      id: makeCustomTypeId(
        types.map((t) => t.id),
        Date.now(),
        Math.random().toString(36).slice(2, 8),
      ),
      name: check.name,
      groupKey,
      iconKey,
      // 颜色跟随分组（分组键即色键），不让用户自选——对比度守卫继续成立
      colorKey: groupKey,
      metricKind,
      unit: check.unit,
      sortOrder: nextSortOrderForGroup(types, groupKey),
      showOnHome: 1,
    });
    setName('');
    setUnit('');
    setMetricKind('count');
    reload();
  };

  const confirmDelete = (type: ActivityTypeRow) => {
    setPendingDelete(type);
  };

  const doDelete = () => {
    const type = pendingDelete;
    setPendingDelete(null);
    if (type === null) return;
    deleteActivityType(type.id);
    reload();
  };

  const goBack = () => {
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  const renderRow = (type: ActivityTypeRow, deleted: boolean) => {
    const group = groupColor(tokens, type.group_key);
    return (
      <View
        key={type.id}
        testID={`type-row-${type.id}`}
        style={[styles.row, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
        <View style={[styles.rowIcon, { backgroundColor: group.tint }]}>
          <MaterialCommunityIcons name={iconNameFor(type.icon_key)} size={22} color={group.deep} />
        </View>
        <Text style={[styles.rowName, { color: tokens.textPrimary }]} numberOfLines={1}>
          {type.name}
        </Text>
        {deleted ? (
          <Pressable
            testID={`type-restore-${type.id}`}
            onPress={() => {
              restoreActivityType(type.id);
              reload();
            }}
            style={styles.rowAction}>
            <Text style={[styles.rowActionText, { color: tokens.primaryText }]}>恢复</Text>
          </Pressable>
        ) : (
          <View style={styles.rowRight}>
            <Text style={[styles.switchLabel, { color: tokens.textSecondary }]}>首页显示</Text>
            <Switch
              testID={`type-toggle-home-${type.id}`}
              value={type.show_on_home === 1}
              onValueChange={(v) => {
                setTypeShowOnHome(type.id, v);
                reload();
              }}
              trackColor={{ false: tokens.sunken, true: tokens.primary }}
              thumbColor={tokens.onPrimary}
            />
            <Pressable
              testID={`type-delete-${type.id}`}
              onPress={() => confirmDelete(type)}
              hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
              style={styles.rowAction}>
              <Text style={[styles.rowActionText, { color: tokens.danger }]}>删除</Text>
            </Pressable>
          </View>
        )}
      </View>
    );
  };

  return (
    <View
      testID="activity-types-screen"
      style={[styles.container, { backgroundColor: tokens.bg, paddingTop: insets.top + spacing.md }]}>
      <View style={styles.topBar}>
        <Pressable
          testID="activity-types-back"
          onPress={goBack}
          hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}>
          <Text style={[styles.backText, { color: tokens.primaryText }]}>‹ 返回</Text>
        </Pressable>
        <Text testID="activity-types-title" style={[styles.title, { color: tokens.textPrimary }]}>
          首页显示哪些项目
        </Text>
        <View style={styles.topBarSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {loadError !== null && (
          <Text testID="activity-types-error" style={[styles.error, { color: tokens.danger }]}>
            {loadError}
          </Text>
        )}

        {/* 新增项目 */}
        <View
          testID="activity-type-add"
          style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <Text style={[styles.sectionTitle, { color: tokens.textSecondary }]}>新增项目</Text>

          <Text style={[styles.fieldLabel, { color: tokens.textSecondary }]}>名称</Text>
          <TextInput
            testID="type-add-name"
            value={name}
            onChangeText={setName}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="例如：胃蛋白酶"
            placeholderTextColor={tokens.textMuted}
            style={[
              styles.input,
              { backgroundColor: tokens.bg, borderColor: tokens.border, color: tokens.textPrimary },
            ]}
          />

          <Text style={[styles.fieldLabel, { color: tokens.textSecondary }]}>记录方式</Text>
          <View style={styles.pillRow}>
            {METRIC_KIND_OPTIONS.map((option) => {
              const selected = option.kind === metricKind;
              return (
                <Pressable
                  key={option.kind}
                  testID={`type-add-kind-${option.kind}`}
                  onPress={() => setMetricKind(option.kind)}
                  style={[
                    styles.pill,
                    {
                      backgroundColor: selected ? tokens.sunken : tokens.bg,
                      borderColor: selected ? tokens.primary : tokens.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.pillText,
                      { color: selected ? tokens.primaryText : tokens.textSecondary },
                    ]}>
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {needsUnit && (
            <>
              <Text style={[styles.fieldLabel, { color: tokens.textSecondary }]}>单位</Text>
              <TextInput
                testID="type-add-unit"
                value={unit}
                onChangeText={setUnit}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="例如：ml / g"
                placeholderTextColor={tokens.textMuted}
                style={[
                  styles.input,
                  { backgroundColor: tokens.bg, borderColor: tokens.border, color: tokens.textPrimary },
                ]}
              />
            </>
          )}

          <Text style={[styles.fieldLabel, { color: tokens.textSecondary }]}>分组</Text>
          <View style={styles.pillRow}>
            {GROUP_KEYS.map((key) => {
              const selected = key === groupKey;
              return (
                <Pressable
                  key={key}
                  testID={`type-add-group-${key}`}
                  onPress={() => setGroupKey(key)}
                  style={[
                    styles.pill,
                    {
                      backgroundColor: selected ? tokens.sunken : tokens.bg,
                      borderColor: selected ? tokens.primary : tokens.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.pillText,
                      { color: selected ? tokens.primaryText : tokens.textSecondary },
                    ]}>
                    {GROUP_LABELS[key] ?? key}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.fieldLabel, { color: tokens.textSecondary }]}>图标</Text>
          <View style={styles.iconGrid}>
            {PRESET_ICON_KEYS.map((key) => {
              const selected = key === iconKey;
              const group = groupColor(tokens, groupKey);
              return (
                <Pressable
                  key={key}
                  testID={`type-add-icon-${key}`}
                  onPress={() => setIconKey(key)}
                  style={[
                    styles.iconCell,
                    {
                      backgroundColor: selected ? group.tint : tokens.bg,
                      borderColor: selected ? group.deep : tokens.border,
                    },
                  ]}>
                  <MaterialCommunityIcons
                    name={iconNameFor(key)}
                    size={22}
                    color={selected ? group.deep : tokens.textSecondary}
                  />
                  <Text
                    style={[
                      styles.iconLabel,
                      { color: selected ? group.deep : tokens.textMuted },
                    ]}>
                    {PRESET_ICON_LABELS[key] ?? key}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.hint, { color: tokens.textMuted }]}>
            颜色跟随分组，不需要单独选色。
          </Text>

          {formError !== null && (
            <Text testID="type-add-error" style={[styles.error, { color: tokens.danger }]}>
              {formError}
            </Text>
          )}

          <Pressable
            testID="type-add-submit"
            onPress={onSubmit}
            style={[styles.submitBtn, { backgroundColor: tokens.primary }]}>
            <Text style={[styles.submitText, { color: tokens.onPrimary }]}>添加项目</Text>
          </Pressable>
        </View>

        {/* 现有项目（按分组） */}
        {grouped.map((group) => (
          <View key={group.groupKey} style={styles.group}>
            <Text style={[styles.groupTitle, { color: tokens.textSecondary }]}>{group.label}</Text>
            <View style={styles.groupRows}>{group.types.map((t) => renderRow(t, false))}</View>
          </View>
        ))}

        {/* 已删除的项目（可恢复） */}
        <Pressable
          testID="type-deleted-toggle"
          onPress={() => setShowDeleted((v) => !v)}
          style={[styles.deletedToggle, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <Text style={[styles.deletedToggleText, { color: tokens.textSecondary }]}>
            {`已删除的项目（${deletedTypes.length}）${showDeleted ? ' ▲' : ' ▼'}`}
          </Text>
        </Pressable>
        {showDeleted && (
          <View testID="type-deleted-list" style={styles.groupRows}>
            {deletedTypes.length === 0 ? (
              <Text style={[styles.empty, { color: tokens.textMuted }]}>还没有删除过项目</Text>
            ) : (
              deletedTypes.map((t) => renderRow(t, true))
            )}
          </View>
        )}
      </ScrollView>

      {/* 删除项目确认：自绘 Modal（danger 描边 / 文字），系统返回键 = 取消 */}
      <ConfirmDialog
        visible={pendingDelete !== null}
        title={pendingDelete === null ? '' : `删除「${pendingDelete.name}」`}
        message="删除后历史记录会保留，可在时间轴查看；之后也能在「已删除的项目」里恢复。"
        onCancel={() => setPendingDelete(null)}
        onConfirm={doDelete}
      />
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
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  backText: {
    fontSize: fontSize.lg,
  },
  title: {
    fontSize: fontSize.xl,
    fontWeight: fontWeight.bold,
  },
  topBarSpacer: {
    minWidth: 44,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
  },
  card: {
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.lg,
    gap: spacing.xs,
  },
  sectionTitle: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
  },
  fieldLabel: {
    fontSize: fontSize.sm,
    marginTop: spacing.sm,
  },
  input: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: fontSize.lg,
    minHeight: 44,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  pill: {
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    minHeight: 40,
    justifyContent: 'center',
  },
  pillText: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
  },
  iconGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  iconCell: {
    width: '22%',
    minHeight: 56,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingVertical: spacing.xs,
  },
  iconLabel: {
    fontSize: fontSize.xs,
  },
  hint: {
    fontSize: fontSize.xs,
    marginTop: spacing.xs,
  },
  submitBtn: {
    borderRadius: radius.md,
    marginTop: spacing.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
    minHeight: 48,
    justifyContent: 'center',
  },
  submitText: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
  },
  group: {
    gap: spacing.sm,
  },
  groupTitle: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
  },
  groupRows: {
    gap: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 56,
  },
  rowIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowName: {
    flex: 1,
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
  },
  rowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  switchLabel: {
    fontSize: fontSize.xs,
  },
  rowAction: {
    minHeight: 44,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowActionText: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
  deletedToggle: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
    alignItems: 'center',
    marginTop: spacing.md,
  },
  deletedToggleText: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
  empty: {
    fontSize: fontSize.md,
    paddingVertical: spacing.md,
    textAlign: 'center',
  },
  error: {
    fontSize: fontSize.md,
    marginTop: spacing.xs,
  },
});
