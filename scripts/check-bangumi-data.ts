import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { parseShardYear, shardCandidates } from "../app/lib/bangumi-data/shard-year";
import { findBangumiData } from "../app/lib/bangumi-data/find-item";
import type { BangumiDataShard } from "../app/lib/bangumi-data/types";
import availableYears from "../app/lib/bangumi-data/shard-years.json";

const generatedYears = (await readdir("public/data/bangumi-data"))
  .filter((name) => /^(?:\d{4}|archive)\.json$/.test(name))
  .map((name) => name.slice(0, -5))
  .sort();
assert.deepEqual(availableYears, generatedYears, "manifest must match static files");
for (const [input, expected] of [
  ["2009-12-31", "archive"],
  ["2010-01-01", "2010"],
  ["2026-05-01", "2026"],
  ["2027-01-06T15:00:00.000Z", "2027"],
  ["2028-04-01", "2028"],
  ["2027-02-29", "archive"],
  ["2028-02-29", "2028"],
  ["invalid", "archive"],
  [undefined, "archive"],
] as const)
  assert.equal(parseShardYear(input), expected);

// Future-year selection has no hardcoded upper bound; missing shards never get requested.
const years = ["archive", "2010", "2026", "2027", "2028"];
assert.deepEqual(shardCandidates("2027-01-06", years, 2027), ["2027"]);
assert.deepEqual(shardCandidates("2028-04-01", years, 2028), ["2028"]);
assert.deepEqual(shardCandidates("2027-01-01", years, 2027), ["2027", "2026"]);
assert.deepEqual(shardCandidates("2026-12-31", years, 2027), ["2026", "2027"]);
assert.deepEqual(shardCandidates("2010-01-01", years, 2027), ["2010", "archive", "2027"]);
assert.deepEqual(shardCandidates("2029-04-01", years, 2028), ["2028"]);
assert.deepEqual(shardCandidates(undefined, years, 2029), ["2028", "archive"]);
assert.deepEqual(shardCandidates("not-a-date", years, 2027), ["2027", "archive"]);

const requests: string[] = [];
const readShard = async (year: string): Promise<BangumiDataShard> => {
  requests.push(year);
  return JSON.parse(await readFile(`public/data/bangumi-data/${year}.json`, "utf8"));
};
const newItem = await findBangumiData(
  "609035",
  shardCandidates("2027-01-06", availableYears, 2027),
  readShard,
);
assert.ok(newItem?.sites.length, "actual 2027 subject must be served by its static shard");
assert.deepEqual(requests.splice(0), ["2027"]);
const old = await readShard("2026");
const oldId = Object.keys(old)[0]!;
requests.length = 0;
assert.deepEqual(
  await findBangumiData(oldId, shardCandidates("2026-04-01", availableYears, 2027), readShard),
  old[oldId],
);
assert.deepEqual(requests.splice(0), ["2026"]);

// The same item may have a local date one day after its UTC begin.
const synthetic = { sites: [{ site: "test", id: "1" }] };
const loadBoundary = async (year: string): Promise<BangumiDataShard> => {
  requests.push(year);
  return year === "2026" ? { "1": synthetic } : {};
};
assert.deepEqual(
  await findBangumiData("1", shardCandidates("2027-01-01", availableYears, 2027), loadBoundary),
  synthetic,
);
assert.deepEqual(requests.splice(0), ["2027", "2026"]);
assert.equal(
  await findBangumiData(
    "missing",
    shardCandidates("2027-01-01", availableYears, 2027),
    loadBoundary,
  ),
  null,
);
assert.deepEqual(requests, ["2027", "2026"], "miss stays bounded");
console.log("bangumi-data year, manifest, static lookup and boundary regressions passed");
