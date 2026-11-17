import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View } from 'react-native';

export default function App() {
  return (
    <View style={styles.container}>
      <Text testID="app-title" style={styles.title}>恩恩日记</Text>
      <Text testID="app-stage" style={styles.subtitle}>M0 · 地基</Text>
      <Text testID="app-identity" style={styles.meta}>com.luxn.enenlifejournal · v1.0.0 (1)</Text>
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    gap: 8,
  },
  title: { fontSize: 32, fontWeight: '700', color: '#2B2B2B' },
  subtitle: { fontSize: 16, color: '#8A8A8A' },
  meta: { fontSize: 12, color: '#B0B0B0' },
});
