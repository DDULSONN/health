/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), ts = require('typescript');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const mod = { exports: {} };
new Function('exports', ts.transpileModule(read('lib/onboarding-user.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(mod.exports);
const { readOnboardingUser } = mod.exports;
const member = { id: 'fixture', user_metadata: { nickname: '한글' } };
const ok = { data: { user: member }, error: null };
const options = () => ({ signal: new AbortController().signal, timeoutMs: 30, retryDelayMs: 1 });
test('verified identity and metadata returned unchanged with one read', async () => {
  let reads = 0;
  assert.equal(await readOnboardingUser({ getUser: async () => { reads++; return ok; } }, options()), member);
  assert.equal(reads, 1);
});
for (const error of [{ status: 503 }, { status: 429 }, { status: 403 }, { name: 'AuthRetryableFetchError' }]) {
  test('transient failure is not a guest: ' + JSON.stringify(error), async () => {
    let reads = 0;
    await assert.rejects(readOnboardingUser({ getUser: async () => { reads++; return { data: { user: null }, error }; } }, options()));
    assert.equal(reads, 2);
  });
}
for (const error of [null, { name: 'AuthSessionMissingError' }, { code: 'session_not_found' }, { code: 'user_not_found' }, { status: 401 },
  ...['refresh_token_not_found','refresh_token_already_used','bad_jwt','user_banned'].map(code => ({ code, status: 400 }))]) {
  test('definitive guest is not retried: ' + JSON.stringify(error), async () => {
    let reads = 0;
    assert.equal(await readOnboardingUser({ getUser: async () => { reads++; return { data: { user: null }, error }; } }, options()), null);
    assert.equal(reads, 1);
  });
}
test('one read retry recovers after a thrown network error', async () => {
  let reads = 0;
  assert.equal(await readOnboardingUser({ getUser: async () => { if (++reads === 1) throw Error('offline'); return ok; } }, options()), member);
  assert.equal(reads, 2);
});
test('deleted identity is never accepted', async () => {
  assert.equal(await readOnboardingUser({ getUser: async () => ({ data: { user: { ...member, deleted_at: '2026-01-01' } } }) }, options()), null);
});
test('timeouts are bounded and do not resolve to guest', async () => {
  let reads = 0;
  await assert.rejects(readOnboardingUser({ getUser: () => { reads++; return new Promise(() => {}); } }, options()), /identity_timeout/);
  assert.equal(reads, 2);
});
test('unmount aborts a pending read and never retries it', async () => {
  const controller = new AbortController(); let reads = 0, resolve;
  const pending = readOnboardingUser({ getUser: () => { reads++; return new Promise(r => { resolve = r; }); } }, { ...options(), signal: controller.signal });
  await Promise.resolve(); controller.abort();
  await assert.rejects(pending, { name: 'AbortError' }); resolve(ok);
  assert.equal(reads, 1);
});
test('abort during retry delay prevents the second read', async () => {
  const controller = new AbortController(); let reads = 0;
  const pending = readOnboardingUser({ getUser: async () => { reads++; throw Error('offline'); } }, { ...options(), retryDelayMs: 100, signal: controller.signal });
  setTimeout(() => controller.abort(), 5);
  await assert.rejects(pending, { name: 'AbortError' }); assert.equal(reads, 1);
});
test('pre-aborted checks never read auth', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(readOnboardingUser({ getUser() { assert.fail('unexpected read'); } }, { signal: controller.signal }), { name: 'AbortError' });
});
test('OTP mutations, profile submission and upload handlers remain byte-identical', () => {
  // LF-normalized c22d36b handlers; works in shallow/no-Git deployment builds too.
  for (const [file, start, end, hash] of [
    ['app/phone-verification/page.tsx', '  const sendCode =', '\n  if (checking)', 'ebe190d836898a7caf65ea1eefed6adac07b8a8227f75ba423acc8f30c89769e'],
    // Reviewed against 5de79b94: step routing now merges lifestyle with intro for 1:1 only.
    // Validation, import, upload and submission handlers are unchanged.
    ['app/onboarding/dating/page.tsx', '  const importOpenCard =', '\n  if (checking)', '2ea99441042b6f2da1e21756be533d1d9b290c1112777fdf78eb7ce3aa614e2f'],
  ]) {
    const slice = source => { assert.ok(source.includes(start)); return source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start))); };
    // Only the separately tested post-success friend destination is new. The
    // submission, OTP, upload, completion conditions and payloads remain pinned.
    const source = read(file).replace('router.replace(friendReturnPath(new URLSearchParams(window.location.search).get("share_return")) ?? ONE_ON_ONE_CANDIDATES_HREF)', 'router.replace(ONE_ON_ONE_CANDIDATES_HREF)');
    assert.equal(createHash('sha256').update(slice(source)).digest('hex'), hash, file);
  }
});

test('signup safety UI changes preserve the exact email/OAuth auth request payloads', () => {
  // Signup handlers now intentionally add locks/storage safety. Pin the actual SDK
  // mutation arguments from f9a0327 instead of freezing the entire UI handler.
  const source = read('app/signup/page.tsx');
  const ast = ts.createSourceFile('page.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const expected = new Map([
    ['supabase.auth.signUp', 'df51e1506a3416be41a587df01cdcc7d56f4e8d86b66b679e8a15decd9cb3367'],
    ['supabase.auth.signInWithOAuth', 'cbc2b215646c586fccc03bfc6e065edc13eb03d3ca5a48f4cb75eab2dcb26c84'],
  ]);
  let checked = 0;
  const visit = node => {
    if (ts.isCallExpression(node) && expected.has(node.expression.getText(ast))) {
      // Optional exact /s/token return only; actual email/OAuth browser tests cover it.
      const args = node.arguments[0].getText(ast).replace('buildCanonicalCallbackUrl(signupNext,', 'buildCanonicalCallbackUrl(SIGNUP_NEXT,');
      assert.equal(createHash('sha256').update(args).digest('hex'), expected.get(node.expression.getText(ast)));
      checked++;
    }
    ts.forEachChild(node, visit);
  };
  visit(ast); assert.equal(checked, 2);
});
