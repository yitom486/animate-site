import { useSyncExternalStore } from "react";

export type WatchStatus = "watching" | "wish" | "completed" | "dropped";

export const WATCH_STATUS_LABEL: Record<WatchStatus, string> = {
  watching: "在追",
  wish: "想看",
  completed: "已看完",
  dropped: "暂搁",
};

export type WatchlistItem = {
  id: number;
  title: string;
  image?: string;
  score?: number;
  subjectType?: number;
  status: WatchStatus;
  progress: number;
  totalEpisodes?: number;
  updatedAt: number;
};

type WatchlistStore = Record<string, WatchlistItem>;

const STORAGE_KEY = "yayu-watchlist-v1";
const EMPTY_STORE: WatchlistStore = {};

let cachedRaw: string | null = null;
let cachedStore: WatchlistStore = EMPTY_STORE;
const listeners = new Set<() => void>();

function isValidStatus(v: unknown): v is WatchStatus {
  return v === "watching" || v === "wish" || v === "completed" || v === "dropped";
}

function normalizeStore(raw: unknown): WatchlistStore {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const next: WatchlistStore = {};
  for (const [, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const item = value as Record<string, unknown>;
    const id = Number(item.id);
    const title = typeof item.title === "string" ? item.title.trim() : "";
    if (!Number.isInteger(id) || id <= 0 || !title) continue;
    const status: WatchStatus = isValidStatus(item.status) ? item.status : "watching";
    const progress =
      typeof item.progress === "number" && Number.isFinite(item.progress) && item.progress >= 0
        ? Math.floor(item.progress)
        : 0;
    const totalEpisodes =
      typeof item.totalEpisodes === "number" &&
      Number.isFinite(item.totalEpisodes) &&
      item.totalEpisodes > 0
        ? Math.floor(item.totalEpisodes)
        : undefined;
    next[String(id)] = {
      id,
      title: title.slice(0, 200),
      image: typeof item.image === "string" ? item.image : undefined,
      score: typeof item.score === "number" && Number.isFinite(item.score) ? item.score : undefined,
      subjectType:
        typeof item.subjectType === "number" && Number.isFinite(item.subjectType)
          ? item.subjectType
          : undefined,
      status,
      progress,
      totalEpisodes,
      updatedAt:
        typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt)
          ? item.updatedAt
          : Date.now(),
    };
  }
  return next;
}

function readStore(): WatchlistStore {
  if (typeof window === "undefined") return EMPTY_STORE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedStore;
    cachedRaw = raw;
    if (!raw) {
      cachedStore = EMPTY_STORE;
      return cachedStore;
    }
    cachedStore = normalizeStore(JSON.parse(raw));
    return cachedStore;
  } catch {
    return EMPTY_STORE;
  }
}

function emitChange() {
  for (const listener of listeners) {
    listener();
  }
}

function writeStore(next: WatchlistStore) {
  if (typeof window === "undefined") return;
  try {
    const serialized = JSON.stringify(next);
    window.localStorage.setItem(STORAGE_KEY, serialized);
    cachedRaw = serialized;
    cachedStore = next;
  } catch {
    // 隐私模式或空间已满时退化为内存更新
    cachedStore = next;
  }
  emitChange();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (typeof window === "undefined") {
    return () => {
      listeners.delete(listener);
    };
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) {
      cachedRaw = null;
      emitChange();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useWatchlistMap(): WatchlistStore {
  return useSyncExternalStore(subscribe, readStore, () => EMPTY_STORE);
}

export function useWatchlistItem(id: number | null | undefined): WatchlistItem | null {
  const map = useWatchlistMap();
  if (!id) return null;
  return map[String(id)] ?? null;
}

export function useWatchlistItems(): WatchlistItem[] {
  const map = useWatchlistMap();
  return Object.values(map).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function upsertWatchlistItem(input: {
  id: number;
  title: string;
  image?: string;
  score?: number;
  subjectType?: number;
  status: WatchStatus;
  progress?: number;
  totalEpisodes?: number;
}): WatchlistItem {
  const current = readStore();
  const key = String(input.id);
  const existing = current[key];
  const nextProgress = Math.max(0, Math.floor(input.progress ?? existing?.progress ?? 0));
  const total = input.totalEpisodes ?? existing?.totalEpisodes;
  const item: WatchlistItem = {
    id: input.id,
    title: input.title,
    image: input.image ?? existing?.image,
    score: input.score ?? existing?.score,
    subjectType: input.subjectType ?? existing?.subjectType,
    status: input.status,
    progress: total ? Math.min(nextProgress, total) : nextProgress,
    totalEpisodes: total,
    updatedAt: Date.now(),
  };
  writeStore({ ...current, [key]: item });
  return item;
}

export function stepWatchProgress(id: number, delta: number): WatchlistItem | null {
  const current = readStore();
  const key = String(id);
  const existing = current[key];
  if (!existing) return null;
  const rawNext = Math.max(0, existing.progress + delta);
  const capped = existing.totalEpisodes ? Math.min(rawNext, existing.totalEpisodes) : rawNext;
  const nextStatus: WatchStatus =
    existing.totalEpisodes && capped >= existing.totalEpisodes && delta > 0
      ? "completed"
      : existing.status === "wish" && capped > 0
        ? "watching"
        : existing.status;

  const updated: WatchlistItem = {
    ...existing,
    progress: capped,
    status: nextStatus,
    updatedAt: Date.now(),
  };
  writeStore({ ...current, [key]: updated });
  return updated;
}

export function removeWatchlistItem(id: number): void {
  const current = readStore();
  const key = String(id);
  if (!(key in current)) return;
  const next = { ...current };
  delete next[key];
  writeStore(next);
}

export function exportWatchlistJson(): string {
  const items = Object.values(readStore()).sort((a, b) => b.updatedAt - a.updatedAt);
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      items,
    },
    null,
    2,
  );
}

export function importWatchlistJson(jsonText: string): { imported: number } {
  const parsed: unknown = JSON.parse(jsonText);
  let rawRecord: Record<string, unknown> = {};
  if (Array.isArray(parsed)) {
    for (const entry of parsed) {
      if (entry && typeof entry === "object" && "id" in entry) {
        rawRecord[String((entry as { id: unknown }).id)] = entry;
      }
    }
  } else if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.items)) {
      for (const entry of obj.items) {
        if (entry && typeof entry === "object" && "id" in entry) {
          rawRecord[String((entry as { id: unknown }).id)] = entry;
        }
      }
    } else {
      rawRecord = obj;
    }
  }
  const normalized = normalizeStore(rawRecord);
  const count = Object.keys(normalized).length;
  if (count === 0) {
    throw new Error("未检测到有效的追番条目");
  }
  writeStore({ ...readStore(), ...normalized });
  return { imported: count };
}

export function mergeWatchlistItems(items: WatchlistItem[]): { imported: number } {
  const rawRecord: Record<string, unknown> = {};
  for (const item of items) {
    rawRecord[String(item.id)] = item;
  }
  const normalized = normalizeStore(rawRecord);
  const count = Object.keys(normalized).length;
  if (count === 0) return { imported: 0 };
  writeStore({ ...readStore(), ...normalized });
  return { imported: count };
}
