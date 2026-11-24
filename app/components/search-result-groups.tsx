import { Link } from "react-router";
import { AlertCircle } from "lucide-react";
import { AnimeCard } from "~/components/anime-card";
import { COVER_PRIORITY_COUNT, getSubjectRank } from "~/lib/anime-meta";
import { buildDetailUrl, buildListHref } from "~/lib/bangumi/params";
import { SEARCH_SORT_DEFAULT, type SearchGroup } from "~/lib/bangumi/types";

type SearchResultGroupsProps = {
  groups: SearchGroup[];
  query: string;
  sort?: string;
  failedGroupCount?: number;
  listParams: URLSearchParams;
  activeId?: string;
};

export function SearchResultGroups({
  groups,
  query,
  sort,
  failedGroupCount,
  listParams,
  activeId,
}: SearchResultGroupsProps) {
  const sortParam = sort && sort !== SEARCH_SORT_DEFAULT ? sort : undefined;

  if (groups.length === 0) {
    if (failedGroupCount && failedGroupCount > 0) {
      return (
        <div className="p-4">
          <div className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-xs text-foreground">
            <AlertCircle className="size-4 shrink-0 text-warning" />
            <span>
              部分分类搜索请求超时（{failedGroupCount} 个），请点击上方对应分类重试或稍后刷新。
            </span>
          </div>
        </div>
      );
    }
    return <p className="px-4 py-8 text-center text-sm text-muted-foreground">暂无结果</p>;
  }

  return (
    <div className="flex flex-col gap-5 p-3 sm:gap-6 sm:p-4">
      {failedGroupCount && failedGroupCount > 0 ? (
        <div className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3.5 py-2 text-xs text-foreground">
          <AlertCircle className="size-4 shrink-0 text-warning" />
          <span>有 {failedGroupCount} 个分类加载超时未展示，可点击上方对应分类单独查看。</span>
        </div>
      ) : null}

      {groups.map((group) => (
        <section key={group.type} className="min-w-0">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h3 className="font-serif text-base font-bold text-foreground">
              {group.label}
              <span className="ml-2 font-mono text-xs font-semibold text-muted-foreground">
                {group.total} 条
              </span>
            </h3>
            {group.total > group.items.length ? (
              <Link
                to={buildListHref({
                  view: "search",
                  type: group.type,
                  q: query,
                  sort: sortParam,
                })}
                prefetch="intent"
                className="text-xs font-bold text-primary underline-offset-4 hover:underline"
              >
                查看全部 {group.total} 条
              </Link>
            ) : null}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7">
            {group.items.map((item, idx) => (
              <AnimeCard
                key={item.id}
                item={item}
                to={buildDetailUrl(item.id, listParams)}
                active={activeId === String(item.id)}
                priority={idx < COVER_PRIORITY_COUNT}
                rank={getSubjectRank(item)}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
