/* eslint-disable @typescript-eslint/no-require-imports */
// Offline only: exercise real UI handlers and copy without touching a real account.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
function evaluate(code, bindings = {}) {
  const output = ts.transpileModule(code, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', ...Object.keys(bindings), output)(require, mod, mod.exports, ...Object.values(bindings));
  return mod.exports;
}
const copy = evaluate(read('lib/dating-1on1-refresh-copy.ts'));
test('personal newcomer copy is bounded, optional and suppresses contradictory unused-refresh encouragement', () => {
  const usage = { source_card_id: 'source', source_card_status: 'approved', can_refresh: true,
    refresh_remaining: 1, refresh_used_count: 0, candidate_pool_count: 20, refresh_used_at: null };
  assert.equal(copy.shouldShowOneOnOneRefreshReminder(usage), true);
  assert.equal(copy.getOneOnOneNewCandidateCopy(usage), null);
  for (const notice of [{ state: 'waiting', new_candidate_count: 0 }, { state: 'updated', new_candidate_count: 2 }]) {
    const value = { ...usage, new_candidate_notice: notice };
    assert.ok(copy.getOneOnOneNewCandidateCopy(value));
    assert.equal(copy.shouldShowOneOnOneRefreshReminder(value), false);
    assert.ok(!copy.getOneOnOneNewCandidateCopy(value).includes('\ufffd'));
  }
  for (const notice of [null, {}, { state: 'updated', new_candidate_count: 0 }, { state: 'updated', new_candidate_count: 999 },
    { state: 'updated', new_candidate_count: '2' }, { state: 'waiting', new_candidate_count: 1 }]) {
    assert.equal(copy.getOneOnOneNewCandidateCopy({ ...usage, new_candidate_notice: notice }), null);
  }
});
const parsed = new Map();
function ast(file) {
  if (!parsed.has(file)) parsed.set(file, ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
  return parsed.get(file);
}
function find(node, predicate) {
  if (predicate(node)) return node;
  let result;
  ts.forEachChild(node, child => { if (!result) result = find(child, predicate); });
  return result;
}
const homeFile = 'app/community/dating/cards/page.tsx';
const myFile = 'app/mypage/page.tsx';
const nextAt = '2026-09-17T14:56:35.484405+00:00';
const quota = (remaining = 1, limit = 2) => ({ source_card_id: 'fixture-card', refresh_limit: limit,
  refresh_remaining: remaining, can_refresh: remaining > 0, next_refresh_at: remaining === 0 ? nextAt : null });

const reminderNow=Date.parse('2026-11-01T06:00:00Z');
const unused={...quota(),source_card_status:'approved',refresh_used_count:0,refresh_used_at:null,candidate_pool_count:20,recovery_refresh_applied:false};
test('unused refresh reminder uses existing eligible metadata; never refreshed and 24h-old are included',()=>{
  assert.equal(copy.shouldShowOneOnOneRefreshReminder(unused,reminderNow),true);
  assert.equal(copy.shouldShowOneOnOneRefreshReminder({...unused,refresh_used_at:'2026-10-31T06:00:00Z'},reminderNow),true);
  assert.equal(copy.shouldShowOneOnOneRefreshReminder({...unused,refresh_used_at:'2026-10-31T15:00:00+09:00'},reminderNow),true);
  assert.equal(copy.shouldShowOneOnOneRefreshReminder({...unused,refresh_bonus_remaining:2},reminderNow),true);
  assert.doesNotMatch(copy.ONE_ON_ONE_UNUSED_REFRESH_COPY,/새 후보가|새로운 후보가|반드시|무료|오늘만/);
});
for(const change of [
  {can_refresh:false},{can_refresh:undefined},{refresh_remaining:0},{refresh_remaining:-1},{refresh_remaining:NaN},{refresh_remaining:1.5},{refresh_remaining:'2'},
  {refresh_used_count:1},{refresh_used_count:undefined},{refresh_used_at:undefined},{refresh_used_at:'invalid'},
  {refresh_used_at:'2026-10-31T06:00:00.001Z'},{refresh_used_at:'2026-11-02T06:00:00Z'},
  {source_card_id:''},{source_card_id:42},{source_card_status:'hidden'},{source_card_status:'rejected'},{source_card_status:undefined},
  {candidate_pool_count:0},{candidate_pool_count:undefined},{recovery_refresh_applied:true}
])test('unused reminder excludes unknown/recent/ineligible state '+JSON.stringify(change),()=>{
  assert.equal(copy.shouldShowOneOnOneRefreshReminder({...unused,...change},reminderNow),false);
});
test('missing usage and invalid time never show a refresh reminder',()=>{
  for(const usage of [null,undefined,{}])assert.equal(copy.shouldShowOneOnOneRefreshReminder(usage,reminderNow),false);
  assert.equal(copy.shouldShowOneOnOneRefreshReminder(unused,NaN),false);
});

test('compensation copy separates bonus from rolling quota without inventing a larger subscription', () => {
  const input={...quota(4,2),refresh_bonus_remaining:2};
  assert.match(copy.getOneOnOneRefreshCopy(input).summary,/일반 2회 \+ 보상 2회/);
  assert.match(copy.getOneOnOneRefreshCopy(input).summary,/사용 전까지 유지/);
  assert.doesNotMatch(copy.getOneOnOneRefreshCopy(input).summary,/2회 중 4회/);
  assert.match(copy.buildOneOnOneRefreshConfirmation(input),/일반 횟수부터/);
  assert.match(copy.buildOneOnOneRefreshConfirmation(input),/다시 충전되지 않아요/);
  assert.match(copy.ONE_ON_ONE_REFRESH_POLICY_COPY,/기본·플러스 횟수는/);
});

test('refresh explains gradual region/age expansion and does not call an old page new', () => {
  assert.match(copy.buildOneOnOneRefreshConfirmation(quota()), /나이가 맞는 후보부터 가까운 지역순/);
  assert.match(copy.buildOneOnOneRefreshConfirmation(quota()), /가까운 기존 후보가 일부 함께 보일 수 있어요/);
  const text = copy.buildOneOnOneRefreshSuccess({ refresh_consumed: false, refresh_remaining: 2 });
  assert.match(text, /새로 보여드릴 후보를 찾지 못해 횟수를 사용하지 않았어요/);
  assert.match(text, /2회 그대로/);
  assert.doesNotMatch(text, /후보 \d+명이 바뀌었어요/);
});

test('repeat-only rotation clearly describes another existing page with no charge', () => {
  const text = copy.buildOneOnOneRefreshSuccess({ refresh_consumed: false, rotated_candidate_count: 10, changed_candidate_count: 0, refresh_remaining: 2 });
  assert.match(text, /이전에 본 후보 중 다른 10명/);
  assert.match(text, /횟수는 사용하지 않았어요/);
  assert.match(text, /2회 그대로/);
  assert.doesNotMatch(text, /새로고침 1회를 사용/);
});

for (const limit of [1, 2]) for (let remaining = 1; remaining <= limit; remaining++) {
  test(`confirmation clearly distinguishes before/after: ${remaining}/${limit}`, () => {
    const result = copy.buildOneOnOneRefreshConfirmation(quota(remaining, limit));
    assert.equal(result.split('\n')[2], '이미 본 후보만 나오면 횟수는 그대로예요.');
    assert.match(result,/안 본 후보가 나오면: 사용 전/);
    assert.ok(result.includes(`사용 전 ${remaining}회 → 이번 사용 후 ${remaining - 1}회`));
    assert.ok(result.includes(`최근 24시간 기준 최대 ${limit}회`));
    assert.ok(result.includes('자정에 초기화되지 않아요'));
    assert.ok(!result.includes('\ufffd'));
  });
}
test('empty or invalid data never invents exhaustion, a negative balance or an eligibility time', () => {
  assert.equal(copy.getOneOnOneRefreshCopy(null).button, '이용 상태 확인 중');
  for (const value of [undefined, null, NaN, -1, 1.5, '2']) {
    const input = { refresh_remaining: value, refresh_limit: value, next_refresh_at: 'invalid' };
    const text = JSON.stringify(copy.getOneOnOneRefreshCopy(input)) + copy.buildOneOnOneRefreshConfirmation(input) + copy.buildOneOnOneRefreshSuccess(input);
    assert.ok(!/NaN|Invalid Date|-1회|undefined|이용 완료/.test(text));
  }
});
test('next refresh is KST, rounded up to the first eligible second', () => {
  const result = copy.formatOneOnOneNextRefresh(nextAt);
  assert.match(result, /9\. 17\./); assert.match(result, /오후 11:56:36/);
  assert.equal(copy.formatOneOnOneNextRefresh('invalid'), null);
  const midnight = copy.formatOneOnOneNextRefresh('2026-09-17T14:59:59.900Z');
  assert.match(midnight, /9\. 18\./); assert.match(midnight, /오전 12:00:00/);
});
test('exhausted copy preserves membership meaning and shows the server-provided next time', () => {
  const result = copy.getOneOnOneRefreshCopy(quota(0));
  assert.equal(result.button, '다음 이용 대기');
  assert.match(result.summary, /2회 중 0회/);
  assert.match(result.next, /오후 11:56:36부터 \(한국 시간\)/);
  assert.ok(!JSON.stringify(result).includes('24시간 이용 완료'));
});
test('success never mistakes an unknown balance for zero or repeats the pre-use count', () => {
  assert.match(copy.buildOneOnOneRefreshSuccess(quota(0)), /사용 후 0회/);
  assert.match(copy.buildOneOnOneRefreshSuccess(quota(1)), /사용 후 1회/);
  assert.ok(!copy.buildOneOnOneRefreshSuccess({}).includes('0회'));
});

test('no-change success preserves quota wording and changed success shows the actual new people count', () => {
  const text = copy.buildOneOnOneRefreshSuccess({ refresh_consumed: false, changed_candidate_count: 0, refresh_remaining: 2 });
  assert.match(text, /횟수를 사용하지 않았어요/); assert.match(text, /2회 그대로/);
  assert.doesNotMatch(text, /1회를 사용했어요/);
  assert.match(copy.buildOneOnOneRefreshSuccess({ refresh_consumed: true, changed_candidate_count: 7, refresh_remaining: 1 }), /후보 7명이 바뀌었어요/);
});

function handler(kind, options = {}) {
  const file = kind === 'home' ? homeFile : myFile;
  const name = kind === 'home' ? 'handleOneOnOneRecommendationRefresh' : 'handleRefreshOneOnOneRecommendations';
  const node = find(ast(file), n => ts.isVariableDeclaration(n) && n.name.getText() === name);
  assert.ok(node);
  const fn = kind === 'home' ? node.initializer.arguments[0] : node.initializer;
  const calls = [], alerts = [], confirmations = [], states = [];
  let pending = options.busy ? ['fixture-card'] : [];
  const usage = options.usage ?? quota(1);
  const bindings = {
    flushCandidateImpressions: async () => {},
    ...copy,
    refreshingOneOnOneRecommendationIds: pending,
    oneOnOneRefreshLocksRef: { current: new Set(pending) }, oneOnOneRefreshReadError: '',
    oneOnOneRefreshNeedsReloadRef: { current: false },
    setOneOnOneHomeError: message => { if (message) alerts.push(message); },
    setOneOnOneRefreshReadError: message => { if (message) alerts.push(message); },
    oneOnOneHome: { recommendations: [usage] }, myOneOnOneAutoRecommendations: [usage],
    setRefreshingOneOnOneRecommendationIds: update => { pending = update(pending); states.push([...pending]); },
    confirmOneOnOneRefresh: async usage => { confirmations.push(copy.buildOneOnOneRefreshConfirmation(usage)); return options.confirm !== false; },
    setOneOnOneRefreshNotice: notice => { if (notice) alerts.push(notice.message); },
    reloadOneOnOneHome: async () => calls.push('reload'),
    reloadOneOnOneRecommendations: async () => calls.push('reload'),
    fetchClientJson: async (url, init, timeout) => {
      assert.equal(timeout, 30000);
      calls.push('post');
      assert.equal(url, '/api/dating/1on1/recommendations/refresh');
      assert.equal(init.method, 'POST');
      assert.deepEqual(JSON.parse(init.body), { source_card_id: 'fixture-card', refresh_contract: 2 });
      if (options.networkError) throw new Error('fixture network failure');
      const body = options.body ?? { ok: true, ...quota(0) };
      return { response: Response.json(body, { status: options.status ?? 200 }), body };
    },
  };
  const run = evaluate('exports.run = ' + fn.getText(ast(file)) + ';', bindings).run;
  return { run: () => run('fixture-card'), calls, alerts, confirmations, states };
}
for (const kind of ['home', 'mypage']) {
  test(`${kind}: cancellation does not consume or reload`, async () => {
    const view = handler(kind, { confirm: false }); await view.run();
    assert.match(view.confirmations[0], /사용 전 1회 → 이번 사용 후 0회/);
    assert.deepEqual(view.calls, []); assert.deepEqual(view.alerts, []); assert.deepEqual(view.states, []);
  });
  test(`${kind}: completion uses actual POST balance and next time, not the stale screen`, async () => {
    const view = handler(kind, { usage: quota(2) }); await view.run();
    assert.match(view.confirmations[0], /사용 전 2회 → 이번 사용 후 1회/);
    assert.deepEqual(view.calls, ['post', 'reload']);
    assert.match(view.alerts[0], /사용 후 0회/); assert.match(view.alerts[0], /오후 11:56:36/);
    assert.deepEqual(view.states.at(-1), []);
  });
  for (const remaining of [0, 1]) test(`${kind}: actual successful remaining ${remaining} is shown`, async () => {
    const view = handler(kind, { body: { ok: true, ...quota(remaining) } }); await view.run();
    assert.match(view.alerts[0], new RegExp(`사용 후 ${remaining}회`));
  });
  test(`${kind}: rejection does not claim success or retry consumption`, async () => {
    const view = handler(kind, { status: 409, body: { error: '사용 횟수를 모두 이용했어요.', request_id: 'fixture-id' } });
    await view.run(); assert.deepEqual(view.calls, kind === 'mypage' ? ['post', 'reload'] : ['post']);
    assert.match(view.alerts[0], /fixture-id/); assert.ok(!view.alerts[0].includes('1회를 사용했어요'));
    assert.deepEqual(view.states.at(-1), []);
  });
  test(`${kind}: network failure clears the pending indicator without automatic retries`, async () => {
    const view = handler(kind, { networkError: true }); await view.run();
    assert.deepEqual(view.calls, ['post']); assert.match(view.alerts[0], /network failure/);
    assert.deepEqual(view.states.at(-1), []);
  });
  test(`${kind}: existing in-flight guard still prevents another request`, async () => {
    const view = handler(kind, { busy: true }); await view.run();
    assert.deepEqual(view.calls, []); assert.deepEqual(view.confirmations, []);
  });
}

function nodes(tree) {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  return !tree || typeof tree !== 'object' ? [] : [tree, ...nodes(tree.props?.children)];
}
function text(tree) {
  return Array.isArray(tree) ? tree.map(text).join('') : tree && typeof tree === 'object' ? text(tree.props?.children) : String(tree ?? '');
}
for (const remaining of [0, 1, 2]) for (const replacingSourceId of [null, 'fixture-card', 'other-card']) test(`real home result markup shows ${remaining} remaining and preserves button permission during ${replacingSourceId ?? 'no replacement'}`, () => {
  const source = ast('components/dating/OneOnOneHomePanel.tsx');
  const renderer = find(source, n => ts.isFunctionDeclaration(n) && n.name?.text === 'renderRefreshControl');
  assert.ok(renderer);
  const requests = [];
  const {render} = evaluate(renderer.getText(source) + '; exports.render = renderRefreshControl;', {
    ageValid: true, refreshAgeRange: undefined, refreshingRecommendationIds: [], onRefreshRecommendations(id) { requests.push(id); }, onReload() {},
    OneOnOneRefreshControl: 'RefreshControl', refreshNotice: null, plusActive: false,
    favoriteBusyKeys: [],
    processingAutoKeys: [],
    singleRefreshBusy: replacingSourceId ? { sourceCardId: replacingSourceId, candidateId: 'candidate' } : null,
  });
  const control = render(quota(remaining));
  assert.equal(control.props.blocked, remaining === 0 || replacingSourceId === 'fixture-card');
  assert.equal(control.props.usage.refresh_remaining, remaining);
  assert.equal(control.props.busy, false);
  assert.deepEqual(requests, []);
  control.props.onRequest();
  assert.deepEqual(requests, ['fixture-card']);
});
for (const remaining of [0, 1]) for (const replacingSourceId of [null, 'fixture-card', 'other-card']) test(`real mypage refresh button preserves availability ${remaining} during ${replacingSourceId ?? 'no replacement'}`, () => {
  const source = ast(myFile);
  const node = find(source, n => ts.isJsxSelfClosingElement(n) && n.tagName.getText() === 'OneOnOneRefreshControl'
    && n.getText(source).includes('handleRefreshOneOnOneRecommendations(item.id)'));
  const tree = evaluate('exports.tree = ' + node.getText(source) + ';', {
    item: { id: 'fixture-card' }, handleRefreshOneOnOneRecommendations() {},
    canRefreshAutoRecommendations: remaining > 0, refreshingAutoRecommendations: false,
    oneOnOneRefreshReadError: '', priorityBoostActive: false,
    OneOnOneRefreshControl: 'RefreshControl', autoRecommendationGroup: quota(remaining), oneOnOneRefreshNotice: null,
    singleRefreshBusy: replacingSourceId ? { sourceCardId: replacingSourceId, candidateId: 'candidate' } : null,
  }).tree;
  assert.equal(tree.props.blocked, remaining === 0 || replacingSourceId === 'fixture-card');
  assert.equal(tree.props.usage.refresh_remaining, remaining);
});
test('all affected customer copy drops ambiguous calendar-day/completion wording', () => {
  for (const file of [homeFile, 'components/dating/OneOnOneHomePanel.tsx', myFile, 'components/dating/DatingPlusOffers.tsx']) {
    const source = read(file);
    assert.ok(!source.includes('24시간 이용 완료'));
    assert.ok(!source.includes('후보 새로고침 하루 2회'));
  }
  assert.ok(read('components/dating/OneOnOneRefreshControl.tsx').includes('ONE_ON_ONE_REFRESH_POLICY_COPY'));
});

const controlSource = ast('components/dating/OneOnOneRefreshControl.tsx');
const controlFn = find(controlSource, n => ts.isFunctionDeclaration(n) && n.name?.text === 'OneOnOneRefreshControl');
const renderControl = evaluate('exports.render = ' + controlFn.getText(controlSource).replace('export default ', '') + ';', {
  ...copy, RefreshCandidateEstimate: 'RefreshCandidateEstimate', useState: value => [value, () => {}],
}).render;

test('compact unused hint adds no action, fetch or consent bypass; busy/error/result hides it',()=>{
  let calls=0;
  for(const flags of [{},{busy:true},{blocked:true},{notice:{kind:'error',message:'확인해 주세요.'}},{notice:{kind:'success',message:'후보가 바뀌었어요.'}}]){
    const tree=renderControl({usage:unused,busy:false,onRequest:()=>calls++,...flags});
    assert.equal(text(tree).includes(copy.ONE_ON_ONE_UNUSED_REFRESH_COPY),Object.keys(flags).length===0);
    assert.equal(nodes(tree).filter(n=>n.type==='button').length,1);
    assert.equal(calls,0,'rendering the hint never sends a request');
  }
  const tree=renderControl({usage:unused,busy:false,onRequest:()=>calls++});
  nodes(tree).find(n=>n.type==='button').props.onClick();assert.equal(calls,1,'original handler remains the only action');
});
test('wider-region notice is compact, read-only, and absent on local or legacy responses', () => {
  for (const widened of [undefined, false, true, 'true', 1]) {
    const tree = renderControl({ usage: { ...quota(), recommendation_region_widened: widened }, busy: false, onRequest() {} });
    const paragraphs = nodes(tree).filter(n => n.type === 'p' && text(n) === copy.ONE_ON_ONE_WIDER_REGION_COPY);
    assert.equal(paragraphs.length, widened === true ? 1 : 0);
    if (widened === true) assert.match(paragraphs[0].props.className, /text-xs.*text-neutral-500/);
    assert.equal(nodes(tree).filter(n => n.type === 'button').length, 1, 'no region selector or extra action');
  }
  assert.match(copy.ONE_ON_ONE_WIDER_REGION_COPY, /가까운 새 후보는 우선 추천/);
});
for (const remaining of [0, 1, 2]) test(`shared refresh control preserves quota, 44px target and policy: ${remaining}`, () => {
  const tree = renderControl({ usage: quota(remaining), busy: false, onRequest() {} });
  const button = nodes(tree).find(n => n.type === 'button');
  assert.equal(button.props.disabled, remaining === 0);
  const label = remaining === 0 ? '다음 이용 대기' : '다른 사람 더 보기';
  assert.equal(button.props['aria-label'], remaining === 0 ? label : `${label} · ${remaining}회 남음`);
  assert.ok(nodes(button).some(n => n.type === 'span' && text(n) === label));
  assert.ok(nodes(button).some(n => n.props?.['aria-hidden'] === 'true' && text(n) === '↻'));
  assert.ok(button.props.className.includes('min-h-[44px]'));
  assert.match(text(button), new RegExp(`${remaining}회 남음`));
  assert.ok(text(tree).includes(copy.ONE_ON_ONE_REFRESH_POLICY_COPY));
  assert.equal(nodes(tree).find(n => n.type === 'details').props.open, undefined);
  if (remaining === 0) assert.match(text(tree), /오후 11:56:36/);
  assert.equal(nodes(renderControl({ usage: quota(remaining), busy: true, onRequest() {} })).find(n => n.type === 'button').props.disabled, true);
  assert.equal(nodes(renderControl({ usage: quota(remaining), blocked: true, busy: false, onRequest() {} })).find(n => n.type === 'button').props.disabled, true);
});
test('the full refresh button never announces a made-up balance when the server omits the count', () => {
  const tree = renderControl({ usage: { can_refresh: true }, busy: false, onRequest() {} });
  const button = nodes(tree).find(n => n.type === 'button');
  assert.equal(button.props['aria-label'], '다른 사람 더 보기');
  assert.doesNotMatch(text(button), /\d+회/);
});
test('unknown quota stays disabled; inline failure is an alert and success is a status', () => {
  assert.equal(nodes(renderControl({ busy: false, onRequest() {} })).find(n => n.type === 'button').props.disabled, true);
  for (const [kind, role] of [['error', 'alert'], ['success', 'status']]) {
    const tree = renderControl({ usage: quota(1), busy: false, notice: { kind, message: '한글 안내' }, onRequest() {} });
    assert.equal(nodes(tree).find(n => n.props?.role === role).props.children, '한글 안내');
  }
});
test('stale zero allowance can be checked without starting a refresh or bypassing the quota', () => {
  let reads = 0, mutations = 0;
  for (const remaining of [0, 1, 2]) {
    const tree = renderControl({ usage: quota(remaining), busy: false,
      onRequest: () => { mutations++; }, onCheckUsage: () => { reads++; } });
    const check = nodes(tree).find(n => n.type === 'button' && text(n) === '횟수 다시 확인');
    assert.equal(Boolean(check), remaining === 0);
    if (check) check.props.onClick();
    assert.equal(nodes(tree).find(n => n.type === 'button').props.disabled, remaining === 0);
  }
  assert.equal(reads, 1); assert.equal(mutations, 0);
  const busy = renderControl({ usage: quota(0), busy: true, onRequest() {}, onCheckUsage() {} });
  assert.equal(nodes(busy).find(n => n.type === 'button' && text(n) === '횟수 다시 확인').props.disabled, true);
});
const plus = evaluate(read('components/dating/OneOnOnePlusStatus.tsx')).default;
test('compact Plus stays collapsed, formats KST expiry and preserves legacy exchange entitlement', () => {
  for (const included of [true, false]) {
    const tree = plus({ expiresAt: '2026-10-03T18:42:08.92441+00:00', contactExchangeIncluded: included });
    assert.equal(tree.type, 'details'); assert.equal(tree.props.open, undefined);
    assert.match(text(tree), /10\. 4\./);
    assert.match(text(tree), /(?:0?3:42:08|3시 42분 8초)/);
    assert.ok(text(tree).includes(included ? '번호교환이 포함' : '번호교환은 별도로'));
  }
  assert.ok(!text(plus({ expiresAt: 'invalid', contactExchangeIncluded: false })).includes('Invalid Date'));
});

test('confirmation hook rejects a second prompt and safely cancels a pending request on unmount', async () => {
  const hook = find(controlSource, n => ts.isFunctionDeclaration(n) && n.name?.text === 'useOneOnOneRefreshConfirmation');
  const cleanups = [];
  const run = evaluate('exports.run = ' + hook.getText(controlSource).replace('export ', '') + ';', {
    ...copy, useState: () => [null, () => {}], useRef: value => ({ current: value }), useId: () => 'fixture-id',
    useCallback: fn => fn, useEffect: fn => { const cleanup = fn(); if (cleanup) cleanups.push(cleanup); },
  }).run;
  const result = run();
  const first = result.confirmOneOnOneRefresh(quota(2));
  assert.equal(await result.confirmOneOnOneRefresh(quota(2)), false);
  cleanups.forEach(cleanup => cleanup());
  assert.equal(await first, false);
  cleanups.forEach(cleanup => cleanup()); // repeated cleanup cannot accept or consume
});
