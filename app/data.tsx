/**
 * 数据管理页（M4a，PRD §4.10）：完整备份（JSON）导出 / 表格（CSV zip）导出 / JSON 恢复。
 *
 * 2026-11-26 改版（用户需求：面向不熟悉手机的用户）：
 * - 主体两张卡片「备份全部数据」「从备份恢复」，说明与按钮都改成大白话；
 *   「上次备份：今天 / N 天前 / 还没有备份过」只是一行**中性信息**，不变警告色、
 *   不出现催促语（取消备份提醒后仍照常写 settings.lastExportAt，数据保留）；
 * - CSV 导出收进底部默认收起的「更多」（data-more-toggle），默认界面只留
 *   备份 / 恢复两个主操作；
 * - 恢复确认框与结果改成大白话（「恢复好了 ✓ 新加入 N 条，更新 M 条」），
 *   校验失败先给一句能看懂的原因，下面用小字保留逐条错误方便排查。
 *
 * 功能逻辑不变：buildBackup / parseBackup / restoreBackup / CSV 与恢复的合并语义
 * （按 id upsert，不会 DELETE）都不改；只改界面与文案。
 *
 * 备份 JSON 导出成功后把时间写入 settings.lastExportAt；结果行只显示
 * 「备份好了 ✓」，记录的条数放在 accessibilityLabel 里（读屏可读，冒烟也从
 * content-desc 核对条数——不弱化原来的「导出条数 == 库中条数」断言）。
 *
 * 2026-11-26 第二批（用户看过截图后的要求）：恢复确认从系统 Alert 换成自绘
 * ConfirmDialog（variant='primary'，主色不用红——恢复不是危险操作）；三张卡片
 * 的标题前加 MaterialCommunityIcons 图标（22px primaryText，与「我的」页同款）。
 */

import Constants from 'expo-constants';
import * as DocumentPicker from 'expo-document-picker';
import * as LegacyFS from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { MaterialCommunityIcons } from '@expo/vector-icons';

import { ConfirmDialog } from '../src/components/ConfirmDialog.tsx';
import type { Db } from '../src/db/db.ts';
import { getDb, writeSandboxFile } from '../src/db/expoAdapter.ts';
import { getSetting } from '../src/db/queries.ts';
import {
  buildBackup,
  parseBackup,
  restoreBackup,
  summarizeExport,
  type BackupFile,
} from '../src/logic/backup.ts';
import {
  lastBackupLabel,
  restoreConfirmMessage,
  restoreResultText,
  type DataCounts,
} from '../src/logic/backupStatus.ts';
import { buildAllCsvFiles } from '../src/logic/csv.ts';
import { zipFiles } from '../src/logic/zip.ts';
import { useAppStore } from '../src/store/useAppStore.ts';
import { fontSize, fontWeight, radius, spacing } from '../src/theme/tokens.ts';
import { useTokens } from '../src/theme/useTokens.ts';

/** 导入校验错误最多逐条列出的条数，其余汇总（避免长错误列表刷屏） */
const MAX_SHOWN_IMPORT_ERRORS = 5;

/**
 * settings 表里记录最近一次导出时间的键。
 * 键名不能改：用户手机里已有该键（2026-11-26 取消备份提醒后仍照常写入，数据保留）。
 */
const LAST_EXPORT_KEY = 'lastExportAt';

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

/** 当前库里各类条数（与备份文件同一口径：COUNT(*) 含已软删的行，恢复也按这些行合并） */
function readCurrentCounts(db: Db): DataCounts {
  const count = (sql: string): number => db.get<{ n: number }>(sql)?.n ?? 0;
  return {
    records: count('SELECT COUNT(*) AS n FROM record'),
    countdowns: count('SELECT COUNT(*) AS n FROM countdown'),
    notes: count('SELECT COUNT(*) AS n FROM note'),
  };
}

export default function DataScreen() {
  const { tokens } = useTokens();
  const [busy, setBusy] = useState<'json' | 'csv' | 'import' | null>(null);
  const [jsonResult, setJsonResult] = useState<string | null>(null);
  /** 导出结果的无障碍文案（含条数，冒烟从 content-desc 核对，读屏也受益） */
  const [jsonResultLabel, setJsonResultLabel] = useState<string | null>(null);
  const [csvResult, setCsvResult] = useState<string | null>(null);
  const [importErrors, setImportErrors] = useState<string[] | null>(null);
  const [importResult, setImportResult] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  /** settings.lastExportAt 的原样值；null = 从没备份过 / 读取失败 */
  const [lastExportAt, setLastExportAt] = useState<string | null>(null);
  const [showMore, setShowMore] = useState(false);
  /** 待确认的恢复（null = 不显示确认框）；message 为两侧条数正文 */
  const [pendingRestore, setPendingRestore] = useState<{
    backup: BackupFile;
    message: string;
  } | null>(null);

  // 每次聚焦重读「上次备份」时间（导入备份也会恢复 settings，回到本页要立即反映）
  useFocusEffect(
    useCallback(() => {
      try {
        setLastExportAt(getSetting(getDb(), LAST_EXPORT_KEY));
      } catch {
        // 库尚未就绪：这只是一行中性信息，退回「还没有备份过」；真正的操作错误
        // （导出 / 导入）另有 pageError 呈现，不在这里掩盖。
        setLastExportAt(null);
      }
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
      setJsonResult('备份好了 ✓');
      setJsonResultLabel(`备份好了，共 ${summary.recordCount} 条记录`);
      const exportedAt = new Date().toISOString();
      setSetting(db, LAST_EXPORT_KEY, exportedAt);
      setLastExportAt(exportedAt); // 信息行立刻刷新，不等下次聚焦
      Sharing.shareAsync(file.uri, { mimeType: 'application/json', dialogTitle: '把备份文件保存到…' }).catch(() => {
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
      setCsvResult(`表格导出好了 ✓ 共 ${files.length} 个文件 · ${kbText(file.sizeBytes)}`);
      Sharing.shareAsync(file.uri, { mimeType: 'application/zip', dialogTitle: '把表格文件保存到…' }).catch(() => {
        // 分享被取消 / 无可处理的应用：文件已生成且结果已展示，不算失败
      });
    } catch (e) {
      setPageError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }, [busy]);

  /** 用户在二次确认里点了「确认恢复」之后执行（restoreBackup 按 _id upsert，不会删除） */
  const doRestore = useCallback((backup: BackupFile) => {
    setPendingRestore(null);
    try {
      const result = restoreBackup(getDb(), backup);
      setImportErrors(null);
      setImportResult(restoreResultText(result));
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
      const db = getDb();
      const currentCounts = readCurrentCounts(db);
      const backupCounts: DataCounts = {
        records: backup.records.length,
        countdowns: backup.countdowns.length,
        notes: backup.notes.length,
      };
      // 二次确认：如实说明两侧条数与合并语义（PRD 要求「导入前明确告知后果」）。
      // 2026-11-26：从系统 Alert 换成自绘 ConfirmDialog（variant='primary'）——
      // 系统 Alert 的按钮是青绿色，和 App 配色不一致；恢复不是危险操作，用主色不用红。
      setPendingRestore({
        backup,
        message: restoreConfirmMessage(currentCounts, backupCounts),
      });
    } catch (e) {
      setPageError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }, [busy]);

  const offsetMinutes = -new Date().getTimezoneOffset();
  const lastBackup = lastBackupLabel(lastExportAt, Date.now(), offsetMinutes);
  const importErrorDetails =
    importErrors === null
      ? ''
      : importErrors.slice(0, MAX_SHOWN_IMPORT_ERRORS).join('\n') +
        (importErrors.length > MAX_SHOWN_IMPORT_ERRORS
          ? `\n……共 ${importErrors.length} 条校验错误，其余未逐条列出`
          : '');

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
        {/* 卡片一：备份全部数据 */}
        <View style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <View style={styles.cardTitleRow}>
            <MaterialCommunityIcons name="cloud-upload-outline" size={22} color={tokens.primaryText} />
            <Text style={[styles.cardTitle, { color: tokens.textPrimary }]}>备份全部数据</Text>
          </View>
          <Text style={[styles.body, { color: tokens.textSecondary }]}>
            把宝宝的记录、倒数日和备忘录存成一个文件。建议发到微信「文件传输助手」或存到网盘，换手机时就能找回。
          </Text>
          <Text testID="last-backup" style={[styles.meta, { color: tokens.textSecondary }]}>
            {`上次备份：${lastBackup}`}
          </Text>
          <Pressable
            testID="export-json"
            style={[styles.button, { backgroundColor: tokens.primary }]}
            disabled={busy !== null}
            onPress={onExportJson}>
            <Text style={[styles.buttonText, { color: tokens.onPrimary }]}>立即备份</Text>
          </Pressable>
          {jsonResult !== null && (
            <Text
              testID="export-json-result"
              accessible
              accessibilityLabel={jsonResultLabel ?? undefined}
              style={[styles.result, { color: tokens.textPrimary }]}>
              {jsonResult}
            </Text>
          )}
        </View>

        {/* 卡片二：从备份恢复 */}
        <View style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <View style={styles.cardTitleRow}>
            <MaterialCommunityIcons name="backup-restore" size={22} color={tokens.primaryText} />
            <Text style={[styles.cardTitle, { color: tokens.textPrimary }]}>从备份恢复</Text>
          </View>
          <Text style={[styles.body, { color: tokens.textSecondary }]}>
            换手机或重装 App 后，选之前保存的备份文件，数据就能回来。手机上现有的记录不会被删掉。
          </Text>
          <Pressable
            testID="import-json"
            style={[styles.button, { backgroundColor: tokens.primary }]}
            disabled={busy !== null}
            onPress={onImportJson}>
            <Text style={[styles.buttonText, { color: tokens.onPrimary }]}>选择备份文件</Text>
          </Pressable>
          {importErrors !== null && (
            <>
              <Text testID="import-error" style={[styles.errorHeadline, { color: tokens.danger }]}>
                这个文件不是本 App 的备份，或者已经损坏，无法恢复。
              </Text>
              {/* 逐条错误用小字保留，方便排查（折叠会让用户以为没有原因可查） */}
              <Text testID="import-error-detail" style={[styles.errorDetail, { color: tokens.danger }]}>
                {importErrorDetails}
              </Text>
            </>
          )}
          {importResult !== null && (
            <Text testID="import-result" style={[styles.result, { color: tokens.textPrimary }]}>
              {importResult}
            </Text>
          )}
        </View>

        {/* 底部「更多」：默认收起，点开展开 CSV 导出 */}
        <Pressable
          testID="data-more-toggle"
          onPress={() => setShowMore((v) => !v)}
          style={[styles.moreToggle, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
          <Text style={[styles.moreToggleText, { color: tokens.textSecondary }]}>
            {showMore ? '更多 ▲' : '更多 ▼'}
          </Text>
        </Pressable>
        {showMore && (
          <View
            testID="data-more"
            style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
            <View style={styles.cardTitleRow}>
              <MaterialCommunityIcons name="file-table-outline" size={22} color={tokens.primaryText} />
              <Text style={[styles.cardTitle, { color: tokens.textPrimary }]}>导出表格（用电脑查看）</Text>
            </View>
            <Text style={[styles.body, { color: tokens.textSecondary }]}>
              把成长记录导出成 Excel 能打开的表格文件，不含倒数日和备忘录。
            </Text>
            <Pressable
              testID="export-csv"
              style={[styles.button, { backgroundColor: tokens.primary }]}
              disabled={busy !== null}
              onPress={onExportCsv}>
              <Text style={[styles.buttonText, { color: tokens.onPrimary }]}>导出表格</Text>
            </Pressable>
            {csvResult !== null && (
              <Text testID="export-csv-result" style={[styles.result, { color: tokens.textPrimary }]}>
                {csvResult}
              </Text>
            )}
          </View>
        )}

        {pageError !== null && (
          <Text testID="data-error" style={[styles.errorHeadline, { color: tokens.danger }]}>
            {`操作失败：${pageError}`}
          </Text>
        )}
      </ScrollView>

      {/* 恢复二次确认：自绘弹窗（系统 Alert 的按钮无法上色，且是系统青绿色）；
          恢复不是危险操作 → variant='primary'（主色，不用红） */}
      <ConfirmDialog
        visible={pendingRestore !== null}
        title="确认恢复数据？"
        message={pendingRestore?.message ?? ''}
        confirmText="确认恢复"
        variant="primary"
        onCancel={() => setPendingRestore(null)}
        onConfirm={() => {
          if (pendingRestore !== null) doRestore(pendingRestore.backup);
        }}
      />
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
  card: {
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.lg,
    gap: spacing.md,
  },
  cardTitle: {
    flex: 1,
    fontSize: fontSize.xl,
    fontWeight: fontWeight.semibold,
  },
  /** 卡片标题行：图标（primaryText，与「我的」页列表图标同款）+ 标题 */
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  body: {
    fontSize: fontSize.md,
    lineHeight: fontSize.md + 6,
  },
  meta: {
    fontSize: fontSize.sm,
  },
  button: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 52,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  buttonText: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
  },
  moreToggle: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
    alignItems: 'center',
  },
  moreToggleText: {
    fontSize: fontSize.md,
    fontWeight: fontWeight.semibold,
  },
  result: {
    fontSize: fontSize.md,
    lineHeight: fontSize.md + 6,
  },
  errorHeadline: {
    fontSize: fontSize.md,
    lineHeight: fontSize.md + 6,
  },
  errorDetail: {
    fontSize: fontSize.xs,
    lineHeight: fontSize.xs + 5,
  },
});
