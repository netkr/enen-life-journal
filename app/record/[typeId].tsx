/**
 * 快捷录入弹窗（M2b-2；2026-11-23 提交 2：补记 / 修改历史时间）。
 *
 * - 基础字段按 metricKind 渲染：duration（开始时间 + 可选结束时间，留空 = 进行中）、
 *   volume / measure（数量 + 单位）、count（次数）、text（字段即 detail 的名称字段）；
 * - **所有 metric_kind 都显示时间行**（duration 叫「开始时间」，其余叫「时间」）：
 *   显示「今天 / 昨天 / M月D日 + HH:MM」，点击依次弹出系统日期、时间选择器
 *   （DateTimePickerAndroid.open：先选日期、再选时间）。新增默认现在，
 *   编辑预填记录原来的时间——不再用「距现在多少分钟」表达；
 * - duration 的结束时间同样可选日期 + 时间，留空 = 进行中；只选时间时若早于
 *   开始时刻按次日处理（跨零点睡眠），界面上显示「次日 HH:MM」；文本输入
 *   （testID field-end）保留为兜底，口径与选择器一致；
 * - 时间校验全部走纯逻辑 src/logic/recordTime.ts（未来 / 生日 / 结束关系 /
 *   24 小时上限 / 进行中唯一性），每条都有单测与负例；
 * - record.detail 的额外字段由该类型 input_schema（JSON 数组字符串）决定：
 *   已知键渲染胶囊选项，其余键渲染文本输入；inputSchema 为 null / 脏数据时
 *   parseInputSchema 返回 []，表单退化为基础字段 + 备注，不崩；
 * - 保存：store.addRecord（写库 + 刷新 store）→ 返回上一页；数值非法（非数字 /
 *   负数 / count 非整数）显示 record-error 且不写库。
 * - 编辑模式（M2c）：URL 带 recordId 查询参数即编辑已有记录——预填现有值
 *   （数值 / 时间 / detail / 备注），保存走 updateRecord（updated_at 随之刷新），
 *   标题与按钮文案区分（「编辑XX」/「保存修改」），并提供删除按钮（软删 + 撤销）。
 */

import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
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

import { ConfirmDialog } from '../../src/components/ConfirmDialog.tsx';
import { DetailField } from '../../src/components/RecordFormFields.tsx';
import { detailLabel, parseInputSchema } from '../../src/components/recordSchema.ts';
import { getDb } from '../../src/db/expoAdapter.ts';
import {
  getActivityType,
  getActivityTypeIncludingDeleted,
  getRecordById,
  updateRecord,
} from '../../src/db/queries.ts';
import type { ActivityTypeRow, RecordRow } from '../../src/db/types.ts';
import { fmtNum, formatClock, lastValueText } from '../../src/logic/format.ts';
import {
  formatEndLabel,
  formatTimeLabel,
  localParts,
  parseEndText,
  resolveEndMs,
  validateRecordTime,
} from '../../src/logic/recordTime.ts';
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

/** 毫秒 → 本地 HH:MM（文本兜底输入框的回填） */
function hhmmOf(ms: number): string {
  const p = localParts(ms, -new Date(ms).getTimezoneOffset());
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
}

/**
 * 编辑模式标题的后半段：「M月D日 HH:mm」。
 * 跟随表单里当前选中的时间（startMs），保存后标题与落库时间一致。
 */
function editStamp(ms: number, offsetMinutes: number, clockFormat: '12' | '24'): string {
  const p = localParts(ms, offsetMinutes);
  return `${p.month}月${p.day}日 ${formatClock(ms, clockFormat, offsetMinutes)}`;
}

/**
 * 依次弹出系统「日期」与「时间」选择器（Android 命令式 API）：
 * 任一步取消则整体取消，不回调。时间取到后合并回同一个 Date 再回调毫秒。
 */
function pickDateTime(currentMs: number, onPicked: (ms: number) => void): void {
  DateTimePickerAndroid.open({
    value: new Date(currentMs),
    mode: 'date',
    onChange: (dateEvent, pickedDate) => {
      if (dateEvent.type !== 'set' || pickedDate === undefined) return;
      DateTimePickerAndroid.open({
        value: pickedDate,
        mode: 'time',
        is24Hour: true,
        onChange: (timeEvent, pickedTime) => {
          if (timeEvent.type !== 'set' || pickedTime === undefined) return;
          const merged = new Date(pickedDate);
          merged.setHours(pickedTime.getHours(), pickedTime.getMinutes(), 0, 0);
          onPicked(merged.getTime());
        },
      });
    },
  });
}

export default function RecordModal() {
  const { tokens } = useTokens();
  // 顶部安全区（edge-to-edge 下模态页铺满整屏）：头部行必须落在状态栏之下，
  // 否则 record-cancel 的点击被系统状态栏吞掉（M2c 实测 center y=88 点不到）
  const insets = useSafeAreaInsets();
  const addRecord = useAppStore((s) => s.addRecord);
  const deleteRecord = useAppStore((s) => s.deleteRecord);
  const baby = useAppStore((s) => s.baby);
  const ongoing = useAppStore((s) => s.ongoing);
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

  // 路由参数在弹窗生命周期内不变；DB 初始化已由根布局保证，这里同步读一次。
  // 编辑 / 查看历史记录时允许类型已被删除（项目管理软删后记录仍要能打开）；
  // **新增**记录仍然拒绝已删除的项目（getActivityType 过滤 is_deleted=0）。
  const [type] = useState<ActivityTypeRow | null>(() => {
    if (typeId === undefined) return null;
    try {
      const db = getDb();
      return isEdit
        ? getActivityTypeIncludingDeleted(db, typeId)
        : getActivityType(db, typeId);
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

  // 「现在」在打开表单时取一次：界面显示的时间与最终保存的时间保持一致
  const [nowMs] = useState(() => Date.now());
  /** 相对 UTC 的偏移分钟数（+08:00 → 480），与 recordTime 的约定一致 */
  const offsetMinutes = useMemo(() => -new Date(nowMs).getTimezoneOffset(), [nowMs]);

  // 开始时间（绝对毫秒）：新增 = 现在；编辑 = 记录原来的开始时间
  const [startMs, setStartMs] = useState(() => existing?.started_at ?? nowMs);
  // 结束时间（绝对毫秒，来自选择器）；null = 尚未用选择器选过
  const [endMs, setEndMs] = useState<number | null>(() => existing?.ended_at ?? null);
  // 文本兜底输入框的内容（HH:MM）；手动输入会清掉 endMs，两者不混用
  const [endText, setEndText] = useState(() => {
    if (existing === null || existing.ended_at === null) return '';
    return hhmmOf(existing.ended_at);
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
  // 删除确认框（自绘 Modal：Android 上 danger 按钮才有颜色）
  const [confirmDelete, setConfirmDelete] = useState(false);

  /** 结束时间当前解析出的绝对毫秒（选择器 > 文本兜底），用于「次日 HH:MM」提示与保存 */
  const resolvedEndMs = useMemo(() => {
    if (endMs !== null) return endMs;
    if (endText.trim() === '') return null;
    return parseEndText(startMs, endText, offsetMinutes);
  }, [endMs, endText, startMs, offsetMinutes]);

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
  const amountUnit = metricKind === 'volume' ? (type.unit ?? 'ml') : type.unit;
  const timeLabel = metricKind === 'duration' ? '开始时间' : '时间';

  const onDelete = () => {
    if (recordId === undefined) return;
    // 删除前二次确认（2026-11-23）：误删防护；确认后仍走软删 + 5 秒撤销窗口
    setConfirmDelete(true);
  };

  const confirmDeleteRecord = () => {
    setConfirmDelete(false);
    if (recordId === undefined) return;
    // 软删（is_deleted=1，绝不 DELETE）+ 开启 5 秒撤销窗口 → 返回上一页
    deleteRecord(recordId);
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  const onSave = () => {
    setError(null);
    const startedAt = startMs;
    // 非时长记录是瞬时事件：ended_at = started_at，
    // 绝不能留 null（getOngoingRecord 以 ended_at IS NULL 定义「进行中」）
    let endedAt: number | null = startedAt;
    let amount: number | null = null;
    let count: number | null = null;
    let unit: string | null = null;

    if (metricKind === 'duration') {
      if (endMs !== null) {
        endedAt = endMs;
      } else if (endText.trim() !== '') {
        // 文本兜底：HH:MM 锚在开始时间的同一本地日，早于开始时刻按次日处理
        endedAt = parseEndText(startedAt, endText, offsetMinutes);
        if (endedAt === null) {
          setError('结束时间格式应为 HH:MM（如 22:30）');
          return;
        }
      } else {
        endedAt = null; // 留空 = 进行中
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

    // 时间校验（纯逻辑，逐项有单测与负例）：未来 / 生日 / 结束关系 / 24 小时 /
    // 进行中唯一性。补记已结束的历史记录不会触发「已有进行中记录」冲突。
    const timeCheck = validateRecordTime({
      metricKind,
      startedAt,
      endedAt,
      nowMs: Date.now(),
      birthdayDate: baby?.birthdayDate ?? null,
      offsetMinutes,
      ongoingExists: ongoing !== null && ongoing.id !== recordId,
      isNew: !isEdit,
    });
    if (!timeCheck.ok) {
      setError(timeCheck.message);
      return;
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
        // 新增：保存后回上一页，首页底部弹出「已记录…」提示条（可修改 / 撤销）。
        // 关键值文案复用 format.ts 的 lastValueText（与卡片 / 时间轴同一套）。
        addRecord(payload, {
          typeName: type.name,
          valueText: lastValueText(type, {
            started_at: startedAt,
            ended_at: endedAt,
            amount,
            unit,
            count,
            detail: hasDetail ? JSON.stringify(detailObj) : null,
          }),
        });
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
          {isEdit ? `编辑${type.name} · ${editStamp(startMs, offsetMinutes, clockFormat)}` : type.name}
        </Text>
        <Pressable testID="record-cancel" onPress={onCancel} hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}>
          <Text style={[styles.cancelText, { color: tokens.textSecondary }]}>取消</Text>
        </Pressable>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        <View testID="record-form" style={styles.form}>
          {/* 时间行：所有 metric_kind 都显示（duration 叫「开始时间」） */}
          <Text style={[styles.label, { color: tokens.textSecondary }]}>{timeLabel}</Text>
          <View style={styles.timeRow}>
            <Pressable
              testID="field-start"
              onPress={() => pickDateTime(startMs, setStartMs)}
              style={[styles.timeBtn, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
              <Text style={[styles.timeText, { color: tokens.textPrimary }]}>
                {formatTimeLabel(startMs, nowMs, offsetMinutes, clockFormat)}
              </Text>
            </Pressable>
            {[5, 10, 15].map((m) => (
              <Pressable
                key={m}
                testID={`time-minus-${m}`}
                onPress={() => setStartMs((prev) => prev - m * 60_000)}
                style={[styles.minusBtn, { borderColor: tokens.border, backgroundColor: tokens.surface }]}>
                <Text style={[styles.minusText, { color: tokens.primaryText }]}>-{m}分钟</Text>
              </Pressable>
            ))}
          </View>

          {metricKind === 'duration' && (
            <>
              <Text style={[styles.label, { color: tokens.textSecondary }]}>
                结束时间（留空 = 进行中）
              </Text>
              <View style={styles.endRow}>
                <TextInput
                  testID="field-end"
                  value={endText}
                  onChangeText={(t) => {
                    setEndText(t);
                    setEndMs(null); // 手动输入优先于之前用选择器选过的值
                  }}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="HH:MM"
                  placeholderTextColor={tokens.textMuted}
                  style={[
                    styles.input,
                    styles.endInput,
                    { backgroundColor: tokens.surface, borderColor: tokens.border, color: tokens.textPrimary },
                  ]}
                />
                <Pressable
                  testID="field-end-pick"
                  onPress={() =>
                    pickDateTime(endMs ?? startMs, (ms) => {
                      // 只选了时间且早于开始时刻 → 按次日处理（跨零点睡眠）
                      const resolved = resolveEndMs(startMs, ms, offsetMinutes);
                      setEndMs(resolved);
                      setEndText(hhmmOf(resolved));
                    })
                  }
                  style={[styles.pickBtn, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
                  <Text style={[styles.pickText, { color: tokens.primaryText }]}>选择时间</Text>
                </Pressable>
              </View>
              {resolvedEndMs !== null && (
                <Text testID="field-end-hint" style={[styles.hint, { color: tokens.textSecondary }]}>
                  {formatEndLabel(startMs, resolvedEndMs, nowMs, offsetMinutes, clockFormat)}
                </Text>
              )}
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

      {/* 删除确认：自绘 Modal（danger 描边 / 文字），系统返回键 = 取消 */}
      <ConfirmDialog
        visible={confirmDelete}
        title="删除这条记录？"
        message="删除后 5 秒内可以撤销。"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={confirmDeleteRecord}
      />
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
  timeBtn: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    // 热区 ≥44dp（DESIGN.md §4）：视觉高度 8+21+8 ≈ 37，靠 hitSlop 补足不现实，
    // 这里直接给最小高度，确保时间行可点。
    minHeight: 44,
    justifyContent: 'center',
  },
  timeText: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
    fontVariant: ['tabular-nums'],
  },
  minusBtn: {
    borderRadius: radius.md,
    borderWidth: 1,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    minHeight: 44,
    justifyContent: 'center',
  },
  minusText: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
  },
  endRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  endInput: {
    flex: 1,
  },
  pickBtn: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    minHeight: 44,
    justifyContent: 'center',
  },
  pickText: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
  },
  hint: {
    fontSize: fontSize.sm,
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
