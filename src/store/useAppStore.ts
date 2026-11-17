/**
 * 全局应用状态（Zustand）。
 *
 * 数据不缓存：refresh() / saveBaby() 每次都从 SQLite 重新读取全部首页所需数据
 * （DB 是唯一事实来源，store 只是最近一次读取结果的快照）。
 */

import { create } from 'zustand';

import {
  getBabyProfile,
  getOngoingRecord,
  getTypeSummaries,
  insertRecord,
  listActivityTypes,
  saveBabyProfile,
  updateRecord,
  type BabyProfile,
  type NewRecordInput,
  type TypeSummary,
} from '../db/queries.ts';
import type { ActivityTypeRow, RecordRow } from '../db/types.ts';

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
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 新记录 id：时间戳 + 随机段（本地单机使用，无需引入 UUID 库） */
function newRecordId(): string {
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 从库读取首页所需的一屏数据（同步查询） */
function loadFromDb(): Pick<AppState, 'baby' | 'homeTypes' | 'summaries' | 'ongoing'> {
  const baby = getBabyProfile();
  const homeTypes = listActivityTypes({ homeOnly: true, enabledOnly: true });
  return {
    baby,
    homeTypes,
    summaries: getTypeSummaries(homeTypes, Date.now()),
    ongoing: getOngoingRecord(),
  };
}

export const useAppStore = create<AppState>()((set) => ({
  ready: false,
  baby: null,
  homeTypes: [],
  summaries: [],
  ongoing: null,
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
    saveBabyProfile(profile);
    useAppStore.getState().refresh();
  },

  addRecord: (rec) => {
    insertRecord({ ...rec, id: newRecordId() });
    useAppStore.getState().refresh();
  },

  stopOngoing: () => {
    const ongoing = useAppStore.getState().ongoing;
    if (ongoing === null) return;
    updateRecord(ongoing.id, { endedAt: Date.now() });
    useAppStore.getState().refresh();
  },

  startTiming: (typeId) => {
    // 同一时刻只允许一条未结束记录（PRD §6）；已有进行中时不写库，交由 UI 弹确认
    if (useAppStore.getState().ongoing !== null) return false;
    insertRecord({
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
}));
