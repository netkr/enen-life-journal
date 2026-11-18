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
  insertRecord,
  listActivityTypes,
  listGrowthMeasurements,
  listRecordsBetween,
  restoreRecord,
  saveBabyProfile,
  softDeleteRecord,
  updateRecord,
  type BabyProfile,
  type NewRecordInput,
  type TypeSummary,
} from '../db/queries.ts';
import type { ActivityTypeRow, RecordRow } from '../db/types.ts';

/** 时间轴单日分组（M2c） */
export interface TimelineDay {
  /** 本地自然日，格式 YYYY-MM-DD（宝宝年龄按此日计算） */
  dateKey: string;
  /** 该日记录，started_at 倒序 */
  records: RecordRow[];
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
  /** init / refresh 失败时的错误信息 */
  error: string | null;
  /** 启动时调用：加载档案 + 首页类型 + 汇总 + 进行中 */
  init: () => void;
  /** 从库重读全部数据（不做缓存） */
  refresh: () => void;
  /** 写库保存宝宝档案，随后 refresh() */
  saveBaby: (profile: { name: string; gender: string | null; birthdayDate: string | null }) => void;
  /** 插入一条记录（id 在 store 内生成）并 refresh()；供快捷录入弹窗保存用 */
  addRecord: (rec: Omit<NewRecordInput, 'id'>) => void;
  /** 结束当前进行中记录（endedAt = 当前毫秒）并 refresh()；无进行中记录时空操作 */
  stopOngoing: () => void;
  /** 一键开始计时：已有进行中记录时返回 false 且不写库；否则插入进行中记录并 refresh() */
  startTiming: (typeId: string) => boolean;
  /** 时间轴：全部未软删类型（含未启用，供名称/图标），按 sort_order 升序 */
  timelineTypes: ActivityTypeRow[];
  /** 时间轴：按本地自然日倒序分组（只含有记录的日期） */
  timelineDays: TimelineDay[];
  /** 最近一次软删的记录 id（撤销窗口内可撤销），窗口外 / 无删除时为 null */
  undoId: string | null;
  /** 从库重读时间轴数据（进入时间轴页、删除、撤销后调用；不做缓存） */
  loadTimeline: () => void;
  /** 软删一条记录（绝不 DELETE）并开启 5 秒撤销窗口，随后刷新时间轴与首页 */
  deleteRecord: (id: string) => void;
  /** 撤销最近一次软删（is_deleted 置回 0）并刷新；撤销后提示条立即消失 */
  undoDelete: () => void;
  /** 生长曲线页：三类生长测量的未软删记录（started_at 升序），loadGrowth 时重读 */
  growthRecords: RecordRow[];
  /** 进入生长曲线页时调用：重读宝宝档案 + 三类测量点（不做缓存；在档案页设置性别返回后即为最新） */
  loadGrowth: () => void;
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 撤销窗口：删除后 5 秒内可撤销（PRD §4.4） */
const UNDO_WINDOW_MS = 5000;

/** 撤销倒计时（模块级：定时器不属于渲染状态，不放进 store state） */
let undoTimer: ReturnType<typeof setTimeout> | null = null;

function clearUndoTimer(): void {
  if (undoTimer !== null) {
    clearTimeout(undoTimer);
    undoTimer = null;
  }
}

/** 本地时区日期键 YYYY-MM-DD（时间轴按本地自然日分组） */
function localDateKey(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 新记录 id：时间戳 + 随机段（本地单机使用，无需引入 UUID 库） */
function newRecordId(): string {
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 从库读取首页所需的一屏数据（同步查询） */
function loadFromDb(): Pick<AppState, 'baby' | 'homeTypes' | 'summaries' | 'ongoing'> {
  const db = getDb();
  const baby = getBabyProfile(db);
  const homeTypes = listActivityTypes(db, { homeOnly: true, enabledOnly: true });
  return {
    baby,
    homeTypes,
    summaries: getTypeSummaries(db, homeTypes, Date.now()),
    ongoing: getOngoingRecord(db),
  };
}

export const useAppStore = create<AppState>()((set) => ({
  ready: false,
  baby: null,
  homeTypes: [],
  summaries: [],
  ongoing: null,
  timelineTypes: [],
  timelineDays: [],
  undoId: null,
  growthRecords: [],
  error: null,

  init: () => {
    try {
      set({ ...loadFromDb(), ready: true, error: null });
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

  addRecord: (rec) => {
    insertRecord(getDb(), { ...rec, id: newRecordId() });
    useAppStore.getState().refresh();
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
      // 名称/图标取自全部未软删类型（含未启用：时间轴要能显示历史记录的类型名）
      const db = getDb();
      const timelineTypes = listActivityTypes(db, { enabledOnly: false });
      const records = listRecordsBetween(db, 0, Number.MAX_SAFE_INTEGER);
      // SQL 已按 started_at 倒序：顺序遍历即得到「日期倒序、日内倒序」的分组
      const timelineDays: TimelineDay[] = [];
      let current: TimelineDay | null = null;
      for (const r of records) {
        const dateKey = localDateKey(r.started_at);
        if (current === null || current.dateKey !== dateKey) {
          current = { dateKey, records: [r] };
          timelineDays.push(current);
        } else {
          current.records.push(r);
        }
      }
      set({ timelineTypes, timelineDays, error: null });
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
      useAppStore.getState().loadTimeline();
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
      useAppStore.getState().loadTimeline();
      useAppStore.getState().refresh();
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
}));
