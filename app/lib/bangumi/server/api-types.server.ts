import type { AnimeCardData } from "~/lib/anime-meta";
import type { SearchSortValue } from "../types";

export type RawSubject = AnimeCardData & {
  /** Legacy /calendar 等接口将排名放在顶层 rank 字段 */
  rank?: number;
  summary?: string;
  infobox?: unknown;
  collection?: unknown;
  meta_tags?: unknown;
};

export type SubjectListResponse = {
  data: RawSubject[];
  total: number;
  limit?: number;
  offset?: number;
};

export type SearchSubjectsBody = {
  keyword?: string;
  sort?: SearchSortValue;
  filter?: {
    type?: number[];
    tag?: string[];
    air_date?: string[];
    rank?: string[];
  };
};
