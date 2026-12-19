/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
// Freeze the exact original fetch expressions, not entire private/member pages.
// Vercel shallow clones and source archives must keep all checks without Git history/network.
const requestContracts = require('./fixtures/dating-1on1-request-contracts.json');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
function evaluate(source, bindings = {}) {
  const mod = { exports: {} };
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('exports', ...Object.keys(bindings), js)(mod.exports, ...Object.values(bindings));
  return mod.exports;
}
const copy = evaluate(read('lib/dating-1on1-action-copy.ts'));
const mobileModules = new Map();
function loadDisplayModule(name) {
  const file = name.startsWith('@/') ? name.slice(2) : `lib/${name.replace(/^\.\//, '')}`;
  if (!mobileModules.has(file)) mobileModules.set(file, evaluate(read(file + '.ts'), { require: loadDisplayModule }));
  return mobileModules.get(file);
}
const { getOneOnOneMobileAction, getSharedCandidateMunicipality } = loadDisplayModule('@/lib/dating-1on1-mobile-action');
const mobileNow = Date.parse('2026-11-24T09:00:00Z');
const mutual = { id: 'mutual', role: 'candidate', state: 'mutual_accepted', counterparty_card: { name: '가상 상대' },
  contact_exchange_status: 'awaiting_applicant_payment', source_final_responded_at: '2026-11-23T09:00:00Z' };
test('mobile next action prefers incoming, then final accept, then ordinary mutual exchange', () => {
  const final = { ...mutual, id: 'final', role: 'source', state: 'candidate_accepted', contact_exchange_status: 'none' };
  assert.deepEqual(getOneOnOneMobileAction(2, [mutual, final], true, mobileNow),
    { kind: 'incoming', label: '받은 요청 2건', cta: '요청 보기' });
  assert.equal(getOneOnOneMobileAction(0, [mutual, final], true, mobileNow).cta, '수락 여부 확인');
  assert.equal(getOneOnOneMobileAction(0, [mutual], true, mobileNow).cta, '교환 안내 보기');
});
test('mobile exchange shortcut identifies only real partner activity on the featured match', () => {
  const final = { ...mutual, role: 'source', state: 'candidate_accepted', id: 'final' };
  const created_at = '2026-11-22T09:00:00Z';
  const reply = { created_at, preset_key: 'available_this_week' };
  const make = fields => ({ ...mutual, id: 'older', source_final_responded_at: '2026-11-21T09:00:00Z',
    contact_nudge: { available: true, replies_available: true, ...fields } });
  const greeting = make({ received_from_other: { created_at } });
  const replied = make({ sent_by_me: { reply } });
  for (const [item, label] of [[greeting, '인사가 왔어요'], [replied, '답장이 왔어요']]) {
    assert.deepEqual(getOneOnOneMobileAction(0, [final, mutual, item], true, mobileNow),
      { kind: 'next', label, cta: '연락처 교환 안내' });
    assert.equal(getOneOnOneMobileAction(1, [item], true, mobileNow).kind, 'incoming');
    assert.equal(getOneOnOneMobileAction(0, [item], false, mobileNow), null);
  }
  for (const item of [make({ sent_by_me: { created_at, read_at: created_at } }),
    make({ replies_available: false, sent_by_me: { reply } }), make({ available: false, received_from_other: { created_at } })]) {
    assert.equal(getOneOnOneMobileAction(0, [final, item], true, mobileNow).cta, '수락 여부 확인');
  }
});
test('mobile next action describes a visible preview row, not a final-accept item behind more', () => {
  const final = { ...mutual, id: 'final', role: 'source', state: 'candidate_accepted', contact_exchange_status: 'none' };
  const exchanges = [1, 2, 3].map(index => ({ ...mutual, id: 'exchange-' + index }));
  assert.equal(getOneOnOneMobileAction(0, [final, ...exchanges.slice(0, 2)], true, mobileNow).cta, '수락 여부 확인');
  assert.equal(getOneOnOneMobileAction(0, [final, ...exchanges], true, mobileNow).cta, '교환 안내 보기');
  assert.equal(getOneOnOneMobileAction(0, [final, ...exchanges], false, mobileNow), null);
  const declines = exchanges.map(match => ({ ...match, contact_nudge: { sent_by_me: { reply: { preset_key: 'not_right_now' } } } }));
  assert.equal(getOneOnOneMobileAction(0, [final, ...declines], true, mobileNow), null);
  assert.equal(getOneOnOneMobileAction(0, [final, ...declines, { ...mutual, id: 'featured-exchange' }], true, mobileNow).cta, '교환 안내 보기');
});
test('preguards for review, stale matches, pause replies, profile suppression and no false contact claim', () => {
  const stopReply = { sent_by_me: { reply: { preset_key: 'not_right_now' } } };
  for (const fields of [
    { state: 'source_selected' }, { state: 'admin_canceled' }, { contact_exchange_status: 'paid' },
    { contact_exchange_status: 'payment_pending_admin' }, { contact_exchange_status: 'approved' },
    { contact_exchange_status: 'approved', counterparty_phone: '  ' },
    { counterparty_card: null }, { source_final_responded_at: '2026-11-16T09:00:00Z' }, { contact_nudge: stopReply },
  ]) assert.equal(getOneOnOneMobileAction(0, [{ ...mutual, ...fields }], true, mobileNow), null);
  assert.equal(getOneOnOneMobileAction(0, [mutual], false, mobileNow), null);
  assert.equal(getOneOnOneMobileAction(0, [{ ...mutual, contact_exchange_status: 'approved', counterparty_instagram: 'fixture' }], false, mobileNow).matchId, mutual.id);
});
test('mobile recommendation reason never infers a district from broad or ambiguous regions', () => {
  assert.equal(getSharedCandidateMunicipality('서울 마포구', '서울특별시 마포구'), '같은 구');
  assert.equal(getSharedCandidateMunicipality('경기도 수원시', '경기 수원'), '같은 시');
  for (const [source, candidate] of [
    ['서울', '서울'], ['서울 마포구', '서울 영등포구'], ['서울 강서구', '부산 강서구'],
    ['경남 고성군', '강원 고성군'], ['수도권', '서울 마포구'], ['서울 마포구/부산 해운대구', '서울 마포구'],
  ]) assert.equal(getSharedCandidateMunicipality(source, candidate), undefined);
});
test('received request shortcut only includes requests awaiting this candidate, never sent, closed or mutually accepted matches', () => {
  for (const role of ['source', 'candidate', undefined]) for (const state of ['proposed', 'source_selected', 'candidate_accepted', 'mutual_accepted', 'candidate_rejected', 'source_declined', 'source_skipped', 'admin_canceled', undefined]) {
    assert.equal(copy.isIncomingOneOnOneRequest({ role, state }), role === 'candidate' && state === 'source_selected');
  }
});
for (const [state, source, candidate] of [
  ['source_selected', '상대 응답 대기', '내 수락 대기'],
  ['candidate_accepted', '내 수락 대기', '상대 확인 대기'],
  ['candidate_rejected', '상대가 거절한 요청', '내가 거절한 요청'],
  ['source_declined', '내가 거절한 요청', '상대가 거절한 요청'],
  ['source_skipped', '내가 취소한 요청', '상대가 취소한 요청'],
]) test(`${state}: labels reflect viewer role, not the other member's role`, () => {
  assert.equal(copy.getOneOnOneMatchLabel({ state, role: 'source' }), source);
  assert.equal(copy.getOneOnOneMatchLabel({ state, role: 'candidate' }), candidate);
});
test('legacy unilateral acceptance never claims mutual acceptance; unknown state is neutral', () => {
  assert.equal(copy.getOneOnOneMatchLabel({ state: 'candidate_accepted' }), '수락 확인 대기');
  assert.equal(copy.getOneOnOneMatchLabel({ state: 'mutual_accepted' }), '서로 수락 완료');
  assert.equal(copy.getOneOnOneMatchLabel({ state: 'new-state' }), '진행 상태 확인');
});
test('summary separates requests, own confirmation, contact exchange and waiting without counting completed exchanges', () => {
  const rows = [
    { role: 'candidate', state: 'source_selected' }, { role: 'source', state: 'source_selected' },
    { role: 'source', state: 'candidate_accepted' }, { role: 'candidate', state: 'candidate_accepted' },
    { role: 'source', state: 'mutual_accepted', contact_exchange_status: 'awaiting_applicant_payment' },
    ...['approved', 'payment_pending_admin', 'paid', 'canceled'].map(contact_exchange_status => ({ state: 'mutual_accepted', contact_exchange_status })),
    { role: 'source', state: 'proposed' }, { role: 'candidate', state: 'proposed' },
    { role: 'candidate', state: 'candidate_rejected' }, { role: 'source', state: 'source_skipped' },
  ];
  const before = JSON.stringify(rows);
  const summary = copy.getOneOnOneActionSummary(rows);
  assert.deepEqual(summary.primary, { label: '받은 요청', count: 1 });
  assert.equal(summary.detail, '받은 요청 1건 · 내 수락 대기 1건 · 연락처 교환 대기 1건 · 상대 응답 대기 1건 · 상대 확인 대기 1건 · 추천받은 후보 1건');
  assert.ok(!summary.otherDetail.includes('받은 요청'));
  assert.equal(JSON.stringify(rows), before);
  assert.equal(copy.getOneOnOneActionSummary([]).detail, '대기 중인 요청 없음');
});
test('request success text handles Korean names, missing names and line breaks without saying contact is exposed', () => {
  assert.ok(copy.buildOneOnOneRequestSentMessage(' 하늘보리 ').startsWith('하늘보리님에게 매칭 요청을 보냈어요.'));
  assert.ok(copy.buildOneOnOneRequestSentMessage(null).startsWith('상대에게'));
  assert.ok(!copy.buildOneOnOneRequestSentMessage('가\n나').includes('\n'));
  assert.ok(!/결제|공개됐|수락했/.test(copy.buildOneOnOneRequestSentMessage('회원')));
});
function find(node, predicate) {
  if (predicate(node)) return node;
  let result;
  ts.forEachChild(node, child => { if (!result) result = find(child, predicate); });
  return result;
}
function initializer(source, name) {
  const ast = ts.createSourceFile('page.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  return find(ast, n => ts.isVariableDeclaration(n) && n.name.getText(ast) === name).initializer.getText(ast);
}
function fetches(text, name) {
  text = require('./fixtures/private-contact-contract.cjs').withoutPrivateView(text);
  // The pilot adds only an optional server-validated offer ID. Ordinary calls
  // still send the exact pre-pilot payload; pilot calls are executed in its suite.
  text = text.replace(/\r\n/g, '\n').replace(/^[ \t]*\.\.\.\(contactIntroOfferId \? \{ contactIntroOfferId \} : \{\}\),\n/gm, '');
  const ast = ts.createSourceFile('handler.tsx', initializer(text, name), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const items = [];
  function visit(n) { if (ts.isCallExpression(n) && n.expression.getText(ast) === 'fetch') items.push(n.getText(ast).replace(/\r\n/g, '\n')); ts.forEachChild(n, visit); }
  visit(ast); return items;
}
test('request contracts retain the original baseline and all six nonempty handlers', () => {
  assert.equal(requestContracts.baseline_commit, 'cff3189a34f40ea7f12038b2b4e0da3813707ece');
  assert.deepEqual(Object.keys(requestContracts.surfaces), ['home', 'mypage']);
  for (const surface of Object.values(requestContracts.surfaces)) {
    assert.equal(Object.keys(surface.handlers).length, 3);
    for (const calls of Object.values(surface.handlers)) {
      assert.equal(calls.length, 1); assert.match(calls[0], /^fetch\(/);
    }
  }
});
for (const surface of ['home', 'mypage']) {
  const file = surface === 'home' ? 'app/community/dating/cards/page.tsx' : 'app/mypage/page.tsx';
  const source = read(file);
  const autoName = surface === 'home' ? 'handleOneOnOneAutoSelect' : 'handleOneOnOneAutoRecommendationSelect';
  test(`${surface}: existing matching and payment request payloads are unchanged`, () => {
    const baseline = requestContracts.surfaces[surface];
    assert.equal(baseline.file, file);
    for (const name of [autoName, 'handleOneOnOneMatchAction', surface === 'home' ? 'handleOneOnOneContactCheckout' : 'handleRequestOneOnOneContactExchange']) {
      assert.deepEqual(fetches(source, name), baseline.handlers[name]);
    }
    assert.ok(!source.includes('이 후보 선택'));
  });
  test(`${surface}: the stored contract still detects method, endpoint, body and missing-request regressions`, () => {
    for (const [name, calls] of Object.entries(requestContracts.surfaces[surface].handlers)) {
      for (const mutated of [calls[0].replace('POST', 'DELETE'), calls[0].replace('/api/', '/changed/'),
        calls[0].replace('JSON.stringify', 'JSON.changed'), 'Promise.resolve()']) {
        const fake = `const ${name} = async () => { await ${mutated}; };`;
        assert.notDeepEqual(fetches(fake, name), calls);
      }
    }
  });
  for (const scenario of ['success', 'rejected', 'already-handled', 'pair-active', 'network-error', 'read-failure', 'replacement-active']) {
    test(`${surface}: actual request handler notice is accurate for ${scenario}`, async () => {
      let notice = '이전 요청 성공 안내', posts = 0, reloads = 0;
      let homeState = { hasSentRequest: false, matches: [] };
      const alerts = [];
      const duplicate = ['already-handled', 'pair-active'].includes(scenario);
      const duplicateMessage = '이미 진행 중인 상대예요. 기존 매칭은 그대로 유지돼요.';
      const refreshLocks = new Set(scenario === 'replacement-active' ? ['source'] : ['other-source']);
      const reload = async () => { reloads++; if (scenario === 'read-failure' && surface === 'mypage') throw Error('Read failed'); };
      const handler = evaluate('exports.handler = ' + initializer(source, autoName), {
        recordRequestMilestone() {},
        ...copy, useCallback: fn => fn, processingOneOnOneAutoKeys: [], setProcessingOneOnOneAutoKeys() {},
        oneOnOneRefreshLocksRef: { current: refreshLocks },
        draftUserId: 'viewer', oneOnOneReplaceIdentityRef: { current: 'viewer' },
        setOneOnOneActionNotice: value => { notice = value; }, reloadOneOnOneHome: reload,
        setOneOnOneHome: update => { homeState = update(homeState); },
        reloadOneOnOneAfterAction: reload, reloadOneOnOneRecommendations: reload,
        alert: value => alerts.push(value), console: { error() {} },
        fetch: async (url, options) => {
          posts++; assert.equal(url, '/api/dating/1on1/matches/auto');
          assert.deepEqual(JSON.parse(options.body), { source_card_id: 'source', candidate_card_id: 'target' });
          if (scenario === 'network-error') throw Error('Network failed');
          const ok = scenario !== 'rejected' && !duplicate;
          return { ok, json: async () => ({ ok, error: duplicate ? duplicateMessage : 'Request rejected',
            code: scenario === 'already-handled' ? 'CANDIDATE_ALREADY_HANDLED' : scenario === 'pair-active' ? 'CANDIDATE_PAIR_ACTIVE' : undefined }) };
        },
      }).handler;
      await handler('source', 'target', '테스트상대');
      if (surface === 'home') assert.equal(homeState.hasSentRequest, ['success', 'read-failure'].includes(scenario));
      if (scenario === 'replacement-active') {
        assert.equal(posts, 0, 'do not send a matching request for a candidate currently being replaced');
        assert.equal(reloads, 0);
        assert.equal(alerts.length, 0);
        assert.equal(notice, '이전 요청 성공 안내');
        assert.deepEqual([...refreshLocks], ['source'], 'the replacement retains its own lock');
        return;
      }
      assert.equal(posts, 1);
      if (['success', 'read-failure'].includes(scenario)) {
        assert.ok(notice.startsWith('테스트상대님에게 매칭 요청을 보냈어요.'));
        assert.equal(alerts.length, 0); assert.equal(reloads, 1);
      } else if (duplicate) {
        assert.equal(notice, duplicateMessage, 'keep the existing match instead of claiming a new request');
        assert.ok(!notice.includes('매칭 요청을 보냈어요.'));
        assert.equal(alerts.length, 0); assert.equal(reloads, 1);
      } else assert.equal(notice, '', 'failed POST cannot show a success notice');
    });
  }
  for (const ok of [true, false]) test(`${surface}: proposed request clears previous notice and only reports confirmed success (${ok})`, async () => {
    let notice = '이전 요청 성공 안내';
    let homeState = { hasSentRequest: false };
    const locks = new Set();
    const matches = [{ id: 'proposal', counterparty_card: { name: '새상대' } }];
    const milestones = [];
    const handler = evaluate('exports.handler = ' + initializer(source, 'handleOneOnOneMatchAction'), {
      recordRequestMilestone: id => milestones.push(id),
      ...copy, useCallback: fn => fn, oneOnOneMatchActionLocksRef: { current: locks }, setProcessingOneOnOneMatchIds() {},
      oneOnOneHome: { matches }, myOneOnOneMatches: matches, setOneOnOneActionNotice: value => { notice = value; },
      setOneOnOneHome: update => { homeState = update(homeState); },
      reloadOneOnOneHome: async () => {}, reloadOneOnOneAfterAction: async () => {}, alert() {},
      fetch: async (url, options) => {
        assert.equal(notice, '', 'old success notice must be gone before POST');
        assert.equal(url, '/api/dating/1on1/matches/proposal');
        assert.deepEqual(JSON.parse(options.body), { action: 'select_candidate' });
        return { ok, status: ok ? 200 : 409, json: async () => ({ ok, error: 'Request rejected' }) };
      },
    }).handler;
    await handler('proposal', 'select_candidate');
    assert.deepEqual(milestones, ok ? ['proposal'] : []);
    if (surface === 'home') assert.equal(homeState.hasSentRequest, ok);
    assert.equal(notice, ok ? copy.buildOneOnOneRequestSentMessage('새상대') : '');
    assert.equal(locks.size, 0);
  });
}
