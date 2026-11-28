/* eslint-disable @typescript-eslint/no-require-imports */
// Exercise the real PATCH handler using only synthetic member/card/DB fixtures.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), ts = require('typescript');
const member = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const card = '00000000-0000-4000-8000-000000000003';
const uploaded = (owner, suffix) => 'cards/' + owner + '/1795850000000-00000000-0000-4000-8000-00000000000' + suffix + '.webp';
const [old1, old2, new1, new2, foreign] = [uploaded(member, 4), uploaded(member, 5), uploaded(member, 6), uploaded(member, 7), uploaded(other, 8)];
const kept = [old1, old2];
const archived = 'one_on_one_user_deleted';
const used = 'one_on_one_user_edit_used';
const data = { id: card, sex: 'male', name: '테스트', birth_year: 1996, height_cm: 175, job: '직업', region: '서울',
  intro_text: '소개', strengths_text: '장점', preferred_partner_text: '선호', smoking: 'non_smoker', workout_frequency: '1_2',
  consent_fake_info: true, consent_no_show: true, consent_fee: true, consent_privacy: true, consent_no_direct_contact: true };
const source = fs.readFileSync(path.join(__dirname, '../app/api/dating/1on1/my/route.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;

function fixture({ photos = kept, status = 'submitted', tags = [], auth = true, verified = true, writeApproved = true, cardFound = true, updateConflict = false } = {}) {
  const writes = [];
  const admin = { from(table) {
    assert.equal(table, 'dating_1on1_cards', 'no payment, matching or other table writes');
    let payload;
    const filters = new Map();
    const query = {
      select() { return query; },
      eq(column, value) { filters.set(column, value); return query; },
      is(column, value) { filters.set(column, value); return query; },
      not() { return query; },
      or() { return query; },
      update(input) { payload = input; return query; },
      async maybeSingle() {
        assert.equal(filters.get('id'), card);
        assert.equal(filters.get('user_id'), member);
        if (!payload) return { data: cardFound ? { id: card, status, photo_paths: photos, admin_tags: tags, updated_at: '2026-11-28T00:00:00Z' } : null };
        assert.equal(filters.get('status'), status);
        if (updateConflict) return { data: null };
        writes.push(payload);
        return { data: { id: card, status } };
      },
    };
    return query;
  } };
  const dependencies = {
    '@/lib/images': { buildSignedImageUrl: () => { throw Error('PATCH must not generate image URLs'); }, extractStorageObjectPathFromBuckets: () => null },
    '@/lib/dating-1on1': {
      getDatingOneOnOneWriteStatus: async () => writeApproved ? 'approved' : 'paused',
      getProfilePhoneVerification: async (_, id) => { assert.equal(id, member); return { phoneVerified: verified, phoneE164: verified ? '+821000000000' : null }; },
    },
    '@/lib/dating-1on1-identity': {},
    '@/lib/supabase/server': { createAdminClient: () => admin },
    '@/lib/supabase/request': { getRequestAuthContext: async () => ({ user: auth ? { id: member } : null }) },
    '@/lib/user-ban-guard': { getUserBanResponse: async () => null },
    '@/lib/request-origin': { ensureAllowedMutationOrigin: req => req.headers.get('origin') === 'https://external.invalid' ? Response.json({}, { status: 403 }) : null },
    'next/server': { NextResponse: { json: (body, options) => Response.json(body, options) } },
    '@/lib/dating-1on1-plus': {},
    '@/lib/dating-age': { parseDatingBirthYear: Number, getDatingBirthYearErrorMessage: () => '나이 확인' },
    '@/lib/dating-1on1-participation-server': {},
  };
  const exports = {};
  new Function('require', 'exports', compiled)(name => {
    if (!Object.hasOwn(dependencies, name)) throw Error('Unexpected dependency: ' + name);
    return dependencies[name];
  }, exports);
  return {
    writes,
    patch: (input = {}, origin = 'https://fixture.invalid') => exports.PATCH(new Request('https://fixture.invalid/api/dating/1on1/my', {
      method: 'PATCH', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ ...data, ...input }),
    })),
  };
}

for (const [title, replacements, expected] of [
  ['first', [new1, null], [new1, old2]], ['second', [null, new2], [old1, new2]],
]) test('replacing ' + title + ' photo only keeps the other DB slot in order', async () => {
  const f = fixture({ status: 'rejected', tags: [archived, 'existing-review-tag'] });
  const res = await f.patch({ photo_replacements: replacements });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, id: card, archived: true });
  assert.equal(f.writes.length, 1);
  assert.deepEqual(f.writes[0].photo_paths, expected);
  assert.deepEqual(f.writes[0].admin_tags, [used, archived, 'existing-review-tag']);
  assert.equal(Object.hasOwn(f.writes[0], 'status'), false, 'editing never republishes an archived profile');
});

test('legacy replace-both and no-photo-change edits still save two photos', async () => {
  for (const [input, expected] of [[{ photo_paths: [new1, new2] }, [new1, new2]], [{}, kept]]) {
    const f = fixture();
    const res = await f.patch(input);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, id: card, archived: false });
    assert.equal(f.writes.length, 1);
    assert.deepEqual(f.writes[0].photo_paths, expected);
  }
});

for (const [title, input, options] of [
  ['mixed formats', { photo_paths: [new1, new2], photo_replacements: [new1, null] }],
  ['foreign photo', { photo_replacements: [foreign, null] }],
  ['traversal', { photo_replacements: ['cards/' + member + '/../foreign.webp', null] }],
  ['wrong type', { photo_replacements: [42, null] }],
  ['wrong length', { photo_replacements: [new1, null, null] }],
  ['null instead of array', { photo_replacements: null }],
  ['blank path', { photo_replacements: ['  ', null] }],
  ['nothing replaced', { photo_replacements: [null, null] }],
  ['both replacements in partial-edit format', { photo_replacements: [new1, new2] }],
  ['missing retained slot', { photo_replacements: [new1, null] }, { photos: [old1] }],
  ['sparse DB slots cannot move another photo into the retained slot', { photo_replacements: [null, new2] }, { photos: ['', old2] }],
]) test('no profile write for ' + title, async () => {
  const f = fixture(options);
  assert.equal((await f.patch(input)).status, 400);
  assert.deepEqual(f.writes, []);
});

for (const [title, options, status] of [
  ['login required', { auth: false }, 401],
  ['phone verification required', { verified: false }, 403],
  ['write control paused', { writeApproved: false }, 403],
  ['foreign or missing profile', { cardFound: false }, 404],
  ['already used edit', { tags: [used] }, 409],
  ['admin-locked profile', { tags: ['one_on_one_edit_locked'] }, 409],
  ['fully removed profile', { status: 'rejected', tags: [archived, 'one_on_one_user_removed'] }, 409],
  ['approved active profile', { status: 'approved' }, 409],
  ['concurrent conflicting update', { updateConflict: true }, 409],
]) test('existing edit gate is still enforced: ' + title, async () => {
  const f = fixture(options);
  assert.equal((await f.patch({ photo_replacements: [new1, null] })).status, status);
  assert.deepEqual(f.writes, []);
});

test('foreign origin still fails before writes', async () => {
  const f = fixture();
  assert.equal((await f.patch({ photo_replacements: [new1, null] }, 'https://external.invalid')).status, 403);
  assert.deepEqual(f.writes, []);
});
