/* eslint-disable @typescript-eslint/no-require-imports */
// Isolated GET-route checks. Only synthetic members and cards; no network.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, id } = require('./fixtures/friend-recommendation-store.cjs');

const table = 'dating_1on1_match_proposals';
const viewer = id(3);
const target = id(2);
const priorCard = id(42);
const match = id(60);
function pair(state, reverse = false) {
  return { id: match, state, source_user_id: reverse ? target : viewer,
    candidate_user_id: reverse ? viewer : target, source_card_id: id(41), candidate_card_id: priorCard };
}

async function setup(extraPeer = false) {
  const f = fixture();
  const seed = (card, member) => ({ id: card, user_id: member, name: '테스트 후보', sex: 'male', birth_year: 1996,
    status: 'approved', region: '서울', photo_paths: [] });
  f.tables.dating_1on1_cards.push(seed(id(22), target));
  if (extraPeer) f.tables.dating_1on1_cards.push(seed(id(24), id(4)));
  f.tables[table] = [];
  const service = f.load('@/lib/friend-recommendation-server');
  const items = (extraPeer ? [id(22), id(24)] : [id(22)]).map(cardId =>
    ({ kind: 'one_on_one', cardId, ticket: 'ticket:' + id(1) + ':' + cardId }));
  const link = await service.createFriendLink(f.admin, id(1), id(90), 'fit', items);
  f.state.viewer = viewer;
  f.state.calls.length = 0;
  const route = f.load('@/app/api/dating/friend-shares/[token]/route');
  return {
    ...f, get: () => route.GET(f.request('/'), { params: Promise.resolve({ token: link.token }) }),
    probes: () => f.state.calls.filter(call => call.table === table),
  };
}

for (const [state, reverse] of [['proposed', false], ['source_selected', true], ['candidate_accepted', false], ['mutual_accepted', true]]) {
  test('old-card active pair shows the boolean only: ' + state, async () => {
    const f = await setup(true);
    f.tables[table].push(pair(state, reverse), { ...pair(state, reverse), id: id(61) });
    const res = await f.get();
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.access, 'member');
    assert.equal(data.oneOnOneProfile, 'needed', 'old requests can exist before a current profile is available');
    assert.equal(data.items[0].hasActiveOneOnOneRequest, true);
    assert.equal(Object.hasOwn(data.items[1], 'hasActiveOneOnOneRequest'), false);
    for (const value of [viewer, target, priorCard, match]) assert.ok(!JSON.stringify(data).includes(value));
    assert.equal(f.probes().length, 2);
    assert.ok(f.probes().every(call => call.fields === 'id' && call.limit === 1 && !call.write));
    assert.equal(f.state.matchCalls, 0);
  });
}

test('canceled and unrelated active pairs are not a positive flag', async () => {
  const f = await setup();
  f.tables[table].push(pair('admin_canceled'), pair('candidate_rejected', true),
    { ...pair('source_selected'), source_user_id: id(4) });
  const res = await f.get();
  assert.equal(res.status, 200);
  assert.equal(Object.hasOwn((await res.json()).items[0], 'hasActiveOneOnOneRequest'), false);
});

for (const access of ['guest', 'verify']) test('no active-pair lookup or hint for ' + access, async () => {
  const f = await setup();
  f.tables[table].push(pair('source_selected'));
  if (access === 'guest') f.state.viewer = null;
  else f.tables.profiles.find(row => row.user_id === viewer).phone_verified = false;
  const res = await f.get();
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.access, access);
  assert.equal(Object.hasOwn(data.items[0], 'hasActiveOneOnOneRequest'), false);
  assert.deepEqual(f.probes(), []);
});

test('blocked peer never gets as far as the active-pair query', async () => {
  const f = await setup();
  f.tables[table].push(pair('source_selected'));
  f.tables.dating_user_blocks.push({ id: id(72), blocker_user_id: viewer, blocked_user_id: target });
  assert.equal((await f.get()).status, 410);
  assert.deepEqual(f.probes(), []);
});

test('optional lookup failure leaves shared detail available without pretending active', async () => {
  const f = await setup();
  f.state.failTable = table;
  const res = await f.get();
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.items[0].detail.name, '테스트 후보');
  assert.equal(Object.hasOwn(data.items[0], 'hasActiveOneOnOneRequest'), false);
  assert.equal(f.state.matchCalls, 0);
});
