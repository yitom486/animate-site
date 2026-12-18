import { useCallback, useRef, useState } from "react";
import { isRouteErrorResponse, Link, useOutletContext, useSearchParams } from "react-router";
import { ArrowLeft, Check, Maximize2, Minimize2, Share2, X } from "lucide-react";
import type { Route } from "./+types/detail";
import type { AnimeOutletContext } from "./layout";
import { Badge } from "~/components/ui/badge";
import { SubjectComments } from "~/components/subject-comments";
import { DownloadsPanel } from "~/components/downloads-panel";
import { createCache } from "~/lib/cache";
import type { DetailPayload, Episode, SubjectDetail } from "~/lib/bangumi/types-detail";
import { fetchCachedDetail } from "~/lib/bangumi/server/detail.server";
import { CACHE_MAX_ENTRIES, CACHE_TTL_DETAIL_MS } from "~/lib/bangumi/constants";
import { throwRouteUpstreamError, upstreamFromRequest } from "~/lib/upstream";
import { proxySubjectImages } from "~/lib/anime-meta";
import { AnimeCover } from "~/components/anime-cover";
import { buildListUrl, listParamsFromSearch } from "~/lib/bangumi/params";
import { BGM_WEB_ROUTES, THIRD_PARTY_SEARCH } from "~/lib/external-links";
import { StreamingPanel } from "~/components/streaming-panel";
import { SubjectRelationsPanel } from "~/components/subject-relations";
import { WatchlistControl } from "~/components/watchlist-control";
import {
  isAnimeSubjectType,
  subjectCountLabel,
  subjectDateLabel,
} from "~/lib/bangumi/subject-display";
import { getBrowserQueryClient } from "~/lib/query-client";
import { subjectDetailQuery } from "~/lib/subject-queries";
import { cn } from "~/lib/utils";
import type { ShouldRevalidateFunctionArgs } from "react-router";

// 客户端详情缓存（存储在浏览器内存中，实现 0ms 切页）
const clientDetailCache = createCache<DetailPayload>({
  ttlMs: CACHE_TTL_DETAIL_MS,
  maxEntries: CACHE_MAX_ENTRIES.clientDetail,
});

export async function loader({ params, request }: Route.LoaderArgs) {
  const id = params.id;
  if (!id) throw new Response("缺少 id", { status: 400 });

  try {
    const data = await fetchCachedDetail(id, upstreamFromRequest(request));

    // 浅拷贝替换 subject.images，避免修改共享缓存，省去整份详情 JSON 深拷贝 CPU 开销
    const proxiedImages = data.subject.images
      ? (proxySubjectImages(data.subject.images) ?? data.subject.images)
      : data.subject.images;

    return proxiedImages === data.subject.images
      ? data
      : {
          ...data,
          subject: {
            ...data.subject,
            images: proxiedImages,
          },
        };
  } catch (err) {
    throwRouteUpstreamError(err);
  }
}

export async function clientLoader({ params, serverLoader }: Route.ClientLoaderArgs) {
  const id = params.id;
  if (!id) return serverLoader();

  const cached = clientDetailCache.get(id);
  if (cached) {
    getBrowserQueryClient()?.setQueryData(subjectDetailQuery(id).queryKey, cached);
    return cached;
  }

  const data = await serverLoader();
  clientDetailCache.set(id, data);
  getBrowserQueryClient()?.setQueryData(subjectDetailQuery(id).queryKey, data);
  return data;
}

clientLoader.hydrate = true;

export function shouldRevalidate({
  currentParams,
  nextParams,
  formMethod,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
  if (formMethod && formMethod.toUpperCase() !== "GET") return defaultShouldRevalidate;
  return currentParams.id !== nextParams.id;
}

export function HydrateFallback() {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-end gap-2 border-b border-border/70 p-3">
        <div className="h-8 w-8 animate-pulse rounded-lg bg-muted" />
      </div>
      <div className="flex-1 space-y-4 p-4 animate-pulse">
        <div className="flex gap-4">
          <div className="h-44 w-32 shrink-0 rounded-xl bg-muted" />
          <div className="min-w-0 flex-1 space-y-3">
            <div className="h-6 w-3/4 rounded-md bg-muted" />
            <div className="h-4 w-1/2 rounded-md bg-muted" />
            <div className="h-4 w-40 rounded-md bg-muted" />
            <div className="h-4 w-32 rounded-md bg-muted" />
          </div>
        </div>
        <div className="h-28 w-full rounded-xl bg-muted" />
      </div>
    </div>
  );
}

export default function AnimeDetailRoute({ loaderData }: Route.ComponentProps) {
  const { subject, staff, staffLinks, episodes } = loaderData;
  const { isMobile, expanded, setExpanded } = useOutletContext<AnimeOutletContext>();
  const [searchParams] = useSearchParams();

  // 返回列表的 URL 保留当前的筛选参数
  const currentListParams = listParamsFromSearch(searchParams);
  const listBackUrl = buildListUrl(currentListParams);

  // 在桌面端展开态 或 移动端下，均展示完整信息
  const showFull = expanded || isMobile;

  const title = subject.name_cn || subject.name;
  const countValue = subject.total_episodes || subject.eps;
  const tags = (subject.tags ?? []).slice(0, 6);
  const isAnime = isAnimeSubjectType(subject.type);
  const mainEpsCount = isAnime ? episodes.filter((e) => e.type === 0).length : 0;
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  const handleShareLink = useCallback(async () => {
    if (typeof window === "undefined") return;
    const shareUrl = window.location.href;
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title, url: shareUrl });
        return;
      }
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // 用户取消原生分享面板或剪贴板不可用时静默忽略
    }
  }, [title]);

  const scrollToSection = useCallback((sectionId: string) => {
    const container = scrollContainerRef.current;
    const target = container?.querySelector<HTMLElement>(`#${sectionId}`);
    if (!container || !target) return;
    const top = Math.max(0, target.offsetTop - 52);
    container.scrollTo({ top, behavior: "smooth" });
  }, []);

  const links: Record<string, string> = {
    bangumi: BGM_WEB_ROUTES.subject(subject.id),
  };
  if (isAnime) {
    links.online = THIRD_PARTY_SEARCH.online.build(title);
    links.download = THIRD_PARTY_SEARCH.download.build(title);
    links.subtitle = THIRD_PARTY_SEARCH.subtitle.build(title);
  }

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": isAnime ? "TVSeries" : "CreativeWork",
    name: title,
    ...(subject.name && subject.name !== title ? { alternateName: subject.name } : {}),
    url: `https://lowbculture.com/anime/${subject.id}`,
    ...(subject.date ? { datePublished: subject.date } : {}),
    ...(subject.summary ? { description: subject.summary.slice(0, 220) } : {}),
    ...(countValue && isAnime ? { numberOfEpisodes: countValue } : {}),
    ...(subject.rating?.score && subject.rating.total
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: subject.rating.score,
            bestRating: 10,
            worstRating: 1,
            ratingCount: subject.rating.total,
          },
        }
      : {}),
  };

  return (
    <div className="flex h-full flex-col">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      {/* 操作条：纯 CSS 区分移动端与桌面端，消除 SSR 水合闪跳与重复关闭按钮 */}
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-card/90 px-3 sm:px-4 backdrop-blur-md">
        <Link
          to={listBackUrl}
          viewTransition
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border/70 bg-card px-2.5 py-1.5 text-xs font-bold text-foreground shadow-2xs transition-colors hover:border-primary/40 hover:text-primary lg:hidden"
        >
          <ArrowLeft className="size-3.5 text-primary" />
          <span>返回</span>
        </Link>

        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="hidden items-center gap-1.5 rounded-lg border border-border/70 bg-card px-3 py-1.5 text-xs font-bold text-foreground shadow-2xs transition-all hover:border-primary/40 hover:text-primary lg:inline-flex"
        >
          {expanded ? (
            <>
              <Minimize2 className="size-3.5 text-primary" /> 退出全屏
            </>
          ) : (
            <>
              <Maximize2 className="size-3.5 text-primary" /> 展开全屏
            </>
          )}
        </button>

        <span className="min-w-0 flex-1 truncate text-center font-serif text-sm font-bold text-foreground lg:hidden">
          {title}
        </span>

        <button
          type="button"
          onClick={() => void handleShareLink()}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border/70 bg-card px-2.5 py-1.5 text-xs font-medium text-muted-foreground shadow-2xs transition-colors hover:border-primary/40 hover:text-primary lg:hidden"
          aria-label="分享或复制链接"
        >
          {copied ? (
            <>
              <Check className="size-3.5 text-primary" />
              <span className="text-primary">已复制</span>
            </>
          ) : (
            <Share2 className="size-3.5" />
          )}
        </button>

        <Link
          to={listBackUrl}
          viewTransition
          className="hidden rounded-lg border border-border/70 bg-card p-1.5 text-muted-foreground shadow-2xs transition-colors hover:border-primary/40 hover:text-primary lg:inline-flex"
          aria-label="关闭"
        >
          <X className="size-4" />
        </Link>
      </div>

      {/* 移动端吸顶章节目录条：一键直达播放源、分集、吐槽与关联条目 */}
      <nav
        aria-label="详情快捷目录"
        className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border/60 bg-background/90 px-3 py-2 backdrop-blur-sm lg:hidden"
      >
        <button
          type="button"
          onClick={() => scrollToSection("detail-overview")}
          className="shrink-0 rounded-full border border-border/70 bg-card px-3 py-1 text-xs font-medium text-foreground transition-colors active:bg-primary/10 active:text-primary"
        >
          概览
        </button>
        {isAnime ? (
          <button
            type="button"
            onClick={() => scrollToSection("detail-watch")}
            className="shrink-0 rounded-full border border-border/70 bg-card px-3 py-1 text-xs font-medium text-foreground transition-colors active:bg-primary/10 active:text-primary"
          >
            播放与资源
          </button>
        ) : null}
        {mainEpsCount > 0 ? (
          <button
            type="button"
            onClick={() => scrollToSection("detail-episodes")}
            className="shrink-0 rounded-full border border-border/70 bg-card px-3 py-1 text-xs font-medium text-foreground transition-colors active:bg-primary/10 active:text-primary"
          >
            章节 ({mainEpsCount})
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => scrollToSection("detail-comments")}
          className="shrink-0 rounded-full border border-border/70 bg-card px-3 py-1 text-xs font-medium text-foreground transition-colors active:bg-primary/10 active:text-primary"
        >
          吐槽
        </button>
        <button
          type="button"
          onClick={() => scrollToSection("detail-relations")}
          className="shrink-0 rounded-full border border-border/70 bg-card px-3 py-1 text-xs font-medium text-foreground transition-colors active:bg-primary/10 active:text-primary"
        >
          关联
        </button>
      </nav>

      <div
        ref={scrollContainerRef}
        className="relative min-w-0 flex-1 overflow-y-auto px-3 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:p-4"
      >
        <div className={showFull ? "mx-auto max-w-5xl space-y-5 sm:space-y-6" : "space-y-4"}>
          <div id="detail-overview" className="space-y-4">
            <DetailOverview
              subject={subject}
              staff={staff}
              staffLinks={staffLinks}
              tags={tags}
              countValue={countValue}
              expanded={showFull}
              onExpand={() => {
                if (!isMobile) setExpanded(true);
              }}
            />
            <WatchlistControl
              id={subject.id}
              title={title}
              image={subject.images?.large || subject.images?.common}
              score={subject.rating?.score}
              subjectType={subject.type}
              totalEpisodes={countValue}
              showEpisodes={isAnime}
            />
          </div>

          {isAnime ? (
            <div id="detail-watch" className="space-y-4 sm:space-y-5">
              <StreamingPanel
                key={`streaming-${subject.id}`}
                id={String(subject.id)}
                date={subject.date}
                title={title}
              />
              <DownloadsPanel
                key={`downloads-${subject.id}`}
                id={String(subject.id)}
                date={subject.date}
                searchKeyword={title}
              />
            </div>
          ) : null}
          <JumpLinks links={links} />

          {showFull ? (
            <FullExtras subjectId={subject.id} episodes={episodes} showEpisodes={isAnime} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ───────── 详情概要：同一棵内容树，根据宽度调整布局 ───────── */
function DetailOverview({
  subject,
  staff,
  staffLinks,
  tags,
  countValue,
  expanded,
  onExpand,
}: {
  subject: SubjectDetail;
  staff: Record<string, string>;
  staffLinks?: DetailPayload["staffLinks"];
  tags: Array<{ name: string }>;
  countValue?: number;
  expanded: boolean;
  onExpand: () => void;
}) {
  const [summaryOpen, setSummaryOpen] = useState(false);
  const title = subject.name_cn || subject.name;
  const countLabel = subjectCountLabel(subject.type);
  const dateLabel = subjectDateLabel(subject.type);
  const staffRows = Object.entries(staff).filter(([, v]) => Boolean(v));

  return (
    <section className="rounded-xl border border-border/70 bg-card p-4 sm:p-5 shadow-xs">
      <div className="flex flex-row gap-3.5 sm:gap-6">
        {subject.images?.large || subject.images?.common ? (
          <button
            type="button"
            onClick={() => !expanded && onExpand()}
            disabled={expanded}
            title={expanded ? undefined : "点击展开大图与完整详情"}
            aria-label={expanded ? undefined : "展开完整详情"}
            className={cn(
              "group relative shrink-0 self-start overflow-hidden rounded-xl border border-border/60 shadow-xs transition-all duration-300 disabled:cursor-default",
              "aspect-[2/3] w-28 sm:w-44 md:w-52",
              expanded ? "shadow-md" : "hover:scale-[1.03] hover:border-primary/40",
            )}
          >
            <AnimeCover
              url={subject.images.large || subject.images.common}
              fallbackUrl={subject.images.common}
              alt={title}
              priority
              className="size-full object-cover"
            />
          </button>
        ) : null}
        <div className="min-w-0 flex-1 space-y-2 sm:space-y-3">
          <h1
            className={
              "font-serif font-bold text-foreground leading-tight " +
              (expanded ? "text-lg sm:text-2xl" : "text-base")
            }
          >
            {title}
          </h1>
          {subject.name_cn && subject.name !== subject.name_cn ? (
            <p
              className={
                "truncate font-mono " +
                (expanded
                  ? "text-xs sm:text-sm text-muted-foreground"
                  : "text-xs text-muted-foreground")
              }
            >
              {subject.name}
            </p>
          ) : null}
          {subject.rating?.score ? (
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <Stars score={subject.rating.score} />
              <span
                className={
                  "font-mono font-bold text-rating " +
                  (expanded ? "text-xl sm:text-3xl" : "text-xl")
                }
              >
                {subject.rating.score}
              </span>
              <span className="font-mono text-[11px] sm:text-xs text-muted-foreground">
                #{subject.rating.rank} · {subject.rating.total} 人评分
              </span>
            </div>
          ) : null}
          <div className="text-xs text-muted-foreground sm:text-sm">
            {subject.date ? (
              <span>
                {dateLabel}: {subject.date}
              </span>
            ) : null}
            {countValue ? (
              <span className="ml-3">
                {countLabel}: {countValue} 话
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {tags.length ? (
        <div className="mt-3.5 flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <Badge
              key={t.name}
              variant="secondary"
              className="rounded-full border border-primary/25 bg-primary/10 px-2.5 py-0.5 font-mono text-[10px] sm:text-[11px] font-medium text-primary shadow-2xs"
            >
              {t.name}
            </Badge>
          ))}
        </div>
      ) : null}

      <dl className="mt-3.5 grid grid-cols-1 gap-y-1.5 border-t border-border/70 pt-3 text-xs sm:grid-cols-2 sm:gap-x-6 sm:text-sm">
        <Row k="中文名" v={subject.name_cn} />
        <Row k="原名" v={subject.name} />
        {countValue ? <Row k={countLabel} v={String(countValue)} /> : null}
        <Row k={dateLabel} v={subject.date} />
        {staffRows.map(([k, v]) => (
          <Row key={k} k={k} v={v} />
        ))}
        <Row k="平台" v={subject.platform} />
      </dl>

      {/* 制作人员与公司作品索引直达 */}
      {staffLinks && staffLinks.length > 0 ? (
        <div className="mt-3.5 border-t border-border/70 pt-3">
          <div className="mb-2 text-[11px] font-bold text-muted-foreground">
            主创与制作公司时间线（点击查看历年作品）
          </div>
          <div className="flex flex-wrap gap-1.5">
            {staffLinks.map((person) => (
              <Link
                key={`${person.role}-${person.id}`}
                to={`/person/${person.id}`}
                prefetch="intent"
                className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-muted/40 px-2.5 py-0.5 text-[11px] text-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary"
              >
                <span className="text-muted-foreground">{person.role}:</span>
                <span className="font-medium">{person.name}</span>
              </Link>
            ))}
          </div>
        </div>
      ) : null}

      {/* 剧情简介（常驻展示，折叠态提供展开按钮） */}
      {subject.summary ? (
        <div className="mt-4 border-t border-border/70 pt-3">
          <h2 className="mb-1.5 font-serif text-xs font-bold text-foreground">剧情简介</h2>
          <p
            className={cn(
              "whitespace-pre-line font-serif text-xs leading-relaxed text-foreground/90",
              !expanded && !summaryOpen && "line-clamp-4",
            )}
          >
            {subject.summary}
          </p>
          {!expanded && subject.summary.length > 150 ? (
            <button
              type="button"
              onClick={() => setSummaryOpen(!summaryOpen)}
              className="mt-1.5 text-xs font-bold text-primary hover:underline"
            >
              {summaryOpen ? "收起简介" : "展开完整简介…"}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function FullExtras({
  subjectId,
  episodes,
  showEpisodes,
}: {
  subjectId: number;
  episodes: Episode[];
  showEpisodes: boolean;
}) {
  const mainEps = showEpisodes ? episodes.filter((e) => e.type === 0) : [];

  return (
    <>
      {mainEps.length ? (
        <section
          id="detail-episodes"
          className="rounded-xl border border-border/70 bg-card p-4 sm:p-5 shadow-xs"
        >
          <h2 className="mb-3 font-serif text-lg font-bold text-foreground">
            章节 <span className="font-mono text-sm text-muted-foreground">({mainEps.length})</span>
          </h2>
          <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {mainEps.map((e) => (
              <li
                key={e.id}
                className="flex items-baseline gap-2 rounded-lg border border-transparent px-2.5 py-2 text-sm transition-all hover:border-primary/25 hover:bg-muted/40"
              >
                <span className="w-8 shrink-0 text-right font-mono text-xs text-muted-foreground">
                  {e.sort}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium">
                  {e.name_cn || e.name || "—"}
                </span>
                {e.airdate ? (
                  <span className="shrink-0 font-mono text-xs text-primary">{e.airdate}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div id="detail-comments">
        <SubjectComments id={String(subjectId)} />
      </div>
      <div id="detail-relations">
        <SubjectRelationsPanel id={String(subjectId)} enabled />
      </div>
    </>
  );
}

function JumpLinks({ links }: { links: Record<string, string> }) {
  const labels: Record<string, string> = {
    bangumi: "官方页面",
    online: THIRD_PARTY_SEARCH.online.label,
    download: THIRD_PARTY_SEARCH.download.label,
    subtitle: THIRD_PARTY_SEARCH.subtitle.label,
  };
  return (
    <div className="space-y-2 border-t border-primary/25 pt-3 text-sm">
      {Object.entries(links).map(([k, href]) => (
        <div
          key={k}
          className="flex items-center justify-between gap-2 rounded-lg border border-primary/25 bg-card px-3 py-2"
        >
          <span className="text-muted-foreground">{labels[k] || k}</span>
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="font-bold text-primary hover:underline"
          >
            前往 →
          </a>
        </div>
      ))}
    </div>
  );
}

function Row({ k, v }: { k: string; v?: string }) {
  if (!v) return null;
  return (
    <div className="flex gap-2">
      <dt className="shrink-0 text-muted-foreground">{k}:</dt>
      <dd className="min-w-0 break-words text-foreground">{v}</dd>
    </div>
  );
}

function Stars({ score }: { score: number }) {
  const full = Math.round(score / 2); // 10 分制 → 5 星
  return (
    <span className="text-lg text-rating">
      {"★".repeat(full)}
      {"☆".repeat(5 - full)}
    </span>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  if (isRouteErrorResponse(error)) {
    return (
      <div className="p-8 text-center text-muted-foreground">
        <h2 className="font-serif text-lg font-bold text-primary">加载失败</h2>
        <p className="mt-2 text-sm">{error.data || "条目不存在或已被删除"}</p>
      </div>
    );
  }
  return (
    <div className="p-8 text-center text-primary">
      <h2 className="font-serif text-lg font-bold">发生未知错误</h2>
    </div>
  );
}
