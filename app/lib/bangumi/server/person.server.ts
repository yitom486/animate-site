import { bgmGet } from "./client.server";
import { BGM_API_ROUTES } from "./api-routes.server";
import { BGM_TIMEOUT_MS, CACHE_MAX_ENTRIES, CACHE_TTL_DETAIL_MS } from "./config.server";
import { createCache, withCache } from "~/lib/cache";
import { toHttps } from "~/lib/anime-meta";
import type { UpstreamRequestOptions } from "~/lib/upstream";

type RawPersonDetail = {
  id: number;
  name?: string;
  type?: number; // 1: 个人, 2: 公司, 3: 组合
  career?: string[];
  summary?: string;
  images?: { large?: string; medium?: string; common?: string; grid?: string };
};

type RawPersonSubject = {
  id: number;
  name?: string;
  name_cn?: string;
  staff?: string;
  type?: number;
  image?: string;
  date?: string;
};

export type PersonWorkItem = {
  id: number;
  name: string;
  nameCn: string;
  staff: string;
  type: number;
  image?: string;
  date?: string;
};

export type PersonTimelinePayload = {
  id: number;
  name: string;
  type: number;
  career: string[];
  summary: string;
  image?: string;
  works: PersonWorkItem[];
};

const personCache = createCache<PersonTimelinePayload>({
  ttlMs: CACHE_TTL_DETAIL_MS,
  maxEntries: CACHE_MAX_ENTRIES.detail,
});

export async function fetchPersonTimeline(
  id: string,
  options?: UpstreamRequestOptions,
): Promise<PersonTimelinePayload> {
  return withCache(
    personCache,
    `person:v1:${id}`,
    async () => {
      const opts: UpstreamRequestOptions = {
        timeoutMs: options?.timeoutMs ?? BGM_TIMEOUT_MS.detail,
      };
      const [detail, subjectsRaw] = await Promise.all([
        bgmGet<RawPersonDetail>(BGM_API_ROUTES.personDetail(id), undefined, opts),
        bgmGet<RawPersonSubject[]>(BGM_API_ROUTES.personSubjects(id), undefined, opts).catch(
          () => [] as RawPersonSubject[],
        ),
      ]);

      // 按 subject id 去重合并角色/职位，并按日期倒序排列
      const workMap = new Map<number, PersonWorkItem>();
      for (const row of subjectsRaw ?? []) {
        if (!row?.id) continue;
        const existing = workMap.get(row.id);
        if (existing) {
          if (row.staff && !existing.staff.includes(row.staff)) {
            existing.staff = existing.staff ? `${existing.staff} / ${row.staff}` : row.staff;
          }
          continue;
        }
        workMap.set(row.id, {
          id: row.id,
          name: row.name ?? "",
          nameCn: row.name_cn ?? "",
          staff: row.staff ?? "",
          type: row.type ?? 2,
          image: toHttps(row.image),
          date: row.date ?? undefined,
        });
      }

      const works = Array.from(workMap.values())
        .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))
        .slice(0, 60);

      return {
        id: detail.id,
        name: detail.name ?? `人物 #${id}`,
        type: detail.type ?? 1,
        career: detail.career ?? [],
        summary: (detail.summary ?? "").trim(),
        image: toHttps(
          detail.images?.large ||
            detail.images?.medium ||
            detail.images?.common ||
            detail.images?.grid,
        ),
        works,
      };
    },
    { signal: options?.signal, useEdge: true, onStatus: options?.onCacheStatus },
  );
}
