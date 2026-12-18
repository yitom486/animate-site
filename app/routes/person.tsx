import { useMemo, useState } from "react";
import { isRouteErrorResponse, Link } from "react-router";
import { ArrowLeft, Briefcase, Building2, CalendarDays, UserRound } from "lucide-react";
import type { Route } from "./+types/person";
import { SiteNav } from "~/components/site-nav";
import { AnimeCover } from "~/components/anime-cover";
import { SubjectDetailDrawer } from "~/components/subject-detail-drawer";
import { Badge } from "~/components/ui/badge";
import { fetchPersonTimeline } from "~/lib/bangumi/server/person.server";
import { SUBJECT_TYPE_LABEL, type SubjectTypeValue } from "~/lib/bangumi/types";
import { buildDetailUrl } from "~/lib/bangumi/params";
import { toProxiedImageUrl } from "~/lib/anime-meta";
import { throwRouteUpstreamError, upstreamFromRequest } from "~/lib/upstream";
import { cn } from "~/lib/utils";

const CAREER_LABEL: Record<string, string> = {
  producer: "制作 / 企划",
  mangaka: "漫画家",
  artist: "音乐人",
  seiyu: "声优 (CV)",
  writer: "脚本 / 作家",
  illustrator: "插画师",
  actor: "演员",
};

export async function loader({ params, request }: Route.LoaderArgs) {
  const id = params.id;
  if (!id || !/^\d+$/.test(id)) {
    throw new Response("无效的人物编号", { status: 400 });
  }
  try {
    const person = await fetchPersonTimeline(id, upstreamFromRequest(request));
    return {
      ...person,
      image: toProxiedImageUrl(person.image),
      works: person.works.map((w) => ({
        ...w,
        image: toProxiedImageUrl(w.image),
      })),
    };
  } catch (err) {
    throwRouteUpstreamError(err);
  }
}

export function meta({ data }: Route.MetaArgs) {
  return [
    {
      title: data ? `${data.name} · 作品时间线 · 亚域空间` : "人物与制作公司 · 亚域空间",
    },
  ];
}

export default function PersonTimelinePage({ loaderData }: Route.ComponentProps) {
  const { name, type, career, summary, image, works } = loaderData;
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [drawerId, setDrawerId] = useState<number | null>(null);
  const emptyParams = useMemo(() => new URLSearchParams(), []);

  const availableTypes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const w of works) {
      const k = String(w.type);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [works]);

  const visibleWorks = useMemo(
    () => (typeFilter === "all" ? works : works.filter((w) => String(w.type) === typeFilter)),
    [typeFilter, works],
  );

  const isCompany = type === 2;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteNav />

      <main className="mx-auto max-w-5xl px-4 py-6 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-10 lg:pb-16">
        <div className="mb-4">
          <Link
            to="/anime"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-muted-foreground transition-colors hover:text-primary"
          >
            <ArrowLeft className="size-3.5" />
            返回作品列表
          </Link>
        </div>

        <header className="flex flex-col gap-4 rounded-2xl border border-border/70 bg-card p-4 shadow-xs sm:flex-row sm:gap-6 sm:p-6">
          <div className="relative aspect-[3/4] w-24 shrink-0 overflow-hidden rounded-xl border border-border/70 bg-muted sm:w-32">
            {image ? (
              <AnimeCover url={image} alt={name} priority className="size-full object-cover" />
            ) : (
              <div className="flex size-full items-center justify-center text-muted-foreground">
                {isCompany ? <Building2 className="size-8" /> : <UserRound className="size-8" />}
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full border border-primary/25 bg-primary/10 px-2.5 py-0.5 text-[11px] font-bold text-primary">
                {isCompany ? <Building2 className="size-3" /> : <Briefcase className="size-3" />}
                {isCompany ? "制作公司 / 机构" : "创作者 / 声优"}
              </span>
              <span className="font-mono text-xs text-muted-foreground">
                收录 {works.length} 部代表作品
              </span>
            </div>

            <h1 className="font-serif text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              {name}
            </h1>

            {career.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {career.map((c) => (
                  <Badge
                    key={c}
                    variant="secondary"
                    className="rounded-full border border-border/70 bg-muted/60 px-2.5 py-0.5 text-[11px]"
                  >
                    {CAREER_LABEL[c] ?? c}
                  </Badge>
                ))}
              </div>
            ) : null}

            {summary ? (
              <p className="line-clamp-4 whitespace-pre-line text-xs leading-relaxed text-muted-foreground sm:text-sm">
                {summary}
              </p>
            ) : null}
          </div>
        </header>

        {/* 作品类型筛选 */}
        {availableTypes.length > 1 ? (
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTypeFilter("all")}
              className={cn(
                "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                typeFilter === "all"
                  ? "border-primary bg-primary font-bold text-primary-foreground"
                  : "border-border/70 bg-card text-muted-foreground hover:border-primary/40",
              )}
            >
              全部 ({works.length})
            </button>
            {availableTypes.map(([tKey, cnt]) => {
              const active = typeFilter === tKey;
              const label = SUBJECT_TYPE_LABEL[tKey as SubjectTypeValue] ?? `类型 ${tKey}`;
              return (
                <button
                  key={tKey}
                  type="button"
                  onClick={() => setTypeFilter(tKey)}
                  className={cn(
                    "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                    active
                      ? "border-primary bg-primary font-bold text-primary-foreground"
                      : "border-border/70 bg-card text-muted-foreground hover:border-primary/40",
                  )}
                >
                  {label} ({cnt})
                </button>
              );
            })}
          </div>
        ) : null}

        {/* 作品时间线网格 */}
        <section className="mt-5">
          {visibleWorks.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border/80 bg-card/40 py-14 text-center text-sm text-muted-foreground">
              暂无关联作品记录
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {visibleWorks.map((work) => {
                const title = work.nameCn || work.name;
                const typeLabel =
                  SUBJECT_TYPE_LABEL[String(work.type) as SubjectTypeValue] ?? "作品";
                return (
                  <div
                    key={work.id}
                    className="group flex gap-3 rounded-xl border border-border/70 bg-card p-2.5 shadow-xs transition-all hover:border-primary/40"
                  >
                    <button
                      type="button"
                      onClick={() => setDrawerId(work.id)}
                      className="relative aspect-[3/4] w-16 shrink-0 overflow-hidden rounded-lg border border-border/60 bg-muted"
                    >
                      <AnimeCover url={work.image} alt={title} className="size-full object-cover" />
                    </button>

                    <div className="flex min-w-0 flex-1 flex-col justify-between gap-1.5">
                      <div>
                        <Link
                          to={buildDetailUrl(work.id, emptyParams)}
                          prefetch="intent"
                          onClick={(e) => {
                            if (!e.metaKey && !e.ctrlKey && e.button === 0) {
                              e.preventDefault();
                              setDrawerId(work.id);
                            }
                          }}
                          className="line-clamp-2 font-serif text-sm font-bold leading-snug text-foreground group-hover:text-primary"
                        >
                          {title}
                        </Link>
                        {work.staff ? (
                          <p className="mt-1 truncate text-xs text-primary">{work.staff}</p>
                        ) : null}
                      </div>

                      <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <CalendarDays className="size-3" />
                          {work.date || "日期待定"}
                        </span>
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                          {typeLabel}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>

      <SubjectDetailDrawer id={drawerId} onClose={() => setDrawerId(null)} />
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteNav />
      <main className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="font-serif text-xl font-bold text-primary">
          {isRouteErrorResponse(error) ? `加载失败 (${error.status})` : "无法加载人物资料"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">请稍后重试或返回作品列表。</p>
      </main>
    </div>
  );
}
