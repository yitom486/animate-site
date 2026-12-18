import { useRef, useState } from "react";
import { Link } from "react-router";
import {
  BookmarkCheck,
  CalendarDays,
  CloudDownload,
  Download,
  Plus,
  RefreshCw,
  Sparkles,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import { SiteNav } from "~/components/site-nav";
import { AnimeCover } from "~/components/anime-cover";
import { SubjectDetailDrawer } from "~/components/subject-detail-drawer";
import { Button } from "~/components/ui/button";
import { buildListHref } from "~/lib/bangumi/params";
import { SUBJECT_TYPE } from "~/lib/bangumi/types";
import {
  exportWatchlistJson,
  importWatchlistJson,
  mergeWatchlistItems,
  removeWatchlistItem,
  stepWatchProgress,
  useWatchlistItems,
  WATCH_STATUS_LABEL,
  type WatchlistItem,
  type WatchStatus,
} from "~/lib/watchlist";
import { cn } from "~/lib/utils";

export function meta() {
  return [{ title: "我的追番单 · 亚域空间" }];
}

const FILTER_TABS: Array<{ id: "all" | WatchStatus; label: string }> = [
  { id: "all", label: "全部" },
  { id: "watching", label: "在追" },
  { id: "wish", label: "想看" },
  { id: "completed", label: "已看完" },
  { id: "dropped", label: "暂搁" },
];

export default function WatchlistPage() {
  const items = useWatchlistItems();
  const [filter, setFilter] = useState<"all" | WatchStatus>("all");
  const [drawerId, setDrawerId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [bgmUser, setBgmUser] = useState("");
  const [bgmImporting, setBgmImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleImportBangumi = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = bgmUser.trim();
    if (!trimmed) return;
    setBgmImporting(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/bgm/collections?username=${encodeURIComponent(trimmed)}`);
      const payload = (await res.json()) as {
        items?: WatchlistItem[];
        total?: number;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(payload.error || `HTTP ${res.status}`);
      }
      const list = payload.items ?? [];
      if (list.length === 0) {
        setFeedback(`用户「${trimmed}」暂无可导入的公开动画收藏`);
        return;
      }
      const { imported } = mergeWatchlistItems(list);
      setFeedback(
        `已从 Bangumi「${trimmed}」导入 ${imported} 部动画（公开收藏共 ${payload.total ?? imported} 部）`,
      );
      setBgmUser("");
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "导入失败");
    } finally {
      setBgmImporting(false);
    }
  };

  const visibleItems = filter === "all" ? items : items.filter((item) => item.status === filter);

  const counts: Record<"all" | WatchStatus, number> = {
    all: items.length,
    watching: items.filter((i) => i.status === "watching").length,
    wish: items.filter((i) => i.status === "wish").length,
    completed: items.filter((i) => i.status === "completed").length,
    dropped: items.filter((i) => i.status === "dropped").length,
  };

  const handleExport = () => {
    const json = exportWatchlistJson();
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `yayu-watchlist-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setFeedback(`已导出 ${items.length} 条本地追番记录`);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const { imported } = importWatchlistJson(text);
      setFeedback(`已成功导入 ${imported} 条追番记录`);
    } catch (err) {
      setFeedback(err instanceof Error ? `导入失败：${err.message}` : "导入失败");
    } finally {
      e.target.value = "";
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteNav />

      <main className="mx-auto max-w-5xl px-4 py-6 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-10 lg:px-8 lg:pb-16">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border/70 pb-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
              <BookmarkCheck className="size-3.5" />
              零登录 · 本机私有存储
            </div>
            <h1 className="font-serif text-2xl font-bold tracking-tight sm:text-3xl">我的追番单</h1>
            <p className="text-xs text-muted-foreground sm:text-sm">
              数据直接保存在当前浏览器，支持随时导出 JSON 备份或跨设备恢复。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={(e) => void handleImportFile(e)}
              className="hidden"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              className="gap-1.5 rounded-xl border-border/70 bg-card text-xs"
            >
              <Upload className="size-3.5" />
              导入备份
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={items.length === 0}
              onClick={handleExport}
              className="gap-1.5 rounded-xl border-border/70 bg-card text-xs"
            >
              <Download className="size-3.5" />
              导出 JSON
            </Button>
          </div>
        </header>

        {/* 免登录：按 Bangumi 用户名一键导入公开收藏 */}
        <form
          onSubmit={(e) => void handleImportBangumi(e)}
          className="mt-5 flex flex-col gap-2.5 rounded-2xl border border-border/70 bg-card p-3.5 shadow-xs sm:flex-row sm:items-center sm:p-4"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
              <CloudDownload className="size-3.5 text-primary" />
              <span>从 Bangumi 公开收藏一键导入（无需登录与密码）</span>
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              输入你的 Bangumi 用户名或 UID，读取最近 50 条公开动画收藏与集数进度合并到本机。
            </p>
          </div>
          <div className="flex items-center gap-2 sm:w-80">
            <input
              type="text"
              value={bgmUser}
              onChange={(e) => setBgmUser(e.target.value)}
              placeholder="输入 Bangumi 用户名 / UID"
              className="h-9 min-w-0 flex-1 rounded-xl border border-border/80 bg-background px-3 text-base sm:text-xs text-foreground outline-none focus:border-primary/50 focus:ring-2 focus:ring-primary/20"
            />
            <Button
              type="submit"
              size="sm"
              disabled={bgmImporting || !bgmUser.trim()}
              className="h-9 shrink-0 gap-1.5 rounded-xl px-3.5 text-xs font-bold"
            >
              {bgmImporting ? <RefreshCw className="size-3.5 animate-spin" /> : null}
              {bgmImporting ? "导入中" : "导入"}
            </Button>
          </div>
        </form>

        {feedback ? (
          <div className="mt-4 rounded-xl border border-primary/25 bg-primary/10 px-4 py-2.5 text-xs font-medium text-primary">
            {feedback}
          </div>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center gap-2">
          {FILTER_TABS.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors",
                  active
                    ? "border-primary bg-primary font-bold text-primary-foreground shadow-xs"
                    : "border-border/70 bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground",
                )}
              >
                <span>{tab.label}</span>
                <span className="font-mono text-[11px] opacity-80">{counts[tab.id]}</span>
              </button>
            );
          })}
        </div>

        {visibleItems.length === 0 ? (
          <div className="mt-8 flex flex-col items-center justify-center rounded-2xl border border-dashed border-border/80 bg-card/40 px-6 py-14 text-center">
            <BookmarkCheck className="size-10 text-muted-foreground/50" />
            <p className="mt-3 font-serif text-base font-bold text-foreground">
              {items.length === 0 ? "追番单还是空的" : "当前分组还没有条目"}
            </p>
            <p className="mt-1 max-w-sm text-xs text-muted-foreground">
              在任意番剧详情页或抽屉里点击「加入在追 / 标为想看」，就能在这里追踪进度。
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <Button
                size="sm"
                className="gap-1.5 rounded-xl font-bold"
                render={<Link to={buildListHref({ type: SUBJECT_TYPE.anime, view: "calendar" })} />}
                nativeButton={false}
              >
                <CalendarDays className="size-3.5" />
                去每日放送挑番
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5 rounded-xl border-primary/25 text-primary"
                render={<Link to="/discover" />}
                nativeButton={false}
              >
                <Sparkles className="size-3.5" />
                盲盒抽一部
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {visibleItems.map((item) => {
              const pct =
                item.totalEpisodes && item.totalEpisodes > 0
                  ? Math.min(100, Math.round((item.progress / item.totalEpisodes) * 100))
                  : null;
              return (
                <div
                  key={item.id}
                  className="flex gap-3 rounded-xl border border-border/70 bg-card p-3 shadow-xs transition-colors hover:border-primary/35"
                >
                  <button
                    type="button"
                    onClick={() => setDrawerId(item.id)}
                    className="relative aspect-[3/4] w-20 shrink-0 overflow-hidden rounded-lg border border-border/60 bg-muted"
                  >
                    <AnimeCover
                      url={item.image}
                      alt={item.title}
                      className="size-full object-cover"
                    />
                    {item.score ? (
                      <span className="absolute right-1 bottom-1 flex items-center gap-0.5 rounded bg-background/95 px-1 py-0.5 font-mono text-[10px] font-bold text-rating">
                        <Star className="size-2.5 fill-rating text-rating" />
                        {item.score}
                      </span>
                    ) : null}
                  </button>

                  <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setDrawerId(item.id)}
                          className="min-w-0 flex-1 text-left font-serif text-sm font-bold leading-snug text-foreground line-clamp-2 hover:text-primary"
                        >
                          {item.title}
                        </button>
                        <span className="shrink-0 rounded-full border border-primary/25 bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary">
                          {WATCH_STATUS_LABEL[item.status]}
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-xs text-muted-foreground">
                        进度：第 {item.progress}
                        {item.totalEpisodes ? ` / ${item.totalEpisodes}` : ""} 话
                        {pct !== null ? ` (${pct}%)` : ""}
                      </p>
                      {pct !== null ? (
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-primary transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      ) : null}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={Boolean(
                          item.totalEpisodes && item.progress >= item.totalEpisodes,
                        )}
                        onClick={() => stepWatchProgress(item.id, 1)}
                        className="h-7 gap-1 rounded-lg border-primary/25 bg-primary/5 px-2.5 text-xs font-bold text-primary hover:bg-primary hover:text-primary-foreground"
                      >
                        <Plus className="size-3" />
                        看到第 {item.progress + 1} 话
                      </Button>

                      <button
                        type="button"
                        onClick={() => removeWatchlistItem(item.id)}
                        className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                        aria-label={`移出 ${item.title}`}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      <SubjectDetailDrawer id={drawerId} onClose={() => setDrawerId(null)} />
    </div>
  );
}
