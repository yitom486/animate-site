import { createCache, withCache } from "~/lib/cache";
import { bgmPost } from "./client.server";
import { BGM_API_ROUTES } from "./api-routes.server";
import {
  BGM_SEARCH_PAGE_SIZE,
  BGM_TIMEOUT_MS,
  CACHE_MAX_ENTRIES,
  CACHE_TTL_LIST_MS,
  SEARCH_GROUP_PAGE_SIZE,
  SEARCH_RERANK_GROUP_MAX_PAGES,
  SEARCH_RERANK_PAGE_SIZE,
  SEARCH_RERANK_SINGLE_MAX_PAGES,
} from "./config.server";
import { getCurrentAnimeSeasonAirDateFilter } from "./season.server";
import { trimSubjects } from "./trim.server";
import { getTypeLabel } from "../params";
import type { AnimeCardData } from "~/lib/anime-meta";
import {
  SEARCH_SORT_DEFAULT,
  SUBJECT_TYPE_ALL,
  SUBJECT_TYPE_ORDER,
  isSearchSort,
  type ListQuery,
  type SearchGroup,
  type SearchSortValue,
  type SubjectTypeValue,
} from "../types";
import type { SearchSubjectsBody, SubjectListResponse } from "./api-types.server";
import type { UpstreamRequestOptions } from "~/lib/upstream";

type SearchPage = { items: AnimeCardData[]; total: number };

type GroupedSearch = SearchPage & { groups: SearchGroup[]; failedGroupCount?: number };

type RerankedPool = { items: AnimeCardData[]; rawTotal: number };

type RerankSort = Exclude<SearchSortValue, "match">;

const searchPoolCache = createCache<RerankedPool>({
  ttlMs: CACHE_TTL_LIST_MS,
  maxEntries: CACHE_MAX_ENTRIES.list,
});

const searchOpts = (options?: UpstreamRequestOptions): UpstreamRequestOptions => ({
  ...options,
  timeoutMs: options?.timeoutMs ?? BGM_TIMEOUT_MS.search,
});

function rankOf(item: AnimeCardData): number | null {
  const r = item.rating?.rank;
  return typeof r === "number" && r > 0 ? r : null;
}

function scoreOf(item: AnimeCardData): number {
  const s = item.rating?.score;
  return typeof s === "number" && s > 0 ? s : 0;
}

function votesOf(item: AnimeCardData): number {
  return item.rating?.total ?? 0;
}

function compareSearchSubjects(a: AnimeCardData, b: AnimeCardData, sort: RerankSort): number {
  const ra = rankOf(a);
  const rb = rankOf(b);

  if (sort === "rank") {
    if (ra !== null && rb !== null && ra !== rb) return ra - rb;
    if (ra !== null && rb === null) return -1;
    if (ra === null && rb !== null) return 1;
    const voteDiff = votesOf(b) - votesOf(a);
    if (voteDiff !== 0) return voteDiff;
    const scoreDiff = scoreOf(b) - scoreOf(a);
    if (scoreDiff !== 0) return scoreDiff;
    return a.id - b.id;
  }

  if (sort === "score") {
    const scoreDiff = scoreOf(b) - scoreOf(a);
    if (scoreDiff !== 0) return scoreDiff;
    const voteDiff = votesOf(b) - votesOf(a);
    if (voteDiff !== 0) return voteDiff;
    const rankDiff = (ra ?? Number.POSITIVE_INFINITY) - (rb ?? Number.POSITIVE_INFINITY);
    if (rankDiff !== 0) return rankDiff;
    return a.id - b.id;
  }

  // heat: 按评分/收藏热度降序
  const voteDiff = votesOf(b) - votesOf(a);
  if (voteDiff !== 0) return voteDiff;
  const rankDiff = (ra ?? Number.POSITIVE_INFINITY) - (rb ?? Number.POSITIVE_INFINITY);
  if (rankDiff !== 0) return rankDiff;
  const scoreDiff = scoreOf(b) - scoreOf(a);
  if (scoreDiff !== 0) return scoreDiff;
  return a.id - b.id;
}

async function postSearch(
  body: SearchSubjectsBody,
  limit: number,
  offset: number,
  options?: UpstreamRequestOptions,
): Promise<SearchPage> {
  const res = await bgmPost<SubjectListResponse>(
    BGM_API_ROUTES.searchSubjects(),
    body,
    { limit, offset },
    searchOpts(options),
  );

  return {
    items: trimSubjects(res.data),
    total: res.total ?? 0,
  };
}

async function fetchCandidatePages(
  body: SearchSubjectsBody,
  maxPages: number,
  options?: UpstreamRequestOptions,
): Promise<SearchPage> {
  const first = await postSearch(body, BGM_SEARCH_PAGE_SIZE, 0, options);
  const pagesToFetch = Math.min(maxPages, Math.ceil(first.total / BGM_SEARCH_PAGE_SIZE));
  if (pagesToFetch <= 1) {
    return first;
  }

  const rest = await Promise.allSettled(
    Array.from({ length: pagesToFetch - 1 }, (_, i) =>
      postSearch(body, BGM_SEARCH_PAGE_SIZE, (i + 1) * BGM_SEARCH_PAGE_SIZE, options),
    ),
  );

  const items = [...first.items];
  for (const result of rest) {
    if (result.status === "fulfilled") {
      items.push(...result.value.items);
    }
  }

  return { items, total: first.total };
}

async function loadRerankedSearchPool(
  keyword: string,
  type: SubjectTypeValue,
  sort: RerankSort,
  maxPages: number,
  minItems: number,
  options?: UpstreamRequestOptions,
): Promise<RerankedPool> {
  const key = `search-pool:v1:${JSON.stringify([type, keyword, sort, maxPages, minItems])}`;
  return withCache(
    searchPoolCache,
    key,
    async () => {
      // 共享任务只带 timeout，不绑定单次请求的 abort，避免一人取消拖死其他等待者
      const poolOpts: UpstreamRequestOptions = { timeoutMs: options?.timeoutMs };
      const upstreamSort: SearchSubjectsBody["sort"] = sort === "heat" ? "heat" : "score";
      const typeFilter = [Number(type)];

      const ranked = await fetchCandidatePages(
        {
          keyword,
          sort: upstreamSort,
          filter: { type: typeFilter, rank: [">0"] },
        },
        maxPages,
        poolOpts,
      );

      const dedup = new Map<number, AnimeCardData>();
      for (const item of ranked.items) {
        if (!dedup.has(item.id)) dedup.set(item.id, item);
      }

      let fallbackTotal = 0;
      if (dedup.size < minItems) {
        const fallbackPages =
          ranked.total === 0 && minItems > BGM_SEARCH_PAGE_SIZE ? Math.min(2, maxPages) : 1;
        const fallback = await fetchCandidatePages(
          {
            keyword,
            sort: upstreamSort,
            filter: { type: typeFilter },
          },
          fallbackPages,
          poolOpts,
        );
        fallbackTotal = fallback.total;
        for (const item of fallback.items) {
          if (!dedup.has(item.id)) dedup.set(item.id, item);
        }
      }

      const sorted = Array.from(dedup.values()).sort((a, b) => compareSearchSubjects(a, b, sort));
      return {
        items: sorted,
        rawTotal: Math.max(ranked.total, fallbackTotal, sorted.length),
      };
    },
    { signal: options?.signal, useEdge: true },
  );
}

async function searchByType(
  query: ListQuery,
  type: SubjectTypeValue,
  offset: number,
  limit = BGM_SEARCH_PAGE_SIZE,
  options?: UpstreamRequestOptions,
): Promise<SearchPage> {
  const filter: SearchSubjectsBody["filter"] = { type: [Number(type)] };

  if (query.view === "tag" && query.tag) {
    filter.tag = [query.tag];
  }

  let sort: SearchSubjectsBody["sort"] = "match";
  let keyword = query.q;

  if (query.view === "heat") {
    sort = "heat";
    keyword = keyword || "";
    filter.air_date = getCurrentAnimeSeasonAirDateFilter();
  } else if (query.view === "search") {
    sort = isSearchSort(query.sort) ? query.sort : SEARCH_SORT_DEFAULT;
    if (!keyword) return { items: [], total: 0 };
  } else if (query.view === "tag") {
    sort = "rank";
    keyword = keyword || query.tag || "";
  }

  return postSearch({ keyword, sort, filter }, limit, offset, options);
}

async function fetchGroupedSearch(
  query: ListQuery,
  options?: UpstreamRequestOptions,
): Promise<GroupedSearch> {
  if (!query.q) return { items: [], total: 0, groups: [] };

  const searchSort: SearchSortValue = isSearchSort(query.sort) ? query.sort : SEARCH_SORT_DEFAULT;

  const settled = await Promise.allSettled(
    SUBJECT_TYPE_ORDER.map(async (type) => {
      if (searchSort === "match") {
        const page = await searchByType(query, type, 0, SEARCH_GROUP_PAGE_SIZE, options);
        const group: SearchGroup = {
          type,
          label: getTypeLabel(type),
          items: page.items,
          total: page.total,
        };
        return group;
      }

      const pool = await loadRerankedSearchPool(
        query.q,
        type,
        searchSort,
        SEARCH_RERANK_GROUP_MAX_PAGES,
        SEARCH_GROUP_PAGE_SIZE,
        options,
      );
      const group: SearchGroup = {
        type,
        label: getTypeLabel(type),
        items: pool.items.slice(0, SEARCH_GROUP_PAGE_SIZE),
        total: pool.rawTotal,
      };
      return group;
    }),
  );

  let failedGroupCount = 0;
  const groups = settled.flatMap((result) => {
    if (result.status === "rejected") {
      failedGroupCount += 1;
      return [];
    }
    if (result.value.total > 0) {
      return [result.value];
    }
    return [];
  });

  return {
    items: groups.flatMap((group) => group.items),
    groups,
    total: groups.reduce((sum, group) => sum + group.total, 0),
    failedGroupCount: failedGroupCount > 0 ? failedGroupCount : undefined,
  };
}

/**
 * POST /v0/search/subjects — 近期注目 / 标签 / 关键词搜索
 *
 * limit/offset 必须放在 URL query，不能放在 body。
 * sort=heat 为总收藏人数；「30 日注目」无公开 API，heat 视图用当季 air_date 近似。
 * type=all 时按分类并发搜索，结果分块返回。
 */
export async function fetchSearchList(
  query: ListQuery,
  offset: number,
  options?: UpstreamRequestOptions,
): Promise<GroupedSearch> {
  if (query.view === "search" && query.type === SUBJECT_TYPE_ALL) {
    return fetchGroupedSearch(query, options);
  }

  if (query.type === SUBJECT_TYPE_ALL) {
    return { items: [], total: 0, groups: [] };
  }

  if (query.view === "search") {
    const searchSort: SearchSortValue = isSearchSort(query.sort) ? query.sort : SEARCH_SORT_DEFAULT;
    if (searchSort !== "match") {
      if (!query.q) return { items: [], total: 0, groups: [] };
      const pool = await loadRerankedSearchPool(
        query.q,
        query.type,
        searchSort,
        SEARCH_RERANK_SINGLE_MAX_PAGES,
        SEARCH_RERANK_PAGE_SIZE,
        options,
      );
      return {
        items: pool.items.slice(offset, offset + SEARCH_RERANK_PAGE_SIZE),
        total: pool.items.length,
        groups: [],
      };
    }
  }

  const page = await searchByType(query, query.type, offset, BGM_SEARCH_PAGE_SIZE, options);
  return { ...page, groups: [] };
}
