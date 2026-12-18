import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { BookOpen, Disc3, ExternalLink, Film } from "lucide-react";
import type {
  RelatedSubjectLite,
  SubjectRelationsPayload,
} from "~/lib/bangumi/server/detail.server";
import { SUBJECT_TYPE_LABEL, type SubjectTypeValue } from "~/lib/bangumi/types";
import { buildDetailUrl } from "~/lib/bangumi/params";
import { AnimeCover } from "~/components/anime-cover";

type State =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ok"; data: SubjectRelationsPayload };

function buildMusicSearchLinks(query: string) {
  const encoded = encodeURIComponent(query);
  return [
    { label: "网易云", href: `https://music.163.com/#/search/m/?s=${encoded}` },
    { label: "QQ音乐", href: `https://y.qq.com/n/ryqq/search?w=${encoded}` },
    { label: "Apple Music", href: `https://music.apple.com/cn/search?term=${encoded}` },
  ];
}

function RelatedListGroup({
  title,
  icon: Icon,
  items,
  listQs,
}: {
  title: string;
  icon: typeof Film;
  items: RelatedSubjectLite[];
  listQs: URLSearchParams;
}) {
  if (items.length === 0) return null;

  return (
    <section className="rounded-lg border border-border bg-card p-4 shadow-sm">
      <h2 className="mb-3 flex items-center gap-2 font-serif text-base font-bold text-foreground sm:text-lg">
        <Icon className="size-4 text-primary" />
        <span>{title}</span>
        <span className="font-mono text-xs font-normal text-muted-foreground">
          ({items.length})
        </span>
      </h2>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {items.map((r) => {
          const itemTitle = r.nameCn || r.name;
          const typeLabel =
            SUBJECT_TYPE_LABEL[String(r.type) as SubjectTypeValue] ?? `类型${r.type}`;
          return (
            <li key={`${r.id}-${r.relation}`}>
              <Link
                to={buildDetailUrl(r.id, listQs)}
                prefetch="intent"
                className="flex items-center gap-2.5 rounded-lg border border-primary/20 bg-card px-2.5 py-2 transition-colors hover:border-primary/40 hover:bg-muted/50"
              >
                {r.image ? (
                  <div className="h-12 w-9 shrink-0 overflow-hidden rounded">
                    <AnimeCover url={r.image} alt={itemTitle} className="size-full object-cover" />
                  </div>
                ) : (
                  <span className="h-12 w-9 shrink-0 rounded bg-accent" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-foreground">
                    {itemTitle}
                  </span>
                  <span className="mt-0.5 flex flex-wrap gap-x-2 text-[10px] text-muted-foreground">
                    {r.relation ? (
                      <span className="font-semibold text-primary">{r.relation}</span>
                    ) : null}
                    <span>{typeLabel}</span>
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function SubjectRelationsPanel({ id, enabled }: { id: string; enabled: boolean }) {
  const [state, setState] = useState<State>({ status: "idle" });
  const [searchParams] = useSearchParams();

  useEffect(() => {
    if (!enabled) return;
    const ac = new AbortController();
    setState({ status: "loading" });

    fetch(`/api/anime/related/${id}`, { signal: ac.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as SubjectRelationsPayload;
      })
      .then((data) => {
        if (!ac.signal.aborted) setState({ status: "ok", data });
      })
      .catch((err: unknown) => {
        if (ac.signal.aborted) return;
        const message = err instanceof Error ? err.message : "加载失败";
        setState({ status: "error", message });
      });

    return () => ac.abort();
  }, [id, enabled]);

  if (!enabled) return null;

  if (state.status === "loading" || state.status === "idle") {
    return (
      <section className="rounded-lg border border-dashed border-primary/25 bg-card px-4 py-6 text-center text-xs text-muted-foreground">
        正在加载关联信息…
      </section>
    );
  }

  if (state.status === "error") {
    return (
      <section className="rounded-lg border border-dashed border-primary/25 bg-card px-4 py-6 text-center text-xs text-muted-foreground">
        关联信息暂不可用（{state.message}）
      </section>
    );
  }

  const { related, characters } = state.data;
  if (related.length === 0 && characters.length === 0) return null;

  const listQs = new URLSearchParams(searchParams);
  const musicRelated = related.filter((r) => r.type === 3);
  const animeRelated = related.filter((r) => r.type === 2);
  const otherRelated = related.filter((r) => r.type !== 2 && r.type !== 3);

  return (
    <div className="space-y-4">
      {characters.length > 0 ? (
        <section className="rounded-lg border border-border bg-card p-4 shadow-sm">
          <h2 className="mb-3 font-serif text-base font-bold text-foreground sm:text-lg">
            角色与声优 (CV)
          </h2>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {characters.map((c) => (
              <li
                key={c.id}
                className="flex items-center gap-2 rounded-lg border border-primary/20 bg-card px-2 py-1.5"
              >
                {c.image ? (
                  <div className="size-10 shrink-0 overflow-hidden rounded">
                    <AnimeCover url={c.image} alt={c.name} className="size-full object-cover" />
                  </div>
                ) : (
                  <span className="size-10 shrink-0 rounded bg-accent" />
                )}
                <span className="min-w-0">
                  <span className="block truncate text-xs font-medium text-foreground">
                    {c.name}
                  </span>
                  {c.actor ? (
                    <Link
                      to={`/person/${c.actor.id}`}
                      prefetch="intent"
                      className="block truncate text-[10px] font-medium text-primary hover:underline"
                    >
                      CV: {c.actor.name}
                    </Link>
                  ) : c.relation ? (
                    <span className="block truncate text-[10px] text-muted-foreground">
                      {c.relation}
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* OP / ED / 原声音乐专区 + 一键听歌直达 */}
      {musicRelated.length > 0 ? (
        <section className="rounded-lg border border-primary/25 bg-card p-4 shadow-sm">
          <h2 className="mb-3 flex items-center gap-2 font-serif text-base font-bold text-foreground sm:text-lg">
            <Disc3 className="size-4 text-primary" />
            <span>OP / ED 与原声音乐</span>
            <span className="font-mono text-xs font-normal text-muted-foreground">
              ({musicRelated.length})
            </span>
          </h2>
          <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {musicRelated.map((m) => {
              const title = m.nameCn || m.name;
              const searchLinks = buildMusicSearchLinks(title);
              return (
                <li
                  key={`${m.id}-${m.relation}`}
                  className="flex gap-2.5 rounded-xl border border-border/70 bg-muted/20 p-2.5"
                >
                  <Link
                    to={buildDetailUrl(m.id, listQs)}
                    prefetch="intent"
                    className="size-12 shrink-0 overflow-hidden rounded-lg border border-border/60 bg-muted"
                  >
                    {m.image ? (
                      <AnimeCover url={m.image} alt={title} className="size-full object-cover" />
                    ) : (
                      <div className="flex size-full items-center justify-center text-muted-foreground">
                        <Disc3 className="size-5" />
                      </div>
                    )}
                  </Link>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      {m.relation ? (
                        <span className="shrink-0 rounded-md border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary">
                          {m.relation}
                        </span>
                      ) : null}
                      <Link
                        to={buildDetailUrl(m.id, listQs)}
                        prefetch="intent"
                        className="truncate text-xs font-bold text-foreground hover:text-primary"
                      >
                        {title}
                      </Link>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {searchLinks.map((platform) => (
                        <a
                          key={platform.label}
                          href={platform.href}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-0.5 rounded-md border border-border/80 bg-card px-2 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
                        >
                          {platform.label}
                          <ExternalLink className="size-2.5" />
                        </a>
                      ))}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <RelatedListGroup title="动画系列与衍生" icon={Film} items={animeRelated} listQs={listQs} />
      <RelatedListGroup title="原作与跨媒体" icon={BookOpen} items={otherRelated} listQs={listQs} />
    </div>
  );
}
