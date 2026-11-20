/**
 * 录入弹窗的字段控件（M2b-2）：detail 键的胶囊组 / 文本输入。
 * 已知键（DETAIL_PILL_OPTIONS）渲染胶囊选项，其余键渲染文本输入。
 */

import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { DETAIL_PILL_OPTIONS, detailLabel } from './recordSchema.ts';
import { fontSize, radius, spacing } from '../theme/tokens.ts';
import { useTokens } from '../theme/useTokens.ts';

/** 单个 detail 字段；testID 统一为 field-<key>（胶囊组挂在整组容器上） */
export function DetailField({
  detailKey,
  value,
  onChange,
}: {
  detailKey: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const { tokens } = useTokens();
  const options = DETAIL_PILL_OPTIONS[detailKey];
  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { color: tokens.textSecondary }]}>{detailLabel(detailKey)}</Text>
      {options ? (
        <View testID={`field-${detailKey}`} style={styles.pillRow}>
          {options.map((opt) => {
            const selected = value === opt;
            return (
              <Pressable
                key={opt}
                onPress={() => onChange(selected ? '' : opt)}
                style={[
                  styles.pill,
                  { borderColor: tokens.border, backgroundColor: tokens.surface },
                  selected && { borderColor: tokens.primary, backgroundColor: tokens.group.care.tint },
                ]}>
                <Text
                  style={[
                    styles.pillText,
                    { color: tokens.textPrimary },
                    selected && { color: tokens.primaryText, fontWeight: '600' },
                  ]}>
                  {opt}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <TextInput
          testID={`field-${detailKey}`}
          value={value}
          onChangeText={onChange}
          autoCapitalize="none"
          autoCorrect={false}
          placeholderTextColor={tokens.textMuted}
          style={[
            styles.input,
            { backgroundColor: tokens.surface, borderColor: tokens.border, color: tokens.textPrimary },
          ]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: spacing.xs,
  },
  label: {
    fontSize: fontSize.sm,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  pill: {
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  pillText: {
    fontSize: fontSize.md,
  },
  input: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: fontSize.lg,
  },
});
