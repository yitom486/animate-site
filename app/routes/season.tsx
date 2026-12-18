import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ArrowRight, BookmarkCheck, CalendarDays, Sparkles, Star, Tv } from "lucide-react";
import type { Route } from "./+types/season";
import { SiteNav } from "~/components/site-nav";
import { AnimeCard } from "~/components/anime-card";
import { SubjectDetailDrawer } from "~/components/subject-detail-drawer";
import { Button } from "~/components/ui/button";
import { loadCachedAnimeList } from "~/lib/bangumi/server/list-load.server";
import { getShanghaiParts } from "~/lib/bangumi/calendar-utils";
import { buildDetailUrl, buildListHref } from "~/lib/bangumi/params";
import { SUBJECT_TYPE } from "~/lib/bangumi/types";
import { getSubjectRank } from "~/lib/anime-meta";
import { throwRouteUpstreamError, upstreamFromRequest } from "~/lib/upstream";
import { useWatchlistMap } from "~/lib/watchlist";
import { cn } from "~/lib/utils";

const QUARTERS = [
  { month: "1", label: "1月冬番", short: "冬" },
  { month: "4", label: "4月春番", short: "春" },
  { month: "7", label: "7月夏番", short: "夏" },
  { month: "10", label: "10月秋番", short: "秋" },
] as const;

function currentQuarterMonth(month: number): string {
  if (month >= 10) return "10";
  if (month >= 7) return "7";
  if (month >= 4) return "4";
  return "1";
}

function resolveSeasonParams(url: URL): { year: string; month: string } {
  const sh = getShanghaiParts();
  const rawYear = Number(url.searchParams.get("year"));
  const year =
    Number.isInteger(rawYear) && rawYear >= 2000 && rawYear <= sh.year + 1
      ? String(rawYear)
      : String(sh.year);
  const rawMonth = url.searchParams.get("quarter") ?? url.searchParams.get("month") ?? "";
  const validMonths = new Set(["1", "4", "7", "10"]);
  const month = validMonths.has(rawMonth) ? rawMonth : currentQuarterMonth(sh.month);
  return { year, month };
}

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const { year, month } = resolveSeasonParams(url);
  const params = new URLSearchParams({
    type: SUBJECT_TYPE.anime,
    view: "season",
    year,
    month,
    page: "1",
  });

  try {
    const data = await loadCachedAnimeList(params, upstreamFromRequest(request));
    return {
      year,
      month,
      items: data.items,
      total: data.total,
    };
  } catch (err) {
    throwRouteUpstreamError(err);
  }
}

export function meta({ data }: Route.MetaArgs) {
  const q = QUARTERS.find((x) => x.month === data?.month)?.label ?? "新番";
  return [
    {
      title: data ? `${data.year}年${q}导视 · 亚域空间` : "季度新番导视 · 亚域空间",
    },
  ];
}

type SeasonGroupFilter = "all" | "high" | "sequel" | "watching";

const SEQUEL_RE =
  /(?:第[二三四五六七八九十2-9]季|Season\s*[2-9]|Part\s*[2-9]|剧场版|续篇|完结篇|Final|II|III|2nd|3rd)/i;

export default function SeasonGuidePage({ loaderData }: Route.ComponentProps) {
  const { year, month, items, total } = loaderData;
  const [, setSearchParams] = useSearchParams();
  const [groupFilter, setGroupFilter] = useState<SeasonGroupFilter>("all");
  const [drawerId, setDrawerId] = useState<number | null>(null);
  const watchlist = useWatchlistMap();

  const currentYear = getShanghaiParts().year;
  const yearOptions = useMemo(() => {
    const out: string[] = [];
    for (let y = currentYear + 1; y >= currentYear - 5; y -= 1) {
      out.push(String(y));
    }
    return out;
  }, [currentYear]);

  const quarterInfo = QUARTERS.find((q) => q.month === month) ?? QUARTERS[0];
  const emptyListParams = useMemo(() => new URLSearchParams(), []);

  const stats = useMemo(() => {
    const high = items.filter((it) => (it.rating?.score ?? 0) >= 7.5);
    const sequel = items.filter((it) => SEQUEL_RE.test(`${it.name_cn ?? ""} ${it.name ?? ""}`));
    const tracked = items.filter((it) => Boolean(watchlist[String(it.id)]));
    return { high, sequel, tracked };
  }, [items, watchlist]);

  const visibleItems = useMemo(() => {
    if (groupFilter === "high") return stats.high;
    if (groupFilter === "sequel") return stats.sequel;
    if (groupFilter === "watching") return stats.tracked;
    return items;
  }, [groupFilter, items, stats]);

  const selectSeason = (nextYear: string, nextMonth: string) => {
    setGroupFilter("all");
    setSearchParams({ year: nextYear, quarter: nextMonth });
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteNav activeType={SUBJECT_TYPE.anime} />

      <main className="mx-auto max-w-6xl px-4 py-6 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-10 lg:px-8 lg:pb-16">
        <header className="space-y-4 border-b border-border/70 pb-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
              <Tv className="size-3.5" />
              季度新番导视专题
            </div>

            <Link
              to={buildListHref({
                type: SUBJECT_TYPE.anime,
                view: "season",
                year,
                month,
              })}
              prefetch="intent"
              className="inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline"
            >
              查看完整分页 ({total} 部)
              <ArrowRight className="size-3.5" />
            </Link>
          </div>

          <div>
            <h1 className="font-serif text-2xl font-bold tracking-tight sm:text-4xl">
              {year} 年 {quarterInfo.label}
            </h1>
            <p className="mt-1.5 text-xs text-muted-foreground sm:text-sm">
              按季度汇总口碑新作、热门续作与追番进度，点击海报原地预览详情、播放源与追番进度。
            </p>
          </div>

          {/* 年份 + 季度切换 */}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {yearOptions.map((y) => {
                const active = y === year;
                return (
                  <button
                    key={y}
                    type="button"
                    onClick={() => selectSeason(y, month)}
                    className={cn(
                      "shrink-0 rounded-lg border px-3 py-1.5 font-mono text-xs font-bold transition-colors",
                      active
                        ? "border-primary bg-primary text-primary-foreground shadow-2xs"
                        : "border-border/70 bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground",
                    )}
                  >
                    {y}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-4 gap-1.5 sm:flex">
              {QUARTERS.map((q) => {
                const active = q.month === month;
                return (
                  <button
                    key={q.month}
                    type="button"
                    onClick={() => selectSeason(year, q.month)}
                    className={cn(
                      "rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors",
                      active
                        ? "border-primary/40 bg-primary/15 text-primary"
                        : "border-border/70 bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground",
                    )}
                  >
                    <span className="sm:hidden">
                      {q.month}月{q.short}
                    </span>
                    <span className="hidden sm:inline">{q.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </header>

        {/* 分组筛选条 */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: "all" as const, label: "本季全部", count: items.length, icon: CalendarDays },
              { id: "high" as const, label: "口碑精选 ≥7.5", count: stats.high.length, icon: Star },
              {
                id: "sequel" as const,
                label: "续作 / 剧场版",
                count: stats.sequel.length,
                icon: Sparkles,
              },
              {
                id: "watching" as const,
                label: "我在追",
                count: stats.tracked.length,
                icon: BookmarkCheck,
              },
            ].map(({ id, label, count, icon: Icon }) => {
              const active = groupFilter === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setGroupFilter(id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                    active
                      ? "border-primary bg-primary font-bold text-primary-foreground shadow-xs"
                      : "border-border/70 bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground",
                  )}
                >
                  <Icon className="size-3.5" />
                  <span>{label}</span>
                  <span className="font-mono text-[11px] opacity-80">{count}</span>
                </button>
              );
            })}
          </div>

          <Button
            size="sm"
            variant="outline"
            className="gap-1.5 rounded-xl border-primary/25 text-xs font-bold text-primary"
            render={<Link to="/discover" />}
            nativeButton={false}
          >
            <Sparkles className="size-3.5" />
            剧荒盲盒抽一部
          </Button>
        </div>

        {/* 作品海报网格 */}
        {visibleItems.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-dashed border-border/80 bg-card/40 py-14 text-center">
            <p className="font-serif text-sm font-bold text-foreground">该筛选条件下暂无作品</p>
            <button
              type="button"
              onClick={() => setGroupFilter("all")}
              className="mt-2 text-xs font-bold text-primary hover:underline"
            >
              返回查看本季全部作品
            </button>
          </div>
        ) : (
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {visibleItems.map((item, idx) => (
              <AnimeCard
                key={item.id}
                item={item}
                to={buildDetailUrl(item.id, emptyListParams)}
                priority={idx < 4}
                rank={getSubjectRank(item)}
                onSelect={(selected) => setDrawerId(selected.id)}
              />
            ))}
          </div>
        )}
      </main>

      <SubjectDetailDrawer id={drawerId} onClose={() => setDrawerId(null)} />
    </div>
  );
}
