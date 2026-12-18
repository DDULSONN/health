/* eslint-disable @typescript-eslint/no-require-imports */
// Offline only: real React markup with service-free adapters. Never calls member APIs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { execFileSync } = require('node:child_process');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
function evaluate(source, deps = {}) {
  const mod = { exports: {} };
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  new Function('require', 'module', 'exports', output)(id => id in deps ? deps[id] : require(id), mod, mod.exports);
  return mod.exports;
}
const nav = evaluate(read('lib/dating-navigation.ts'));
const homeFile = 'app/community/dating/cards/page.tsx';
const mypageFile = 'app/mypage/page.tsx';
const home = read(homeFile), mypage = read(mypageFile);
function ast(source) { return ts.createSourceFile('source.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); }
function fetchCalls(source) {
  const tree = ast(source), calls = [];
  const visit = node => {
    if (ts.isCallExpression(node) && node.expression.getText(tree) === 'fetch') calls.push(node.getText(tree).replace(/\r\n/g, '\n'));
    ts.forEachChild(node, visit);
  };
  visit(tree); return calls;
}
for (const pathname of ['/dating/1on1', '/dating/1on1/example']) test(`existing 1:1 form stays under 1:1 navigation: ${pathname}`, () => {
  assert.equal(nav.isOneOnOneDestination(pathname, null), true);
});
for (const tab of [null, 'open_cards', 'quick_match', 'love_fortune', 'one_on_one', 'invalid']) test(`home navigation selection: ${tab}`, () => {
  assert.equal(nav.isOneOnOneDestination('/community/dating/cards', tab), tab === 'one_on_one');
  assert.equal(nav.isOneOnOneDestination('/community/dating/cards/card-id', tab), false);
});
for (const view of ['all', 'received', 'applied', 'one_on_one', 'quick']) {
  for (const group of ['received', 'applied', 'one_on_one', 'quick']) test(`empty/filled matching groups: ${view}/${group}`, () => {
    assert.equal(nav.showMatchingGroup(view, group, 0), view !== 'all' && view === group);
    assert.equal(nav.showMatchingGroup(view, group, 3), view === 'all' || view === group);
  });
}
function Link({ children, ...props }) { return React.createElement('a', props, children); }
function bottomNavigation(tab, incoming = 0, pathname = '/community/dating/cards') {
  const Component = evaluate(read('components/MobileBottomTabBar.tsx'), {
    'next/link': { default: ({ prefetch, ...props }) => {
      if (props.href.includes('focus=incoming')) assert.equal(prefetch, false);
      return Link(props);
    } },
    'next/navigation': { usePathname: () => pathname, useSearchParams: () => new URLSearchParams({ tab }) },
    '@/lib/dating-navigation': nav,
    '@/lib/private-chat-inbox-client': { PRIVATE_CHAT_UPDATED: 'fixture-chat-updated' },
    '@/lib/use-one-on-one-inbox-badge': { useOneOnOneInboxCount: () => incoming },
  }).default;
  return renderToStaticMarkup(React.createElement(Component));
}
for (const tab of ['', 'open_cards', 'one_on_one', 'quick_match']) test(`real bottom navigation markup: ${tab}`, () => {
  const markup = bottomNavigation(tab);
  assert.equal((markup.match(/aria-current="page"/g) || []).length, 1);
  const activeHref = tab === 'one_on_one' ? nav.ONE_ON_ONE_HOME_HREF : '/community/dating/cards';
  assert.ok(markup.includes(`href="${activeHref}" aria-current="page"`));
  assert.ok(markup.includes(`href="${nav.ONE_ON_ONE_HOME_HREF}"`));
});
test('real bottom navigation markup: only a scoped pending request changes the 1:1 destination', () => {
  const direct = `href="${nav.ONE_ON_ONE_HOME_HREF}&amp;focus=incoming#one-on-one-incoming"`;
  const pending = bottomNavigation('one_on_one', 120);
  assert.ok(pending.includes(`${direct} aria-current="page" aria-label="1:1, 받은 요청 120건"`));
  assert.ok(pending.includes('>99+</span>'));
  assert.equal((pending.match(/aria-current="page"/g) || []).length, 1);
  assert.ok(pending.includes('href="/chat"'));
  const partial = bottomNavigation('open_cards', 'dot');
  assert.ok(partial.includes(`${direct} aria-label="1:1, 받은 요청 있음"`));
  assert.ok(partial.includes('href="/community/dating/cards" aria-current="page"'));
  const unrelated = bottomNavigation('one_on_one', 5, '/mypage');
  assert.ok(unrelated.includes(`href="${nav.ONE_ON_ONE_HOME_HREF}"`));
  assert.doesNotMatch(unrelated, /받은 요청|focus=incoming/);
});
for (const tab of ['open_cards', 'one_on_one', 'quick_match']) test(`desktop and mobile header share the same destination: ${tab}`, () => {
  const Component = evaluate(read('components/Header.tsx'), {
    'next/link': { default: Link }, 'next/image': { default: props => React.createElement('img', { src: props.src, alt: props.alt }) },
    'next/dynamic': { default: () => () => null },
    'next/navigation': { usePathname: () => '/community/dating/cards', useSearchParams: () => new URLSearchParams({ tab }) },
    '@/lib/dating-navigation': nav,
  }).default;
  const markup = renderToStaticMarkup(React.createElement(Component));
  const activeHref = tab === 'one_on_one' ? nav.ONE_ON_ONE_HOME_HREF : nav.OPEN_CARDS_HOME_HREF;
  assert.ok(markup.includes(`href="${activeHref}" aria-current="page"`));
  assert.ok(!markup.includes('href="/dating/1on1"'));
});
const homeTree = ast(home);
let urlEffect;
function findUrlEffect(node) {
  if (ts.isCallExpression(node) && node.expression.getText(homeTree) === 'useEffect' && node.arguments[0]?.getText(homeTree).includes('const requestedTab =')) urlEffect = node.arguments[0];
  ts.forEachChild(node, findUrlEffect);
}
findUrlEffect(homeTree);
for (const search of ['?tab=one_on_one', '?tab=open_cards', '?tab=quick_match', '', '?tab=invalid', '?tab=one_on_one&from=onboarding#one-on-one-candidates']) test(`actual URL effect handles refresh/back/forward state: ${search}`, () => {
  const url = new URL('https://fixture.invalid/community/dating/cards' + search);
  let selected, arrived = false, replacement, previewFocus = 'fixture-candidate';
  const run = evaluate(`const {window, setHomeFeatureTab, setArrivedFromDatingOnboarding, parseHomeFeatureTab, setPreviewFocus} = require('fixture'); module.exports = ${urlEffect.getText(homeTree)};`, {
    fixture: {
      setPreviewFocus: value => { previewFocus = value; },
      window: { location: { href: url.href }, history: { state: { __NA: true }, replaceState(state, unused, target) { assert.equal(state, null); replacement = target; } } },
      setHomeFeatureTab: value => { selected = value; }, setArrivedFromDatingOnboarding: value => { arrived = value; },
      parseHomeFeatureTab: value => ['open_cards', 'one_on_one', 'quick_match', 'love_fortune'].includes(value) ? value : null,
    },
  });
  run();
  assert.equal(selected, ['open_cards', 'one_on_one', 'quick_match'].includes(url.searchParams.get('tab')) ? url.searchParams.get('tab') : 'open_cards');
  assert.equal(previewFocus, selected === 'one_on_one' ? 'fixture-candidate' : null);
  if (url.searchParams.has('from')) {
    assert.equal(arrived, true);
    assert.equal(replacement, '/community/dating/cards?tab=one_on_one#one-on-one-candidates');
  } else assert.equal(replacement, undefined);
});
const panelTree = ast(read('components/dating/OneOnOneHomePanel.tsx'));
const panel = panelTree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'OneOnOneHomePanel');
const panelSource = `const {useState, useEffect, useRef} = require('react');
const {normalizeOneOnOneMatchId, oneOnOneMatchHref} = require('match-navigation');
const Link = require('next/link');
const {getOneOnOneActionSummary, isIncomingOneOnOneRequest} = require('action-copy');
const {VIEWER_SESSION_ERROR} = require('session-copy');
const ONE_ON_ONE_HOME_HREF = ${JSON.stringify(nav.ONE_ON_ONE_HOME_HREF)};
const buildLoginRedirect = path => '/login?redirect=' + encodeURIComponent(path);
${panel.getText(panelTree).replace('export default function', 'function')}
module.exports = OneOnOneHomePanel;`;
const Panel = evaluate(panelSource, { 'next/link': Link,
  'match-navigation': evaluate(read('lib/dating-1on1-match-navigation.ts')),
  'action-copy': evaluate(read('lib/dating-1on1-action-copy.ts')),
  'session-copy': evaluate(read('lib/viewer-session-recovery.ts')),
});
const panelProps = { arrivedFromOnboarding: false, viewerLoggedIn: true, loading: false, error: '', data: { myCards: [] },
  sessionError: false, onRetrySession() {},
  profileStartHref: '/onboarding/dating', profileStartCta: '프로필 작성하기',
  processingMatchIds: [], processingContactIds: [], processingNudgeIds: [], processingAutoKeys: [], refreshingRecommendationIds: [] };
for (const label of ['프로필 작성하기', '이어서 작성하기', '휴대폰 인증하기']) test(`one clear profile action: ${label}`, () => {
  const markup = renderToStaticMarkup(React.createElement(Panel, { ...panelProps, profileStartCta: label }));
  assert.equal((markup.match(/href="\/onboarding\/dating"/g) || []).length, 1);
  assert.ok(markup.includes(label));
  assert.ok(!markup.includes('href="/dating/1on1"'));
});
test('guest login returns to selected 1:1 tab', () => {
  const markup = renderToStaticMarkup(React.createElement(Panel, { ...panelProps, viewerLoggedIn: false }));
  assert.ok(markup.includes(encodeURIComponent(nav.ONE_ON_ONE_HOME_HREF)));
  assert.ok(!markup.includes('href="/onboarding/dating"'));
});
test('unresolved authentication shows loading, not a premature login prompt', () => {
  const markup = renderToStaticMarkup(React.createElement(Panel, { ...panelProps, viewerLoggedIn: false, loading: true }));
  assert.ok(markup.includes('1대1 정보를 불러오는 중'));
  assert.ok(!markup.includes('로그인하기'));
  assert.match(home, /loading=\{!viewerSessionReady \|\| oneOnOneHomeLoading \|\| \(viewerLoggedIn && !oneOnOneHome && !oneOnOneHomeError\)\}/);
});

test('transient identity failure offers recovery instead of login or profile creation', () => {
  const markup = renderToStaticMarkup(React.createElement(Panel, { ...panelProps, viewerLoggedIn: false, sessionError: true }));
  assert.ok(markup.includes('로그인 상태 다시 확인'));
  assert.ok(!markup.includes('로그인하기'));
  assert.ok(!markup.includes('href="/onboarding/dating"'));
});
test('initial rendering reads the selected tab before effects run', () => {
  assert.match(home, /useState<HomeFeatureTab>\(\s*\(\) => parseHomeFeatureTab\(searchParams\.get\("tab"\)\) \?\? "open_cards"/);
});
test('adjacent tab changes notify the Next router without reusing internal history markers', () => {
  let handler;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(homeTree) === 'handleHomeFeatureTabChange') handler = node.initializer.arguments[0];
    ts.forEachChild(node, visit);
  }
  visit(homeTree);
  let selected, historyArgs, recommendations = ['previous'], loading = false;
  const fn = evaluate(`const {window, homeFeatureTab, setHomeFeatureTab, setPreviewFocus, setOneOnOneRecommendations, setOneOnOneRecommendationsLoading} = require('fixture'); module.exports = ${handler.getText(homeTree)};`, {
    fixture: {
      homeFeatureTab: 'open_cards',
      setPreviewFocus: () => assert.fail('Entering 1:1 must preserve the selected preview'),
      setOneOnOneRecommendations: value => { recommendations = value; },
      setOneOnOneRecommendationsLoading: value => { loading = value; },
      setHomeFeatureTab: value => { selected = value; }, window: {
      location: { href: 'https://fixture.invalid/community/dating/cards?source=home#anchor' },
      history: { state: { __NA: true }, replaceState(...args) { historyArgs = args; } },
    } },
  });
  fn('one_on_one');
  assert.equal(selected, 'one_on_one');
  assert.deepEqual(recommendations, []);
  assert.equal(loading, true);
  assert.deepEqual(historyArgs, [null, '', '/community/dating/cards?source=home&tab=one_on_one#anchor']);
});
for (const state of [{ loading: true }, { error: '불러오지 못했습니다.' }]) test(`loading/error never invites duplicate registration: ${JSON.stringify(state)}`, () => {
  const markup = renderToStaticMarkup(React.createElement(Panel, { ...panelProps, ...state }));
  assert.ok(!markup.includes('href="/onboarding/dating"'));
});
test('home tabs follow URL changes; the intentional open-card to 1:1 promotion remains', () => {
  assert.match(home, /setHomeFeatureTab\(requestedTab \?\? "open_cards"\)/);
  assert.match(home, /\}, \[searchParams\]\)/);
  assert.match(home, /!showOneOnOneSection && !showLoveFortuneSection/);
  assert.match(home, /\(showOpenCardSection \|\| showOneOnOneSection\) &&\s*\(cardsAudience\?\.canSwitchSex === true \|\| cardsAudience\?\.targetSex\)/);
  assert.ok(home.includes('aria-label="매칭 종류 선택"'));
});
test('the entire adjacent card/1:1 tab row is preserved from the deployed version', () => {
  const baseline = execFileSync('git', ['show', `612fb1d:${homeFile}`], { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  function tabRow(source) {
    const tree = ast(source); let result;
    function visit(node) {
      if (ts.isJsxElement(node) && node.openingElement.getText(tree).includes('aria-label="매칭 종류 선택"')) result = node.getText(tree).replace(/\r\n/g, '\n');
      ts.forEachChild(node, visit);
    }
    visit(tree); assert.ok(result); return result;
  }
  assert.equal(tabRow(home), tabRow(baseline));
});
test('card management remains accessible from every filter; existing operations stay intact', () => {
  assert.match(mypage, /setMatchingFilter\("all"\);\s*setOpenCardManagementOpen\(true\);\s*scrollToMyPageTarget\("matching", "my-open-card-status"\)/);
  assert.match(mypage, /open=\{openCardManagementOpen\}/);
  assert.match(mypage, /onToggle=\{\(event\) => setOpenCardManagementOpen\(event.currentTarget.open\)\}/);
  for (const operation of ['handleDeleteMyOpenCard(card.id)', 'handleReactivateMyOpenCard(card)', 'handleReopenMyOpenCard(card)', 'handleToggleMyOpenCardPhotoVisibility(']) assert.ok(mypage.includes(operation));
});
for (const file of [homeFile, mypageFile, 'components/Header.tsx', 'components/MobileBottomTabBar.tsx']) test(`API calls preserved against the deployed pre-auth-recovery baseline: ${file}`, () => {
  // Pin the reviewed deployment, including previously shipped photo/matching changes.
  const baseline = execFileSync('git', ['show', `242ec6c:${file}`], { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  const beforeCalls = fetchCalls(baseline);
  if (file === homeFile) {
    // Explicit read-only migrations. No mutation is exempted from baseline comparison.
    const summaryCall = 'fetch("/api/mypage/summary?profileOnly=1", { cache: "no-store" })';
    assert.equal(beforeCalls.filter(call => call === summaryCall).length, 1);
    assert.match(read(file), /fetchClientJson<\{ profile\?: \{ phone_verified\?: boolean \} \}>\(\s*"\/api\/mypage\/summary\?profileOnly=1", \{ cache: "no-store", signal: controller.signal \}/);
    const oldPoll = [
      'fetch("/api/dating/cards/more-view/status", { cache: "no-store" })',
      'fetch("/api/dating/cards/queue-stats", { cache: "no-store" })',
      'fetch("/api/dating/cards/more-view/list?sex=male", { cache: "no-store" })',
      'fetch("/api/dating/cards/more-view/list?sex=female", { cache: "no-store" })',
    ];
    const newPoll = [
      'fetch("/api/dating/cards/more-view/status", { cache: "no-store", signal: controller.signal })',
      'fetch("/api/dating/cards/queue-stats", { cache: "no-store", signal: controller.signal })',
      'fetch(`/api/dating/cards/more-view/list?sex=${visibleSex}`, {\n            cache: "no-store", signal: controller.signal,\n          })',
    ];
    const afterCalls = fetchCalls(read(file));
    for (const call of oldPoll) assert.equal(beforeCalls.filter(c => c === call).length, 1);
    for (const call of newPoll) assert.equal(afterCalls.filter(c => c === call).length, 1);
    assert.deepEqual(afterCalls.filter(call => !newPoll.includes(call)), beforeCalls.filter(call => call !== summaryCall && !oldPoll.includes(call)));
  } else assert.deepEqual(fetchCalls(read(file)), beforeCalls);
  assert.equal(ast(read(file)).parseDiagnostics.length, 0);
});
