/**
 * 按用户设置解析实际生效的主题（M5a）。
 *
 * themeMode='system' 时跟随系统深浅色；'light'/'dark' 时强制覆盖。
 * useColorScheme() 返回 null（web / 部分环境）或 'unspecified'（如模拟器未
 * 设置深浅色）时按 light 处理——与 tokens.ts 的 getTokens 既有口径一致。
 *
 * 所有页面 / 组件一律用 useTokens() 取 tokens（而不是 getTokens(useColorScheme())），
 * 这样设置页切换 themeMode 后所有已挂载界面立即重渲染为新的主题。
 */

import { useColorScheme } from 'react-native';

import { useAppStore } from '../store/useAppStore.ts';
import { getTokens, type ThemeTokens } from './tokens.ts';

export function useTokens(): { tokens: ThemeTokens; scheme: 'light' | 'dark' } {
  const systemScheme = useColorScheme();
  const themeMode = useAppStore((s) => s.settings.themeMode);
  const scheme: 'light' | 'dark' =
    themeMode === 'system' ? (systemScheme === 'dark' ? 'dark' : 'light') : themeMode;
  return { tokens: getTokens(scheme), scheme };
}
