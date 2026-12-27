/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict'), { test } = require('node:test');
const fs = require('node:fs'), path = require('node:path'), ts = require('typescript');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const mod = { exports: {} };
new Function('exports', ts.transpileModule(read('lib/landing-reviews.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(mod.exports);
const { LANDING_REVIEWS } = mod.exports;

test('root uses verified sessions when the landing marker is absent and never looks up fresh guests', async () => {
  const auth = {};
  new Function('exports', ts.transpileModule(read('lib/onboarding-user.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)(auth);
  const home = {};
  const landing = () => null;
  let jar, result, reads;
  const deps = {
    'react/jsx-runtime': require('react/jsx-runtime'),
    'next/headers': { cookies: async () => ({
      get: name => jar.find(cookie => cookie.name === name), getAll: () => jar,
    }) },
    'next/navigation': { redirect: path => { throw new Error('redirect:' + path); } },
    './landing/page': { default: landing },
    '@/lib/onboarding-user': auth,
    '@/lib/supabase/server': { createClient: async () => {
      reads++;
      return { auth: { getUser: async () => result } };
    } },
  };
  new Function('exports', 'require', ts.transpileModule(read('app/page.tsx'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText)(home, id => deps[id]);
  const live = { data: { user: { id: 'fixture' } }, error: null };
  for (const [key, response, redirect, expectedReads] of [
    [null, live, false, 0],
    ['sb-test-auth-token-code-verifier', live, false, 0],
    ['jimtool_landing_seen', null, true, 0],
    ['sb-test-auth-token', live, true, 1],
    ['sb-test-auth-token.0', live, true, 1],
    ['sb-test-auth-token', { error: { status: 401 } }, false, 1],
    ['sb-test-auth-token', { data: { user: { deleted_at: '2026-01-01' } } }, false, 1],
  ]) {
    jar = key ? [{ name: key, value: '1' }] : [];
    result = response; reads = 0;
    if (redirect) await assert.rejects(home.default(), { message: 'redirect:/community/dating/cards' });
    else assert.equal((await home.default()).type, landing);
    assert.equal(reads, expectedReads);
  }
});

test('all ten original screenshots are displayed directly, without replacement quotes or a collapsed gallery', () => {
  assert.equal(LANDING_REVIEWS.length, 10);
  for (const review of LANDING_REVIEWS) assert.ok(fs.existsSync(path.join(__dirname, '../public', review.src)));
  const source = read('components/LandingStories.tsx');
  assert.match(source, /LANDING_REVIEWS\.map/);
  assert.match(source, /<img src=\{review.src\}/);
  assert.doesNotMatch(source, /FEATURED_LANDING_REVIEWS|landing-stories-quote|allOpen|후기 더 보기/);
});

test('the service and signup path appear before reviews without live member data or a splash delay', () => {
  const source = read('app/landing/page.tsx');
  const css = read('app/landing/LandingPage.module.css');
  assert.equal((source.match(/가입하고 프로필 만들기/g) || []).length, 1);
  assert.ok(source.indexOf('<h1') < source.indexOf('가입하고 프로필 만들기'));
  assert.ok(source.indexOf('가입하고 프로필 만들기') < source.indexOf('<LandingStories />'));
  assert.match(source, /<LandingSeenMarker \/>/);
  assert.doesNotMatch(source, /createAdminClient|dating_cards|buildSignedImageUrl|styles\.stage/);
  assert.doesNotMatch(css, /stageExit|contentRise|animation-delay/);
  for (const url of ['/signup', '/login?tab=password&amp;next=%2Fcommunity%2Fdating%2Fcards', '/community/dating/cards#preview-men', '/community/dating/cards#preview-women']) assert.ok(source.includes(`href="${url}"`));
  assert.ok(source.indexOf('<LandingStories />') < source.indexOf('href="/love-test"'));
  assert.doesNotMatch(source, /무료|18,000|결제/);
});

test('review presentation preserves image ratios, accessible enlargement and motion controls without member API calls', () => {
  const source = read('components/LandingStories.tsx');
  assert.doesNotMatch(source, /fetch\(|supabase|localStorage|sessionStorage|setInterval|requestAnimationFrame|<form|<input|type="submit"/);
  assert.match(source, /current \? failed/);
  assert.match(source, /LANDING_REVIEWS\.map/); assert.match(source, /loading=\{index < 3 && !duplicate \? "eager" : "lazy"\}/);
  assert.match(source, /<h2 id=\{headingId\}>실제 리뷰<\/h2>/);
  assert.match(source, /object-fit: contain/); assert.match(source, /onCancel=/);
  assert.match(source, /trigger\.focus/); assert.match(source, /previousOverflow/);
  assert.match(source, /noopener,noreferrer/); assert.match(source, /만남을 보장하지 않아요/);
  assert.match(source, /prefers-reduced-motion: reduce/);
  assert.match(source, /aria-hidden=\{duplicate/);
  assert.match(source, /tabIndex=\{duplicate \? -1 : 0\}/);
  assert.match(source, /후기 자동 이동 일시정지/);
  assert.doesNotMatch(source, /autoFocus/);
});
