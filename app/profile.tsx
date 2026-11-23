/**
 * 宝宝档案页：昵称 + 出生日期 + 性别（可都不选）。
 * 首次启动引导（档案为空时根布局 replace 到本页）与后续编辑共用。
 *
 * - 出生日期是整行可点的框（`profile-birthday`），点开底部滚轮面板（年 / 月 / 日，
 *   `DateWheelSheet`，与录入表单的时间面板共用同一套外壳与滚轮列），不再手填
 *   `YYYY-MM-DD`。显示文案「2024年6月25日」，未设置时显示「点此选择出生日期」。
 *   存储仍是 `YYYY-MM-DD` 字符串（数据层与备份契约不变）。
 * - 保存前的兜底校验仍是 `validateBirthday`（复用 src/logic/age.ts 的 diffCalendar：
 *   格式错 / 日期不存在 / 晚于今天都会抛错）——滚轮正常使用不会触发它，
 *   但脏数据（导入的备份、旧版本手填值）仍必须被拦下。
 * - 保存：store.saveBaby（写库单行 upsert + 刷新 store）后返回首页。
 */

import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { BabyAvatar } from '../src/components/BabyAvatar.tsx';
import { DateWheelSheet } from '../src/components/DateWheelSheet.tsx';
import { diffCalendar } from '../src/logic/age.ts';
import { formatBirthdayDate } from '../src/logic/birthdayWheel.ts';
import { fontSize, fontWeight, radius, spacing } from '../src/theme/tokens.ts';
import { useTokens } from '../src/theme/useTokens.ts';
import { useAppStore } from '../src/store/useAppStore.ts';

type Gender = 'boy' | 'girl' | null;

/** 本地时区的今天，格式 YYYY-MM-DD（供 diffCalendar 试算用） */
function todayLocal(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 生日校验：非法返回错误文案，合法返回 null */
function validateBirthday(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return '生日格式应为 YYYY-MM-DD（如 2025-04-25）';
  }
  try {
    diffCalendar(value, todayLocal());
  } catch {
    return '生日不是真实存在的日期，且不能晚于今天';
  }
  return null;
}

export default function ProfileScreen() {
  const { tokens } = useTokens();
  const baby = useAppStore((s) => s.baby);
  const saveBaby = useAppStore((s) => s.saveBaby);

  const [name, setName] = useState(baby?.name ?? '');
  const [birthday, setBirthday] = useState(baby?.birthdayDate ?? '');
  const [gender, setGender] = useState<Gender>((baby?.gender as Gender) ?? null);
  const [error, setError] = useState<string | null>(null);
  // 出生日期滚轮面板：打开时取一次「现在」（年份范围 / 未来判定的基准）
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetNowMs, setSheetNowMs] = useState(() => Date.now());
  /** 相对 UTC 的偏移分钟数（+08:00 → 480），口径同 recordTime */
  const offsetMinutes = useMemo(() => -new Date(sheetNowMs).getTimezoneOffset(), [sheetNowMs]);
  const birthdayText = formatBirthdayDate(birthday, offsetMinutes);

  const openSheet = () => {
    setSheetNowMs(Date.now());
    setSheetOpen(true);
  };

  const onSave = () => {
    const trimmedName = name.trim();
    const trimmedBirthday = birthday.trim();
    const birthdayError = validateBirthday(trimmedBirthday);
    if (birthdayError !== null) {
      setError(birthdayError);
      return;
    }
    setError(null);
    saveBaby({ name: trimmedName, gender, birthdayDate: trimmedBirthday });
    // 引导流（replace 进来）无可返回栈 → replace 回首页；编辑流（push 进来）→ back
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  return (
    <View style={[styles.container, { backgroundColor: tokens.bg }]}>
      <Text style={[styles.title, { color: tokens.textPrimary }]}>宝宝档案</Text>

      <Text style={[styles.label, { color: tokens.textSecondary }]}>昵称</Text>
      <TextInput
        testID="profile-name"
        value={name}
        onChangeText={setName}
        style={[
          styles.input,
          { backgroundColor: tokens.surface, borderColor: tokens.border, color: tokens.textPrimary },
        ]}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="宝宝的小名"
        placeholderTextColor={tokens.textMuted}
      />

      <Text style={[styles.label, { color: tokens.textSecondary }]}>出生日期</Text>
      {/* 整行可点的框（≥44dp 热区）：点开年 / 月 / 日滚轮面板，不手填 */}
      <Pressable
        testID="profile-birthday"
        accessibilityRole="button"
        accessibilityLabel={`出生日期，${birthdayText ?? '点此选择出生日期'}`}
        onPress={openSheet}
        style={[
          styles.input,
          styles.birthdayField,
          { backgroundColor: tokens.surface, borderColor: tokens.border },
        ]}>
        <Text
          style={[
            styles.birthdayText,
            { color: birthdayText === null ? tokens.textMuted : tokens.textPrimary },
          ]}>
          {birthdayText ?? '点此选择出生日期'}
        </Text>
      </Pressable>

      <Text style={[styles.label, { color: tokens.textSecondary }]}>性别（可不选）</Text>
      <View style={styles.genderRow}>
        <Pressable
          testID="profile-gender-boy"
          onPress={() => setGender(gender === 'boy' ? null : 'boy')}
          style={[
            styles.genderBtn,
            { borderColor: tokens.border, backgroundColor: tokens.surface },
            gender === 'boy' && {
              borderColor: tokens.primary,
              backgroundColor: tokens.group.care.tint,
            },
          ]}>
          <BabyAvatar gender="boy" size={32} />
          <Text style={[styles.genderText, { color: tokens.textPrimary }]}>男宝</Text>
        </Pressable>
        <Pressable
          testID="profile-gender-girl"
          onPress={() => setGender(gender === 'girl' ? null : 'girl')}
          style={[
            styles.genderBtn,
            { borderColor: tokens.border, backgroundColor: tokens.surface },
            gender === 'girl' && {
              borderColor: tokens.primary,
              backgroundColor: tokens.group.care.tint,
            },
          ]}>
          <BabyAvatar gender="girl" size={32} />
          <Text style={[styles.genderText, { color: tokens.textPrimary }]}>女宝</Text>
        </Pressable>
      </View>

      {error !== null && (
        <Text testID="profile-error" style={[styles.error, { color: tokens.danger }]}>
          {error}
        </Text>
      )}

      <Pressable
        testID="profile-save"
        onPress={onSave}
        style={[styles.saveBtn, { backgroundColor: tokens.primary }]}>
        <Text style={[styles.saveText, { color: tokens.onPrimary }]}>保存</Text>
      </Pressable>

      {/* 出生日期滚轮：年 / 月 / 日三列（外壳与滚轮列与录入表单共用） */}
      <DateWheelSheet
        visible={sheetOpen}
        title="出生日期"
        initialDate={birthday === '' ? null : birthday}
        nowMs={sheetNowMs}
        offsetMinutes={offsetMinutes}
        onCancel={() => setSheetOpen(false)}
        onConfirm={(date) => {
          setBirthday(date);
          setSheetOpen(false);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: spacing.xl,
    // headerShown=false，顶部多留一倍间距避开状态栏
    paddingTop: spacing.xxxl * 2,
    gap: spacing.sm,
  },
  title: {
    fontSize: fontSize.title,
    fontWeight: fontWeight.bold,
    marginBottom: spacing.sm,
  },
  label: {
    fontSize: fontSize.md,
    marginTop: spacing.sm,
  },
  input: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: fontSize.lg,
  },
  /** 整行可点的生日框：热区 ≥44dp（DESIGN.md §4） */
  birthdayField: {
    minHeight: 44,
    justifyContent: 'center',
  },
  birthdayText: {
    fontSize: fontSize.lg,
    fontVariant: ['tabular-nums'],
  },
  genderRow: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  genderBtn: {
    flex: 1,
    flexDirection: 'row',
    borderRadius: radius.md,
    borderWidth: 1,
    paddingVertical: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  genderText: {
    fontSize: fontSize.lg,
  },
  error: {
    fontSize: fontSize.md,
    marginTop: spacing.xs,
  },
  saveBtn: {
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
    marginTop: spacing.lg,
  },
  saveText: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
  },
});
