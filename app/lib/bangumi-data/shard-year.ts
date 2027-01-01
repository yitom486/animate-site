/** The producer and client agree on the year as written, not the host timezone. */
function readDate(date?: string): { year: number; month?: number; day?: number } | null {
  const match = date?.match(/^(\d{4})(?:-(\d{2})(?:-(\d{2})(?:T.*)?)?)?$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = match[2] ? Number(match[2]) : undefined;
  const day = match[3] ? Number(match[3]) : undefined;
  if (month !== undefined && (month < 1 || month > 12)) return null;
  if (day !== undefined && month !== undefined) {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (day < 1 || day > days[month - 1]!) return null;
  }
  return { year, month, day };
}

const shardForYear = (year: number) => (year < 2010 ? "archive" : String(year));

export function parseShardYear(date?: string): string {
  const parsed = readDate(date);
  return parsed ? shardForYear(parsed.year) : "archive";
}

/** Only fetch generated shards. A miss never scans every year. */
export function shardCandidates(
  date: string | undefined,
  available: readonly string[],
  currentYear = new Date().getUTCFullYear(),
): string[] {
  const parsed = readDate(date);
  const candidates: string[] = [];
  const add = (key: string) => {
    if (available.includes(key) && !candidates.includes(key)) candidates.push(key);
  };

  if (parsed) {
    add(shardForYear(parsed.year));
    // A UTC begin on Dec 31 may appear as Jan 1 in a local date, and vice versa.
    if (parsed.month === 1 && parsed.day === 1) add(shardForYear(parsed.year - 1));
    if (parsed.month === 12 && parsed.day === 31) add(shardForYear(parsed.year + 1));
  }
  // Preserve the current-season fallback, without a hardcoded current year.
  add(shardForYear(currentYear));
  if (!parsed) {
    // If the current-year shard has not been generated yet, try the most recent
    // published year and the archive for entries whose date is genuinely unknown.
    const latest = available
      .filter((key) => /^\d{4}$/.test(key) && Number(key) <= currentYear)
      .sort()
      .at(-1);
    if (latest) add(latest);
    add("archive");
  }
  return candidates;
}
