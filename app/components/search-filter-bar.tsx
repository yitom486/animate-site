import { Link, useNavigate } from "react-router";
import { ArrowDownWideNarrow } from "lucide-react";
import { Button } from "~/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { buildListHref } from "~/lib/bangumi/params";
import {
  SEARCH_SORT_DEFAULT,
  SEARCH_SORT_OPTIONS,
  SUBJECT_TYPE_OPTIONS,
  isSearchSort,
} from "~/lib/bangumi/types";
import { cn } from "~/lib/utils";

type SearchFilterBarProps = {
  query: string;
  type: string;
  sort: string;
};

export function SearchFilterBar({ query, type, sort }: SearchFilterBarProps) {
  const navigate = useNavigate();
  const activeSort = isSearchSort(sort) ? sort : SEARCH_SORT_DEFAULT;
  const sortParam = activeSort !== SEARCH_SORT_DEFAULT ? activeSort : undefined;

  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-border/70 bg-muted/20 px-4 py-2.5 sm:px-5">
      <div
        role="navigation"
        aria-label="搜索分类范围"
        className="flex flex-wrap items-center gap-1.5"
      >
        {SUBJECT_TYPE_OPTIONS.map((option) => {
          const isActive = type === option.value;
          return (
            <Button
              key={option.value}
              size="sm"
              variant={isActive ? "secondary" : "outline"}
              render={
                <Link
                  to={buildListHref({
                    view: "search",
                    type: option.value,
                    q: query,
                    sort: sortParam,
                  })}
                  prefetch="intent"
                />
              }
              nativeButton={false}
              className={cn(
                "h-7 px-2.5 text-xs",
                isActive
                  ? "border border-primary/30 bg-primary/15 font-bold text-primary hover:bg-primary/20"
                  : "border-border/70 bg-card text-muted-foreground hover:border-primary/30 hover:text-foreground",
              )}
            >
              {option.label}
            </Button>
          );
        })}
      </div>

      <div className="flex items-center gap-2">
        <span className="hidden text-xs text-muted-foreground sm:inline">排序</span>
        <Select
          value={activeSort}
          items={SEARCH_SORT_OPTIONS}
          onValueChange={(value) => {
            if (!value || !isSearchSort(value)) return;
            navigate(
              buildListHref({
                view: "search",
                type,
                q: query,
                sort: value !== SEARCH_SORT_DEFAULT ? value : undefined,
              }),
            );
          }}
        >
          <SelectTrigger
            size="sm"
            aria-label="搜索结果排序方式"
            className="h-7 min-w-28 bg-card text-xs"
          >
            <ArrowDownWideNarrow className="size-3.5 text-primary" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end" alignItemWithTrigger={false}>
            {SEARCH_SORT_OPTIONS.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
