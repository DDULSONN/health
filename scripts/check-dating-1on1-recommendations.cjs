/* eslint-disable @typescript-eslint/no-require-imports -- Node CommonJS test harness transpiles the real TS modules. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
// Load the real TypeScript modules, without adding a runtime/test dependency.
function createLoader(overrides = {}, nowMs, fixtureEnv) {
  const cache = new Map();
  const Clock = nowMs == null ? Date : class extends Date {
    constructor(...args) { super(...(args.length ? args : [nowMs])); }
    static now() { return nowMs; }
  };
  return function load(name) {
    if (Object.hasOwn(overrides, name)) return overrides[name];
    if (!name.startsWith("@/")) return require(name);
    const filename = path.join(root, `${name.slice(2)}.ts`);
    if (cache.has(filename)) return cache.get(filename).exports;
    const loadedModule = { exports: {} };
    cache.set(filename, loadedModule);
    const output = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    const appProcess = fixtureEnv ? Object.create(process, { env: { value: { ...fixtureEnv } } }) : process;
    new Function("require", "module", "exports", "Date", "process", output)(load, loadedModule, loadedModule.exports, Clock, appProcess);
    return loadedModule.exports;
  };
}
const load = createLoader();
const rules = load("@/lib/dating-1on1-recommendations");
const now = Date.parse("2026-08-31T03:00:00Z");
const day = 86400000;
const card = (id, overrides = {}) => ({
  id, user_id: `user-${id}`, sex: "female", age: 28, birth_year: 1999,
  region: "서울 강남구", created_at: "2026-01-01T00:00:00Z", ...overrides,
});
const source = card("source", { sex: "male", age: 30 });
const ids = (cards) => cards.map((candidate) => candidate.id);

for (const mode of ['normal','hidden','region-changed','expansion-seen','blocked','missing-impressions'])
test(`automatic partial plan through real recommendation service: ${mode}`, async () => {
  const tables = fixture(35), own = tables.dating_1on1_cards[0], at = Date.now();
  const previous = tables.dating_1on1_cards.slice(1,14), seed = new Date(at-3600000).toISOString();
  own.recommendation_refresh_used_at=seed;
  const saved={user_id:own.user_id,source_card_id:own.id,refreshed_at:seed,
    source_profile_key:load('@/lib/dating-1on1-recommendation-page-store').recommendationSourceKey(own),
    main_candidate_ids:ids(previous.slice(0,10)),extra_candidate_ids:ids(previous.slice(10))};
  tables.dating_1on1_recommendation_pages=[saved];
  tables.dating_1on1_recommendation_page_history=[saved];
  tables.dating_1on1_recommendation_refresh_events=[{card_id:own.id,refreshed_at:seed,quota_refunded_at:seed}];
  tables.dating_1on1_candidate_impressions=previous.map(c=>({viewer_user_id:own.user_id,candidate_user_id:c.user_id,first_seen_at:new Date(at-2*day).toISOString()}));
  const alternatives=tables.dating_1on1_cards.slice(14);
  if(mode==='hidden')hideCandidate(tables,previous[0]);
  if(mode==='region-changed')own.region='부산';
  if(mode==='expansion-seen')tables.dating_1on1_expansion_batches=[{user_id:own.user_id,day_key:new Date(at).toISOString().slice(0,10),candidate_ids:ids(alternatives)}];
  if(mode==='blocked')tables.dating_user_blocks=alternatives.map(c=>({blocker_user_id:own.user_id,blocked_user_id:c.user_id}));
  if(mode==='missing-impressions')tables.dating_1on1_candidate_impressions=[];
  const snapshot=structuredClone(tables),db=mockDatabase(tables);
  const real=createLoader({},at)('@/lib/dating-1on1-recommendation-service');
  const response=await real.loadOneOnOneRecommendations(db,{id:own.user_id},{sourceCardId:own.id,at:new Date(at).toISOString(),partialRepair:true});
  assert.deepEqual(tables,snapshot,'planning never writes any live state');
  assert.ok(db.calls.every(q=>!q.insert&&!q.update&&!q.delete));
  if(mode==='hidden'||mode==='region-changed'){assert.equal(response.status,409);return;}
  assert.equal(response.status,200);const {plan}=await response.json();
  assert.deepEqual(plan.extra_candidate_ids,saved.extra_candidate_ids);
  if(mode!=='normal'){assert.equal(plan.partial.changes.length,0);assert.equal(plan.changed_candidate_count,0);return;}
  assert.equal(plan.partial.changes.length,3);assert.equal(plan.changed_candidate_count,3);
  assert.equal(plan.rotated_candidate_count,3);assert.equal(plan.monitor.safe_local_change,true);
  const initial=(await runApi(tables,{atTime:at})).body.items[0];
  // Model the SQL transaction; real SQL invariants are tested separately.
  own.recommendation_refresh_used_at=new Date(at).toISOString();
  Object.assign(saved,{refreshed_at:own.recommendation_refresh_used_at,main_candidate_ids:plan.main_candidate_ids});
  tables.dating_1on1_recommendation_refresh_events.push({card_id:own.id,refreshed_at:saved.refreshed_at,quota_refunded_at:saved.refreshed_at,rotation_only:true});
  for(let round=0;round<5;round++){
    const current=(await runApi(tables,{atTime:at+round+1})).body.items[0];
    assert.deepEqual(ids(current.recommendations),plan.main_candidate_ids);assert.deepEqual(ids(current.admin_recommendations),plan.extra_candidate_ids);
    assert.equal(current.refresh_remaining,initial.refresh_remaining);assert.equal(current.next_refresh_at,initial.next_refresh_at);
    const standard=await createLoader({},at+round+1)('@/lib/dating-1on1-recommendation-service').loadOneOnOneRecommendations(mockDatabase(tables),{id:own.user_id},{sourceCardId:own.id,at:new Date(at+round+1).toISOString()});
    assert.equal(standard.status,200);assert.equal((await standard.json()).plan.partial,undefined,'member refresh never inherits maintenance mode');
  }
});

test('personal newcomer notice uses earlier actual impressions, not overlap between committed pages', () => {
  const { getOneOnOneNewCandidateNotice: notice } = load('@/lib/dating-1on1-new-candidate-notice');
  const visible = Array.from({ length: 10 }, (_, i) => card('seen-' + i));
  const pageAt = now - 3600000;
  const args = { source, visible, pageAt, nowMs: now,
    observations: visible.map(c => ({ id: c.id, at: pageAt - 1000 })),
    pages: [{ at: pageAt - day, ids: ids(visible) }, { at: pageAt, ids: ids(visible) }] };
  assert.deepEqual(notice(args), { state: 'waiting', new_candidate_count: 0 });
  for (const patch of [
    { pages: undefined }, { pages: [] }, { pages: [args.pages[0], args.pages[0]] },
    { pages: [args.pages[0], { at: pageAt, ids: ['different-1', 'different-2'] }] },
    { pages: args.pages.map(p => ({ ...p, at: p.at - 8 * day })) },
    { pages: args.pages.map(p => ({ ...p, at: p.at + 2 * day })) },
  ]) assert.deepEqual(notice({ ...args, ...patch }), { state: 'waiting', new_candidate_count: 0 });
  for (const patch of [
    { observations: [] }, { observations: args.observations.map(o => ({ ...o, at: pageAt })) },
    { observations: args.observations.map(o => ({ ...o, at: now + 1 })) },
    { observations: args.observations.map(o => ({ ...o, at: now - 31 * day })) },
    { visible: [] }, { pageAt: NaN }, { nowMs: NaN }, { pageAt: now + 1 },
    { source: { ...source, created_at: new Date(now).toISOString() } },
  ]) assert.equal(notice({ ...args, ...patch }), null, JSON.stringify(patch));
  const newCard = card('fresh', { created_at: new Date(now - 1000).toISOString() });
  assert.deepEqual(notice({ ...args, visible: [newCard, ...visible.slice(0, 9)] }), { state: 'updated', new_candidate_count: 1 });
  for (const patch of [{ age: 65 }, { region: '알 수 없는 곳' }, { created_at: new Date(now + 1).toISOString() }]) {
    assert.deepEqual(notice({ ...args, visible: [{ ...newCard, ...patch }, ...visible.slice(0, 9)] }), { state: 'waiting', new_candidate_count: 0 });
  }
});

test('recent real exposures catch daily repeats even when the last 23 saved pages differ', () => {
  const { getOneOnOneNewCandidateNotice: notice } = load('@/lib/dating-1on1-new-candidate-notice');
  const visible = Array.from({ length: 10 }, (_, i) => card('real-seen-' + i));
  const pageAt = now - 3600000;
  const args = { source, visible, pageAt, nowMs: now,
    observations: visible.map(c => ({ id: c.id, at: now - 2 * day })),
    pages: Array.from({ length: 23 }, (_, i) => ({ at: pageAt - (i + 1) * 1000,
      ids: Array.from({ length: 13 }, (_, j) => `page-${i}-${j}`) })) };
  const before = structuredClone(args);
  assert.deepEqual(notice(args), { state: 'waiting', new_candidate_count: 0 });
  assert.deepEqual(args, before, 'presentation must not mutate candidates, exposure history or saved pages');
});

test('repeat notice threshold counts unique visible people and only exposures before this page', () => {
  const { getOneOnOneNewCandidateNotice: notice } = load('@/lib/dating-1on1-new-candidate-notice');
  const visible = Array.from({ length: 10 }, (_, i) => card('threshold-' + i));
  const pageAt = now - 3600000;
  const args = { source, visible, pageAt, nowMs: now };
  const seen = visible.map(c => ({ id: c.id, at: pageAt - 1 }));
  assert.equal(notice({ ...args, observations: seen.slice(0,4) }), null);
  assert.deepEqual(notice({ ...args, observations: seen.slice(0,5) }), { state: 'waiting', new_candidate_count: 0 });
  assert.equal(notice({ ...args, observations: Array(20).fill(seen[0]) }), null);
  assert.equal(notice({ ...args, observations: seen.map(o=>({...o, at: pageAt})) }), null);
  assert.equal(notice({ ...args, observations: seen.map(o=>({...o, at: now})) }), null);
  assert.equal(notice({ ...args, observations: seen.map(o=>({...o, at: NaN})) }), null);
  assert.equal(notice({ ...args, observations: seen.map(o=>({...o, at: now-30*day-1})) }), null);
  assert.deepEqual(notice({ ...args, observations: seen.map(o=>({...o, at: now-30*day})) }), { state: 'waiting', new_candidate_count: 0 });
  assert.deepEqual(notice({ ...args, observations: seen.map(o=>({...o, at: now-8*day})) }), { state: 'waiting', new_candidate_count: 0 });
  assert.deepEqual(notice({ ...args, observations: seen.map(o=>({...o, at: now-7*day})) }), { state: 'waiting', new_candidate_count: 0 });
  assert.equal(notice({ ...args, visible: [...visible,...Array(20).fill(visible[0])], observations: seen.slice(0,4) }), null);
  assert.deepEqual(notice({ ...args, visible: visible.slice(0,9), observations: seen.slice(0,5) }), { state: 'waiting', new_candidate_count: 0 });
  assert.equal(notice({ ...args, observations: seen, source: {...source, created_at:'invalid'} }), null);
});

test('protected hidden slots are not replaced by automatic newcomer promotion', () => {
  const previous = Array.from({ length: 10 }, (_, i) => card('held-' + i));
  const fresh = card('fresh', { created_at: new Date(now - 1).toISOString() });
  const protectedIds = new Set(['held-9', 'held-8']);
  const result = rules.includeNewRelevantCandidates(source, [...previous, fresh], previous,
    now - 100, now, 10, new Set(), undefined, new Set(), true, protectedIds);
  assert.equal(result[0].id, 'fresh');
  assert.equal(result.length, 10);
  assert.ok([...protectedIds].every(id => ids(result).includes(id)));
});

test('exact-page promotion cannot replace closer compatible profiles just because a newcomer is within 90 km', () => {
  const ranked = createLoader({ '@/lib/region-distance': {
    getRegionDistanceMeta: (_from, to) => ({ distanceKm: Number(to) }),
  } })('@/lib/dating-1on1-recommendations');
  const origin = { ...source, region: '0' };
  const saved = [0, 2, 15, 21].map((km, i) => card(`existing-${i}`, { region: String(km) }));
  const newcomer = card('further-newcomer', { region: '70', created_at: new Date(now - 1).toISOString() });
  const result = ranked.includeNewRelevantCandidates(origin, [...saved, newcomer], saved,
    now - 100, now, saved.length, new Set(), undefined, new Set(), true);
  assert.deepEqual(ids(result), ids(saved), 'being older or inactive alone does not remove any closer age-compatible profile');
});

test('exact-page promotion replaces the farthest replaceable card, not the last card in a distance band', () => {
  const ranked = createLoader({ '@/lib/region-distance': {
    getRegionDistanceMeta: (_from, to) => ({ distanceKm: to === 'unknown' ? null : Number(to) }),
  } })('@/lib/dating-1on1-recommendations');
  const origin = { ...source, region: '0' };
  const saved = [89, 86, 5, 61, 'unknown'].map((km, i) => card(`existing-${i}`, { region: String(km) }));
  const fresh = card('new-comparable', { region: '55', created_at: new Date(now - 1).toISOString() });
  const protectedIds = new Set(['existing-0', 'existing-4']);
  const result = ranked.includeNewRelevantCandidates(origin, [...saved, fresh], saved,
    now - 100, now, saved.length, new Set(), undefined, new Set(), true, protectedIds);
  assert.deepEqual(ids(result), ['new-comparable', 'existing-0', 'existing-2', 'existing-3', 'existing-4']);
  assert.equal(new Set(ids(result)).size, saved.length);
});

test('exact-page promotion may improve age fit among nearby people without excluding them globally', () => {
  const ranked = createLoader({ '@/lib/region-distance': {
    getRegionDistanceMeta: (_from, to) => ({ distanceKm: Number(to) }),
  } })('@/lib/dating-1on1-recommendations');
  const origin = { ...source, region: '0' };
  const saved = [card('close-age-fallback', { age: 34, region: '3' }), card('close-age-fit', { region: '6' })];
  const fresh = card('new-age-fit', { region: '25', created_at: new Date(now - 1).toISOString() });
  const pool = [...saved, fresh];
  const result = ranked.includeNewRelevantCandidates(origin, pool, saved,
    now - 100, now, saved.length, new Set(), undefined, new Set(), true);
  assert.deepEqual(ids(result), ['new-age-fit', 'close-age-fit']);
  assert.ok(ids(ranked.sortCandidatesForSource(origin, pool, 'test', now)).includes('close-age-fallback'));
});

test('exact-page promotion can skip farther recent arrivals to find a closer new card in the same band', () => {
  const ranked = createLoader({ '@/lib/region-distance': {
    getRegionDistanceMeta: (_from, to) => ({ distanceKm: Number(to) }),
  } })('@/lib/dating-1on1-recommendations');
  const origin = { ...source, region: '0' };
  const saved = [4, 10, 12].map((km, i) => card(`existing-${i}`, { region: String(km) }));
  const arrivals = [27, 21, 7].map((km, i) => card(`arrival-${i}`, {
    region: String(km), created_at: new Date(now - 1 - i).toISOString(),
  }));
  const result = ranked.includeNewRelevantCandidates(origin, [...saved, ...arrivals, arrivals[2]], saved,
    now - 100, now, saved.length, new Set(), undefined, new Set(), true);
  assert.deepEqual(ids(result), ['arrival-2', 'existing-0', 'existing-1']);
});

test('newcomer check does not resolve regions again for thousands of old registrations', () => {
  const old = Array.from({ length: 5000 }, (_, i) => card('old-' + i));
  const fresh = card('fresh', { created_at: new Date(now).toISOString() });
  let reads = 0;
  const result = rules.includeNewRelevantCandidates(source, [...old, fresh], old.slice(0, 10), now - 1000,
    now, 10, new Set(), () => { reads++; return { km: 0, close: true, ageMatch: true, ageGap: 0, tier: 0 }; }, new Set(), true);
  assert.equal(result[0].id, fresh.id);
  assert.ok(reads < 50, 'region work is bounded by the page and new registrations, not the old pool');
});

for (const sex of ['male', 'female']) test('consecutive arrivals replace earlier newcomer slots within age/distance bands: ' + sex, () => {
  const src = { ...source, sex };
  const peers = Array.from({ length: 10 }, (_, i) => card('old-' + i, { sex: sex === 'male' ? 'female' : 'male', age: 30 }));
  const pool = [...peers];
  for (let step = 0; step < 12; step++) {
    const fresh = card(`arrival-${step}`, { sex: peers[0].sex, age: 30, created_at: new Date(now + step).toISOString() });
    pool.push(fresh);
    const result = rules.includeNewRelevantCandidates(src, pool, peers, now - 1000, now + step, 10, new Set(), undefined, new Set(), true);
    assert.equal(result[0].id, fresh.id);
    assert.equal(result.length, 10); assert.equal(new Set(ids(result)).size, 10);
    if (step > 0) assert.equal(result[1].id, `arrival-${step - 1}`);
    assert.ok(result.slice(2).every(c => c.id.startsWith('old-')), 'automatic arrival does not rotate the remaining page');
  }
  const far = card('newer-far', { age: 30, region: '부산', created_at: new Date(now + 50).toISOString() });
  const wrongAge = card('newer-wrong-age', { age: 65, created_at: new Date(now + 50).toISOString() });
  const result = rules.includeNewRelevantCandidates(src, [...pool, far, wrongAge], peers,
    now - 1000, now + 50, 10, new Set(), undefined, new Set(), true);
  assert.deepEqual(ids(result.slice(0, 2)), ['arrival-11', 'arrival-10']);
});

for (const sex of ['male', 'female']) for (const unhandledCount of [0, 1, 7]) {
  test(`exhausted exact pages rotate off-page recyclable people (${sex}/${unhandledCount} untouched)`, () => {
    const pages = load('@/lib/dating-1on1-recommendation-page');
    const src = card('exhausted-source', { sex, age: 30 });
    const pool = Array.from({ length: 60 }, (_, i) => card(`exhausted-${i}`, {
      age: 30, sex: sex === 'male' ? 'female' : 'male',
      last_handled_at: i < unhandledCount ? null : new Date(now - 1000).toISOString(),
    }));
    const handled = new Set(ids(pool.slice(unhandledCount)));
    const context = { handled, extraExcluded: handled, limit: 10, extraLimit: 3,
      observations: pool.map(c => ({ id: c.id, at: now - 100 })) };
    let previous = { recommendations: pool.slice(0, 10), extraRecommendations: [] };
    for (let step = 0; step < 20; step++) {
      const time = now + step * 60000, seed = new Date(time).toISOString();
      const next = pages.nextRecommendationPage(src, pool, previous, seed, time, context);
      const old = new Set(ids([...previous.recommendations, ...previous.extraRecommendations]));
      assert.equal(next.recommendations.length, 10);
      assert.equal(next.recommendations.filter(c => old.has(c.id)).length, 0, 'current people cannot crowd out recyclable off-page candidates');
      assert.equal(new Set(ids([...next.recommendations, ...next.extraRecommendations])).size, 10 + next.extraRecommendations.length);
      const restored = pages.restoreRecommendationPage(src, pool, {
        source_card_id: src.id, refreshed_at: seed,
        main_candidate_ids: ids(next.recommendations), extra_candidate_ids: ids(next.extraRecommendations),
      }, time + 2, { ...context, observations: [...context.observations,
        ...next.recommendations.map(c => ({ id: c.id, at: time + 1 }))] });
      assert.deepEqual(restored, next, 'GET and impression acknowledgement preserve the exact selected page');
      previous = next;
    }
  });
}

test('recyclable fallback preserves age and distance ordering and fills genuinely small pools', () => {
  const pages = load('@/lib/dating-1on1-recommendation-page');
  const recent = { last_handled_at: new Date(now - 1000).toISOString() };
  const previous = Array.from({ length: 10 }, (_, i) => card(`old-${i}`));
  const near = Array.from({ length: 10 }, (_, i) => card(`near-${i}`, recent));
  const far = Array.from({ length: 10 }, (_, i) => card(`far-${i}`, { ...recent, region: '부산' }));
  const largeGap = Array.from({ length: 10 }, (_, i) => card(`gap-${i}`, { ...recent, age: 60 }));
  const pool = [...previous, ...near, ...far, ...largeGap];
  const ctx = { handled: new Set(ids([...near, ...far, ...largeGap])), extraExcluded: new Set(ids(pool)),
    limit: 10, extraLimit: 3, observations: pool.map(c => ({ id: c.id, at: now - 100 })) };
  const next = pages.nextRecommendationPage(source, pool, { recommendations: previous, extraRecommendations: [] }, new Date(now).toISOString(), now, ctx);
  assert.deepEqual(new Set(ids(next.recommendations)), new Set(ids(near)));
  for (const size of [0, 1, 7, 10, 12, 15, 20]) {
    const candidates = pool.slice(0, size).map(c => ({ ...c, ...recent }));
    const old = candidates.slice(0, 10);
    const nextSmall = pages.nextRecommendationPage(source, candidates, { recommendations: old, extraRecommendations: [] },
      new Date(now).toISOString(), now, { ...ctx, handled: new Set(ids(candidates)), extraExcluded: new Set(ids(candidates)) });
    assert.equal(nextSmall.recommendations.length, Math.min(size, 10));
    assert.equal(nextSmall.recommendations.filter(c => !ids(old).includes(c.id)).length, Math.min(Math.max(size - 10, 0), 10));
  }
});

test('exhausted refresh is quota-neutral and keeps blocks, rejections and pending pairs excluded', async () => {
  const tables = fixture(65);
  tables.dating_1on1_recommendation_pages = [];
  tables.dating_1on1_candidate_impressions = tables.dating_1on1_cards.slice(1).map(c => ({
    viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now - 1000).toISOString(),
  }));
  tables.dating_1on1_match_proposals = tables.dating_1on1_cards.slice(1, 61).map((c, i) => pair({
    id: `closed-${i}`, candidate_card_id: c.id, candidate_user_id: c.user_id,
    state: i === 0 ? 'candidate_rejected' : i === 1 ? 'source_selected' : i % 2 ? 'source_skipped' : 'admin_canceled',
    updated_at: new Date(now - 1000).toISOString(),
  }));
  tables.dating_user_blocks = [{ blocker_user_id: 'user-source', blocked_user_id: 'user-c2' }];
  tables.profiles.find(p => p.user_id === 'user-c3').is_banned = true;
  const pairsBefore = structuredClone(tables.dating_1on1_match_proposals);
  const before = allCandidates((await runApi(tables, { atTime: now - 1 })).body);
  const result = await runRefresh(tables, { atTime: now });
  assert.equal(result.response.status, 200);
  assert.equal(result.body.refresh_consumed, false);
  assert.equal(result.body.changed_candidate_count, 0);
  assert.ok(result.body.rotated_candidate_count >= 10);
  assert.equal(result.rpcCalls.length, 1);
  const after = allCandidates((await runApi(tables, { atTime: now + 1 })).body);
  assert.ok(after.every(c => !['c0', 'c1', 'c2', 'c3'].includes(c.id)));
  assert.ok(after.slice(0, 10).every(c => !ids(before).includes(c.id)));
  assert.deepEqual(tables.dating_1on1_match_proposals, pairsBefore);
});

for (const sex of ['male', 'female']) for (const history of ['none', 'partial', 'complete']) {
  test(`exact refresh mixes nearby revisits with new age-compatible people (${sex}/${history})`, () => {
    const pages = load('@/lib/dating-1on1-recommendation-page');
    const src = card('mix-source', { sex, age: 30, region: '광주 서구' });
    const peerSex = sex === 'male' ? 'female' : 'male';
    const locals = Array.from({ length: 13 }, (_, i) => card(`mix-local-${i}`, { age: 30, sex: peerSex, region: '광주 북구' }));
    const remote = Array.from({ length: 40 }, (_, i) => card(`mix-new-${i}`, { age: 30, sex: peerSex, region: '부산' }));
    const inappropriate = Array.from({ length: 15 }, (_, i) => card(`mix-old-age-${i}`, { age: 65, sex: peerSex, region: '광주' }));
    const unknown = card('mix-unknown', { age: 30, sex: peerSex, region: '어딘가' });
    const observations = locals.slice(0, history === 'none' ? 0 : history === 'partial' ? 1 : 13).map(c => ({ id: c.id, at: now - 1000 }));
    const context = { handled: new Set(), extraExcluded: new Set(), observations, limit: 10, extraLimit: 3 };
    const previous = { recommendations: locals.slice(0, 10), extraRecommendations: locals.slice(10) };
    const pool = [...locals, ...remote, ...inappropriate, unknown];
    const stamp = new Date(now).toISOString();
    const next = pages.nextRecommendationPage(src, pool, previous, stamp, now, context);
    assert.equal(next.recommendations.filter(c => c.id.startsWith('mix-local')).length, 5);
    assert.equal(next.extraRecommendations.filter(c => c.id.startsWith('mix-local')).length, 1);
    const all = [...next.recommendations, ...next.extraRecommendations];
    assert.equal(all.filter(c => c.id.startsWith('mix-new')).length, 7);
    assert.equal(new Set(ids(all)).size, 13);
    assert.ok(all.every(c => c.age === 30 && c.id !== unknown.id));
    assert.deepEqual(next, pages.nextRecommendationPage(src, pool, previous, stamp, now, context));
    const restored = pages.restoreRecommendationPage(src, pool, {
      source_card_id: src.id, refreshed_at: stamp, main_candidate_ids: ids(next.recommendations), extra_candidate_ids: ids(next.extraRecommendations),
    }, now + 10, { ...context, observations: [...observations, ...all.map(c => ({ id: c.id, at: now + 1 }))] });
    assert.deepEqual(restored, next, 'acknowledgement cannot reshuffle a mixed persisted page');
  });
}

test('nearby mix keeps all-new nearby pages and prefers off-page locals before current locals', () => {
  const pages = load('@/lib/dating-1on1-recommendation-page');
  const locals = Array.from({ length: 30 }, (_, i) => card(`mix-near-${i}`));
  const far = Array.from({ length: 30 }, (_, i) => card(`mix-far-${i}`, { region: '부산' }));
  const previous = { recommendations: locals.slice(0, 10), extraRecommendations: locals.slice(10, 13) };
  const base = { handled: new Set(), extraExcluded: new Set(), limit: 10, extraLimit: 3 };
  const run = observed => pages.nextRecommendationPage(source, [...locals, ...far], previous, new Date(now).toISOString(), now,
    { ...base, observations: observed.map(c => ({ id: c.id, at: now - 1000 })) });
  const fresh = run(locals.slice(0, 13));
  assert.ok([...fresh.recommendations, ...fresh.extraRecommendations].every(c => c.id.startsWith('mix-near') && !ids(locals.slice(0, 13)).includes(c.id)));
  const mixed = run(locals);
  const all = [...mixed.recommendations, ...mixed.extraRecommendations];
  assert.equal(all.filter(c => c.id.startsWith('mix-near')).length, 6);
  assert.ok(all.every(c => !ids(locals.slice(0, 13)).includes(c.id)), 'do not repeat the current local page when other compatible locals exist');
});

test('nearby mix respects distance/age boundaries, handled exclusions, and fills scarce slots', () => {
  const custom = createLoader({ '@/lib/region-distance': {
    getRegionDistanceMeta: (_source, region) => ({ distanceKm: region === 'unknown' ? null : Number(region) }),
  } });
  const pages = custom('@/lib/dating-1on1-recommendation-page');
  const locals = [card('near-preferred', { region: '90' }), card('near-gap6', { region: '40', age: 36 }),
    card('near-gap7', { region: '10', age: 37 }), card('not-near', { region: '91' }),
    card('near-handled', { region: '10' }), card('near-recent', { region: '10', last_handled_at: new Date(now - 1000).toISOString() })];
  const far = Array.from({ length: 20 }, (_, i) => card(`new-compatible-${i}`, { region: i < 10 ? '220' : '330' }));
  const context = { handled: new Set(['near-handled']), extraExcluded: new Set(['near-handled', 'near-recent']),
    observations: locals.map(c => ({ id: c.id, at: now - 2000 })), limit: 10, extraLimit: 3 };
  const next = pages.nextRecommendationPage(source, [...locals, ...far], { recommendations: locals, extraRecommendations: [] },
    new Date(now).toISOString(), now, context);
  assert.equal(next.recommendations.length, 10);
  assert.deepEqual(new Set(ids(next.recommendations).filter(id => !id.startsWith('new-compatible'))), new Set(['near-preferred', 'near-gap6']));
  assert.ok(next.recommendations.filter(c => c.id.startsWith('new-compatible')).every(c => c.region === '220'));
  assert.equal(new Set(ids([...next.recommendations, ...next.extraRecommendations])).size, 13);
  for (const size of [0, 1, 3, 7]) {
    const pool = [...far].slice(0, size);
    const scarce = pages.nextRecommendationPage(source, pool, { recommendations: [], extraRecommendations: [] },
      new Date(now).toISOString(), now, context);
    assert.equal(new Set(ids([...scarce.recommendations, ...scarce.extraRecommendations])).size, size);
  }
});

test('mixed persisted API page counts only new people and preserves photos, exclusions and match actions', async () => {
  const tables = fixture(80); tables.dating_1on1_recommendation_pages = [];
  tables.dating_1on1_cards.slice(21).forEach(c => { c.region = '부산'; });
  tables.dating_1on1_candidate_impressions = tables.dating_1on1_cards.slice(1, 21).map(c => ({
    viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now - day).toISOString(),
  }));
  tables.dating_user_blocks = [{ blocker_user_id: 'user-c0', blocked_user_id: 'user-source' }];
  tables.profiles.find(p => p.user_id === 'user-c1').is_banned = true;
  tables.dating_1on1_match_proposals = [
    pair({ candidate_card_id: 'c2', candidate_user_id: 'user-c2', state: 'mutual_accepted' }),
    pair({ id: 'declined', candidate_card_id: 'c3', candidate_user_id: 'user-c3', state: 'candidate_rejected' }),
  ];
  const pairsBefore = structuredClone(tables.dating_1on1_match_proposals);
  const before = allCandidates((await runApi(tables, { atTime: now - 1 })).body);
  const refreshed = await runRefresh(tables, { atTime: now });
  assert.equal(refreshed.response.status, 200); assert.equal(refreshed.body.refresh_consumed, true);
  assert.equal(refreshed.rpcCalls.length, 1); assert.equal(refreshed.body.changed_candidate_count, 7);
  const after = await runApi(tables, { atTime: now + 1 });
  const page = allCandidates(after.body);
  assert.equal(page.length, 13); assert.equal(new Set(ids(page)).size, 13);
  assert.equal(page.filter(c => c.region === '부산').length, 7);
  assert.ok(page.every(c => !['c0', 'c1', 'c2', 'c3'].includes(c.id) && c.photo_signed_urls.length > 0 && !Object.hasOwn(c, 'phone')));
  assert.deepEqual(tables.dating_1on1_match_proposals, pairsBefore);
  assert.equal(after.calls.some(q => q.insert || q.update || q.delete), false);
  assert.equal(refreshed.body.rotated_candidate_count, page.filter(c => !ids(before).includes(c.id)).length);
  for (const c of page) tables.dating_1on1_candidate_impressions.push({ viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now + 2).toISOString() });
  assert.deepEqual(ids(allCandidates((await runApi(tables, { atTime: now + 3 })).body)), ids(page));
  const selected = await runSelect(tables, { candidateId: page[0].id, atTime: now + 4 });
  assert.equal(selected.response.status, 200);
  const duplicate = await runSelect(tables, { candidateId: page[0].id, atTime: now + 5 });
  assert.equal(duplicate.response.status, 409);
  assert.deepEqual(tables.dating_1on1_match_proposals.slice(0, 2), pairsBefore);
});

test('successive daily mixed exact pages keep discovering people, then rotate without consuming when all are seen', async () => {
  const tables = fixture(48); tables.dating_1on1_recommendation_pages = [];
  tables.dating_1on1_cards.slice(21).forEach(c => { c.region = '부산'; });
  tables.dating_1on1_candidate_impressions = tables.dating_1on1_cards.slice(1, 21).map(c => ({
    viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now - day).toISOString(),
  }));
  const discovered = new Set(tables.dating_1on1_candidate_impressions.map(c => c.candidate_user_id));
  for (let round = 0; round < 5; round++) {
    // The shared RPC mock models the normal daily allowance, not bonus spending.
    const at = now + round * (day + 31000);
    const before = (await runApi(tables, { atTime: at - 1 })).body.items[0];
    const result = await runRefresh(tables, { atTime: at });
    assert.equal(result.response.status, 200);
    const after = (await runApi(tables, { atTime: at + 1 })).body.items[0];
    const all = [...after.recommendations, ...after.admin_recommendations];
    assert.equal(new Set(ids(all)).size, 13);
    const newlySeen = all.filter(c => !discovered.has(c.user_id));
    assert.equal(result.body.changed_candidate_count, newlySeen.length);
    assert.equal(result.body.refresh_consumed, newlySeen.length > 0);
    assert.equal(after.refresh_remaining, before.refresh_remaining - (newlySeen.length > 0 ? 1 : 0));
    if (round < 4) {
      assert.equal(newlySeen.length, 7, `round ${round}: nearby revisits cannot trap the new-candidate slots`);
      assert.equal(after.recommendations.filter(c => c.region !== '부산').length, 5);
    } else {
      assert.equal(newlySeen.length, 0);
      assert.ok(result.body.rotated_candidate_count > 0);
    }
    for (const c of newlySeen) {
      discovered.add(c.user_id);
      tables.dating_1on1_candidate_impressions.push({ viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(at + 2).toISOString() });
    }
    assert.deepEqual(ids(allCandidates((await runApi(tables, { atTime: at + 3 })).body)), ids(all));
  }
  assert.equal(discovered.size, 48);
});

for (const history of ['none', 'partial', 'complete']) test(`manual refresh leaves the current main/extra page before refilling it (${history} observations)`, () => {
  const local = Array.from({ length: 13 }, (_, i) => card(`current-${i}`));
  const wider = Array.from({ length: 30 }, (_, i) => card(`wider-${i}`, { region: '대전 서구' }));
  const pool = [...local, ...wider];
  const defaults = rules.takeBalancedRecommendations(source, rules.sortCandidatesForSource(source, pool, 'default', now), 10, new Set(), now);
  const options = { limit: 3, excludeIds: new Set() };
  const initial = rules.replayRecommendationRefreshes(source, pool, defaults, [], new Set(), 10, now - 1000, options);
  const visible = [...initial.recommendations, ...initial.extraRecommendations];
  const observations = visible.slice(0, history === 'none' ? 0 : history === 'partial' ? 1 : 13)
    .map(c => ({ id: c.id, at: now - 900 }));
  const result = rules.replayRecommendationRefreshes(source, pool, defaults, [new Date(now).toISOString()], new Set(), 10, now, options, observations);
  const next = [...result.recommendations, ...result.extraRecommendations];
  assert.equal(next.length, 13);
  assert.equal(new Set(ids(next)).size, 13);
  assert.ok(next.every(c => !ids(visible).includes(c.id)), 'eligible alternatives must precede the page just refreshed');
  assert.deepEqual(result, rules.replayRecommendationRefreshes(source, pool, defaults,
    [new Date(now).toISOString()], new Set(), 10, now + 1, options, observations));
});

test('mixed-region rotation maximizes different people and stays stable across 1512 sparse/dense/history cases', () => {
  let cases = 0;
  const regions = ['서울 강남구', '경기 수원', '대전', '부산', '광주', '강원 춘천', '제주'];
  for (const sex of ['male', 'female']) for (const region of regions) for (const age of [22, 31, 44]) {
    for (const size of [10, 13, 20, 26, 52, 120]) for (const mode of ['none', 'partial']) {
      const src = card('matrix-source', { sex, region, age });
      const pool = Array.from({ length: size }, (_, i) => card(`matrix-${i}`, {
        sex: sex === 'male' ? 'female' : 'male', age, region: regions[Math.floor(i / 13) % regions.length],
      }));
      const defaults = rules.takeBalancedRecommendations(src, rules.sortCandidatesForSource(src, pool, 'matrix-default', now), 10, new Set(), now);
      const options = { limit: 3, excludeIds: new Set() }, observations = [], seeds = [];
      let page = rules.replayRecommendationRefreshes(src, pool, defaults, seeds, new Set(), 10, now, options, observations);
      for (let round = 1; round <= 3; round++) {
        const visible = [...page.recommendations, ...page.extraRecommendations];
        const stamp = now + round * 10000;
        if (mode === 'partial') observations.push(...visible.slice(0, 2).map(c => ({ id: c.id, at: stamp - 1 })));
        seeds.push(new Date(stamp).toISOString());
        page = rules.replayRecommendationRefreshes(src, pool, defaults, seeds, new Set(), 10, stamp, options, observations);
        const next = [...page.recommendations, ...page.extraRecommendations];
        assert.equal(next.length, Math.min(13, size));
        assert.equal(new Set(ids(next)).size, next.length);
        assert.equal(next.filter(c => !ids(visible).includes(c.id)).length, Math.min(13, size - visible.length),
          `${sex}/${region}/${age}/${size}/${mode}/${round}`);
        assert.deepEqual(page, rules.replayRecommendationRefreshes(src, pool, defaults, seeds, new Set(), 10, stamp + 1, options, observations));
        cases++;
      }
    }
  }
  assert.equal(cases, 1512);
});

test('repeat-only browsing does not become a fixed page when the replay window reaches its bound', () => {
  const pool = Array.from({ length: 26 }, (_, i) => card(`bounded-${i}`));
  const defaults = rules.takeBalancedRecommendations(source, pool, 10, new Set(), now);
  const options = { limit: 3, excludeIds: new Set() };
  const observations = pool.map(c => ({ id: c.id, at: now - day / 2 }));
  const pages = load('@/lib/dating-1on1-recommendation-page');
  const context = { handled: new Set(), extraExcluded: new Set(), observations, limit: 10, extraLimit: 3 };
  let previous = rules.replayRecommendationRefreshes(source, pool, defaults, [], new Set(), 10, now, options, observations);
  for (let round = 0; round < 70; round++) {
    const at = now + round * 31000, stamp = new Date(at).toISOString();
    const result = pages.nextRecommendationPage(source, pool, previous, stamp, at, context);
    const current = [...result.recommendations, ...result.extraRecommendations];
    assert.equal(current.filter(c => ![...previous.recommendations, ...previous.extraRecommendations].some(p => p.id === c.id)).length, 13, `round ${round + 1}`);
    previous = pages.restoreRecommendationPage(source, pool, { source_card_id: source.id, refreshed_at: stamp,
      main_candidate_ids: ids(result.recommendations), extra_candidate_ids: ids(result.extraRecommendations) }, at + 1, context);
    assert.deepEqual(ids(previous.recommendations), ids(result.recommendations));
    assert.deepEqual(ids(previous.extraRecommendations), ids(result.extraRecommendations));
  }
});

for (const mode of ['none', 'partial', 'complete']) test(`widened recommendation can be selected once without canceling previous matches (${mode})`, async () => {
  const tables = fixture(45);
  tables.dating_1on1_cards.slice(14).forEach(c => { c.region = '대전'; });
  tables.dating_1on1_match_proposals.push(pair({ id: 'existing-unrelated', candidate_card_id: 'already-matched', candidate_user_id: 'other-person', state: 'mutual_accepted' }));
  const before = allCandidates((await runApi(tables, { atTime: now - 1000 })).body);
  tables.dating_1on1_candidate_impressions = before.slice(0, mode === 'none' ? 0 : mode === 'partial' ? 1 : 13).map(c => ({
    viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now - 500).toISOString(),
  }));
  const refreshed = await runRefresh(tables, { atTime: now });
  assert.equal(refreshed.response.status, 200);
  const after = allCandidates((await runApi(tables, { atTime: now + 1 })).body);
  assert.equal(refreshed.body.changed_candidate_count, after.filter(c => !ids(before).includes(c.id)).length);
  const candidate = after.find(c => !ids(before).includes(c.id)); assert.ok(candidate);
  assert.equal(candidate.photo_signed_urls.length, 1);
  assert.equal(Object.hasOwn(candidate, 'phone'), false);
  const original = structuredClone(tables.dating_1on1_match_proposals[0]);
  const selected = await runSelect(tables, { candidateId: candidate.id, atTime: now + 2 });
  assert.equal(selected.response.status, 200);
  assert.deepEqual(tables.dating_1on1_match_proposals[0], original);
  const duplicate = await runSelect(tables, { candidateId: candidate.id, atTime: now + 3 });
  assert.equal(duplicate.response.status, 409);
  assert.equal(duplicate.calls.some(q => q.insert || q.update || q.delete), false);
  assert.deepEqual(duplicate.notifications, []);
  assert.ok(allCandidates((await runApi(tables, { atTime: now + 4 })).body).every(c => c.id !== candidate.id));
});

test('snapshot-backed refresh survives history pruning, activity changes and acknowledgement without reshuffling', async () => {
  const tables = fixture(80); tables.dating_1on1_recommendation_pages = [];
  const initial = (await runApi(tables, { atTime: now })).body;
  const refresh = await runRefresh(tables, { atTime: now + 1 });
  assert.equal(refresh.response.status, 200); assert.equal(refresh.rpcCalls.length, 1);
  assert.ok(Array.isArray(refresh.rpcCalls[0].p_main_candidate_ids));
  const page = allCandidates((await runApi(tables, { atTime: now + 2 })).body);
  assert.equal(page.filter(c => !ids(allCandidates(initial)).includes(c.id)).length, refresh.body.changed_candidate_count);
  assert.deepEqual(ids(page), [...tables.dating_1on1_recommendation_pages[0].main_candidate_ids, ...tables.dating_1on1_recommendation_pages[0].extra_candidate_ids]);
  tables.dating_1on1_recommendation_refresh_events = []; // retained page does not depend on replay length
  tables.dating_1on1_candidate_impressions = page.map(c => ({ viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now + 3).toISOString() }));
  tables.profiles.forEach(p => { p.last_meaningful_activity_at = new Date(now + 4).toISOString(); });
  const again = (await runApi(tables, { atTime: now + 5 })).body;
  assert.deepEqual(ids(allCandidates(again)), ids(page));
  assert.ok(!JSON.stringify(again).includes('main_candidate_ids'), 'private receipt is never added to the public response');
  const second = await runRefresh(tables, { atTime: now + day + 100 });
  assert.equal(second.response.status, 200);
  assert.equal((await runApi(tables, { atTime: now + day + 101 })).body.items[0].refresh_remaining, 0);
});

test('saved candidates survive quota rollover, midnight and pruned history without a GET write', async () => {
  const tables = fixture(80); tables.dating_1on1_recommendation_pages = [];
  assert.equal((await runRefresh(tables, { atTime: now })).response.status, 200);
  const savedIds = ids(allCandidates((await runApi(tables, { atTime: now + 1 })).body));
  for (const offset of [12 * 3600000, day - 1, day, day + 1, 2 * day, 8 * day, 31 * day]) {
    if (offset >= 8 * day) tables.dating_1on1_recommendation_refresh_events = [];
    const before = structuredClone(tables), result = await runApi(tables, { atTime: now + offset });
    assert.equal(result.response.status, 200);
    assert.deepEqual(ids(allCandidates(result.body)), savedIds, `saved page must not expire at offset ${offset}`);
    assert.equal(result.body.items[0].refresh_remaining, offset < day ? 0 : 1);
    assert.equal(result.body.items[0].can_refresh, offset >= day);
    assert.deepEqual(tables, before);
    assert.ok(result.calls.every(q => !q.insert && !q.update && !q.delete));
  }
});

test('five daily refreshes rotate from the visible saved page, not a reconstructed daily page', async () => {
  const tables = fixture(100); tables.dating_1on1_recommendation_pages = [];
  tables.dating_1on1_recommendation_page_history = [];
  let previous = allCandidates((await runApi(tables, { atTime: now })).body);
  for (let round = 0; round < 5; round++) {
    const at = now + round * (day + 1000);
    assert.deepEqual(ids(allCandidates((await runApi(tables, { atTime: at })).body)), ids(previous));
    const refresh = await runRefresh(tables, { atTime: at });
    assert.equal(refresh.response.status, 200); assert.equal(refresh.rpcCalls.length, 1);
    const next = allCandidates((await runApi(tables, { atTime: at + 1 })).body);
    assert.equal(next.length, 13);
    assert.equal(next.filter(c => ids(previous).includes(c.id)).length, 0);
    assert.equal((await runApi(tables, { atTime: at + day - 1 })).body.items[0].refresh_remaining, 0);
    previous = next;
  }
});

test('expired saved page keeps a hidden slot empty until an explicit refresh', async () => {
  const tables = fixture(60); tables.dating_1on1_recommendation_pages = [];
  await runRefresh(tables, { atTime: now });
  const page = allCandidates((await runApi(tables, { atTime: now + 1 })).body);
  hideCandidate(tables, page[0], now + 2);
  const before = structuredClone(tables);
  for (const offset of [day - 1, day, 2 * day]) {
    const result = await runApi(tables, { atTime: now + offset });
    assert.deepEqual(ids(allCandidates(result.body)), ids(page.slice(1)));
    assert.equal(result.body.items[0].recommendations.length, 9);
    assert.deepEqual(tables, before);
  }
  const refresh = await runRefresh(tables, { atTime: now + 2 * day + 1 });
  assert.equal(refresh.response.status, 200);
  const next = allCandidates((await runApi(tables, { atTime: now + 2 * day + 2 })).body);
  assert.equal(next.length, 13); assert.ok(next.every(c => c.id !== page[0].id));
});

for (const change of ['source', 'settings', 'pointer', 'invalid-date', 'future', 'newer-recovery', 'old-newer-recovery']) {
  test(`rollover does not restore a saved page with invalid ${change}`, async () => {
    const tables = fixture(70); tables.dating_1on1_recommendation_pages = [];
    await runRefresh(tables, { atTime: now });
    const saved = tables.dating_1on1_recommendation_pages[0], own = tables.dating_1on1_cards[0];
    const at = now + (change === 'old-newer-recovery' ? 40 : 1) * day + 1;
    if (change === 'source') saved.source_card_id = 'old-deleted-profile';
    if (change === 'settings') saved.source_profile_key = 'outdated-source-settings';
    if (change === 'pointer') own.recommendation_refresh_used_at = new Date(now - 1000).toISOString();
    if (change === 'invalid-date') saved.refreshed_at = own.recommendation_refresh_used_at = 'invalid';
    if (change === 'future') saved.refreshed_at = own.recommendation_refresh_used_at = new Date(at + 1000).toISOString();
    if (change.endsWith('newer-recovery')) tables.dating_1on1_recommendation_recoveries = [{
      user_id: own.user_id, card_id: own.id, refreshed_at: new Date(now + 1000).toISOString(),
    }];
    const before = structuredClone(tables);
    const withInvalidPage = await runApi(tables, { atTime: at });
    const withoutPage = structuredClone(tables); withoutPage.dating_1on1_recommendation_pages = [];
    const expected = await runApi(withoutPage, { atTime: at });
    assert.equal(withInvalidPage.response.status, 200);
    assert.deepEqual(ids(allCandidates(withInvalidPage.body)), ids(allCandidates(expected.body)));
    assert.deepEqual(tables, before);
  });
}

test('snapshot-backed API rotates after 64 retained events without consuming a repeat-only allowance', async () => {
  const tables = fixture(26); tables.dating_1on1_recommendation_pages = [];
  tables.dating_1on1_candidate_impressions = tables.dating_1on1_cards.slice(1).map(c => ({
    viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now - 100000).toISOString(),
  }));
  await runRefresh(tables, { atTime: now });
  let previous = allCandidates((await runApi(tables, { atTime: now + 1 })).body);
  for (let i = 1; i <= 65; i++) tables.dating_1on1_recommendation_refresh_events.unshift({
    card_id: 'source', user_id: 'user-source', refreshed_at: new Date(now - i * 31000).toISOString(), quota_refunded_at: new Date(now).toISOString(), rotation_only: true,
  });
  for (let round = 1; round <= 3; round++) {
    tables.dating_1on1_recommendation_refresh_events = tables.dating_1on1_recommendation_refresh_events.slice(-64);
    const at = now + round * 31000, refresh = await runRefresh(tables, { atTime: at });
    assert.equal(refresh.response.status, 200); assert.equal(refresh.body.refresh_consumed, false);
    assert.equal(refresh.body.rotated_candidate_count, 13); assert.equal(refresh.body.refresh_remaining, 1);
    const next = allCandidates((await runApi(tables, { atTime: at + 1 })).body);
    assert.equal(next.filter(c => !ids(previous).includes(c.id)).length, 13);
    previous = next;
  }
});

for (const elapsed of [2, day + 2]) for (const change of ['ban', 'hidden', 'blocked', 'rejected', 'matched', 'favorite', 'withdrawn']) test(`saved page revalidates ${change} after ${elapsed}ms and refills without any write`, async () => {
  const tables = fixture(70); tables.dating_1on1_recommendation_pages = [];
  await runRefresh(tables, { atTime: now });
  const page = allCandidates((await runApi(tables, { atTime: now + 1 })).body), selected = page[0];
  if (change === 'ban') tables.profiles.find(p => p.user_id === selected.user_id).is_banned = true;
  if (change === 'hidden') tables.dating_1on1_cards.find(c => c.id === selected.id).status = 'hidden';
  if (change === 'withdrawn') tables.profiles = tables.profiles.filter(p => p.user_id !== selected.user_id);
  if (change === 'blocked') tables.dating_user_blocks = [{ blocker_user_id: selected.user_id, blocked_user_id: 'user-source' }];
  if (change === 'favorite') tables.dating_1on1_candidate_favorites = [{ user_id: 'user-source', source_card_id: 'source', candidate_card_id: selected.id }];
  if (change === 'rejected' || change === 'matched') tables.dating_1on1_match_proposals.push(pair({
    candidate_card_id: selected.id, candidate_user_id: selected.user_id, state: change === 'matched' ? 'mutual_accepted' : 'candidate_rejected',
  }));
  const before = structuredClone(tables), result = await runApi(tables, { atTime: now + elapsed });
  assert.equal(result.response.status, 200);
  const after = allCandidates(result.body);
  assert.equal(after.length, 13); assert.equal(new Set(ids(after)).size, 13);
  assert.ok(after.every(c => c.id !== selected.id));
  assert.deepEqual(tables, before); assert.ok(result.calls.every(q => !q.insert && !q.update && !q.delete));
});

test('snapshot read/write failure never falls back to another quota write or a misleading old page', async () => {
  const tables = fixture(60); tables.dating_1on1_recommendation_pages = [];
  const intercept = q => q.table === 'dating_1on1_recommendation_pages' ? { data: null, error: { code: '57014', message: 'timeout' } } : null;
  assert.equal((await runApi(tables, { atTime: now, intercept })).response.status, 503);
  const unread = await runRefresh(tables, { atTime: now, intercept });
  assert.equal(unread.response.status, 503); assert.equal(unread.rpcCalls.length, 0);
  for (const code of ['PGRST202', '57014']) {
    const failed = await runRefresh(tables, { atTime: now, rpc: async (_, name) => {
      assert.equal(name, 'commit_dating_1on1_recommendation_page'); return { data: null, error: { code } };
    } });
    assert.equal(failed.response.status, 503); assert.equal(failed.rpcCalls.length, 1);
    assert.equal(tables.dating_1on1_cards[0].recommendation_refresh_used_at, null);
  }
});

test('changing source region invalidates the saved ordering without spending a refresh', async () => {
  const tables = fixture(60); tables.dating_1on1_recommendation_pages = [];
  tables.dating_1on1_cards.slice(31).forEach(c => { c.region = '부산'; });
  await runRefresh(tables, { atTime: now });
  tables.dating_1on1_cards[0].region = '부산';
  const before = structuredClone(tables), after = await runApi(tables, { atTime: now + 1 });
  assert.equal(after.response.status, 200);
  assert.ok(allCandidates(after.body).every(c => c.region === '부산'));
  assert.deepEqual(tables, before); assert.ok(after.calls.every(q => !q.insert && !q.update && !q.delete));
});

test('nearby newcomers replace distant slots, not the locals at the end of an older saved page', () => {
  const pages = load('@/lib/dating-1on1-recommendation-page');
  const far = Array.from({ length: 5 }, (_, i) => card(`arrival-far-${i}`, { region: '부산' }));
  const local = Array.from({ length: 5 }, (_, i) => card(`arrival-local-${i}`));
  const newLocal = [card('arrival-new-local', { created_at: new Date(now + 100).toISOString() })];
  const newFar = [card('arrival-new-far', { region: '부산', created_at: new Date(now + 100).toISOString() })];
  const previous = [...far, ...local];
  const saved = { source_card_id: source.id, refreshed_at: new Date(now).toISOString(),
    main_candidate_ids: ids(previous), extra_candidate_ids: [] };
  const context = { handled: new Set(), extraExcluded: new Set(), observations: [], limit: 10, extraLimit: 0 };
  const before = structuredClone(saved);
  const result = pages.restoreRecommendationPage(source, [...previous, ...newLocal, ...newFar], saved, now + 200, context);
  assert.equal(result.recommendations[0].id, 'arrival-new-local');
  assert.ok(local.every(c => ids(result.recommendations).includes(c.id)));
  assert.equal(result.recommendations.length, 10);
  assert.equal(new Set(ids(result.recommendations)).size, 10);
  assert.deepEqual(saved, before);
  assert.deepEqual(pages.restoreRecommendationPage(source, [...previous, ...newLocal, ...newFar], saved, now + 300,
    { ...context, observations: result.recommendations.map(c => ({ id: c.id, at: now + 250 })) }), result);
  assert.deepEqual(pages.restoreRecommendationPage(source, previous, saved, now + 200, context).recommendations, previous,
    'no new eligible profile means no reordering of the saved page');
});

test('remote newcomers cannot remove closer saved candidates or widen the saved distance band', () => {
  const custom = createLoader({ '@/lib/region-distance': {
    getRegionDistanceMeta: (_source, region) => ({ distanceKm: region === 'unknown' ? null : Number(region) }),
  } });
  const pages = custom('@/lib/dating-1on1-recommendation-page');
  const previous = [card('existing-far', { region: '220' }), ...Array.from({ length: 9 }, (_, i) => card(`existing-near-${i}`, { region: '30' }))];
  const newcomers = ['230', '240', '300', 'unknown'].map((region, i) => card(`new-arrival-${i}`, { region, created_at: new Date(now + 1).toISOString() }));
  const saved = { source_card_id: source.id, refreshed_at: new Date(now).toISOString(), main_candidate_ids: ids(previous), extra_candidate_ids: [] };
  const result = pages.restoreRecommendationPage(source, [...previous, ...newcomers], saved, now + 100,
    { handled: new Set(), extraExcluded: new Set(), observations: [], limit: 10, extraLimit: 0 });
  assert.equal(result.recommendations.length, 10);
  assert.equal(result.recommendations.filter(c => c.id.startsWith('existing-near')).length, 9);
  assert.equal(result.recommendations.filter(c => c.id.startsWith('new-arrival')).length, 1);
  assert.ok(result.recommendations.every(c => c.region !== '300' && c.region !== 'unknown'));
});

for (const elapsed of [2000, day + 2000]) for (const change of ['eligible', 'ban', 'hidden', 'blocked', 'rejected', 'matched', 'favorite', 'withdrawn']) {
  test(`new nearby saved-page arrival respects ${change} after ${elapsed}ms without touching quota or requests`, async () => {
    const tables = fixture(35); tables.dating_1on1_recommendation_pages = [];
    tables.dating_1on1_cards.slice(1).forEach(c => { c.region = '부산'; });
    await runRefresh(tables, { atTime: now });
    const newCard = { ...tables.dating_1on1_cards[1], id: 'new-nearby-safe', user_id: 'new-nearby-user',
      phone: '+821099999992', region: '서울 강남구', created_at: new Date(now + 1000).toISOString() };
    tables.dating_1on1_cards.push(newCard);
    if (change !== 'withdrawn') tables.profiles.push({ user_id: newCard.user_id, phone_e164: newCard.phone, is_banned: change === 'ban' });
    if (change === 'hidden') newCard.status = 'hidden';
    if (change === 'blocked') tables.dating_user_blocks = [{ blocker_user_id: newCard.user_id, blocked_user_id: 'user-source' }];
    if (change === 'favorite') tables.dating_1on1_candidate_favorites = [{ user_id: 'user-source', source_card_id: 'source', candidate_card_id: newCard.id }];
    if (change === 'rejected' || change === 'matched') tables.dating_1on1_match_proposals.push(pair({
      candidate_card_id: newCard.id, candidate_user_id: newCard.user_id, state: change === 'matched' ? 'source_selected' : 'candidate_rejected',
    }));
    const snapshot = structuredClone(tables);
    const result = await runApi(tables, { atTime: now + elapsed });
    assert.equal(result.response.status, 200);
    const shown = allCandidates(result.body);
    assert.equal(shown.some(c => c.id === newCard.id), change === 'eligible');
    if (change === 'eligible') {
      assert.equal(result.body.items[0].recommendations[0].id, newCard.id);
      assert.equal(shown.find(c => c.id === newCard.id).recommendation_region_widened, false);
      assert.ok(shown.find(c => c.id === newCard.id).photo_signed_urls.length > 0);
    }
    assert.equal(result.body.items[0].refresh_remaining, elapsed < day ? 0 : 1);
    assert.equal(new Set(ids(shown)).size, 13);
    assert.ok(shown.every(c => !Object.hasOwn(c, 'phone')));
    assert.deepEqual(tables, snapshot);
    assert.ok(result.calls.every(q => !q.insert && !q.update && !q.delete));
  });
}

test('new compatible nearby member enters a saved wider page, without a quota charge or photo leak', async () => {
  const tables = fixture(40); tables.dating_1on1_recommendation_pages = [];
  tables.dating_1on1_cards.slice(1).forEach(c => { c.region = '부산'; });
  await runRefresh(tables, { atTime: now });
  tables.dating_1on1_cards.push({ ...tables.dating_1on1_cards[1], id: 'new-local', user_id: 'new-user', phone: '+821099999991',
    created_at: new Date(now + 1000).toISOString(), region: '서울 강남구' });
  tables.profiles.push({ user_id: 'new-user', phone_e164: '+821099999991', is_banned: false });
  const before = structuredClone(tables), result = await runApi(tables, { atTime: now + 2000 });
  assert.equal(result.body.items[0].recommendations[0].id, 'new-local');
  assert.equal(allCandidates(result.body).length, 13);
  assert.deepEqual(tables, before);
  const snapshot = tables.dating_1on1_recommendation_pages[0];
  assert.ok(!snapshot.main_candidate_ids.includes('new-local'), 'GET never mutates the saved receipt');
});

test('wider-region notice uses the existing 180km boundary and never guesses unknown distances', () => {
  const helpers = createLoader({ '@/lib/region-distance': {
    getRegionDistanceMeta: (_source, region) => ({ distanceKm: region === 'unknown' ? null : Number(region) }),
  } })('@/lib/dating-1on1-recommendations');
  for (const [regions, expected] of [[[], false], [['unknown'], false], [['0', '90', '180'], false],
    [['180.001'], true], [['unknown', '330'], true]]) {
    assert.equal(helpers.hasWiderRecommendationRegion(source, regions.map(region => ({ region }))), expected);
  }
  assert.equal(rules.hasWiderRecommendationRegion({ region: '지역 미상' }, [{ region: '부산' }]), false);
});

test('API notice describes visible main and extra candidates without extra queries or writes', async () => {
  const local = fixture(13), wide = structuredClone(local);
  for (const c of wide.dating_1on1_cards.slice(1)) c.region = '부산';
  const snapshots = [structuredClone(local), structuredClone(wide)];
  const nearbyResult = await runApi(local, { atTime: now });
  const widerResult = await runApi(wide, { atTime: now });
  assert.equal(nearbyResult.body.items[0].recommendation_region_widened, false);
  assert.equal(widerResult.body.items[0].recommendation_region_widened, true);
  assert.ok(allCandidates(nearbyResult.body).every(c => c.recommendation_region_widened === false));
  assert.ok(allCandidates(widerResult.body).every(c => c.recommendation_region_widened === true));
  assert.equal(allCandidates(widerResult.body).length, 13);
  assert.equal(widerResult.calls.length, nearbyResult.calls.length);
  for (const result of [nearbyResult, widerResult]) assert.ok(result.calls.every(q => !q.insert && !q.update && !q.delete));
  assert.deepEqual([local, wide], snapshots);
});

test('remote extras trigger the notice, but saved or removed remote cards do not', async () => {
  const tables = fixture(11);
  tables.dating_1on1_cards.at(-1).region = '부산';
  const result = await runApi(tables, { atTime: now });
  assert.ok(result.body.items[0].recommendations.every(c => c.region !== '부산'));
  assert.ok(result.body.items[0].admin_recommendations.some(c => c.region === '부산'));
  assert.equal(result.body.items[0].recommendation_region_widened, true);
  assert.ok(result.body.items[0].recommendations.every(c => c.recommendation_region_widened === false));
  assert.ok(result.body.items[0].admin_recommendations.filter(c => c.region === '부산').every(c => c.recommendation_region_widened === true));
  tables.dating_1on1_candidate_favorites = [{ user_id: 'user-source', source_card_id: 'source', candidate_card_id: 'c10', created_at: new Date(now).toISOString() }];
  const saved = await runApi(tables, { atTime: now });
  assert.equal(saved.body.items[0].favorite_candidates[0].region, '부산');
  assert.equal(saved.body.items[0].favorite_candidates[0].recommendation_region_widened, undefined);
  assert.equal(saved.body.items[0].recommendation_region_widened, false);
  const remoteOnly = fixture(1); remoteOnly.dating_1on1_cards[1].region = '부산';
  const removed = await runApi(remoteOnly, { atTime: now,
    intercept: q => q.fields.includes('photo_paths') ? { data: [], error: null } : null });
  assert.deepEqual(allCandidates(removed.body), []);
  assert.equal(removed.body.items[0].recommendation_region_widened, false);
});

test('actual observations broaden to unseen compatible nearby candidates before local repeats', () => {
  const locals = Array.from({ length: 20 }, (_, i) => card('seen-' + i));
  const nearby = Array.from({ length: 20 }, (_, i) => card('fresh-' + i, { region: '충남 천안시' }));
  const remote = Array.from({ length: 20 }, (_, i) => card('remote-' + i, { region: '부산' }));
  const sorted = rules.sortCandidatesForSource(source, [...locals, ...nearby, ...remote], 'observed', now);
  const seen = new Set(ids(locals));
  const result = rules.takeObservedRecommendations(source, sorted, 10, seen, new Set(), new Set(), now);
  assert.equal(result.length, 10);
  assert.ok(result.every(c => c.id.startsWith('fresh-')));
  const exhausted = rules.takeObservedRecommendations(source, sorted, 10, new Set([...ids(locals), ...ids(nearby)]), new Set(), new Set(), now);
  assert.ok(exhausted.every(c => c.id.startsWith('seen-')), 'do not jump arbitrarily far to fake novelty');
  assert.deepEqual(rules.takeObservedRecommendations(source, sorted, 0, seen, new Set(), new Set(), now), []);
});

test('observations count only actual past views within the 30-day generation cutoff', () => {
  assert.deepEqual([...rules.observedCandidateIdsAt([
    { id: 'old', at: now-31*day }, { id: 'boundary', at: now-30*day }, { id: 'seen', at: now-1 },
    { id: 'current', at: now }, { id: 'future', at: now+1 }, { id: 'bad', at: NaN },
  ], now)], ['boundary', 'seen']);
});

test('explicit refresh widens to unseen age-compatible regions after nearby views are exhausted', () => {
  const local = Array.from({ length: 32 }, (_, i) => card('local-seen-' + i));
  const wider = Array.from({ length: 45 }, (_, i) => card('wider-new-' + i, { region: '부산' }));
  const inappropriate = Array.from({ length: 20 }, (_, i) => card('bad-age-' + i, { age: 65, region: '부산' }));
  const pool = [...local, ...wider, ...inappropriate];
  const seen = new Set(ids(local));
  const sorted = rules.sortCandidatesForSource(source, pool, 'widen', now);
  assert.ok(rules.takeObservedRecommendations(source, sorted, 10, seen, new Set(), new Set(), now)
    .every(c => c.id.startsWith('local-seen-')), 'ordinary daily browsing keeps nearby-first behavior');
  let previous = new Set(ids(local.slice(0, 10)));
  for (let step = 0; step < 4; step++) {
    const page = rules.takeObservedRecommendations(source, sorted, 10, seen, previous, new Set(), now, true);
    assert.equal(page.length, 10);
    assert.ok(page.every(c => c.id.startsWith('wider-new-') && !seen.has(c.id)), 'must not charge for recycling locals while compatible unseen people remain');
    for (const c of page) seen.add(c.id);
    previous = new Set(ids(page));
  }
});

test('acknowledging the current recommendation page never rotates it on a subsequent GET', () => {
  const pool = Array.from({ length: 80 }, (_, i) => card('obs-' + i));
  const observations = pool.slice(0, 25).map(c => ({ id: c.id, at: now-100000 }));
  const seeds = [new Date(now-1000).toISOString()];
  const run = history => rules.replayRecommendationRefreshes(source, pool, pool.slice(0, 10), seeds, new Set(), 10, now,
    { limit: 3, excludeIds: new Set() }, history);
  const before = run(observations);
  const displayed = [...before.recommendations, ...before.extraRecommendations];
  const after = run([...observations, ...displayed.map(c => ({ id: c.id, at: now-500 }))]);
  assert.deepEqual(after, before);
  assert.equal(new Set(ids(displayed)).size, 13);
  assert.ok(displayed.every(c => !observations.some(o => o.id === c.id)));
});

test('Gyeongsang refresh expands through nearer unseen distance bands before nationwide candidates', () => {
  const src = { ...source, region: '양산(경남)' };
  const groups = ['부산', '경북 안동시', '대전', '경기 수원시'].map((region, band) =>
    Array.from({ length: 13 }, (_, i) => card(`ring-${band}-${i}`, {
      region, age: band === 2 ? 26 : 28,
      // Activity/Plus and age quotas must not let the farthest band skip nearer people.
      last_active_at: band === 3 ? new Date(now).toISOString() : null,
      plus_expires_at: band === 3 ? new Date(now + day).toISOString() : null,
    })));
  const seen = new Set(ids(groups[0]));
  const pool = groups.flat();
  for (let band = 1; band < groups.length; band++) {
    const sorted = rules.sortCandidatesForSource(src, pool, `rings-${band}`, now);
    const main = rules.takeObservedRecommendations(src, sorted, 10, seen, new Set(), new Set(), now, true);
    const extras = rules.takeObservedRecommendations(src, sorted.filter(c => !ids(main).includes(c.id)), 3,
      seen, new Set(), new Set(), now, true);
    assert.equal(main.length, 10); assert.equal(extras.length, 3);
    assert.deepEqual(new Set(ids([...main, ...extras])), new Set(ids(groups[band])));
    for (const c of [...main, ...extras]) seen.add(c.id);
  }
});

test('partial distance bands fill only the missing slots from the next band', () => {
  const src = { ...source, region: '양산(경남)' };
  const near = Array.from({ length: 4 }, (_, i) => card(`near-ring-${i}`, { region: '대전', age: 26 }));
  const next = Array.from({ length: 12 }, (_, i) => card(`next-ring-${i}`, { region: '경기 수원시' }));
  const far = Array.from({ length: 20 }, (_, i) => card(`far-ring-${i}`, { region: '경기 파주시', last_active_at: new Date(now).toISOString() }));
  for (let seed = 0; seed < 12; seed++) {
    const sorted = rules.sortCandidatesForSource(src, [...far, ...next, ...near], String(seed), now);
    const selected = rules.takeBalancedRecommendations(src, sorted, 10, new Set(), now);
    assert.equal(selected.filter(c => c.id.startsWith('near-ring')).length, 4);
    assert.equal(selected.filter(c => c.id.startsWith('next-ring')).length, 6);
    assert.equal(selected.some(c => c.id.startsWith('far-ring')), false);
  }
});

test('distance-band boundaries are inclusive and unknown locations remain last', () => {
  const regionalRules = createLoader({ '@/lib/region-distance': {
    getRegionDistanceMeta: (_source, region) => ({ distanceKm: region === 'unknown' ? null : Number(region) }),
  } })('@/lib/dating-1on1-recommendations');
  for (const boundary of [180, 250, 330, 450]) {
    const inner = Array.from({ length: 10 }, (_, i) => card(`inner-${i}`, { region: String(boundary), age: 26 }));
    const outer = Array.from({ length: 20 }, (_, i) => card(`outer-${i}`, {
      region: String(boundary + 0.001), last_active_at: new Date(now).toISOString(),
    }));
    const sorted = regionalRules.sortCandidatesForSource(source, [...outer, card('unknown', { region: 'unknown' }), ...inner], 'boundary', now);
    assert.deepEqual(new Set(ids(regionalRules.takeBalancedRecommendations(source, sorted, 10, new Set(), now))), new Set(ids(inner)));
  }
});

test('new compatible profiles enter an expanded page without widening it further or charging a refresh', () => {
  const src = { ...source, region: '양산(경남)' };
  const pool = Array.from({ length: 40 }, (_, i) => card(`expanded-${i}`, { region: '대전' }));
  const fresh = ['경북 안동시', '전북 전주시', '서울', 'unknown'].map((region, i) =>
    card(`new-ring-${i}`, { region, created_at: new Date(now - 500).toISOString() }));
  fresh.push(card('new-wrong-age', { region: '부산', age: 60, created_at: fresh[0].created_at }));
  const stamps = [new Date(now - 1000).toISOString()];
  const observations = pool.slice(0, 13).map(c => ({ id: c.id, at: now - 2000 }));
  const run = (candidates, views = observations) => rules.replayRecommendationRefreshes(src, candidates, pool.slice(0, 10),
    stamps, new Set(), 10, now, { limit: 3, excludeIds: new Set() }, views);
  const before = run(pool), after = run([...pool, ...fresh]);
  assert.ok(ids(after.recommendations).includes('new-ring-0'));
  assert.ok(ids(after.recommendations).includes('new-ring-1'));
  assert.equal(after.recommendations.filter(c => ids(before.recommendations).includes(c.id)).length, 8);
  assert.equal(after.recommendations.some(c => ['new-ring-2', 'new-ring-3', 'new-wrong-age'].includes(c.id)), false);
  assert.equal(new Set(ids([...after.recommendations, ...after.extraRecommendations])).size, 13);
  assert.deepEqual(after.seeds, before.seeds);
  assert.deepEqual(run([...pool, ...fresh], [...observations,
    ...after.recommendations.map(c => ({ id: c.id, at: now - 1 }))]), after, 'acknowledgement must not remove a newcomer');
});

test('new profiles in a sparse region receive entrance slots even without manual refresh', () => {
  const src = { ...source, region: '양산(경남)' };
  for (const region of ['경북 안동시', '대전', '경기 수원시']) {
    const active = Array.from({ length: 30 }, (_, i) => card(`active-${i}`, { region, last_active_at: new Date(now).toISOString() }));
    const fresh = Array.from({ length: 4 }, (_, i) => card(`fresh-${i}`, { region, created_at: new Date(now - 1000).toISOString() }));
    const sorted = rules.sortCandidatesForSource(src, [...active, ...fresh], 'day', now);
    assert.equal(rules.takeBalancedRecommendations(src, sorted, 10, new Set(), now).filter(c => c.id.startsWith('fresh-')).length, 2);
  }
});

test('legacy history without impressions can still leave an exhausted wider band', () => {
  const src = { ...source, region: '양산(경남)' };
  const inner = Array.from({ length: 13 }, (_, i) => card(`legacy-inner-${i}`, { region: '대전' }));
  const outer = Array.from({ length: 26 }, (_, i) => card(`legacy-outer-${i}`, { region: '경기 수원시' }));
  const result = rules.replayRecommendationRefreshes(src, [...inner, ...outer], inner.slice(0, 10),
    [new Date(now - 1000).toISOString()], new Set(), 10, now, { limit: 3, excludeIds: new Set() });
  assert.equal(result.recommendations.length, 10);
  assert.ok(result.recommendations.every(c => c.id.startsWith('legacy-outer')), 'splitting distance bands must not trap legacy refreshes in a 13-person loop');
});

test("initial extras stay local, while explicit refresh widens after exhausting unseen locals", () => {
  for (const sex of ["male", "female"]) {
    const src = card("local-source", { sex, age: 28 });
    const peerSex = sex === "male" ? "female" : "male";
    const locals = Array.from({ length: 15 }, (_, i) => card("local-" + i, { sex: peerSex }));
    const far = Array.from({ length: 35 }, (_, i) => card("far-" + i, { sex: peerSex, region: "부산 해운대구" }));
    const pool = [...locals, ...far];
    const defaults = rules.takeBalancedRecommendations(src, rules.sortCandidatesForSource(src, pool, "default", now), 10, new Set(), now);
    const initial = rules.replayRecommendationRefreshes(src, pool, defaults, [], new Set(), 10, now, { limit: 3, excludeIds: new Set() });
    assert.ok(initial.extraRecommendations.every(c => c.id.startsWith('local-')));
    const result = rules.replayRecommendationRefreshes(src, pool, defaults,
      [new Date(now - 3600000).toISOString()], new Set(), 10, now, { limit: 3, excludeIds: new Set() });
    assert.equal(result.recommendations.length, 10);
    assert.equal(result.extraRecommendations.length, 3);
    assert.equal([...result.recommendations, ...result.extraRecommendations].filter(c => c.id.startsWith('local-')).length, 2,
      'the two not-yet-shown locals precede wider candidates; the old thirteen are not forced back in');
    assert.equal(result.extraRecommendations.some(c => ids(result.recommendations).includes(c.id)), false);
  }
});

test("extra fallback never restores recent handled people, and remains stable on ordinary GET", () => {
  for (const size of [10, 11, 12, 13, 15, 25, 90]) {
    const locals = Array.from({ length: size }, (_, i) => card("near-" + i));
    const far = Array.from({ length: 30 }, (_, i) => card("remote-" + i, { region: "부산" }));
    const pool = [...locals, ...far], exclude = new Set(["near-0"]);
    const stamps = [now - 86400000 * 2, now - 3600000].map(n => new Date(n).toISOString());
    const run = () => rules.replayRecommendationRefreshes(source, pool, locals.slice(0, 10), stamps, exclude, 10, now, { limit: 3, excludeIds: exclude });
    const result = run();
    assert.equal(result.extraRecommendations.length, 3);
    assert.ok(result.extraRecommendations.every(c => !exclude.has(c.id) && !ids(result.recommendations).includes(c.id)));
    assert.deepEqual(result, run());
  }
});

function mockDatabase(tables, intercept) {
  const calls = [];
  return {
    calls,
    from(table) {
      const query = { table, fields: "*", filters: [], orders: [], from: 0, to: 999 };
      const builder = {
        select(fields) { query.fields = fields; return builder; },
        eq(key, value) { query.filters.push(["eq", key, value]); return builder; },
        is(key, value) { query.filters.push(["eq", key, value]); return builder; },
        neq(key, value) { query.filters.push(["neq", key, value]); return builder; },
        in(key, value) { query.filters.push(["in", key, value]); return builder; },
        gt(key, value) { query.filters.push(["gt", key, value]); return builder; },
        gte(key, value) { query.filters.push(["gte", key, value]); return builder; },
        lt(key, value) { query.filters.push(["lt", key, value]); return builder; },
        lte(key, value) { query.filters.push(["lte", key, value]); return builder; },
        or(value) { query.filters.push(["or", value]); return builder; },
        order(key, options) { query.orders.push([key, options.ascending]); return builder; },
        range(from, to) { query.from = from; query.to = to; return builder; },
        limit(count) { query.to = count - 1; return builder; },
        maybeSingle() { query.single = true; return builder; },
        insert(values) { query.insert = Array.isArray(values) ? values : [values]; return builder; },
        update(values) { query.update = values; return builder; },
        delete() { query.delete = true; return builder; },
        then(resolve, reject) {
          return Promise.resolve().then(() => {
            calls.push(structuredClone(query));
            const override = intercept?.(query, tables);
            if (override) return override;
            if (['dating_1on1_recommendation_pages', 'dating_1on1_recommendation_page_history', 'dating_1on1_single_candidate_swaps'].includes(table) && !Object.hasOwn(tables, table)) {
              return { data: null, error: { code: '42P01', message: 'page migration not installed' } };
            }
            if (query.insert) {
              tables[table] ??= [];
              tables[table].push(...query.insert.map((row, i) => ({ id: `inserted-${tables[table].length + i}`, ...row })));
            }
            let rows = [...(tables[table] ?? [])];
            if (query.insert) rows = rows.slice(-query.insert.length);
            for (const [operation, key, value] of query.filters) {
              rows = rows.filter((row) => {
                if (operation === "eq") return row[key] === value;
                if (operation === "neq") return row[key] !== value;
                if (operation === "in") return value.includes(row[key]);
                if (operation === "gt") return row[key] != null && row[key] > value;
                if (operation === "gte") return row[key] != null && row[key] >= value;
                if (operation === "lt") return row[key] != null && row[key] < value;
                if (operation === "lte") return row[key] != null && row[key] <= value;
                if (operation === "or") {
                  const split = (text) => {
                    const parts = []; let depth = 0; let start = 0;
                    for (let i = 0; i < text.length; i++) {
                      if (text[i] === "(") depth++;
                      if (text[i] === ")") depth--;
                      if (text[i] === "," && depth === 0) { parts.push(text.slice(start, i)); start = i + 1; }
                    }
                    return [...parts, text.slice(start)];
                  };
                  const matches = (expression) => {
                    if (expression.startsWith("and(")) return split(expression.slice(4, -1)).every(matches);
                    const [column, operator, ...rest] = expression.split(".");
                    assert.equal(operator, "eq");
                    return row[column] === rest.join(".");
                  };
                  return split(key).some(matches);
                }
                throw new Error(`Unhandled operator ${operation}`);
              });
            }
            rows.sort((a, b) => {
              for (const [key, ascending] of query.orders) {
                if (a[key] !== b[key]) return (a[key] < b[key] ? -1 : 1) * (ascending ? 1 : -1);
              }
              return 0;
            });
            rows = rows.slice(query.from, query.to + 1);
            if (query.update) rows.forEach((row) => Object.assign(row, query.update));
            if (query.delete) {
              const deletedIds = new Set(rows.map((row) => row.id));
              tables[table] = (tables[table] ?? []).filter((row) => !deletedIds.has(row.id));
            }
            if (query.fields !== "*") {
              rows = rows.map((row) => Object.fromEntries(query.fields.split(",").map((key) => [key.trim(), row[key.trim()]])));
            }
            return { data: query.single ? rows[0] ?? null : rows, error: null };
          }).then(resolve, reject);
        },
      };
      return builder;
    },
  };
}

function fixture(size = 15) {
  const year = new Date().getFullYear();
  const dbCard = (id, index, overrides = {}) => ({
    id, user_id: `user-${id}`, sex: "female", birth_year: year - 27,
    name: `테스트 ${id}`, height_cm: 170, job: "직장인", region: "서울 강남구",
    intro_text: "한글 소개", strengths_text: "성실함", preferred_partner_text: "서로 존중하는 사람",
    smoking: "non_smoker", workout_frequency: "3_4", status: "approved",
    created_at: "2026-01-01T00:00:00Z", recommendation_refresh_used_at: null,
    priority_boost_expires_at: null, phone: `+8210${String(index).padStart(8, "0")}`,
    photo_paths: [`user-${id}/photo.webp`], ...overrides,
  });
  const rows = [dbCard("source", 1, { sex: "male", birth_year: year - 29 }),
    ...Array.from({ length: size }, (_, i) => dbCard(`c${i}`, i + 2))];
  return {
    dating_1on1_cards: rows,
    profiles: rows.map((row) => ({ user_id: row.user_id, phone_e164: row.phone, is_banned: false })),
    dating_1on1_match_proposals: [],
  };
}

async function runApi(tables, { intercept, signedIn = true, atTime, noticeEnabled = true } = {}) {
  const db = mockDatabase(tables, intercept);
  const apiLoad = createLoader({
    "@/lib/supabase/server": { createAdminClient: () => db },
    "@/lib/supabase/request": { getRequestAuthContext: async () => ({ user: signedIn ? { id: "user-source" } : null }) },
    ...(noticeEnabled ? {} : { '@/lib/dating-1on1-new-candidate-notice': { getOneOnOneNewCandidateNotice: () => null } }),
  }, atTime);
  const { GET } = apiLoad("@/app/api/dating/1on1/recommendations/my/route");
  const response = await GET(new Request("http://localhost/api/dating/1on1/recommendations/my"));
  const body = await response.json();
  if (response.ok) assert.equal(apiLoad("@/lib/dating-1on1-refresh-response").isOneOnOneRecommendationPayload(body), true,
    'Actual API output remains compatible with the client response guard');
  return { response, body, calls: db.calls };
}

test('starter: new 1:1 profiles preview local fit, recent replies and a new profile without changing the delivered page', async () => {
  const tables = fixture(7);
  const [own, closest, ...others] = tables.dating_1on1_cards;
  for (const c of others) c.region = '서울 마포구';
  const recent = new Date(now - day).toISOString();
  const [active, responder, fresh, hidden] = others;
  tables.profiles.find(p => p.user_id === active.user_id).last_meaningful_activity_at = recent;
  fresh.created_at = recent;
  hidden.created_at = recent;
  hideCandidate(tables, hidden);
  tables.dating_1on1_match_proposals = [pair({
    source_user_id: 'someone-else', source_card_id: 'other-card', source_selected_at: recent,
    candidate_user_id: responder.user_id, candidate_card_id: responder.id, candidate_responded_at: recent, state: 'candidate_rejected',
  })];
  const established = await runApi(tables, { atTime: now });
  assert.equal(established.body.items[0].starter_candidate_ids, undefined);
  own.created_at = recent;
  const snapshot = structuredClone(tables);
  const current = await runApi(tables, { atTime: now });
  const [group] = current.body.items;
  const { starter_candidate_ids: hints, ...rest } = group;
  const expected = [closest.id, responder.id, fresh.id];
  const delivered = ids([...group.recommendations, ...group.admin_recommendations]);
  assert.deepEqual(hints, delivered.filter(id => expected.includes(id)), 'never label slots by reason');
  assert.deepEqual(new Set(hints), new Set(expected));
  assert.deepEqual(rest, established.body.items[0], 'full order, tickets, favorite cards and quota stay intact');
  assert.deepEqual(current.calls, established.calls, 'no additional activity or profile queries');
  assert.deepEqual(tables, snapshot);
  assert.doesNotMatch(JSON.stringify(current.body), /last_active_at|last_meaningful_activity_at|candidate_responded_at|candidate_rejected|recentResponders/);
});

test('starter: missing signals, overlapping slots and invalid or future registrations fall back to delivered profiles', () => {
  const { selectOneOnOneStarterIds: select, isRecentStarterDate: recent } = load('@/lib/dating-1on1-starter-server');
  const empty = new Set();
  const rows = [card('a'), card('b'), card('c'), card('d', { created_at: new Date(now + 1).toISOString() })];
  assert.equal(recent('invalid', now), false);
  assert.equal(recent(new Date(now - 7 * day).toISOString(), now), true);
  assert.equal(recent(new Date(now - 7 * day - 1).toISOString(), now), false);
  assert.deepEqual(select(source, rows, now, empty, empty), ['a', 'b', 'c']);
  const active = new Set(['user-d']);
  assert.deepEqual(select(source, rows, now, active, empty), ['a', 'b', 'd']);
  rows[3].created_at = new Date(now).toISOString();
  assert.deepEqual(select(source, rows, now, active, active), ['a', 'b', 'd']);
  assert.deepEqual(select(source, [rows[0], rows[0], ...rows], now, active, active), ['a', 'b', 'd']);
  assert.deepEqual(select(source, [], now, empty, empty), []);
});

test('starter: stale or malformed hints never restore hidden cards, duplicate members or include saved-only cards', () => {
  const { getOneOnOneStarterGroups: preview } = load('@/lib/dating-1on1-starter');
  const group = { source_card_id: 'source', recommendations: [card('a'), card('b'), card('c'), card('d')],
    admin_recommendations: [card('new-d', { user_id: 'user-d' }), card('e')], favorite_candidates: [card('saved')],
    hidden_candidate_ids: ['b'], starter_candidate_ids: ['b', 'd', 'new-d', 'e', 'saved', 'missing'] };
  const before = structuredClone(group);
  const [short] = preview([group]);
  assert.deepEqual(ids(short.recommendations), ['a', 'd']);
  assert.deepEqual(ids(short.admin_recommendations), ['e']);
  assert.deepEqual(group, before);
  assert.deepEqual(ids(preview([{ ...group, starter_candidate_ids: 'bad' }])[0].recommendations), ['a', 'c', 'd']);
});

for (const mode of ['daily', 'saved', 'legacy']) for (const historyMode of ['overlap', 'disjoint', 'missing']) test(`personal repeat notice and newcomer arrival through actual API: ${mode}/${historyMode}`, async () => {
  const tables = fixture(13);
  const initialAt = now - 3600000;
  const own = tables.dating_1on1_cards[0];
  const candidates = tables.dating_1on1_cards.slice(1);
  const saved = { user_id: own.user_id, source_card_id: own.id, refreshed_at: new Date(initialAt).toISOString(),
    source_profile_key: load('@/lib/dating-1on1-recommendation-page-store').recommendationSourceKey(own),
    main_candidate_ids: ids(candidates.slice(0, 10)), extra_candidate_ids: ids(candidates.slice(10)) };
  tables.dating_1on1_recommendation_page_history = [
    { ...saved, refreshed_at: new Date(now - 2 * day).toISOString() },
    { ...saved, refreshed_at: new Date(mode === 'daily' ? now - day : initialAt).toISOString() },
  ];
  if (historyMode === 'disjoint') tables.dating_1on1_recommendation_page_history[0] = {
    ...tables.dating_1on1_recommendation_page_history[0], main_candidate_ids: ['earlier-other-person'], extra_candidate_ids: [] };
  if (historyMode === 'missing') tables.dating_1on1_recommendation_page_history = [];
  tables.dating_1on1_candidate_impressions = candidates.map(c => ({ viewer_user_id: own.user_id,
    candidate_user_id: c.user_id, first_seen_at: new Date(now - day).toISOString() }));
  if (mode !== 'daily') {
    own.recommendation_refresh_used_at = saved.refreshed_at;
    tables.dating_1on1_recommendation_refresh_events = [{ card_id: own.id, refreshed_at: saved.refreshed_at }];
  }
  if (mode === 'saved') tables.dating_1on1_recommendation_pages = [saved];
  const before = await runApi(tables, { atTime: now });
  assert.equal(before.response.status, 200);
  assert.deepEqual(before.body.items[0].new_candidate_notice, { state: 'waiting', new_candidate_count: 0 });
  const fresh = { ...candidates[0], id: 'new-registration', user_id: 'new-user', phone: '+821099990000',
    created_at: new Date(now + 500).toISOString() };
  tables.dating_1on1_cards.push(fresh);
  tables.profiles.push({ user_id: fresh.user_id, phone_e164: fresh.phone, is_banned: false });
  const snapshot = structuredClone(tables);
  const after = await runApi(tables, { atTime: now + 1000 });
  assert.equal(after.response.status, 200);
  const group = after.body.items[0];
  assert.equal(group.recommendations[0].id, fresh.id, 'registration arrives first without pressing refresh');
  assert.deepEqual(group.new_candidate_notice, { state: 'updated', new_candidate_count: 1 });
  assert.equal(group.refresh_remaining, before.body.items[0].refresh_remaining);
  assert.equal(group.refresh_used_at, before.body.items[0].refresh_used_at);
  assert.equal(group.recommendations.length, 10);
  assert.equal(new Set(ids(allCandidates(after.body))).size, allCandidates(after.body).length);
  assert.deepEqual(tables, snapshot, 'GET does not write quota, pages, payment or matches');
  assert.ok(after.calls.every(q => !q.insert && !q.update && !q.delete));
  assert.ok(after.calls.filter(q => q.table === 'dating_1on1_recommendation_page_history').every(q => q.filters.some(f => f[0] === 'eq' && f[1] === 'user_id' && f[2] === own.user_id)));
  const withoutNotice = await runApi(tables, { atTime: now + 1000, noticeEnabled: false });
  const omitNotice = body => ({ ...body, items: body.items.map(({ new_candidate_notice, ...item }) => { void new_candidate_notice; return item; }) });
  assert.deepEqual(omitNotice(after.body), omitNotice(withoutNotice.body), 'notice changes no recommendation order, quota, favorites, photos, or refresh eligibility');
  assert.deepEqual(after.calls, withoutNotice.calls, 'notice adds no DB queries or writes');
  tables.dating_1on1_candidate_impressions.push({ viewer_user_id: own.user_id,
    candidate_user_id: fresh.user_id, first_seen_at: new Date(now + 1001).toISOString() });
  for (let step = 0; step < 5; step++) {
    const again = await runApi(tables, { atTime: now + 1002 + step });
    assert.deepEqual(ids(allCandidates(again.body)), ids(allCandidates(after.body)), 'acknowledgements and reloads do not cycle candidates');
    assert.equal(again.body.items[0].refresh_remaining, group.refresh_remaining);
    assert.deepEqual(again.body.items[0].new_candidate_notice, group.new_candidate_notice);
  }
});

test('daily newcomer promotion keeps hidden slots and all safety exclusions', async () => {
  const tables = fixture(30);
  const before = (await runApi(tables, { atTime: now })).body.items[0];
  const hidden = before.recommendations.at(-1);
  hideCandidate(tables, hidden);
  const fresh = { ...tables.dating_1on1_cards[1], id: 'safe-new', user_id: 'safe-user', phone: '+821099990000', created_at: new Date(now + 1).toISOString() };
  for (const [index, kind] of ['safe', 'blocked', 'banned', 'pending', 'underage'].entries()) {
    const c = { ...fresh, id: `${kind}-new`, user_id: `${kind}-user`, phone: `+82109999000${index}` };
    if (kind === 'underage') c.birth_year = 2020;
    tables.dating_1on1_cards.push(c);
    tables.profiles.push({ user_id: c.user_id, phone_e164: c.phone, is_banned: kind === 'banned' });
    if (kind === 'blocked') tables.dating_user_blocks = [{ blocker_user_id: 'user-source', blocked_user_id: c.user_id }];
    if (kind === 'pending') tables.dating_1on1_match_proposals.push(pair({ candidate_card_id: c.id, candidate_user_id: c.user_id, state: 'source_selected' }));
  }
  const snapshot = structuredClone(tables);
  const after = await runApi(tables, { atTime: now + 100 });
  assert.equal(after.response.status, 200);
  const group = after.body.items[0];
  assert.equal(group.recommendations[0].id, fresh.id);
  assert.equal(group.recommendations.length, 9, 'new arrivals cannot fill a manually hidden slot');
  assert.ok(allCandidates(after.body).every(c => ![hidden.id, 'blocked-new', 'banned-new', 'pending-new', 'underage-new'].includes(c.id)));
  assert.equal(group.new_candidate_notice, null, 'no history is not evidence of repeated candidates');
  assert.deepEqual(tables, snapshot);
});

async function runRefresh(tables, { intercept, signedIn = true, atTime = now, sourceId = 'source', rpc, legacyClient = false, expansionEnabled = false, ageRange } = {}) {
  const db = mockDatabase(tables, intercept), rpcCalls = [];
  db.rpc = async (name, args) => {
    const commitPage = ['commit_dating_1on1_recommendation_page', 'commit_dating_1on1_recommendation_page_guarded'].includes(name);
    assert.ok(commitPage || ['consume_dating_1on1_recommendation_refresh_checked', 'rotate_dating_1on1_recommendations_without_charge'].includes(name));
    rpcCalls.push(args);
    if (rpc) return rpc(args, name);
    const repeatOnly = name === 'rotate_dating_1on1_recommendations_without_charge' || args.p_repeat_only === true;
    const source = tables.dating_1on1_cards.find(row => row.id === args.p_card_id);
    assert.equal(source.recommendation_refresh_used_at, args.p_expected_refresh_at);
    // PostgreSQL serializes timestamptz differently from JavaScript's ISO string.
    const stamp = args.p_refresh_at.replace('Z', '+00:00');
    source.recommendation_refresh_used_at = stamp;
    tables.dating_1on1_recommendation_refresh_events ??= [];
    tables.dating_1on1_recommendation_refresh_events.push({ card_id: args.p_card_id, user_id: args.p_user_id, refreshed_at: stamp,
      ...(repeatOnly ? { quota_refunded_at: stamp, rotation_only: true } : {}) });
    if (commitPage) {
      if (tables.dating_1on1_recommendation_page_history) {
        const history = tables.dating_1on1_recommendation_page_history;
        const old = tables.dating_1on1_recommendation_pages?.[0];
        if (old && !history.some(r => r.refreshed_at === old.refreshed_at)) history.push(structuredClone(old));
        history.push({ user_id: args.p_user_id, refreshed_at: stamp,
          main_candidate_ids: args.p_main_candidate_ids, extra_candidate_ids: args.p_extra_candidate_ids });
      }
      tables.dating_1on1_recommendation_pages = [{ user_id: args.p_user_id, source_card_id: args.p_card_id,
        refreshed_at: stamp, source_profile_key: args.p_source_profile_key,
        main_candidate_ids: args.p_main_candidate_ids, extra_candidate_ids: args.p_extra_candidate_ids }];
    }
    return { data: [{ allowed: true, reason: repeatOnly ? 'rotated' : 'consumed', used_count: repeatOnly ? 0 : 1,
      remaining_count: args.p_limit - (repeatOnly ? 0 : 1), refreshed_at: stamp, next_refresh_at: null }], error: null };
  };
  const apiLoad = createLoader({
    '@/lib/supabase/server': { createAdminClient: () => db },
    '@/lib/supabase/request': { getRequestAuthContext: async () => ({ user: signedIn ? { id: 'user-source' } : null }) },
    '@/lib/request-origin': { ensureAllowedMutationOrigin: () => null },
    '@/lib/dating-1on1-expansion': { ...load('@/lib/dating-1on1-expansion'), isExpansionEnabled: () => expansionEnabled },
  }, atTime);
  const response = await apiLoad('@/app/api/dating/1on1/recommendations/refresh/route').POST(new Request('http://localhost/api/dating/1on1/recommendations/refresh', {
    method: 'POST', body: JSON.stringify({ source_card_id: sourceId, refresh_contract: legacyClient ? undefined : 2,
      age_range: ageRange, changed_candidate_count: 999, refresh_limit: 99 }),
  }));
  return { response, body: await response.json(), calls: db.calls, rpcCalls };
}

function filteredPageFixture(size = 48) {
  const tables = fixture(size);
  tables.dating_1on1_recommendation_pages = [];
  tables.dating_1on1_recommendation_page_history = [];
  tables.dating_1on1_single_candidate_swaps = [];
  const [own, blocked, rejected, wanted] = tables.dating_1on1_cards;
  own.birth_year = 1997;
  for (const c of tables.dating_1on1_cards.slice(1)) c.birth_year = 1999;
  // Intentionally outside the default preference for a 30-year-old source.
  for (const c of [blocked, rejected, wanted]) c.birth_year = 1991;
  tables.dating_user_blocks = [{ blocker_user_id: blocked.user_id, blocked_user_id: own.user_id }];
  tables.dating_1on1_match_proposals = [pair({ candidate_card_id: rejected.id, candidate_user_id: rejected.user_id, state: 'candidate_rejected' })];
  return { tables, wanted };
}

test('age_range: malformed bounds abort both POSTs before planning or committing anything', async () => {
  const { tables } = filteredPageFixture();
  const f = singleFixture();
  const [group] = (await singleReaders(f).get()).body.items;
  const request = payloadForSingle(group, group.single_refresh_candidate_ids[0]);
  const reader = singleReaders(f);
  for (const ageRange of [null, [], { min: 30, max: 29 }, { min: null, max: null }, { min: '19', max: 23 },
    { min: 18, max: 30 }, { min: 30.5, max: null }, { min: null, max: 121 }, { min: 28 }]) {
    const full = await runRefresh(tables, { ageRange });
    const single = await reader.replace({ ...request, age_range: ageRange });
    for (const result of [full, single]) {
      assert.equal(result.response.status, 400, JSON.stringify(ageRange));
      assert.equal(result.calls.length, 0);
      assert.equal(result.rpcCalls.length, 0);
    }
  }
});

test('age_range: blocked and rejected profiles cannot justify a paid refresh of out-of-range people', async () => {
  const { tables, wanted } = filteredPageFixture();
  wanted.birth_year = 1999;
  const snapshot = structuredClone(tables);
  const before = await runApi(tables, { atTime: now - 1 });
  const result = await runRefresh(tables, { ageRange: { min: 36, max: null } });
  assert.equal(result.response.status, 200);
  assert.equal(result.body.age_range_unchanged, true);
  assert.equal(result.body.refresh_consumed, false);
  assert.equal(result.body.changed_candidate_count, 0);
  assert.equal(result.body.refresh_remaining, before.body.items[0].refresh_remaining);
  assert.equal(result.rpcCalls.length, 0);
  assert.ok(noWrites(result.calls));
  assert.deepEqual(tables, snapshot);
  const after = await runApi(tables, { atTime: now + 1 });
  assert.deepEqual(ids(allCandidates(after.body)), ids(allCandidates(before.body)));
  const control = await runRefresh(structuredClone(tables));
  assert.equal(control.body.refresh_consumed, true, 'there were fresh candidates outside the range');
});

for (const allSeen of [false, true]) test(`age_range: a visible repeat cannot buy a new page or spend quota (allSeen=${allSeen})`, async () => {
  // Two off-page candidates: the only visible one is a revisit, and the other
  // is either new (veto the paid page) or also a revisit (free rotation).
  const { tables, wanted } = filteredPageFixture(17);
  tables.dating_1on1_candidate_impressions = (allSeen ? tables.dating_1on1_cards.slice(1) : [wanted]).map(c => ({
    viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now - day).toISOString(),
  }));
  const before = await runApi(tables, { atTime: now - 1 });
  assert.ok(!ids(allCandidates(before.body)).includes(wanted.id));
  const control = await runRefresh(structuredClone(tables));
  assert.equal(control.body.refresh_consumed, !allSeen);
  assert.ok(control.rpcCalls[0].p_main_candidate_ids.includes(wanted.id));
  const snapshot = structuredClone(tables);
  const result = await runRefresh(tables, { ageRange: { min: 36, max: null } });
  assert.equal(result.response.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.refresh_consumed, false);
  assert.equal(result.body.changed_candidate_count, 0);
  assert.equal(result.body.refresh_remaining, before.body.items[0].refresh_remaining);
  assert.equal(result.rpcCalls.length, allSeen ? 1 : 0);
  if (allSeen) {
    assert.equal(result.rpcCalls[0].p_repeat_only, true);
    assert.equal(result.body.rotated_candidate_count, 1);
  } else {
    assert.equal(result.body.age_range_unchanged, true);
    assert.deepEqual(tables, snapshot);
  }
});

test('age_range: only newly visible members count on paid refresh and remain visible on the next GET', async () => {
  const { tables, wanted } = filteredPageFixture();
  const before = await runApi(tables, { atTime: now - 1 });
  assert.ok(!ids(allCandidates(before.body)).includes(wanted.id));
  const refresh = await runRefresh(tables, { ageRange: { min: 36, max: 36 } });
  assert.equal(refresh.response.status, 200, JSON.stringify(refresh.body));
  assert.equal(refresh.body.changed_candidate_count, 1);
  assert.equal(refresh.body.rotated_candidate_count, 1);
  assert.equal(refresh.body.refresh_consumed, true);
  assert.equal(refresh.body.refresh_remaining, before.body.items[0].refresh_remaining - 1);
  assert.equal(refresh.rpcCalls.length, 1);
  assert.equal(refresh.rpcCalls[0].p_expected_single_swap_count, 0);
  assert.equal(tables.dating_1on1_recommendation_refresh_events.length, 1);
  assert.equal(tables.dating_1on1_recommendation_page_history.length, 1);
  assert.ok(tables.dating_1on1_recommendation_pages[0].main_candidate_ids.includes(wanted.id));
  const after = await runApi(tables, { atTime: now + 1 });
  const delivered = allCandidates(after.body);
  assert.deepEqual(ids(delivered.filter(c => c.age === 36)), [wanted.id]);
  assert.ok(delivered.filter(c => !ids(allCandidates(before.body)).includes(c.id)).length > 1);
  assert.equal(after.body.items[0].refresh_remaining, refresh.body.refresh_remaining);
});

test('history-aware real API rotates 30 times, preserves photos and rejects unavailable pairs without charging repeats', async () => {
  const tables = fixture(80);
  tables.dating_1on1_recommendation_pages = [];
  tables.dating_1on1_recommendation_page_history = [];
  tables.dating_1on1_candidate_impressions = tables.dating_1on1_cards.slice(1).map(c => ({
    viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now - 1000).toISOString(),
  }));
  tables.dating_1on1_match_proposals = tables.dating_1on1_cards.slice(1).map((c, i) => pair({
    id: `pair-v2-${i}`, candidate_card_id: c.id, candidate_user_id: c.user_id,
    state: i === 0 ? 'candidate_rejected' : i === 1 ? 'source_selected' : i === 2 ? 'source_declined' : 'source_skipped',
    updated_at: new Date(now - 1000).toISOString(),
  }));
  tables.dating_user_blocks = [{ blocker_user_id: 'user-source', blocked_user_id: 'user-c3' }];
  tables.profiles.find(p => p.user_id === 'user-c4').is_banned = true;
  const pairBefore = structuredClone(tables.dating_1on1_match_proposals), ever = new Set();
  let previous = allCandidates((await runApi(tables, { atTime: now - 1 })).body);
  for (let i = 0; i < 30; i++) {
    const at = now + i * 60000;
    const result = await runRefresh(tables, { atTime: at });
    assert.equal(result.response.status, 200);
    assert.equal(result.body.refresh_consumed, false);
    const read = await runApi(tables, { atTime: at + 1 });
    const next = allCandidates(read.body);
    assert.equal(next.length, 13); assert.equal(read.body.items[0].refresh_remaining, 1);
    assert.ok(next.every(c => !['c0', 'c1', 'c2', 'c3', 'c4'].includes(c.id)));
    assert.ok(next.every(c => c.photo_signed_urls.length > 0));
    assert.equal(next.filter(c => ids(previous).includes(c.id)).length, 0);
    next.forEach(c => ever.add(c.id));
    if (i === 6) assert.equal(ever.size, 75, 'every eligible local reached, not a repeated 20-person subset');
    assert.deepEqual(ids(allCandidates((await runApi(tables, { atTime: at + 2 })).body)), ids(next));
    previous = next;
  }
  assert.deepEqual(tables.dating_1on1_match_proposals, pairBefore);
});

for (const alreadySeen of [false, true]) test(`regional adjacent ages through actual refresh/read APIs preserve quota, safety and photos: seen=${alreadySeen}`, async () => {
  const tables = fixture(100);
  tables.dating_1on1_recommendation_pages = [];
  tables.dating_1on1_recommendation_page_history = [];
  const own = tables.dating_1on1_cards[0], candidates = tables.dating_1on1_cards.slice(1);
  candidates.forEach((c, i) => {
    if (i >= 13 && i < 63) { c.region = '대전 서구'; c.birth_year = own.birth_year - 2; }
    if (i >= 63) c.region = '부산';
  });
  tables.profiles.find(p => p.user_id === 'user-c13').is_banned = true;
  tables.dating_user_blocks = [{ blocker_user_id: 'user-c14', blocked_user_id: own.user_id }];
  tables.dating_1on1_match_proposals = [
    pair({ id: 'rejected', candidate_card_id: 'c15', candidate_user_id: 'user-c15', state: 'candidate_rejected' }),
    pair({ id: 'mutual', candidate_card_id: 'c16', candidate_user_id: 'user-c16', state: 'mutual_accepted' }),
  ];
  candidates[17].birth_year = 2012;
  candidates[18].status = 'withdrawn';
  const seen = new Set((alreadySeen ? candidates : candidates.slice(0, 13)).map(c => c.user_id));
  tables.dating_1on1_candidate_impressions = [...seen].map(candidate_user_id => ({
    viewer_user_id: own.user_id, candidate_user_id, first_seen_at: new Date(now - day).toISOString(),
  }));
  const matchesBefore = structuredClone(tables.dating_1on1_match_proposals);
  const observedRegional = new Set();
  for (let round = 0; round < 3; round++) {
    const at = now + round * (day + 31000);
    const before = (await runApi(tables, { atTime: at - 1 })).body.items[0];
    const result = await runRefresh(tables, { atTime: at });
    assert.equal(result.response.status, 200);
    const read = await runApi(tables, { atTime: at + 1 });
    const after = read.body.items[0], page = [...after.recommendations, ...after.admin_recommendations];
    assert.equal(page.length, 13);
    assert.equal(new Set(ids(page)).size, 13);
    const adjacentRegionalCount = after.recommendations.filter(c => c.region === '대전 서구').length;
    // With a persistent page, an off-page local preferred-age group may fill
    // the next page. Do not require adjacent-age regional slots by assuming
    // that the old daily local page has silently replaced the saved page.
    assert.ok(adjacentRegionalCount <= 5);
    assert.ok(after.recommendations.filter(c => ['서울 강남구', '대전 서구'].includes(c.region)).length >= 5);
    assert.ok(page.filter(c => ids([...before.recommendations, ...before.admin_recommendations]).includes(c.id)).length < page.length / 2,
      'the regional age-balance fallback must still change the majority of the visible page');
    assert.ok(page.filter(c => rules.isCandidateInSourceAgeRange({ ...source, age: 30 }, c)).length >= 8);
    assert.ok(page.every(c => !['c13', 'c14', 'c15', 'c16', 'c17', 'c18'].includes(c.id)));
    assert.ok(page.every(c => c.photo_signed_urls.length > 0 && !Object.hasOwn(c, 'phone')));
    const newlySeen = page.filter(c => !seen.has(c.user_id));
    assert.equal(result.body.changed_candidate_count, newlySeen.length);
    assert.equal(result.body.refresh_consumed, newlySeen.length > 0);
    assert.equal(after.refresh_remaining, before.refresh_remaining - (newlySeen.length ? 1 : 0));
    assert.ok(read.calls.every(q => !q.insert && !q.update && !q.delete));
    after.recommendations.filter(c => c.region === '대전 서구').forEach(c => observedRegional.add(c.id));
    for (const c of newlySeen) {
      seen.add(c.user_id);
      tables.dating_1on1_candidate_impressions.push({ viewer_user_id: own.user_id, candidate_user_id: c.user_id,
        first_seen_at: new Date(at + 2).toISOString() });
    }
    assert.deepEqual(ids(allCandidates((await runApi(tables, { atTime: at + 3 })).body)), ids(page));
  }
  assert.equal(observedRegional.size, alreadySeen ? 10 : 15,
    'three daily refreshes include distinct regional groups; seen pools may also revisit off-page preferred-age locals');
  assert.deepEqual(tables.dating_1on1_match_proposals, matchesBefore);
});

test('history read failure stops a new refresh before any quota RPC or photo response', async () => {
  const tables = fixture(40);
  tables.dating_1on1_recommendation_pages = [];
  const before = structuredClone(tables);
  const result = await runRefresh(tables, { intercept: q => q.table === 'dating_1on1_recommendation_page_history'
    ? { data: null, error: { code: '57014', message: 'timeout' } } : null });
  assert.equal(result.response.status, 503);
  assert.equal(result.rpcCalls.length, 0); assert.deepEqual(tables, before);
});
test('committed page history prevents recharging when browser impressions never arrived', async () => {
  const tables = fixture(40);
  tables.dating_1on1_recommendation_pages = [];
  tables.dating_1on1_candidate_impressions = [];
  const candidates = tables.dating_1on1_cards.slice(1);
  tables.dating_1on1_recommendation_page_history = Array.from({ length: 4 }, (_, i) => ({
    user_id: 'user-source', refreshed_at: new Date(now - (i + 1) * 60000).toISOString(),
    main_candidate_ids: candidates.slice(i * 10, i * 10 + 10).map(c => c.id), extra_candidate_ids: [],
  }));
  const result = await runRefresh(tables);
  assert.equal(result.response.status, 200);
  assert.equal(result.body.refresh_consumed, false);
  assert.equal(result.body.refresh_remaining, 1);
  assert.ok(result.body.rotated_candidate_count > 0);
});

for (const size of [0, 1, 3, 10, 11, 12, 13]) test('checked refresh with ' + size + ' eligible people never charges just for reordering', async () => {
  const tables = fixture(size), before = structuredClone(tables);
  const result = await runRefresh(tables);
  assert.equal(result.response.status, 200); assert.equal(result.body.refresh_consumed, false);
  assert.equal(result.body.changed_candidate_count, 0); assert.equal(result.body.refresh_remaining, 1);
  assert.equal(result.rpcCalls.length, 0); assert.deepEqual(tables, before);
  assert.ok(result.calls.every(call => !call.insert && !call.update && !call.delete));
});

test('refresh cannot charge for a different page made entirely of previously observed people', async () => {
  const tables = fixture(50);
  tables.dating_1on1_candidate_impressions = tables.dating_1on1_cards.slice(1).map(c => ({
    viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now - 3600000).toISOString(),
  }));
  const before = await runApi(tables, { atTime: now });
  const result = await runRefresh(tables);
  assert.equal(result.response.status, 200);
  assert.equal(result.body.refresh_consumed, false);
  assert.equal(result.body.changed_candidate_count, 0);
  assert.equal(result.rpcCalls.length, 1);
  assert.ok(result.body.rotated_candidate_count > 0);
  const after = await runApi(tables, { atTime: now + 1 });
  assert.ok(allCandidates(after.body).some(c => !allCandidates(before.body).some(old => old.id === c.id)));
  assert.equal(after.body.items[0].refresh_remaining, 1);
  assert.ok(tables.dating_1on1_recommendation_refresh_events.every(e => e.rotation_only && e.quota_refunded_at));
});

test('manual refresh continues to unseen broader candidates before repeating previously observed nearby candidates', async () => {
  const tables = fixture(60);
  const sourceYear = tables.dating_1on1_cards[0].birth_year;
  for (const [i,c] of tables.dating_1on1_cards.slice(1).entries()) {
    if (i >= 20) c.birth_year = sourceYear - (i < 35 ? 8 : i < 50 ? 12 : 25);
  }
  tables.dating_1on1_candidate_impressions = tables.dating_1on1_cards.slice(1, 21).map(c => ({
    viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now - 3600000).toISOString(),
  }));
  const before = (await runApi(tables, { atTime: now })).body;
  assert.ok(before.items[0].recommendations.every(c => c.birth_year > sourceYear - 8), 'ordinary GET stays nearby/age-first');
  const result = await runRefresh(tables);
  assert.equal(result.response.status, 200); assert.equal(result.body.refresh_consumed, true);
  assert.equal(result.body.changed_candidate_count, 10);
  const after = (await runApi(tables, { atTime: now + 1 })).body;
  assert.ok(after.items[0].recommendations.every(c => c.birth_year === sourceYear - 8), 'choose the smallest available age gap before 12/25-year gaps');
  assert.ok(after.items[0].recommendations.every(c => c.photo_signed_urls.length > 0));
  const seenIds = new Set(tables.dating_1on1_candidate_impressions.map(r => r.candidate_user_id));
  assert.ok(after.items[0].recommendations.every(c => !seenIds.has(c.user_id)));
  tables.dating_1on1_candidate_impressions.push(...after.items[0].recommendations.map(c => ({
    viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now + 2).toISOString(),
  })));
  assert.deepEqual(ids((await runApi(tables, { atTime: now + 3 })).body.items[0].recommendations), ids(after.items[0].recommendations));
});

test('broader fallback keeps age compatibility while widening distance, then relaxes age gradually', () => {
  const helpers = createLoader({ '@/lib/region-distance': {
    getRegionDistanceMeta: (_source, region) => ({ distanceKm: region === 'unknown' ? null : Number(region) }),
  } })('@/lib/dating-1on1-recommendations');
  const locals = Array.from({ length: 13 }, (_, i) => card('viewed-' + i, { region: '10' }));
  const near = Array.from({ length: 6 }, (_, i) => card('near-broad-' + i, { region: '40', age: 38 }));
  const next = Array.from({ length: 10 }, (_, i) => card('next-broad-' + i, { region: '90', age: 39 }));
  const far = Array.from({ length: 20 }, (_, i) => card('far-age-' + i, { region: '300' }));
  const unknown = card('unknown-broad', { region: 'unknown' });
  const sorted = helpers.sortCandidatesForSource(source, [...locals, ...near, ...next, ...far, unknown], 'broader', now);
  const result = helpers.takeObservedRecommendations(source, sorted, 10, new Set(ids(locals)), new Set(ids(locals)), new Set(), now, true);
  assert.equal(result.length, 10);
  assert.ok(result.every(c => c.id.startsWith('far-age-')), 'age-compatible wider candidates precede nearby 8/9-year gaps');
  const allSeen = new Set(ids([...locals, ...far]));
  const widened = helpers.takeObservedRecommendations(source, sorted, 10, allSeen, new Set(ids(result)), new Set(), now, true);
  assert.deepEqual(new Set(ids(widened.slice(0, 6))), new Set(ids(near)));
  assert.ok(widened.slice(6).every(c => c.id.startsWith('next-broad-')));
});

test('age-compatible wider candidates still expand through distance bands for both source sexes', () => {
  const helpers = createLoader({ '@/lib/region-distance': {
    getRegionDistanceMeta: (_source, region) => ({ distanceKm: region === 'unknown' ? null : Number(region) }),
  } })('@/lib/dating-1on1-recommendations');
  for (const sex of ['male', 'female']) {
    const src = { ...source, sex };
    const age = sex === 'male' ? 28 : 32;
    const seen = Array.from({ length: 13 }, (_, i) => card('seen-' + i, { age, region: '10' }));
    const nearWide = Array.from({ length: 6 }, (_, i) => card('wide-first-' + i, { age, region: '200' }));
    const further = Array.from({ length: 10 }, (_, i) => card('wide-next-' + i, { age, region: '300' }));
    const unrelated = Array.from({ length: 10 }, (_, i) => card('wrong-age-' + i, { age: 50, region: '190' }));
    const pool = helpers.sortCandidatesForSource(src, [...unrelated, ...seen, ...further, ...nearWide], 'widen', now);
    const result = helpers.takeObservedRecommendations(src, pool, 10, new Set(ids(seen)), new Set(ids(seen)), new Set(), now, true);
    assert.deepEqual(new Set(ids(result.slice(0, 6))), new Set(ids(nearWide)));
    assert.ok(result.slice(6).every(c => c.id.startsWith('wide-next-')));
  }
});

test('a sparse broader pool with no preferred tier still ranks age before distance without dropping candidates', () => {
  const helpers = createLoader({ '@/lib/region-distance': {
    getRegionDistanceMeta: (_source, region) => ({ distanceKm: region === 'unknown' ? null : Number(region) }),
  } })('@/lib/dating-1on1-recommendations');
  const pool = [card('gap-8-far', { age: 38, region: '300' }), card('gap-8-nearer', { age: 38, region: '100' }),
    card('gap-20-close', { age: 50, region: '10' }), card('unknown-fit', { region: 'unknown' })];
  const sorted = helpers.sortCandidatesForSource(source, pool, 'scarce', now);
  const result = helpers.takeObservedRecommendations(source, sorted, 10, new Set(['earlier']), new Set(), new Set(), now, true);
  assert.deepEqual(ids(result), ['gap-8-nearer', 'gap-8-far', 'gap-20-close', 'unknown-fit']);
  // The all-seen, no-charge rotation must use the same age-aware ordering.
  const repeated = helpers.takeObservedRecommendations(source, sorted, 10, new Set(ids(pool)), new Set(), new Set(), now, true);
  assert.deepEqual(ids(repeated), ids(result));
});

test('API refresh prioritizes age-compatible wider candidates and persists the same list on subsequent GET', async () => {
  const tables = fixture(60);
  const sourceYear = tables.dating_1on1_cards[0].birth_year;
  for (const [i, c] of tables.dating_1on1_cards.slice(1).entries()) {
    if (i >= 20 && i < 40) c.birth_year = sourceYear - 15;
    if (i >= 40) c.region = '부산';
  }
  tables.dating_1on1_candidate_impressions = tables.dating_1on1_cards.slice(1, 21).map(c => ({
    viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now - 3600000).toISOString(),
  }));
  const result = await runRefresh(tables);
  assert.equal(result.response.status, 200);
  assert.equal(result.body.refresh_consumed, true);
  assert.equal(result.rpcCalls.length, 1);
  const after = (await runApi(tables, { atTime: now + 1 })).body.items[0];
  assert.ok(after.recommendations.every(c => c.region === '부산' && c.birth_year > sourceYear - 15));
  assert.equal(after.recommendation_region_widened, true);
  assert.ok(after.recommendations.every(c => c.photo_signed_urls.length > 0));
  const both = [...after.recommendations, ...after.admin_recommendations];
  assert.equal(new Set(ids(both)).size, both.length);
  tables.dating_1on1_candidate_impressions.push(...both.map(c => ({ viewer_user_id: 'user-source',
    candidate_user_id: c.user_id, first_seen_at: new Date(now + 2).toISOString() })));
  const again = (await runApi(tables, { atTime: now + 3 })).body.items[0];
  assert.deepEqual(ids(again.recommendations), ids(after.recommendations));
  assert.equal(again.refresh_remaining, after.refresh_remaining);
});

test('a new suitable nearby registration returns to the front of a broader-age page without a refresh use', () => {
  const locals = Array.from({ length: 13 }, (_, i) => card('seen-local-' + i));
  const broad = Array.from({ length: 30 }, (_, i) => card('broad-' + i, { age: 38 }));
  const stamps = [new Date(now - 1000).toISOString()];
  const views = locals.map(c => ({ id: c.id, at: now - 2000 }));
  const run = pool => rules.replayRecommendationRefreshes(source, pool, locals.slice(0, 10), stamps, new Set(), 10, now,
    { limit: 3, excludeIds: new Set() }, views);
  const before = run([...locals, ...broad]);
  assert.ok(before.recommendations.every(c => c.id.startsWith('broad-')));
  const fresh = card('fresh-nearby', { created_at: new Date(now - 500).toISOString() });
  const after = run([...locals, ...broad, fresh]);
  assert.equal(after.recommendations[0].id, fresh.id);
  assert.deepEqual(after.seeds, before.seeds);
  assert.equal(new Set(ids([...after.recommendations, ...after.extraRecommendations])).size,
    after.recommendations.length + after.extraRecommendations.length);
});

test('broader unseen candidates never restore blocked, rejected, pending, banned or underage users', async () => {
  const tables = fixture(50);
  for (const c of tables.dating_1on1_cards.slice(21)) c.birth_year = tables.dating_1on1_cards[0].birth_year - 8;
  tables.dating_1on1_candidate_impressions = tables.dating_1on1_cards.slice(1,21).map(c => ({
    viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now - 3600000).toISOString(),
  }));
  tables.dating_user_blocks = [{ blocker_user_id: 'user-c20', blocked_user_id: 'user-source' }];
  tables.dating_1on1_admin_user_blocks = [{ user_a_id: 'user-source', user_b_id: 'user-c21' }];
  tables.dating_1on1_match_proposals = ['source_selected','mutual_accepted','candidate_rejected'].map((state,i) =>
    pair({ id: 'p'+i, state, candidate_card_id: 'c'+(22+i), candidate_user_id: 'user-c'+(22+i) }));
  tables.profiles.find(p => p.user_id === 'user-c25').is_banned = true;
  tables.profiles = tables.profiles.filter(p => p.user_id !== 'user-c26');
  tables.dating_1on1_cards.find(c => c.id === 'c27').birth_year = 2012;
  const snapshot = structuredClone(tables.dating_1on1_match_proposals);
  const result = await runRefresh(tables);
  assert.equal(result.response.status,200); assert.equal(result.body.refresh_consumed,true);
  const candidates = allCandidates((await runApi(tables,{atTime:now+1})).body);
  for (let i=20;i<=27;i++) assert.ok(!candidates.some(c => c.id === 'c'+i));
  assert.deepEqual(tables.dating_1on1_match_proposals, snapshot);
});

test('repeat-only RPC failure or cooldown never retries through the charged function', async () => {
  for (const reason of ['missing-sql','cooldown','stale']) {
    const tables = fixture(50);
    tables.dating_1on1_candidate_impressions = tables.dating_1on1_cards.slice(1).map(c => ({
      viewer_user_id:'user-source', candidate_user_id:c.user_id, first_seen_at:new Date(now-1000).toISOString(),
    }));
    const before = structuredClone(tables);
    const result = await runRefresh(tables,{ rpc: async (_args,name) => {
      assert.equal(name,'rotate_dating_1on1_recommendations_without_charge');
      return reason === 'missing-sql' ? {data:null,error:{code:'PGRST202',message:'not installed'}}
        : {data:[{allowed:false,reason,used_count:0,remaining_count:1,next_refresh_at:null}],error:null};
    }});
    assert.equal(result.rpcCalls.length,1); assert.equal(result.response.status,reason === 'missing-sql'?503:409);
    assert.deepEqual(tables,before);
  }
});

test('API refresh escapes an exhausted nearby pool and produces a stable wider unseen page', async () => {
  const tables = fixture(90);
  for (const c of tables.dating_1on1_cards.slice(21)) c.region = '부산';
  tables.dating_1on1_candidate_impressions = tables.dating_1on1_cards.slice(1, 21).map(c => ({
    viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now - 3600000).toISOString(),
  }));
  const seen = new Set(tables.dating_1on1_candidate_impressions.map(o => o.candidate_user_id));
  const result = await runRefresh(tables);
  assert.equal(result.response.status, 200); assert.equal(result.body.refresh_consumed, true);
  assert.equal(result.rpcCalls.length, 1);
  const first = await runApi(tables, { atTime: now + 1 });
  assert.equal(first.response.status, 200);
  const page = first.body.items[0];
  assert.equal(page.recommendation_region_widened, true);
  assert.equal(page.recommendations.length, 10);
  assert.ok(page.recommendations.every(c => c.region === '부산' && !seen.has(c.user_id)));
  assert.equal(new Set([...page.recommendations, ...page.admin_recommendations].map(c => c.user_id)).size, 13);
  tables.dating_1on1_candidate_impressions.push(...page.recommendations.map(c => ({
    viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now + 2).toISOString(),
  })));
  const after = await runApi(tables, { atTime: now + 1000 });
  assert.deepEqual(ids(after.body.items[0].recommendations), ids(page.recommendations), 'recording new views must not reshuffle the saved generation');
});

test('real API refresh advances through distance bands, preserves response shape and charges only new people', async () => {
  const tables = fixture(65);
  tables.dating_1on1_refresh_compensations = [{ user_id: 'user-source', granted_count: 5, used_count: 0 }];
  tables.dating_1on1_cards[0].region = '양산(경남)';
  const regions = ['부산', '경북 안동시', '대전', '경기 수원시', '경기 파주시'];
  tables.dating_1on1_cards.slice(1).forEach((c, i) => { c.region = regions[Math.floor(i / 13)]; });
  tables.dating_1on1_candidate_impressions = tables.dating_1on1_cards.slice(1, 14).map(c => ({
    viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now - 10000).toISOString(),
  }));
  for (let band = 1; band < regions.length; band++) {
    const at = now + band * 10000;
    const refreshed = await runRefresh(tables, { atTime: at });
    assert.equal(refreshed.response.status, 200); assert.equal(refreshed.body.refresh_consumed, true);
    assert.equal(refreshed.body.changed_candidate_count, 13);
    const result = await runApi(tables, { atTime: at + 1 });
    const page = allCandidates(result.body);
    assert.equal(page.length, 13); assert.equal(new Set(page.map(c => c.user_id)).size, 13);
    assert.ok(page.every(c => c.region === regions[band]));
    assert.ok(page.every(c => c.photo_signed_urls.length > 0), 'distance ranking must still hydrate images');
    tables.dating_1on1_candidate_impressions.push(...page.map(c => ({
      viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(at + 2).toISOString(),
    })));
    assert.deepEqual(ids(allCandidates((await runApi(tables, { atTime: at + 3 })).body)), ids(page));
  }
  const exhausted = await runRefresh(tables, { atTime: now + 50000 });
  assert.equal(exhausted.body.refresh_consumed, false); assert.equal(exhausted.rpcCalls.length, 1);
  assert.ok(exhausted.body.rotated_candidate_count > 0);
});

test('API inserts eligible new regional profiles on read without touching usage or restoring unsafe profiles', async () => {
  const tables = fixture(60);
  tables.dating_1on1_cards[0].region = '양산(경남)';
  for (const c of tables.dating_1on1_cards.slice(1)) c.region = '대전';
  const stamp = new Date(now - 60000).toISOString();
  tables.dating_1on1_cards[0].recommendation_refresh_used_at = stamp;
  tables.dating_1on1_recommendation_refresh_events = [{ card_id: 'source', refreshed_at: stamp }];
  const before = (await runApi(tables, { atTime: now - 2000 })).body.items[0];
  for (const c of tables.dating_1on1_cards.slice(1, 9)) {
    c.created_at = new Date(now - 1000).toISOString(); c.region = '경북 안동시';
  }
  tables.dating_user_blocks = [{ blocker_user_id: 'user-c0', blocked_user_id: 'user-source' }];
  tables.profiles.find(p => p.user_id === 'user-c1').is_banned = true;
  tables.profiles = tables.profiles.filter(p => p.user_id !== 'user-c2');
  tables.dating_1on1_candidate_favorites = [{ user_id: 'user-source', source_card_id: 'source', candidate_card_id: 'c3', created_at: stamp }];
  tables.dating_1on1_match_proposals = [
    pair({ candidate_card_id: 'c4', candidate_user_id: 'user-c4', state: 'mutual_accepted' }),
    pair({ id: 'regional-rejected', candidate_card_id: 'c5', candidate_user_id: 'user-c5', state: 'candidate_rejected' }),
  ];
  tables.dating_1on1_candidate_impressions = [{ viewer_user_id: 'user-source', candidate_user_id: 'user-c7', first_seen_at: new Date(now - day).toISOString() }];
  const snapshot = structuredClone(tables);
  const result = await runApi(tables, { atTime: now });
  const after = result.body.items[0];
  assert.ok(ids(after.recommendations).includes('c6'));
  assert.equal(after.recommendations[0].id, 'c6', 'new compatible nearby member is prioritized on ordinary GET');
  assert.equal(after.recommendations.some(c => c.id === 'c7'), false, 'an already-seen recreated card is not a new registration');
  assert.equal(allCandidates(result.body).some(c => ['c0', 'c1', 'c2', 'c3', 'c4', 'c5'].includes(c.id)), false);
  assert.equal(after.refresh_remaining, before.refresh_remaining);
  assert.equal(after.refresh_used_count, before.refresh_used_count);
  assert.equal(after.refresh_used_at, before.refresh_used_at);
  assert.deepEqual(tables, snapshot); assert.equal(result.calls.some(q => q.insert || q.update || q.delete), false);
});

test('incident credits are separate, account-scoped and survive lapsed activity without reordering candidates', async () => {
  const tables=fixture(80),before=(await runApi(tables)).body.items[0];
  tables.dating_1on1_refresh_compensations=[{user_id:'user-source',granted_count:2,used_count:0},
    {user_id:'someone-else',granted_count:20,used_count:0}];
  const {body,response}=await runApi(tables),after=body.items[0];
  assert.equal(response.status,200);assert.equal(after.refresh_remaining,before.refresh_remaining+2);
  assert.equal(after.refresh_bonus_remaining,2);assert.equal(after.refresh_limit,1);
  assert.deepEqual(ids(after.recommendations),ids(before.recommendations));
  assert.equal(after.can_refresh,true);assert.equal(after.next_refresh_at,null);
  tables.dating_1on1_refresh_compensations[0].used_count=2;
  assert.equal((await runApi(tables)).body.items[0].refresh_remaining,before.refresh_remaining);
});

test('unchanged refresh never spends incident credits; compensation read failures fail before consumption', async () => {
  const tables=fixture(10);tables.dating_1on1_refresh_compensations=[{user_id:'user-source',granted_count:2,used_count:0}];
  const result=await runRefresh(tables);
  assert.equal(result.body.refresh_consumed,false);assert.equal(result.body.refresh_bonus_remaining,2);
  assert.equal(result.body.refresh_remaining,3);assert.equal(result.rpcCalls.length,0);
  const failed=await runRefresh(tables,{intercept:q=>q.table==='dating_1on1_refresh_compensations'?{data:null,error:{code:'57014',message:'timeout'}}:null});
  assert.equal(failed.response.status,503);assert.equal(failed.rpcCalls.length,0);
  for(const code of ['42P01','PGRST205']){
    const missing=await runApi(tables,{intercept:q=>q.table==='dating_1on1_refresh_compensations'?{data:null,error:{code,message:'missing table'}}:null});
    assert.equal(missing.response.status,200);assert.equal(missing.body.items[0].refresh_bonus_remaining,0);
  }
});

test('real API observation history changes the next refresh, not the current page or its quota', async () => {
  const tables = fixture(80);
  const before = await runApi(tables, { atTime: now-10000 });
  const displayed = allCandidates(before.body);
  tables.dating_1on1_candidate_impressions = displayed.map(c => ({ viewer_user_id: 'user-source', candidate_user_id: c.user_id,
    first_seen_at: new Date(now-9000).toISOString() }));
  const repeat = await runApi(tables, { atTime: now-8000 });
  assert.deepEqual(allCandidates(repeat.body).map(c => c.id), displayed.map(c => c.id));
  const result = await runRefresh(tables, { atTime: now });
  assert.equal(result.response.status, 200); assert.equal(result.body.refresh_consumed, true);
  const after = await runApi(tables, { atTime: now+1 });
  assert.ok(allCandidates(after.body).every(c => !displayed.some(old => old.user_id === c.user_id)));
  assert.equal(result.body.changed_candidate_count, allCandidates(after.body).length);
  tables.dating_1on1_candidate_impressions.push(...allCandidates(after.body).map(c => ({ viewer_user_id: 'user-source', candidate_user_id: c.user_id,
    first_seen_at: new Date(now+2).toISOString() })));
  const afterAck = await runApi(tables, { atTime: now+3 });
  assert.deepEqual(allCandidates(afterAck.body).map(c => c.id), allCandidates(after.body).map(c => c.id));
  assert.ok(afterAck.calls.every(q => !q.insert && !q.update && !q.delete));
  assert.equal(result.rpcCalls.length, 1);
});

test('impression read failure preserves viewing but prevents an unsafe refresh charge', async () => {
  const intercept = q => q.table === 'dating_1on1_candidate_impressions' ? { data: null, error: { code: 'XX000' } } : null;
  const tables = fixture(80), before = structuredClone(tables);
  assert.equal((await runApi(tables, { intercept, atTime: now })).response.status, 200);
  const refresh = await runRefresh(tables, { intercept });
  assert.equal(refresh.response.status, 503); assert.equal(refresh.rpcCalls.length, 0);
  assert.deepEqual(tables, before);
});

test('uninstalled impression SQL retains existing behavior during rollout', async () => {
  for (const code of ['42P01', 'PGRST205']) {
    const intercept = q => q.table === 'dating_1on1_candidate_impressions' ? { data: null, error: { code } } : null;
    const tables = fixture(80);
    const api = await runApi(tables, { intercept, atTime: now });
    assert.equal(api.response.status, 200); assert.equal(api.body.items[0].impression_ticket, null);
    assert.equal((await runRefresh(tables, { intercept })).response.status, 200);
  }
});

for (const size of [1, 10, 13]) test('observed small pools never consume quota just to reorder, pool=' + size, async () => {
  const tables = fixture(size);
  tables.dating_1on1_candidate_impressions = tables.dating_1on1_cards.slice(1).map(c => ({ viewer_user_id: 'user-source',
    candidate_user_id: c.user_id, first_seen_at: new Date(now-day).toISOString() }));
  const result = await runRefresh(tables);
  assert.equal(result.response.status, 200); assert.equal(result.body.refresh_consumed, false);
  assert.equal(result.rpcCalls.length, 0);
});

test('observed selection preserves current-pair and ban protections', async () => {
  const tables = fixture(50);
  tables.dating_1on1_candidate_impressions = tables.dating_1on1_cards.slice(1, 20).map(c => ({ viewer_user_id: 'user-source',
    candidate_user_id: c.user_id, first_seen_at: new Date(now-day).toISOString() }));
  tables.profiles.find(p => p.user_id === 'user-c49').is_banned = true;
  tables.dating_1on1_match_proposals = Array.from({ length: 20 }, (_, i) => pair({ id: 'pending-'+i,
    candidate_card_id: 'c'+(i+29), candidate_user_id: 'user-c'+(i+29) }));
  const result = await runRefresh(tables); assert.equal(result.response.status, 200);
  const after = await runApi(tables, { atTime: now+1 });
  assert.ok(allCandidates(after.body).every(c => Number(c.id.slice(1)) < 29));
  assert.equal((await runSelect(tables, { candidateId: 'c48', atTime: now+1 })).response.status, 409);
});

test('seen state follows the member when a candidate recreates their card', async () => {
  const tables = fixture(40);
  tables.dating_1on1_candidate_impressions = tables.dating_1on1_cards.slice(1, 21).map(c => ({ viewer_user_id: 'user-source',
    candidate_user_id: c.user_id, first_seen_at: new Date(now-day).toISOString() }));
  tables.dating_1on1_cards.find(c => c.id === 'c0').id = 'recreated-c0';
  const { body } = await runApi(tables, { atTime: now });
  assert.ok(allCandidates(body).every(c => !tables.dating_1on1_candidate_impressions.some(o => o.candidate_user_id === c.user_id)));
});

for (const size of [14, 15, 26, 80]) test('checked refresh reports actual new people after database timestamp serialization, pool=' + size, async () => {
  const tables = fixture(size);
  const before = await runApi(tables, { atTime: now + 573 });
  const priorIds = new Set(allCandidates(before.body).map(c => c.user_id));
  const result = await runRefresh(tables, { atTime: now + 573 });
  const after = await runApi(tables, { atTime: now + 574 });
  const changes = allCandidates(after.body).filter(c => !priorIds.has(c.user_id)).length;
  assert.equal(result.response.status, 200); assert.equal(result.body.changed_candidate_count, changes);
  assert.ok(changes > 0); assert.equal(result.body.refresh_consumed, true);
  assert.equal(result.rpcCalls.length, 1); assert.equal(result.rpcCalls[0].p_limit, 1);
});

test('checked refresh preserves small-pool Plus allowance and never calls any write RPC', async () => {
  const tables = fixture(13);
  tables.dating_1on1_plus_subscriptions = [{ user_id: 'user-source', starts_at: new Date(now-day).toISOString(), expires_at: new Date(now+day).toISOString() }];
  const result = await runRefresh(tables);
  assert.equal(result.body.refresh_remaining, 2); assert.equal(result.body.refresh_limit, 2);
  assert.equal(result.rpcCalls.length, 0);
});

test('old tabs receive an explicit no-charge rejection instead of misreporting one consumed use', async () => {
  const noChange = await runRefresh(fixture(13), { legacyClient: true });
  assert.equal(noChange.response.status, 409); assert.equal(noChange.body.code, 'REFRESH_UNCHANGED');
  assert.match(noChange.body.error, /횟수를 사용하지 않았어요/); assert.equal(noChange.rpcCalls.length, 0);
  const changed = await runRefresh(fixture(80), { legacyClient: true });
  assert.equal(changed.response.status, 200); assert.equal(changed.body.refresh_consumed, true);
  assert.equal(changed.rpcCalls.length, 1);
});

test('checked refresh fails closed for auth, stale source, banned account and lookup failure', async () => {
  for (const mode of ['auth', 'wrong-source', 'banned', 'db-error', 'exhausted']) {
    const tables = fixture(50);
    if (mode === 'banned') tables.profiles[0].is_banned = true;
    if (mode === 'exhausted') tables.dating_1on1_cards[0].recommendation_refresh_used_at = new Date(now-10000).toISOString();
    const result = await runRefresh(tables, { signedIn: mode !== 'auth', sourceId: mode === 'wrong-source' ? 'c0' : 'source',
      intercept: mode === 'db-error' ? q => q.table === 'profiles' ? { error: { code: 'XX000', message: 'offline' } } : null : undefined });
    assert.ok(result.response.status >= 400, mode); assert.equal(result.rpcCalls.length, 0, mode);
  }
});

test('checked refresh never retries a failed or ambiguous transaction with a second quota write', async () => {
  for (const result of [
    { error: { code: 'PGRST202', message: 'RPC not installed' }, data: null },
    { error: { code: 'XX000', message: 'response lost' }, data: null },
    { error: null, data: null },
    { error: null, data: [{ allowed: false, reason: 'stale', used_count: 1, remaining_count: 1 }] },
  ]) {
    const res = await runRefresh(fixture(80), { rpc: () => result });
    assert.ok(res.response.status >= 400); assert.equal(res.rpcCalls.length, 1);
    assert.ok(res.calls.every(call => !call.insert && !call.update && !call.delete));
  }
});

for (const dependency of ['favorites', 'activity', 'recovery', 'refresh-schema']) {
  test('checked refresh never consumes an incomplete candidate plan: ' + dependency, async () => {
    const tables = fixture(80), before = structuredClone(tables);
    const intercept = q => {
      const fails = dependency === 'favorites' ? q.table === 'dating_1on1_candidate_favorites'
        : dependency === 'recovery' ? q.table === 'dating_1on1_recommendation_recoveries'
        : dependency === 'refresh-schema' ? q.table === 'dating_1on1_recommendation_refresh_events'
        : q.table === 'dating_1on1_match_proposals' && q.filters.some(([op]) => op === 'gte');
      return fails ? { data: null, error: { code: 'PGRST205', message: q.table + ' schema cache unavailable' } } : null;
    };
    const result = await runRefresh(tables, { intercept });
    assert.ok(result.response.status >= 400); assert.equal(result.rpcCalls.length, 0);
    assert.deepEqual(tables, before);
    const readOnly = await runApi(tables, { intercept, atTime: now });
    assert.equal(readOnly.response.status, 200, 'ordinary GET retains its graceful fallback');
  });
}

test('meaningful site activity uses the existing profile query and cannot override geography/age safety', async () => {
  const tables = fixture(30);
  tables.profiles.find(p => p.user_id === 'user-c29').last_meaningful_activity_at = new Date(now-10000).toISOString();
  tables.dating_1on1_cards.find(c => c.id === 'c0').region = '부산 해운대구';
  tables.profiles.find(p => p.user_id === 'user-c0').last_meaningful_activity_at = new Date(now-10000).toISOString();
  const { body, calls } = await runApi(tables, { atTime: now });
  assert.ok(body.items[0].recommendations.some(c => c.id === 'c29'));
  assert.ok(!allCandidates(body).some(c => c.id === 'c0'));
  const activityLookups = calls.filter(q => q.table === 'profiles' && q.fields.includes('last_meaningful_activity_at'));
  assert.equal(activityLookups.length, 1);
  assert.ok(allCandidates(body).every(c => !Object.hasOwn(c, 'last_meaningful_activity_at')));
});

test('response bonus: an acceptance and a refusal help equally; passive requests and outgoing volume do not', async () => {
  const tables = activeFixture(20);
  const baseline = await runApi(tables, { atTime: now });
  const order = result => ids(allCandidates(result.body));
  const recent = new Date(now - day).toISOString();
  const reply = pair({ source_user_id: 'another', source_card_id: 'other', source_selected_at: recent,
    candidate_user_id: 'user-c11', candidate_card_id: 'c11', state: 'mutual_accepted', candidate_responded_at: recent });
  tables.dating_1on1_match_proposals = [reply];
  const accepted = await runApi(tables, { atTime: now });
  assert.ok(order(accepted).indexOf('c11') < order(baseline).indexOf('c11'), 'same active tier and fixed daily draw');
  assert.equal(accepted.calls.length, baseline.calls.length);
  assert.doesNotMatch(JSON.stringify(accepted.body), /recently_responded|candidate_responded_at|last_active_at|mutual_accepted/);
  reply.state = 'candidate_rejected';
  tables.dating_1on1_match_proposals.push({ ...reply, id: 'second-reply' });
  assert.deepEqual(order(await runApi(tables, { atTime: now })), order(accepted));
  tables.dating_1on1_match_proposals = Array.from({ length: 20 }, (_, i) => pair({
    id: 'request-' + i, source_user_id: 'user-c11', source_card_id: 'c11', source_selected_at: recent,
    candidate_user_id: 'user-c10', candidate_card_id: 'c10',
  }));
  for (const at of [now - 7 * day - 1, now + 1]) tables.dating_1on1_match_proposals.push({
    ...reply, id: 'ignored-' + at, candidate_responded_at: new Date(at).toISOString(),
  });
  assert.deepEqual(order(await runApi(tables, { atTime: now })), order(baseline));
});

test('response bonus: a failed later batch discards the earlier hint without removing eligible people', async () => {
  const tables = activeFixture(201), recent = new Date(now - day).toISOString();
  const baseline = await runApi(tables, { atTime: now });
  const target = allCandidates(baseline.body)[1];
  tables.dating_1on1_match_proposals.push(pair({ source_user_id: 'another', source_card_id: 'other',
    candidate_user_id: target.user_id, candidate_card_id: target.id, state: 'candidate_rejected', candidate_responded_at: recent }));
  let reads = 0;
  const degraded = await runApi(tables, { atTime: now, intercept: q =>
    q.fields.includes('candidate_responded_at') && ++reads === 2 ? { data: null, error: { code: '57014' } } : null });
  assert.equal(reads, 2);
  assert.equal(degraded.response.status, 200);
  assert.deepEqual(degraded.body, baseline.body);
});

test('response bonus: paid status does not gate the draw, and equal-fit peers still rotate', () => {
  for (const plus of [false, true]) {
    const active = { last_active_at: new Date(now - day).toISOString(),
      plus_expires_at: plus ? new Date(now + day).toISOString() : null };
    const peer = card('sender', active), responder = card('responder', active);
    const draw = (seed, replied) => rules.sortCandidatesForSource(source,
      [peer, { ...responder, recently_responded: replied }], String(seed), now)[0].id === responder.id;
    let gained = 0, otherWins = 0;
    for (let i = 0; i < 128; i++) {
      if (!draw(i, false) && draw(i, true)) gained++;
      if (!draw(i, true)) otherWins++;
    }
    assert.ok(gained > 0 && otherWins > 0);
  }
});

test('daily ranking uses earlier page and swap receipts across main and extras without inventing actual views', async () => {
  const tables = fixture(30);
  const before = await runApi(tables, { atTime: now });
  const previous = allCandidates(before.body);
  const prior = new Date(now - day).toISOString();
  tables.dating_1on1_recommendation_pages = [];
  tables.dating_1on1_recommendation_page_history = [{ user_id: 'user-source', refreshed_at: prior,
    main_candidate_ids: ids(previous.slice(0, 10)), extra_candidate_ids: [previous[10].id] }];
  tables[SWAPS] = [{ user_id: 'user-source', generation_key: 'old', created_at: prior,
    from_candidate_card_id: previous[11].id, to_candidate_card_id: 'old-revision', to_candidate_user_id: previous[12].user_id }];
  const after = await runApi(tables, { atTime: now });
  const next = allCandidates(after.body);
  assert.equal(next.length, 13);
  assert.ok(next.every(c => !ids(previous).includes(c.id)));
  assert.equal(after.body.items[0].single_refresh_candidate_ids, undefined);
  assert.equal(after.body.items[0].new_candidate_notice, null);
  assert.equal(after.body.items[0].refresh_remaining, before.body.items[0].refresh_remaining);
  assert.ok(noWrites(after.calls));
  tables.dating_1on1_recommendation_page_history.push({ user_id: 'user-source', refreshed_at: new Date(now - 1).toISOString(),
    main_candidate_ids: ids(next.slice(0, 10)), extra_candidate_ids: ids(next.slice(10)) });
  assert.deepEqual(ids(allCandidates((await runApi(tables, { atTime: now })).body)), ids(next), 'same generation is stable');
});

test('daily ranking leaves equally suitable unseen people ahead of active repeats even on a sparse regional page', () => {
  const local = card('local');
  const regulars = Array.from({ length: 20 }, (_, i) => card('old-' + i, { region: '부산',
    recently_responded: true, last_active_at: new Date(now - day).toISOString() }));
  const quiet = card('quiet', { region: '부산' });
  const sorted = rules.sortCandidatesForSource(source, [local, ...regulars, quiet], 'day', now);
  const selected = rules.takeObservedRecommendations(source, sorted, 10, new Set(ids(regulars)), new Set(), new Set(), now);
  assert.equal(selected.length, 10);
  assert.deepEqual(ids(selected.slice(0, 2)), ['local', 'quiet']);
});

test('missing optional activity column falls back without dropping ban protection', async () => {
  const tables = fixture(10); tables.profiles[1].is_banned = true;
  const res = await runApi(tables, { intercept: q => q.fields.includes('last_meaningful_activity_at')
    ? { error: { code: '42703', message: 'profiles.last_meaningful_activity_at does not exist' }, data: null } : null });
  assert.equal(res.response.status, 200); assert.ok(!allCandidates(res.body).some(c => c.id === 'c0'));
  const failed = await runApi(tables, { intercept: q => q.table === 'profiles'
    ? { error: { code: '42703', message: 'is_banned does not exist' }, data: null } : null });
  assert.equal(failed.response.status, 500);
});

test('invalid/future activity is ignored and the latest real signal wins', () => {
  const latest = load('@/lib/dating-1on1-recommendation-data').latestRecommendationActivity;
  assert.equal(latest(now, null, 'invalid', new Date(now+100).toISOString()), null);
  assert.equal(latest(now, new Date(now-1000).toISOString(), new Date(now-100).toISOString()), new Date(now-100).toISOString());
});
async function runSelect(tables, { intercept, sourceId = "source", candidateId = "c0", admin = false, signedIn = true, allowedAdmin = true, atTime } = {}) {
  const db = mockDatabase(tables, intercept);
  const notifications = [];
  const outcomes = [];
  const apiLoad = createLoader({
    "@/lib/adkeke/outcomes": { queueAdKekeOutcome: (...args) => outcomes.push(args) },
    "@/lib/supabase/server": { createAdminClient: () => db },
    "@/lib/supabase/request": { getRequestAuthContext: async () => ({ user: signedIn ? { id: "user-source" } : null, authMode: signedIn ? "cookie" : "anonymous" }) },
    "@/lib/admin": { isAllowedAdminUser: () => allowedAdmin },
    "@/lib/dating-email-templates": {
      buildOneOnOneSelectionReceivedNotification: () => ({
        emailSubject: "test",
        emailText: "test",
        pushTitle: "test",
        pushBody: "test",
      }),
    },
    "@/lib/dating-swipe": { sendDatingEmailNotification: async () => { notifications.push("email"); return true; } },
    "@/lib/dating-notifications": { notifyDatingUser: async () => { notifications.push("site"); return true; } },
    "@/lib/dating-1on1-sms": { sendOneOnOneSelectionSms: async () => { notifications.push("sms"); return false; } },
  }, atTime);
  const { POST } = apiLoad(`@/app/api/dating/1on1/matches/${admin ? "admin" : "auto"}/route`);
  const req = new Request("http://localhost/api/dating/1on1/matches/auto", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source_card_id: sourceId, ...(admin ? { candidate_card_ids: [candidateId] } : { candidate_card_id: candidateId }) }),
  });
  const response = await POST(req);
  const body = await response.json();
  assert.equal(outcomes.length, !admin && response.ok ? 1 : 0, "only successful automatic selections queue one application");
  if (outcomes.length) {
    assert.equal(outcomes[0][0], req);
    assert.equal(outcomes[0][1], db);
    assert.ok(body.id);
    assert.deepEqual(outcomes[0].slice(2), ["user-source", "cookie", "application", body.id]);
  }
  return { response, body, calls: db.calls, notifications };
}
async function runFavorite(tables) {
  const db = mockDatabase(tables);
  const apiLoad = createLoader({
    "@/lib/supabase/server": { createAdminClient: () => db },
    "@/lib/supabase/request": { getRequestAuthContext: async () => ({ user: { id: "user-source" } }) },
    "@/lib/request-origin": { ensureAllowedMutationOrigin: () => null },
  });
  const response = await apiLoad("@/app/api/dating/1on1/favorites/route").POST(new Request("http://localhost/api/dating/1on1/favorites", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source_card_id: "source", candidate_card_id: "c0" }),
  }));
  return { response, body: await response.json(), calls: db.calls };
}
function allCandidates(body) {
  return body.items.flatMap((item) => [...item.recommendations, ...item.admin_recommendations]);
}

async function runExpansion(tables, snapshotIds, intercept) {
  const db = mockDatabase({
    dating_1on1_recommendation_pages: [], dating_1on1_recommendation_page_history: [],
    dating_1on1_single_candidate_swaps: [], ...tables,
  }, intercept);
  const response = await createLoader({}, now)('@/lib/dating-1on1-recommendation-service')
    .loadOneOnOneRecommendations(db, { id: 'user-source' }, undefined, { candidateIds: snapshotIds });
  return { response, body: await response.json(), calls: db.calls };
}
const activeFixture = size => {
  const tables = fixture(size);
  tables.profiles.forEach(p => { p.last_meaningful_activity_at = new Date(now - 1000).toISOString(); });
  return tables;
};

function winterFixture() {
  const tables = activeFixture(24);
  const [source, ...candidates] = tables.dating_1on1_cards;
  const refreshed = new Date(now - 3600000).toISOString();
  source.recommendation_refresh_used_at = refreshed;
  tables.dating_1on1_recommendation_refresh_events = [{ card_id: source.id, refreshed_at: refreshed }];
  tables.dating_1on1_recommendation_pages = [{ user_id: source.user_id, source_card_id: source.id, refreshed_at: refreshed,
    source_profile_key: load('@/lib/dating-1on1-recommendation-page-store').recommendationSourceKey(source),
    main_candidate_ids: ids(candidates.slice(0, 10)), extra_candidate_ids: ids(candidates.slice(10, 13)) }];
  tables.dating_1on1_recommendation_page_history = [];
  tables.dating_1on1_single_candidate_swaps = [];
  tables.dating_1on1_candidate_impressions = [...candidates.slice(0, 6), candidates[14]].map(c => ({ viewer_user_id: source.user_id,
    candidate_user_id: c.user_id, first_seen_at: new Date(now - day).toISOString() }));
  tables.dating_1on1_expansion_batches = [{ user_id: source.user_id, day_key: new Date(now - day).toISOString().slice(0, 10), candidate_ids: [candidates[13].id] }];
  // A profile re-registration is still the same candidate; no impression receipt for the new ID.
  tables.dating_1on1_cards.push({ ...candidates[13], id: 'new-revision-c13', created_at: '2026-01-02T00:00:00Z' });
  candidates[15].photo_paths = [];
  candidates.slice(18).forEach(c => { c.region = '경기 성남시'; });
  return tables;
}

async function runWinter(tables, countOnly) {
  const db = mockDatabase(tables);
  const response = await createLoader({}, now)('@/lib/dating-1on1-recommendation-service')
    .loadOneOnOneRecommendations(db, { id: 'user-source' }, undefined, { winter: { sourceCardId: 'source', countOnly } });
  return { response, body: await response.json(), calls: db.calls };
}

test('winter service counts the same verified, unseen nearby profiles it reveals, without signing photos on GET', async () => {
  const tables = winterFixture(), before = structuredClone(tables);
  const preview = await runWinter(tables, true);
  const revealed = await runWinter(tables, false);
  assert.equal(preview.response.status, 200);
  assert.deepEqual(preview.body, { source_card_id: 'source', repeated: true, count: 2 });
  assert.equal(revealed.response.status, 200);
  assert.deepEqual(new Set(ids(revealed.body.candidates)), new Set(['c16', 'c17']));
  assert.equal(revealed.body.candidates.every(c => c.photo_signed_urls.length && !Object.hasOwn(c, 'phone')), true);
  assert.equal(preview.calls.some(q => q.fields.includes('intro_text')), false);
  assert.equal([...preview.calls, ...revealed.calls].some(q => q.insert || q.update || q.delete), false);
  assert.deepEqual(tables, before);
});

test('winter never advertises a same-generation reload as a repeat or guesses when safety history is missing', async () => {
  const tables = winterFixture();
  tables.dating_1on1_candidate_impressions = tables.dating_1on1_candidate_impressions.map(row => ({ ...row,
    first_seen_at: new Date(now - 1000).toISOString() }));
  assert.deepEqual((await runWinter(tables, true)).body, { source_card_id: 'source', repeated: false, count: 0 });
  delete tables.dating_1on1_recommendation_page_history;
  assert.equal((await runWinter(tables, true)).response.status, 503);
});

function hideCandidate(tables, candidate, atTime = now) {
  tables.dating_1on1_candidate_hides ??= [];
  tables.dating_1on1_candidate_hides.push({ id: 'hide-' + candidate.id, user_id: 'user-source',
    candidate_user_id: candidate.user_id, candidate_card_id: candidate.id, candidate_name: candidate.name, created_at: new Date(atTime).toISOString() });
}
for (const count of [0, 1, 6, 9, 10]) test('scarcity API counts only safety-filtered, unhidden, unsaved candidates: ' + count, async () => {
  const tables=fixture(count+4);
  tables.dating_1on1_candidate_hides=[];
  const [hidden, requested, favorite, banned]=tables.dating_1on1_cards.slice(count+1);
  hideCandidate(tables, hidden);
  tables.dating_1on1_match_proposals=[pair({candidate_card_id:requested.id,candidate_user_id:requested.user_id})];
  tables.dating_1on1_candidate_favorites=[{user_id:'user-source',source_card_id:'source',candidate_card_id:favorite.id}];
  tables.profiles.find(p=>p.user_id===banned.user_id).is_banned=true;
  const snapshot=structuredClone(tables);
  const result=await runApi(tables,{atTime:now});
  assert.equal(result.response.status,200);
  const group=result.body.items[0];
  assert.equal(group.candidate_pool_count,count+1,'existing pool count still includes the separately saved favorite');
  assert.deepEqual(group.recommendation_availability,count<10?{
    state:count?'limited':'empty',candidate_count:count,has_hidden_candidates:true,has_request_history:true,has_favorites:true,
  }:null);
  assert.ok(allCandidates(result.body).every(c=>![hidden.id,requested.id,banned.id].includes(c.id)));
  assert.deepEqual(tables,snapshot,'hint GET does not mutate quota, matches, contacts or payment');
  assert.ok(result.calls.every(q=>!q.insert&&!q.update&&!q.delete));
  const withoutHint=await runApi(tables,{atTime:now});
  assert.equal(withoutHint.body.items[0].refresh_remaining,group.refresh_remaining);
});
for (const legacy of [false, true]) test('hidden candidates stay excluded through repeated refreshes, favorites, extras and re-created profiles: legacy=' + legacy, async () => {
  const tables = activeFixture(60);
  if (!legacy) { tables.dating_1on1_recommendation_pages = []; tables.dating_1on1_recommendation_page_history = []; }
  const initial = await runApi(tables, { atTime: now });
  const hidden = allCandidates(initial.body).slice(0, 7);
  hidden.forEach(c => hideCandidate(tables, c));
  const hiddenUsers = new Set(hidden.map(c => c.user_id));
  tables.dating_1on1_candidate_favorites = [{ user_id: 'user-source', source_card_id: 'source', candidate_card_id: hidden[0].id }];
  tables.dating_1on1_cards.push({ ...tables.dating_1on1_cards.find(c => c.id === hidden[1].id), id: 'recreated-hidden', created_at: new Date(now - 1).toISOString() });
  const pairBefore = structuredClone(tables.dating_1on1_match_proposals);
  for (let step = 0; step < 8; step++) {
    const at = now + step * 25 * 3600000;
    const refresh = await runRefresh(tables, { atTime: at });
    assert.equal(refresh.response.status, 200);
    const read = await runApi(tables, { atTime: at + 1 });
    assert.equal(read.response.status, 200); assert.equal(read.body.items[0].hides_enabled, true);
    const visible = allCandidates(read.body);
    assert.equal(visible.length, 13); assert.ok(visible.every(c => !hiddenUsers.has(c.user_id)));
    assert.deepEqual(read.body.items[0].favorite_candidates, []);
    assert.ok(read.body.items[0].hidden_candidate_ids.includes('recreated-hidden'));
    if (!legacy) assert.deepEqual(ids(visible), [...tables.dating_1on1_recommendation_pages[0].main_candidate_ids, ...tables.dating_1on1_recommendation_pages[0].extra_candidate_ids], 'persisted refresh matches next GET exactly');
  }
  assert.deepEqual(tables.dating_1on1_match_proposals, pairBefore);
  tables.dating_1on1_candidate_hides = [];
  const restored = await runApi(tables, { atTime: now });
  assert.equal(restored.body.items[0].favorite_candidates[0].id, hidden[0].id, 'unhide restores favorite without rewriting it');
});
test('hiding an already-saved page removes only those cards and never consumes a quota', async () => {
  const tables = activeFixture(40); tables.dating_1on1_recommendation_pages = [];
  await runRefresh(tables, { atTime: now });
  const before = allCandidates((await runApi(tables, { atTime: now + 1 })).body);
  before.slice(0, 4).forEach(c => hideCandidate(tables, c));
  const snapshot = structuredClone(tables);
  const after = await runApi(tables, { atTime: now + 2 });
  assert.deepEqual(ids(allCandidates(after.body)), ids(before.slice(4)));
  assert.deepEqual(tables, snapshot, 'ordinary GET neither alters exact page nor writes quota');
});

for (const mode of ['initial', 'legacy-refresh', 'saved-refresh']) test('hide slots: repeated reads remove only hidden people without free replacements: ' + mode, async () => {
  const tables = activeFixture(80);
  if (mode !== 'legacy-refresh') tables.dating_1on1_recommendation_pages = [];
  if (mode !== 'initial') await runRefresh(tables, { atTime: now });
  const initial = (await runApi(tables, { atTime: now + 1 })).body.items[0];
  let main = ids(initial.recommendations), extra = ids(initial.admin_recommendations);
  const expectedMain = [...main], expectedExtra = [...extra], hiddenIds = new Set();
  // Real observations of this page must not reorder it on a later GET.
  tables.dating_1on1_candidate_impressions = [...initial.recommendations, ...initial.admin_recommendations].map(c => ({
    viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now + 1).toISOString(),
  }));
  for (let step = 0; step < 3; step++) {
    const target = step === 1 ? extra[0] : main[0];
    const c = tables.dating_1on1_cards.find(c => c.id === target);
    hideCandidate(tables, c);
    tables.dating_1on1_candidate_hides.at(-1).created_at = new Date(now + 10 + step).toISOString();
    hiddenIds.add(target);
    const unchanged = structuredClone(tables);
    for (let repeat = 0; repeat < 3; repeat++) {
      const result = await runApi(tables, { atTime: now + 100 + step * 10 + repeat });
      assert.equal(result.response.status, 200);
      const group = result.body.items[0]; main = ids(group.recommendations); extra = ids(group.admin_recommendations);
      assert.deepEqual(main, expectedMain.filter(id => !hiddenIds.has(id)), 'main never refills a hidden slot');
      assert.deepEqual(extra, expectedExtra.filter(id => !hiddenIds.has(id)), 'extras never refill a hidden slot');
      assert.equal(group.refresh_remaining, initial.refresh_remaining);
      assert.deepEqual(tables, unchanged, 'GET cannot write quota, matches or a replacement page');
    }
  }
  tables.dating_1on1_candidate_hides = [];
  const restored = (await runApi(tables, { atTime: now + 200 })).body.items[0];
  assert.deepEqual(ids(restored.recommendations), expectedMain, 'restore returns the original people, not a new batch');
  assert.deepEqual(ids(restored.admin_recommendations), expectedExtra);
});

for (const legacy of [false, true]) test('hide slots: next explicit refresh fills up to 10 + 3 and repeated GET stays exact: legacy=' + legacy, async () => {
  const tables = activeFixture(80);
  if (!legacy) tables.dating_1on1_recommendation_pages = [];
  const initial = (await runApi(tables, { atTime: now })).body.items[0];
  const hidden = [...initial.recommendations.slice(0, 3), initial.admin_recommendations[0]];
  for (const c of hidden) {
    hideCandidate(tables, c); tables.dating_1on1_candidate_hides.at(-1).created_at = new Date(now + 1).toISOString();
  }
  const reduced = (await runApi(tables, { atTime: now + 2 })).body.items[0];
  assert.equal(reduced.recommendations.length, 7); assert.equal(reduced.admin_recommendations.length, 2);
  const result = await runRefresh(tables, { atTime: now + 10 });
  assert.equal(result.response.status, 200); assert.equal(result.body.refresh_consumed, true);
  assert.equal(result.rpcCalls.length, 1);
  const after = (await runApi(tables, { atTime: now + 11 })).body.items[0];
  assert.equal(after.recommendations.length, 10); assert.equal(after.admin_recommendations.length, 3);
  assert.ok([...after.recommendations, ...after.admin_recommendations].every(c => !hidden.some(h => h.user_id === c.user_id)));
  assert.equal(after.refresh_remaining, initial.refresh_remaining - 1);
  const again = (await runApi(tables, { atTime: now + 12 })).body.items[0];
  assert.deepEqual(ids(again.recommendations), ids(after.recommendations));
  assert.deepEqual(ids(again.admin_recommendations), ids(after.admin_recommendations));
});

test('hide slots: previous-day preferences apply to a new daily generation, not as permanent empty slots', async () => {
  const tables = activeFixture(40); tables.dating_1on1_recommendation_pages = [];
  const first = allCandidates((await runApi(tables, { atTime: now })).body).slice(0, 4);
  first.forEach(c => hideCandidate(tables, c));
  const snapshot = structuredClone(tables);
  const after = (await runApi(tables, { atTime: now + day })).body.items[0];
  assert.equal(after.recommendations.length, 10); assert.equal(after.admin_recommendations.length, 3);
  assert.ok([...after.recommendations, ...after.admin_recommendations].every(c => !first.some(h => h.user_id === c.user_id)));
  assert.deepEqual(tables, snapshot);
});

test('hide slots: a genuinely scarce pool is not forced to ten or charged for unchanged candidates', async () => {
  const tables = activeFixture(10); tables.dating_1on1_recommendation_pages = [];
  const first = allCandidates((await runApi(tables, { atTime: now })).body);
  hideCandidate(tables, first[0]);
  const read = await runApi(tables, { atTime: now + 1 });
  assert.equal(allCandidates(read.body).length, 9);
  const result = await runRefresh(tables, { atTime: now + 2 });
  assert.equal(result.response.status, 200); assert.equal(result.body.refresh_consumed, false);
  assert.equal(result.body.refresh_remaining, 1);
  assert.equal(allCandidates((await runApi(tables, { atTime: now + 3 })).body).length, 9);
});

test('hide slots: hiding all ten leaves no main candidates until an explicit refresh, without touching extras', async () => {
  const tables = activeFixture(80); tables.dating_1on1_recommendation_pages = [];
  const initial = (await runApi(tables, { atTime: now })).body.items[0];
  initial.recommendations.forEach(c => hideCandidate(tables, c));
  const hiddenState = structuredClone(tables);
  const after = (await runApi(tables, { atTime: now + 1 })).body.items[0];
  assert.equal(after.recommendations.length, 0);
  assert.deepEqual(ids(after.admin_recommendations), ids(initial.admin_recommendations));
  assert.equal(after.can_refresh, true); assert.equal(after.refresh_remaining, initial.refresh_remaining);
  assert.deepEqual(tables, hiddenState);
  const refresh = await runRefresh(tables, { atTime: now + 2 });
  assert.equal(refresh.response.status, 200); assert.equal(refresh.body.refresh_consumed, true);
  const next = (await runApi(tables, { atTime: now + 3 })).body.items[0];
  assert.equal(next.recommendations.length, 10);
  assert.ok(next.recommendations.every(c => !initial.recommendations.some(h => h.user_id === c.user_id)));
});

for (const legacy of [false, true]) test('hide slots: repeated hide, restore and refresh cycles retain slots and exclude earlier hides: legacy=' + legacy, async () => {
  const tables = activeFixture(100);
  if (!legacy) tables.dating_1on1_recommendation_pages = [];
  tables.dating_1on1_candidate_impressions = tables.dating_1on1_cards.slice(1).map(c => ({
    viewer_user_id: 'user-source', candidate_user_id: c.user_id, first_seen_at: new Date(now - 1000).toISOString(),
  }));
  const hiddenUsers = new Set();
  for (let round = 0; round < 3; round++) {
    const at = now + round * 10000;
    const current = (await runApi(tables, { atTime: at })).body.items[0];
    assert.equal(current.recommendations.length, 10);
    const target = current.recommendations[0];
    hideCandidate(tables, target); tables.dating_1on1_candidate_hides.at(-1).created_at = new Date(at + 1).toISOString();
    const reduced = (await runApi(tables, { atTime: at + 2 })).body.items[0];
    assert.deepEqual(ids(reduced.recommendations), ids(current.recommendations.slice(1)));
    tables.dating_1on1_candidate_hides.pop();
    const restored = (await runApi(tables, { atTime: at + 3 })).body.items[0];
    assert.deepEqual(ids(restored.recommendations), ids(current.recommendations));
    hideCandidate(tables, target); tables.dating_1on1_candidate_hides.at(-1).created_at = new Date(at + 4).toISOString();
    hiddenUsers.add(target.user_id);
    const next = await runRefresh(tables, { atTime: at + 5 });
    assert.equal(next.response.status, 200); assert.equal(next.rpcCalls.length, 1);
    assert.equal(next.body.refresh_consumed, false, 'rotating previously seen people retains the existing no-charge rule');
    const read = (await runApi(tables, { atTime: at + 6 })).body.items[0];
    assert.equal(read.recommendations.length, 10); assert.equal(read.admin_recommendations.length, 3);
    assert.ok([...read.recommendations, ...read.admin_recommendations].every(c => !hiddenUsers.has(c.user_id)));
  }
});
test('hides apply to stored expansion without refilling and do not affect another viewer', async () => {
  const tables = activeFixture(40);
  const expanded = await runExpansion(tables); const snapshotIds = ids(expanded.body.candidates);
  hideCandidate(tables, expanded.body.candidates[0]);
  const result = await runExpansion(tables, snapshotIds);
  assert.deepEqual(ids(result.body.candidates), snapshotIds.slice(1));
  tables.dating_1on1_candidate_hides[0].user_id = 'different-viewer';
  assert.deepEqual(ids((await runExpansion(tables, snapshotIds)).body.candidates), snapshotIds);
});
test('all-hidden pool and failed hide reads cannot consume refresh or expose hidden profiles', async () => {
  const tables = activeFixture(20); tables.dating_1on1_cards.slice(1).forEach(c => hideCandidate(tables, c));
  const empty = await runRefresh(tables, { atTime: now });
  assert.equal(empty.rpcCalls.length, 0);
  assert.equal(allCandidates((await runApi(tables, { atTime: now })).body).length, 0);
  assert.equal((await runExpansion(tables)).body.candidates.length, 0);
  for (const code of ['42P01', 'PGRST205', '57014']) {
    const intercept = q => q.table === 'dating_1on1_candidate_hides' ? { data: null, error: { code } } : null;
    const read = await runApi(activeFixture(20), { atTime: now, intercept });
    if (code !== '57014') { assert.equal(read.response.status, 200); assert.equal(read.body.items[0].hides_enabled, false); }
    else {
      assert.ok(read.response.status >= 500);
      assert.equal((await runRefresh(activeFixture(20), { atTime: now, intercept })).rpcCalls.length, 0);
      assert.ok((await runExpansion(activeFixture(20), undefined, intercept)).response.status >= 500);
    }
  }
});
for (const size of [0, 3, 10, 13, 14, 16, 80]) test('expansion is additive, read-only and does not duplicate main/extra: pool ' + size, async () => {
  const tables = activeFixture(size), before = structuredClone(tables);
  const main = await runApi(tables, { atTime: now });
  const result = await runExpansion(tables);
  assert.equal(result.response.status, 200);
  assert.equal(result.body.candidates.length, Math.min(3, Math.max(0, size - 13)));
  assert.ok(result.body.candidates.every(c => !allCandidates(main.body).some(existing => existing.id === c.id)));
  assert.deepEqual(tables, before);
  assert.ok(result.calls.every(q => !q.insert && !q.update && !q.delete));
  const after = await runApi(tables, { atTime: now }); assert.deepEqual(after.body, main.body);
  for (const candidate of result.body.candidates) {
    assert.equal(candidate.name, '테스트 ' + candidate.id);
    assert.ok(!Object.hasOwn(candidate, 'phone')); assert.ok(!Object.hasOwn(candidate, 'phone_e164'));
    assert.equal(candidate.photo_signed_urls.length, 1);
  }
});
for (const mode of ['ban', 'withdrawn', 'hidden', 'favorite', 'user-block', 'reverse-block', 'admin-block',
  'phone-block', 'contact-block', 'rejected', 'matched', 'old-pending', 'new-identity', 'phone-unverified']) {
  test('stored expansion revalidates ' + mode + ' without refilling', async () => {
    const tables = activeFixture(50);
    const first = await runExpansion(tables); assert.equal(first.body.candidates.length, 3);
    const snapshot = first.body.candidates.map(c => c.id), id = snapshot[0], user = 'user-' + id;
    const row = tables.dating_1on1_cards.find(c => c.id === id), profile = tables.profiles.find(p => p.user_id === user);
    if (mode === 'ban') profile.is_banned = true;
    if (mode === 'withdrawn') tables.profiles = tables.profiles.filter(p => p.user_id !== user);
    if (mode === 'hidden') row.status = 'rejected';
    if (mode === 'favorite') tables.dating_1on1_candidate_favorites = [{ user_id: 'user-source', source_card_id: 'source', candidate_card_id: id }];
    if (mode === 'user-block' || mode === 'reverse-block') tables.dating_user_blocks = [{ blocker_user_id: mode === 'user-block' ? 'user-source' : user, blocked_user_id: mode === 'user-block' ? user : 'user-source' }];
    if (mode === 'admin-block') tables.dating_1on1_admin_user_blocks = [{ user_a_id: user, user_b_id: 'user-source' }];
    if (mode === 'phone-block') tables.dating_1on1_phone_blocks = [{ user_id: 'user-source', phone_hash: load('@/lib/dating-1on1-phone-blocks').hashOneOnOneBlockedPhone(profile.phone_e164) }];
    if (mode === 'contact-block') tables.dating_contact_blocks = [{ user_id: user, block_type: 'phone', value_hash: load('@/lib/dating-contact-blocks').hashDatingContactBlockValue('phone', tables.profiles[0].phone_e164) }];
    if (mode === 'rejected' || mode === 'matched') tables.dating_1on1_match_proposals = [pair({ candidate_card_id: id, candidate_user_id: user, state: mode === 'rejected' ? 'candidate_rejected' : 'mutual_accepted' })];
    if (mode === 'old-pending') tables.dating_1on1_match_proposals = [pair({ candidate_card_id: id, candidate_user_id: user, source_selected_at: new Date(now - 30 * day).toISOString() })];
    if (mode === 'new-identity') tables.dating_1on1_cards.push({ ...row, id: 'new-' + id, created_at: new Date(now - 100).toISOString() });
    if (mode === 'phone-unverified') profile.phone_e164 = null;
    const result = await runExpansion(tables, snapshot);
    assert.equal(result.response.status, 200);
    assert.ok(result.body.candidates.every(c => c.id !== id && snapshot.includes(c.id)));
    assert.ok(result.body.candidates.length <= 2);
  });
}
test('ordinary expansion can reach later-age and inactive profiles, in an existing safety pool', async () => {
  const tables = activeFixture(18);
  for (const row of tables.dating_1on1_cards.slice(1)) {
    row.birth_year -= 4;
    row.region = '경기 수원시';
  }
  for (const p of tables.profiles) p.last_meaningful_activity_at = '2025-01-01';
  const current = await runApi(tables, { atTime: now });
  const expanded = await runExpansion(tables);
  assert.equal(expanded.response.status, 200);
  assert.equal(expanded.body.candidates.length, 3);
  assert.ok(expanded.body.candidates.every(c => !allCandidates(current.body).some(existing => existing.id === c.id)));
  const chosen = expanded.body.candidates[0];
  const snap = ids(expanded.body.candidates);
  const rechecked = await runExpansion(tables, snap);
  assert.deepEqual(ids(rechecked.body.candidates), snap);
  assert.ok(rechecked.calls.every(q => !q.insert && !q.update && !q.delete));
  const match = await runSelect(tables, { candidateId: chosen.id, atTime: now });
  assert.equal(match.response.status, 200, 'a broadened but valid candidate may use the unchanged matching flow');
});
test('ordinary expansion never relabels a previously delivered, re-registered member as unseen', async () => {
  const tables = activeFixture(25);
  const initial = await runExpansion(tables);
  assert.equal(initial.body.candidates.length, 3);
  const target = tables.dating_1on1_cards.find(c=>c.id===initial.body.candidates[0].id);
  const old = { ...target, id: 'archived-expansion-profile', status: 'rejected' };
  tables.dating_1on1_cards.push(old);
  tables.dating_1on1_expansion_batches = [{ user_id: 'user-source', day_key: load('@/lib/weekly').getKstDateString(new Date(now - 2 * day)), candidate_ids: [old.id] }];
  const fresh = await runExpansion(tables);
  assert.equal(fresh.response.status, 200);
  assert.equal(fresh.body.candidates.length, 3);
  assert.ok(fresh.body.candidates.every(item => item.user_id !== target.user_id));
});
test('expansion errors cannot silently bypass eligibility or consume quota', async () => {
  for (const table of ['profiles', 'dating_user_blocks', 'dating_1on1_candidate_favorites', 'dating_1on1_match_proposals', 'dating_1on1_recommendation_refresh_events', 'dating_1on1_recommendation_recoveries',
    'dating_1on1_candidate_impressions', 'dating_1on1_recommendation_page_history', 'dating_1on1_expansion_batches']) {
    const result = await runExpansion(activeFixture(20), undefined, q => q.table === table ? { data: null, error: { code: 'XX000', message: 'test failure' } } : null);
    assert.ok(result.response.status >= 400, table); assert.equal(result.body.candidates, undefined);
    assert.ok(result.calls.every(q => !q.insert && !q.update && !q.delete));
  }
});
test('expansion requires a currently verified source without altering legacy recommendation reads', async () => {
  const tables = activeFixture(20); tables.profiles[0].phone_e164 = null;
  assert.equal((await runExpansion(tables)).response.status, 403);
  assert.equal((await runApi(tables, { atTime: now })).response.status, 200);
});
test('a refresh cannot charge only for people already seen in an expansion batch', async () => {
  const tables = activeFixture(16);
  const expanded = await runExpansion(tables);
  tables.dating_1on1_expansion_batches = [{ user_id: 'user-source', day_key: '2026-08-31', candidate_ids: expanded.body.candidates.map(c => c.id) }];
  const result = await runRefresh(tables, { expansionEnabled: true });
  assert.equal(result.response.status, 200); assert.equal(result.body.refresh_consumed, false);
  assert.equal(result.body.changed_candidate_count, 0); assert.equal(result.rpcCalls.length, 1);
  assert.ok(tables.dating_1on1_recommendation_refresh_events.every(e => e.rotation_only && e.quota_refunded_at));
});
const SWAPS = 'dating_1on1_single_candidate_swaps';
const FRESH_SWAP_RPC = 'commit_dating_1on1_single_candidate_swap';
const FALLBACK_SWAP_RPC = 'commit_dating_1on1_single_candidate_fallback_swap';
const localId = index => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const fixtureServiceKey = 'offline-dating-test-key-not-a-real-secret';
function singleFixture(size = 25) {
  const tables = activeFixture(size);
  const rows = tables.dating_1on1_cards;
  for (const [index, row] of rows.entries()) {
    row.id = localId(index + 1);
    row.user_id = localId(index + 201);
    row.photo_paths = [`${row.user_id}/photo.webp`];
    row.birth_year = index === 0 ? 1997 : 1999;
    tables.profiles[index].user_id = row.user_id;
    tables.profiles[index].phone_verified = true;
  }
  const [own, ...cards] = rows;
  const seed = new Date(now - 3600000).toISOString();
  own.recommendation_refresh_used_at = seed;
  const saved = { user_id: own.user_id, source_card_id: own.id, refreshed_at: seed,
    source_profile_key: load('@/lib/dating-1on1-recommendation-page-store').recommendationSourceKey(own),
    main_candidate_ids: ids(cards.slice(0, 10)), extra_candidate_ids: ids(cards.slice(10, 13)) };
  tables.dating_1on1_recommendation_pages = [saved];
  tables.dating_1on1_recommendation_page_history = [structuredClone(saved)];
  tables.dating_1on1_recommendation_refresh_events = [{ user_id: own.user_id, card_id: own.id, refreshed_at: seed, quota_refunded_at: null }];
  tables.dating_1on1_refresh_compensations = [{ user_id: own.user_id, granted_count: 3, used_count: 1 }];
  tables.dating_1on1_candidate_favorites = [];
  tables.dating_1on1_candidate_impressions = cards.slice(0, 4).map(c => ({ viewer_user_id: own.user_id,
    candidate_user_id: c.user_id, first_seen_at: new Date(now - 2 * 3600000).toISOString() }));
  tables[SWAPS] = [];
  return { tables, own, cards, saved };
}
function singleReaders(fixture, { atTime = now, viewerId = fixture.own.user_id, intercept, rpc } = {}) {
  const db = mockDatabase(fixture.tables, intercept), rpcCalls = [];
  db.rpc = async (name, args) => {
    rpcCalls.push({ name, args });
    assert.ok([FRESH_SWAP_RPC, FALLBACK_SWAP_RPC].includes(name), 'never call the quota, bonus, matching, or payment RPCs');
    assert.ok(rpc, 'unexpected commit');
    return rpc(args, name);
  };
  const apiLoad = createLoader({
    '@/lib/supabase/server': { createAdminClient: () => db },
    '@/lib/supabase/request': { getRequestAuthContext: async () => ({ user: viewerId ? { id: viewerId } : null }) },
  }, atTime, { SUPABASE_SERVICE_ROLE_KEY: fixtureServiceKey });
  const observed = async response => ({ response, body: await response.json(), calls: db.calls, rpcCalls });
  return {
    auth: apiLoad('@/lib/dating-1on1-impressions'),
    get: async () => {
      const result = await observed(await apiLoad('@/app/api/dating/1on1/recommendations/my/route').GET(new Request('http://localhost/api/dating/1on1/recommendations/my')));
      if (result.response.ok) assert.equal(apiLoad('@/lib/dating-1on1-refresh-response').isOneOnOneRecommendationPayload(result.body), true);
      return result;
    },
    replace: async (body, origin = 'http://localhost') => observed(await apiLoad('@/app/api/dating/1on1/recommendations/replace/route').POST(new Request('http://localhost/api/dating/1on1/recommendations/replace', {
      method: 'POST', headers: { host: 'localhost', origin }, body: JSON.stringify(body),
    }))),
    availability: async (group, patch = {}, receipt, checkedThrough) => {
      const query = new URLSearchParams({ source_card_id: group.source_card_id, generation_key: group.single_refresh_generation, ...patch });
      return observed(await apiLoad('@/app/api/dating/1on1/recommendations/replace/route').GET(new Request(`http://localhost/api/dating/1on1/recommendations/replace?${query}`, {
        headers: typeof receipt === 'string' ? { 'X-Jimtul-Candidate-Receipt': receipt,
          ...(typeof checkedThrough === 'string' ? { 'X-Jimtul-Candidate-Checked-Through': checkedThrough } : {}) } : undefined,
      })));
    },
  };
}
const singleQuota = group => Object.fromEntries(['refresh_remaining', 'refresh_bonus_remaining', 'refresh_used_count', 'refresh_used_at', 'refresh_limit', 'next_refresh_at', 'can_refresh'].map(key => [key, group[key]]));
const payloadForSingle = (group, cardId) => ({ source_card_id: group.source_card_id, candidate_card_id: cardId,
  generation_key: group.single_refresh_generation, impression_ticket: group.impression_ticket });
const noWrites = calls => calls.every(q => !q.insert && !q.update && !q.delete);

for (const mode of ['fresh', 'seen', 'none']) test(`age_range: single replacement honors the filter and preserves full quota (${mode})`, async () => {
  const f = singleFixture(18);
  const [blocked, pending, candidate] = f.cards.slice(13);
  const donor = f.cards[0];
  for (const c of [donor, blocked, pending]) c.birth_year = 2000;
  if (mode !== 'none') candidate.birth_year = 2000;
  candidate.region = '부산'; // Younger and farther than the many nearby, out-of-range options.
  f.tables.dating_user_blocks = [{ blocker_user_id: blocked.user_id, blocked_user_id: f.own.user_id }];
  f.tables.dating_1on1_match_proposals = [pair({ source_card_id: f.own.id, source_user_id: f.own.user_id,
    candidate_card_id: pending.id, candidate_user_id: pending.user_id, state: 'source_selected' })];
  if (mode === 'seen') f.tables.dating_1on1_candidate_impressions.push({ viewer_user_id: f.own.user_id,
    candidate_user_id: candidate.user_id, first_seen_at: new Date(now - day).toISOString() });
  const [before] = (await singleReaders(f).get()).body.items;
  assert.ok(before.single_refresh_candidate_ids.includes(donor.id));
  const snapshot = structuredClone(f.tables);
  const result = await singleReaders(f, { atTime: now + 1, rpc: (args, name) => {
    assert.equal(name, mode === 'seen' ? FALLBACK_SWAP_RPC : FRESH_SWAP_RPC);
    assert.equal(args.p_to_candidate_card_id, candidate.id);
    f.tables[SWAPS].push({ user_id: f.own.user_id, source_card_id: f.own.id, generation_key: args.p_generation_key,
      from_candidate_card_id: args.p_from_candidate_card_id, to_candidate_card_id: args.p_to_candidate_card_id,
      to_candidate_user_id: candidate.user_id, created_at: new Date(now + 1).toISOString() });
    return { data: { ok: true, code: 'swapped' }, error: null };
  }}).replace({ ...payloadForSingle(before, donor.id), age_range: { min: null, max: 27 } });
  const unchanged = mode === 'none';
  assert.equal(result.response.status, unchanged ? 409 : 200, JSON.stringify(result.body));
  assert.equal(result.body.code, unchanged ? 'NO_UNSEEN_CANDIDATE' : undefined);
  assert.equal(result.rpcCalls.length, unchanged ? 0 : 1);
  assert.equal(f.tables[SWAPS].length, unchanged ? 0 : 1);
  assert.ok(noWrites(result.calls));
  assert.deepEqual({ ...f.tables, [SWAPS]: [] }, snapshot);
  const [after] = (await singleReaders(f, { atTime: now + 2 }).get()).body.items;
  assert.deepEqual(ids(after.recommendations), ids(before.recommendations).map(id => !unchanged && id === donor.id ? candidate.id : id));
  assert.deepEqual(ids(after.admin_recommendations), ids(before.admin_recommendations));
  assert.deepEqual(singleQuota(after), singleQuota(before));
});

function preferredFitFixture(size = 26) {
  const f = singleFixture(size);
  f.tables.dating_1on1_candidate_impressions = f.cards.slice(0,6).map(c => ({ viewer_user_id:f.own.user_id,
    candidate_user_id:c.user_id, first_seen_at:new Date(now-2*day).toISOString() }));
  return f;
}

test('preferred-fit GET improves only three repeated visible slots, nearest first, with real receipt and no writes', async () => {
  const f = preferredFitFixture(), prior = f.cards.slice(0,10), extra = f.cards.slice(10,13);
  const [seen, blocked, hidden, handled, favorite, incompatible, unlocated, distant, closest, near, third, fourth] = f.cards.slice(13);
  const older = { ...seen, id:localId(801), status:'rejected' };
  f.tables.dating_1on1_cards.push(older);
  f.tables.dating_1on1_recommendation_page_history.push({ ...f.saved, refreshed_at:new Date(now-3*day).toISOString(),
    main_candidate_ids:[older.id], extra_candidate_ids:[] });
  f.tables.dating_user_blocks = [{ blocker_user_id:f.own.user_id, blocked_user_id:blocked.user_id }];
  f.tables.dating_1on1_candidate_hides = [{ id:'hide-'+hidden.id, user_id:f.own.user_id,
    candidate_user_id:hidden.user_id,candidate_card_id:hidden.id,created_at:new Date(now-2*3600000).toISOString() }];
  f.tables.dating_1on1_match_proposals = [pair({ source_card_id:f.own.id, source_user_id:f.own.user_id,
    candidate_card_id:handled.id,candidate_user_id:handled.user_id,state:'source_selected' })];
  f.tables.dating_1on1_candidate_favorites = [{ user_id:f.own.user_id,source_card_id:f.own.id,candidate_card_id:favorite.id }];
  incompatible.birth_year=1980; unlocated.region='위치 미등록'; distant.region='부산';
  closest.region='서울 강남구'; near.region='서울 서초구'; third.region='서울 송파구'; fourth.region='경기 수원시';
  f.cards.at(-1).region='제주';
  const snapshot=structuredClone(f.tables), reader=singleReaders(f);
  const result=await reader.get();
  assert.equal(result.response.status,200,JSON.stringify(result.body));
  const [group]=result.body.items, promoted=group.recommendations.filter(c=>!f.saved.main_candidate_ids.includes(c.id));
  const distance=load('@/lib/region-distance').getRegionDistanceMeta;
  const expected=[closest,near,third].sort((a,b)=>distance(f.own.region,a.region).distanceKm-distance(f.own.region,b.region).distanceKm);
  assert.deepEqual(ids(promoted),ids(expected));
  assert.equal(group.recommendations.length,10);
  assert.deepEqual(ids(group.admin_recommendations),ids(extra));
  assert.deepEqual(ids(group.favorite_candidates),[favorite.id]);
  assert.ok(prior.slice(6).every(c=>group.recommendations.some(d=>d.id===c.id)), 'good previously unseen profiles stay');
  assert.ok(group.single_refresh_generation);
  assert.ok(group.single_refresh_candidate_ids.every(id=>group.recommendations.some(d=>d.id===id) && !ids(promoted).includes(id)));
  const receipt=reader.auth.verifyImpressionTicket(group.impression_ticket,f.own.user_id,ids(promoted),now);
  assert.deepEqual(receipt.cards,[...ids(group.recommendations),...ids(extra)]);
  assert.ok(!receipt.cards.includes(hidden.id), 'a person hidden before this generation is never on the deck');
  assert.equal(result.rpcCalls.length,0); assert.ok(noWrites(result.calls)); assert.deepEqual(f.tables,snapshot);

  // A fresh acknowledgement cannot advance the reserved cohort to candidate #4.
  f.tables.dating_1on1_candidate_impressions.push({ viewer_user_id:f.own.user_id,candidate_user_id:expected[0].user_id,
    first_seen_at:new Date(now+1).toISOString() });
  const [again]=(await singleReaders(f,{ atTime:now+1000 }).get()).body.items;
  assert.deepEqual(ids(again.recommendations),ids(group.recommendations),
    'the same bounded replacements stay put after acknowledgement without expanding browsing');
  assert.deepEqual(singleQuota(again),singleQuota(group));
  assert.equal(again.single_refresh_generation,group.single_refresh_generation);
  f.tables.dating_1on1_expansion_batches=[{ user_id:f.own.user_id,
    day_key:load('@/lib/weekly').getKstDateString(new Date(now)),candidate_ids:[expected[0].id] }];
  const [afterExpansion]=(await singleReaders(f,{ atTime:now+1001 }).get()).body.items;
  assert.ok(!afterExpansion.recommendations.some(c=>c.id===expected[0].id));
  assert.ok(afterExpansion.recommendations.some(c=>c.id===fourth.id), 'known expanded candidates do not occupy an overlay slot');
});

test('preferred-fit GET handles age mismatch without impressions and skips incomplete exposure data', async () => {
  const f=singleFixture(18);
  f.tables.dating_1on1_candidate_impressions=[];
  const poor=f.cards.slice(0,5); for(const c of poor)c.birth_year=1980;
  const weakNoPhoto=f.cards[13]; weakNoPhoto.photo_paths=[];
  const [group]=(await singleReaders(f).get()).body.items;
  assert.equal(group.recommendations.length,10,'unusable photo never consumes the donor');
  assert.ok(!group.recommendations.some(c=>c.id===weakNoPhoto.id));
  assert.equal(group.recommendations.filter(c=>poor.some(p=>p.id===c.id)).length,2);
  const failure={ data:null,error:{ code:'XX000',message:'fictional DB error' } };
  const fail=({table,fields})=>table==='dating_1on1_expansion_batches' && fields==='candidate_ids,day_key'?failure:null;
  const [ordinary]=(await singleReaders(f,{intercept:fail}).get()).body.items;
  assert.deepEqual(ids(ordinary.recommendations),f.saved.main_candidate_ids);
  assert.deepEqual(singleQuota(ordinary),singleQuota(group));
  const db=mockDatabase(f.tables,fail);
  const real=createLoader({},now)('@/lib/dating-1on1-recommendation-service');
  const plan=await real.loadOneOnOneRecommendations(db,{id:f.own.user_id},{sourceCardId:f.own.id,at:new Date(now).toISOString()});
  assert.equal(plan.status,200,'optional history outage does not lock standard refresh');
  assert.equal((await plan.json()).plan.changed_candidate_count,0,'uncertain potential overlay members cannot cause a quota charge');
  assert.ok(noWrites(db.calls));
});

test('preferred-fit hiding then unhiding a promoted candidate holds its slot without touching neighbors', async () => {
  const f=preferredFitFixture(18);
  const [before]=(await singleReaders(f).get()).body.items;
  const promoted=before.recommendations.find(c=>!f.saved.main_candidate_ids.includes(c.id));
  assert.ok(promoted);
  f.tables.dating_1on1_candidate_hides=[{ id:'hide-'+promoted.id, user_id:f.own.user_id,
    candidate_user_id:promoted.user_id, candidate_card_id:promoted.id, created_at:new Date(now+1).toISOString() }];
  const reader=singleReaders(f,{atTime:now+2});
  const snapshot=structuredClone(f.tables);
  const hidden=await reader.get(), [after]=hidden.body.items;
  assert.deepEqual(ids(after.recommendations),ids(before.recommendations).filter(id=>id!==promoted.id));
  assert.deepEqual(ids(after.admin_recommendations),ids(before.admin_recommendations));
  assert.deepEqual(singleQuota(after),singleQuota(before));
  assert.equal(after.single_refresh_generation,before.single_refresh_generation);
  assert.equal(reader.auth.verifyImpressionTicket(after.impression_ticket,f.own.user_id,[promoted.id],now+2),null);
  assert.ok(!hidden.calls.some(q=>q.fields.includes('photo_paths') &&
    q.filters.some(([op, field, value])=>op==='in' && field==='id' && value.includes(promoted.id))),
    'a reserved hidden replacement must not be hydrated');
  assert.equal(hidden.rpcCalls.length,0); assert.ok(noWrites(hidden.calls)); assert.deepEqual(f.tables,snapshot);
  f.tables.dating_1on1_candidate_hides=[];
  const [restored]=(await singleReaders(f,{atTime:now+3}).get()).body.items;
  assert.deepEqual(ids(restored.recommendations),ids(before.recommendations));
  const promotedIndex=before.recommendations.findIndex(c=>c.id===promoted.id);
  const canonicalDonor=f.cards.find(c=>c.id===f.saved.main_candidate_ids[promotedIndex]);
  assert.ok(canonicalDonor);
  f.tables.dating_1on1_candidate_hides=[{ id:'hide-'+canonicalDonor.id,user_id:f.own.user_id,
    candidate_user_id:canonicalDonor.user_id,candidate_card_id:canonicalDonor.id,created_at:new Date(now+4).toISOString() }];
  const [hiddenDonor]=(await singleReaders(f,{atTime:now+5}).get()).body.items;
  assert.deepEqual(ids(hiddenDonor.recommendations),ids(before.recommendations).filter(id=>id!==promoted.id),
    'a current-generation hide on an earlier view of the original donor also leaves that same slot empty');
});

test('preferred-fit widens at most 180km only without local unseen choices and labels the shown cards', async () => {
  const f=preferredFitFixture(17);
  const repeatedLocal=f.cards.slice(0,3);
  f.cards[3].region='대전';
  f.cards[4].birth_year=1980;
  f.cards[13].region='대전';
  f.cards[14].region='강릉';
  f.cards[15].region='부산';
  f.cards[16].region='위치 미등록';
  const expected=[f.cards[13],f.cards[14]];
  const [group]=(await singleReaders(f).get()).body.items;
  const shown=group.recommendations.filter(c=>ids(expected).includes(c.id));
  assert.deepEqual(new Set(ids(shown)),new Set(ids(expected)));
  assert.ok(shown.every(c=>c.recommendation_region_widened));
  assert.equal(group.recommendation_region_widened,true);
  assert.ok(repeatedLocal.every(c=>group.recommendations.some(d=>c.id===d.id)), 'widening never displaces a compatible local incumbent');
  assert.ok(!group.recommendations.some(c=>[f.cards[15].id,f.cards[16].id].includes(c.id)));
  f.cards[15].region='서울 강남구';
  const [local]=(await singleReaders(f).get()).body.items;
  assert.ok(local.recommendations.some(c=>c.id===f.cards[15].id));
  assert.ok(!local.recommendations.some(c=>ids(expected).includes(c.id)), 'one qualifying local is enough to keep the overlay local');
});

test('ordinary refresh does not charge for the exact preferred-fit people already on screen', async () => {
  const f=preferredFitFixture(16);
  const snapshot=structuredClone(f.tables);
  const [group]=(await singleReaders(f).get()).body.items;
  const allShown=[...group.recommendations,...group.admin_recommendations];
  assert.equal(group.recommendations.filter(c=>!f.saved.main_candidate_ids.includes(c.id)).length,3);
  const db=mockDatabase(f.tables);
  const real=createLoader({},now)('@/lib/dating-1on1-recommendation-service');
  const response=await real.loadOneOnOneRecommendations(db,{id:f.own.user_id},{sourceCardId:f.own.id,at:new Date(now).toISOString()});
  assert.equal(response.status,200);
  const {plan}=await response.json();
  assert.equal(plan.changed_candidate_count,0);
  assert.deepEqual(new Set(plan.monitor.before_user_ids),new Set(allShown.map(c=>c.user_id)));
  assert.ok(noWrites(db.calls)); assert.deepEqual(f.tables,snapshot);
});

function expectSingleAvailability(result, group, available, fixtureData, snapshot, refreshList = false) {
  assert.equal(result.response.status, 200, JSON.stringify(result.body));
  assert.deepEqual(result.body, { available, generation_key: group.single_refresh_generation, ...(refreshList ? { refresh_list: true } : {}) },
    'the response contains no candidate IDs, profile, photos, phone, or match data');
  assert.match(result.response.headers.get('cache-control') ?? '', /private/);
  assert.match(result.response.headers.get('cache-control') ?? '', /no-store/);
  assert.equal(result.rpcCalls.length, 0, 'availability never attempts a swap, usage debit, or matching write');
  assert.ok(noWrites(result.calls));
  assert.deepEqual(fixtureData.tables, snapshot);
}

test('single-slot availability is read-only and notices a fresh eligible registration on the same generation', async () => {
  const f = singleFixture(13);
  const [group] = (await singleReaders(f).get()).body.items;
  assert.ok(group.single_refresh_generation);
  const before = structuredClone(f.tables);
  expectSingleAvailability(await singleReaders(f).availability(group), group, false, f, before);
  // This compatible newcomer is beyond the automatic page's 90km band but
  // within the supported replacement radius; it is not counted as available
  // if it was instead already inserted into the visible page.
  const fresh = { ...f.cards[0], id: localId(880), user_id: localId(881), phone: '+821099911777', region: '대전',
    created_at: new Date(now + 20).toISOString(), photo_paths: [`${localId(881)}/photo.webp`] };
  f.tables.dating_1on1_cards.push(fresh);
  f.tables.profiles.push({ user_id: fresh.user_id, phone_e164: fresh.phone, is_banned: false, phone_verified: true });
  const reader = singleReaders(f, { atTime: now + 50 });
  const [latestGroup] = (await reader.get()).body.items;
  assert.equal(latestGroup.single_refresh_generation, group.single_refresh_generation);
  assert.ok(![...latestGroup.recommendations, ...latestGroup.admin_recommendations].some(c => c.id === fresh.id));
  assert.deepEqual(singleQuota(latestGroup), singleQuota(group));
  const after = structuredClone(f.tables);
  expectSingleAvailability(await singleReaders(f, { atTime: now + 50 }).availability(group), group, true, f, after);
});

test('single-slot availability with an authentic prior receipt can detect a newcomer already in the canonical list', async () => {
  const f = singleFixture(13);
  const [before] = (await singleReaders(f).get()).body.items;
  const probeCandidate = before.single_refresh_candidate_ids[0];
  const fresh = { ...f.cards[0], id: localId(887), user_id: localId(888), phone: '+821099911778',
    created_at: new Date(now + 20).toISOString(), photo_paths: [`${localId(888)}/photo.webp`] };
  f.tables.dating_1on1_cards.push(fresh);
  f.tables.profiles.push({ user_id: fresh.user_id, phone_e164: fresh.phone, is_banned: false, phone_verified: true });
  const reader = singleReaders(f, { atTime: now + 50 });
  const [current] = (await reader.get()).body.items;
  assert.equal(current.single_refresh_generation, before.single_refresh_generation);
  assert.ok(current.recommendations.some(c => c.id === fresh.id), 'newcomer is already on the current server list');
  assert.ok(current.single_refresh_candidate_ids.includes(probeCandidate), 'repeated card from the old list is still otherwise eligible');
  const snapshot = structuredClone(f.tables);
  const params = { probe_candidate_id: probeCandidate };
  expectSingleAvailability(await singleReaders(f, { atTime: now + 50 }).availability(before), before, false, f, snapshot);
  expectSingleAvailability(await singleReaders(f, { atTime: now + 50 }).availability(before, params, before.impression_ticket), before, true, f, snapshot, true);
  expectSingleAvailability(await singleReaders(f, { atTime: now + 50 }).availability(before, params, current.impression_ticket), before, false, f, snapshot);
  const wrongReceipt = reader.auth.createImpressionTicket(f.own.user_id, f.own.id, [before.admin_recommendations[0].id]);
  const denied = await singleReaders(f, { atTime: now + 50 }).availability(before, params, wrongReceipt);
  assert.equal(denied.response.status, 409);
  assert.equal(denied.calls.length, 0);
  assert.equal(denied.rpcCalls.length, 0);
  assert.deepEqual(f.tables, snapshot);
});

test('an idle signed-deck availability check reads only the owned card, viewer profile and one new registration ID', async () => {
  const f = singleFixture(13);
  const [group] = (await singleReaders(f).get()).body.items;
  const patch = { probe_candidate_id: group.single_refresh_candidate_ids[0] };
  const snap = structuredClone(f.tables);
  const result = await singleReaders(f, { atTime: now + 300_000 }).availability(group, patch, group.impression_ticket);
  expectSingleAvailability(result, group, false, f, snap);
  assert.equal(result.calls.length, 3);
  const arrival = result.calls.find(call => call.table === 'dating_1on1_cards' && call.fields === 'id');
  assert.ok(arrival);
  assert.equal(arrival.to, 0, 'no more than one row');
  assert.deepEqual(arrival.filters.find(([op, field]) => op === 'gt' && field === 'created_at'),
    ['gt', 'created_at', new Date(now).toISOString()]);
  assert.ok(result.calls.filter(call => call.table === 'profiles').every(call =>
    call.filters.some(([op, field, value]) => op === 'in' && field === 'user_id' && value.length === 1 && value[0] === f.own.user_id)));
});

test('a signed-deck arrival is only a hint: blocked new registrations never become an availability notice', async () => {
  const f = singleFixture(13);
  const [group] = (await singleReaders(f).get()).body.items;
  const fresh = { ...f.cards[0], id: localId(891), user_id: localId(892), phone: '+821099911779',
    created_at: new Date(now + 20).toISOString(), photo_paths: [`${localId(892)}/photo.webp`] };
  f.tables.dating_1on1_cards.push(fresh);
  f.tables.profiles.push({ user_id: fresh.user_id, phone_e164: fresh.phone, is_banned: false, phone_verified: true });
  f.tables.dating_user_blocks = [{ blocker_user_id: fresh.user_id, blocked_user_id: f.own.user_id }];
  const snap = structuredClone(f.tables);
  const patch = { probe_candidate_id: group.single_refresh_candidate_ids[0] };
  const result = await singleReaders(f, { atTime: now + 300_000 }).availability(group, patch, group.impression_ticket);
  expectSingleAvailability(result, group, false, f, snap);
  assert.ok(result.calls.some(call => call.table === 'dating_user_blocks'), 'possible arrival must enter the existing eligibility check');
  const cutoff = result.response.headers.get('x-jimtul-candidate-checked-through');
  assert.equal(cutoff, String(now + 300_000));
  const next = await singleReaders(f, { atTime: now + 480_000 }).availability(group, patch, group.impression_ticket, cutoff);
  expectSingleAvailability(next, group, false, f, snap);
  assert.equal(next.calls.length, 3, 'the same unusable registration does not repeatedly trigger a full read');
  const future = await singleReaders(f, { atTime: now + 480_000 }).availability(group, patch, group.impression_ticket, String(now + 500_000));
  expectSingleAvailability(future, group, false, f, snap);
  assert.ok(future.calls.some(call => call.table === 'dating_user_blocks'), 'invalid future cutoff cannot skip authoritative checking');
});

test('candidate viewing options sort/filter only the supplied cards and preserve normal order when reset', () => {
  const { DEFAULT_CANDIDATE_VIEW, readCandidateViewRange, selectCandidateView } = load('@/lib/dating-1on1-candidate-view');
  const candidate = (id, age, region) => ({id, age, region});
  const cards = [candidate('far', 30, '부산 해운대구'), candidate('unknown', null, '미입력'),
    candidate('local', 28, '서울 강남구'), candidate('neighbor', 35, '경기 성남시')];
  const original = ids(cards);
  const view = options => ids(selectCandidateView(cards, '서울 강남구', options, item => item.age));
  assert.deepEqual(view(DEFAULT_CANDIDATE_VIEW), original);
  assert.deepEqual(view({ minAge: '28', maxAge: '30', nearbyFirst: true }), ['local', 'far']);
  assert.deepEqual(view({ minAge: '', maxAge: '', nearbyFirst: true }), ['local', 'neighbor', 'far', 'unknown']);
  assert.deepEqual(view({ minAge: '31', maxAge: '30', nearbyFirst: false }), original);
  assert.equal(readCandidateViewRange({ minAge: '20.5', maxAge: '30', nearbyFirst: false }).valid, false);
  assert.deepEqual(ids(cards), original, 'do not mutate the server-issued list');
});

test('single-slot availability honors active revisions, hides, and blocks rather than counting stale members', async () => {
  const f = singleFixture(17);
  const [hidden, blocked, olderRevision, held] = f.cards.slice(13);
  held.status = 'rejected';
  const latestRevision = { ...olderRevision, id: localId(885), region: '부산', photo_paths: [], created_at: '2026-01-02T00:00:00Z' };
  f.tables.dating_1on1_cards.push(latestRevision);
  f.tables.dating_1on1_candidate_hides = [{ id: localId(886), user_id: f.own.user_id, candidate_user_id: hidden.user_id,
    candidate_card_id: hidden.id, candidate_name: hidden.name, created_at: new Date(now - 10).toISOString() }];
  f.tables.dating_user_blocks = [{ blocker_user_id: blocked.user_id, blocked_user_id: f.own.user_id }];
  const [group] = (await singleReaders(f).get()).body.items;
  for (const [at, available, makeChange] of [
    [now, false, () => {}],
    [now + 100, true, () => { olderRevision.status = 'rejected'; latestRevision.photo_paths = olderRevision.photo_paths; }],
    [now + 200, false, () => { latestRevision.status = 'rejected'; }],
  ]) {
    makeChange();
    const snapshot = structuredClone(f.tables);
    expectSingleAvailability(await singleReaders(f, { atTime: at }).availability(group), group, available, f, snapshot);
  }
});

test('single-slot availability rejects unauthenticated or stale-source reads without a reply containing any candidate data', async () => {
  const f = singleFixture();
  const [group] = (await singleReaders(f).get()).body.items;
  const snapshot = structuredClone(f.tables);
  for (const [viewerId, patch, expected] of [
    [null, {}, 401],
    [f.own.user_id, { generation_key: 'a'.repeat(64) }, 409],
    [f.own.user_id, { source_card_id: f.cards[0].id }, 409],
  ]) {
    const result = await singleReaders(f, { viewerId }).availability(group, patch);
    assert.equal(result.response.status, expected, JSON.stringify(result.body));
    assert.equal(result.body.available, undefined);
    assert.equal(result.body.items, undefined);
    assert.equal(result.rpcCalls.length, 0);
    assert.ok(noWrites(result.calls));
    assert.deepEqual(f.tables, snapshot);
  }
});

test('single-slot availability uses a rolling ten-per-24h ceiling without reading it as full-refresh quota', async () => {
  const f = singleFixture(14);
  f.tables.dating_1on1_refresh_compensations = [];
  const [group] = (await singleReaders(f).get()).body.items;
  assert.equal(group.refresh_remaining, 0, 'normal quota is already spent');
  const older = new Date(now - day - 1).toISOString();
  const recent = new Date(now - day + 60_000).toISOString();
  for (let index = 0; index < 10; index++) f.tables[SWAPS].push({
    user_id: f.own.user_id, source_card_id: localId(900 + index), generation_key: '1'.repeat(64),
    from_candidate_card_id: localId(910 + index), to_candidate_card_id: localId(920 + index), to_candidate_user_id: localId(930 + index),
    created_at: index === 0 ? older : recent,
  });
  const snapshot = structuredClone(f.tables);
  expectSingleAvailability(await singleReaders(f).availability(group), group, true, f, snapshot);
  f.tables[SWAPS][0].created_at = new Date(now - 1000).toISOString();
  const capped = structuredClone(f.tables);
  expectSingleAvailability(await singleReaders(f).availability(group), group, false, f, capped);
  const [after] = (await singleReaders(f).get()).body.items;
  assert.deepEqual(singleQuota(after), singleQuota(group));
});

test('single-slot GET only exposes tried, visible normal candidates, not extra cards, and authors no writes', async () => {
  const f = singleFixture();
  const hidden = f.cards[2];
  f.tables.dating_1on1_candidate_hides = [{ id: localId(800), user_id: f.own.user_id, candidate_user_id: hidden.user_id,
    candidate_card_id: hidden.id, candidate_name: hidden.name, created_at: new Date(now - 1).toISOString() }];
  const snapshot = structuredClone(f.tables), reader = singleReaders(f);
  const actual = await reader.get();
  assert.equal(actual.response.status, 200);
  const [group] = actual.body.items;
  assert.equal(typeof group.single_refresh_generation, 'string');
  assert.deepEqual(group.single_refresh_candidate_ids, ids(f.cards.slice(0, 4).filter(card => card.id !== hidden.id)));
  assert.ok(group.single_refresh_candidate_ids.every(id => ids(group.recommendations).includes(id) && !ids(group.admin_recommendations).includes(id)));
  assert.ok(reader.auth.verifyImpressionTicket(group.impression_ticket, f.own.user_id, group.single_refresh_candidate_ids));
  assert.equal(group.recommendations.length, 9, 'hiding still leaves a vacancy, not an automatic fill');
  assert.equal(actual.rpcCalls.length, 0);
  assert.ok(noWrites(actual.calls));
  assert.deepEqual(f.tables, snapshot);
});

for (const code of ['42P01', 'PGRST205', '57014']) test(`single-slot missing/unavailable table ${code} leaves existing GET and quota unchanged`, async () => {
  const f = singleFixture();
  const [enabled] = (await singleReaders(f).get()).body.items;
  const result = await singleReaders(f, { intercept: q => q.table === SWAPS ? { data: null, error: { code } } : null }).get();
  assert.equal(result.response.status, 200);
  const [old] = result.body.items;
  assert.ok(old.single_refresh_generation == null && !(old.single_refresh_candidate_ids?.length), 'the component cannot show an unusable button');
  assert.deepEqual(ids(old.recommendations), ids(enabled.recommendations));
  assert.deepEqual(ids(old.admin_recommendations), ids(enabled.admin_recommendations));
  assert.deepEqual(singleQuota(old), singleQuota(enabled));
  assert.ok(noWrites(result.calls));
});

test('real single-slot POST commits one server-picked unheard person and GET preserves every other slot, favorite, extra, and quota', async () => {
  const f = singleFixture(22);
  const [blocked, hidden, seen, handled, favorite, farther, wanted] = f.cards.slice(13);
  const recreated = { ...seen, id: localId(999), created_at: '2026-01-02T00:00:00Z' };
  f.tables.dating_1on1_cards.push(recreated);
  f.tables.dating_user_blocks = [{ blocker_user_id: blocked.user_id, blocked_user_id: f.own.user_id }];
  f.tables.dating_1on1_candidate_hides = [{ id: localId(800), user_id: f.own.user_id, candidate_user_id: hidden.user_id,
    candidate_card_id: hidden.id, candidate_name: hidden.name, created_at: new Date(now - 1).toISOString() }];
  f.tables.dating_1on1_candidate_impressions.push({ viewer_user_id: f.own.user_id, candidate_user_id: seen.user_id,
    first_seen_at: new Date(now - 3 * 3600000).toISOString() });
  f.tables.dating_1on1_match_proposals = [pair({ source_card_id: f.own.id, source_user_id: f.own.user_id,
    candidate_card_id: handled.id, candidate_user_id: handled.user_id, state: 'source_selected' })];
  f.tables.dating_1on1_candidate_favorites = [{ user_id: f.own.user_id, source_card_id: f.own.id, candidate_card_id: favorite.id,
    created_at: new Date(now - 2 * 3600000).toISOString() }];
  farther.region = '부산';
  for (const card of f.cards.slice(20)) card.region = '부산';
  const [before] = (await singleReaders(f).get()).body.items;
  const donor = before.recommendations[1].id;
  const expectedAt = now + 500;
  const snapshot = structuredClone(f.tables);
  const write = singleReaders(f, { atTime: expectedAt, rpc: args => {
    assert.equal(args.p_user_id, f.own.user_id);
    assert.equal(args.p_source_card_id, f.own.id);
    assert.equal(args.p_generation_key, before.single_refresh_generation);
    assert.equal(args.p_from_candidate_card_id, donor);
    assert.equal(args.p_to_candidate_card_id, wanted.id, 'blocked/hidden/seen recreated profiles, active pairs, favorites, or distant alternatives never win');
    assert.equal(Date.parse(args.p_expected_refresh_at), Date.parse(f.saved.refreshed_at));
    const row = { user_id: args.p_user_id, source_card_id: args.p_source_card_id, generation_key: args.p_generation_key,
      from_candidate_card_id: args.p_from_candidate_card_id, to_candidate_card_id: args.p_to_candidate_card_id,
      to_candidate_user_id: wanted.user_id, created_at: new Date(expectedAt).toISOString() };
    f.tables[SWAPS].push(row);
    return { data: { ok: true, code: 'swapped' }, error: null };
  }});
  const replaced = await write.replace({ ...payloadForSingle(before, donor), to_candidate_card_id: blocked.id, refresh_limit: 999 });
  assert.equal(replaced.response.status, 200, JSON.stringify(replaced.body));
  assert.equal(replaced.rpcCalls.length, 1);
  assert.ok(noWrites(replaced.calls), 'all admin writes go through the single atomic RPC');
  for (const atTime of [expectedAt + 1, expectedAt + 1500]) {
    const [after] = (await singleReaders(f, { atTime }).get()).body.items;
    const exact = ids(before.recommendations); exact.splice(1, 1, wanted.id);
    assert.deepEqual(ids(after.recommendations), exact);
    assert.deepEqual(ids(after.admin_recommendations), ids(before.admin_recommendations));
    assert.deepEqual(ids(after.favorite_candidates), ids(before.favorite_candidates));
    assert.deepEqual(singleQuota(after), singleQuota(before));
  }
  const { [SWAPS]: persisted, ...unchanged } = f.tables;
  const { [SWAPS]: previous, ...expected } = snapshot;
  assert.equal(previous.length, 0); assert.equal(persisted.length, 1);
  assert.deepEqual(unchanged, expected, 'matches, cards, saved pages, hidden preferences, credits and quota were not written');
});

test('real single-slot exhausted replacement keeps all candidates and never reaches the atomic write', async () => {
  const f = singleFixture(13);
  const [before] = (await singleReaders(f).get()).body.items;
  assert.equal(before.recommendations.length + before.admin_recommendations.length, f.cards.length, 'every eligible person is already on the screen');
  const snapshot = structuredClone(f.tables);
  const result = await singleReaders(f, { atTime: now + 100 }).replace(payloadForSingle(before, before.recommendations[0].id));
  assert.equal(result.response.status, 409, JSON.stringify(result.body));
  assert.equal(result.body.code, 'NO_UNSEEN_CANDIDATE');
  assert.equal(result.rpcCalls.length, 0);
  assert.ok(noWrites(result.calls));
  const [after] = (await singleReaders(f, { atTime: now + 101 }).get()).body.items;
  assert.deepEqual(ids(after.recommendations), ids(before.recommendations));
  assert.deepEqual(singleQuota(after), singleQuota(before));
  assert.deepEqual(f.tables, snapshot);
});

test('single-slot shows the best off-list prior view with no quota change, without reporting it as new availability', async () => {
  const f = singleFixture(18);
  const [recentlySeen, leastRecentlySeen, distant, favorite, blocked] = f.cards.slice(13);
  recentlySeen.region = leastRecentlySeen.region = '경기 수원시';
  distant.region = '부산';
  favorite.region = blocked.region = f.own.region;
  f.tables.dating_1on1_candidate_favorites = [{ user_id: f.own.user_id, source_card_id: f.own.id, candidate_card_id: favorite.id,
    created_at: new Date(now - day).toISOString() }];
  f.tables.dating_user_blocks = [{ blocker_user_id: blocked.user_id, blocked_user_id: f.own.user_id }];
  for (const [member, daysAgo] of [[recentlySeen, 2], [leastRecentlySeen, 5], [distant, 12], [favorite, 14], [blocked, 15]]) {
    f.tables.dating_1on1_candidate_impressions.push({ viewer_user_id: f.own.user_id, candidate_user_id: member.user_id,
      first_seen_at: new Date(now - daysAgo * day).toISOString() });
  }
  const [before] = (await singleReaders(f).get()).body.items;
  const donorId = before.single_refresh_candidate_ids[1];
  assert.ok(donorId);
  assert.ok(!ids(before.recommendations).includes(leastRecentlySeen.id));
  const snapshot = structuredClone(f.tables);
  const requestArgs = payloadForSingle(before, donorId);
  const atTime = now + 500;
  expectSingleAvailability(await singleReaders(f, { atTime }).availability(before, { probe_candidate_id: donorId }, before.impression_ticket),
    before, false, f, snapshot);

  const legacy = await singleReaders(f, { atTime, rpc: (args, name) => {
    assert.equal(name, FALLBACK_SWAP_RPC);
    assert.equal(args.p_to_candidate_card_id, leastRecentlySeen.id);
    return { data: null, error: { code: 'PGRST202' } };
  }}).replace(requestArgs);
  assert.equal(legacy.response.status, 409, JSON.stringify(legacy.body));
  assert.equal(legacy.body.code, 'NO_UNSEEN_CANDIDATE');
  assert.equal(legacy.rpcCalls.length, 1);
  assert.ok(noWrites(legacy.calls));
  assert.deepEqual(f.tables, snapshot, 'a pre-fallback DB preserves the list and never retries via the old RPC');

  const result = await singleReaders(f, { atTime, rpc: (args, name) => {
    assert.equal(name, FALLBACK_SWAP_RPC);
    assert.equal(args.p_from_candidate_card_id, donorId);
    assert.equal(args.p_to_candidate_card_id, leastRecentlySeen.id, 'comparable profiles prefer the one least recently seen, not a farther or blocked older view');
    assert.equal(args.p_expected_swap_count, 0);
    assert.equal(args.p_expected_swap_latest_at, null);
    f.tables[SWAPS].push({ user_id: args.p_user_id, source_card_id: args.p_source_card_id, generation_key: args.p_generation_key,
      from_candidate_card_id: donorId, to_candidate_card_id: leastRecentlySeen.id,
      to_candidate_user_id: leastRecentlySeen.user_id, created_at: new Date(atTime).toISOString() });
    return { data: { ok: true, code: 'swapped' }, error: null };
  }}).replace(requestArgs);
  assert.equal(result.response.status, 200, JSON.stringify(result.body));
  assert.deepEqual(result.body, { ok: true, changed: true, replacement_kind: 'seen_fallback' });
  assert.equal(result.rpcCalls.length, 1);
  assert.ok(noWrites(result.calls));
  const [after] = (await singleReaders(f, { atTime: atTime + 1 }).get()).body.items;
  assert.deepEqual(ids(after.recommendations), ids(before.recommendations).map(id => id === donorId ? leastRecentlySeen.id : id));
  assert.deepEqual(ids(after.admin_recommendations), ids(before.admin_recommendations));
  assert.deepEqual(ids(after.favorite_candidates), ids(before.favorite_candidates));
  assert.deepEqual(after.single_refresh_candidate_ids, before.single_refresh_candidate_ids.filter(id => id !== donorId),
    'a prior-view replacement cannot be swapped again in the same generation, but other eligible slots still can');
  assert.deepEqual(singleQuota(after), singleQuota(before));
  assert.deepEqual({ ...f.tables, [SWAPS]: [] }, snapshot, 'the guarded overlay is the only write');

  const replacementPhotos = leastRecentlySeen.photo_paths;
  leastRecentlySeen.photo_paths = [];
  const [afterPhotoRemoved] = (await singleReaders(f, { atTime: atTime + 2 }).get()).body.items;
  assert.deepEqual(ids(afterPhotoRemoved.recommendations), ids(before.recommendations),
    'the same slot keeps the eligible original when the replacement loses all photos');
  assert.deepEqual(singleQuota(afterPhotoRemoved), singleQuota(before));
  leastRecentlySeen.photo_paths = replacementPhotos;

  f.tables.dating_user_blocks.push({ blocker_user_id: leastRecentlySeen.user_id, blocked_user_id: f.own.user_id });
  const [afterBlock] = (await singleReaders(f, { atTime: atTime + 3 }).get()).body.items;
  assert.deepEqual(ids(afterBlock.recommendations), ids(before.recommendations),
    'if the replacement later blocks the viewer, reuse the safe original instead of leaving a vacancy');
  assert.deepEqual(singleQuota(afterBlock), singleQuota(before));

  const donor = f.cards.find(card => card.id === donorId);
  f.tables.dating_1on1_candidate_hides = [{ user_id: f.own.user_id, candidate_user_id: donor.user_id,
    candidate_card_id: donorId, created_at: new Date(atTime + 4).toISOString() }];
  const [afterHide] = (await singleReaders(f, { atTime: atTime + 5 }).get()).body.items;
  assert.deepEqual(ids(afterHide.recommendations), ids(before.recommendations).filter(id => id !== donorId),
    'never restore a hidden original');
  assert.deepEqual(singleQuota(afterHide), singleQuota(before));
});

test('single-slot does not take a candidate from today’s open expansion batch', async () => {
  const f = singleFixture(15);
  const [alreadyOnScreen, olderView] = f.cards.slice(13);
  alreadyOnScreen.region = f.own.region;
  olderView.region = '대전';
  const { getKstDateString } = load('@/lib/weekly');
  f.tables.dating_1on1_expansion_batches = [
    { user_id: f.own.user_id, day_key: getKstDateString(new Date(now)), candidate_ids: [alreadyOnScreen.id] },
    { user_id: f.own.user_id, day_key: getKstDateString(new Date(now - 2 * day)), candidate_ids: [olderView.id] },
  ];
  const [group] = (await singleReaders(f).get()).body.items;
  const before = structuredClone(f.tables);
  const response = await singleReaders(f, { atTime: now + 30, rpc: (args, name) => {
    assert.equal(name, FALLBACK_SWAP_RPC);
    assert.equal(args.p_to_candidate_card_id, olderView.id, 'an older batch may rotate back in; today’s open batch stays independent');
    return { data: { ok: true, code: 'swapped' }, error: null };
  } }).replace(payloadForSingle(group, group.single_refresh_candidate_ids[0]));
  assert.deepEqual(response.body, { ok: true, changed: true, replacement_kind: 'seen_fallback' });
  assert.equal(response.rpcCalls.length, 1);
  assert.deepEqual(f.tables, before);
});

for (const nearestAvailable of [true, false]) test(`single-slot radius expands only after closer usable candidates are exhausted (${nearestAvailable})`, async () => {
  const f = singleFixture(15);
  const [nearest, fallback] = f.cards.slice(13);
  nearest.region = '경기 수원시';
  fallback.region = '대전';
  fallback.created_at = '2026-01-02T00:00:00Z'; // Newer doesn't override distance.
  const { getRegionDistanceMeta } = load('@/lib/region-distance');
  const nearKm = getRegionDistanceMeta(f.own.region, nearest.region).distanceKm;
  const nextKm = getRegionDistanceMeta(f.own.region, fallback.region).distanceKm;
  assert.ok(nearKm > 0 && nearKm < 90 && nextKm > 90 && nextKm <= 180, `validate fixture coordinates: ${nearKm} / ${nextKm}`);
  if (!nearestAvailable) nearest.photo_paths = [];
  const [group] = (await singleReaders(f).get()).body.items;
  const snapshot = structuredClone(f.tables);
  const expected = (nearestAvailable ? nearest : fallback).id;
  const result = await singleReaders(f, { atTime: now + 100, rpc: args => {
    assert.equal(args.p_to_candidate_card_id, expected);
    return { data: { ok: true, code: 'swapped' }, error: null };
  }}).replace(payloadForSingle(group, group.recommendations[0].id));
  assert.equal(result.response.status, 200, JSON.stringify(result.body));
  assert.equal(result.rpcCalls.length, 1);
  assert.equal(result.rpcCalls[0].args.p_to_candidate_card_id, expected);
  assert.ok(noWrites(result.calls));
  assert.deepEqual(f.tables, snapshot, 'the only operation that could change state is the simulated atomic swap');
});

for (const mode of ['better-seen', 'similar-fresh', 'seen-without-photos', 'old-schema']) {
  test(`individual refresh balances novelty against fit without changing the regular deck or quota: ${mode}`, async () => {
    const f = singleFixture(16);
    const [nearSeen, farFresh, nearFresh] = f.cards.slice(13);
    nearSeen.region = nearFresh.region = f.own.region;
    nearFresh.birth_year = f.own.birth_year - 2; // Just one year outside the preferred age range.
    farFresh.region = '부산 해운대구';
    if (mode !== 'similar-fresh') nearFresh.status = 'rejected';
    if (mode === 'seen-without-photos') nearSeen.photo_paths = [];
    f.tables.dating_1on1_candidate_impressions.push({ viewer_user_id: f.own.user_id, candidate_user_id: nearSeen.user_id,
      first_seen_at: new Date(now - 2 * day).toISOString() });
    const [before] = (await singleReaders(f).get()).body.items;
    const donorId = before.single_refresh_candidate_ids[0];
    const snapshot = structuredClone(f.tables);
    const expected = { 'better-seen': nearSeen, 'similar-fresh': nearFresh, 'seen-without-photos': farFresh, 'old-schema': farFresh }[mode];
    const expectFresh = expected !== nearSeen;
    const atTime = now + 100;
    expectSingleAvailability(await singleReaders(f, { atTime }).availability(before), before,
      expectFresh && mode !== 'old-schema', f, snapshot);

    const response = await singleReaders(f, { atTime, rpc: (args, name) => {
      if (mode === 'old-schema' && name === FALLBACK_SWAP_RPC) {
        assert.equal(args.p_to_candidate_card_id, nearSeen.id);
        return { data: null, error: { code: 'PGRST202' } };
      }
      assert.equal(name, expectFresh ? FRESH_SWAP_RPC : FALLBACK_SWAP_RPC);
      assert.equal(args.p_to_candidate_card_id, expected.id);
      f.tables[SWAPS].push({ user_id: args.p_user_id, source_card_id: args.p_source_card_id, generation_key: args.p_generation_key,
        from_candidate_card_id: donorId, to_candidate_card_id: expected.id, to_candidate_user_id: expected.user_id,
        created_at: new Date(atTime).toISOString() });
      return { data: { ok: true, code: 'swapped' }, error: null };
    }}).replace(payloadForSingle(before, donorId));
    assert.equal(response.response.status, 200, JSON.stringify(response.body));
    assert.deepEqual(response.body, { ok: true, changed: true, ...(expectFresh ? {} : { replacement_kind: 'seen_fallback' }) });
    assert.equal(response.rpcCalls.length, mode === 'old-schema' ? 2 : 1);
    assert.ok(noWrites(response.calls));
    assert.deepEqual({ ...f.tables, [SWAPS]: [] }, snapshot, 'no writes to the base deck, quota, or proposals');
    const [after] = (await singleReaders(f, { atTime: atTime + 1 }).get()).body.items;
    assert.deepEqual(ids(after.recommendations), ids(before.recommendations).map(id => id === donorId ? expected.id : id));
    assert.deepEqual(ids(after.admin_recommendations), ids(before.admin_recommendations));
    assert.deepEqual(singleQuota(after), singleQuota(before));
  });
}

function detailQueryIds(q, kind = 'any') {
  const light = q.fields === 'id,user_id,sex,birth_year,region,photo_paths';
  return q.table === 'dating_1on1_cards' && q.fields.includes('photo_paths') &&
    (kind === 'any' || (kind === 'light') === light)
    ? q.filters.find(([op, field]) => op === 'in' && field === 'id')?.[2] ?? [] : [];
}

test('single-slot selection continues after a whole batch with missing rows, phone or photos', async () => {
  const f = singleFixture(85);
  const alternatives = f.cards.slice(13);
  const alternativeIds = new Set(ids(alternatives));
  // One full photo-check batch is unusable, even after filtering out the
  // candidates with no phone before the query begins.
  const invalid = alternatives.slice(0, 68);
  const wanted = alternatives[68];
  const droppedDetail = new Set(ids(invalid.slice(0, 4)));
  for (const c of invalid.slice(4, 8)) {
    c.phone = null;
    f.tables.profiles.find(p => p.user_id === c.user_id).phone_e164 = null;
  }
  for (const c of invalid.slice(8)) c.photo_paths = [];
  const [group] = (await singleReaders(f).get()).body.items;
  const snapshot = structuredClone(f.tables);
  const result = await singleReaders(f, { atTime: now + 100, intercept: q => {
    const requested = detailQueryIds(q);
    if (!requested.some(id => droppedDetail.has(id))) return null;
    return { data: f.tables.dating_1on1_cards.filter(row => requested.includes(row.id) && !droppedDetail.has(row.id)), error: null };
  }, rpc: args => {
    assert.equal(args.p_to_candidate_card_id, wanted.id);
    return { data: { ok: true, code: 'swapped' }, error: null };
  }}).replace(payloadForSingle(group, group.recommendations[0].id));
  assert.equal(result.response.status, 200, JSON.stringify(result.body));
  assert.equal(result.rpcCalls.length, 1);
  assert.equal(result.rpcCalls[0].args.p_to_candidate_card_id, wanted.id);
  const batches = result.calls.map(q => detailQueryIds(q, 'light')).map(batch => batch.filter(id => alternativeIds.has(id))).filter(batch => batch.length);
  assert.equal(batches[0].length, 60);
  assert.ok(batches.findIndex(batch => batch.includes(wanted.id)) >= 1, 'the replacement was reached after a failed photo-check batch');
  assert.ok(noWrites(result.calls));
  assert.deepEqual(f.tables, snapshot);
});

test('single-slot finds the usable 49th candidate without hydrating unusable profiles or changing quota', async () => {
  const f = singleFixture(63);
  const alternatives = f.cards.slice(13);
  const alternativeIds = new Set(ids(alternatives));
  for (const c of alternatives.slice(0, 48)) c.photo_paths = [];
  const wanted = alternatives[48];
  const [group] = (await singleReaders(f).get()).body.items;
  const snapshot = structuredClone(f.tables);
  const result = await singleReaders(f, { atTime: now + 100, rpc: (args, name) => {
    assert.equal(name, FRESH_SWAP_RPC);
    assert.equal(args.p_to_candidate_card_id, wanted.id);
    return { data: { ok: true, code: 'swapped' }, error: null };
  }}).replace(payloadForSingle(group, group.recommendations[0].id));
  assert.equal(result.response.status, 200, JSON.stringify(result.body));
  assert.deepEqual(result.body, { ok: true, changed: true });
  assert.equal(result.rpcCalls.length, 1);
  const checks = result.calls.flatMap(q => detailQueryIds(q, 'light')).filter(id => alternativeIds.has(id));
  assert.deepEqual(checks.slice(0, 49), ids(alternatives.slice(0, 49)), 'check candidates beyond the old 48-person cap');
  const hydrated = result.calls.flatMap(q => detailQueryIds(q, 'full')).filter(id => alternativeIds.has(id));
  assert.ok(hydrated.includes(wanted.id));
  assert.ok(hydrated.length <= 12 && hydrated.every(id => ids(alternatives.slice(48)).includes(id)),
    'invalid early alternatives require no detail hydration');
  assert.ok(noWrites(result.calls));
  assert.deepEqual(f.tables, snapshot);
  const [after] = (await singleReaders(f, { atTime: now + 101 }).get()).body.items;
  assert.deepEqual(ids(after.recommendations), ids(group.recommendations));
  assert.deepEqual(singleQuota(after), singleQuota(group));
});

for (const widenBy of ['age', 'distance', 'unknown-distance', 'blocked-only']) {
  test(`single-slot picks the best eligible alternative across age and distance without reviving exclusions: ${widenBy}`, async () => {
    const f = singleFixture(18);
    const [outside, unknown, adjacentAge, hidden, blocked] = f.cards.slice(13);
    outside.region = '부산';
    unknown.region = '알 수 없는 지역';
    adjacentAge.region = hidden.region = blocked.region = f.own.region;
    // Male source is 29; 31 is one year outside the usual range but safe.
    adjacentAge.birth_year = f.own.birth_year - 2;
    const { getRegionDistanceMeta } = load('@/lib/region-distance');
    assert.ok(getRegionDistanceMeta(f.own.region, outside.region).distanceKm > 180);
    assert.equal(getRegionDistanceMeta(f.own.region, unknown.region).distanceKm, null);
    f.tables.dating_1on1_candidate_hides = [{ id: localId(801), user_id: f.own.user_id, candidate_user_id: hidden.user_id,
      candidate_card_id: hidden.id, candidate_name: hidden.name, created_at: new Date(now - 1).toISOString() }];
    f.tables.dating_user_blocks = [{ blocker_user_id: blocked.user_id, blocked_user_id: f.own.user_id }];
    if (widenBy !== 'age') adjacentAge.status = 'rejected';
    if (widenBy === 'unknown-distance' || widenBy === 'blocked-only') outside.status = 'rejected';
    if (widenBy === 'blocked-only') unknown.status = 'rejected';
    const [group] = (await singleReaders(f).get()).body.items;
    const donorId = group.recommendations[0].id;
    const expected = { age: adjacentAge, distance: outside, 'unknown-distance': unknown }[widenBy];
    const snapshot = structuredClone(f.tables);
    const atTime = now + 100;
    const result = await singleReaders(f, { atTime, rpc: expected ? (args, name) => {
      assert.equal(name, FRESH_SWAP_RPC);
      assert.equal(args.p_to_candidate_card_id, expected.id);
      f.tables[SWAPS].push({ user_id: args.p_user_id, source_card_id: args.p_source_card_id, generation_key: args.p_generation_key,
        from_candidate_card_id: donorId, to_candidate_card_id: expected.id,
        to_candidate_user_id: expected.user_id, created_at: new Date(atTime).toISOString() });
      return { data: { ok: true, code: 'swapped' }, error: null };
    } : undefined }).replace(payloadForSingle(group, donorId));
    assert.equal(result.response.status, expected ? 200 : 409, JSON.stringify(result.body));
    assert.equal(result.body.code, expected ? undefined : 'NO_UNSEEN_CANDIDATE');
    assert.equal(result.rpcCalls.length, expected ? 1 : 0);
    assert.ok(noWrites(result.calls));
    assert.deepEqual({ ...f.tables, [SWAPS]: [] }, snapshot);
    const [after] = (await singleReaders(f, { atTime: atTime + 1 }).get()).body.items;
    assert.deepEqual(ids(after.recommendations), ids(group.recommendations).map(id => expected && id === donorId ? expected.id : id));
    assert.ok(![...ids(after.recommendations), ...ids(after.admin_recommendations)].includes(blocked.id));
    assert.deepEqual(singleQuota(after), singleQuota(group));
  });
}

test('single-slot skips owners of archived delivered cards and receipts from a prior source, not another member’s receipts', async () => {
  const f = singleFixture(16);
  const [archivedRevisionOwner, otherSourceReceiptOwner, wanted] = f.cards.slice(13);
  const olderAt = new Date(now - 2 * day).toISOString();
  const oldSourceId = localId(996);
  const oldArchivedId = localId(997);
  f.tables.dating_1on1_cards.push(
    { ...f.own, id: oldSourceId, status: 'rejected' },
    { ...archivedRevisionOwner, id: oldArchivedId, status: 'rejected' },
  );
  // The member's browser did not send a view acknowledgment for either owner.
  f.tables.dating_1on1_recommendation_page_history.push({ ...f.saved, refreshed_at: olderAt,
    main_candidate_ids: [oldArchivedId], extra_candidate_ids: [] });
  f.tables[SWAPS].push(
    { user_id: f.own.user_id, source_card_id: oldSourceId, generation_key: '1'.repeat(64), created_at: olderAt,
      from_candidate_card_id: localId(995), to_candidate_card_id: otherSourceReceiptOwner.id,
      to_candidate_user_id: otherSourceReceiptOwner.user_id },
    { user_id: localId(994), source_card_id: localId(993), generation_key: '2'.repeat(64), created_at: olderAt,
      from_candidate_card_id: localId(992), to_candidate_card_id: wanted.id, to_candidate_user_id: wanted.user_id },
  );
  const [group] = (await singleReaders(f).get()).body.items;
  const snapshot = structuredClone(f.tables);
  const result = await singleReaders(f, { atTime: now + 100, rpc: () => ({ data: { ok: true, code: 'swapped' }, error: null })
  }).replace(payloadForSingle(group, group.recommendations[0].id));
  assert.equal(result.response.status, 200, JSON.stringify(result.body));
  assert.equal(result.rpcCalls.length, 1);
  const { p_to_candidate_card_id, p_source_profile_key, p_to_profile_key } = result.rpcCalls[0].args;
  assert.equal(p_to_candidate_card_id, wanted.id);
  assert.ok(typeof p_source_profile_key === 'string' && p_source_profile_key.length > 0);
  assert.ok(typeof p_to_profile_key === 'string' && p_to_profile_key.length > 0);
  assert.ok(result.calls.some(q => q.table === 'dating_1on1_cards' && q.fields === 'id,user_id' &&
    q.filters.some(([op, key, values]) => op === 'in' && key === 'id' && values.includes(oldArchivedId)) &&
    !q.filters.some(([, key]) => key === 'status')), 'reuse past delivery by account identity even when the issued card is archived');
  assert.ok(result.calls.some(q => q.table === SWAPS &&
    q.filters.some(([op, key, value]) => op === 'eq' && key === 'user_id' && value === f.own.user_id) &&
    !q.filters.some(([, key]) => key === 'source_card_id')), 'receipt history is viewer-scoped across their own profile replacements');
  assert.ok(noWrites(result.calls));
  assert.deepEqual(f.tables, snapshot);
});

test('real single-slot POST refuses missing session, another account, obsolete generation, and extra-only candidate receipt', async () => {
  const f = singleFixture(), [group] = (await singleReaders(f).get()).body.items;
  const dto = payloadForSingle(group, group.recommendations[0].id);
  for (const [kind, viewerId, body] of [
    ['guest', null, dto], ['different session', f.cards[0].user_id, dto],
    ['obsolete generation', f.own.user_id, { ...dto, generation_key: '0'.repeat(64) }],
    ['extra-only receipt', f.own.user_id, { ...dto, candidate_card_id: group.admin_recommendations[0].id }],
  ]) {
    const result = await singleReaders(f, { viewerId, atTime: now + 1 }).replace(body);
    assert.ok(!result.response.ok, `${kind} should fail without write: ${JSON.stringify(result.body)}`);
    assert.equal(result.rpcCalls.length, 0, kind);
    assert.ok(noWrites(result.calls), kind);
  }
  const crossOrigin = await singleReaders(f).replace(dto, 'https://fixture.invalid');
  assert.equal(crossOrigin.response.status, 403);
  assert.equal(crossOrigin.rpcCalls.length, 0);
  assert.equal(crossOrigin.calls.length, 0);
});

test('single-slot daily generation works without a previously consumed full refresh', async () => {
  const f = singleFixture();
  f.own.recommendation_refresh_used_at = null;
  f.tables.dating_1on1_recommendation_pages = [];
  f.tables.dating_1on1_recommendation_page_history = [];
  f.tables.dating_1on1_recommendation_refresh_events = [];
  // A daily page prioritizes all suitable older unseen people automatically.
  // Use enough true arrivals after midnight to leave choices beyond its bounded promotion.
  for (const c of f.cards.slice(16)) c.created_at = new Date(now - 60000).toISOString();
  f.tables.dating_1on1_candidate_impressions = f.cards.slice(0, 16).map(c => ({ viewer_user_id: f.own.user_id,
    candidate_user_id: c.user_id, first_seen_at: new Date(now - 2 * day).toISOString() }));
  const [daily] = (await singleReaders(f).get()).body.items;
  const donor = daily.single_refresh_candidate_ids?.[0];
  assert.ok(donor, 'an exposed person remains alongside several already-promoted new arrivals');
  const target = daily.recommendations.findIndex(c => c.id === donor);
  assert.ok(target >= 0);
  const afterSwap = now + 500;
  let toCard;
  const request = await singleReaders(f, { atTime: afterSwap, rpc: args => {
    assert.equal(args.p_expected_refresh_at, null);
    toCard = f.cards.find(c => c.id === args.p_to_candidate_card_id);
    assert.ok(toCard);
    f.tables[SWAPS].push({ user_id: args.p_user_id, source_card_id: args.p_source_card_id, generation_key: args.p_generation_key,
      from_candidate_card_id: args.p_from_candidate_card_id, to_candidate_card_id: args.p_to_candidate_card_id,
      to_candidate_user_id: toCard.user_id, created_at: new Date(afterSwap).toISOString() });
    return { data: { ok: true, code: 'swapped' }, error: null };
  }}).replace(payloadForSingle(daily, donor));
  assert.equal(request.response.status, 200, JSON.stringify(request.body));
  assert.equal(request.rpcCalls.length, 1);
  const [current] = (await singleReaders(f, { atTime: afterSwap + 1 }).get()).body.items;
  const main = ids(daily.recommendations); main[target] = toCard.id;
  assert.deepEqual(ids(current.recommendations), main);
  assert.deepEqual(singleQuota(current), singleQuota(daily));
});

function pair(overrides = {}) {
  return {
    id: "pair", source_card_id: "source", candidate_card_id: "c0",
    source_user_id: "user-source", candidate_user_id: "user-c0", state: "source_selected",
    created_at: new Date().toISOString(), source_selected_at: new Date().toISOString(),
    candidate_responded_at: null, updated_at: new Date().toISOString(), ...overrides,
  };
}

test("underage/malformed sources receive no candidates and do not consume refreshes", async () => {
  for (const year of [new Date().getFullYear() - 17, 2010, null, 1996.2, 9999, 1959]) {
    const tables = fixture(); tables.dating_1on1_cards[0].birth_year = year;
    const result = await runApi(tables);
    assert.equal(result.response.status, 403);
    assert.equal(result.body.code, 'DATING_AGE_INELIGIBLE');
    assert.equal(result.calls.some(q => q.insert || q.update || q.delete), false);
  }
});
test("existing underage cards are absent from main, extra and saved candidates", async () => {
  const tables = fixture(20);
  for (const row of tables.dating_1on1_cards.slice(1, 5)) row.birth_year = new Date().getFullYear() - 17;
  tables.dating_1on1_candidate_favorites = [{ source_card_id: 'source', candidate_card_id: 'c0', user_id: 'user-source', created_at: new Date().toISOString() }];
  const result = await runApi(tables);
  assert.equal(result.response.status, 200);
  for (const id of ['c0','c1','c2','c3']) assert.equal(JSON.stringify(result.body).includes(`"id":"${id}"`), false);
  assert.equal(allCandidates(result.body).length, 13);
});
test("latest underage identity cannot expose an older adult card or be selected manually/by admin", async () => {
  for (const sourceInvalid of [false, true]) {
    const tables = fixture();
    const row = tables.dating_1on1_cards[sourceInvalid ? 0 : 1];
    tables.dating_1on1_cards.push({ ...row, id: 'new-age-invalid', birth_year: 2010, created_at: '2026-09-20T12:00:00Z' });
    const result = await runApi(tables);
    if (sourceInvalid) assert.equal(result.response.status, 403);
    else assert.equal(allCandidates(result.body).some(c => c.user_id === row.user_id), false);
    for (const admin of [false, true]) {
      const selected = await runSelect(structuredClone(tables), { admin });
      assert.equal(selected.response.status, 409);
      assert.equal(selected.calls.some(q => q.insert), false);
    }
  }
});
test("birth year changed during photo hydration is not exposed", async () => {
  const result = await runApi(fixture(), { intercept: query => query.table === 'dating_1on1_cards' && query.fields.includes('photo_paths')
    ? { data: [{ ...fixture(1).dating_1on1_cards[1], birth_year: 2010 }], error: null } : null });
  assert.equal(result.response.status, 200);
  assert.equal(allCandidates(result.body).length, 0);
});

test("extra candidates never overlap main candidates, even in a small pool", () => {
  const candidates = Array.from({ length: 10 }, (_, i) => card(String(i)));
  assert.deepEqual(rules.takeRecommendations(candidates, 3, new Set(ids(candidates))), []);
  assert.deepEqual(ids(rules.takeRecommendations([...candidates, card("extra")], 3, new Set(ids(candidates)))), ["extra"]);
});
test("actual age quota is met despite four recent nearby out-of-age candidates", () => {
  const recent = Array.from({ length: 4 }, (_, i) => card(`recent-${i}`, { age: 45, created_at: new Date(now).toISOString() }));
  const ageMatched = Array.from({ length: 6 }, (_, i) => card(`age-${i}`, { age: 26, region: "부산 해운대구" }));
  const others = Array.from({ length: 8 }, (_, i) => card(`other-${i}`, { age: 45 }));
  const result = rules.takeBalancedRecommendations(source, [...recent, ...others, ...ageMatched], 10, new Set(), now);
  assert.equal(result.length, 10);
  assert.equal(result.filter((candidate) => rules.isCandidateInSourceAgeRange(source, candidate)).length, 6);
});
test("recent candidates count toward both quotas when applicable", () => {
  const recent = Array.from({ length: 4 }, (_, i) => card(`recent-${i}`, { last_active_at: new Date(now).toISOString() }));
  const candidates = [...recent, ...Array.from({ length: 20 }, (_, i) => card(String(i)))];
  const sorted = rules.sortCandidatesForSource(source, candidates, "day", now);
  const result = rules.takeBalancedRecommendations(source, sorted, 10, new Set(), now);
  assert.equal(result.filter((candidate) => candidate.last_active_at).length, 4);
  assert.equal(result.length, 10);
});

test('equally suitable nearby active candidates receive a majority without jumping age or distance tiers', () => {
  const inactive = Array.from({ length: 30 }, (_, i) => card(`inactive-${i}`));
  const active = Array.from({ length: 12 }, (_, i) => card(`active-${i}`, { region: '경기 수원', last_active_at: new Date(now - day).toISOString() }));
  const distant = Array.from({ length: 20 }, (_, i) => card(`distant-${i}`, { region: '부산', last_active_at: new Date(now - 1000).toISOString() }));
  const wrongAge = Array.from({ length: 20 }, (_, i) => card(`wrong-age-${i}`, { age: 48, last_active_at: new Date(now - 1000).toISOString() }));
  for (let seed = 0; seed < 20; seed++) {
    const result = rules.takeBalancedRecommendations(source,
      rules.sortCandidatesForSource(source, [...inactive, ...active, ...distant, ...wrongAge], String(seed), now), 10, new Set(), now);
    assert.equal(result.length, 10);
    assert.ok(result.filter(c => c.id.startsWith('active-')).length >= 6);
    assert.ok(result.every(c => rules.isCandidateInSourceAgeRange(source, c)));
    assert.ok(result.every(c => !/^(distant|wrong-age)-/.test(c.id)));
  }
});
test("daily variety does not move remote candidates ahead of equally suitable local candidates", () => {
  const candidates = [card("local"), card("remote", { region: "부산 해운대구" })];
  for (let i = 0; i < 30; i += 1) {
    const sorted = rules.sortCandidatesForSource(source, candidates, String(i), now);
    assert.equal(sorted[0].id, "local");
    assert.equal(rules.takeBalancedRecommendations(source, sorted, 10, new Set(), now)[0].id, "local");
  }
});
test("recent real activity outranks unknown activity within the same geography and age tier", () => {
  const sorted = rules.sortCandidatesForSource(source, [card("unknown"), card("active", { last_active_at: new Date(now - day).toISOString() })], "day", now);
  assert.equal(sorted[0].id, "active");
});
test("Plus priority survives daily seed changes within an equivalent relevance tier", () => {
  for (let i = 0; i < 20; i += 1) {
    const candidates = [card("free"), card("plus", { plus_expires_at: new Date(now + day).toISOString() })];
    assert.equal(rules.sortCandidatesForSource(source, candidates, String(i), now)[0].id, "plus");
  }
});
test("unknown ages/regions and invalid dates remain eligible without throwing", () => {
  const candidates = [card("unknown", { age: null, region: "", created_at: "invalid" })];
  assert.equal(rules.takeBalancedRecommendations(source, rules.sortCandidatesForSource(source, candidates, "day", now), 10, new Set(), now).length, 1);
});
test("main soft exclusions are used only when alternatives are insufficient", () => {
  const candidates = Array.from({ length: 12 }, (_, i) => card(String(i)));
  const exclude = new Set(["0", "1"]);
  assert.equal(rules.takeBalancedRecommendations(source, candidates, 10, exclude, now).some((candidate) => exclude.has(candidate.id)), false);
  assert.equal(rules.takeBalancedRecommendations(source, candidates.slice(0, 3), 10, exclude, now).length, 3);
});
test("refresh prioritizes alternatives and expires at exactly 24 hours", () => {
  assert.equal(rules.getActiveRecommendationRefresh(new Date(now - day).toISOString(), now), null);
  assert.equal(rules.getActiveRecommendationRefresh("invalid", now), null);
  assert.equal(rules.getActiveRecommendationRefresh(new Date(now + day).toISOString(), now), null);
  assert.ok(rules.getActiveRecommendationRefresh(new Date(now - day + 1).toISOString(), now));
  assert.equal(rules.sortRefreshCandidatesForSource(source, [card("old"), card("new")], "refresh", new Set(["old"]), now)[0].id, "new");
});
test("selection has no duplicate IDs, respects the limit and retains sorted order across varied pools", () => {
  for (let size = 0; size <= 60; size += 1) {
    const candidates = Array.from({ length: size }, (_, i) => card(String(i), { age: 19 + i % 32, region: i % 2 ? "서울 강남구" : "부산 해운대구" }));
    const sorted = rules.sortCandidatesForSource(source, candidates, "day", now);
    const result = rules.takeBalancedRecommendations(source, sorted, 10, new Set(), now);
    assert.equal(result.length, Math.min(size, 10));
    assert.equal(new Set(ids(result)).size, result.length);
    assert.deepEqual(ids(result), ids(sorted.filter((candidate) => ids(result).includes(candidate.id))));
    const extras = rules.takeRecommendations(sorted, 3, new Set(ids(result)));
    assert.equal(extras.some((candidate) => ids(result).includes(candidate.id)), false);
  }
});

test("API rejects unsigned requests without a database query", async () => {
  const result = await runApi(fixture(), { signedIn: false });
  assert.equal(result.response.status, 401);
  assert.equal(result.calls.length, 0);
});
test("API returns immediately for users with no application", async () => {
  const tables = fixture();
  tables.dating_1on1_cards.shift();
  const result = await runApi(tables);
  assert.deepEqual(result.body, { items: [] });
  assert.equal(result.calls.length, 1);
  assert.ok(result.calls[0].filters.some(([op, key, value]) => op === "eq" && key === "user_id" && value === "user-source"));
});
test("API fetches only opposite-sex summaries and hydrates at most 13 unique cards", async () => {
  const tables = fixture(80);
  tables.dating_1on1_cards.push({ ...tables.dating_1on1_cards[0], id: "same-sex", user_id: "other-male" });
  const result = await runApi(tables);
  assert.equal(result.response.status, 200);
  assert.equal(result.body.items[0].recommendations.length, 10);
  assert.equal(result.body.items[0].admin_recommendations.length, 3);
  const candidates = allCandidates(result.body);
  assert.equal(new Set(ids(candidates)).size, 13);
  assert.ok(candidates.every((candidate) => candidate.sex === "female"));
  const scans = result.calls.filter((call) => call.table === "dating_1on1_cards");
  assert.ok(scans.length >= 3);
  assert.ok(scans[1].filters.some(([op, key, value]) => op === "in" && key === "sex" && value.join() === "female"));
  for (const scan of scans.slice(0, 2)) {
    assert.equal(scan.fields.includes("photo_paths"), false);
    assert.equal(scan.fields.includes("intro_text"), false);
  }
  const details = scans.filter((query) => query.fields.includes("photo_paths"));
  assert.equal(details.length, 1);
  assert.equal(details[0].filters.find(([op, key]) => op === "in" && key === "id")[2].length, 13);
  const identityScans = scans.filter((query) => query.fields === "id,user_id,phone,created_at");
  assert.ok(identityScans.every((query) => query.filters.some(([op, key]) => op === "in" && ["user_id", "phone"].includes(key))));
  for (const candidate of candidates) {
    assert.equal(candidate.intro_text, "한글 소개");
    assert.equal(candidate.photo_signed_urls.length, 1);
    for (const internal of ["phone", "phone_e164", "last_active_at", "priority_boost_expires_at", "plus_expires_at", "photo_paths"]) {
      assert.equal(Object.hasOwn(candidate, internal), false);
    }
  }
});
test("female source sees only male candidates", async () => {
  const tables = fixture(2);
  tables.dating_1on1_cards[0].sex = "female";
  tables.dating_1on1_cards[1].sex = "male";
  const result = await runApi(tables);
  assert.deepEqual(ids(allCandidates(result.body)), ["c0"]);
});
test("banned, withdrawn and rejected cards are excluded", async () => {
  const tables = fixture(4);
  tables.profiles.find((row) => row.user_id === "user-c0").is_banned = true;
  tables.profiles = tables.profiles.filter((row) => row.user_id !== "user-c1");
  tables.dating_1on1_cards.find((row) => row.id === "c2").status = "rejected";
  const result = await runApi(tables);
  assert.deepEqual(ids(allCandidates(result.body)), ["c3"]);
});
test("banned source cannot request recommendations", async () => {
  const tables = fixture();
  tables.profiles[0].is_banned = true;
  assert.equal((await runApi(tables)).response.status, 403);
});
test("identity duplicates and own verified phone are excluded", async () => {
  const tables = fixture(4);
  tables.profiles[1].phone_e164 = tables.profiles[0].phone_e164;
  tables.profiles[2].phone_e164 = "+821012345678";
  tables.profiles[3].phone_e164 = "01012345678";
  tables.dating_1on1_cards[3].created_at = "2026-02-01T00:00:00Z";
  const result = await runApi(tables);
  assert.deepEqual(new Set(ids(allCandidates(result.body))), new Set(["c2", "c3"]));
});
for (const reverse of [false, true]) {
  test(`active and permanent rejection exclusions work ${reverse ? "in reverse" : "directly"}`, async () => {
    const tables = fixture(3);
    const makePair = (candidate, state) => pair({
      id: `pair-${candidate}`, state,
      source_card_id: reverse ? candidate : "source", candidate_card_id: reverse ? "source" : candidate,
      source_user_id: reverse ? `user-${candidate}` : "user-source", candidate_user_id: reverse ? "user-source" : `user-${candidate}`,
    });
    tables.dating_1on1_match_proposals = [makePair("c0", "mutual_accepted"), makePair("c1", "candidate_rejected")];
    // Permanent rejection is user-level even after the old card is replaced.
    tables.dating_1on1_cards.find((row) => row.id === "c1").id = "c1-new";
    assert.deepEqual(ids(allCandidates((await runApi(tables)).body)), ["c2"]);
  });
  test(`user and admin blocks work ${reverse ? "in reverse" : "directly"}`, async () => {
    const tables = fixture(3);
    tables.dating_user_blocks = [{ blocker_user_id: reverse ? "user-c0" : "user-source", blocked_user_id: reverse ? "user-source" : "user-c0" }];
    tables.dating_1on1_admin_user_blocks = [{ user_a_id: reverse ? "user-c1" : "user-source", user_b_id: reverse ? "user-source" : "user-c1" }];
    assert.deepEqual(ids(allCandidates((await runApi(tables)).body)), ["c2"]);
  });
  test(`phone and unified contact blocks work ${reverse ? "in reverse" : "directly"}`, async () => {
    const tables = fixture(3);
    const phoneLib = load("@/lib/dating-1on1-phone-blocks");
    const contactLib = load("@/lib/dating-contact-blocks");
    tables.dating_1on1_phone_blocks = [{ user_id: reverse ? "user-c0" : "user-source", phone_hash: phoneLib.hashOneOnOneBlockedPhone(tables.profiles[reverse ? 0 : 1].phone_e164) }];
    tables.dating_contact_blocks = [{ user_id: reverse ? "user-c1" : "user-source", block_type: "phone", value_hash: contactLib.hashDatingContactBlockValue("phone", tables.profiles[reverse ? 0 : 2].phone_e164) }];
    assert.deepEqual(ids(allCandidates((await runApi(tables)).body)), ["c2"]);
  });
}
test("old pending pairs stay excluded even when the main and extra pool would otherwise be empty", async () => {
  const tables = fixture(1);
  tables.dating_1on1_match_proposals = [pair({ source_selected_at: new Date(Date.now() - 3 * day).toISOString() })];
  const result = await runApi(tables);
  assert.deepEqual(result.body.items[0].recommendations, []);
  assert.deepEqual(result.body.items[0].admin_recommendations, []);
});
test("safe schema fallback retains opposite-sex filtering and avoids detail fields", async () => {
  const result = await runApi(fixture(2), { intercept: (query) => query.fields.includes("priority_boost_expires_at")
    ? { data: null, error: { code: "42703", message: "column priority_boost_expires_at does not exist" } } : null });
  assert.equal(result.response.status, 200);
  assert.equal(allCandidates(result.body).length, 2);
  const candidateScans = result.calls.filter((query) => query.table === "dating_1on1_cards" && !query.fields.includes("photo_paths") && query.filters.some(([op, key]) => op === "neq" && key === "user_id"));
  assert.equal(candidateScans.length, 2);
  assert.ok(candidateScans.every((query) => query.filters.some(([op, key]) => op === "in" && key === "sex")));
});
test("summary pagination does not silently cap the eligible pool at 500 or 1000", async () => {
  const result = await runApi(fixture(1005));
  assert.equal(result.body.items[0].candidate_pool_count, 1005);
  const candidateScans = result.calls.filter((query) => query.table === "dating_1on1_cards" && query.filters.some(([op]) => op === "neq"));
  assert.deepEqual(candidateScans.map((query) => query.from), [0, 500, 1000]);
  assert.equal(allCandidates(result.body).length, 13);
});
test("optional activity failure preserves candidates, but ban/context/detail failures do not disclose them", async () => {
  const failure = { data: null, error: { code: "XX000", message: "backend unavailable" } };
  const activityFailure = await runApi(fixture(2), { intercept: (query) =>
    query.table === "dating_1on1_match_proposals" && query.filters.some(([op]) => op === "gte") ? failure : null });
  assert.equal(activityFailure.response.status, 200);
  assert.equal(allCandidates(activityFailure.body).length, 2);
  for (const table of ["profiles", "dating_user_blocks"]) {
    const result = await runApi(fixture(2), { intercept: (query) => query.table === table ? failure : null });
    assert.equal(result.response.status, 500);
    assert.equal(Object.hasOwn(result.body, "items"), false);
  }
  const detailFailure = await runApi(fixture(2), { intercept: (query) => query.fields.includes("photo_paths") ? failure : null });
  assert.equal(detailFailure.response.status, 500);
});
test("cards changed to rejected or another sex during hydration are omitted", async () => {
  const result = await runApi(fixture(3), { intercept: (query, tables) => {
    if (query.fields.includes("photo_paths")) {
      tables.dating_1on1_cards.find((row) => row.id === "c0").status = "rejected";
      tables.dating_1on1_cards.find((row) => row.id === "c1").sex = "male";
    }
  } });
  assert.deepEqual(ids(allCandidates(result.body)), ["c2"]);
});
test("activity credits only the participant who acted, not the passive recipient", async () => {
  const tables = fixture(2);
  tables.dating_1on1_match_proposals = [pair({ source_user_id: "user-c0", candidate_user_id: "user-c1", source_selected_at: new Date(now - day).toISOString(), candidate_responded_at: null })];
  const activity = await load("@/lib/dating-1on1-recommendation-data").fetchRecommendationActivity(mockDatabase(tables), ["user-c0", "user-c1"], now);
  assert.equal(activity.has("user-c0"), true);
  assert.equal(activity.has("user-c1"), false);
});
test("free/Plus refresh limits and legacy timestamps remain compatible", async () => {
  for (const plus of [false, true]) {
    const tables = fixture(1);
    const refreshedAt = new Date(Date.now() - 10000).toISOString();
    tables.dating_1on1_cards[0].recommendation_refresh_used_at = refreshedAt;
    tables.dating_1on1_recommendation_refresh_events = [{ card_id: "source", refreshed_at: refreshedAt }];
    if (plus) tables.dating_1on1_plus_subscriptions = [{ user_id: "user-source", expires_at: new Date(Date.now() + day).toISOString() }];
    const group = (await runApi(tables)).body.items[0];
    assert.equal(group.refresh_limit, plus ? 2 : 1);
    assert.equal(group.refresh_used_count, 1);
    assert.equal(group.refresh_remaining, plus ? 1 : 0);
    assert.equal(group.can_refresh, plus);
  }
});

test("saved candidates are separated from rotating recommendations without duplication", async () => {
  const tables = fixture(15);
  tables.dating_1on1_candidate_favorites = [{
    id: "favorite-1",
    user_id: "user-source",
    source_card_id: "source",
    candidate_card_id: "c0",
    created_at: "2026-08-31T02:00:00Z",
  }];
  const { response, body } = await runApi(tables);
  assert.equal(response.status, 200);
  assert.deepEqual(body.items[0].favorite_candidates.map((candidate) => candidate.id), ["c0"]);
  assert.equal(body.items[0].recommendations.some((candidate) => candidate.id === "c0"), false);
  assert.equal(body.items[0].admin_recommendations.some((candidate) => candidate.id === "c0"), false);
});

test("a second Plus refresh excludes both the default and first refreshed candidate lists", async () => {
  const firstRefreshedAt = new Date(Date.now() - 60_000).toISOString();
  const secondRefreshedAt = new Date(Date.now() - 30_000).toISOString();
  const firstTables = fixture(40);
  firstTables.dating_1on1_cards[0].recommendation_refresh_used_at = firstRefreshedAt;
  firstTables.dating_1on1_recommendation_refresh_events = [
    { card_id: "source", refreshed_at: firstRefreshedAt },
  ];
  const firstRecommendations = (await runApi(firstTables)).body.items[0].recommendations;

  const secondTables = fixture(40);
  secondTables.dating_1on1_cards[0].recommendation_refresh_used_at = secondRefreshedAt;
  secondTables.dating_1on1_recommendation_refresh_events = [
    { card_id: "source", refreshed_at: firstRefreshedAt },
    { card_id: "source", refreshed_at: secondRefreshedAt },
  ];
  const secondRecommendations = (await runApi(secondTables)).body.items[0].recommendations;

  assert.equal(firstRecommendations.length, 10);
  assert.equal(secondRecommendations.length, 10);
  assert.equal(secondRecommendations.some((candidate) => ids(firstRecommendations).includes(candidate.id)), false);
});

test('support quota refunds preserve exact candidate seeds and restore only the refunded charges', async () => {
  const tables = fixture(80);
  const stamps = [now - 3600000, now - 1800000].map(value => new Date(value).toISOString());
  tables.dating_1on1_cards[0].recommendation_refresh_used_at = stamps[1];
  tables.dating_1on1_recommendation_refresh_events = stamps.map(refreshed_at => ({ card_id: 'source', refreshed_at }));
  tables.dating_1on1_plus_subscriptions = [{ user_id: 'user-source', expires_at: new Date(now+day).toISOString() }];
  const original = (await runApi(tables, { atTime: now })).body.items[0];
  assert.equal(original.refresh_remaining, 0);
  for (let refunded = 1; refunded <= 2; refunded++) {
    tables.dating_1on1_recommendation_refresh_events[refunded-1].quota_refunded_at = new Date(now-1000).toISOString();
    const result = await runApi(tables, { atTime: now });
    assert.equal(result.response.status, 200);
    const item = result.body.items[0];
    assert.equal(item.refresh_remaining, refunded); assert.equal(item.refresh_used_count, 2-refunded);
    assert.equal(item.refresh_limit, 2); assert.equal(item.refresh_used_at, stamps[1]);
    assert.equal(item.can_refresh, true); assert.equal(item.next_refresh_at, null);
    assert.deepEqual(item.recommendations, original.recommendations);
    assert.deepEqual(item.admin_recommendations, original.admin_recommendations);
    assert.deepEqual(item.plus, original.plus);
    assert.ok(result.calls.every(c=>!c.insert&&!c.update&&!c.delete));
  }
  const refresh = await runRefresh(tables, { atTime: now });
  assert.equal(refresh.response.status, 200); assert.equal(refresh.body.refresh_consumed, true);
  const after = (await runApi(tables, { atTime: now+1 })).body.items[0];
  assert.equal(after.refresh_remaining, 1); assert.equal(after.refresh_used_count, 1);
  assert.equal(tables.dating_1on1_recommendation_refresh_events.length, 3);
  assert.deepEqual(tables.dating_1on1_recommendation_refresh_events.slice(0,2).map(e=>e.refreshed_at), stamps);
});

test('Plus expiry waits for enough normal charges to expire; bonus credits stay independent', async () => {
  const tables = fixture(40);
  const stamps = [now - 7200000, now - 3600000].map(value => new Date(value).toISOString());
  tables.dating_1on1_cards[0].recommendation_refresh_used_at = stamps[1];
  tables.dating_1on1_recommendation_refresh_events = stamps.map(refreshed_at => ({ card_id: 'source', refreshed_at }));
  tables.dating_1on1_plus_subscriptions = [{ user_id: 'user-source', expires_at: new Date(now-1000).toISOString() }];
  const before = structuredClone(tables);
  for (const atTime of [now, Date.parse(stamps[0])+day]) {
    const item = (await runApi(tables, { atTime })).body.items[0];
    assert.equal(item.refresh_limit, 1); assert.equal(item.refresh_remaining, 0);
    assert.equal(item.next_refresh_at, new Date(Date.parse(stamps[1])+day).toISOString());
    assert.equal(item.can_refresh, false);
  }
  const restored = (await runApi(tables, { atTime: Date.parse(stamps[1])+day })).body.items[0];
  assert.equal(restored.refresh_remaining, 1); assert.equal(restored.can_refresh, true);
  assert.deepEqual(tables, before, 'time-based allowance checks never mutate history');
  tables.dating_1on1_refresh_compensations = [{ user_id: 'user-source', granted_count: 2, used_count: 1 }];
  const withBonus = (await runApi(tables, { atTime: now })).body.items[0];
  assert.equal(withBonus.refresh_remaining, 1); assert.equal(withBonus.refresh_bonus_remaining, 1);
  assert.equal(withBonus.next_refresh_at, null); assert.equal(withBonus.can_refresh, true);
  const afterRollover = (await runApi(tables, { atTime: Date.parse(stamps[1])+day })).body.items[0];
  assert.equal(afterRollover.refresh_remaining, 2); assert.equal(afterRollover.refresh_bonus_remaining, 1);
});

test('missing refund column during rollout retains the original charged quota', async () => {
  const tables = fixture(50);
  const stamp = new Date(now-1000).toISOString();
  tables.dating_1on1_cards[0].recommendation_refresh_used_at = stamp;
  tables.dating_1on1_recommendation_refresh_events = [{ card_id:'source',refreshed_at:stamp }];
  const result = await runApi(tables, { atTime:now, intercept:q=>q.table==='dating_1on1_recommendation_refresh_events'&&q.fields.includes('quota_refunded_at')
    ? {data:null,error:{code:'42703',message:'column quota_refunded_at does not exist'}} : null });
  assert.equal(result.response.status,200); assert.equal(result.body.items[0].refresh_remaining,0);
  assert.equal(result.calls.filter(q=>q.table==='dating_1on1_recommendation_refresh_events').length,2);
});

test("a second Plus refresh safely refills a genuinely small pool", async () => {
  const firstRefreshedAt = new Date(Date.now() - 60_000).toISOString();
  const secondRefreshedAt = new Date(Date.now() - 30_000).toISOString();
  const tables = fixture(12);
  tables.dating_1on1_cards[0].recommendation_refresh_used_at = secondRefreshedAt;
  tables.dating_1on1_recommendation_refresh_events = [
    { card_id: "source", refreshed_at: firstRefreshedAt },
    { card_id: "source", refreshed_at: secondRefreshedAt },
  ];
  const recommendations = (await runApi(tables)).body.items[0].recommendations;

  assert.equal(recommendations.length, 10);
  assert.equal(new Set(ids(recommendations)).size, 10);
});

test("cross-day refresh history rotates candidates without consuming today's allowance", async () => {
  const tables = fixture(45);
  const atTime = Date.parse('2026-09-08T14:00:00.000Z');
  const old = new Date(atTime - 26 * 3600000).toISOString();
  const latest = new Date(atTime - 10000).toISOString();
  tables.dating_1on1_recommendation_refresh_events = [{ card_id: 'source', refreshed_at: old }];
  const expired = (await runApi(tables, { atTime })).body.items[0];
  assert.equal(expired.refresh_used_count, 0);
  assert.equal(expired.refresh_remaining, 1);
  const refreshedTables = structuredClone(tables);
  refreshedTables.dating_1on1_cards[0].recommendation_refresh_used_at = latest;
  refreshedTables.dating_1on1_recommendation_refresh_events.push({ card_id: 'source', refreshed_at: latest });
  const refreshed = (await runApi(refreshedTables, { atTime })).body.items[0];
  assert.equal(refreshed.refresh_used_count, 1);
  assert.equal(refreshed.refresh_remaining, 0);
  assert.equal(refreshed.recommendations.some(c=>ids(expired.recommendations).includes(c.id)), false);
  const normalize = c => ({ ...c, age: load('@/lib/dating-1on1').toDatingOneOnOneAge(c.birth_year) });
  const expectedSource = normalize(refreshedTables.dating_1on1_cards[0]);
  const pool = refreshedTables.dating_1on1_cards.slice(1).map(normalize);
  const defaults = rules.takeBalancedRecommendations(expectedSource,
    rules.sortCandidatesForSource(expectedSource, pool, '2026-09-08:default', atTime), 10, new Set(), atTime);
  // Different random seeds may legitimately yield the same page. Verify the
  // real two-event replay, not an unreliable comparison against a one-event page.
  const expected = rules.replayRecommendationRefreshes(expectedSource, pool, defaults, [old, latest], new Set(), 10, atTime);
  assert.deepEqual(ids(refreshed.recommendations), ids(expected.recommendations));
});

test("history replay maximizes rotation within comparable candidates even after the pool has all been seen", () => {
  for (const size of [0, 1, 9, 10, 11, 12, 19, 20, 60]) {
    const pool = Array.from({length:size},(_,i)=>card(`p${i}`, { age: 28 }));
    const defaults = rules.takeBalancedRecommendations(source,pool,10,new Set(),now);
    let previous = defaults;
    const stamps = [];
    for (let i=0;i<8;i++) {
      stamps.push(new Date(now-(8-i)*1000).toISOString());
      const result = rules.replayRecommendationRefreshes(source,pool,defaults,stamps,new Set(),10,now);
      assert.equal(result.recommendations.length, Math.min(size,10));
      assert.equal(new Set(ids(result.recommendations)).size, result.recommendations.length);
      const newCount = result.recommendations.filter(c=>!ids(previous).includes(c.id)).length;
      assert.equal(newCount, Math.min(10,Math.max(size-10,0)));
      assert.deepEqual(result, rules.replayRecommendationRefreshes(source,pool,defaults,stamps,new Set(),10,now));
      previous = result.recommendations;
    }
  }
});

test("daily refresh expiry rotates the currently displayed defaults across genders, ages and regions", () => {
  const start = Date.parse('2026-09-01T03:00:00Z');
  for (const sex of ['male', 'female']) {
    for (const region of ['서울 강남구', '경기 의정부', '부산 해운대구', '대전 서구', '광주 북구', '제주 제주시']) {
      for (const size of [5, 10, 12, 20, 30, 50, 100]) {
        for (const age of [23, 30, 39]) {
          const sourceCard = card(`${sex}-${region}-${age}`, { sex, region, age });
          const pool = Array.from({ length: size }, (_, i) => card(`c-${i}`, {
            sex: sex === 'male' ? 'female' : 'male', region,
            age: age + (i % 6) - (sex === 'male' ? 4 : 1),
          }));
          const stamps = [];
          for (let index = 0; index < 8; index++) {
            const at = start + index * (day + 1000);
            const date = load('@/lib/weekly').getKstDateString(new Date(at));
            // The GET route shows daily defaults after the prior refresh expires.
            const visible = rules.takeBalancedRecommendations(sourceCard,
              rules.sortCandidatesForSource(sourceCard, pool, `${date}:default`, at), 10, new Set(), at);
            stamps.push(new Date(at + 1).toISOString());
            const result = rules.replayRecommendationRefreshes(sourceCard, pool, visible, stamps, new Set(), 10, at + 2);
            assert.equal(result.recommendations.length, Math.min(size, 10));
            const novel = result.recommendations.filter(c => !ids(visible).includes(c.id)).length;
            assert.equal(novel, Math.min(10, Math.max(size - 10, 0)), `${sex}/${region}/${age}/${size}/day${index}`);
          }
        }
      }
    }
  }
});

test("real GET expiry and KST midnight transitions match the page being refreshed, with unchanged allowances", async () => {
  const start = Date.parse('2026-09-01T14:59:00Z'); // 23:59 KST
  for (const sex of ['male', 'female']) {
    const tables = fixture(20);
    tables.dating_1on1_cards[0].sex = sex;
    for (const row of tables.dating_1on1_cards.slice(1)) {
      row.sex = sex === 'male' ? 'female' : 'male';
      row.birth_year = 1995;
    }
    tables.dating_1on1_recommendation_refresh_events = [];
    tables.dating_1on1_plus_subscriptions = [{ user_id: 'user-source', expires_at: new Date(start + 30 * day).toISOString() }];
    for (const offset of [0, 120000, day + 121000, day + 181000, 2 * day + 182000, 7 * day + 183000]) {
      const at = start + offset;
      const before = (await runApi(tables, { atTime: at })).body.items[0];
      const refreshedAt = new Date(at + 1).toISOString();
      tables.dating_1on1_cards[0].recommendation_refresh_used_at = refreshedAt;
      tables.dating_1on1_recommendation_refresh_events.push({ card_id: 'source', refreshed_at: refreshedAt });
      const result = await runApi(tables, { atTime: at + 2 });
      const after = result.body.items[0];
      assert.equal(before.can_refresh, true);
      assert.equal(after.recommendations.length, 10);
      const oldPage = [...before.recommendations, ...before.admin_recommendations];
      const newPage = [...after.recommendations, ...after.admin_recommendations];
      assert.equal(newPage.filter(c => !ids(oldPage).includes(c.id)).length,
        Math.min(newPage.length, 20 - oldPage.length), `${sex}/${offset}: count different people, not section moves`);
      assert.equal(after.refresh_used_count, before.refresh_used_count + 1);
      assert.equal(after.refresh_remaining, before.refresh_remaining - 1);
      assert.equal(after.admin_recommendations.some(c => ids(after.recommendations).includes(c.id)), false);
      assert.equal(result.calls.some(c => c.insert || c.update || c.delete), false);
    }
  }
});

test("legacy refreshes exhaust unshown compatible locals before widening to unshown distant people", () => {
  const locals = Array.from({ length: 45 }, (_, i) => card(`local-${i}`));
  const remote = Array.from({ length: 80 }, (_, i) => card(`remote-${i}`, { region: '부산 해운대구' }));
  const pool = [...locals, ...remote];
  const defaults = rules.takeBalancedRecommendations(source, rules.sortCandidatesForSource(source, pool, 'day', now), 10, new Set(), now);
  let previous = defaults;
  const encountered = new Set(ids(defaults));
  const times = [];
  for (let index = 0; index < 10; index++) {
    times.push(new Date(now - 6 * day + index * 1000).toISOString());
    const result = rules.replayRecommendationRefreshes(source, pool, defaults, times, new Set(locals.slice(0, 25).map(c => c.id)), 10, now);
    assert.equal(result.recommendations.length, 10);
    const remainingLocal = locals.filter(c => !encountered.has(c.id));
    assert.equal(result.recommendations.filter(c => remainingLocal.some(x => x.id === c.id)).length, Math.min(10, remainingLocal.length));
    assert.ok(result.recommendations.every(c => !encountered.has(c.id)), 'never repeat a replayed page while eligible alternatives remain');
    assert.equal(result.recommendations.some(c => ids(previous).includes(c.id)), false);
    previous = result.recommendations;
    for (const c of result.recommendations) encountered.add(c.id);
  }
});

test("repeated refreshes leave exhausted nearby tiers before repeating them", () => {
  for (const sex of ['male', 'female']) {
    const src = card('regional-source', { sex, age: 31, region: '양산(경남)' });
    const peerSex = sex === 'male' ? 'female' : 'male';
    const closest = Array.from({ length: 19 }, (_, i) => card('ideal-' + i, { sex: peerSex, age: 31, region: '부산 해운대구' }));
    const similar = Array.from({ length: 22 }, (_, i) => card('similar-' + i, { sex: peerSex, age: sex === 'male' ? 33 : 29, region: '부산 해운대구' }));
    const distant = Array.from({ length: 80 }, (_, i) => card('remote-' + i, { sex: peerSex, age: 31, region: '서울 강남구' }));
    const wrongAge = Array.from({ length: 20 }, (_, i) => card('wrong-age-' + i, { sex: peerSex, age: 50, region: '부산 해운대구' }));
    const pool = [...closest, ...similar, ...distant, ...wrongAge];
    const defaults = rules.takeBalancedRecommendations(src, rules.sortCandidatesForSource(src, pool, 'default', now), 10, new Set(), now);
    const initial = rules.replayRecommendationRefreshes(src, pool, defaults, [], new Set(), 10, now, { limit: 3, excludeIds: new Set() });
    const encountered = new Set([...ids(initial.recommendations), ...ids(initial.extraRecommendations)]);
    const stamps = [];
    for (let index = 0; index < 4; index++) {
      stamps.push(new Date(now - 60000 + index * 1000).toISOString());
      const result = rules.replayRecommendationRefreshes(src, pool, defaults, stamps, new Set(), 10, now, { limit: 3, excludeIds: new Set() });
      const fresh = result.recommendations.filter(c => !encountered.has(c.id));
      assert.ok(fresh.length >= 4, `round ${index}: genuinely unseen similar locals remain`);
      const remainingNearby = [...closest, ...similar].filter(c => !encountered.has(c.id));
      assert.equal(result.recommendations.filter(c => remainingNearby.some(x => x.id === c.id)).length, Math.min(10, remainingNearby.length));
      assert.ok(result.recommendations.every(c => !c.id.startsWith('wrong-age-')));
      assert.equal(new Set(ids(result.recommendations)).size, 10);
      assert.equal(result.extraRecommendations.some(c => ids(result.recommendations).includes(c.id)), false);
      assert.deepEqual(result, rules.replayRecommendationRefreshes(src, pool, defaults, stamps, new Set(), 10, now, { limit: 3, excludeIds: new Set() }));
      for (const c of [...result.recommendations, ...result.extraRecommendations]) encountered.add(c.id);
    }
    assert.ok(encountered.size > 19, 'must not stay trapped within the same 19 people');
  }
});

test("refresh keeps unseen best matches first, broadens exhausted pools, and defers recently handled profiles", () => {
  const best = Array.from({ length: 50 }, (_, i) => card('best-' + i));
  const similar = Array.from({ length: 20 }, (_, i) => card('similar-' + i, { age: 32 }));
  const run = (pool, defaults) => rules.replayRecommendationRefreshes(source, pool, defaults,
    [new Date(now - 1000).toISOString()], new Set(), 10, now, { limit: 3, excludeIds: new Set() });
  assert.ok(run([...best, ...similar], best.slice(0, 10)).recommendations.every(c => c.id.startsWith('best-')));
  const unsafe = [
    card('far', { region: '부산' }), card('unknown-region', { region: '모름' }),
    card('wrong-age', { age: 50 }), card('unknown-age', { age: null }),
    card('recent-handled', { age: 32, last_handled_at: new Date(now - 1000).toISOString() }),
  ];
  const widened = run([...best.slice(0, 13), ...unsafe], best.slice(0, 10)).recommendations;
  assert.ok(widened.some(c => c.id === 'far'));
  assert.ok(widened.every(c => c.id !== 'recent-handled'));
  // This pure ranking helper is not an eligibility gate. API tests separately
  // prove malformed/underage/blocked candidates cannot enter any of its pools.
});

for (const sex of ['male', 'female']) test(`regional rotation agrees with charged plans across three days and Plus refreshes (${sex})`, async () => {
  const tables = fixture(80);
  for (const [i, c] of tables.dating_1on1_cards.entries()) {
    c.sex = i === 0 ? sex : sex === 'male' ? 'female' : 'male';
    c.birth_year = 1996;
    c.region = i === 0 ? '양산(경남)' : i <= 41 ? '부산 해운대구' : '서울 강남구';
    if (i > 19 && i <= 41) c.birth_year = sex === 'male' ? 1994 : 1998;
  }
  tables.dating_1on1_plus_subscriptions = [{ user_id: 'user-source', starts_at: new Date(now-day).toISOString(), expires_at: new Date(now+7*day).toISOString() }];
  const seen = new Set();
  for (const offset of [0, 25 * 3600000, 50 * 3600000, 54 * 3600000]) {
    const atTime = now + offset + 573;
    const before = (await runApi(tables, { atTime })).body;
    const beforeIds = new Set(allCandidates(before).map(c => c.user_id));
    for (const c of allCandidates(before)) seen.add(c.user_id);
    const result = await runRefresh(tables, { atTime });
    const after = (await runApi(tables, { atTime: atTime + 1 })).body;
    const repeatedRead = (await runApi(tables, { atTime: atTime + 2 })).body;
    const changed = allCandidates(after).filter(c => !beforeIds.has(c.user_id));
    assert.equal(result.response.status, 200);
    assert.equal(result.body.refresh_consumed, true);
    assert.equal(result.body.changed_candidate_count, changed.length);
    assert.ok(changed.length >= 4);
    assert.equal(result.rpcCalls.length, 1);
    assert.equal(after.items[0].refresh_used_count, before.items[0].refresh_used_count + 1);
    assert.equal(after.items[0].refresh_remaining, before.items[0].refresh_remaining - 1);
    assert.deepEqual(ids(allCandidates(after)), ids(allCandidates(repeatedRead)));
    assert.ok(after.items[0].recommendations.every(c => Math.abs(c.birth_year - 1996) <= 2));
    for (const c of allCandidates(after)) seen.add(c.user_id);
  }
  assert.ok(seen.size > 19);
  const exhausted = await runRefresh(tables, { atTime: now + 54 * 3600000 + 1000 });
  assert.equal(exhausted.response.status, 409);
  assert.equal(exhausted.rpcCalls.length, 0, 'variety never grants extra Plus allowance');
});

test('new nearby variety slots retain bans, blocks, pending requests, rejections and favorites', async () => {
  const tables = fixture(40);
  tables.dating_1on1_cards.slice(14).forEach(c => { c.birth_year -= 4; }); // outside preferred age, but within six years
  const blocked = ['c13', 'c14', 'c15', 'c16', 'c17', 'c18'];
  tables.profiles.find(p => p.user_id === 'user-c13').is_banned = true;
  tables.dating_user_blocks = [{ blocker_user_id: 'user-source', blocked_user_id: 'user-c14' }];
  tables.dating_1on1_cards.find(c => c.id === 'c15').status = 'hidden';
  tables.dating_1on1_match_proposals = [
    { source_user_id: 'user-c16', candidate_user_id: 'user-source', state: 'source_selected', source_card_id: 'c16', candidate_card_id: 'source' },
    { source_user_id: 'user-source', candidate_user_id: 'user-c17', state: 'candidate_rejected', source_card_id: 'source', candidate_card_id: 'c17' },
  ];
  tables.dating_1on1_candidate_favorites = [{ user_id: 'user-source', source_card_id: 'source', candidate_card_id: 'c18', created_at: new Date(now-1000).toISOString() }];
  const result = await runRefresh(tables, { atTime: now });
  assert.equal(result.body.refresh_consumed, true);
  const after = (await runApi(tables, { atTime: now + 1 })).body;
  assert.ok(allCandidates(after).every(c => !blocked.includes(c.id)));
  assert.equal(after.items[0].recommendations.filter(c => Number(c.id.slice(1)) > 18).length, 10);
  assert.deepEqual(ids(after.items[0].favorite_candidates), ['c18']);
});

test("handled pairs do not erase exposure history: older pages rotate before a repeat", () => {
  const pool = Array.from({ length: 90 }, (_, i) => card(`handled-${i}`, {
    last_handled_at: new Date(now - 15 * day).toISOString(),
  }));
  const handled = new Set(ids(pool));
  const defaults = rules.takeBalancedRecommendations(source, pool, 10, handled, now);
  const seen = new Set(ids(defaults));
  const stamps = [];
  for (let i = 0; i < 6; i++) {
    stamps.push(new Date(now - 60000 + i * 1000).toISOString());
    const result = rules.replayRecommendationRefreshes(source, pool, defaults, stamps, handled, 10, now);
    assert.equal(result.recommendations.length, 10);
    assert.equal(result.recommendations.some(c => seen.has(c.id)), false);
    for (const c of result.recommendations) seen.add(c.id);
  }
});

test("recently handled locals wait behind other comparable locals without forcing distant matches", () => {
  const recent = Array.from({length: 15}, (_,i)=>card(`recent-${i}`, { last_handled_at: new Date(now-day).toISOString() }));
  const older = Array.from({length: 15}, (_,i)=>card(`older-${i}`, { region: '경기 수원', last_handled_at: new Date(now-10*day).toISOString() }));
  const distant = Array.from({length: 15}, (_,i)=>card(`distant-${i}`, { region: '제주' }));
  const sorted = rules.sortCandidatesForSource(source,[...recent,...older,...distant],'cooldown',now);
  const result = rules.takeBalancedRecommendations(source,sorted,10,new Set([...ids(recent),...ids(older)]),now);
  assert.ok(result.every(c=>c.id.startsWith('older-')));
  const small = rules.takeBalancedRecommendations(source,rules.sortCandidatesForSource(source,[...recent,...distant],'small',now),10,new Set(ids(recent)),now);
  assert.ok(small.every(c=>c.id.startsWith('recent-')));
  assert.equal(rules.isRecentlyHandledCandidate(card('boundary',{last_handled_at:new Date(now-7*day).toISOString()}),now),false);
});

test("extras explicitly rotate past high-priority previous extras within the same local tier", async () => {
  const tables = fixture(120);
  const at = Date.parse('2026-09-20T04:00:00Z');
  for (const [i,c] of tables.dating_1on1_cards.slice(1).entries()) {
    c.region = ['서울 강남구','서울 동작구','경기 수원','서울 송파구'][i%4];
    if (i < 20) c.recommendation_refresh_used_at = new Date(at-10000).toISOString();
  }
  tables.dating_1on1_plus_subscriptions = [{ user_id:'user-source',expires_at:new Date(at+day).toISOString() }];
  tables.dating_1on1_recommendation_refresh_events = [];
  let before=(await runApi(tables,{atTime:at})).body.items[0];
  for(let i=0;i<2;i++) {
    const t=at+1000+i*1000, stamp=new Date(t).toISOString();
    tables.dating_1on1_cards[0].recommendation_refresh_used_at=stamp;
    tables.dating_1on1_recommendation_refresh_events.push({card_id:'source',refreshed_at:stamp});
    const result=await runApi(tables,{atTime:t+1}), after=result.body.items[0];
    assert.equal(after.admin_recommendations.length,3);
    assert.equal(after.admin_recommendations.some(c=>ids(before.admin_recommendations).includes(c.id)),false);
    assert.equal(after.admin_recommendations.some(c=>ids(after.recommendations).includes(c.id)),false);
    assert.equal(after.recommendations.some(c=>ids(before.admin_recommendations).includes(c.id)),false, 'extra-to-main repeats wait while equally suitable unseen people remain');
    assert.equal(result.calls.some(c=>c.insert||c.update||c.delete),false);
    before=after;
  }
});

test("old recyclable pairs may fill local extras; recent and permanently rejected pairs cannot", async () => {
  const tables=fixture(45), at=Date.parse('2026-09-20T04:00:00Z');
  tables.dating_1on1_match_proposals=tables.dating_1on1_cards.slice(1).map((c,i)=>pair({
    id:`history-${i}`,candidate_card_id:c.id,candidate_user_id:c.user_id,
    state:i===0?'candidate_rejected':i===1?'source_declined':i<5?'source_skipped':'admin_canceled',
    updated_at:new Date(at-(i<5?1:14)*day).toISOString(), created_at:new Date(at-20*day).toISOString(),
  }));
  const group=(await runApi(tables,{atTime:at})).body.items[0];
  assert.equal(group.admin_recommendations.length,3);
  assert.ok(group.admin_recommendations.every(c=>Number(c.id.slice(1))>=5));
  assert.ok([...group.recommendations,...group.admin_recommendations].every(c=>!['c0','c1'].includes(c.id)));
});

test("extras in tiny and mixed-region pools remain unique, never overlap main or introduce rejected inputs", () => {
  for(const size of [0,1,3,9,10,11,12,15,20,30,70]) {
    const pool=Array.from({length:size},(_,i)=>card(`small-${i}`,{region:i%5===0?'부산':'서울 강남구'}));
    const defaults=rules.takeBalancedRecommendations(source,rules.sortCandidatesForSource(source,pool,'d',now),10,new Set(),now);
    const stamps=[new Date(now-10000).toISOString(),new Date(now-5000).toISOString()];
    const result=rules.replayRecommendationRefreshes(source,pool,defaults,stamps,new Set(),10,now,{limit:3,excludeIds:new Set(['small-1'])});
    assert.ok(result.extraRecommendations.length<=3);
    assert.equal(new Set(ids(result.extraRecommendations)).size,result.extraRecommendations.length);
    assert.ok(result.extraRecommendations.every(c=>!ids(result.recommendations).includes(c.id)&&c.id!=='small-1'));
    assert.deepEqual(result,rules.replayRecommendationRefreshes(source,pool,defaults,stamps,new Set(),10,now,{limit:3,excludeIds:new Set(['small-1'])}));
  }
});

test("extras rotate at midnight and refresh expiry for both sexes, without changing on repeated reads", async () => {
  const start = Date.parse('2026-09-01T14:59:00Z');
  for (const sex of ['male', 'female']) {
    const tables = fixture(120);
    tables.dating_1on1_cards[0].sex = sex;
    for (const c of tables.dating_1on1_cards.slice(1)) {
      c.sex = sex === 'male' ? 'female' : 'male'; c.birth_year = tables.dating_1on1_cards[0].birth_year;
    }
    tables.dating_1on1_recommendation_refresh_events = [];
    for (const offset of [0, 120000, day + 121000, day + 181000, 7 * day + 183000]) {
      const at = start + offset;
      const before = (await runApi(tables, { atTime: at })).body.items[0];
      const stamp = new Date(at + 1).toISOString();
      tables.dating_1on1_cards[0].recommendation_refresh_used_at = stamp;
      tables.dating_1on1_recommendation_refresh_events.push({ card_id: 'source', refreshed_at: stamp });
      const after = (await runApi(tables, { atTime: at + 2 })).body.items[0];
      const repeated = (await runApi(tables, { atTime: at + 3 })).body.items[0];
      assert.equal(after.admin_recommendations.length, 3);
      assert.equal(after.admin_recommendations.some(c => ids(before.admin_recommendations).includes(c.id)), false, `${sex}/${offset}`);
      assert.deepEqual(ids(after.admin_recommendations), ids(repeated.admin_recommendations));
      assert.equal(after.admin_recommendations.some(c => ids(after.recommendations).includes(c.id)), false);
    }
  }
});

test("soft handled history does not rank far-away people above enough compatible locals", () => {
  const locals = Array.from({ length: 20 }, (_, i) => card(`local-${i}`));
  const far = Array.from({ length: 20 }, (_, i) => card(`far-${i}`, { region: '제주' }));
  const sorted = rules.sortCandidatesForSource(source, [...far, ...locals], 'day', now);
  const result = rules.takeBalancedRecommendations(source, sorted, 10, new Set(ids(locals)), now);
  assert.equal(result.length, 10);
  assert.ok(result.every(c => c.id.startsWith('local-')));
});

test("daily variety works across different nearby cities instead of only exact distance ties", () => {
  const pool = Array.from({ length: 40 }, (_, i) => card(`variety-${i}`, {
    region: ['서울 서초구', '서울 송파구', '서울 동작구', '경기 과천시', '서울 강동구'][i % 5],
    age: 26 + i % 6,
  }));
  const dayOne = rules.sortCandidatesForSource(source, pool, '2026-09-15:admin-extra', now).slice(0, 3);
  const dayTwo = rules.sortCandidatesForSource(source, pool, '2026-09-16:admin-extra', now).slice(0, 3);
  assert.notDeepEqual(ids(dayOne).sort(), ids(dayTwo).sort());
  assert.deepEqual(dayOne, rules.sortCandidatesForSource(source, pool, '2026-09-15:admin-extra', now).slice(0, 3));
});

test("compatible new profiles appear during an active refresh without being counted in older history", () => {
  const pool = Array.from({ length: 40 }, (_, i) => card(`old-${i}`));
  const fresh = card('fresh-near', { created_at: new Date(now - 500).toISOString() });
  const far = card('fresh-far', { region: '제주', created_at: fresh.created_at });
  const ageMismatch = card('fresh-wrong-age', { age: 60, created_at: fresh.created_at });
  const defaults = pool.slice(0, 10);
  const stamps = [new Date(now - 2 * day).toISOString(), new Date(now - 1000).toISOString()];
  const before = rules.replayRecommendationRefreshes(source, pool, defaults, stamps, new Set(), 10, now);
  const after = rules.replayRecommendationRefreshes(source, [...pool, fresh, far, ageMismatch], defaults, stamps, new Set(), 10, now);
  assert.ok(ids(after.recommendations).includes(fresh.id));
  assert.ok(!ids(after.recommendations).includes(far.id));
  assert.ok(!ids(after.recommendations).includes(ageMismatch.id));
  assert.equal(after.recommendations.filter(c => ids(before.recommendations).includes(c.id)).length, 9);
  assert.deepEqual(after.seeds, before.seeds);
  const refreshed = rules.replayRecommendationRefreshes(source, [...pool, fresh], defaults, [...stamps, new Date(now).toISOString()], new Set(), 10, now);
  assert.equal(refreshed.recommendations.some(c => ids(after.recommendations).includes(c.id)), false);
});

test("unrefreshed main recommendations reserve space for new compatible profiles", () => {
  const active = Array.from({ length: 30 }, (_, i) => card(`active-${i}`, { last_active_at: new Date(now).toISOString() }));
  const fresh = Array.from({ length: 4 }, (_, i) => card(`fresh-${i}`, { created_at: new Date(now - 1000).toISOString() }));
  const sorted = rules.sortCandidatesForSource(source, [...active, ...fresh], 'day', now);
  const result = rules.takeBalancedRecommendations(source, sorted, 10, new Set(), now);
  assert.equal(result.filter(c => c.id.startsWith('fresh-')).length, 2);
  assert.equal(result.length, 10);
});

test("a formerly empty historical pool is refilled when enough new profiles register", () => {
  const pool = Array.from({ length: 20 }, (_, i) => card(`new-${i}`, { created_at: new Date(now - 500).toISOString() }));
  const result = rules.replayRecommendationRefreshes(source, pool, pool.slice(0, 10), [new Date(now - 1000).toISOString()], new Set(), 10, now);
  assert.equal(result.recommendations.length, 10);
  assert.equal(new Set(ids(result.recommendations)).size, 10);
});

test("extra candidates rotate with refresh and day while preserving quotas, favorites and no overlap", async () => {
  const tables = fixture(100);
  const atTime = Date.parse('2026-09-15T03:00:00Z');
  tables.dating_1on1_cards.slice(1).forEach((c, i) => {
    c.region = ['서울 서초구', '서울 송파구', '서울 동작구', '경기 과천시', '서울 강동구'][i % 5];
  });
  const before = (await runApi(tables, { atTime })).body.items[0];
  const nextDay = (await runApi(tables, { atTime: atTime + day })).body.items[0];
  assert.notDeepEqual(ids(before.admin_recommendations).sort(), ids(nextDay.admin_recommendations).sort());
  const stamp = new Date(atTime - 1000).toISOString();
  tables.dating_1on1_cards[0].recommendation_refresh_used_at = stamp;
  tables.dating_1on1_recommendation_refresh_events = [{ card_id: 'source', refreshed_at: stamp }];
  const snapshot = structuredClone(tables);
  const result = await runApi(tables, { atTime });
  const after = result.body.items[0];
  assert.notDeepEqual(ids(before.admin_recommendations).sort(), ids(after.admin_recommendations).sort());
  assert.equal(after.admin_recommendations.length, 3);
  assert.equal(after.admin_recommendations.some(c => ids(after.recommendations).includes(c.id)), false);
  assert.equal(after.refresh_used_count, 1);
  assert.equal(after.refresh_remaining, 0);
  assert.deepEqual(tables, snapshot);
  assert.equal(result.calls.some(c => c.insert || c.update || c.delete), false);
});

test("new-profile insertion still respects bans, blocks, withdrawals, active matches and favorites", async () => {
  const tables = fixture(50);
  const atTime = Date.parse('2026-09-16T03:00:00Z');
  const stamp = new Date(atTime - 60000).toISOString();
  for (const c of tables.dating_1on1_cards.slice(1, 8)) c.created_at = new Date(atTime - 1000).toISOString();
  tables.dating_1on1_cards[0].recommendation_refresh_used_at = stamp;
  tables.dating_1on1_recommendation_refresh_events = [{ card_id: 'source', refreshed_at: stamp }];
  tables.dating_user_blocks = [{ blocker_user_id: 'user-c0', blocked_user_id: 'user-source' }];
  tables.profiles.find(p => p.user_id === 'user-c1').is_banned = true;
  tables.profiles = tables.profiles.filter(p => p.user_id !== 'user-c2');
  tables.dating_1on1_candidate_favorites = [{ user_id: 'user-source', source_card_id: 'source', candidate_card_id: 'c3', created_at: stamp }];
  tables.dating_1on1_match_proposals = [
    pair({ candidate_card_id: 'c4', candidate_user_id: 'user-c4', state: 'mutual_accepted' }),
    pair({ id: 'rejected', candidate_card_id: 'c5', candidate_user_id: 'user-c5', state: 'candidate_rejected' }),
  ];
  const before = structuredClone(tables);
  const result = await runApi(tables, { atTime });
  assert.equal(result.response.status, 200);
  const group = result.body.items[0];
  assert.ok(ids(group.recommendations).includes('c6'));
  assert.ok(!allCandidates(result.body).some(c => ['c0', 'c1', 'c2', 'c3', 'c4', 'c5'].includes(c.id)));
  assert.deepEqual(ids(group.favorite_candidates), ['c3']);
  assert.equal(group.refresh_used_count, 1);
  assert.equal(group.refresh_remaining, 0);
  assert.deepEqual(tables, before);
});

test("history replay calculates geography once per candidate and never caches across sources", () => {
  const geography = load('@/lib/region-distance');
  let calls = 0;
  const instrumented = createLoader({ '@/lib/region-distance': {
    getRegionDistanceMeta: (...args) => { calls++; return geography.getRegionDistanceMeta(...args); },
  } })('@/lib/dating-1on1-recommendations');
  const pool = Array.from({ length: 500 }, (_, i) => card(`perf-${i}`));
  const seeds = Array.from({ length: 14 }, (_, i) => new Date(now - (14 - i) * 1000).toISOString());
  instrumented.replayRecommendationRefreshes(source, pool, pool.slice(0, 10), seeds, new Set(), 10, now, { limit: 3, excludeIds: new Set() });
  assert.equal(calls, pool.length);
  calls = 0;
  instrumented.replayRecommendationRefreshes({ ...source, region: '부산' }, pool, pool.slice(0, 10), seeds, new Set(), 10, now, { limit: 3, excludeIds: new Set() });
  assert.equal(calls, pool.length);
});

test("refresh replay ignores invalid, future, duplicate and expired history", () => {
  const pool = Array.from({length:40},(_,i)=>card(`history${i}`));
  const stamp = new Date(now-1000).toISOString();
  const result = rules.replayRecommendationRefreshes(source,pool,pool.slice(0,10),
    ['bad',new Date(now+1).toISOString(),new Date(now-7*day).toISOString(),stamp,stamp],new Set(),10,now);
  assert.deepEqual(result.seeds,[stamp]);
  assert.equal(result.recommendations.length,10);
});

test("refreshes more than 24 hours apart avoid the visible daily page, not a no-longer-displayed historical page", () => {
  const pool = Array.from({length:60},(_,i)=>card(`daily${i}`,{age:20+i%15}));
  const date = load('@/lib/weekly').getKstDateString(new Date(now));
  const defaults = rules.takeBalancedRecommendations(source,
    rules.sortCandidatesForSource(source, pool, `${date}:default`, now), 10, new Set(), now);
  const first = new Date(now-2*day).toISOString();
  const second = new Date(now-1000).toISOString();
  // GET no longer displays the first replay after its 24-hour window expires.
  // Insisting on avoiding that stale page can return the visible page unchanged.
  const after = rules.replayRecommendationRefreshes(source,pool,defaults,[first,second],new Set(),10,now).recommendations;
  assert.equal(after.some(c=>ids(defaults).includes(c.id)),false);
});

test("recovery replays only a recorded past timestamp within normal refresh history", () => {
  const stamp = '2026-09-08T13:30:00.000Z';
  const recovery = Date.parse(stamp);
  assert.equal(rules.getRecommendationRecoverySeed(stamp, recovery), stamp);
  assert.equal(rules.getRecommendationRecoverySeed(stamp, recovery - 1), null);
  assert.equal(rules.getRecommendationRecoverySeed(stamp, recovery + 7 * day - 1), stamp);
  assert.equal(rules.getRecommendationRecoverySeed(stamp, recovery + 7 * day), null);
  for (const missing of [null, undefined, '', 'invalid']) {
    assert.equal(rules.getRecommendationRecoverySeed(missing, recovery), null);
  }
});

test("automatic recovery is deterministic, quota-free, read-only and preserves safety/favorites", async () => {
  const cutoff = Date.parse('2026-09-08T13:12:00.000Z');
  const recovery = Date.parse('2026-09-08T13:30:00.000Z');
  for(const plus of [false,true]) for(const expired of [false,true]) {
    const tables = fixture(65);
    const times = [cutoff-3*day,cutoff-(expired?26*3600000:1000)].map(ms=>new Date(ms).toISOString());
    tables.dating_1on1_cards[0].recommendation_refresh_used_at=times[1];
    tables.dating_1on1_recommendation_refresh_events=times.map(refreshed_at=>({card_id:'source',refreshed_at}));
    tables.dating_1on1_recommendation_recoveries=[{user_id:'user-source',card_id:'source',refreshed_at:new Date(recovery).toISOString()}];
    if(plus)tables.dating_1on1_plus_subscriptions=[{user_id:'user-source',expires_at:new Date(recovery+day).toISOString()}];
    tables.profiles.find(p=>p.user_id==='user-c0').is_banned=true;
    tables.dating_1on1_candidate_favorites=[{user_id:'user-source',source_card_id:'source',candidate_card_id:'c1',created_at:new Date(cutoff).toISOString()}];
    const before=(await runApi(tables,{atTime:recovery-1})).body.items[0];
    const result=await runApi(tables,{atTime:recovery+1000});
    const after=result.body.items[0];
    const again=(await runApi(tables,{atTime:recovery+1000})).body.items[0];
    assert.equal(after.recovery_refresh_applied,true);
    for(const key of ['refresh_used_count','refresh_remaining','refresh_limit','next_refresh_at','refresh_used_at'])assert.equal(after[key],before[key],key);
    assert.equal(after.recommendations.some(c=>ids(before.recommendations).includes(c.id)),false);
    assert.deepEqual(ids(after.recommendations),ids(again.recommendations));
    assert.equal(after.recommendations.some(c=>['c0','c1'].includes(c.id)),false);
    assert.deepEqual(ids(after.favorite_candidates),['c1']);
    assert.equal(after.admin_recommendations.some(c=>ids(after.recommendations).includes(c.id)),false);
    assert.equal(result.calls.some(c=>c.insert||c.update||c.delete),false);
  }
});

test("reading after the normal refresh window never grants another recovery or changes quota", async () => {
  const cutoff = Date.parse('2026-09-08T13:12:00.000Z');
  const recovery = Date.parse('2026-09-08T13:30:00.000Z');
  const tables = fixture(65);
  const times = [cutoff - 6 * day, cutoff - 2 * day].map(ms => new Date(ms).toISOString());
  tables.dating_1on1_cards[0].recommendation_refresh_used_at = times[1];
  tables.dating_1on1_recommendation_refresh_events = times.map(refreshed_at => ({ card_id: 'source', refreshed_at }));
  tables.dating_1on1_recommendation_recoveries = [{ user_id: 'user-source', card_id: 'source', refreshed_at: new Date(recovery).toISOString() }];
  const before = structuredClone(tables);
  for (const atTime of [recovery + day - 1, recovery + day, recovery + 2 * day, recovery + 10 * day]) {
    const result = await runApi(tables, { atTime });
    assert.equal(result.response.status, 200);
    const group = result.body.items[0];
    assert.equal(group.recovery_refresh_applied, atTime < recovery + day);
    assert.equal(group.refresh_used_count, 0);
    assert.equal(group.refresh_remaining, 1);
    assert.equal(group.can_refresh, true);
    assert.equal(group.recommendations.length, 10);
    assert.equal(group.admin_recommendations.some(c => ids(group.recommendations).includes(c.id)), false);
    assert.equal(result.calls.filter(c => c.table === 'dating_1on1_recommendation_refresh_events').length, 1);
    assert.equal(result.calls.some(c => c.insert || c.update || c.delete), false);
    assert.deepEqual(tables, before);
  }
});

test("a manual refresh after recovery rotates again and charges only the real refresh", async () => {
  const cutoff = Date.parse('2026-09-08T13:12:00.000Z');
  const recovery = Date.parse('2026-09-08T13:30:00.000Z');
  for (const plus of [false, true]) {
    const tables = fixture(80);
    const times = [cutoff - 3 * day, cutoff - 26 * 3600000].map(ms => new Date(ms).toISOString());
    tables.dating_1on1_cards[0].recommendation_refresh_used_at = times[1];
    tables.dating_1on1_recommendation_refresh_events = times.map(refreshed_at => ({ card_id: 'source', refreshed_at }));
    tables.dating_1on1_recommendation_recoveries = [{ user_id: 'user-source', card_id: 'source', refreshed_at: new Date(recovery).toISOString() }];
    if (plus) tables.dating_1on1_plus_subscriptions = [{ user_id: 'user-source', expires_at: new Date(recovery + day).toISOString() }];
    const before = (await runApi(tables, { atTime: recovery + 1000 })).body.items[0];
    const refreshedAt = new Date(recovery + 2000).toISOString();
    tables.dating_1on1_cards[0].recommendation_refresh_used_at = refreshedAt;
    tables.dating_1on1_recommendation_refresh_events.push({ card_id: 'source', refreshed_at: refreshedAt });
    const after = (await runApi(tables, { atTime: recovery + 3000 })).body.items[0];
    assert.equal(after.recovery_refresh_applied, true);
    assert.equal(after.refresh_used_count, 1);
    assert.equal(after.refresh_remaining, plus ? 1 : 0);
    assert.equal(after.recommendations.length, 10);
    assert.equal(after.recommendations.some(c => ids(before.recommendations).includes(c.id)), false);
  }
});

test("recovery cannot restore blocked, active, rejected or withdrawn candidates in either direction", async () => {
  const cutoff = Date.parse('2026-09-08T13:12:00.000Z');
  const recovery = Date.parse('2026-09-08T13:30:00.000Z');
  const phoneLib = load('@/lib/dating-1on1-phone-blocks');
  const contactLib = load('@/lib/dating-contact-blocks');
  for (const reverse of [false, true]) {
    const tables = fixture(10);
    tables.dating_1on1_recommendation_refresh_events = [cutoff - 2 * day, cutoff - 1000]
      .map(ms => ({ card_id: 'source', refreshed_at: new Date(ms).toISOString() }));
    tables.dating_1on1_recommendation_recoveries = [{ user_id: 'user-source', card_id: 'source', refreshed_at: new Date(recovery).toISOString() }];
    tables.dating_user_blocks = [{ blocker_user_id: reverse ? 'user-c0' : 'user-source', blocked_user_id: reverse ? 'user-source' : 'user-c0' }];
    tables.dating_1on1_admin_user_blocks = [{ user_a_id: reverse ? 'user-c1' : 'user-source', user_b_id: reverse ? 'user-source' : 'user-c1' }];
    tables.dating_1on1_phone_blocks = [{ user_id: reverse ? 'user-c2' : 'user-source', phone_hash: phoneLib.hashOneOnOneBlockedPhone(tables.profiles[reverse ? 0 : 3].phone_e164) }];
    tables.dating_contact_blocks = [{ user_id: reverse ? 'user-c3' : 'user-source', block_type: 'phone', value_hash: contactLib.hashDatingContactBlockValue('phone', tables.profiles[reverse ? 0 : 4].phone_e164) }];
    tables.dating_1on1_match_proposals = ['mutual_accepted', 'candidate_rejected'].map((state, i) => {
      const other = `c${i + 4}`;
      return pair({ id: `pair-${other}`, state,
        source_card_id: reverse ? other : 'source', candidate_card_id: reverse ? 'source' : other,
        source_user_id: reverse ? `user-${other}` : 'user-source', candidate_user_id: reverse ? 'user-source' : `user-${other}`,
      });
    });
    tables.profiles = tables.profiles.filter(p => p.user_id !== 'user-c6');
    tables.profiles.find(p => p.user_id === 'user-c7').is_banned = true;
    tables.dating_1on1_candidate_favorites = [{ user_id: 'user-source', source_card_id: 'source', candidate_card_id: 'c8', created_at: new Date(cutoff).toISOString() }];
    const before = structuredClone(tables);
    const result = await runApi(tables, { atTime: recovery + 1000 });
    assert.equal(result.response.status, 200);
    assert.equal(result.body.items[0].recovery_refresh_applied, true);
    assert.deepEqual(ids(allCandidates(result.body)), ['c9']);
    assert.deepEqual(ids(result.body.items[0].favorite_candidates), ['c8']);
    assert.deepEqual(tables, before);
  }
});

test("missing recovery schema, unrelated records or refresh history cannot grant a correction", async () => {
  const atTime = Date.parse('2026-09-08T14:00:00.000Z');
  const tables = fixture(20);
  tables.dating_1on1_recommendation_refresh_events = [atTime - 3 * day, atTime - 2 * day]
    .map(ms => ({ card_id: 'source', refreshed_at: new Date(ms).toISOString() }));
  for (const record of [null,
    { user_id: 'someone-else', card_id: 'source' },
    { user_id: 'user-source', card_id: 'old-source' },
  ]) {
    tables.dating_1on1_recommendation_recoveries = record ? [{ ...record, refreshed_at: new Date(atTime - 1000).toISOString() }] : [];
    const result = await runApi(tables, { atTime });
    assert.equal(result.response.status, 200);
    assert.equal(result.body.items[0].recovery_refresh_applied, false);
  }
  const result = await runApi(tables, { atTime, intercept: q => q.table === 'dating_1on1_recommendation_recoveries'
    ? { data: null, error: { code: 'PGRST205', message: 'recovery table missing' } } : null });
  assert.equal(result.response.status, 200);
  assert.equal(result.body.items[0].recommendations.length, 10);
  assert.equal(result.body.items[0].recovery_refresh_applied, false);
});

test("activity lookup skips already-found busy members without losing quieter members", async () => {
  const tables = fixture(2);
  tables.dating_1on1_match_proposals = Array.from({ length: 2000 }, (_, index) => pair({
    id: `busy-${index}`, source_user_id: "user-c0", source_selected_at: new Date(now - 10000).toISOString(),
  }));
  tables.dating_1on1_match_proposals.push(pair({ id: "quiet", source_user_id: "user-c1", source_selected_at: new Date(now - day).toISOString() }));
  const db = mockDatabase(tables);
  const activity = await load("@/lib/dating-1on1-recommendation-data").fetchRecommendationActivity(db, ["user-c0", "user-c1"], now);
  assert.equal(activity.size, 2);
  assert.equal(db.calls.filter((query) => query.fields.includes("source_selected_at")).length, 2);
});
test("UUID lookup batches stay below the HTTP header limit", async () => {
  const result = await runApi(fixture(605));
  for (const query of result.calls) {
    for (const [operation, key, value] of query.filters) {
      if (operation === "in" && key === "user_id") assert.ok(value.length <= 200);
    }
  }
});

test("phone/contact blocks beyond the first 1000 rows are still enforced", async () => {
  const phoneRows = Array.from({ length: 1105 }, (_, i) => ({ id: String(i).padStart(5, "0"), user_id: "one-user", phone_hash: `hash-${i}` }));
  const contactRows = phoneRows.map((row) => ({ id: row.id, user_id: row.user_id, block_type: "phone", value_hash: row.phone_hash }));
  const db = mockDatabase({ dating_1on1_phone_blocks: phoneRows, dating_contact_blocks: contactRows });
  const phoneMap = await load("@/lib/dating-1on1-phone-blocks").getOneOnOnePhoneBlockMapForUsers(db, ["one-user"]);
  const contactMap = await load("@/lib/dating-contact-blocks").getDatingContactBlockMapForUsers(db, ["one-user"]);
  assert.equal(phoneMap.get("one-user").size, 1105);
  assert.equal(contactMap.get("one-user:phone").size, 1105);
});

for (const reverse of [false, true]) {
  for (const state of ["proposed", "source_selected", "candidate_accepted", "mutual_accepted"]) {
    test(`recreated source AND candidate cannot bypass ${state} (${reverse ? "reverse" : "direct"})`, async () => {
      const tables = fixture(2);
      for (const id of ["source", "c0"]) {
        const current = tables.dating_1on1_cards.find((row) => row.id === id);
        tables.dating_1on1_cards.push({ ...current, id: `old-${id}`, status: "rejected" });
      }
      tables.dating_1on1_match_proposals = [pair({ state,
        source_card_id: reverse ? "old-c0" : "old-source", candidate_card_id: reverse ? "old-source" : "old-c0",
        source_user_id: reverse ? "user-c0" : "user-source", candidate_user_id: reverse ? "user-source" : "user-c0",
        source_selected_at: new Date(Date.now() - 30 * day).toISOString(),
        created_at: new Date(Date.now() - 30 * day).toISOString(),
      })];
      const before = structuredClone(tables);
      assert.deepEqual(ids(allCandidates((await runApi(tables)).body)), ["c1"]);
      for (const admin of [false, true]) {
        const selected = await runSelect(tables, { admin });
        assert.equal(selected.response.status, 409);
        assert.equal(selected.calls.some((query) => query.insert || query.update), false);
        assert.deepEqual(selected.notifications, []);
      }
      assert.equal((await runFavorite(tables)).response.status, 409);
      assert.deepEqual(tables, before);
    });
  }
}

test("gender changed after an old card: no obsolete recommendation and neither endpoint accepts it", async () => {
  const tables = fixture(2);
  tables.dating_1on1_cards.push({ ...tables.dating_1on1_cards[1], id: "new-male", sex: "male", created_at: new Date().toISOString() });
  assert.deepEqual(ids(allCandidates((await runApi(tables)).body)), ["c1"]);
  for (const admin of [false, true]) {
    const result = await runSelect(tables, { admin });
    assert.equal(result.response.status, 409);
    assert.equal(result.calls.some((query) => query.insert), false);
  }
});

test("source gender follows newest card, and stale source selection reloads instead of matching", async () => {
  const tables = fixture(2);
  tables.dating_1on1_cards.push({ ...tables.dating_1on1_cards[0], id: "new-source", sex: "female", created_at: new Date().toISOString() });
  const body = (await runApi(tables)).body;
  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].source_card_id, "new-source");
  assert.deepEqual(allCandidates(body), []);
  const result = await runSelect(tables);
  assert.equal(result.response.status, 409);
  assert.equal(result.body.code, "STALE_SOURCE_IDENTITY");
});

test("cross-sex identity duplicates are detected across accounts and phone formats", async () => {
  const tables = fixture(2);
  const newer = { ...tables.dating_1on1_cards[1], id: "new-identity", user_id: "other-account", sex: "male", created_at: new Date().toISOString() };
  newer.phone = "01012345678";
  tables.profiles[1].phone_e164 = "+821012345678";
  tables.dating_1on1_cards[1].phone = "+821012345678";
  tables.dating_1on1_cards.push(newer);
  tables.profiles.push({ user_id: newer.user_id, phone_e164: newer.phone, is_banned: false });
  assert.deepEqual(ids(allCandidates((await runApi(tables)).body)), ["c1"]);
  assert.equal((await runSelect(tables)).response.status, 409);
});

test("same-timestamp latest identity uses the same deterministic ID tie-break for display and selection", async () => {
  const tables = fixture(2);
  tables.dating_1on1_cards.push({ ...tables.dating_1on1_cards[1], id: "z-new" });
  assert.deepEqual(new Set(ids(allCandidates((await runApi(tables)).body))), new Set(["c1", "z-new"]));
  assert.equal((await runSelect(tables)).response.status, 409);
  assert.equal((await runSelect(tables, { candidateId: "z-new" })).response.status, 200);
});

test("all historical rows are checked: closed rows cannot conceal an old pending request after 1000 rows", async () => {
  const tables = fixture(1);
  tables.dating_1on1_match_proposals = Array.from({ length: 1001 }, (_, i) => pair({ id: `closed-${i}`, state: "admin_canceled" }));
  tables.dating_1on1_match_proposals.push(pair({ id: "live", candidate_card_id: "old-c0", source_selected_at: "2025-01-01T00:00:00Z", created_at: "2025-01-01T00:00:00Z" }));
  assert.deepEqual(allCandidates((await runApi(tables)).body), []);
  const result = await runSelect(tables);
  assert.equal(result.response.status, 409);
  assert.equal(result.calls.some((query) => query.update || query.insert), false);
});

for (const reverse of [false, true]) test(`pending requests never expire through recommendations or resend (${reverse ? "reverse" : "direct"})`, async () => {
  for (const stamp of [new Date(now - 2 * day + 1).toISOString(), new Date(now - 2 * day).toISOString(),
    new Date(now - 2 * day - 1).toISOString(), new Date(now - 90 * day).toISOString(), null, "invalid", new Date(now + day).toISOString()]) {
    const tables = fixture(2);
    tables.dating_1on1_match_proposals = [pair({ source_selected_at: stamp, updated_at: stamp, created_at: stamp,
      source_card_id: reverse ? "c0" : "source", candidate_card_id: reverse ? "source" : "c0",
      source_user_id: reverse ? "user-c0" : "user-source", candidate_user_id: reverse ? "user-source" : "user-c0",
    })];
    tables.dating_1on1_candidate_favorites = [{ id: "saved", user_id: "user-source", source_card_id: "source", candidate_card_id: "c0", created_at: new Date(now).toISOString() }];
    const before = structuredClone(tables);
    const recommendations = await runApi(tables, { atTime: now });
    assert.equal(recommendations.response.status, 200);
    assert.deepEqual(ids(allCandidates(recommendations.body)), ["c1"]);
    assert.deepEqual(recommendations.body.items[0].favorite_candidates, []);
    const result = await runSelect(tables, { atTime: now });
    assert.equal(result.response.status, 409);
    assert.equal(result.body.code, "CANDIDATE_ALREADY_HANDLED");
    assert.match(result.body.error, /기존 매칭은 그대로 유지/);
    assert.deepEqual(result.notifications, []);
    assert.ok(result.calls.every(q => !q.insert && !q.update && !q.delete));
    assert.equal((await runFavorite(tables)).response.status, 409);
    assert.deepEqual(tables, before);
  }
});

for (const plus of [false, true]) test(`refresh excludes old pending requests without extra quota writes (Plus=${plus})`, async () => {
  const tables = fixture(80);
  if (plus) tables.dating_1on1_plus_subscriptions = [{ user_id: "user-source", starts_at: new Date(now - day).toISOString(), expires_at: new Date(now + day).toISOString() }];
  tables.dating_1on1_match_proposals = Array.from({ length: 20 }, (_, i) => pair({
    id: `pending-${i}`, candidate_card_id: `c${i}`, candidate_user_id: `user-c${i}`, source_selected_at: new Date(now - 30 * day).toISOString(),
  }));
  const pairsBefore = structuredClone(tables.dating_1on1_match_proposals);
  const result = await runRefresh(tables);
  assert.equal(result.response.status, 200);
  assert.equal(result.body.refresh_consumed, true);
  assert.equal(result.rpcCalls.length, 1);
  assert.equal(result.rpcCalls[0].p_limit, plus ? 2 : 1);
  const after = await runApi(tables, { atTime: now + 1 });
  assert.ok(allCandidates(after.body).every(c => Number(c.id.slice(1)) >= 20));
  assert.equal(allCandidates(after.body).length, 13);
  assert.deepEqual(tables.dating_1on1_match_proposals, pairsBefore);
});

test("an entirely pending pool never consumes a refresh or recycles a request", async () => {
  const tables = fixture(1);
  tables.dating_1on1_match_proposals = [pair({ source_selected_at: new Date(now - 30 * day).toISOString() })];
  const before = structuredClone(tables);
  const result = await runRefresh(tables);
  assert.equal(result.response.status, 200);
  assert.equal(result.body.refresh_consumed, false);
  assert.equal(result.rpcCalls.length, 0);
  assert.deepEqual(tables, before);
});

test("explicitly canceled pairs remain recyclable without rewriting their history", async () => {
  for (const state of ["source_skipped", "admin_canceled"]) {
    const tables = fixture(1);
    tables.dating_1on1_match_proposals = [pair({ state, updated_at: new Date(now - 30 * day).toISOString() })];
    const closed = structuredClone(tables.dating_1on1_match_proposals[0]);
    assert.deepEqual(ids(allCandidates((await runApi(tables, { atTime: now })).body)), ["c0"]);
    const result = await runSelect(tables, { atTime: now });
    assert.equal(result.response.status, 200);
    assert.deepEqual(tables.dating_1on1_match_proposals[0], closed);
    assert.equal(tables.dating_1on1_match_proposals[1].state, "source_selected");
    assert.deepEqual(result.notifications.sort(), ["email", "site", "sms"]);
    const repeat = await runSelect(tables, { atTime: now });
    assert.equal(repeat.response.status, 409);
    assert.deepEqual(repeat.notifications, []);
    assert.equal(tables.dating_1on1_match_proposals.length, 2);
  }
});

test("a concurrent insert conflict never cancels history or sends notifications", async () => {
  const tables = fixture(1);
  const before = structuredClone(tables);
  const result = await runSelect(tables, { intercept: query => query.insert ? { data: null, error: { code: "23505", message: "duplicate pair" } } : null });
  assert.equal(result.response.status, 409);
  assert.equal(result.body.code, "CANDIDATE_PAIR_ACTIVE");
  assert.deepEqual(result.notifications, []);
  assert.ok(result.calls.every(q => !q.update && !q.delete));
  assert.deepEqual(tables, before);
});

test("normal selection succeeds, but replay cannot insert a second user-pair", async () => {
  for (const admin of [false, true]) {
    const tables = fixture(1);
    assert.equal((await runSelect(tables, { admin })).response.status, 200);
    assert.equal((await runSelect(tables, { admin })).response.status, 409);
    assert.equal(tables.dating_1on1_match_proposals.length, 1);
  }
});

test("selection still rejects banned, withdrawn, blocked and permanently rejected members", async () => {
  for (const condition of ["banned", "withdrawn", "blocked", "rejected", "reverse-rejected"]) {
    const tables = fixture(1);
    if (condition === "banned") tables.profiles[1].is_banned = true;
    if (condition === "withdrawn") tables.profiles.pop();
    if (condition === "blocked") tables.dating_user_blocks = [{ id: "block", blocker_user_id: "user-c0", blocked_user_id: "user-source" }];
    if (condition === "rejected") tables.dating_1on1_match_proposals = [pair({ state: "candidate_rejected", candidate_card_id: "old-c0" })];
    if (condition === "reverse-rejected") tables.dating_1on1_match_proposals = [pair({ state: "source_declined", source_user_id: "user-c0", candidate_user_id: "user-source" })];
    for (const admin of [false, true]) {
      const result = await runSelect(tables, { admin });
      assert.equal(result.response.status, 409, condition);
      assert.equal(result.calls.some((query) => query.insert), false);
    }
  }
});

test("new identity/history safety queries fail closed", async () => {
  const failure = { data: null, error: { code: "XX000", message: "backend unavailable" } };
  for (const field of ["id,user_id,phone,created_at,birth_year", "id,source_card_id,candidate_card_id,source_user_id,candidate_user_id,state,source_selected_at,updated_at,created_at"]) {
    const intercept = (query) => query.fields === field ? failure : null;
    assert.equal((await runApi(fixture(1), { intercept })).response.status, 500);
    for (const admin of [false, true]) {
      const result = await runSelect(fixture(1), { intercept, admin });
      assert.equal(result.response.status, 500);
      assert.equal(result.calls.some((query) => query.insert), false);
    }
  }
});

test("selection preserves authentication, admin-role and source ownership boundaries", async () => {
  assert.equal((await runSelect(fixture(), { signedIn: false })).response.status, 401);
  assert.equal((await runSelect(fixture(), { admin: true, allowedAdmin: false })).response.status, 403);
  assert.equal((await runSelect(fixture(), { sourceId: "c1" })).response.status, 403);
});

test("large pools validate only the displayed shortlist, without loading all identity rows", async () => {
  const result = await runApi(fixture(1005));
  const ownerLookups = result.calls.filter((query) => query.fields === "id,user_id,phone,created_at,birth_year" &&
    query.filters.some(([op, key]) => op === "in" && key === "user_id"));
  assert.equal(ownerLookups.length, 1);
  assert.equal(ownerLookups[0].filters.find(([op, key]) => op === "in" && key === "user_id")[2].length, 14);
  assert.equal(allCandidates(result.body).length, 13);
});

test("stale shortlist members are refilled, and an entirely stale pool terminates without leaking photos", async () => {
  for (const staleCount of [20, 30]) {
    const tables = fixture(30);
    for (const row of tables.dating_1on1_cards.slice(1, staleCount + 1)) {
      tables.dating_1on1_cards.push({ ...row, id: `new-${row.id}`, sex: "male", created_at: new Date().toISOString() });
    }
    const result = await runApi(tables);
    assert.equal(result.response.status, 200);
    const candidates = allCandidates(result.body);
    assert.equal(candidates.length, 30 - staleCount);
    assert.equal(new Set(ids(candidates)).size, candidates.length);
    const photoScans = result.calls.filter((query) => query.fields.includes("photo_paths"));
    assert.equal(photoScans.length, staleCount === 30 ? 0 : 1);
    assert.ok(result.calls.length < 100);
  }
});
