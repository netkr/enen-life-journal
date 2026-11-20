/**
 * 快捷录入弹窗（M2b-2）：app/record/[typeId]，presentation: 'modal'。
 *
 * - 基础字段按 metricKind 渲染：duration（开始时间 + 可选结束时间，留空 = 进行中）、
 *   volume / measure（数量 + 单位）、count（次数）、text（字段即 detail 的名称字段）；
 * - record.detail 的额外字段由该类型 input_schema（JSON 数组字符串）决定：
 *   已知键渲染胶囊选项，其余键渲染文本输入；inputSchema 为 null / 脏数据时
 *   parseInputSchema 返回 []，表单退化为基础字段 + 备注，不崩；
 * - 保存：store.addRecord（写库 + 刷新 store）→ 返回上一页；数值非法（非数字 /
 *   负数 / count 非整数）显示 record-error 且不写库。
 * - 编辑模式（M2c）：URL 带 recordId 查询参数即编辑已有记录——预填现有值
 *   （数值 / 时间 / detail / 备注），保存走 updateRecord（updated_at 随之刷新），
 *   标题与按钮文案区分（「编辑XX」/「保存修改」），并提供删除按钮（软删 + 撤销）。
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
} from 'react-native';

import { DetailField } from '../../src/components/RecordFormFields.tsx';
import { detailLabel, parseInputSchema } from '../../src/components/recordSchema.ts';
import { getDb } from '../../src/db/expoAdapter.ts';
import { getActivityType, getRecordById, updateRecord } from '../../src/db/queries.ts';
import type { ActivityTypeRow, RecordRow } from '../../src/db/types.ts';
import { fmtNum, formatClock } from '../../src/logic/format.ts';
import { resolveClockFormat, useAppStore } from '../../src/store/useAppStore.ts';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fontSize, fontWeight, radius, spacing } from '../../src/theme/tokens.ts';
import { useTokens } from '../../src/theme/useTokens.ts';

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
  const { tokens } = useTokens();
  // 顶部安全区（edge-to-edge 下模态页铺满整屏）：头部行必须落在状态栏之下，
  // 否则 record-cancel 的点击被系统状态栏吞掉（M2c 实测 center y=88 点不到）
  const insets = useSafeAreaInsets();
  const addRecord = useAppStore((s) => s.addRecord);
  const deleteRecord = useAppStore((s) => s.deleteRecord);
  // 时间显示（M5a）：按用户设置的时间格式渲染（'system' 时跟随系统 12/24 小时制）。
  // hook 必须在任何 early return 之前调用。
  const clockFormat = resolveClockFormat(useAppStore((s) => s.settings.timeFormat));

  const params = useLocalSearchParams<{
    typeId?: string | string[];
    recordId?: string | string[];
    /** 疫苗计划页带参预填（PRD §4.6 / D5）：仅新增模式生效，编辑模式不覆盖 */
    vaccineName?: string | string[];
    doseNumber?: string | string[];
  }>();
  const typeId = Array.isArray(params.typeId) ? params.typeId[0] : params.typeId;
  const recordId = Array.isArray(params.recordId) ? params.recordId[0] : params.recordId;
  const vaccineNameParam = Array.isArray(params.vaccineName) ? params.vaccineName[0] : params.vaccineName;
  const doseNumberParam = Array.isArray(params.doseNumber) ? params.doseNumber[0] : params.doseNumber;
  // 带 recordId 查询参数即编辑模式
  const isEdit = recordId !== undefined;

  // 路由参数在弹窗生命周期内不变；DB 初始化已由根布局保证，这里同步读一次
  const [type] = useState<ActivityTypeRow | null>(() => {
    if (typeId === undefined) return null;
    try {
      return getActivityType(getDb(), typeId);
    } catch {
      return null;
    }
  });

  // 编辑模式：读待编辑记录（已软删 / 不存在时为 null，下方按错误处理）
  const [existing] = useState<RecordRow | null>(() => {
    if (recordId === undefined) return null;
    try {
      return getRecordById(getDb(), recordId);
    } catch {
      return null;
    }
  });

  const detailKeys = useMemo(
    () => (type === null ? [] : parseInputSchema(type.input_schema)),
    [type],
  );

  // 预填（编辑模式）：开始时间以「距现在的分钟数」表达（新增模式 offset=0 行为不变）
  const [startOffsetMin, setStartOffsetMin] = useState(() =>
    existing === null ? 0 : Math.max(0, Math.round((Date.now() - existing.started_at) / 60_000)),
  );
  const [endText, setEndText] = useState(() => {
    if (existing === null || existing.ended_at === null) return '';
    const d = new Date(existing.ended_at);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  });
  const [amountText, setAmountText] = useState(() =>
    existing === null || existing.amount === null ? '' : fmtNum(existing.amount),
  );
  const [countText, setCountText] = useState(() =>
    existing === null || existing.count === null ? '1' : fmtNum(existing.count),
  );
  const [detail, setDetail] = useState<Record<string, string>>(() => {
    const fromRecord = (): Record<string, string> => {
      if (existing === null || existing.detail === null) return {};
      try {
        const parsed: unknown = JSON.parse(existing.detail);
        if (parsed === null || typeof parsed !== 'object') return {};
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === 'string') out[k] = v;
        }
        return out;
      } catch {
        return {};
      }
    };
    if (existing !== null) return fromRecord(); // 编辑模式：保持记录已有值，不覆盖
    // 新增模式：疫苗计划页带参预填（仅当该类型 detailKeys 含对应键时生效，
    // 其他类型传了参数也无害）
    const pre = fromRecord();
    if (vaccineNameParam !== undefined && detailKeys.includes('vaccineName')) {
      pre.vaccineName = vaccineNameParam;
    }
    if (doseNumberParam !== undefined && detailKeys.includes('doseNumber')) {
      pre.doseNumber = doseNumberParam;
    }
    return pre;
  });
  const [note, setNote] = useState(() => existing?.note ?? '');
  const [error, setError] = useState<string | null>(null);

  const onCancel = () => {
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  // 类型不存在（脏路由参数等）：显示错误 + 关闭入口，不渲染表单；
  // 编辑模式同理：待编辑记录不存在或已删除时不渲染表单
  if (type === null || (isEdit && existing === null)) {
    return (
      <View
        style={[
          styles.container,
          { backgroundColor: tokens.bg, paddingTop: insets.top + spacing.xl },
        ]}>
        <Text
          testID="record-error"
          style={[styles.error, { color: tokens.danger }]}>
          {type === null ? '未找到该活动类型' : '记录不存在或已删除'}
        </Text>
        <Pressable testID="record-cancel" onPress={() => router.replace('/')} style={styles.cancelLink}>
          <Text style={[styles.cancelText, { color: tokens.textSecondary }]}>关闭</Text>
        </Pressable>
      </View>
    );
  }

  const metricKind = type.metric_kind;
  const startDate = new Date(Date.now() - startOffsetMin * 60_000);
  const startClockText = formatClock(startDate.getTime(), clockFormat);
  const amountUnit = metricKind === 'volume' ? (type.unit ?? 'ml') : type.unit;

  const onDelete = () => {
    if (recordId === undefined) return;
    // 软删（is_deleted=1，绝不 DELETE）+ 开启 5 秒撤销窗口 → 返回时间轴
    deleteRecord(recordId);
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  const onSave = () => {
    setError(null);
    const now = Date.now();
    // 新增模式 startOffsetMin=0 → startedAt=now（与原行为一致）；
    // 编辑模式 offset 预填为距原开始时间的分钟数 → startedAt ≈ 原开始时间
    const startedAt = now - startOffsetMin * 60_000;
    // 非时长记录是瞬时事件：ended_at = started_at，
    // 绝不能留 null（getOngoingRecord 以 ended_at IS NULL 定义「进行中」）
    let endedAt: number | null = startedAt;
    let amount: number | null = null;
    let count: number | null = null;
    let unit: string | null = null;

    if (metricKind === 'duration') {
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

    const payload = {
      typeId: type.id,
      startedAt,
      endedAt,
      amount,
      unit,
      count,
      side: existing?.side ?? null,
      detail: hasDetail ? JSON.stringify(detailObj) : null,
      note: note.trim() === '' ? null : note.trim(),
    };

    try {
      if (isEdit && recordId !== undefined) {
        // 编辑：走 updateRecord（updated_at 由查询层刷新），不走 insert
        updateRecord(getDb(), recordId, payload);
        useAppStore.getState().refresh();
      } else {
        addRecord(payload);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: tokens.bg, paddingTop: insets.top + spacing.xl },
      ]}>
      <View style={styles.header}>
        <Text testID="record-title" style={[styles.title, { color: tokens.textPrimary }]}>
          {isEdit ? `编辑${type.name}` : type.name}
        </Text>
        <Pressable testID="record-cancel" onPress={onCancel} hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}>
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
                  {startClockText}
                </Text>
                {[5, 10, 15].map((m) => (
                  <Pressable
                    key={m}
                    testID={`time-minus-${m}`}
                    onPress={() => setStartOffsetMin(m)}
                    style={[styles.minusBtn, { borderColor: tokens.border, backgroundColor: tokens.surface }]}>
                    <Text style={[styles.minusText, { color: tokens.primaryText }]}>-{m}分钟</Text>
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
            <Text testID="record-error" style={[styles.error, { color: tokens.danger }]}>
              {error}
            </Text>
          )}

          {/* 保存放在表单尾部（随内容滚动）：短表单时远离输入法与手势条，
              冒烟脚本从 dump bounds 取坐标点击不会落到键盘上 */}
          <Pressable
            testID="record-save"
            onPress={onSave}
            style={[styles.saveBtn, { backgroundColor: tokens.primary }]}>
            <Text style={[styles.saveText, { color: tokens.onPrimary }]}>
              {isEdit ? '保存修改' : '保存'}
            </Text>
          </Pressable>

          {/* 删除（仅编辑模式）：放在表单尾部而非头部——与 record-save 同一可靠
              区域（远离输入法与手势条）；头部行已有安全区处理，不再被状态栏遮挡 */}
          {isEdit && (
            <Pressable testID="record-delete" onPress={onDelete} style={styles.deleteBtn}>
              <Text style={[styles.deleteText, { color: tokens.danger }]}>删除这条记录</Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    // 顶部安全区由组件内 insets.top + spacing.xl 内联提供（两条渲染路径共用）：
    // 固定 paddingTop: spacing.xl 只有 20dp，头部会落进状态栏条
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
  deleteBtn: {
    marginTop: spacing.sm,
    alignItems: 'center',
    paddingVertical: spacing.sm,
  },
  deleteText: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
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
