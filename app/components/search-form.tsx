import { useEffect, useRef, useState } from "react";
import { Form, useLocation } from "react-router";
import { ArrowRight, Search } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { cn } from "~/lib/utils";
import {
  SUBJECT_TYPE_ALL,
  SUBJECT_TYPE_OPTIONS,
  isSubjectType,
  type ListTypeValue,
} from "~/lib/bangumi/types";

type SearchFormProps = {
  variant?: "hero" | "nav" | "drawer";
  defaultType?: ListTypeValue | string;
  defaultQuery?: string;
  className?: string;
  autoFocus?: boolean;
  onSearchSubmit?: () => void;
};

export function SearchForm({
  variant = "nav",
  defaultType = SUBJECT_TYPE_ALL,
  defaultQuery = "",
  className,
  autoFocus = false,
  onSearchSubmit,
}: SearchFormProps) {
  const isHero = variant === "hero";
  const isDrawer = variant === "drawer";
  const typeValue = defaultType || SUBJECT_TYPE_ALL;
  const location = useLocation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(defaultQuery);
  const [selectedType, setSelectedType] = useState<string>(typeValue);

  useEffect(() => {
    if (!autoFocus) return;
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(id);
  }, [autoFocus]);

  // 保持关键词与分类范围与 URL 搜索状态同步，避免跨页搜索时范围错位
  useEffect(() => {
    if (isHero) {
      setSelectedType(typeValue);
      return;
    }

    const params = new URLSearchParams(location.search);
    const view = params.get("view");
    const q = params.get("q") || "";
    const rawType = params.get("type");

    if (view === "search") {
      if (q) setQuery(q);
      if (rawType === SUBJECT_TYPE_ALL || !rawType) {
        setSelectedType(SUBJECT_TYPE_ALL);
      } else if (isSubjectType(rawType)) {
        setSelectedType(rawType);
      } else {
        setSelectedType(SUBJECT_TYPE_ALL);
      }
    } else if (location.pathname === "/") {
      setQuery("");
      setSelectedType(SUBJECT_TYPE_ALL);
    } else {
      setSelectedType(typeValue);
    }
  }, [location.pathname, location.search, isHero, typeValue]);

  // Hero：跟随外部 defaultQuery
  useEffect(() => {
    if (isHero) setQuery(defaultQuery);
  }, [isHero, defaultQuery]);

  if (isDrawer) {
    return (
      <Form
        method="get"
        action="/anime"
        role="search"
        onSubmit={() => onSearchSubmit?.()}
        className={cn("w-full", className)}
      >
        <input type="hidden" name="view" value="search" />
        <div className="flex h-11 w-full items-center gap-1.5 rounded-xl border border-border/70 bg-card px-2 shadow-2xs focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/20">
          <Select
            name="type"
            value={selectedType}
            onValueChange={(value) => {
              if (value) setSelectedType(value);
            }}
            items={SUBJECT_TYPE_OPTIONS}
          >
            <SelectTrigger
              size="sm"
              aria-label="搜索类型"
              className="h-8 shrink-0 border-0 bg-muted px-2 text-xs text-foreground shadow-none hover:bg-accent"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start" alignItemWithTrigger={false} className="min-w-36">
              {SUBJECT_TYPE_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Input
            ref={inputRef}
            id="drawer-search-q"
            name="q"
            type="search"
            required
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索作品名、原名…"
            enterKeyHint="search"
            className="h-8 min-w-0 flex-1 border-0 bg-transparent px-1 text-base sm:text-sm text-foreground shadow-none focus-visible:ring-0 dark:bg-transparent placeholder:text-muted-foreground placeholder:text-xs"
          />

          <Button
            type="submit"
            size="icon-sm"
            variant="default"
            aria-label="搜索"
            className="size-8 shrink-0 rounded-lg font-bold shadow-xs shadow-primary/20"
          >
            <Search className="size-4" />
          </Button>
        </div>
      </Form>
    );
  }

  return (
    <Form
      method="get"
      action="/anime"
      role="search"
      onSubmit={() => onSearchSubmit?.()}
      className={cn(isHero ? "w-full max-w-xl" : "min-w-0 w-full", className)}
    >
      <input type="hidden" name="view" value="search" />
      <div
        className={cn(
          "flex min-w-0 items-center gap-1.5 sm:gap-2",
          isHero
            ? "h-12 sm:h-14 rounded-xl border border-border bg-card px-2 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20 shadow-xs"
            : "h-10 rounded-lg border border-border bg-card px-1 focus-within:border-ring",
        )}
      >
        <label className="sr-only" htmlFor={isHero ? "hero-search-q" : "nav-search-q"}>
          搜索作品
        </label>
        <Select
          name="type"
          value={selectedType}
          onValueChange={(value) => {
            if (value) setSelectedType(value);
          }}
          items={SUBJECT_TYPE_OPTIONS}
        >
          <SelectTrigger
            size={isHero ? "default" : "sm"}
            aria-label="搜索类型"
            className={cn(
              "shrink-0 border-0 bg-muted text-foreground shadow-none hover:bg-accent",
              isHero
                ? "h-9 min-w-20 px-2 text-xs sm:h-10 sm:min-w-24 sm:px-3 sm:text-sm"
                : "h-8 min-w-[4.5rem] px-1.5 text-[11px] sm:min-w-20 sm:px-2 sm:text-xs",
            )}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start" alignItemWithTrigger={false} className="min-w-36">
            {SUBJECT_TYPE_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {!isHero ? null : (
          <Search className="hidden sm:block size-5 shrink-0 text-primary" aria-hidden />
        )}
        <Input
          ref={inputRef}
          id={isHero ? "hero-search-q" : "nav-search-q"}
          name="q"
          type="search"
          required
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={isHero ? "搜索番剧、游戏、书籍…" : "搜索…"}
          enterKeyHint="search"
          className={cn(
            "min-w-0 flex-1 border-0 bg-transparent px-1 shadow-none focus-visible:ring-0 dark:bg-transparent",
            isHero
              ? "h-9 text-base sm:h-10 sm:text-sm text-foreground placeholder:text-muted-foreground placeholder:truncate placeholder:text-xs sm:placeholder:text-sm"
              : "h-8 text-base sm:text-sm text-foreground placeholder:text-muted-foreground placeholder:truncate",
          )}
        />
        {isHero ? (
          <Button
            type="submit"
            className="h-9 shrink-0 gap-1 px-3 text-xs sm:h-10 sm:gap-1.5 sm:px-4 sm:text-sm font-bold shadow-xs shadow-primary/20"
          >
            搜索
            <ArrowRight className="size-3.5" />
          </Button>
        ) : (
          <Button
            type="submit"
            size="icon-sm"
            variant="ghost"
            aria-label="搜索"
            className="size-8 shrink-0 rounded-lg text-primary hover:bg-accent hover:text-primary"
          >
            <Search className="size-4" />
          </Button>
        )}
      </div>
    </Form>
  );
}
