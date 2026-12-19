/* eslint-disable @typescript-eslint/no-require-imports */
// Synthetic state only: never contacts production, a payment provider, or sends messages.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), ts = require('typescript');
const React = require('react'), { renderToStaticMarkup: render } = require('react-dom/server');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const Link = ({ children, href, ...props }) => React.createElement('a', { href, ...props }, children);
function evaluate(source, deps = {}) {
  const mod = { exports: {} };
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  new Function('module', 'exports', 'require', compiled)(mod, mod.exports, name => {
    if (Object.hasOwn(deps, name)) return deps[name];
    if (['react', 'react/jsx-runtime'].includes(name)) return require(name);
    if (name === 'next/link') return { default: Link };
    throw Error('Unexpected dependency: ' + name);
  });
  return mod.exports;
}
const nav = evaluate(read('lib/dating-1on1-match-navigation.ts'));
const id = '01234567-abcd-4000-8000-012345678901';
const deps = { '@/lib/dating-1on1-match-navigation': nav };
deps['@/lib/dating-1on1-contact-presentation'] = evaluate(read('lib/dating-1on1-contact-presentation.ts'), deps);
deps['@/components/dating/OneOnOneContactList'] = evaluate(read('components/dating/OneOnOneContactList.tsx'), deps);
const Steps = evaluate(read('components/dating/OneOnOneNextSteps.tsx'), deps).default;
const Pending = evaluate(read('components/dating/OneOnOneContactPending.tsx')).default;
const distance = evaluate(read('lib/region-distance.ts'), {
  '@/lib/korea-admin-division-coords': evaluate(read('lib/korea-admin-division-coords.ts')),
  '@/lib/region-city': evaluate(read('lib/region-city.ts')),
});
const review = evaluate(read('lib/dating-1on1-inbox-review.ts'), { '@/lib/region-distance': distance });
const Inbox = evaluate(read('components/dating/OneOnOneIncomingRequests.tsx'), { '@/lib/dating-1on1-inbox-review': review }).default;

test('open inbox prioritizes unread requests, distance mode is opt-in, and unavailable areas never hide a request', () => {
  const requests = ['서울 마포구', '부산 해운대구', null, '서울 용산구'].map((region, i) => ({
    id: String(i), source_selected_at: new Date(Date.UTC(2026, 11, i + 1)).toISOString(), counterparty_card: { region },
  }));
  const a = review.prepareInbox(Object.freeze(requests), new Set(['3']), '서울 마포구');
  assert.deepEqual(a.byReview.map(r => r.id), ['2', '1', '0', '3']);
  assert.deepEqual(a.byDistance.map(r => r.id), ['0', '3', '1', '2']);
  assert.equal(review.prepareInbox(requests, new Set(), null).byDistance, null);
  assert.equal(review.prepareInbox([requests[2], requests[3]], new Set(), '서울').byDistance, null);
});
test('inbox hints are tab-local, viewer-scoped and bounded, malformed or unavailable storage is optional', () => {
  const store = new Map();
  const old = global.sessionStorage;
  try {
    global.sessionStorage = { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value) };
    review.saveInboxReview('me', new Set([...Array.from({ length: 150 }, (_, i) => 'id-' + i), 'https://example.com']), new Set(['abc']));
    assert.equal(review.readInboxReview('me').seen.size, 120);
    assert.equal(review.readInboxReview('me').seen.has('id-149'), true);
    assert.equal(review.readInboxReview('me').later.has('abc'), true);
    assert.equal(review.readInboxReview('other').later.size, 0);
    assert.equal(store.size, 1);
    assert.doesNotMatch([...store.values()][0], /https/);
    store.set([...store.keys()][0], '{broken');
    assert.equal(review.readInboxReview('me').seen.size, 0);
    global.sessionStorage = null;
    review.saveInboxReview('me', new Set(), new Set(['abc']));
    assert.equal(review.readInboxReview('me').later.size, 0);
  } finally {
    if (old === undefined) delete global.sessionStorage;
    else global.sessionStorage = old;
  }
});

test('deep links accept only a UUID; malformed links always fall back to the 1:1 tab', () => {
  assert.equal(nav.normalizeOneOnOneMatchId(id.toUpperCase()), id);
  assert.equal(nav.oneOnOneMatchHref(id), `/community/dating/cards?tab=one_on_one&matchId=${id}#selected-one-on-one-match`);
  for (const value of [null, undefined, '', '//evil.test', `${id}&action=accept`, `${id}/`, ` ${id}`, 3, {}, '<script>']) {
    assert.equal(nav.normalizeOneOnOneMatchId(value), null);
    assert.equal(nav.oneOnOneMatchHref(value), '/community/dating/cards?tab=one_on_one');
  }
  assert.equal(nav.oneOnOneNotificationHref('comment', id), null);
  assert.equal(nav.oneOnOneNotificationHref('dating_1on1_recommendations', id), null);
  assert.equal(nav.oneOnOneNotificationHref('dating_1on1_match_accepted', 'invalid'), null);
});

test('only mutual unpaid states offer contact exchange; uncertain/completed/closed states never do', () => {
  for (const state of ['proposed', 'source_selected', 'candidate_accepted', 'mutual_accepted', 'candidate_rejected', 'admin_canceled', undefined]) {
    for (const contact_exchange_status of ['none', 'awaiting_applicant_payment', 'paid', 'approved', 'payment_pending_admin', 'canceled', 'unexpected', undefined]) {
      assert.equal(nav.canOfferOneOnOneContact({ state, contact_exchange_status }),
        state === 'mutual_accepted' && ['none', 'awaiting_applicant_payment'].includes(contact_exchange_status));
    }
  }
});

test('compact next steps show only actionable matches, not waiting or already exchanged members', () => {
  const matches = [
    { id, role: 'source', state: 'candidate_accepted', counterparty_card: { name: '확인할상대' } },
    { id: id.replace(/1$/, '2'), role: 'candidate', state: 'mutual_accepted', contact_exchange_status: 'awaiting_applicant_payment', counterparty_card: { name: '교환할상대' } },
    ...['approved', 'paid', 'payment_pending_admin', 'canceled'].map((status, i) => ({ id: String(i), state: 'mutual_accepted', contact_exchange_status: status, counterparty_card: { name: `숨길상대${i}` } })),
    { id: 'none', role: 'candidate', state: 'candidate_accepted', counterparty_card: { name: '상대확인대기' } },
    { id: 'missing', state: 'mutual_accepted', contact_exchange_status: 'none' },
  ];
  const html = render(React.createElement(Steps, { matches }));
  assert.ok(html.includes('확인할상대')); assert.ok(html.includes('교환할상대'));
  assert.ok(!html.includes('숨길상대')); assert.ok(!html.includes('상대확인대기'));
  assert.ok(html.includes('수락 여부 확인')); assert.ok(html.includes('연락처 교환'));
  assert.ok(!html.includes('<img')); assert.ok(!html.includes('fetch'));
  assert.equal(render(React.createElement(Steps, { matches: [] })), '');
});

test('received requests show three photo summaries but only one profile with actions', () => {
  const html = render(React.createElement(Inbox, { requests: Array.from({ length: 10 }, (_, i) => ({
    id: String(i), counterparty_card: { name: '회원' + i, age: 29, region: '경기', job: '회사원',
      photo_signed_urls: [`/fixture-${i}.png`, '/more.png'] },
  })),
    renderRequest: row => React.createElement('p', null, `요청프로필${row.id}`) }));
  assert.ok(html.includes('aria-expanded="true"'));
  assert.equal((html.match(/요청프로필/g) || []).length, 1);
  assert.equal((html.match(/<img/g) || []).length, 3);
  assert.ok(html.includes('29세 · 경기')); assert.ok(html.includes('회사원'));
  assert.ok(html.includes('나중에')); assert.ok(html.includes('요청프로필0'));
  assert.doesNotMatch(html, /회원3|fixture-3|more\.png/);
  assert.ok(html.includes('받은 요청 더보기 · 7건'));
  assert.match(html, /받은 요청 10건 중 1번째/);
  assert.match(html, /이전 요청/);
  assert.match(html, /다음 요청/);
});

test('inbox with missing profile data keeps the fallback without generating any response controls', () => {
  const html = render(React.createElement(Inbox, { requests: [{ id: 'one', counterparty_card: null }],
    renderRequest: () => React.createElement('p', null, '확인 불가') }));
  assert.match(html, /확인 불가/); assert.match(html, /사진 없음/);
  assert.doesNotMatch(html, /<img|>수락<|>거절<|이전 요청|다음 요청|undefined|NaN/);
  assert.equal(render(React.createElement(Inbox, { requests: [], renderRequest: () => assert.fail() })), '');
});

test('uncertain payment states only provide history navigation, never a pay button', () => {
  for (const status of ['paid', 'payment_pending_admin', 'canceled', 'unknown']) {
    const html = render(React.createElement(Pending, { status }));
    assert.ok(!html.includes('<button')); assert.ok(!html.includes('20,000'));
    if (status !== 'canceled') assert.ok(html.includes('/mypage?section=payment'));
  }
});

test('new names remain escaped and bounded layout remains wrapping', () => {
  const html = render(React.createElement(Steps, { matches: [{ id, state: 'mutual_accepted', contact_exchange_status: 'none', counterparty_card: { name: '<script>한글</script>' } }] }));
  assert.ok(html.includes('&lt;script&gt;한글')); assert.ok(!html.includes('<script>')); assert.ok(html.includes('break-words'));
});

test('successful confirmation only adds an owner-scoped navigation field; all approval/fulfillment code is unchanged', () => {
  const source = require('./fixtures/confirmation-diagnostics-contract.cjs').withoutConfirmationDiagnostics(read('app/api/payments/toss/confirm/route.ts'));
  const fields = source.match(/^[ \t]*matchId: order\.product_type === "one_on_one_contact_exchange"\n[ \t]*\? normalizeOneOnOneMatchId\(order\.product_meta\?\.matchId\) \?\? normalizeOneOnOneMatchId\(order\.product_ref_id\) : undefined,\n/gm);
  assert.equal(fields?.length, 2, 'both new and already-confirmed payment responses keep the destination');
  const withoutNavigation = source.replace('import { normalizeOneOnOneMatchId } from "@/lib/dating-1on1-match-navigation";\n', '')
    .replace(/^[ \t]*matchId: order\.product_type === "one_on_one_contact_exchange"\n[ \t]*\? normalizeOneOnOneMatchId\(order\.product_meta\?\.matchId\) \?\? normalizeOneOnOneMatchId\(order\.product_ref_id\) : undefined,\n/gm, '');
  assert.equal(crypto.createHash('sha256').update(withoutNavigation).digest('hex'), '149d69aa46a589562084bd0c0f01e1c612c00211ea2cfed5e0c5bdcaf6cb0172');
});

test('payment success returns to the confirmed match, not an untrusted URL match ID', () => {
  const source = read('app/payments/success/page.tsx');
  const ast = ts.createSourceFile('success.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const fn = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'getPrimaryAction');
  const { getPrimaryAction } = evaluate(`const {oneOnOneMatchHref} = require('nav'); export ${fn.getText(ast)}`, { nav });
  assert.equal(getPrimaryAction('one_on_one_contact_exchange', null, null, id).href, nav.oneOnOneMatchHref(id));
  assert.equal(getPrimaryAction('one_on_one_contact_exchange').href, nav.oneOnOneMatchHref(null));
  assert.match(source, /getPrimaryAction\(result\?\.productType, result\?\.orderName, searchParams.get\("province"\), result\?\.matchId\)/);
  assert.ok(!source.includes('searchParams.get("matchId")'));
  assert.match(read('components/dating/ContactPaymentRecovery.tsx'), /oneOnOneMatchHref\(recovery.matchId\)/);
});

test('a signed-out SMS recipient keeps the matching tab through the existing login redirect', async () => {
  const file = read('app/mypage/page.tsx');
  const ast = ts.createSourceFile('mypage.tsx', file, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let effect;
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect' && node.arguments[0]?.getText(ast).includes('/api/mypage/summary?profileOnly=1')) effect = node.arguments[0].getText(ast);
    ts.forEachChild(node, visit);
  }
  visit(ast); assert.ok(effect);
  const js = ts.transpileModule('const effect = ' + effect, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  for (const [search, hash] of [['?section=matching', ''], ['?section=matching&match=one_on_one', '#one-on-one-status']]) {
    let destination, calls = 0;
    const bindings = { window: { location: { search, hash } }, router: { replace: href => { destination = href; } },
      fetch: async path => { calls++; assert.equal(path, '/api/mypage/summary?profileOnly=1'); return Response.json({}, { status: 401 }); },
      setLoading() {}, setError(error) { throw Error(error); } };
    const cleanup = new Function(...Object.keys(bindings), js + ';return effect();')(...Object.values(bindings));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(destination, '/login?redirect=' + encodeURIComponent('/mypage' + search + hash));
    assert.equal(calls, 1); cleanup();
  }
});
