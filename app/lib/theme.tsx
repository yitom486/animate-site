import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { createThemeTransitionController } from "~/lib/theme-transition";

export type ThemePreference = "light" | "dark" | "system";
export const THEME_STORAGE_KEY = "celadon-theme";
export const THEME_COOKIE = "celadon-theme";

export function parseThemePreference(value?: string | null): ThemePreference {
  return value === "light" || value === "dark" ? value : "system";
}

export function themeFromCookie(cookie: string | null): ThemePreference {
  const value = cookie?.split(";").find((part) => part.trim().startsWith(`${THEME_COOKIE}=`));
  return parseThemePreference(value?.trim().slice(THEME_COOKIE.length + 1));
}

function readStoredThemePreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark" || stored === "system") {
      return stored;
    }
    const datasetTheme = document.documentElement.dataset.theme;
    if (datasetTheme === "light" || datasetTheme === "dark" || datasetTheme === "system") {
      return datasetTheme;
    }
    return themeFromCookie(document.cookie || null);
  } catch {
    return "system";
  }
}

const ThemeContext = createContext<{
  theme: ThemePreference;
  setTheme: (theme: ThemePreference) => void;
} | null>(null);

export function ThemeProvider({
  initialTheme = "system",
  children,
}: {
  initialTheme?: ThemePreference;
  children: ReactNode;
}) {
  const [theme, setThemeState] = useState<ThemePreference>(initialTheme);
  const preference = useRef<ThemePreference>(initialTheme);
  const transitions = useRef<ReturnType<typeof createThemeTransitionController> | null>(null);
  const commitTheme = useCallback((next: ThemePreference) => {
    document.documentElement.classList.toggle(
      "dark",
      next === "dark" ||
        (next === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches),
    );
    document.documentElement.dataset.theme = next;
    // 确保主题与 React 控件状态在新快照前一起提交。
    flushSync(() => setThemeState(next));
  }, []);

  useEffect(() => {
    const stored = readStoredThemePreference();
    if (stored !== preference.current) {
      preference.current = stored;
      setThemeState(stored);
    }

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const controller = transitions.current ?? createThemeTransitionController(document);
    transitions.current = controller;
    const onSystemThemeChange = () => {
      if (preference.current !== "system") return;
      controller.run(
        () => commitTheme("system"),
        window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      );
    };
    // 首屏由 themeInitScript 同步设置；这里只监听运行中的系统主题变化。
    media.addEventListener("change", onSystemThemeChange);
    return () => {
      media.removeEventListener("change", onSystemThemeChange);
      controller.cancel();
      transitions.current = null;
    };
  }, [commitTheme]);

  const setTheme = (next: ThemePreference) => {
    if (next === preference.current) return;
    preference.current = next;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // 忽略无痕模式或存储受限异常
    }
    // 清理旧版主题 Cookie，避免浏览器继续携带无用 Cookie 影响 CDN 缓存观察
    document.cookie = `${THEME_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${window.location.protocol === "https:" ? "; Secure" : ""}`;
    const controller = transitions.current ?? createThemeTransitionController(document);
    transitions.current = controller;
    controller.run(
      () => commitTheme(next),
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    );
  };

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme requires ThemeProvider");
  return context;
}

/** 在首屏绘制前同步读取 localStorage（兼容迁移旧 Cookie），避免亮暗切换闪烁。 */
export function themeInitScript(_legacyTheme?: ThemePreference): string {
  return `(()=>{try{const k=${JSON.stringify(THEME_STORAGE_KEY)};let r=localStorage.getItem(k);if(!r&&document.cookie){const m=document.cookie.match(/(?:^|;\\s*)celadon-theme=(light|dark|system)(?:;|$)/);if(m){r=m[1];localStorage.setItem(k,r);}}const t=r==="light"||r==="dark"?r:"system";document.documentElement.classList.toggle("dark",t==="dark"||(t==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches));document.documentElement.dataset.theme=t;}catch{}})();`;
}
