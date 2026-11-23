/**
 * 时间轴的每日汇总卡（M2c，PRD §4.4）。
 *
 * - 头部：日期 + 该日宝宝的精确年龄（ageTextFor，比较日 = 该日；无档案不显示）；
 * - 摘要行：按类型汇总（睡眠：2次，11小时45分钟 / 配方奶：3次，430 ml / 小便：5次），
 *   单个 Text 节点用 \n 分行（uiautomator dump 可整段断言）；
 * - 摘要行可点击展开 / 收起当天逐条明细（默认收起，保持列表短）；
 * - 明细单条：HH:mm + 类型名 + 关键值（关键值复用 format.ts 的 lastValueText）。
 */

import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ageTextFor } from '../logic/age.ts';
import { fmtNum, formatClock, formatDurationText, lastValueText } from '../logic/format.ts';
import type { ActivityTypeRow, RecordRow } from '../db/types.ts';
import { resolveClockFormat, useAppStore } from '../store/useAppStore.ts';
import {
  fontSize,
  fontWeight,
  radius,
  spacing,
} from '../theme/tokens.ts';
import { useTokens } from '../theme/useTokens.ts';

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'] as const;

/** YYYY-MM-DD → 「2026年11月18日 周三」 */
function dayLabel(dateKey: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (m === null) return dateKey;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return `${Number(m[1])}年${Number(m[2])}月${Number(m[3])}日 周${WEEKDAYS[d.getDay()]}`;
}

/** 单个类型在某天的汇总文案 */
function summaryLine(type: ActivityTypeRow | null, recs: RecordRow[]): string {
  const name = type?.name ?? '记录';
  if (type !== null && type.metric_kind === 'count') {
    // 次数类型按各条记录的次数求和（缺省按 1 次计）：小便：5次
    const n = recs.reduce((s, r) => s + (r.count ?? 1), 0);
    return `${name}：${n}次`;
  }
  const count = recs.length;
  if (type !== null && type.metric_kind === 'duration') {
    // 只累计已结束的时长；进行中的次数计入但时长不计
    const durMs = recs.reduce(
      (s, r) => s + (r.ended_at === null ? 0 : r.ended_at - r.started_at),
      0,
    );
    return durMs > 0 ? `${name}：${count}次，${formatDurationText(durMs)}` : `${name}：${count}次`;
  }
  if (type !== null && (type.metric_kind === 'volume' || type.metric_kind === 'measure')) {
    const amount = recs.reduce((s, r) => s + (r.amount ?? 0), 0);
    const suffix = type.unit === null ? '' : ` ${type.unit}`;
    return amount > 0 ? `${name}：${count}次，${fmtNum(amount)}${suffix}` : `${name}：${count}次`;
  }
  return `${name}：${count}次`;
}

export function TimelineDayCard({
  dateKey,
  records,
  types,
  birthday,
  onEditRecord,
}: {
  dateKey: string;
  records: RecordRow[];
  types: ActivityTypeRow[];
  /** 宝宝生日（YYYY-MM-DD）；null 时不显示年龄段 */
  birthday: string | null;
  onEditRecord: (record: RecordRow) => void;
}) {
  const { tokens } = useTokens();
  const [expanded, setExpanded] = useState(false);
  // 时间格式（M5a）：'system' 时按系统 hourCycle 解析成 12 / 24 小时制
  const timeFormat = useAppStore((s) => s.settings.timeFormat);
  const clockFormat = resolveClockFormat(timeFormat);

  const typeById = useMemo(() => new Map(types.map((t) => [t.id, t])), [types]);

  const summaryText = useMemo(() => {
    // 先按出现顺序聚合类型，再按类型的 sort_order 排序输出
    const groups = new Map<string, RecordRow[]>();
    for (const r of records) {
      const list = groups.get(r.type_id);
      if (list === undefined) groups.set(r.type_id, [r]);
      else list.push(r);
    }
    const entries = [...groups.entries()].sort((a, b) => {
      const sa = typeById.get(a[0])?.sort_order ?? Number.MAX_SAFE_INTEGER;
      const sb = typeById.get(b[0])?.sort_order ?? Number.MAX_SAFE_INTEGER;
      return sa - sb;
    });
    return entries.map(([typeId, recs]) => summaryLine(typeById.get(typeId) ?? null, recs)).join('\n');
  }, [records, typeById]);

  let ageText: string | null = null;
  if (birthday !== null) {
    try {
      ageText = ageTextFor(birthday, dateKey);
    } catch {
      ageText = null; // 脏数据（记录早于生日等）不显示年龄段，不崩
    }
  }

  return (
    <View
      testID={`day-card-${dateKey}`}
      style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
      <Pressable
        testID={`day-head-${dateKey}`}
        onPress={() => setExpanded((v) => !v)}
        style={styles.head}>
        <View style={styles.headRow}>
          <Text style={[styles.date, { color: tokens.textPrimary }]}>{dayLabel(dateKey)}</Text>
          {ageText !== null && (
            <Text style={[styles.age, { color: tokens.textSecondary }]}>{ageText}</Text>
          )}
        </View>
        <Text testID={`day-summary-${dateKey}`} style={[styles.summary, { color: tokens.textSecondary }]}>
          {summaryText}
        </Text>
        {/* 收起时的操作提示（很淡）：告诉用户明细可以点开，并且能改能删——
            之前入口太深、没有任何提示，用户找不到编辑入口（2026-11-23）。 */}
        {!expanded && (
          <Text testID={`day-hint-${dateKey}`} style={[styles.hint, { color: tokens.textMuted }]}>
            点开查看明细，可修改或删除
          </Text>
        )}
      </Pressable>

      {expanded && (
        <View style={styles.details}>
          {records.map((r) => {
            const type = typeById.get(r.type_id) ?? null;
            const value = type === null ? '' : lastValueText(type, r);
            // 单条明细 = 一个 Text 节点（HH:mm + 类型名 + 关键值）：
            // testID 与文本同节点，uiautomator dump 可按文本定位并取坐标点击
            return (
              <Pressable key={r.id} onPress={() => onEditRecord(r)} style={styles.recRow}>
                <Text testID={`rec-${r.id}`} style={[styles.recText, { color: tokens.textPrimary }]}>
                  {`${formatClock(r.started_at, clockFormat)} ${(type?.name ?? '记录')}${value === '' ? '' : ` ${value}`}`}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  head: {
    gap: spacing.xs,
  },
  headRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
  },
  date: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.bold,
  },
  age: {
    fontSize: fontSize.sm,
  },
  summary: {
    fontSize: fontSize.md,
    lineHeight: fontSize.md + 6,
  },
  hint: {
    fontSize: fontSize.xs,
    lineHeight: fontSize.xs + 4,
  },
  details: {
    marginTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(0,0,0,0.08)',
    paddingTop: spacing.sm,
    gap: spacing.xs,
  },
  recRow: {
    paddingVertical: spacing.xs,
  },
  recText: {
    fontSize: fontSize.md,
    lineHeight: fontSize.md + 6,
    fontVariant: ['tabular-nums'],
  },
});
