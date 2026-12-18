/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const calendar = require("@fullstackfamily/manseryeok");

const now = new Date("2026-12-18T12:00:00Z");
class Clock extends Date {
  static now() { return now.getTime(); }
}
function load(file, deps = {}) {
  const source = fs.readFileSync(path.resolve(__dirname, "../lib", file + ".ts"), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInNewContext(compiled.outputText, {
    exports, Date: Clock,
    require(key) { assert.ok(Object.hasOwn(deps, key), key); return deps[key]; },
  }, { filename: file + ".ts" });
  return exports;
}
const deps = { "@fullstackfamily/manseryeok": calendar, "./types": load("saju/types") };
const { parseSajuInput } = load("saju/input", { ...deps, "../dating-age": load("dating-age") });
const chartModule = load("saju/chart", deps);
const { chart, stemRelation, branchRelation } = chartModule;
const cycles = load("saju/cycles", { ...deps, "./chart": chartModule });
const { buildSajuReport } = load("saju/report", {
  ...deps, "./chart": chartModule, "./cycles": cycles,
  "./partnership": load("saju/partnership", { "./chart": chartModule }),
  "./affinity": load("saju/affinity"),
  "./months": load("saju/months", { ...deps, "./chart": chartModule }),
  "./habits": load("saju/habits"), "./portraits": load("saju/portraits"),
});
const total = counts => Object.values(counts).reduce((sum, n) => sum + n, 0);
const input = { date: "1995-09-25", time: "10:00" };

test("only real eligible dates and explicit HH:mm or null are accepted", () => {
  for (const bad of [null, [], {}, { date: input.date }, { ...input, calendar: "other" },
    ...["1959-12-31", "2008-01-01", "1997-02-29", "1995-04-31", "1995-13-01", "1995-2-03"].map(date => ({ ...input, date })),
    ...[false, 0, "", "9:00", "00:60", "24:00", "12:34:00"].map(time => ({ ...input, time }))]) {
    assert.equal(parseSajuInput(bad), null, JSON.stringify(bad));
  }
  for (const date of ["1960-01-01", "2000-02-29", "2007-12-31"]) {
    assert.deepEqual({ ...parseSajuInput({ ...input, date, calendar: "solar", price: 1 }) }, { ...input, date });
  }
});

test("lunar dates normalize to one solar key; check eligibility again after conversion", () => {
  const lunar = { date: "1995-08-01", time: "10:00", calendar: "lunar" };
  assert.deepEqual({ ...parseSajuInput(lunar) }, { ...input, date: "1995-08-26" });
  assert.deepEqual({ ...parseSajuInput({ ...lunar, calendar: "leap" }) }, input);
  assert.equal(parseSajuInput({ ...lunar, date: "1995-08-30", calendar: "leap" }), null);
  assert.equal(parseSajuInput({ ...lunar, date: "1995-07-01", calendar: "leap" }), null);
  assert.equal(parseSajuInput({ ...lunar, date: "2007-12-01" }), null); // 2008-01-08
  assert.equal(parseSajuInput({ ...lunar, date: "1959-12-02" }), null); // 1959-12-31
  assert.equal(parseSajuInput({ ...lunar, date: "1959-12-03" }).date, "1960-01-01");
  assert.equal(parseSajuInput({ ...lunar, date: "1959-12-29" }).date, "1960-01-27");
});

test("1984 입춘 at 00:19 KST: omit both changing pillars within ±1 minute", () => {
  const at = time => chart({ date: "1984-02-05", time });
  assert.deepEqual([at("00:17").year.name, at("00:17").month.name], ["계해", "을축"]);
  assert.deepEqual([at("00:21").year.name, at("00:21").month.name], ["갑자", "병인"]);
  for (const time of ["00:18", "00:19", "00:20", null]) {
    const c = at(time);
    assert.equal(c.year, null);
    assert.equal(c.month, null);
    assert.equal(c.day.name, "기사");
    assert.equal(c.hour?.name ?? null, time ? "갑자" : null);
    assert.equal(total(c.counts), time ? 4 : 2);
    assert.match(c.notes.join(" "), /입춘.*00:19/);
  }
});

test("the one-minute uncertainty window also crosses midnight after 백로 at 23:59", () => {
  const last = chart({ date: "1964-09-07", time: "23:59" });
  const midnight = chart({ date: "1964-09-08", time: "00:00" });
  const clear = chart({ date: "1964-09-08", time: "00:01" });
  assert.equal(last.month, null);
  assert.equal(midnight.month, null);
  assert.equal(total(midnight.counts), 6);
  assert.match(midnight.notes.join(" "), /백로.*전날 23:59/);
  assert.notEqual(last.day.name, midnight.day.name);
  assert.equal(midnight.day.name, clear.day.name);
  assert.equal(midnight.hour.name, clear.hour.name);
  assert.equal(clear.month.name, "계유");
});

test("unknown time never becomes a noon pillar; a non-입춘 change only omits month", () => {
  const c = chart({ date: "1984-03-05", time: null });
  assert.equal(c.hour, null);
  assert.equal(c.month, null);
  assert.equal(c.year.name, "갑자");
  assert.equal(total(c.counts), 4);
  const ordinary = chart({ ...input, time: null });
  assert.equal(ordinary.hour, null);
  assert.deepEqual({ ...ordinary.counts }, { 목: 2, 화: 0, 토: 2, 금: 1, 수: 1 });
  assert.equal(total(chart(input).counts), 8);
});

test("fixed KST: 자시 starts at 23:00, day changes at midnight", () => {
  for (const [date, time, day, hour] of [
    ["1995-09-25", "22:59", "기미", "을해"], ["1995-09-25", "23:00", "기미", "갑자"],
    ["1995-09-25", "23:59", "기미", "갑자"], ["1995-09-26", "00:00", "경신", "병자"],
    ["1995-09-26", "00:59", "경신", "병자"], ["1995-09-26", "01:00", "경신", "정축"],
  ]) {
    const c = chart({ date, time });
    assert.deepEqual([c.day.name, c.hour.name], [day, hour], date + " " + time);
  }
});

test("ten gods account for polarity; 합 and 충 are symmetric and mutually exclusive", () => {
  const stems = [..."갑을병정무기경신임계"];
  const gods = ["비견", "겁재", "식신", "상관", "편재", "정재", "편관", "정관", "편인", "정인"];
  assert.deepEqual(stems.map(s => stemRelation("갑", s)), gods);
  assert.deepEqual(stems.map(s => stemRelation("을", s)), gods.map((_, i) => gods[i ^ 1]));
  for (const s of stems) assert.deepEqual(new Set(stems.map(t => stemRelation(s, t))), new Set(gods));
  const pairs = ["자축", "인해", "묘술", "진유", "사신", "오미"];
  const clashes = ["자오", "축미", "인신", "묘유", "진술", "사해"];
  for (const a of "자축인묘진사오미신유술해") for (const b of "자축인묘진사오미신유술해") {
    const has = list => list.includes(a + b) || list.includes(b + a);
    assert.equal(branchRelation(a, b), a === b ? "같은 지지" : has(pairs) ? "육합" : has(clashes) ? "충" : null);
  }
});

test("three yearly readings roll at 입춘 in Korea, not the Gregorian new year", () => {
  const at = iso => cycles.yearlyReadings("갑자", new Date(iso));
  const years = entries => Array.from(entries, e => Number(e.title.slice(0, 4)));
  assert.deepEqual(years(at("1984-01-01T00:00:00+09:00")), [1983, 1984, 1985]);
  assert.deepEqual(years(at("1984-02-04T15:18:59Z")), [1983, 1984, 1985]);
  const readings = at("1984-02-04T15:19:00Z");
  assert.deepEqual(years(readings), [1984, 1985, 1986]);
  assert.match(readings[0].basis, /갑자년.*비견.*같은 지지/);
  assert.match(readings[1].basis, /을축년.*겁재.*육합/);
});

test("60-day cycle covers every paid portrait, chapter and relationship prompt", () => {
  const openings = new Set();
  const names = new Set(), headlines = new Set(), spouseQuestions = new Set(), agreements = new Set();
  for (let i = 0; i < 60; i++) {
    const date = new Date(Date.UTC(1999, 11, 15 + i)).toISOString().slice(0, 10);
    const birth = { date, time: i % 2 ? null : "13:05" };
    const report = buildSajuReport(birth, now);
    const { chapters, years, months, affinity, version, ...overview } = report;
    assert.deepEqual(Object.keys(overview).sort(), ["counts", "headline", "intro", "notes", "pillars", "symbol"]);
    assert.ok(overview.intro.trim());
    openings.add(overview.intro);
    assert.ok(overview.notes.at(-1).includes(overview.pillars[1].hanja[0]));
    if (!birth.time) assert.equal(chapters[4].paragraphs.length, 1);
    assert.equal(version, 2);
    assert.equal(months.length, 12);
    assert.ok(affinity.spark && affinity.steady && affinity.pattern && affinity.practice && affinity.basis);
    assert.equal(chapters.length, 6);
    assert.equal(years.length, 3);
    assert.equal(total(overview.counts), 2 * overview.pillars.filter(Boolean).length);
    for (const r of [...chapters, ...years]) {
      assert.ok(r.title && r.basis && r.paragraphs.length && r.paragraphs.every(p => p?.trim()));
      assert.ok(!JSON.stringify(overview).includes(r.paragraphs[0]));
    }
    assert.doesNotMatch(JSON.stringify(report), /undefined|NaN/);
    names.add(overview.pillars[1].name);
    headlines.add(overview.headline);
    spouseQuestions.add(chapters.find(c => c.title === "결혼을 생각한다면").prompt);
    agreements.add(chapters[5].prompt);
  }
  assert.deepEqual([names.size, headlines.size, spouseQuestions.size], [60, 10, 12]);
  assert.equal(openings.size, 60);
  assert.equal(agreements.size, 10);
});

test("12 consecutive solar months switch exactly at the KST cutoff, preserve the year boundary and offer all 3 stages", () => {
  const read = iso => buildSajuReport(input, new Date(iso)).months;
  const before = read("2027-01-05T23:09:59+09:00");
  const after = read("2027-01-05T23:10:00+09:00");
  assert.equal(before[0].from, "2026-12-07 11:53");
  assert.equal(before[0].until, "2027-01-05 23:10");
  assert.equal(after[0].term, "소한");
  assert.equal(after[1].term, "입춘");
  assert.deepEqual(before.slice(1), after.slice(0, 11));
  for (const list of [before, after, read("2024-02-29T00:00:00+09:00")]) {
    assert.equal(new Set(list.map(m => m.pair[1])).size, 12);
    for (const sign of ["육합","충","도화","같은 지지"]) {
      assert.equal(list.filter(m => m.signs.includes(sign)).length, 1);
    }
    for (const [i,m] of list.entries()) {
      assert.equal(new Set(m.actions).size, 3);
      assert.ok(m.line && m.text && m.relation && m.actions.every(a => a.trim()));
      if (i) assert.equal(list[i-1].until, m.from);
      const [y, month, d, hh, mm] = m.from.split(/[- :]/).map(Number);
      assert.equal(calendar.getGapjaAt(y,month,d,hh,mm).monthPillar, m.pair);
    }
  }
});

test("a missing birth month cannot determine spark, and a new report does not disclose the entry", () => {
  const uncertain = buildSajuReport({ date: "1984-02-05", time: null }, now);
  assert.equal(uncertain.pillars[2], null);
  assert.ok(!uncertain.affinity.basis.includes("월지"));
  assert.ok(!JSON.stringify(uncertain).includes("1984-02-05"));
  assert.equal(uncertain.version, 2);
});
