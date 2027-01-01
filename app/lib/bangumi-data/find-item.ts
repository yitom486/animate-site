import type { BangumiDataItem, BangumiDataShard } from "./types";

/** Stop as soon as a static shard contains the subject; caller owns caching. */
export async function findBangumiData(
  subjectId: string,
  candidates: readonly string[],
  loadShard: (name: string) => Promise<BangumiDataShard | null>,
): Promise<BangumiDataItem | null> {
  for (const name of candidates) {
    const shard = await loadShard(name);
    if (shard && Object.hasOwn(shard, subjectId)) return shard[subjectId]!;
  }
  return null;
}
