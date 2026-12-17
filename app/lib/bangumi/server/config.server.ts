/** Bangumi API User-Agent，必填，格式：开发者/项目名 (主页URL) */
export const BGM_USER_AGENT = "yhang/anime-site (https://github.com/yhang)";

export const BGM_V0 = "https://api.bgm.tv/v0";
export const BGM_LEGACY = "https://api.bgm.tv";
/** 新版前端私有 API（p1）：吐槽 / 评论等，GET 无需登录 */
export const BGM_NEXT = "https://next.bgm.tv";

/** POST /search/subjects 单次最多 20 条；limit/offset 须放在 URL query */
export const BGM_SEARCH_PAGE_SIZE = 20;

/** 全类型搜索每个分类预览条数（桌面 7 列刚好 2 满行，手机 2 列刚好 7 满行） */
export const SEARCH_GROUP_PAGE_SIZE = 14;

/** 单类型全局重排搜索每页条数（桌面 7 列刚好 3 满行，3 列刚好 7 满行） */
export const SEARCH_RERANK_PAGE_SIZE = 21;

/** 单类型重排最多并发拉取的上游页数（4 页 = 80 条候选，兼顾重排质量与 Worker CPU/子请求预算） */
export const SEARCH_RERANK_SINGLE_MAX_PAGES = 4;

/** 全类型重排每类最多拉取的上游页数（2 页 = 40 条候选，避免 5 类并发子请求过多触发 CPU 限制） */
export const SEARCH_RERANK_GROUP_MAX_PAGES = 2;

export { CACHE_TTL_LIST_MS, CACHE_TTL_DETAIL_MS, CACHE_MAX_ENTRIES } from "../constants";

/** Bangumi 上游请求超时（毫秒）；后续可按 P95 采样调整 */
export const BGM_TIMEOUT_MS = {
  detail: 8_000,
  list: 10_000,
  search: 10_000,
  calendar: 10_000,
  comments: 8_000,
} as const;
