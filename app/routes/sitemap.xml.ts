import type { Route } from "./+types/sitemap.xml";
import { fetchCalendarSchedule } from "~/lib/bangumi/server/calendar.server";
import { newsDbFromContext, readNewsFeed } from "~/lib/news/db.server";
import { upstreamFromRequest } from "~/lib/upstream";

const SITE_ORIGIN = "https://lowbculture.com";

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

type SitemapUrl = {
  loc: string;
  lastmod?: string;
  changefreq?: "hourly" | "daily" | "weekly";
  priority?: string;
};

export async function loader({ request, context }: Route.LoaderArgs) {
  const today = new Date().toISOString().slice(0, 10);
  const urls: SitemapUrl[] = [
    { loc: `${SITE_ORIGIN}/`, lastmod: today, changefreq: "daily", priority: "1.0" },
    { loc: `${SITE_ORIGIN}/anime`, lastmod: today, changefreq: "daily", priority: "0.9" },
    { loc: `${SITE_ORIGIN}/season`, lastmod: today, changefreq: "daily", priority: "0.9" },
    { loc: `${SITE_ORIGIN}/discover`, lastmod: today, changefreq: "weekly", priority: "0.7" },
    { loc: `${SITE_ORIGIN}/news`, lastmod: today, changefreq: "hourly", priority: "0.8" },
    { loc: `${SITE_ORIGIN}/anime/blog`, lastmod: today, changefreq: "daily", priority: "0.7" },
  ];

  const seen = new Set(urls.map((u) => u.loc));
  const addUrl = (entry: SitemapUrl) => {
    if (seen.has(entry.loc)) return;
    seen.add(entry.loc);
    urls.push(entry);
  };

  const [calendarResult, newsResult] = await Promise.allSettled([
    fetchCalendarSchedule(upstreamFromRequest(request)),
    readNewsFeed(newsDbFromContext(context), { page: 1, limit: 30 }),
  ]);

  if (calendarResult.status === "fulfilled") {
    for (const day of calendarResult.value.schedule) {
      for (const item of day.items) {
        addUrl({
          loc: `${SITE_ORIGIN}/anime/${item.id}`,
          lastmod: today,
          changefreq: "weekly",
          priority: "0.7",
        });
      }
    }
  }

  if (newsResult.status === "fulfilled") {
    for (const item of newsResult.value.items) {
      addUrl({
        loc: `${SITE_ORIGIN}/news/${item.id}`,
        lastmod: item.publishedAt ? item.publishedAt.slice(0, 10) : today,
        changefreq: "weekly",
        priority: "0.6",
      });
    }
  }

  const body =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls
      .map((u) => {
        const parts = [`    <loc>${xmlEscape(u.loc)}</loc>`];
        if (u.lastmod) parts.push(`    <lastmod>${xmlEscape(u.lastmod)}</lastmod>`);
        if (u.changefreq) parts.push(`    <changefreq>${u.changefreq}</changefreq>`);
        if (u.priority) parts.push(`    <priority>${u.priority}</priority>`);
        return `  <url>\n${parts.join("\n")}\n  </url>`;
      })
      .join("\n") +
    `\n</urlset>\n`;

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=1800, s-maxage=3600",
    },
  });
}
