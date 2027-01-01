import { useEffect, useState } from "react";
import type { BangumiDataItem, BangumiDataShard } from "./types";
import { shardCandidates } from "./shard-year";
import { findBangumiData } from "./find-item";
import availableYears from "./shard-years.json";

export { parseShardYear } from "./shard-year";

// 客户端内存缓存：key 为 shard 名称（如 "2026", "2025", "archive"）
const shardMemoryCache = new Map<string, BangumiDataShard>();
const inFlightPromises = new Map<string, Promise<BangumiDataShard | null>>();

async function loadShard(shardName: string): Promise<BangumiDataShard | null> {
  if (shardMemoryCache.has(shardName)) {
    return shardMemoryCache.get(shardName)!;
  }
  if (inFlightPromises.has(shardName)) {
    return inFlightPromises.get(shardName)!;
  }

  const promise = (async () => {
    try {
      const res = await fetch(`/data/bangumi-data/${shardName}.json`);
      if (!res.ok) return null;
      const data = (await res.json()) as BangumiDataShard;
      shardMemoryCache.set(shardName, data);
      return data;
    } catch {
      return null;
    } finally {
      inFlightPromises.delete(shardName);
    }
  })();

  inFlightPromises.set(shardName, promise);
  return promise;
}

/**
 * 客户端异步获取条目在 bangumi-data 中的正版平台与下载映射
 * 0 服务端负担，水合后异步读取静态切片并强缓存
 */
export function useBangumiData(subjectId?: string | number, date?: string) {
  const [data, setData] = useState<BangumiDataItem | null>(null);
  const [loading, setLoading] = useState(true);

  const idStr = subjectId ? String(subjectId) : "";
  const candidateKey = shardCandidates(date, availableYears).join(",");

  useEffect(() => {
    if (!idStr) {
      setData(null);
      setLoading(false);
      return;
    }

    let isMounted = true;
    setLoading(true);

    const checkShards = async () => {
      const item = await findBangumiData(
        idStr,
        candidateKey ? candidateKey.split(",") : [],
        loadShard,
      );
      if (isMounted) {
        setData(item);
        setLoading(false);
      }
    };

    checkShards();

    return () => {
      isMounted = false;
    };
  }, [idStr, candidateKey]);

  return { data, loading };
}
