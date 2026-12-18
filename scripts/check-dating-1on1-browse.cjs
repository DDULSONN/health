/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../lib/dating-1on1-browse.ts'), 'utf8');
const helpers = {};
new Function('exports', ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(helpers);
const { orderBrowseGroup, reconcileBrowseGroup, removeSentCandidate } = helpers;
const cards = ids => Array.from(ids, id => ({ id }));
const base = {
  recommendations: cards('12345'), admin_recommendations: cards('6'), favorite_candidates: cards('37'),
  priority_candidate_ids: ['3','1','4'], daily_candidate_ids: ['3','4'], starter_candidate_ids: ['2','5','3'],
  refresh_remaining: 2, impression_ticket: 'receipt',
};
test('priority only permutes delivered regular candidates, even for stale IDs', () => {
  assert.deepEqual(orderBrowseGroup(base).recommendations, cards('31425'));
  assert.deepEqual(base.recommendations, cards('12345'));
  const stale = orderBrowseGroup({...base, priority_candidate_ids: ['6','99','5']});
  assert.deepEqual(stale.recommendations, cards('51234'));
  assert.equal(stale.admin_recommendations, base.admin_recommendations);
});
test('one-card replacement stays at clicked position, using fresh data and receipt', () => {
  const after = {...base, recommendations: cards('12385'), impression_ticket: 'new'};
  const updated = reconcileBrowseGroup(after, orderBrowseGroup(base));
  assert.deepEqual(updated.recommendations, cards('31825'));
  assert.equal(updated.recommendations[0], after.recommendations[2]);
  assert.equal(updated.impression_ticket, 'new');
  assert.deepEqual(reconcileBrowseGroup({...base,recommendations:cards('29')},updated).recommendations,cards('92'));
});
test('confirmed send removes only that candidate from rendered cards without consuming quota', () => {
  const [result] = removeSentCandidate([orderBrowseGroup(base)], '3');
  assert.deepEqual(result.recommendations, cards('1425'));
  assert.deepEqual(result.favorite_candidates, cards('7'));
  assert.deepEqual(result.daily_candidate_ids, ['4']);
  assert.deepEqual(result.admin_recommendations, cards('6'));
  assert.equal(result.refresh_remaining, 2);
  assert.equal(result.impression_ticket, base.impression_ticket);
  assert.deepEqual(base.favorite_candidates, cards('37'));
});
