import type { NewsItem } from "./types";
import { parseNewsItemMeta } from "./display";

const ISO_DATE_RE = /(\d{4})-(\d{2})-(\d{2})/g;

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function addOneDayYmd(year: number, month: number, day: number): string {
  const dt = new Date(Date.UTC(year, month - 1, day + 1));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

const MUNICIPALITIES = new Set(["北京", "上海", "天津", "重庆", "香港", "澳门", "台湾"]);

export function extractEventCity(location?: string): string | null {
  if (!location) return null;
  const parts = location
    .split(/[·•/\s,，-]+/)
    .map((seg) => seg.replace(/(?:市|省|自治区|特别行政区)$/, "").trim())
    .filter((seg) => seg.length >= 2);
  if (parts.length === 0) return null;
  const first = parts[0]!;
  // "吉林·长春" / "广东·广州" 优先取具体城市名；直辖市如 "上海·浦东" 取第一段
  if (parts.length >= 2 && !MUNICIPALITIES.has(first)) {
    return parts[1]!;
  }
  return first;
}

export function parseEventDateRange(eventDates?: string): {
  startYmd: string;
  endExclusiveYmd: string;
} | null {
  if (!eventDates) return null;
  const matches = Array.from(eventDates.matchAll(ISO_DATE_RE));
  if (matches.length === 0) return null;

  const first = matches[0]!;
  const last = matches[matches.length - 1]!;
  const startYmd = `${first[1]}${first[2]}${first[3]}`;
  const endExclusiveYmd = addOneDayYmd(Number(last[1]), Number(last[2]), Number(last[3]));
  return { startYmd, endExclusiveYmd };
}

export function buildEventIcs(item: NewsItem, pageUrl?: string): string | null {
  const meta = parseNewsItemMeta(item);
  const range = parseEventDateRange(meta.eventDates);
  if (!range) return null;

  const nowStamp = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
  const locationParts = [meta.location, meta.venue].filter(Boolean).join(" · ");
  const descParts = [
    meta.cleanExcerpt,
    meta.status ? `聚合站状态：${meta.status}` : "",
    pageUrl ? `详情页：${pageUrl}` : "",
    item.link ? `原始来源：${item.link}` : "",
  ].filter(Boolean);

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//YayuSpace//Celadon Events//ZH",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:celadon-event-${item.id}@lowbculture.com`,
    `DTSTAMP:${nowStamp}`,
    `DTSTART;VALUE=DATE:${range.startYmd}`,
    `DTEND;VALUE=DATE:${range.endExclusiveYmd}`,
    `SUMMARY:${escapeIcsText(item.title)}`,
    ...(locationParts ? [`LOCATION:${escapeIcsText(locationParts)}`] : []),
    ...(descParts.length ? [`DESCRIPTION:${escapeIcsText(descParts.join("\n"))}`] : []),
    ...(pageUrl ? [`URL:${pageUrl}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return `${lines.join("\r\n")}\r\n`;
}

export function downloadEventIcs(item: NewsItem): boolean {
  if (typeof window === "undefined") return false;
  const pageUrl = `${window.location.origin}/news/${item.id}`;
  const ics = buildEventIcs(item, pageUrl);
  if (!ics) return false;

  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `event-${item.id.slice(0, 10)}.ics`;
  a.click();
  URL.revokeObjectURL(url);
  return true;
}
