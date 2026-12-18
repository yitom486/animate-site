import type { Route } from "./+types/bgm.collections";
import { bgmGet } from "~/lib/bangumi/server/client.server";
import { BGM_API_ROUTES } from "~/lib/bangumi/server/api-routes.server";
import { BGM_TIMEOUT_MS } from "~/lib/bangumi/server/config.server";
import { toHttps, toProxiedImageUrl } from "~/lib/anime-meta";
import type { WatchlistItem, WatchStatus } from "~/lib/watchlist";

type RawBgmCollection = {
  subject_id?: number;
  subject_type?: number;
  type?: number; // 1: wish, 2: collect, 3: doing, 4: on_hold, 5: dropped
  ep_status?: number;
  updated_at?: string;
  subject?: {
    id?: number;
    name?: string;
    name_cn?: string;
    eps?: number;
    score?: number;
    images?: {
      large?: string;
      common?: string;
      medium?: string;
      small?: string;
    };
  };
};

type RawCollectionsResponse = {
  total?: number;
  data?: RawBgmCollection[];
};

const USERNAME_RE = /^[A-Za-z0-9_.-]{1,64}$/;

function mapCollectionStatus(type: number | undefined): WatchStatus {
  if (type === 3) return "watching";
  if (type === 1) return "wish";
  if (type === 2) return "completed";
  return "dropped";
}

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const username = (url.searchParams.get("username") ?? "").trim();

  if (!USERNAME_RE.test(username)) {
    return Response.json(
      { error: "请输入有效的 Bangumi 用户名（仅限字母、数字、下划线、点或短横线）" },
      { status: 400 },
    );
  }

  try {
    const raw = await bgmGet<RawCollectionsResponse>(
      BGM_API_ROUTES.userCollections(username),
      {
        subject_type: "2",
        limit: "50",
        offset: "0",
      },
      { timeoutMs: BGM_TIMEOUT_MS.list },
    );

    const items: WatchlistItem[] = [];
    for (const row of raw.data ?? []) {
      const id = row.subject?.id ?? row.subject_id;
      const title = (row.subject?.name_cn || row.subject?.name || "").trim();
      if (!id || !title) continue;
      const rawImg = toHttps(
        row.subject?.images?.common ||
          row.subject?.images?.large ||
          row.subject?.images?.medium ||
          row.subject?.images?.small,
      );
      const updatedMs = row.updated_at ? Date.parse(row.updated_at) : Date.now();
      items.push({
        id,
        title,
        image: toProxiedImageUrl(rawImg),
        score:
          typeof row.subject?.score === "number" && row.subject.score > 0
            ? row.subject.score
            : undefined,
        subjectType: row.subject_type ?? 2,
        status: mapCollectionStatus(row.type),
        progress: Math.max(0, Math.floor(row.ep_status ?? 0)),
        totalEpisodes:
          typeof row.subject?.eps === "number" && row.subject.eps > 0 ? row.subject.eps : undefined,
        updatedAt: Number.isFinite(updatedMs) ? updatedMs : Date.now(),
      });
    }

    return Response.json(
      {
        username,
        total: raw.total ?? items.length,
        items,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "public, max-age=60, s-maxage=120",
        },
      },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Bangumi 接口暂时不可用";
    const status = message.includes("404") ? 404 : 502;
    return Response.json(
      {
        error:
          status === 404
            ? `未找到 Bangumi 用户「${username}」，请确认用户名拼写且收藏设为公开`
            : `拉取 Bangumi 公开收藏失败（${message}）`,
      },
      { status },
    );
  }
}
