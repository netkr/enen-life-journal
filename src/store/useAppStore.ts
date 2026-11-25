/**
 * 全局应用状态（Zustand）。
 *
 * 数据不缓存：refresh() / saveBaby() 每次都从 SQLite 重新读取全部首页所需数据
 * （DB 是唯一事实来源，store 只是最近一次读取结果的快照）。
 */

import { create } from 'zustand';

import { getDb } from '../db/expoAdapter.ts';
import {
  getBabyProfile,
  getOngoingRecord,
  getTypeSummaries,
  getAllSettings,
  insertCustomActivityType,
  insertRecord,
  listActivityTypes,
  listAllActivityTypes,
  listGrowthMeasurements,
  listOverviewRecords,
  listVaccineRecords,
  restoreActivityType,
  restoreCountdown,
  restoreNote,
  restoreRecord,
  saveBabyProfile,
  setActivityTypeShowOnHome,
  setSetting,
  softDeleteActivityType,
  softDeleteCountdown,
  softDeleteNote,
  softDeleteRecord,
  updateRecord,
  type BabyProfile,
  type NewActivityTypeInput,
  type NewRecordInput,
  type TypeSummary,
} from '../db/queries.ts';
import { computeOverview, localDayRange, type OverviewResult } from '../logic/overview.ts';
import {
  groupTimelineDays,
  loadTimelinePage,
  localMidnightMs,
  refreshStartMs,
  reloadTimelineRange,
  type TimelineDay,
} from '../logic/timelinePaging.ts';
import type { ActivityTypeRow, RecordRow } from '../db/types.ts';

/** 设置项（M5a）：持久化在 settings 表，store 启动时加载到内存 */
export interface AppSettings {
  /** 深色模式：跟随系统 / 强制浅色 / 强制深色 */
  themeMode: 'system' | 'light' | 'dark';
  /** 时间格式：跟随系统 / 12 小时制 / 24 小时制 */
  timeFormat: 'system' | '12' | '24';
}

const DEFAULT_SETTINGS: AppSettings = { themeMode: 'system', timeFormat: 'system' };

/** 合法值白名单；库里的脏值（旧版本 / 手改库）按默认处理，不抛错 */
function parseSettings(raw: Record<string, string>): AppSettings {
  const themeMode =
    raw.themeMode === 'light' || raw.themeMode === 'dark' ? raw.themeMode : 'system';
  const timeFormat = raw.timeFormat === '12' || raw.timeFormat === '24' ? raw.timeFormat : 'system';
  return { themeMode, timeFormat };
}

/**
 * 把 timeFormat='system' 解析成实际生效的 '12' | '24'：
 * 用系统的 Intl hourCycle 判断（h11/h12 为 12 小时制），取不到时默认 24。
 */
export function resolveClockFormat(format: AppSettings['timeFormat']): '12' | '24' {
  if (format === '12') return '12';
  if (format === '24') return '24';
  try {
    const hourCycle = new Intl.DateTimeFormat().resolvedOptions().hourCycle;
    if (hourCycle === 'h11' || hourCycle === 'h12') return '12';
  } catch {
    // 取不到系统设置：按 24 小时制处理（与 formatClock 的默认口径一致）
  }
  return '24';
}

/** 时间轴单日分组（M2c；分组纯函数在 src/logic/timelinePaging.ts，此处再导出） */
export type { TimelineDay } from '../logic/timelinePaging.ts';

/**
 * 「已记录，可修改 / 撤销」提示条（2026-11-23）。
 * 只在新增记录保存成功后出现（编辑保存不出现——那次改动本身就是用户主动的），
 * 5 秒后自动消失；「撤销」= 软删刚保存的那条（同样绝不 DELETE）。
 */
export interface SavedBanner {
  /** 刚写入的记录 id（撤销 / 修改都按它定位） */
  recordId: string;
  typeId: string;
  /** 提示条文案里的项目名 */
  typeName: string;
  /** 关键值文案（复用 format.ts 的同一套，如「100 ml」/「5 分钟」） */
  valueText: string;
}

/** 首页所需的数据快照 */
export interface AppState {
  /** init() 是否已跑完（成功或失败都算），根布局据此决定是否继续渲染 */
  ready: boolean;
  baby: BabyProfile | null;
  homeTypes: ActivityTypeRow[];
  summaries: TypeSummary[];
  /** 进行中记录（ended_at 为空的未软删记录），没有则 null */
  ongoing: RecordRow | null;
  /** 今日概览（首页三栏卡）：奶量 / 睡眠 / 换尿布，口径见 src/logic/overview.ts */
  overview: OverviewResult;
  /**
   * 全部**未删除**活动类型的 id（含未启用）。今日概览按它决定隐藏哪些栏，
   * 疫苗页按它判断 `vaccine` 项目是否已被删除（2026-11-23 项目管理）。
   */
  liveTypeIds: string[];
  /** init / refresh 失败时的错误信息 */
  error: string | null;
  /** 启动时调用：加载档案 + 首页类型 + 汇总 + 进行中 */
  init: () => void;
  /** 从库重读全部数据（不做缓存） */
  refresh: () => void;
  /** 写库保存宝宝档案，随后 refresh() */
  saveBaby: (profile: { name: string; gender: string | null; birthdayDate: string | null }) => void;
  /**
   * 插入一条记录（id 在 store 内生成）并 refresh()；供快捷录入弹窗保存用。
   * 传入 banner 时同时弹出底部「已记录…」提示条（5 秒后自动消失）。
   */
  addRecord: (
    rec: Omit<NewRecordInput, 'id'>,
    banner?: { typeName: string; valueText: string },
  ) => void;
  /** 结束当前进行中记录（endedAt = 当前毫秒）并 refresh()；无进行中记录时空操作 */
  stopOngoing: () => void;
  /** 一键开始计时：已有进行中记录时返回 false 且不写库；否则插入进行中记录并 refresh() */
  startTiming: (typeId: string) => boolean;
  /** 时间轴：全部未软删类型（含未启用，供名称/图标），按 sort_order 升序 */
  timelineTypes: ActivityTypeRow[];
  /** 时间轴：按本地自然日倒序分组（只含有记录的日期） */
  timelineDays: TimelineDay[];
  /** 时间轴：下一页游标（已加载区间的最旧一天本地零点）；未加载过为 MAX_SAFE_INTEGER */
  timelineCursor: number;
  /** 时间轴：是否可能还有更早的记录 */
  timelineHasMore: boolean;
  /** 时间轴：是否已加载过首页（聚焦时决定「加载首页」还是「原地刷新」） */
  timelineLoaded: boolean;
  /** 最近一次软删的记录 id（撤销窗口内可撤销），窗口外 / 无删除时为 null */
  undoId: string | null;
  /** 新增记录成功后的「已记录，可修改 / 撤销」提示条；5 秒后自动消失 */
  savedBanner: SavedBanner | null;
  /** 用户主动关掉提示条（点「修改」或超时） */
  dismissSavedBanner: () => void;
  /** 撤销刚保存的那条记录（软删 + 清掉提示条；绝不 DELETE） */
  undoLastSaved: () => void;
  /**
   * 从库重读时间轴首页（聚焦时尚未加载过 / 删除、撤销后首次进入时调用；不做缓存）。
   * 记录按「整天」分页读取，只加载最新一页（见 src/logic/timelinePaging.ts）。
   */
  loadTimeline: () => void;
  /** 时间轴：加载下一页（hasMore 为 false 或正在加载时不做任何事） */
  loadMoreTimeline: () => void;
  /** 时间轴：原地刷新已加载区间（聚焦、删除、撤销后；不缩回第一页） */
  refreshTimeline: () => void;
  /** 软删一条记录（绝不 DELETE）并开启 5 秒撤销窗口，随后刷新时间轴与首页 */
  deleteRecord: (id: string) => void;
  /** 撤销最近一次软删（is_deleted 置回 0）并刷新；撤销后提示条立即消失 */
  undoDelete: () => void;
  /**
   * 倒数日（2026-11-24）：最近一次软删的 id（5 秒撤销窗口内有效）。
   * 与记录删除同口径——列表页与编辑页都走同一个 store 动作，
   * 所以从编辑页删除、回到列表页也能看到「撤销」。
   */
  countdownUndoId: string | null;
  /** 软删一条倒数日（绝不 DELETE）并开启 5 秒撤销窗口 */
  deleteCountdown: (id: string) => void;
  /** 撤销最近一次倒数日软删（is_deleted 置回 0） */
  undoDeleteCountdown: () => void;
  /**
   * 备忘录（2026-11-25）：最近一次软删的 id（5 秒撤销窗口内有效）。
   * 与倒数日同口径——独立计时器、同一个 UNDO_WINDOW_MS。
   */
  noteUndoId: string | null;
  /** 软删一条备忘录（绝不 DELETE）并开启 5 秒撤销窗口 */
  deleteNote: (id: string) => void;
  /** 撤销最近一次备忘录软删（is_deleted 置回 0） */
  undoDeleteNote: () => void;
  /** 生长曲线页：三类生长测量的未软删记录（started_at 升序），loadGrowth 时重读 */
  growthRecords: RecordRow[];
  /** 进入生长曲线页时调用：重读宝宝档案 + 三类测量点（不做缓存；在档案页设置性别返回后即为最新） */
  loadGrowth: () => void;
  /** 疫苗计划页：疫苗接种的未软删记录（started_at 升序），loadVaccines 时重读 */
  vaccineRecords: RecordRow[];
  /** 进入疫苗计划页时调用：重读宝宝档案 + 疫苗记录（不做缓存；在档案页改生日/性别返回后即为最新） */
  loadVaccines: () => void;
  /** 项目管理：新建一个自定义活动类型（写库 + refresh()） */
  addActivityType: (input: NewActivityTypeInput) => void;
  /** 项目管理：软删一个活动类型（内置项同时置 user_modified=1；绝不 DELETE） */
  deleteActivityType: (id: string) => void;
  /** 项目管理：恢复一个已删除的活动类型 */
  restoreActivityType: (id: string) => void;
  /** 项目管理：切换「首页显示」（内置项同时置 user_modified=1） */
  setTypeShowOnHome: (id: string, show: boolean) => void;
  /** 用户设置（M5a）：init 从 settings 表加载；写入后立即生效并持久化 */
  settings: AppSettings;
  /** 设置深色模式：写库 + 立即更新内存（界面即时切换） */
  setThemeMode: (mode: AppSettings['themeMode']) => void;
  /** 设置时间格式：写库 + 立即更新内存 */
  setTimeFormat: (format: AppSettings['timeFormat']) => void;
  /** 免责声明是否已确认（M5b）：settings 表 disclaimerSeen='1' 即视为已看过 */
  disclaimerSeen: boolean;
  /** 确认免责声明（首次启动横幅的「知道了」）：写库 disclaimerSeen='1' 并更新内存 */
  dismissDisclaimer: () => void;
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 撤销窗口：删除后 5 秒内可撤销（PRD §4.4） */
const UNDO_WINDOW_MS = 5000;

/** 「已记录」提示条的显示时长（与撤销窗口同口径：5 秒） */
const SAVED_BANNER_MS = 5000;

/** 撤销倒计时（模块级：定时器不属于渲染状态，不放进 store state） */
let undoTimer: ReturnType<typeof setTimeout> | null = null;

/** 时间轴「加载更多」进行中标记（防止 onEndReached 连续触发重复读库） */
let timelineLoadingMore = false;

function clearUndoTimer(): void {
  if (undoTimer !== null) {
    clearTimeout(undoTimer);
    undoTimer = null;
  }
}

/** 「已记录」提示条倒计时（同样放模块级） */
let savedTimer: ReturnType<typeof setTimeout> | null = null;

function clearSavedTimer(): void {
  if (savedTimer !== null) {
    clearTimeout(savedTimer);
    savedTimer = null;
  }
}

/** 倒数日撤销窗口倒计时（与记录撤销同口径，模块级） */
let countdownUndoTimer: ReturnType<typeof setTimeout> | null = null;

function clearCountdownUndoTimer(): void {
  if (countdownUndoTimer !== null) {
    clearTimeout(countdownUndoTimer);
    countdownUndoTimer = null;
  }
}

/** 备忘录撤销窗口倒计时（与记录 / 倒数日撤销同口径，模块级） */
let noteUndoTimer: ReturnType<typeof setTimeout> | null = null;

function clearNoteUndoTimer(): void {
  if (noteUndoTimer !== null) {
    clearTimeout(noteUndoTimer);
    noteUndoTimer = null;
  }
}

/** 新记录 id：时间戳 + 随机段（本地单机使用，无需引入 UUID 库） */
function newRecordId(): string {
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 从库读取首页所需的一屏数据（同步查询） */
function loadFromDb(): Pick<
  AppState,
  'baby' | 'homeTypes' | 'summaries' | 'ongoing' | 'overview' | 'liveTypeIds'
> {
  const db = getDb();
  const baby = getBabyProfile(db);
  const homeTypes = listActivityTypes(db, { homeOnly: true, enabledOnly: true });
  const nowMs = Date.now();
  // 与 getTypeSummaries 同一「今天」口径：本地自然日 [今天零点, 明天零点)
  const offsetMinutes = -new Date(nowMs).getTimezoneOffset();
  const { fromMs, toMs } = localDayRange(nowMs, offsetMinutes);
  // 未删除的类型 id（含未启用）：概览分栏与疫苗页据此判断项目是否还在
  const liveTypeIds = listActivityTypes(db, { enabledOnly: false }).map((t) => t.id);
  return {
    baby,
    homeTypes,
    summaries: getTypeSummaries(db, homeTypes, nowMs),
    ongoing: getOngoingRecord(db),
    overview: computeOverview(listOverviewRecords(db, fromMs, toMs), nowMs, offsetMinutes),
    liveTypeIds,
  };
}

export const useAppStore = create<AppState>()((set) => ({
  ready: false,
  baby: null,
  homeTypes: [],
  summaries: [],
  ongoing: null,
  overview: { milkMl: 0, sleepMs: 0, diaperCount: 0 },
  liveTypeIds: [],
  timelineTypes: [],
  timelineDays: [],
  timelineCursor: Number.MAX_SAFE_INTEGER,
  timelineHasMore: false,
  timelineLoaded: false,
  undoId: null,
  savedBanner: null,
  countdownUndoId: null,
  noteUndoId: null,
  growthRecords: [],
  vaccineRecords: [],
  error: null,
  settings: DEFAULT_SETTINGS,
  disclaimerSeen: false,

  init: () => {
    try {
      const all = getAllSettings(getDb());
      const settings = parseSettings(all);
      set({
        ...loadFromDb(),
        settings,
        disclaimerSeen: all.disclaimerSeen === '1',
        ready: true,
        error: null,
      });
    } catch (e) {
      // 读取失败：ready 置 true 让界面不再停在加载态，错误交由 UI 呈现
      set({ ready: true, error: errorMessage(e) });
    }
  },

  refresh: () => {
    try {
      set({ ...loadFromDb(), error: null });
    } catch (e) {
      set({ error: errorMessage(e) });
    }
  },

  saveBaby: (profile) => {
    saveBabyProfile(getDb(), profile);
    useAppStore.getState().refresh();
  },

  addRecord: (rec, banner) => {
    const id = newRecordId();
    insertRecord(getDb(), { ...rec, id });
    useAppStore.getState().refresh();
    if (banner !== undefined) {
      clearSavedTimer();
      savedTimer = setTimeout(() => {
        savedTimer = null;
        useAppStore.setState({ savedBanner: null });
      }, SAVED_BANNER_MS);
      set({
        savedBanner: {
          recordId: id,
          typeId: rec.typeId,
          typeName: banner.typeName,
          valueText: banner.valueText,
        },
      });
    }
  },

  dismissSavedBanner: () => {
    clearSavedTimer();
    set({ savedBanner: null });
  },

  undoLastSaved: () => {
    const banner = useAppStore.getState().savedBanner;
    if (banner === null) return;
    clearSavedTimer();
    try {
      softDeleteRecord(getDb(), banner.recordId);
      set({ savedBanner: null });
      useAppStore.getState().refreshTimeline();
      useAppStore.getState().refresh();
    } catch (e) {
      set({ error: errorMessage(e) });
    }
  },

  stopOngoing: () => {
    const ongoing = useAppStore.getState().ongoing;
    if (ongoing === null) return;
    updateRecord(getDb(), ongoing.id, { endedAt: Date.now() });
    useAppStore.getState().refresh();
  },

  startTiming: (typeId) => {
    // 同一时刻只允许一条未结束记录（PRD §6）；已有进行中时不写库，交由 UI 弹确认
    if (useAppStore.getState().ongoing !== null) return false;
    insertRecord(getDb(), {
      id: newRecordId(),
      typeId,
      startedAt: Date.now(),
      endedAt: null,
      amount: null,
      unit: null,
      count: null,
      side: null,
      detail: null,
      note: null,
    });
    useAppStore.getState().refresh();
    return true;
  },

  loadTimeline: () => {
    try {
      // 名称/图标取自全部类型（含未启用与**已删除**：项目被删后，它的历史记录
      // 仍要能显示类型名并可点开编辑——2026-11-23 项目管理）
      const db = getDb();
      const timelineTypes = listAllActivityTypes(db);
      const page = loadTimelinePage(db, Number.MAX_SAFE_INTEGER);
      set({
        timelineTypes,
        timelineDays: groupTimelineDays(page.records),
        timelineCursor: page.nextCursor,
        timelineHasMore: page.hasMore,
        timelineLoaded: true,
        error: null,
      });
    } catch (e) {
      set({ error: errorMessage(e) });
    }
  },

  loadMoreTimeline: () => {
    const { timelineHasMore, timelineCursor } = useAppStore.getState();
    if (!timelineHasMore || timelineLoadingMore) return;
    timelineLoadingMore = true;
    try {
      const db = getDb();
      const page = loadTimelinePage(db, timelineCursor);
      // 下一页全部早于已加载的最旧一天（游标是那天零点），直接追加分组即可
      const moreDays = groupTimelineDays(page.records);
      set({
        timelineDays: [...useAppStore.getState().timelineDays, ...moreDays],
        timelineCursor: page.nextCursor,
        timelineHasMore: page.hasMore,
        error: null,
      });
    } catch (e) {
      set({ error: errorMessage(e) });
    } finally {
      timelineLoadingMore = false;
    }
  },

  refreshTimeline: () => {
    const state = useAppStore.getState();
    // 尚未加载过：按首次进入处理
    if (!state.timelineLoaded) {
      state.loadTimeline();
      return;
    }
    try {
      const db = getDb();
      const timelineTypes = listAllActivityTypes(db);
      const records = reloadTimelineRange(db, refreshStartMs(state.timelineCursor, state.timelineHasMore));
      // 已全部加载过（hasMore=false）时这次是全库重读：游标回到最旧一天的本地零点
      // （无记录时 MAX_SAFE_INTEGER），与 loadTimelinePage 的 nextCursor 语义一致；
      // hasMore=true 时只刷新已加载区间，游标保持不变。
      const oldest = records[records.length - 1];
      set({
        timelineTypes,
        timelineDays: groupTimelineDays(records),
        timelineCursor: state.timelineHasMore
          ? state.timelineCursor
          : oldest === undefined
            ? Number.MAX_SAFE_INTEGER
            : localMidnightMs(oldest.started_at),
        error: null,
      });
    } catch (e) {
      set({ error: errorMessage(e) });
    }
  },

  deleteRecord: (id) => {
    try {
      softDeleteRecord(getDb(), id);
      clearUndoTimer();
      undoTimer = setTimeout(() => {
        undoTimer = null;
        useAppStore.setState({ undoId: null });
      }, UNDO_WINDOW_MS);
      set({ undoId: id });
      useAppStore.getState().refreshTimeline();
      useAppStore.getState().refresh();
    } catch (e) {
      set({ error: errorMessage(e) });
    }
  },

  undoDelete: () => {
    const id = useAppStore.getState().undoId;
    if (id === null) return;
    clearUndoTimer();
    try {
      restoreRecord(getDb(), id);
      set({ undoId: null });
      useAppStore.getState().refreshTimeline();
      useAppStore.getState().refresh();
    } catch (e) {
      set({ error: errorMessage(e) });
    }
  },

  deleteCountdown: (id) => {
    try {
      softDeleteCountdown(getDb(), id);
      clearCountdownUndoTimer();
      countdownUndoTimer = setTimeout(() => {
        countdownUndoTimer = null;
        useAppStore.setState({ countdownUndoId: null });
      }, UNDO_WINDOW_MS);
      set({ countdownUndoId: id });
    } catch (e) {
      set({ error: errorMessage(e) });
    }
  },

  undoDeleteCountdown: () => {
    const id = useAppStore.getState().countdownUndoId;
    if (id === null) return;
    clearCountdownUndoTimer();
    try {
      restoreCountdown(getDb(), id);
      set({ countdownUndoId: null });
    } catch (e) {
      set({ error: errorMessage(e) });
    }
  },

  deleteNote: (id) => {
    try {
      softDeleteNote(getDb(), id);
      clearNoteUndoTimer();
      noteUndoTimer = setTimeout(() => {
        noteUndoTimer = null;
        useAppStore.setState({ noteUndoId: null });
      }, UNDO_WINDOW_MS);
      set({ noteUndoId: id });
    } catch (e) {
      set({ error: errorMessage(e) });
    }
  },

  undoDeleteNote: () => {
    const id = useAppStore.getState().noteUndoId;
    if (id === null) return;
    clearNoteUndoTimer();
    try {
      restoreNote(getDb(), id);
      set({ noteUndoId: null });
    } catch (e) {
      set({ error: errorMessage(e) });
    }
  },

  loadGrowth: () => {
    try {
      // baby 一并重读：在档案页设置性别/生日后返回生长曲线页，立即生效
      const db = getDb();
      set({ baby: getBabyProfile(db), growthRecords: listGrowthMeasurements(db), error: null });
    } catch (e) {
      set({ error: errorMessage(e) });
    }
  },

  loadVaccines: () => {
    try {
      // baby 一并重读：在档案页改生日/性别后返回疫苗计划页，立即生效
      const db = getDb();
      set({ baby: getBabyProfile(db), vaccineRecords: listVaccineRecords(db), error: null });
    } catch (e) {
      set({ error: errorMessage(e) });
    }
  },

  addActivityType: (input) => {
    try {
      insertCustomActivityType(getDb(), input);
    } catch (e) {
      set({ error: errorMessage(e) });
      return;
    }
    useAppStore.getState().refresh();
  },

  deleteActivityType: (id) => {
    try {
      softDeleteActivityType(getDb(), id);
    } catch (e) {
      set({ error: errorMessage(e) });
      return;
    }
    useAppStore.getState().refresh();
  },

  restoreActivityType: (id) => {
    try {
      restoreActivityType(getDb(), id);
    } catch (e) {
      set({ error: errorMessage(e) });
      return;
    }
    useAppStore.getState().refresh();
  },

  setTypeShowOnHome: (id, show) => {
    try {
      setActivityTypeShowOnHome(getDb(), id, show);
    } catch (e) {
      set({ error: errorMessage(e) });
      return;
    }
    useAppStore.getState().refresh();
  },

  setThemeMode: (mode) => {
    try {
      setSetting(getDb(), 'themeMode', mode);
    } catch (e) {
      set({ error: errorMessage(e) });
      return;
    }
    // 先持久化再更新内存：即使写库失败也不让 UI 与库不一致
    set((s) => ({ settings: { ...s.settings, themeMode: mode } }));
  },

  setTimeFormat: (format) => {
    try {
      setSetting(getDb(), 'timeFormat', format);
    } catch (e) {
      set({ error: errorMessage(e) });
      return;
    }
    set((s) => ({ settings: { ...s.settings, timeFormat: format } }));
  },

  dismissDisclaimer: () => {
    try {
      setSetting(getDb(), 'disclaimerSeen', '1');
    } catch (e) {
      set({ error: errorMessage(e) });
      return;
    }
    // 先持久化再更新内存：即使写库失败也让横幅保持显示（与设置项同策略）
    set({ disclaimerSeen: true });
  },
}));
