/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { load } = require("./fixtures/contact-checkout-runtime.cjs");

const common = { "@fullstackfamily/manseryeok": require("@fullstackfamily/manseryeok"), "./types": load("lib/saju/types.ts") };
const deps = { ...common, "./chart": load("lib/saju/chart.ts", common) };
const { monthReadings } = load("lib/saju/months.ts", deps);
const { yearlyReadings } = load("lib/saju/cycles.ts", deps);

test("every day pillar gets distinct scenes for all twelve months, including repeated ten-god themes", () => {
  const topics = new Set();
  for (let n = 0; n < 60; n++) {
    const day = "갑을병정무기경신임계"[n % 10] + "자축인묘진사오미신유술해"[n % 12];
    let previous;
    for (let m = 0; m < 12; m++) {
      const now = new Date(Date.UTC(2026, m, 15));
      const months = monthReadings(day, now);
      if (previous) assert.deepEqual(previous.slice(1), months.slice(0, -1));
      previous = months;
      assert.equal(new Set(months.map(x => x.relation)).size, 10);
      for (const key of ["topic", "line", "text"]) assert.equal(new Set(months.map(x => x[key])).size, 12);
      assert.equal(new Set(months.flatMap(x => x.actions)).size, 36);
      for (const item of months) {
        assert.doesNotMatch(item.topic, /[\d@<>]|https?:/);
        topics.add(item.topic);
      }
      const years = yearlyReadings(day, now);
      assert.equal(new Set(years.map(y => y.prompt)).size, 3);
      for (const item of years) assert.match(item.title, /^\d{4} · [^\d@<>]+$/);
    }
  }
  assert.equal(topics.size, 30);
});
