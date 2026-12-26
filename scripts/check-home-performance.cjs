/* eslint-disable @typescript-eslint/no-require-imports */
// Offline lifecycle regression tests: no real accounts, mail, OTP, or payments.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const ts = require('typescript'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const home = read('app/community/dating/cards/page.tsx');
const tree = ts.createSourceFile('home.tsx', home, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function find(predicate) {
  let result;
  function visit(n) { if (predicate(n)) result = n; ts.forEachChild(n, visit); }
  visit(tree); assert.ok(result); return result;
}
function effect(marker, ctx) {
  const node = find(n => ts.isCallExpression(n) && n.expression.getText(tree) === 'useEffect'
    && n.arguments[0].getText(tree).includes(marker));
  return evaluate(node.arguments[0].getText(tree), ctx)();
}
function callback(name, ctx) {
  const node = find(n => ts.isVariableDeclaration(n) && n.name.getText(tree) === name);
  return evaluate(node.initializer.arguments[0].getText(tree), ctx);
}
function declared(name, ctx) {
  const node = find(n => ts.isFunctionDeclaration(n) && n.name?.getText(tree) === name);
  return evaluate(node.getText(tree), ctx);
}
function evaluate(source, ctx) {
  const js = ts.transpileModule('(' + source + ');', {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return vm.runInNewContext(js, ctx);
}
const flush = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function fixture(tab = 'open_cards', response) {
  const calls = [], writes = [], timers = new Map(), listeners = new Map();
  let now = 1_000_000;
  const ctx = {
    homeFeatureTab: tab, homeFeatureTabRef: { current: tab }, activeSexRef: { current: 'female' },
    openCardsScope: 'member:fixture-viewer', openCardsScopeRef: { current: 'member:fixture-viewer' },
    secondaryCardsRequestRef: { current: 0 }, cardsAudience: { status: 'resolved', canSwitchSex: false, targetSex: 'female' },
    AbortController, Date: { now: () => now },
    window: { setInterval(fn, ms) { assert.equal(ms, 300000); timers.set(1, fn); return 1; }, clearInterval: id => timers.delete(id) },
    document: { visibilityState: 'visible', addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name) },
    fetch: async (url, options) => { calls.push({ url, options }); return response ? response(url, options) : {
      ok: true, json: async () => url.includes('queue-stats') ? { count: 3 } : url.includes('/list?') ? { items: [{ id: 'visible' }] } : { loggedIn: true, male: 'approved', female: 'approved' },
    }; },
  };
  for (const name of ['QueueStats', 'MoreViewStatus', 'MoreViewMale', 'MoreViewFemale']) ctx['set' + name] = value => writes.push({ name, value });
  return { ctx, calls, writes, timers, listeners, tick: async () => { timers.get(1)?.(); await flush(); await flush(); }, advance: ms => { now += ms; } };
}
for (const tab of ['one_on_one', 'quick_match', 'love_fortune']) test(tab + ': no open-card polling timer, listener or request', async () => {
  const f = fixture(tab); assert.equal(effect('SECONDARY_POLL_INTERVAL_MS', f.ctx), undefined);
  await f.tick(); assert.equal(f.calls.length, 0); assert.equal(f.timers.size, 0); assert.equal(f.listeners.size, 0);
});
test('visible open cards poll the selected sex only and still refresh counts', async () => {
  const f = fixture(); const stop = effect('SECONDARY_POLL_INTERVAL_MS', f.ctx); await f.tick();
  assert.deepEqual(f.calls.map(c => c.url), ['/api/dating/cards/more-view/status', '/api/dating/cards/queue-stats', '/api/dating/cards/more-view/list?sex=female']);
  assert.ok(f.writes.some(w => w.name === 'QueueStats')); assert.ok(f.writes.some(w => w.name === 'MoreViewFemale'));
  assert.ok(!f.writes.some(w => w.name === 'MoreViewMale')); stop();
  assert.equal(f.timers.size, 0); assert.equal(f.listeners.size, 0); assert.ok(f.calls.every(c => c.options.signal.aborted));
});
test('hidden document does not poll; returning visible is throttled', async () => {
  const f = fixture(); const stop = effect('SECONDARY_POLL_INTERVAL_MS', f.ctx);
  f.ctx.document.visibilityState = 'hidden'; await f.tick(); assert.equal(f.calls.length, 0);
  f.ctx.document.visibilityState = 'visible'; f.listeners.get('visibilitychange')(); await flush();
  assert.equal(f.calls.length, 3); f.listeners.get('visibilitychange')(); await flush(); assert.equal(f.calls.length, 3);
  f.advance(60000); f.listeners.get('visibilitychange')(); await flush(); assert.equal(f.calls.length, 6); stop();
});
for (const change of ['unmount', 'tab', 'sex', 'new-request']) test('late background response is ignored after ' + change, async () => {
  const pending = deferred(); const f = fixture('open_cards', () => pending.promise);
  const stop = effect('SECONDARY_POLL_INTERVAL_MS', f.ctx); await f.tick(); assert.equal(f.calls.length, 2);
  await f.tick(); assert.equal(f.calls.length, 2, 'no overlapping polling');
  if (change === 'unmount') stop();
  if (change === 'tab') f.ctx.homeFeatureTabRef.current = 'one_on_one';
  if (change === 'sex') f.ctx.activeSexRef.current = 'male';
  if (change === 'new-request') f.ctx.secondaryCardsRequestRef.current++;
  pending.resolve({ ok: true, json: async () => ({ items: [{ id: 'stale' }], female: 'approved' }) });
  await flush(); await flush(); assert.equal(f.writes.length, 0); assert.equal(f.calls.length, 2); stop();
});
test('browser snapshot reads only the active scope and stores navigation metadata, never card payloads', () => {
  const storage = new Map([
    ['community-dating-open-cards:v3', JSON.stringify({ activeSex: 'male', males: [{ id: 'old-shared-candidate' }] })],
  ]);
  const scope = 'member:fixture-viewer', key = 'community-dating-open-cards:v4';
  const ctx = { OPEN_CARDS_CACHE_KEY: key, window: { sessionStorage: {
    getItem: name => storage.get(name) ?? null, setItem: (name, value) => storage.set(name, value),
  } } };
  ctx.readOpenCardsSnapshot = declared('readOpenCardsSnapshot', ctx);
  const write = declared('writeOpenCardsSnapshot', ctx);
  assert.equal(ctx.readOpenCardsSnapshot('guest'), null);
  assert.equal(ctx.readOpenCardsSnapshot(scope), null);
  write(scope, { activeSex: 'female', scrollY: 320, females: [{ id: 'private-candidate' }],
    paidItems: [{ id: 'paid-candidate' }], restoreOnNextVisit: true, restoreRequestedAt: 19 });
  assert.deepEqual(JSON.parse(storage.get(key + ':' + scope)), {
    activeSex: 'female', scrollY: 320, restoreOnNextVisit: true, restoreRequestedAt: 19,
  });
  assert.equal(ctx.readOpenCardsSnapshot('guest'), null);
  assert.equal(ctx.readOpenCardsSnapshot('member:next-viewer'), null);
  storage.set(key + ':guest', JSON.stringify({ activeSex: 'male', males: [{ id: 'injected' }] }));
  assert.equal(ctx.readOpenCardsSnapshot('guest').males, undefined);
});
test('known auth scope and response audience are required before cards enter the list', async () => {
  const { ctx } = fixture();
  const committed = [];
  Object.assign(ctx, { initialCardsRequestRef: { current: 0 }, loadedOpenCardSexesRef: { current: {} },
    swipeRequestIdRef: { current: { male: 0, female: 0 } }, swipeCacheRef: { current: {} }, refreshSecondary() {},
    console: { error() {} } });
  for (const name of ['Loading','CardsAudience','ViewerSexError','Males','Females','PaidItems','MoreViewMale','MoreViewFemale',
    'ActiveSex','MaleHasMore','FemaleHasMore',
    'MaleCursorCreatedAt','MaleCursorId','FemaleCursorCreatedAt','FemaleCursorId']) ctx['set' + name] = data => committed.push({ name, data });
  ctx.acceptsOpenCardsAudience = declared('acceptsOpenCardsAudience', ctx);
  const load = callback('loadInitial', ctx);
  let calls = 0, next;
  ctx.fetchBySex = async () => { calls++; return await next; };
  ctx.openCardsScopeRef.current = null;
  await load(); assert.equal(calls, 0);
  ctx.openCardsScopeRef.current = 'guest';
  next = { items: [{ id: 'private-card' }], audience: { status: 'resolved' } };
  await load(); assert.equal(calls, 1);
  assert.equal(committed.findLast(({ name }) => name === 'Females').data.length, 0);
  next = { items: [{ id: 'public-card' }], audience: { status: 'guest', targetSex: 'female', canSwitchSex: true } };
  await load(); assert.equal(calls, 2);
  assert.equal(committed.findLast(({ name }) => name === 'Females').data[0].id, 'public-card');

  const pending = deferred();
  committed.length = 0;
  ctx.openCardsScopeRef.current = 'member:old-viewer';
  next = pending.promise;
  const old = load();
  ctx.openCardsScopeRef.current = 'member:new-viewer';
  pending.resolve({ items: [{ id: 'old-account-card' }], audience: { status: 'resolved' } });
  await old;
  assert.ok(!committed.some(({ name }) => name === 'Females' || name === 'CardsAudience'));
});
test('a browser back-forward restore clears old member scope before forcing a fresh session', () => {
  const handlers = new Map(), calls = [];
  const ctx = {
    supabase: { auth: {} }, createViewerSessionRecovery: () => ({ retry() {}, recoverOnReturn() {}, start() {}, stop() {} }),
    viewerSessionRetryRef: { current: null }, queueMicrotask(fn) { fn(); },
    openCardsScopeRef: { current: 'member:cached-viewer' }, setOpenCardsScope: scope => calls.push(scope),
    oneOnOneHomeRequest: { cancel() {} }, oneOnOneRecommendationsRequest: { cancel() {} },
    window: { addEventListener: (name, fn) => handlers.set(name, fn), removeEventListener: name => handlers.delete(name),
      location: { reload: () => calls.push('reload') } },
    document: { addEventListener() {}, removeEventListener() {} },
  };
  const stop = effect('createViewerSessionRecovery', ctx);
  handlers.get('pageshow')({ persisted: false });
  assert.deepEqual(calls, []);
  handlers.get('pageshow')({ persisted: true });
  assert.equal(ctx.openCardsScopeRef.current, null);
  assert.deepEqual(calls, [null, 'reload']);
  stop();
  assert.ok(!handlers.has('pageshow'));
});
test('late quick-match submission cannot display the prior member match or release the next account lock', async () => {
  const pending = deferred(), writes = [];
  const { ctx } = fixture();
  Object.assign(ctx, {
    activeSex: 'female', swipeSubmitting: false,
    swipeState: { candidate: { user_id: 'candidate', card_id: 'card' }, canSwipe: true, loggedIn: true },
    fetch: () => pending.promise,
    setSwipeSubmitting: value => writes.push(value), setSwipeMessage: message => writes.push(message),
    loadSwipe() { assert.fail('must not reload the previous member result'); },
  });
  const submit = callback('handleSwipe', ctx)('like');
  ctx.openCardsScopeRef.current = 'member:other-viewer';
  pending.resolve({ ok: true, json: async () => ({ match: { other_instagram_id: 'private-old-match' } }) });
  await submit;
  assert.deepEqual(writes, [true, '']);
});
test('tab change while JSON is decoding cannot commit old counters or cards', async () => {
  const pending = deferred(), f = fixture('open_cards', () => ({ ok: true, json: () => pending.promise }));
  const stop = effect('SECONDARY_POLL_INTERVAL_MS', f.ctx); await f.tick(); stop();
  pending.resolve({ female: 'approved', items: [] }); await flush(); assert.equal(f.writes.length, 0);
});
test('poll errors preserve displayed cards and release the in-flight lock for retry', async () => {
  let fail = true;
  const f = fixture('open_cards', async () => { if (fail) throw Error('offline'); return { ok: true, json: async () => ({}) }; });
  const stop = effect('SECONDARY_POLL_INTERVAL_MS', f.ctx); await f.tick(); assert.equal(f.writes.length, 0);
  fail = false; await f.tick(); assert.equal(f.calls.length, 4); assert.ok(f.writes.length > 0); stop();
});
test('audience restriction prevents fetching an unauthorized sex', async () => {
  const f = fixture(); f.ctx.activeSexRef.current = 'male'; const stop = effect('SECONDARY_POLL_INTERVAL_MS', f.ctx);
  await f.tick(); assert.equal(f.calls.length, 2); stop();
});
for (const tab of ['one_on_one', 'quick_match', 'love_fortune']) test(tab + ': initial common audience load does not start paid/more-view reads', async () => {
  const f = fixture(tab); await callback('refreshSecondary', f.ctx)(); assert.equal(f.calls.length, 0);
});
for (const tab of ['open_cards', 'one_on_one', 'love_fortune']) test(tab + ': no quick-match candidate or subscription prefetch', () => {
  const f = fixture(tab); Object.assign(f.ctx, { viewerLoggedIn: true, draftUserId: 'fixture-viewer', setSwipeMessage() {} });
  assert.equal(effect('void loadSwipe(activeSex', f.ctx), undefined);
  assert.equal(effect('const loadSwipeSubscriptionStatus', f.ctx), undefined); assert.equal(f.calls.length, 0);
});
for (const tab of ['one_on_one', 'quick_match', 'love_fortune']) test(tab + ': no reels prefetch', () => {
  const f = fixture(tab); assert.equal(effect('setReelsListingsLoading(true)', f.ctx), undefined); assert.equal(f.calls.length, 0);
});
test('first common audience read remains; returning to open cards refreshes, hidden tab switching does not', async () => {
  const ctx = { snapshotReady: true, initialCardsStartedRef: { current: false }, loadedOpenCardSexesRef: { current: { male: false, female: false } }, homeFeatureTab: 'one_on_one', restoredSnapshot: null, queueMicrotask };
  const calls = []; ctx.loadInitial = async value => calls.push(value);
  effect('initialCardsStartedRef.current', ctx); await flush(); assert.equal(calls.length, 1);
  ctx.homeFeatureTab = 'quick_match'; effect('initialCardsStartedRef.current', ctx); await flush(); assert.equal(calls.length, 1);
  ctx.homeFeatureTab = 'open_cards'; effect('initialCardsStartedRef.current', ctx); await flush(); assert.equal(calls.length, 2);
  ctx.homeFeatureTab = 'one_on_one'; effect('initialCardsStartedRef.current', ctx); await flush(); assert.equal(calls.length, 2);
});
test('returning to an already loaded open-card list keeps pagination instead of resetting page one', async () => {
  let refreshed = 0;
  const ctx = { snapshotReady: true, initialCardsStartedRef: { current: true }, loadedOpenCardSexesRef: { current: { male: true, female: false } },
    homeFeatureTab: 'open_cards', restoredSnapshot: null, queueMicrotask, loadInitial: () => { throw Error('must preserve loaded pages'); },
    refreshSecondary: () => { refreshed++; } };
  effect('initialCardsStartedRef.current', ctx); await flush(); assert.equal(refreshed, 1);
});
test('switching away invalidates old paid reads; returning cannot restore their stale data', async () => {
  const f = fixture(), pending = deferred(), state = {};
  let first = true;
  Object.assign(f.ctx, {
    readDatingJson: async url => url.includes('/paid/list') ? (first ? pending.promise : { items: [{ id: 'fresh-paid' }] }) : null,
  });
  for (const name of ['PaidItems', 'PaidCardsError', 'PaidCardsLoading', 'QueueStats', 'MoreViewStatus', 'MoreViewMale', 'MoreViewFemale']) f.ctx['set' + name] = value => { state[name] = value; };
  const refresh = callback('refreshSecondary', f.ctx), old = refresh();
  const layout = find(n => ts.isCallExpression(n) && n.expression.getText(tree) === 'useLayoutEffect'
    && n.arguments[0].getText(tree).includes('homeFeatureTabRef.current = homeFeatureTab'));
  f.ctx.homeFeatureTab = 'one_on_one'; evaluate(layout.arguments[0].getText(tree), f.ctx)();
  assert.equal(f.ctx.secondaryCardsRequestRef.current, 2);
  await refresh();
  f.ctx.homeFeatureTab = 'open_cards'; evaluate(layout.arguments[0].getText(tree), f.ctx)();
  first = false; await refresh();
  pending.resolve({ items: [{ id: 'stale-paid' }] }); await old;
  assert.equal(state.PaidItems[0].id, 'fresh-paid'); assert.equal(state.PaidCardsLoading, false);
});
test('unmounted initial effect never starts its queued request (including StrictMode replay)', async () => {
  const ctx = { snapshotReady: true, initialCardsStartedRef: { current: false }, homeFeatureTab: 'open_cards', restoredSnapshot: null, queueMicrotask, loadInitial: () => { throw Error('late load'); } };
  effect('initialCardsStartedRef.current', ctx)(); await flush(); assert.equal(ctx.initialCardsStartedRef.current, false);
});
test('1:1 view is a conditional dynamic import, not a static runtime import', () => {
  assert.match(home, /dynamic\(\(\) => import\("@\/components\/dating\/OneOnOneHomePanel"\)/);
  assert.match(home, /\{showOneOnOneSection \? \(\s*<OneOnOneHomePanel/);
  assert.doesNotMatch(home, /import OneOnOneHomePanel from/);
});
// Exact function hashes from deployed af0ee5b; reviewed UI updates include deep links
// and section/shortcut styling. The home panel also includes reviewed, read-only
// notification-ending notices; action/checkout contracts remain pinned separately.
// check-dating-1on1-ui-polish separately pins behavior to 4792201.
// Future intentional view edits should update these reviewed baselines explicitly.
// Impression tracking only replaces the existing article with the same DOM tag
// and forwards a receipt; action, photo and checkout contracts stay unchanged.
const movedFunctions = {
  // Reviewed existing-match recency grouping and shared pagination; recommendation
  // candidates, order/refresh/payment authority remain pinned separately.
  // Reviewed trust UX: guide/free-vs-paid copy and photo-first collapsible text.
  // Existing callbacks, filters, photo URL handling and quota controls remain pinned.
  // Reviewed home hide/restore controls against 91ff9fd. Existing action functions,
  // ordering, contacts and quota are pinned separately and exercised in real pages.
  // Reviewed favorites/inbox/starter presentation; matching/payment callbacks stay separately pinned.
  // Reviewed first-use copy, guest signup CTA and duplicate-draft prompt suppression.
  // Incoming/deep-link login returns and existing-member actions are covered by
  // check-entry-profile-flow-browser; save/refresh/checkout handlers stay pinned.
  // Reviewed availability hint and relocation of the same hide/restore panel.
  // No handler changed; actual page tests preserve requests, contact and quota.
  // Reviewed first-request aside/eligibility; separate action/payment contracts
  // stay pinned. Actual-page tests cover navigation without refresh or submission.
  // Reviewed mobile shortcut, shared preview clock, and verified local-area badge.
  // Moved matching and payment helpers below retain their existing pins.
  // Reviewed presentation-only age/distance view and labels. The independent
  // 1:1 UI contract still pins existing action/availability bindings.
  // The same three match views pass the existing read-only reload into the pending state.
  // First browse: candidate continuation and signup target. Match/checkout handlers pinned separately.
  // Verified first three, filter-aware refresh, and stable inbox during a response.
  // Home preview scrolls to a candidate only after the regular authorized list is ready.
  // Inbox-first, daily shortcuts and confirmed-request continuation are exercised in --engagement.
  // First-browse next card, post-send prompt, and viewer-scoped inbox sort.
  // 1:1 completion notice: optional open-card entry, no new requests or mutations.
  OneOnOneHomePanel: '0987cf318dca21fba5ba4a8440a1477054a5fbdc5c8db0ba901a4d86b8f2b82b',
  // Only the two photo triggers changed; the browser suite checks Back, focus, URL and scroll.
  OneOnOneCandidateCard: '4eb40f324029d159fa555224109d714fcbbc05dd6c1ee51747de5842ab3e73f6',
  OneOnOneMatchActions: '3e03f1a2e76d0b9c75f95cd9c2552e78f8d7ce4523436fcab946007dbf5b2c5d',
  canCancelOneOnOneMatchPreview: '0ec3faad4e8701ea4622ea220af8ebaddaf725cfa52a70fc686b82a37444036c',
  getOneOnOneDisplayName: 'cb337ea077c58b6fe6105cb1d3cb1079f5d0e8f3113e7a8bbd482dd3544ee0e9',
  getOneOnOneAge: 'c069134d53c6fc6f79762fd0e6cc9522c953f489bcbd85bef3cae9c4ae72aa84',
  getOneOnOneMeta: '69c12ee8d518ac7eb00811fde82b6602abad3471eda01cf664dd03233489e163',
  oneOnOneContactLabel: 'c7bcaf1620f1111c3b164ec6f71a6fb090a751162a2048cca29473e6a949d577',
};
// Undo only the approved partial-profile presentation before historical hashing.
// Live view behavior, authenticated reads and quota are covered by the resilience tests.
function withoutProfileReadRecoveryView(source) {
  source = source.replace(/\r\n/g, '\n');
  const changes = [
    ['  profileCardsAvailable?: boolean;\n  profileError?: string;\n', ''],
    ['  const contactOfferAvailable = data?.profileCardsAvailable !== false;\n  const profileError = data?.profileError ?? "";\n', ''],
    ['            {!profileError && !hasOneOnOneCard && myCards[0]?.status === "rejected" ? (\n', '            {!hasOneOnOneCard && myCards[0]?.status === "rejected" ? (\n'],
    ['            ) : !profileError && !hasOneOnOneCard && !profileDraftAvailable ? (\n', '            ) : !hasOneOnOneCard && !profileDraftAvailable ? (\n'],
    ['                <OneOnOneMatchActions match={focusedMatch} contactExchangeIncluded={plusContactExchangeIncluded} contactOfferAvailable={contactOfferAvailable}\n', '                <OneOnOneMatchActions match={focusedMatch} contactExchangeIncluded={plusContactExchangeIncluded}\n'],
    [`            {profileError ? <div role="status" className="rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
              <p>{profileError} 매칭 내역은 아래에서 확인할 수 있어요.</p>
              <button type="button" onClick={onReload} className="min-h-[44px] font-semibold text-neutral-800 underline underline-offset-2">프로필 정보 다시 불러오기</button>
            </div> : null}
`, ''],
    ['              <OneOnOneNextSteps matches={activeMatches} renderContact={contactOfferAvailable ? (match) => (\n', '              <OneOnOneNextSteps matches={activeMatches} renderContact={(match) => (\n'],
    ['              ) : undefined} homePreview focusedMatchId={focusedMatch?.id} presentationNow={actionNow} />\n', '              )} homePreview focusedMatchId={focusedMatch?.id} presentationNow={actionNow} />\n'],
    ['\n                  contactOfferAvailable={contactOfferAvailable}\n', '\n'],
    ['\n                        contactOfferAvailable={contactOfferAvailable}\n', '\n'],
    ['  contactOfferAvailable,\n', ''],
    ['  contactOfferAvailable: boolean;\n', ''],
    [`        {contactOfferAvailable ? <OneOnOneContactOffer matchId={match.id} name={match.counterparty_card?.name}
          included={contactExchangeIncluded} processing={contactProcessing}
          nudge={match.contact_nudge} nudgeProcessing={nudgeProcessing}
          onExchange={onContactCheckout} onNudge={onContactNudge} /> : <p className="text-xs text-neutral-600">혜택을 다시 확인한 뒤 연락처 교환을 진행해 주세요.</p>}
`, `        <OneOnOneContactOffer matchId={match.id} name={match.counterparty_card?.name}
          included={contactExchangeIncluded} processing={contactProcessing}
          nudge={match.contact_nudge} nudgeProcessing={nudgeProcessing}
          onExchange={onContactCheckout} onNudge={onContactNudge} />
`],
  ];
  for (const [index, [after, before]] of changes.entries()) {
    assert.equal(source.split(after).length, 2, `Exact reviewed 1:1 read recovery view ${index + 1}`);
    source = source.replace(after, before);
  }
  return source;
}
function withoutPrimaryRefreshPlacement(source) {
  const changes = [
    [`  // A single valid source can have a shortcut immediately above the fold. For
  // multiple profiles, keep each refresh next to the list it actually changes.
  const onlyGroup = recommendationGroups.length === 1 ? recommendationGroups[0] : null;
  const primaryRefreshGroup = viewerLoggedIn && !shortcutsDisabled && !profileError && !recommendationsLoading &&
    !recommendationsError && !targetMatchId && !focusIncomingRequests && onlyGroup?.source_card_id &&
    activeCards.some(card => card.id === onlyGroup.source_card_id) ? onlyGroup : null;
`, ''],
    [`  function renderRefreshControl(group: OneOnOneRecommendationGroup) {
    const sourceCardId = String(group.source_card_id ?? "");
    const refreshing = refreshingRecommendationIds.includes(sourceCardId);
    const replacing = singleRefreshBusy?.sourceCardId === sourceCardId;
    const canRefresh = Boolean(sourceCardId && group.can_refresh);
    return <OneOnOneRefreshControl usage={group} busy={refreshing} blocked={!ageValid || !canRefresh || replacing || favoriteBusyKeys.length > 0 || processingAutoKeys.length > 0}
      onCheckUsage={onReload}
      range={refreshAgeRange} resetAge={() => setCandidateView({ key: viewKey, options: { ...viewOptions, minAge: "", maxAge: "" } })}
      plusOffer={{ cardId: sourceCardId, active: plusActive }}
      notice={refreshNotice?.sourceCardId === sourceCardId ? refreshNotice : null}
      onRequest={() => onRefreshRecommendations(sourceCardId, refreshAgeRange)} />;
  }
`, ''],
    // One copy, below the three starting candidates only for the first browse.
    ['  const refreshShortcut = primaryRefreshGroup ? <div data-one-on-one-primary-refresh>{renderRefreshControl(primaryRefreshGroup)}</div> : null;\n', ''],
    ['      {!firstBrowse || !starterPreview ? refreshShortcut : null}\n\n', ''],
    ['            {firstBrowse && starterPreview ? refreshShortcut : null}\n', ''],
    ['\n                    const replacing = singleRefreshBusy?.sourceCardId === sourceCardId;\n',
      '\n                    const replacing = singleRefreshBusy?.sourceCardId === sourceCardId;\n                    const canRefresh = Boolean(sourceCardId && group.can_refresh);\n'],
    [`                        {!starterPreview && group !== primaryRefreshGroup ? renderRefreshControl(group) : null}
`, `                        {!starterPreview ? <OneOnOneRefreshControl usage={group} busy={refreshing} blocked={!ageValid || !canRefresh || replacing || favoriteBusyKeys.length > 0 || processingAutoKeys.length > 0}
                          onCheckUsage={onReload}
                          plusOffer={{ cardId: sourceCardId, active: plusActive }}
                          notice={refreshNotice?.sourceCardId === sourceCardId ? refreshNotice : null}
                          onRequest={() => onRefreshRecommendations(sourceCardId, refreshAgeRange)} /> : null}
`],
  ];
  for (const [index, [after, before]] of changes.entries()) {
    assert.equal(source.split(after).length, 2, `Exact reviewed refresh control placement ${index + 1}`);
    source = source.replace(after, before);
  }
  return source;
}
for (const [name, hash] of Object.entries(movedFunctions)) test('extraction preserves rendering/behavior byte-for-byte: ' + name, () => {
  const panelFile = 'components/dating/OneOnOneHomePanel.tsx';
  const profileView = require('./fixtures/profile-state-contract.cjs').withoutProfileStateNotice(withoutProfileReadRecoveryView(withoutPrimaryRefreshPlacement(read(panelFile).replace(/\r\n/g, '\n'))), panelFile);
  let code = require('./fixtures/private-contact-contract.cjs').withoutPrivateView(profileView).replaceAll('(matchId: string, offerId?: string) => void', '(matchId: string) => void');
  if (name === 'OneOnOneHomePanel') {
    // Only the reviewed replacement UI, its local-only feature tip, and the separately tested GET-only quota check are excluded.
    code = require('./fixtures/love-pass-payment-contract.cjs').withoutSingleCandidatePanelChanges(code);
    const replaceTip = [
      `  const showCandidateReplaceTip = viewerLoggedIn && hasOneOnOneCard && singleRefreshViewerId &&
    !shortcutsDisabled && !profileError && !recommendationsLoading && !recommendationsError &&
    !arrivedFromOnboarding && !targetMatchId && !focusIncomingRequests && onReplaceCandidate &&
    displayedGroups.some(group => group.recommendations?.some(card => eligibleForSingleCandidateRefresh(group, card.id ?? "")));
`,
      '              {showCandidateReplaceTip && singleRefreshViewerId ? <OneOnOneCandidateReplaceTip viewerId={singleRefreshViewerId} /> : null}\n',
    ];
    for (const snippet of replaceTip) {
      assert.equal(code.split(snippet).length, 2, 'exact reviewed replacement feature tip');
      code = code.replace(snippet, '');
    }
    const quotaCheck = '                          onCheckUsage={onReload}\n';
    assert.equal(code.split(quotaCheck).length, 2);
    code = code.replace(quotaCheck, '');
    // Preserve the original pin for all other markup. The reviewed panel moved
    // above the candidate cards so a truthful winter offer is visible on phones.
    const winterPanel = `                        <OneOnOneExpansionPanel enabled={!starterPreview && group.expansion_enabled === true} sourceCardId={sourceCardId}
                          primary={groupIndex === 0} winterEligible={Boolean(group.new_candidate_notice)}
                          revision={group} blocked={refreshing || replacing || processingAutoKeys.length > 0}
                          hidesEnabled={group.hides_enabled === true && Boolean(onCandidateHidden)} onHidden={onCandidateHidden}
                          onSelect={(candidateId, name) => onAutoSelect(sourceCardId, candidateId, name)} onReported={onReported} />
`;
    const candidateList = '                        <div className="mt-3 space-y-3">\n';
    assert.equal(code.split(winterPanel + candidateList).length, 2, 'winter offer is above the candidate list');
    code = code.replace(winterPanel, '');
    const endOfGroup = '                        </div>\n                      </div>\n                    );\n                  })}';
    const previousPanel = winterPanel.replace('                          primary={groupIndex === 0} winterEligible={Boolean(group.new_candidate_notice)}\n', '')
      .replace('blocked={refreshing || replacing || processingAutoKeys.length > 0}', 'blocked={refreshing || processingAutoKeys.length > 0}');
    assert.equal(code.split(endOfGroup).length, 2, 'original expansion placement');
    code = code.replace(endOfGroup, `                        </div>\n${previousPanel}                      </div>\n                    );\n                  })}`);
  }
  if (name === 'OneOnOneCandidateCard') {
    // Preserve the separately tested region note boundary. The new pin also
    // covers the reviewed request-first layout and moved sharing control.
    const notice = '              <OneOnOneCandidateRegionNotice widened={card?.recommendation_region_widened} />\n';
    assert.equal(code.split(notice).length, 2);
    code = code.replace(notice, '');
  }
  const ast = ts.createSourceFile('panel.tsx', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const node = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name); assert.ok(node);
  const text = node.getText(ast).replace(/^export default /, '').replace(/\r\n/g, '\n');
  assert.equal(crypto.createHash('sha256').update(text).digest('hex'), hash);
});
