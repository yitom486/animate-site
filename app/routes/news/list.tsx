import { useMemo, useState } from "react";
import { Link, isRouteErrorResponse } from "react-router";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Newspaper,
  Sparkles,
  Tv,
} from "lucide-react";
import type { Route } from "./+types/list";
import { SiteNav } from "~/components/site-nav";
import { NewsArticleList, NewsSyncStatus } from "~/components/news-panel";
import { Button } from "~/components/ui/button";
import { newsDbFromContext, readNewsFeed } from "~/lib/news/db.server";
import { newsListHref, parseNewsChannel } from "~/lib/news/config";
import { parseNewsItemMeta } from "~/lib/news/display";
import { extractEventCity } from "~/lib/news/ics";
import { seedNewsListQuery } from "~/lib/news/queries";
import { CACHE_MAX_ENTRIES, CACHE_TTL_LIST_MS } from "~/lib/bangumi/constants";
import { createRouteClientCache, readThroughRouteCache } from "~/lib/route-client-cache";
import { cn } from "~/lib/utils";
import type { ShouldRevalidateFunctionArgs } from "react-router";

type NewsListData = {
  feed: Awaited<ReturnType<typeof readNewsFeed>>;
  channel: ReturnType<typeof parseNewsChannel>;
};

const newsListClientCache = createRouteClientCache<NewsListData>({
  ttlMs: CACHE_TTL_LIST_MS,
  maxEntries: CACHE_MAX_ENTRIES.clientNewsList,
});

function newsListCacheKey(channel: ReturnType<typeof parseNewsChannel>, page: number) {
  return `${channel ?? "all"}:${page}`;
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const channel = parseNewsChannel(url.searchParams.get("channel"));
  const page = Number(url.searchParams.get("page")) || 1;
  const feed = await readNewsFeed(newsDbFromContext(context), {
    channel,
    page,
    limit: 20,
  });
  return { feed, channel };
}

export async function clientLoader({ request, serverLoader }: Route.ClientLoaderArgs) {
  const url = new URL(request.url);
  const channel = parseNewsChannel(url.searchParams.get("channel"));
  const page = Number(url.searchParams.get("page")) || 1;
  const data = await readThroughRouteCache(
    newsListClientCache,
    newsListCacheKey(channel, page),
    () => serverLoader(),
  );
  seedNewsListQuery(channel, page, data.feed);
  return data;
}
clientLoader.hydrate = true;

export function shouldRevalidate({
  currentUrl,
  nextUrl,
  formMethod,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
  if (formMethod && formMethod.toUpperCase() !== "GET") return defaultShouldRevalidate;
  return (
    currentUrl.searchParams.get("channel") !== nextUrl.searchParams.get("channel") ||
    currentUrl.searchParams.get("page") !== nextUrl.searchParams.get("page")
  );
}

export function meta() {
  return [{ title: "动漫与漫展资讯 · 亚域空间" }];
}

type NewsTopicFilter = "all" | "sequel" | "china_release" | "schedule_change";

const NEWS_TOPIC_RULES: Array<{ id: Exclude<NewsTopicFilter, "all">; label: string; re: RegExp }> =
  [
    {
      id: "sequel",
      label: "续作官宣",
      re: /(?:第[二三四五六七八九十2-9]季|续篇|续作|制作决定|动画化决定|完结篇|剧场版制作)/,
    },
    {
      id: "china_release",
      label: "国内引进·定档",
      re: /(?:引进|内地|中国大陆|国内定档|院线上映|全国上映|B站|哔哩哔哩)/,
    },
    {
      id: "schedule_change",
      label: "延播·停播",
      re: /(?:延期|停播|延播|顺延|推迟|休刊)/,
    },
  ];

export default function NewsListPage({ loaderData: { feed, channel } }: Route.ComponentProps) {
  const [selectedCity, setSelectedCity] = useState<string>("all");
  const [selectedTopic, setSelectedTopic] = useState<NewsTopicFilter>("all");

  const cityStats = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of feed.items) {
      if (item.channel !== "events") continue;
      const city = extractEventCity(parseNewsItemMeta(item).location);
      if (city) counts.set(city, (counts.get(city) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12);
  }, [feed.items]);

  const topicStats = useMemo(() => {
    if (channel === "events") return [];
    return NEWS_TOPIC_RULES.map((rule) => ({
      ...rule,
      count: feed.items.filter(
        (item) => item.channel === "anime" && rule.re.test(`${item.title} ${item.excerpt ?? ""}`),
      ).length,
    })).filter((r) => r.count > 0);
  }, [channel, feed.items]);

  const activeCity =
    selectedCity !== "all" && cityStats.some(([city]) => city === selectedCity)
      ? selectedCity
      : "all";

  const activeTopic =
    selectedTopic !== "all" && topicStats.some((t) => t.id === selectedTopic)
      ? selectedTopic
      : "all";

  const visibleItems = useMemo(() => {
    let list = feed.items;
    if (activeCity !== "all") {
      list = list.filter(
        (item) =>
          item.channel === "events" &&
          extractEventCity(parseNewsItemMeta(item).location) === activeCity,
      );
    }
    if (activeTopic !== "all") {
      const rule = NEWS_TOPIC_RULES.find((r) => r.id === activeTopic);
      if (rule) {
        list = list.filter(
          (item) => item.channel === "anime" && rule.re.test(`${item.title} ${item.excerpt ?? ""}`),
        );
      }
    }
    return list;
  }, [activeCity, activeTopic, feed.items]);

  return (
    <div className="celadon-page min-h-screen text-foreground">
      <SiteNav />

      <main className="mx-auto max-w-5xl px-4 py-6 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-10 lg:px-8 lg:pb-16">
        {/* 顶部 Hero 区域 */}
        <header className="space-y-3 pb-6">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
            <Sparkles className="size-3.5 text-primary" />
            ACGN 即时情报 · 实时速报
          </div>
          <h1 className="font-serif text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
            动漫与漫展资讯
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            聚合日本新番情报、制作速报与全国漫展日历，提供 30 天中文归纳、背景补充与解读。
          </p>

          {/* 频道切换胶囊导航 */}
          <nav aria-label="资讯频道" className="mt-6 flex flex-wrap items-center gap-2 pt-2">
            {[
              { id: undefined, label: "全部资讯", icon: Newspaper },
              { id: "anime", label: "日本动漫资讯", icon: Tv },
              { id: "events", label: "国内漫展资讯", icon: CalendarDays },
            ].map(({ id, label, icon: Icon }) => {
              const active = channel === id;
              return (
                <Button
                  key={id ?? "all"}
                  variant={active ? "default" : "outline"}
                  size="sm"
                  className={cn(
                    "rounded-full transition-all",
                    active
                      ? "border-primary bg-primary font-bold text-primary-foreground shadow-xs shadow-primary/25"
                      : "border-border/70 bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground",
                  )}
                  render={
                    <Link
                      to={newsListHref(id as typeof channel)}
                      aria-current={active ? "page" : undefined}
                    />
                  }
                >
                  <Icon className="size-3.5" />
                  {label}
                </Button>
              );
            })}
          </nav>
          {/* 动漫热点专题快捷打标（续作官宣 / 国内引进定档 / 延播动态） */}
          {topicStats.length > 0 ? (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 pt-1">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
                <Sparkles className="size-3.5 text-primary" />
                热点专题:
              </span>
              <button
                type="button"
                onClick={() => setSelectedTopic("all")}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                  activeTopic === "all"
                    ? "border-primary bg-primary font-bold text-primary-foreground"
                    : "border-border/70 bg-card text-muted-foreground hover:border-primary/40",
                )}
              >
                全部
              </button>
              {topicStats.map((topic) => (
                <button
                  key={topic.id}
                  type="button"
                  onClick={() => setSelectedTopic(topic.id)}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                    activeTopic === topic.id
                      ? "border-primary bg-primary font-bold text-primary-foreground"
                      : "border-border/70 bg-card text-muted-foreground hover:border-primary/40",
                  )}
                >
                  {topic.label}{" "}
                  <span className="font-mono text-[10px] opacity-80">{topic.count}</span>
                </button>
              ))}
            </div>
          ) : null}

          {/* 漫展城市快捷筛选条（含漫展条目时自动出现） */}
          {cityStats.length > 0 ? (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 pt-1">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
                <MapPin className="size-3.5 text-primary" />
                漫展城市:
              </span>
              <button
                type="button"
                onClick={() => setSelectedCity("all")}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                  activeCity === "all"
                    ? "border-primary bg-primary font-bold text-primary-foreground"
                    : "border-border/70 bg-card text-muted-foreground hover:border-primary/40",
                )}
              >
                全部
              </button>
              {cityStats.map(([city, cnt]) => (
                <button
                  key={city}
                  type="button"
                  onClick={() => setSelectedCity(city)}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                    activeCity === city
                      ? "border-primary bg-primary font-bold text-primary-foreground"
                      : "border-border/70 bg-card text-muted-foreground hover:border-primary/40",
                  )}
                >
                  {city} <span className="font-mono text-[10px] opacity-80">{cnt}</span>
                </button>
              ))}
            </div>
          ) : null}
        </header>

        {/* 资讯卡片网格流 */}
        <section aria-label="资讯列表" className="mt-2">
          {visibleItems.length ? (
            <NewsArticleList items={visibleItems} variant="grid" />
          ) : (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border/80 bg-card/40 py-16 text-center">
              <Newspaper className="size-10 text-muted-foreground/60" />
              <p className="mt-3 text-sm font-medium text-foreground">最近 30 天暂无资讯</p>
              <p className="mt-1 text-xs text-muted-foreground">稍后定时同步任务将拉取最新动态。</p>
            </div>
          )}
        </section>

        {/* 分页控制栏 */}
        <nav
          aria-label="资讯分页"
          className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-6"
        >
          {feed.page > 1 ? (
            <Button
              variant="outline"
              size="sm"
              className="rounded-xl border-border/70 bg-card hover:border-primary/40 hover:text-primary"
              render={<Link to={newsListHref(channel, feed.page - 1)} />}
            >
              <ChevronLeft className="size-4" />
              上一页
            </Button>
          ) : (
            <div />
          )}

          <span className="font-mono text-xs text-muted-foreground">
            第 <strong className="text-foreground">{feed.page}</strong> 页 · 共{" "}
            <strong className="text-foreground">{feed.total}</strong> 篇资讯
          </span>

          {feed.hasMore ? (
            <Button
              variant="outline"
              size="sm"
              className="rounded-xl border-border/70 bg-card hover:border-primary/40 hover:text-primary"
              render={<Link to={newsListHref(channel, feed.page + 1)} />}
            >
              下一页
              <ChevronRight className="size-4" />
            </Button>
          ) : (
            <div />
          )}
        </nav>

        {/* 同步状态 */}
        <footer className="mt-4">
          <NewsSyncStatus feed={feed} />
        </footer>
      </main>
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return (
    <div className="celadon-page min-h-screen text-foreground">
      <SiteNav />
      <main className="mx-auto max-w-3xl px-4 pb-12 pt-24 text-center">
        <h1 className="font-serif text-2xl font-bold">资讯暂时无法读取</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          {isRouteErrorResponse(error) && error.status === 503
            ? "资讯服务正在配置数据库，请稍后再试。"
            : "网络连接或数据异常，请稍后刷新重试。"}
        </p>
        <Link
          to="/"
          className="mt-6 inline-flex items-center gap-1 rounded-xl border border-primary/25 bg-primary/10 px-4 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/20"
        >
          返回首页
        </Link>
      </main>
    </div>
  );
}
