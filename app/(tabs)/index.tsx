/**
 * 首页占位（M2b 才做真正的首页）：只要求能随路由骨架正常启动。
 */

import { StyleSheet, Text, View, useColorScheme } from 'react-native';

import { getTokens } from '../../src/theme/tokens.ts';

export default function HomeScreen() {
  const tokens = getTokens(useColorScheme());

  return (
    <View style={[styles.container, { backgroundColor: tokens.bg }]}>
      <Text testID="home-title" style={[styles.title, { color: tokens.textPrimary }]}>
        恩恩日记
      </Text>
      <Text style={[styles.subtitle, { color: tokens.textSecondary }]}>M2 建设中</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  title: {
    fontSize: 32,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 14,
  },
});
