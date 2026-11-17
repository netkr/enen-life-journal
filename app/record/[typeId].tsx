/**
 * 快捷录入弹窗（M2b-2）：app/record/[typeId]，presentation: 'modal'。
 *
 * - 基础字段按 metricKind 渲染：duration（开始时间 + 可选结束时间，留空 = 进行中）、
 *   volume / measure（数量 + 单位）、count（次数）、text（字段即 detail 的名称字段）；
 * - record.detail 的额外字段由该类型 input_schema（JSON 数组字符串）决定：
 *   已知键渲染胶囊选项，其余键渲染文本输入；inputSchema 为 null / 脏数据时
 *   parseInputSchema 返回 []，表单退化为基础字段 + 备注，不崩；
 * - 保存：store.addRecord（写库 + 刷新 store）→ 返回首页；数值非法（非数字 /
 *   负数 / count 非整数）显示 record-error 且不写库。
 */

import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
} from 'react-native';

import { DetailField } from '../../src/components/RecordFormFields.tsx';
import { detailLabel, parseInputSchema } from '../../src/components/recordSchema.ts';
import { getActivityType } from '../../src/db/queries.ts';
import type { ActivityTypeRow } from '../../src/db/types.ts';
import { useAppStore } from '../../src/store/useAppStore.ts';
import { fontSize, fontWeight, getTokens, radius, spacing } from '../../src/theme/tokens.ts';

/** 非负数字解析：合法返回数值；空 / 非数字 / 负数一律 null */
function parseNonNegativeNumber(text: string): number | null {
  const t = text.trim();
  if (!/^[0-9]+(\.[0-9]+)?$/.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) && v >= 0 ? v : null;
}

/** HH:MM → baseMs 所在本地日的该时刻毫秒；格式非法返回 null */
function hhmmToMs(baseMs: number, text: string): number | null {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text.trim());
  if (m === null) return null;
  const d = new Date(baseMs);
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  return d.getTime();
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export default function RecordModal() {
  const tokens = getTokens(useColorScheme());
  const addRecord = useAppStore((s) => s.addRecord);

  const params = useLocalSearchParams<{ typeId?: string | string[] }>();
  const typeId = Array.isArray(params.typeId) ? params.typeId[0] : params.typeId;

  // 路由参数在弹窗生命周期内不变；DB 初始化已由根布局保证，这里同步读一次
  const [type] = useState<ActivityTypeRow | null>(() => {
    if (typeId === undefined) return null;
    try {
      return getActivityType(typeId);
    } catch {
      return null;
    }
  });

  const detailKeys = useMemo(
    () => (type === null ? [] : parseInputSchema(type.input_schema)),
    [type],
  );

  const [startOffsetMin, setStartOffsetMin] = useState(0);
  const [endText, setEndText] = useState('');
  const [amountText, setAmountText] = useState('');
  const [countText, setCountText] = useState('1');
  const [detail, setDetail] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const onCancel = () => {
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  // 类型不存在（脏路由参数等）：显示错误 + 关闭入口，不渲染表单
  if (type === null) {
    return (
      <View style={[styles.container, { backgroundColor: tokens.bg }]}>
        <Text testID="record-error" style={[styles.error, { color: tokens.primary }]}>
          未找到该活动类型
        </Text>
        <Pressable testID="record-cancel" onPress={() => router.replace('/')} style={styles.cancelLink}>
          <Text style={[styles.cancelText, { color: tokens.textSecondary }]}>关闭</Text>
        </Pressable>
      </View>
    );
  }

  const metricKind = type.metric_kind;
  const startDate = new Date(Date.now() - startOffsetMin * 60_000);
  const startHHMM = `${pad2(startDate.getHours())}:${pad2(startDate.getMinutes())}`;
  const amountUnit = metricKind === 'volume' ? (type.unit ?? 'ml') : type.unit;

  const onSave = () => {
    setError(null);
    const now = Date.now();
    let startedAt = now;
    // 非时长记录是瞬时事件：ended_at = started_at，
    // 绝不能留 null（getOngoingRecord 以 ended_at IS NULL 定义「进行中」）
    let endedAt: number | null = now;
    let amount: number | null = null;
    let count: number | null = null;
    let unit: string | null = null;

    if (metricKind === 'duration') {
      startedAt = now - startOffsetMin * 60_000;
      endedAt = null; // 留空 = 进行中
      if (endText.trim() !== '') {
        endedAt = hhmmToMs(startedAt, endText);
        if (endedAt === null) {
          setError('结束时间格式应为 HH:MM（如 22:30）');
          return;
        }
        if (endedAt <= startedAt) {
          setError('结束时间必须晚于开始时间');
          return;
        }
      }
    } else if (metricKind === 'volume' || metricKind === 'measure') {
      const v = parseNonNegativeNumber(amountText);
      if (v === null) {
        setError('数量必须是数字且不小于 0');
        return;
      }
      amount = v;
      unit = type.unit;
    } else if (metricKind === 'count') {
      const c = parseNonNegativeNumber(countText);
      if (c === null || !Number.isInteger(c)) {
        setError('次数必须是整数且不小于 0');
        return;
      }
      count = c;
    }

    // detail：按 inputSchema 顺序收集非空值；全空则存 null
    const detailObj: Record<string, string> = {};
    for (const key of detailKeys) {
      const v = (detail[key] ?? '').trim();
      if (v !== '') detailObj[key] = v;
    }
    const hasDetail = Object.keys(detailObj).length > 0;

    try {
      addRecord({
        typeId: type.id,
        startedAt,
        endedAt,
        amount,
        unit,
        count,
        side: null,
        detail: hasDetail ? JSON.stringify(detailObj) : null,
        note: note.trim() === '' ? null : note.trim(),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  return (
    <View style={[styles.container, { backgroundColor: tokens.bg }]}>
      <View style={styles.header}>
        <Text testID="record-title" style={[styles.title, { color: tokens.textPrimary }]}>
          {type.name}
        </Text>
        <Pressable testID="record-cancel" onPress={onCancel} hitSlop={8}>
          <Text style={[styles.cancelText, { color: tokens.textSecondary }]}>取消</Text>
        </Pressable>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        <View testID="record-form" style={styles.form}>
          {metricKind === 'duration' && (
            <>
              <Text style={[styles.label, { color: tokens.textSecondary }]}>开始时间</Text>
              <View style={styles.timeRow}>
                <Text testID="field-start" style={[styles.timeText, { color: tokens.textPrimary }]}>
                  {startHHMM}
                </Text>
                {[5, 10, 15].map((m) => (
                  <Pressable
                    key={m}
                    testID={`time-minus-${m}`}
                    onPress={() => setStartOffsetMin(m)}
                    style={[styles.minusBtn, { borderColor: tokens.border, backgroundColor: tokens.surface }]}>
                    <Text style={[styles.minusText, { color: tokens.primary }]}>-{m}分钟</Text>
                  </Pressable>
                ))}
              </View>

              <Text style={[styles.label, { color: tokens.textSecondary }]}>
                结束时间（留空 = 进行中）
              </Text>
              <TextInput
                testID="field-end"
                value={endText}
                onChangeText={setEndText}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="HH:MM"
                placeholderTextColor={tokens.textMuted}
                style={[
                  styles.input,
                  { backgroundColor: tokens.surface, borderColor: tokens.border, color: tokens.textPrimary },
                ]}
              />
            </>
          )}

          {(metricKind === 'volume' || metricKind === 'measure') && (
            <>
              <Text style={[styles.label, { color: tokens.textSecondary }]}>
                数量{amountUnit === '' ? '' : `（${amountUnit}）`}
              </Text>
              <TextInput
                testID="field-amount"
                value={amountText}
                onChangeText={setAmountText}
                keyboardType="numeric"
                placeholderTextColor={tokens.textMuted}
                style={[
                  styles.input,
                  { backgroundColor: tokens.surface, borderColor: tokens.border, color: tokens.textPrimary },
                ]}
              />
            </>
          )}

          {metricKind === 'count' && (
            <>
              <Text style={[styles.label, { color: tokens.textSecondary }]}>次数</Text>
              <TextInput
                testID="field-count"
                value={countText}
                onChangeText={setCountText}
                keyboardType="numeric"
                placeholderTextColor={tokens.textMuted}
                style={[
                  styles.input,
                  { backgroundColor: tokens.surface, borderColor: tokens.border, color: tokens.textPrimary },
                ]}
              />
            </>
          )}

          {detailKeys.map((key) => (
            <DetailField
              key={key}
              detailKey={key}
              value={detail[key] ?? ''}
              onChange={(v) => setDetail((prev) => ({ ...prev, [key]: v }))}
            />
          ))}

          <Text style={[styles.label, { color: tokens.textSecondary }]}>备注</Text>
          <TextInput
            testID="field-note"
            value={note}
            onChangeText={setNote}
            autoCapitalize="none"
            autoCorrect={false}
            placeholderTextColor={tokens.textMuted}
            style={[
              styles.input,
              { backgroundColor: tokens.surface, borderColor: tokens.border, color: tokens.textPrimary },
            ]}
          />

          {error !== null && (
            <Text testID="record-error" style={[styles.error, { color: tokens.primary }]}>
              {error}
            </Text>
          )}

          {/* 保存放在表单尾部（随内容滚动）：短表单时远离输入法与手势条，
              冒烟脚本从 dump bounds 取坐标点击不会落到键盘上 */}
          <Pressable
            testID="record-save"
            onPress={onSave}
            style={[styles.saveBtn, { backgroundColor: tokens.primary }]}>
            <Text style={[styles.saveText, { color: tokens.onPrimary }]}>保存</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingTop: spacing.xl,
    paddingBottom: spacing.xl,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.sm,
  },
  title: {
    flex: 1,
    fontSize: fontSize.xl,
    fontWeight: fontWeight.bold,
  },
  cancelText: {
    fontSize: fontSize.md,
  },
  cancelLink: {
    padding: spacing.md,
    alignItems: 'center',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.lg,
  },
  form: {
    gap: spacing.sm,
  },
  label: {
    fontSize: fontSize.sm,
    marginTop: spacing.xs,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  timeText: {
    fontSize: fontSize.xl,
    fontWeight: fontWeight.bold,
    fontVariant: ['tabular-nums'],
    minWidth: 72,
  },
  minusBtn: {
    borderRadius: radius.md,
    borderWidth: 1,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
  },
  minusText: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
  },
  input: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: fontSize.lg,
  },
  error: {
    fontSize: fontSize.md,
    marginTop: spacing.xs,
  },
  saveBtn: {
    borderRadius: radius.md,
    marginTop: spacing.lg,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  saveText: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
  },
});
