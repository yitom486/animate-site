import { Bookmark, BookmarkCheck, Minus, Plus, Trash2 } from "lucide-react";
import { Button } from "~/components/ui/button";
import {
  removeWatchlistItem,
  stepWatchProgress,
  upsertWatchlistItem,
  useWatchlistItem,
  WATCH_STATUS_LABEL,
  type WatchStatus,
} from "~/lib/watchlist";
import { cn } from "~/lib/utils";

type WatchlistControlProps = {
  id: number;
  title: string;
  image?: string;
  score?: number;
  subjectType?: number;
  totalEpisodes?: number;
  showEpisodes?: boolean;
};

const STATUS_OPTIONS: WatchStatus[] = ["watching", "wish", "completed", "dropped"];

export function WatchlistControl({
  id,
  title,
  image,
  score,
  subjectType,
  totalEpisodes,
  showEpisodes = true,
}: WatchlistControlProps) {
  const item = useWatchlistItem(id);

  if (!item) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-primary/20 bg-primary/5 p-3">
        <span className="mr-auto text-xs font-medium text-muted-foreground">
          加入本地追番单（免登录，自动保存在本机）
        </span>
        <Button
          type="button"
          size="sm"
          onClick={() =>
            upsertWatchlistItem({
              id,
              title,
              image,
              score,
              subjectType,
              status: "watching",
              totalEpisodes,
            })
          }
          className="h-8 gap-1.5 rounded-lg text-xs font-bold shadow-xs shadow-primary/20"
        >
          <Bookmark className="size-3.5" />
          加入在追
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() =>
            upsertWatchlistItem({
              id,
              title,
              image,
              score,
              subjectType,
              status: "wish",
              totalEpisodes,
            })
          }
          className="h-8 gap-1.5 rounded-lg border-primary/25 bg-card text-xs font-bold text-primary hover:bg-primary/10"
        >
          标为想看
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-2.5 rounded-xl border border-primary/30 bg-primary/5 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-primary">
          <BookmarkCheck className="size-4" />
          <span>已在本地追番单 · {WATCH_STATUS_LABEL[item.status]}</span>
        </div>

        <button
          type="button"
          onClick={() => removeWatchlistItem(id)}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
          aria-label="移出追番单"
        >
          <Trash2 className="size-3" />
          移出
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {STATUS_OPTIONS.map((status) => {
            const active = item.status === status;
            return (
              <button
                key={status}
                type="button"
                onClick={() =>
                  upsertWatchlistItem({
                    id,
                    title,
                    image,
                    score,
                    subjectType,
                    status,
                    totalEpisodes,
                  })
                }
                className={cn(
                  "rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                  active
                    ? "border-primary bg-primary font-bold text-primary-foreground shadow-2xs"
                    : "border-border/70 bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground",
                )}
              >
                {WATCH_STATUS_LABEL[status]}
              </button>
            );
          })}
        </div>

        {showEpisodes ? (
          <div className="flex items-center gap-1.5 rounded-lg border border-border/70 bg-card px-2 py-1">
            <button
              type="button"
              onClick={() => stepWatchProgress(id, -1)}
              disabled={item.progress <= 0}
              aria-label="减少一话进度"
              className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
            >
              <Minus className="size-3.5" />
            </button>
            <span className="min-w-[4.5rem] text-center font-mono text-xs font-bold text-foreground tabular-nums">
              第 {item.progress}
              {item.totalEpisodes ? ` / ${item.totalEpisodes}` : ""} 话
            </span>
            <button
              type="button"
              onClick={() => stepWatchProgress(id, 1)}
              disabled={Boolean(item.totalEpisodes && item.progress >= item.totalEpisodes)}
              aria-label="增加一话进度"
              className="flex size-6 items-center justify-center rounded-md bg-primary/15 text-primary transition-colors hover:bg-primary hover:text-primary-foreground disabled:opacity-40"
            >
              <Plus className="size-3.5" />
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
