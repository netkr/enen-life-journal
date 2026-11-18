/**
 * 宝宝档案页：昵称 + 出生日期 + 性别（可都不选）。
 * 首次启动引导（档案为空时根布局 replace 到本页）与后续编辑共用。
 *
 * - 出生日期只做文本校验（YYYY-MM-DD、真实日历日、不晚于今天），不做日期选择器；
 *   校验复用 src/logic/age.ts 的 diffCalendar（拿生日与「今天」试算一次，
 *   格式错 / 日期不存在 / 晚于今天都会抛错），不另写一套日期合法性判断。
 * - 保存：store.saveBaby（写库单行 upsert + 刷新 store）后返回首页。
 */

import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { diffCalendar } from '../src/logic/age.ts';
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
      <TextInput
        testID="profile-birthday"
        value={birthday}
        onChangeText={setBirthday}
        style={[
          styles.input,
          { backgroundColor: tokens.surface, borderColor: tokens.border, color: tokens.textPrimary },
        ]}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="YYYY-MM-DD"
        placeholderTextColor={tokens.textMuted}
      />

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
          <Text style={[styles.genderText, { color: tokens.textPrimary }]}>女宝</Text>
        </Pressable>
      </View>

      {error !== null && (
        <Text testID="profile-error" style={[styles.error, { color: tokens.primary }]}>
          {error}
        </Text>
      )}

      <Pressable
        testID="profile-save"
        onPress={onSave}
        style={[styles.saveBtn, { backgroundColor: tokens.primary }]}>
        <Text style={[styles.saveText, { color: tokens.onPrimary }]}>保存</Text>
      </Pressable>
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
  genderRow: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  genderBtn: {
    flex: 1,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingVertical: spacing.md,
    alignItems: 'center',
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
