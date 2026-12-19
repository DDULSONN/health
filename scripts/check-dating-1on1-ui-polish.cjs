/* eslint-disable @typescript-eslint/no-require-imports */
// Offline UI regression: display changes must preserve existing match/payment callbacks.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), ts = require('typescript');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const tree = code => ts.createSourceFile('view.tsx', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
function canonical(node, ast, omitClasses = false) {
  const result = ts.transform(node, [ctx => function visit(n) {
    if (omitClasses && ts.isJsxAttribute(n) && n.name.getText(ast) === 'className') return undefined;
    return ts.visitEachChild(n, visit, ctx);
  }]);
  const text = ts.createPrinter({ removeComments: true }).printNode(ts.EmitHint.Unspecified, result.transformed[0], ast).replace(/\s+/g, ' ').trim();
  result.dispose(); return text;
}
function fingerprint(code, name) {
  if (name !== 'OneOnOneContactOffer') code = require('./fixtures/private-contact-contract.cjs').withoutPrivateView(code);
  code = code.replaceAll('(matchId: string, offerId?: string) => void', '(matchId: string) => void');
  const ast = tree(code), fn = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name);
  assert.ok(fn); return hash(canonical(fn, ast, true));
}
// Pin price selection/display, tracking and the exact checkout button separately
// from the GET-only option status UI. Never baseline a changed payment path.
function paymentContract(code) {
  const ast=tree(code),fn=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='OneOnOneContactOffer');
  const parts=[];
  function visit(n){
    if(ts.isVariableDeclaration(n)&&(/^(discount|amount|priceDescriptionId)$/.test(n.name.getText(ast))||
      n.initializer?.getText(ast).startsWith('useContactPaymentTracking(')))parts.push(canonical(n,ast));
    if(ts.isJsxElement(n)){
      const tag=n.openingElement.tagName.getText(ast),attrs=n.openingElement.attributes.properties;
      if(tag==='button'&&attrs.some(p=>ts.isJsxAttribute(p)&&p.name.getText(ast)==='ref'&&p.initializer?.getText(ast)==='{buttonRef}'))parts.push(canonical(n,ast,true));
      if(tag==='p'&&attrs.some(p=>ts.isJsxAttribute(p)&&p.name.getText(ast)==='id'&&p.initializer?.getText(ast)==='{priceDescriptionId}')){
        parts.push(canonical(n.parent.parent,ast,true));
      }
    }
    ts.forEachChild(n,visit);
  }
  visit(fn);assert.equal(parts.length,6);return hash(parts.join('\n'));
}
function panelContract(code) {
  code = require('./fixtures/love-pass-payment-contract.cjs').withoutSingleCandidatePanelChanges(code);
  const ast = tree(code), fn = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'OneOnOneHomePanel');
  const bindings = {}, callbacks = [], disabled = [];
  function visit(n) {
    if (ts.isVariableDeclaration(n) && ['activeMatches', 'recommendationGroups', 'recommendationCount', 'activeCards', 'incomingRequests', 'ongoingMatches', 'plusActive', 'plusContactExchangeIncluded'].includes(n.name.getText(ast))) bindings[n.name.getText(ast)] = hash(canonical(n, ast));
    if (ts.isJsxAttribute(n)) {
      const name = n.name.getText(ast), text = canonical(n, ast);
      if (/^on[A-Z]/.test(name) && !/jumpTo(Profile|Section|MatchSummary)/.test(text)) callbacks.push(text);
      if (name === 'disabled' && !text.includes('shortcutsDisabled')) disabled.push(text);
    }
    ts.forEachChild(n, visit);
  }
  visit(fn); return { bindings, callbacks: callbacks.sort(), disabled: disabled.sort() };
}
const files = {
  OneOnOneCandidateCard: 'components/dating/OneOnOneHomePanel.tsx',
  OneOnOneMatchActions: 'components/dating/OneOnOneHomePanel.tsx',
  OneOnOneContactOffer: 'components/dating/OneOnOneContactOffer.tsx',
  OneOnOneIncomingRequests: 'components/dating/OneOnOneIncomingRequests.tsx',
};
// Export the read-only canonicalizer for generating a pinned baseline from git show.
module.exports = { fingerprint, paymentContract, panelContract, files };
if (require.main === module) {
  const baseline = JSON.parse(read('scripts/fixtures/one-on-one-ui-contract.json'));
  for (const [name, file] of Object.entries(files)) test('reviewed view contract: ' + name, () => {
    // Show available replies/greetings immediately after mutual acceptance,
    // before the disclosure choice and its associated exchange button.
    // Payment setup/dispatch is pinned independently below; conversion tests
    // also assert prices, disabled states, included benefits and lazy guide reads.
    const expected = name === 'OneOnOneContactOffer'
      ? 'a8abe5944f13a22e33aede4991b507efa901ef4e4011420f893286e3aa53f8e7'
      // Same article/children/buttons, with a visibility-only observation hook.
      // Same thumbnail URLs and action children; full photos now open in an in-page dialog.
      : name === 'OneOnOneCandidateCard' ? '92d9e722b16622dad11fe9e6c792a14ddab332b43cb4fc7c5a4c14e26d6ecdd9'
      // Local review history, distance order and deferral still render one action subtree.
      // The incoming browser cases verify each response ID on both pages.
      : name === 'OneOnOneIncomingRequests' ? '4072a3c839e91d53cad2985317b957657f271ee727f7ca4fde2b8f81057329a0' : baseline.functions[name];
    let source = read(file);
    if (name === 'OneOnOneCandidateCard') {
      // The small, read-only region notice is tested separately. Keep the
      // original card/photo/action fingerprint pinned around that one addition.
      const notice = '              <OneOnOneCandidateRegionNotice widened={card?.recommendation_region_widened} />\n';
      assert.equal(source.split(notice).length, 2);
      source = source.replace(notice, '');
    }
    assert.equal(fingerprint(source, name), expected);
  });
  test('greeting redesign preserves the original payment setup and dispatch contract', () => {
    assert.equal(paymentContract(read(files.OneOnOneContactOffer)), '7d042ab5a083fe24adf402adc9f295df08e71f0e48790770def75c46b57d974b');
  });
  test('recommendation ordering, counters and existing action bindings remain unchanged', () => {
    // Read-only retries include the explicit stale-quota check; all mutation
    // callbacks, candidate ordering and checkout bindings remain pinned.
    // Only existing-match presentation moves to the shared list. Recommendation
    // inputs, incoming-request filters and all mutation callbacks remain pinned.
    const bindings = { ...baseline.panel.bindings };
    delete bindings.sortedMatches;
    bindings.ongoingMatches = '6075d5c6d7c23c49f35cb64c2cc68a8d93403a1ca5a3088d8203d4898664eb92';
    // Reviewed private-hide filter excludes only unsent admin proposals.
    // check-home-candidate-hides executes it against incoming/sent/paid states.
    bindings.activeMatches = '97d0aadcc8c126739a2bd9517c464ed7e8f06d6cd02837f0d078222ebb8033e7';
    const expected = { ...baseline.panel, bindings, callbacks: [
      ...baseline.panel.callbacks.filter(callback =>
        callback !== 'onClick={() => setVisibleMatchCount((count) => count + 8)}' &&
        callback !== 'onClick={() => onAutoSelect(sourceCardId, candidateId, candidate.name)}'),
      'onClick={() => continueTo(c.id!)}',
      'onClick={() => setBrowseTarget({ key: viewKey, id: `${sourceCardId}:${following}` })}',
      'onClick={event => sendAndContinue(candidateId, candidate.name, event.currentTarget)}',
      'onClick={onReload}', 'onCheckUsage={onReload}', 'onExchange={onContactCheckout}', 'onNudge={onContactNudge}',
      // Profile-only retry never invokes checkout or consumes a refresh.
      'onClick={onReload}',
      ...Array(3).fill('onReload={onReload}'), // pending state reuses the existing read-only reload
      ...Array(3).fill('onHidden={onCandidateHidden}'), 'onRestored={onCandidateRestored}',
      // Reviewed saved-candidate actions reuse the existing matching callback.
      'onClick={() => onAutoSelect(sourceCardId, candidateId, card.name)}',
      ...Array(2).fill('onClick={expandStarter}'),
      'onClick={() => setCandidateView(null)}',
      ...Array(2).fill('onBusyChange={value => favoriteBusy(sourceCardId, candidateId, value)}'),
      'onUpdated={() => onFavoriteChanged(sourceCardId, candidateId, !group.favorite_candidates?.some(card => card.id === candidateId))}',
      'onUpdated={() => onFavoriteChanged(sourceCardId, candidateId, false)}',
    ].sort(), disabled: [...baseline.panel.disabled.slice(0, 1).map(value => value === 'disabled={!canSelect || processingAutoKeys.includes(actionKey)}'
      ? 'disabled={!canSelect || refreshing || processingAutoKeys.length > 0 || favoriteBusyKeys.includes(actionKey)}' : value),
      'disabled={!canSelect || refreshing || processingAutoKeys.length > 0}',
      'disabled={replacing || refreshing || processingAutoKeys.length > 0}',
      'disabled={!canSelect || refreshing || processingAutoKeys.includes(actionKey) || favoriteBusyKeys.includes(actionKey)}',
      ...Array(2).fill('disabled={busy}'),
      'disabled={processingMatchIds.includes(match.id) || refreshingRecommendationIds.length > 0}',
    ].sort() };
    assert.match(read(files.OneOnOneCandidateCard), /const expandStarter = \(\) => setAllCandidatesVisible\(true\);/);
    assert.deepEqual(panelContract(read(files.OneOnOneCandidateCard)), expected);
    assert.match(read(files.OneOnOneCandidateCard), /initialVisibleCount=\{ONE_ON_ONE_HOME_VISIBLE_MATCHES\} pageSize=\{8\}/);
    assert.match(read('lib/dating-1on1-mobile-action.ts'), /ONE_ON_ONE_HOME_VISIBLE_MATCHES = 8/);
  });
  test('candidate section is before profile/plus/sent history, after incoming requests', () => {
    const source = read(files.OneOnOneCandidateCard);
    const positions = ['incoming', 'next-steps', 'recommendations', 'profile', 'matches'].map(section => source.indexOf(`data-one-on-one-section="${section}"`));
    assert.ok(positions.every(p => p > 0));
    assert.deepEqual([...positions].sort((a, b) => a - b), positions);
    assert.ok(source.indexOf('<OneOnOnePlusStatus ') > positions[2], 'plus remains available below candidates');
  });
  test('shortcuts keep URL and network untouched and disable while data is uncertain', () => {
    const source = read(files.OneOnOneCandidateCard);
    const ast = tree(source); const shortcuts = [];
    function visit(n) { if (ts.isFunctionDeclaration(n) && /^jumpTo/.test(n.name?.text || '')) shortcuts.push(n.getText(ast)); ts.forEachChild(n, visit); }
    visit(ast); assert.equal(shortcuts.length, 3);
    const code = shortcuts.join('\n');
    assert.doesNotMatch(code, /fetch|onMatchAction|onContactCheckout|onAutoSelect|onRefreshRecommendations|history\.|location\./);
    assert.match(code, /open = true/); assert.match(code, /preventScroll: true/);
    assert.match(source, /shortcutsDisabled = loading \|\| sessionError \|\| Boolean\(error\)/);
    assert.equal((source.match(/disabled=\{shortcutsDisabled\}/g) || []).length, 3);
  });
  test('1:1 partner photos stay in the same view and retain thumbnail rendering settings', () => {
    const source = read(files.OneOnOneCandidateCard);
    const more = read('components/dating/OneOnOneExpansionPanel.tsx');
    assert.match(source, /<OneOnOnePhotoPreview\s+src=\{primaryPhoto\}/);
    assert.match(source, /<OneOnOnePhotoPreview\s+key=\{[^>]+?\s+src=\{url\}/);
    assert.match(more, /<OneOnOnePhotoPreview key=\{i\} src=\{url\}/);
    for (const view of [source, more]) assert.doesNotMatch(view, /href=\{(?:primaryPhoto|url)\b|window\.open\(/);
    assert.ok(source.includes('h-[104px] w-[92px]'));
    assert.ok(source.includes('relative block h-24 overflow-hidden'));
    assert.ok(source.includes('compact ? "grid-cols-2" : "grid-cols-3"'));
    assert.equal((source.match(/loading="lazy"/g) || []).length, 4);
  });
  test('match action controls have at least 44px height and clear primary/secondary styles', () => {
    const source = read(files.OneOnOneCandidateCard);
    const actions = source.slice(source.indexOf('function OneOnOneMatchActions('));
    assert.ok(!actions.includes('min-h-[34px]'));
    assert.ok(!actions.includes('bg-sky-600') && !actions.includes('bg-emerald-600'));
    assert.ok(actions.includes('bg-[#f0003d]'));
    assert.ok(read(files.OneOnOneContactOffer).includes('min-h-[44px] w-full'));
  });
}
