import { data } from "react-router";
import type { Route } from "./+types/anime.detail.$id";
import { fetchCachedDetail } from "~/lib/bangumi/server/detail.server";
import { HTTP_CACHE, publicCacheHeaders, type CacheStatus } from "~/lib/cache";
import { throwRouteUpstreamError, upstreamFromRequest } from "~/lib/upstream";
import { proxySubjectImages } from "~/lib/anime-meta";

/** 同源详情 API：并行拉取条目 + 人员 + 章节；公开缓存头供 CDN */
export async function loader({ params, request }: Route.LoaderArgs) {
  const id = params.id;
  if (!id) throw new Response("缺少 id", { status: 400 });

  let cacheStatus: CacheStatus = "MISS";
  try {
    const payload = await fetchCachedDetail(id, {
      ...upstreamFromRequest(request),
      onCacheStatus: (status) => {
        cacheStatus = status;
      },
    });

    // 为客户端返回已代理的图片地址，浅拷贝避免修改共享缓存且免去 JSON 深拷贝开销
    const proxiedImages = payload.subject?.images
      ? (proxySubjectImages(payload.subject.images) ?? payload.subject.images)
      : payload.subject?.images;
    const responsePayload =
      proxiedImages === payload.subject?.images
        ? payload
        : {
            ...payload,
            subject: {
              ...payload.subject,
              images: proxiedImages,
            },
          };

    return data(responsePayload, { headers: publicCacheHeaders(HTTP_CACHE.detail, cacheStatus) });
  } catch (error) {
    throwRouteUpstreamError(error);
  }
}
