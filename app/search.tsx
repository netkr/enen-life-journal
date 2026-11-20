/**
 * 搜索页（PRD §4.8）：关键词（备注 / detail / 活动类型名）+ 日期范围。
 *
 * - 入口：首页「搜索 ›」（search-entry），PRD §4.3 第二排 V1 保留项；
 * - 查询：输入（关键词 + 起止日期）变化后 300ms 防抖执行一次
 *   queries.searchRecords（where 片段由纯逻辑 logic/search.ts 生成，
 *   LIKE 通配符已转义）；从编辑页返回时 useFocusEffect 立即重搜；
 * - 初始态（关键词与日期全空）：显示引导文案，不列全量记录
 *   （避免一打开就渲染上千条历史）；计数行恒显示「共 N 条」（可核对数字，
 *   「竹简」教训：release 包不可调试，界面必须显示可核对数字）；
 * - 日期非法（非 YYYY-MM-DD 或不存在的日历日）→ 显示错误文案，不执行查询；
 * - 结果按 started_at 倒序，FlatList 虚拟化；点某条进入既有编辑弹窗
 *   （/record/<typeId>?recordId=<id>，与时间轴同一入口，不复制表单）；
 * - 页面自绘头部（返回 + 标题），insets 避开状态栏，颜色全部走 useTokens()。
 */

import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getDb } from '../src/db/expoAdapter.ts';
import { searchRecords } from '../src/db/queries.ts';
import {
  resultDateTimeText,
  resultValueSummary,
  type SearchResultRow,
} from '../src/logic/search.ts';
import { fontSize, fontWeight, radius, spacing } from '../src/theme/tokens.ts';
import { useTokens } from '../src/theme/useTokens.ts';

/** 是否有任一搜索条件（决定初始引导态 vs 执行查询） */
function hasAnyQuery(keyword: string, fromText: string, toText: string): boolean {
  return keyword.trim() !== '' || fromText.trim() !== '' || toText.trim() !== '';
}

export default function SearchScreen() {
  const { tokens } = useTokens();
  const insets = useSafeAreaInsets();

  const [keyword, setKeyword] = useState('');
  const [fromText, setFromText] = useState('');
  const [toText, setToText] = useState('');
  /** 查询结果；null = 初始态（还没执行过查询） */
  const [rows, setRows] = useState<SearchResultRow[] | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);

  const queryActive = hasAnyQuery(keyword, fromText, toText);

  const runSearch = useCallback(() => {
    if (!hasAnyQuery(keyword, fromText, toText)) {
      setRows(null);
      setDateError(null);
      return;
    }
    try {
      const result = searchRecords(
        getDb(),
        { keyword, fromDate: fromText, toDate: toText },
        -new Date().getTimezoneOffset(),
      );
      setDateError(null);
      setRows(result);
    } catch (e) {
      // 日期非法等输入错误：显示错误文案，保留上一次结果不闪空
      setDateError(e instanceof Error ? e.message : String(e));
    }
  }, [keyword, fromText, toText]);

  // 300ms 防抖：条件变化后停 300ms 才查一次（绝不用 setInterval 轮询）
  useEffect(() => {
    const t = setTimeout(runSearch, 300);
    return () => clearTimeout(t);
  }, [runSearch]);

  // 从编辑弹窗返回（或首次进入）立即按当前条件重搜
  useFocusEffect(
    useCallback(() => {
      runSearch();
    }, [runSearch]),
  );

  const goBack = () => {
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  const countText = useMemo(
    () => `共 ${rows === null ? 0 : rows.length} 条`,
    [rows],
  );

  const renderItem = useCallback(
    ({ item }: { item: SearchResultRow }) => {
      const summary = resultValueSummary(item);
      return (
        <Pressable
          testID="search-result-row"
          onPress={() => router.push(`/record/${item.type_id}?recordId=${item.id}`)}
          style={[styles.row, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <Text style={[styles.rowTitle, { color: tokens.textPrimary }]}>
            {resultDateTimeText(item.started_at)} · {item.type_name ?? item.type_id}
          </Text>
          {summary !== '' && (
            <Text style={[styles.rowSummary, { color: tokens.textSecondary }]}>{summary}</Text>
          )}
        </Pressable>
      );
    },
    [tokens],
  );

  return (
    <View
      testID="search-screen"
      style={[styles.container, { backgroundColor: tokens.bg, paddingTop: insets.top + spacing.md }]}>
      <View style={styles.topBar}>
        <Pressable testID="search-back" onPress={goBack} hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}>
          <Text style={[styles.backText, { color: tokens.primaryText }]}>‹ 返回</Text>
        </Pressable>
        <Text style={[styles.title, { color: tokens.textPrimary }]}>搜索</Text>
        {/* 与返回按钮等宽的占位，让标题居中 */}
        <View style={styles.topBarSpacer} />
      </View>

      <View style={styles.inputs}>
        <TextInput
          testID="search-keyword"
          style={[styles.input, { backgroundColor: tokens.surface, borderColor: tokens.border, color: tokens.textPrimary }]}
          placeholder="关键词：备注 / 药名 / 疫苗名 / 辅食名 / 活动名"
          placeholderTextColor={tokens.textMuted}
          value={keyword}
          onChangeText={setKeyword}
        />
        <View style={styles.dateRow}>
          <TextInput
            testID="search-date-from"
            style={[styles.input, styles.dateInput, { backgroundColor: tokens.surface, borderColor: tokens.border, color: tokens.textPrimary }]}
            placeholder="起始日 YYYY-MM-DD"
            placeholderTextColor={tokens.textMuted}
            value={fromText}
            onChangeText={setFromText}
            autoCapitalize="none"
          />
          <TextInput
            testID="search-date-to"
            style={[styles.input, styles.dateInput, { backgroundColor: tokens.surface, borderColor: tokens.border, color: tokens.textPrimary }]}
            placeholder="结束日 YYYY-MM-DD"
            placeholderTextColor={tokens.textMuted}
            value={toText}
            onChangeText={setToText}
            autoCapitalize="none"
          />
        </View>
        {dateError !== null && (
          <Text testID="search-date-error" style={[styles.dateError, { color: tokens.danger }]}>
            {dateError}
          </Text>
        )}
      </View>

      {/* 顶部固定计数：无需滚动即可见（PRD §4.8「共 N 条」） */}
      <Text testID="search-result-count" style={[styles.count, { color: tokens.textSecondary }]}>
        {countText}
      </Text>

      {!queryActive ? (
        <Text testID="search-empty-guide" style={[styles.empty, { color: tokens.textSecondary }]}>
          输入关键词或选择日期范围
        </Text>
      ) : rows !== null && rows.length === 0 ? (
        <Text testID="search-empty" style={[styles.empty, { color: tokens.textSecondary }]}>
          没有匹配的记录
        </Text>
      ) : (
        <FlatList
          data={rows ?? []}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
        />
      )}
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
  inputs: {
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  input: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    fontSize: fontSize.md,
  },
  dateRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  dateInput: {
    flex: 1,
  },
  dateError: {
    fontSize: fontSize.sm,
  },
  count: {
    fontSize: fontSize.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  listContent: {
    padding: spacing.lg,
    gap: spacing.sm,
    paddingBottom: spacing.xxl,
  },
  row: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
    gap: spacing.xs,
  },
  rowTitle: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
  rowSummary: {
    fontSize: fontSize.md,
  },
  empty: {
    fontSize: fontSize.lg,
    textAlign: 'center',
    marginTop: spacing.xxxl * 2,
  },
});
