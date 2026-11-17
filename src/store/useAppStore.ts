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
  listActivityTypes,
  saveBabyProfile,
  type BabyProfile,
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
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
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
}));
