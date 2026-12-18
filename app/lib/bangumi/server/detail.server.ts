import { bgmGet } from "./client.server";
import { BGM_API_ROUTES } from "./api-routes.server";
import type { DetailPayload, Episode, Person, SubjectDetail } from "../types-detail";
import { createCache, withCache } from "~/lib/cache";
import type { UpstreamRequestOptions } from "~/lib/upstream";
import { BGM_TIMEOUT_MS, CACHE_MAX_ENTRIES, CACHE_TTL_DETAIL_MS } from "./config.server";
import { pickStaffByType } from "../staff-by-type";
import { isAnimeSubjectType } from "../subject-display";
import { toHttps } from "~/lib/anime-meta";

export const serverDetailCache = createCache<DetailPayload>({
  ttlMs: CACHE_TTL_DETAIL_MS,
  maxEntries: CACHE_MAX_ENTRIES.detail,
});

const detailOpts = (options?: UpstreamRequestOptions): UpstreamRequestOptions => ({
  timeoutMs: options?.timeoutMs ?? BGM_TIMEOUT_MS.detail,
});

/** GET /v0/subjects/{id} — 条目详情 */
export async function fetchSubjectDetail(
  id: string,
  options?: UpstreamRequestOptions,
): Promise<SubjectDetail> {
  return bgmGet<SubjectDetail>(BGM_API_ROUTES.subjectDetail(id), undefined, detailOpts(options));
}

/** GET /v0/subjects/{id}/persons — 制作人员 / 声优 */
export async function fetchSubjectPersons(
  id: string,
  options?: UpstreamRequestOptions,
): Promise<Person[]> {
  return bgmGet<Person[]>(BGM_API_ROUTES.subjectPersons(id), undefined, detailOpts(options));
}

/** GET /v0/episodes — 章节列表 */
export async function fetchSubjectEpisodes(
  id: string,
  limit = 100,
  options?: UpstreamRequestOptions,
): Promise<Episode[]> {
  const res = await bgmGet<{ data: Episode[] }>(
    BGM_API_ROUTES.episodes(),
    { subject_id: id, limit },
    detailOpts(options),
  );
  return res.data ?? [];
}

/** @deprecated 使用 pickStaffByType */
export function pickStaff(persons: Person[]) {
  return pickStaffByType(persons, 2);
}

const KEY_STAFF_ROLES = new Set([
  "导演",
  "监督",
  "总导演",
  "原作",
  "系列构成",
  "动画制作",
  "制作",
  "音乐",
  "人物设定",
  "作者",
  "开发",
  "发行",
]);

function pickStaffLinks(persons: Person[]) {
  const seen = new Set<string>();
  const links: Array<{ role: string; id: number; name: string }> = [];
  for (const p of persons ?? []) {
    if (!p?.id || !p.name || !KEY_STAFF_ROLES.has(p.relation)) continue;
    const key = `${p.relation}:${p.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({ role: p.relation, id: p.id, name: p.name });
    if (links.length >= 12) break;
  }
  return links;
}

function trimSubjectDetail(raw: SubjectDetail): SubjectDetail {
  const aliases = raw.infobox?.filter((item) => item.key === "别名");
  return {
    id: raw.id,
    type: raw.type,
    name: raw.name,
    name_cn: raw.name_cn,
    ...(raw.date ? { date: raw.date } : {}),
    ...(raw.eps != null ? { eps: raw.eps } : {}),
    ...(raw.total_episodes != null ? { total_episodes: raw.total_episodes } : {}),
    ...(raw.platform ? { platform: raw.platform } : {}),
    ...(raw.summary ? { summary: raw.summary } : {}),
    ...(raw.images
      ? {
          images: {
            large: raw.images.large,
            ...(raw.images.common ? { common: raw.images.common } : {}),
            ...(raw.images.medium ? { medium: raw.images.medium } : {}),
            ...(raw.images.grid ? { grid: raw.images.grid } : {}),
          },
        }
      : {}),
    ...(raw.rating
      ? {
          rating: {
            score: raw.rating.score,
            total: raw.rating.total,
            rank: raw.rating.rank,
          },
        }
      : {}),
    ...(raw.tags?.length
      ? {
          tags: raw.tags.slice(0, 12).map((t) => ({ name: t.name, count: t.count })),
        }
      : {}),
    ...(aliases?.length ? { infobox: aliases } : {}),
  };
}

function trimEpisodes(episodes: Episode[]): Episode[] {
  return episodes.map((e) => ({
    id: e.id,
    type: e.type,
    name: e.name,
    name_cn: e.name_cn,
    sort: e.sort,
    ...(e.airdate ? { airdate: e.airdate } : {}),
  }));
}

/** 复合查询详情接口（包含基本信息、人员、章节），带 LRU + single-flight */
export async function fetchCachedDetail(
  id: string,
  options?: UpstreamRequestOptions,
): Promise<DetailPayload> {
  return withCache(
    serverDetailCache,
    `detail:v4:${id}`,
    async () => {
      const opts = detailOpts(options);
      const [subject, persons] = await Promise.all([
        fetchSubjectDetail(id, opts),
        fetchSubjectPersons(id, opts),
      ]);

      const episodes = isAnimeSubjectType(subject.type)
        ? await fetchSubjectEpisodes(id, 100, opts)
        : [];

      return {
        subject: trimSubjectDetail(subject),
        staff: pickStaffByType(persons, subject.type),
        staffLinks: pickStaffLinks(persons),
        episodes: trimEpisodes(episodes),
      };
    },
    { signal: options?.signal, useEdge: true, onStatus: options?.onCacheStatus },
  );
}

export type RelatedSubjectLite = {
  id: number;
  name: string;
  nameCn: string;
  relation: string;
  type: number;
  image?: string;
};

export type CharacterLite = {
  id: number;
  name: string;
  relation: string;
  image?: string;
  actor?: {
    id: number;
    name: string;
  };
};

export type SubjectRelationsPayload = {
  related: RelatedSubjectLite[];
  characters: CharacterLite[];
};

type RawRelated = {
  id: number;
  name?: string;
  name_cn?: string;
  relation?: string;
  type?: number;
  images?: { grid?: string; small?: string; medium?: string };
};

type RawCharacter = {
  id: number;
  name?: string;
  relation?: string;
  images?: { grid?: string; small?: string; medium?: string };
  actors?: Array<{ id: number; name?: string }>;
};

const relationsCache = createCache<SubjectRelationsPayload>({
  ttlMs: CACHE_TTL_DETAIL_MS,
  maxEntries: CACHE_MAX_ENTRIES.detail,
});

/** 关联条目 + 角色（详情增强；与核心详情分离，避免拉长首屏） */
export async function fetchSubjectRelations(
  id: string,
  options?: UpstreamRequestOptions,
): Promise<SubjectRelationsPayload> {
  return withCache(
    relationsCache,
    `relations:${id}`,
    async () => {
      const opts = detailOpts(options);
      const [relatedRaw, charactersRaw] = await Promise.all([
        bgmGet<RawRelated[]>(BGM_API_ROUTES.subjectRelated(id), undefined, opts).catch(
          () => [] as RawRelated[],
        ),
        bgmGet<RawCharacter[]>(BGM_API_ROUTES.subjectCharacters(id), undefined, opts).catch(
          () => [] as RawCharacter[],
        ),
      ]);

      const related: RelatedSubjectLite[] = (relatedRaw ?? []).slice(0, 24).map((row) => ({
        id: row.id,
        name: row.name ?? "",
        nameCn: row.name_cn ?? "",
        relation: row.relation ?? "",
        type: row.type ?? 0,
        image: toHttps(row.images?.grid || row.images?.small || row.images?.medium),
      }));

      const characters: CharacterLite[] = (charactersRaw ?? []).slice(0, 16).map((row) => {
        const mainActor = row.actors?.[0];
        return {
          id: row.id,
          name: row.name ?? "",
          relation: row.relation ?? "",
          image: toHttps(row.images?.grid || row.images?.small || row.images?.medium),
          actor:
            mainActor?.id && mainActor.name
              ? { id: mainActor.id, name: mainActor.name }
              : undefined,
        };
      });

      return { related, characters };
    },
    { signal: options?.signal, useEdge: true, onStatus: options?.onCacheStatus },
  );
}
