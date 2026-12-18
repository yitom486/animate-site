import { useCallback, useState } from "react";
import { Link } from "react-router";
import { ArrowRight, Dices, RefreshCw, Sparkles, Star } from "lucide-react";
import { SiteNav } from "~/components/site-nav";
import { AnimeCover } from "~/components/anime-cover";
import { SubjectDetailDrawer } from "~/components/subject-detail-drawer";
import { WatchlistControl } from "~/components/watchlist-control";
import { Button } from "~/components/ui/button";
import {
  buildCardMeta,
  getCoverSources,
  toProxiedImageUrl,
  type AnimeCardData,
} from "~/lib/anime-meta";
import { buildListHref } from "~/lib/bangumi/params";
import { SUBJECT_TYPE, type AnimeListResult } from "~/lib/bangumi/types";
import { cn } from "~/lib/utils";

export function meta() {
  return [{ title: "剧荒盲盒抽番 · 亚域空间" }];
}

type PoolType = "rank" | "heat";
type EraFilter = "all" | "2024+" | "2020-2023" | "2010s" | "classic";
type ScoreFilter = "0" | "7.5" | "8.0";

function matchesEra(dateStr: string | undefined, era: EraFilter): boolean {
  if (era === "all") return true;
  const year = Number((dateStr ?? "").slice(0, 4));
  if (!Number.isFinite(year) || year < 1950) return false;
  if (era === "2024+") return year >= 2024;
  if (era === "2020-2023") return year >= 2020 && year <= 2023;
  if (era === "2010s") return year >= 2010 && year <= 2019;
  return year < 2010;
}

const poolCache = new Map<string, AnimeCardData[]>();

export default function DiscoverBlindBoxPage() {
  const [pool, setPool] = useState<PoolType>("rank");
  const [era, setEra] = useState<EraFilter>("all");
  const [minScore, setMinScore] = useState<ScoreFilter>("7.5");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<AnimeCardData | null>(null);
  const [history, setHistory] = useState<AnimeCardData[]>([]);
  const [drawerId, setDrawerId] = useState<number | null>(null);

  const drawAnime = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // 从边缘缓存池里抽样（随机挑前 4 页之一，既保证多样性又高命中缓存）
      const page = pool === "rank" ? Math.floor(Math.random() * 4) + 1 : 1;
      const qs = new URLSearchParams({
        type: SUBJECT_TYPE.anime,
        ...(pool === "heat" ? { view: "heat" } : { sort: "rank" }),
        page: String(page),
      });
      const cacheKey = qs.toString();

      let items = poolCache.get(cacheKey);
      if (!items) {
        const res = await fetch(`/api/anime/list?${cacheKey}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as AnimeListResult;
        items = json.items ?? [];
        if (items.length > 0) poolCache.set(cacheKey, items);
      }

      const threshold = Number(minScore);
      let candidates = items.filter((it) => {
        const score = it.rating?.score ?? 0;
        return score >= threshold && matchesEra(it.date || it.air_date, era);
      });

      // 若筛选过严，自动放宽年代但保持最低分，避免空手而归
      if (candidates.length === 0) {
        candidates = items.filter((it) => (it.rating?.score ?? 0) >= threshold);
      }
      if (candidates.length === 0) {
        candidates = items;
      }
      if (candidates.length === 0) {
        throw new Error("当前番库暂未返回候选条目，请稍后再试");
      }

      const filteredNotSame =
        picked && candidates.length > 1
          ? candidates.filter((it) => it.id !== picked.id)
          : candidates;
      const chosen = filteredNotSame[Math.floor(Math.random() * filteredNotSame.length)]!;

      setPicked(chosen);
      setHistory((prev) => [chosen, ...prev.filter((x) => x.id !== chosen.id)].slice(0, 6));
    } catch (err) {
      setError(err instanceof Error ? err.message : "抽番失败，请稍后重试");
    } finally {
      setLoading(false);
    }
  }, [pool, era, minScore, picked]);

  const pickedMeta = picked ? buildCardMeta(picked) : null;
  const pickedCover = picked ? getCoverSources(picked.images) : null;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteNav activeType={SUBJECT_TYPE.anime} />

      <main className="mx-auto max-w-4xl px-4 py-6 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-10 lg:pb-16">
        <header className="space-y-2 border-b border-border/70 pb-6">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
            <Dices className="size-3.5" />
            剧荒急救 · 口碑盲盒
          </div>
          <h1 className="font-serif text-2xl font-bold tracking-tight sm:text-3xl">
            不知道下一部看什么？抽一部吧
          </h1>
          <p className="text-xs text-muted-foreground sm:text-sm">
            从 Bangumi
            高分榜与近期注目池中按你的偏好随机抽取一部番剧，直接查看评分、加入追番单或查看播放源。
          </p>
        </header>

        {/* 条件偏好面板 */}
        <section className="mt-5 space-y-4 rounded-2xl border border-border/70 bg-card p-4 shadow-xs sm:p-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <span className="text-xs font-bold text-muted-foreground">抽取池</span>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: "rank" as const, label: "全站高分榜" },
                  { id: "heat" as const, label: "近期注目" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPool(opt.id)}
                    className={cn(
                      "rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                      pool === opt.id
                        ? "border-primary bg-primary font-bold text-primary-foreground"
                        : "border-border/70 bg-background text-muted-foreground hover:border-primary/40",
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-bold text-muted-foreground">评分门槛</span>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: "0" as const, label: "不限" },
                  { id: "7.5" as const, label: "≥ 7.5 分" },
                  { id: "8.0" as const, label: "≥ 8.0 神作" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setMinScore(opt.id)}
                    className={cn(
                      "rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                      minScore === opt.id
                        ? "border-primary bg-primary font-bold text-primary-foreground"
                        : "border-border/70 bg-background text-muted-foreground hover:border-primary/40",
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-bold text-muted-foreground">年代偏好</span>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: "all" as const, label: "不限" },
                  { id: "2024+" as const, label: "2024+" },
                  { id: "2020-2023" as const, label: "20-23" },
                  { id: "2010s" as const, label: "10年代" },
                  { id: "classic" as const, label: "经典老番" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setEra(opt.id)}
                    className={cn(
                      "rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                      era === opt.id
                        ? "border-primary bg-primary font-bold text-primary-foreground"
                        : "border-border/70 bg-background text-muted-foreground hover:border-primary/40",
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
            <Button
              type="button"
              onClick={() => void drawAnime()}
              disabled={loading}
              className="h-10 gap-2 rounded-xl px-5 text-sm font-bold shadow-xs shadow-primary/25"
            >
              {loading ? (
                <RefreshCw className="size-4 animate-spin" />
              ) : (
                <Dices className="size-4" />
              )}
              {picked ? "换一部盲盒" : "立即抽一部番"}
            </Button>

            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <Link to="/season" className="font-medium text-primary hover:underline">
                看季度导视
              </Link>
              <span>·</span>
              <Link
                to={buildListHref({ type: SUBJECT_TYPE.anime, sort: "rank" })}
                className="font-medium hover:text-primary"
              >
                完整排行榜
              </Link>
            </div>
          </div>
        </section>

        {error ? (
          <div className="mt-4 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive">
            {error}
          </div>
        ) : null}

        {/* 抽中结果卡片 */}
        {picked && pickedMeta ? (
          <section className="mt-6 space-y-4 rounded-2xl border border-primary/30 bg-card p-4 shadow-md shadow-primary/5 sm:p-6">
            <div className="flex flex-row gap-4 sm:gap-6">
              <button
                type="button"
                onClick={() => setDrawerId(picked.id)}
                className="relative aspect-[2/3] w-28 shrink-0 self-start overflow-hidden rounded-xl border border-border/70 bg-muted shadow-sm sm:w-40"
              >
                <AnimeCover
                  url={pickedCover?.src}
                  srcSet={pickedCover?.srcSet}
                  alt={pickedMeta.title}
                  priority
                />
                {pickedMeta.score != null ? (
                  <span className="absolute right-2 bottom-2 flex items-center gap-1 rounded-md border border-warning/30 bg-background/95 px-1.5 py-0.5 font-mono text-xs font-bold text-rating">
                    <Star className="size-3 fill-rating text-rating" />
                    {pickedMeta.score}
                  </span>
                ) : null}
              </button>

              <div className="flex min-w-0 flex-1 flex-col justify-between gap-3">
                <div className="space-y-2">
                  <div className="inline-flex items-center gap-1 rounded-full border border-primary/25 bg-primary/10 px-2.5 py-0.5 text-[11px] font-bold text-primary">
                    <Sparkles className="size-3" />
                    为你抽中
                  </div>
                  <h2 className="font-serif text-lg font-bold leading-snug text-foreground sm:text-2xl">
                    {pickedMeta.title}
                  </h2>
                  {picked.name && picked.name !== pickedMeta.title ? (
                    <p className="truncate font-mono text-xs text-muted-foreground">
                      {picked.name}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-muted-foreground">
                    {pickedMeta.subtitle ? <span>{pickedMeta.subtitle}</span> : null}
                    {pickedMeta.ratingTotal ? (
                      <span>· {pickedMeta.ratingTotal.toLocaleString()} 人评分</span>
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setDrawerId(picked.id)}
                    className="gap-1.5 rounded-xl font-bold"
                  >
                    查看完整详情与播放源
                    <ArrowRight className="size-3.5" />
                  </Button>
                </div>
              </div>
            </div>

            <WatchlistControl
              id={picked.id}
              title={pickedMeta.title}
              image={toProxiedImageUrl(picked.images?.large || picked.images?.common)}
              score={picked.rating?.score}
              subjectType={Number(SUBJECT_TYPE.anime)}
            />
          </section>
        ) : (
          <div className="mt-6 rounded-2xl border border-dashed border-border/80 bg-card/40 py-14 text-center">
            <Dices className="mx-auto size-10 text-primary/60" />
            <p className="mt-3 font-serif text-base font-bold text-foreground">
              选好上面的偏好，点击「立即抽一部番」
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              每次抽取优先复用边缘缓存，秒开不卡顿。
            </p>
          </div>
        )}

        {/* 本次抽取足迹 */}
        {history.length > 1 ? (
          <section className="mt-8 space-y-3">
            <h3 className="font-serif text-sm font-bold text-muted-foreground">刚刚抽过的候选</h3>
            <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-6">
              {history.map((item) => {
                const m = buildCardMeta(item);
                const c = getCoverSources(item.images);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setDrawerId(item.id)}
                    className="group overflow-hidden rounded-xl border border-border/70 bg-card text-left transition-colors hover:border-primary/40"
                  >
                    <div className="aspect-[2/3] overflow-hidden bg-muted">
                      <AnimeCover url={c?.src} alt={m.title} className="size-full object-cover" />
                    </div>
                    <p className="line-clamp-1 p-1.5 font-serif text-[11px] font-bold text-foreground group-hover:text-primary">
                      {m.title}
                    </p>
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}
      </main>

      <SubjectDetailDrawer id={drawerId} onClose={() => setDrawerId(null)} />
    </div>
  );
}
