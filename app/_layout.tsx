/**
 * 根布局：启动时初始化数据库（迁移 + 首次种子），完成后才渲染子路由。
 * 初始化期间显示加载态，失败显示错误信息（不白屏）。
 */

import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View, useColorScheme } from 'react-native';

import { getDbStatus, initDatabase, type DbStatus } from '../src/db/expoAdapter.ts';
import { getTokens } from '../src/theme/tokens.ts';

type DbPhase =
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; status: DbStatus };

export default function RootLayout() {
  const colorScheme = useColorScheme();
  const tokens = getTokens(colorScheme);
  const [state, setState] = useState<DbPhase>({ phase: 'loading' });

  useEffect(() => {
    try {
      initDatabase();
      setState({ phase: 'ready', status: getDbStatus() });
    } catch (e) {
      setState({
        phase: 'error',
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }, []);

  if (state.phase === 'loading') {
    return (
      <View
        testID="root-loading"
        style={[styles.center, { backgroundColor: tokens.bg }]}>
        <ActivityIndicator size="large" testID="db-loading" />
        <Text style={[styles.loadingText, { color: tokens.textSecondary }]}>正在打开数据库…</Text>
      </View>
    );
  }

  if (state.phase === 'error') {
    return (
      <View
        testID="root-error"
        style={[styles.center, { backgroundColor: tokens.bg }]}>
        <Text style={[styles.errorTitle, { color: tokens.primary }]}>数据库初始化失败</Text>
        <Text testID="db-error" style={[styles.errorText, { color: tokens.textSecondary }]}>
          {state.message}
        </Text>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: tokens.bg }}>
      <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: tokens.bg } }} />
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  loadingText: {
    fontSize: 14,
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: '600',
  },
  errorText: {
    fontSize: 14,
    textAlign: 'center',
  },
});
