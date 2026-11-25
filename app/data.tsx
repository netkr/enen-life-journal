/**
 * 数据管理页（M4a，PRD §4.10）：完整备份（JSON）导出 / CSV（zip）导出 / JSON 导入。
 *
 * - 导出：buildBackup / buildAllCsvFiles + zipFiles 直接从库现算，写进 App 沙盒
 *   cache 目录后交给系统分享（用户可存到任何地方）；结果行展示**可核对的数字**
 *   （记录条数 / 文件数 / KB，与库中实况一致）；JSON 导出成功后把导出时间写入
 *   settings.lastExportAt；
 * - 备份提醒：口径与首页提醒条共用 src/logic/backupReminder.ts——有记录且
 *   lastExportAt 缺失 / 脏数据 / 距今超过 7 天时，页面顶部显示非打扰提示条
 *   （0 条记录时不显示）；
 * - 导入：DocumentPicker 选文件 → parseBackup 严格校验（失败逐条列出，超限
 *   截断并注明总数）→ 二次确认对话框（如实写明「按 id 合并、绝不删除」与
 *   两侧记录数）→ 确认后 restoreBackup（永不删除现有数据），完成后立即
 *   刷新 store，首页卡片 / 时间轴马上反映导入结果；
 * - 页面自绘头部，结构与 timeline 一致（headerShown=false + 顶部留白）。
 */

import Constants from 'expo-constants';
import * as DocumentPicker from 'expo-document-picker';
import * as LegacyFS from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { Db } from '../src/db/db.ts';
import { getDb, getDbFileSizeBytes, writeSandboxFile } from '../src/db/expoAdapter.ts';
import { countLiveRecords } from '../src/db/queries.ts';
import {
  buildBackup,
  parseBackup,
  restoreBackup,
  summarizeBackup,
  summarizeExport,
  type BackupFile,
} from '../src/logic/backup.ts';
import {
  LAST_EXPORT_KEY,
  backupReminderState,
  type BackupReminderState,
} from '../src/logic/backupReminder.ts';
import { buildAllCsvFiles } from '../src/logic/csv.ts';
import { zipFiles } from '../src/logic/zip.ts';
import { useAppStore } from '../src/store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../src/theme/tokens.ts';
import { useTokens } from '../src/theme/useTokens.ts';

/** 导入校验错误最多逐条列出的条数，其余汇总（避免长错误列表刷屏） */
const MAX_SHOWN_IMPORT_ERRORS = 5;

/** 本地日期 YYYY-MM-DD（导出文件名用，与时间轴的本地自然日同一约定） */
function localYmd(ms: number = Date.now()): string {
  const d = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 字节数 → 「X KB」（不足 1KB 按 1KB 起，避免「0 KB」误导） */
function kbText(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** 读 settings 键值；键不存在时返回 null */
function getSetting(db: Db, key: string): string | null {
  return db.get<{ value: string | null }>('SELECT value FROM settings WHERE key = ?', [key])?.value ?? null;
}

/** upsert 一个 settings 键（与 backup.ts 的 SETTING_UPSERT_SQL 同语义，参数化） */
function setSetting(db: Db, key: string, value: string): void {
  db.run(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, value],
  );
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export default function DataScreen() {
  const { tokens } = useTokens();
  const [dbSize, setDbSize] = useState<string | null>(null);
  const [reminder, setReminder] = useState<BackupReminderState>({ show: false, daysSince: null });
  const [busy, setBusy] = useState<'json' | 'csv' | 'import' | null>(null);
  const [jsonResult, setJsonResult] = useState<string | null>(null);
  const [csvResult, setCsvResult] = useState<string | null>(null);
  const [importErrors, setImportErrors] = useState<string[] | null>(null);
  const [importResult, setImportResult] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  // 每次聚焦重读「最近导出时间」与库文件大小（导出返回后提示条要立即消失）
  useFocusEffect(
    useCallback(() => {
      try {
        const db = getDb();
        setReminder(
          backupReminderState({
            recordCount: countLiveRecords(db),
            lastExportIso: getSetting(db, LAST_EXPORT_KEY),
            nowMs: Date.now(),
          }),
        );
      } catch {
        // 读不到设置时按「未备份」处理：宁可多提醒，不静默漏提醒
        // （记录数也读不到，无从判断「0 条不打扰」，同样按提醒处理）
        setReminder({ show: true, daysSince: null });
      }
      getDbFileSizeBytes()
        .then((bytes) => setDbSize(kbText(bytes)))
        .catch(() => setDbSize(null));
    }, []),
  );

  const goBack = () => {
    if (router.canDismiss()) router.back();
    else router.replace('/');
  };

  const onExportJson = useCallback(async () => {
    if (busy !== null) return;
    setBusy('json');
    setPageError(null);
    try {
      const db = getDb();
      const backup = buildBackup(db, Constants.expoConfig?.version ?? 'unknown');
      const summary = summarizeExport(backup);
      const file = await writeSandboxFile(
        `enen-backup-${localYmd()}.json`,
        JSON.stringify(backup, null, 2),
      );
      // 先把可核对的结果上屏，再拉起系统分享：用户在分享面板里点取消 /
      // 直接关闭面板，都不影响已写好的文件与结果展示
      setJsonResult(
        `已生成备份：${summary.recordCount} 条记录 · ${kbText(file.sizeBytes)}`
          + (summary.countdownCount > 0 ? ` · 倒数日 ${summary.countdownCount} 条` : '')
          + (summary.noteCount > 0 ? ` · 备忘录 ${summary.noteCount} 条` : ''),
      );
      setSetting(db, LAST_EXPORT_KEY, new Date().toISOString());
      setReminder({ show: false, daysSince: null });
      Sharing.shareAsync(file.uri, { mimeType: 'application/json', dialogTitle: '分享完整备份' }).catch(() => {
        // 分享被取消 / 无可处理的应用：文件已生成且结果已展示，不算失败
      });
    } catch (e) {
      setPageError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }, [busy]);

  const onExportCsv = useCallback(async () => {
    if (busy !== null) return;
    setBusy('csv');
    setPageError(null);
    try {
      const files = buildAllCsvFiles(getDb());
      const zipBytes = zipFiles(files.map((f) => ({ fileName: f.fileName, content: f.content })));
      const file = await writeSandboxFile(`enen-csv-${localYmd()}.zip`, zipBytes);
      setCsvResult(`已生成 CSV：${files.length} 个文件 · ${kbText(file.sizeBytes)}`);
      Sharing.shareAsync(file.uri, { mimeType: 'application/zip', dialogTitle: '分享 CSV 压缩包' }).catch(() => {
        // 分享被取消 / 无可处理的应用：文件已生成且结果已展示，不算失败
      });
    } catch (e) {
      setPageError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }, [busy]);

  /** 用户在二次确认里点了「确认导入」之后执行（restoreBackup 按_id upsert，绝不删除） */
  const doRestore = useCallback((backup: BackupFile) => {
    try {
      const result = restoreBackup(getDb(), backup);
      setImportErrors(null);
      setImportResult(
        `已合并：新增 ${result.inserted} 条 · 更新 ${result.updated} 条 · 跳过 ${result.skipped} 条`,
      );
      // 立即刷新 store：首页卡片 / 时间轴马上反映导入结果
      useAppStore.getState().refresh();
    } catch (e) {
      setPageError(errorMessage(e));
    }
  }, []);

  const onImportJson = useCallback(async () => {
    if (busy !== null) return;
    setBusy('import');
    setPageError(null);
    setImportErrors(null);
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      if (picked.canceled) return; // 用户取消选择不算错误
      const asset = picked.assets[0];
      if (asset === undefined) return;
      const text = await LegacyFS.readAsStringAsync(asset.uri, { encoding: LegacyFS.EncodingType.UTF8 });
      const parsed = parseBackup(text);
      if (!parsed.ok) {
        setImportResult(null);
        setImportErrors(parsed.errors);
        return;
      }
      const backup = parsed.backup;
      const summary = summarizeBackup(backup);
      const currentCount = getDb().get<{ n: number }>('SELECT COUNT(*) AS n FROM record')?.n ?? 0;
      // 二次确认：如实说明合并语义与两侧记录数（PRD 要求「导入前明确告知后果」）
      Alert.alert(
        '确认导入备份',
        `当前库中有 ${currentCount} 条记录，备份中有 ${summary.recordCount} 条记录。\n\n` +
          '按 id 合并：已存在的记录会被备份中的版本覆盖；备份里没有的记录会保留。不会删除任何数据。',
        [
          { text: '取消', style: 'cancel' },
          { text: '确认导入', onPress: () => doRestore(backup) },
        ],
      );
    } catch (e) {
      setPageError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }, [busy, doRestore]);

  return (
    <View testID="data-screen" style={[styles.container, { backgroundColor: tokens.bg }]}>
      <View style={styles.topBar}>
        <Pressable testID="data-back" onPress={goBack} hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}>
          <Text style={[styles.backText, { color: tokens.primaryText }]}>‹ 返回</Text>
        </Pressable>
        <Text style={[styles.title, { color: tokens.textPrimary }]}>备份与恢复</Text>
        {/* 与返回按钮等宽的占位，让标题居中 */}
        <View style={styles.topBarSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {reminder.show && (
          <View
            testID="backup-reminder"
            style={[styles.reminder, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
            <Text style={[styles.reminderText, { color: tokens.primaryText }]}>
              {reminder.daysSince === null
                ? '还没备份过，建议现在导出一份完整备份'
                : `已 ${reminder.daysSince} 天没备份，建议现在导出一份完整备份`}
            </Text>
          </View>
        )}

        <View style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <Text style={[styles.sectionTitle, { color: tokens.textSecondary }]}>导出</Text>
          <Text style={[styles.meta, { color: tokens.textMuted }]}>
            {dbSize === null ? '当前数据库文件大小读取中…' : `当前数据库文件 ${dbSize}`}
          </Text>
          <Pressable
            testID="export-json"
            style={[styles.button, { backgroundColor: tokens.primary }]}
            disabled={busy !== null}
            onPress={onExportJson}>
            <Text style={[styles.buttonText, { color: tokens.onPrimary }]}>导出完整备份（JSON）</Text>
          </Pressable>
          {jsonResult !== null && (
            <Text testID="export-json-result" style={[styles.result, { color: tokens.textPrimary }]}>
              {jsonResult}
            </Text>
          )}
          <Pressable
            testID="export-csv"
            style={[styles.button, { backgroundColor: tokens.primary }]}
            disabled={busy !== null}
            onPress={onExportCsv}>
            <Text style={[styles.buttonText, { color: tokens.onPrimary }]}>导出 CSV（zip，全部类型）</Text>
          </Pressable>
          {csvResult !== null && (
            <Text testID="export-csv-result" style={[styles.result, { color: tokens.textPrimary }]}>
              {csvResult}
            </Text>
          )}
        </View>

        <View style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <Text style={[styles.sectionTitle, { color: tokens.textSecondary }]}>导入</Text>
          <Text style={[styles.meta, { color: tokens.textMuted }]}>
            按 id 合并：已存在的记录会被备份覆盖，其余保留，不会删除任何数据。
          </Text>
          <Pressable
            testID="import-json"
            style={[styles.button, { backgroundColor: tokens.primary }]}
            disabled={busy !== null}
            onPress={onImportJson}>
            <Text style={[styles.buttonText, { color: tokens.onPrimary }]}>从备份文件导入（JSON）</Text>
          </Pressable>
          {importErrors !== null && (
            <Text testID="import-error" style={[styles.errorText, { color: tokens.danger }]}>
              {importErrors.slice(0, MAX_SHOWN_IMPORT_ERRORS).join('\n') +
                (importErrors.length > MAX_SHOWN_IMPORT_ERRORS
                  ? `\n……共 ${importErrors.length} 条校验错误，其余未逐条列出`
                  : '')}
            </Text>
          )}
          {importResult !== null && (
            <Text testID="import-result" style={[styles.result, { color: tokens.textPrimary }]}>
              {importResult}
            </Text>
          )}
        </View>

        {pageError !== null && (
          <Text testID="data-error" style={[styles.errorText, { color: tokens.danger }]}>
            {`操作失败：${pageError}`}
          </Text>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    // headerShown=false，顶部留白避开状态栏（与时间轴同策略）
    paddingTop: spacing.xxxl * 2,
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
  content: {
    padding: spacing.lg,
    gap: spacing.lg,
  },
  reminder: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
  },
  reminderText: {
    fontSize: fontSize.md,
  },
  card: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.lg,
    gap: spacing.md,
  },
  sectionTitle: {
    fontSize: fontSize.sm,
  },
  meta: {
    fontSize: fontSize.sm,
  },
  button: {
    alignItems: 'center',
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  buttonText: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
  },
  result: {
    fontSize: fontSize.md,
  },
  errorText: {
    fontSize: fontSize.sm,
  },
});
