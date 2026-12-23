/* eslint-disable @typescript-eslint/no-require-imports */
// Real offer + API code. No external requests, production accounts or payments.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const ts = require('typescript'), webpack = require('webpack');
const { chromium } = require('./test-browser-runtime.cjs');
const root = path.join(__dirname, '..');
const match = '00000000-0000-4000-8000-000000000002';
const other = '00000000-0000-4000-8000-000000000003';
const member = 'viewer';
const origin = 'https://fixture.invalid';

function fixture(rows, offer = null) {
  const db = {
    from(table) {
      let data = rows[table] ?? [];
      const filter = predicate => { data = data.filter(predicate); return query; };
      const query = {
        select: () => query, limit: () => query,
        eq: (key, v) => filter(row => row[key] === v),
        neq: (key, v) => filter(row => row[key] !== v),
        is: (key, v) => filter(row => row[key] === v),
        not: (key, _, v) => filter(row => row[key] !== v),
        abortSignal: () => ({ data }),
      };
      return query;
    },
  };
  const mocks = {
    'next/server': { NextResponse: { json: (value, init) => Response.json(value, init) } },
    '@/lib/supabase/request': { getRequestAuthContext: async () => ({ user: { id: member } }) },
    '@/lib/supabase/server': { createAdminClient: () => db },
    '@/lib/contact-intro-offer-server': { readContactIntroOffer: async () => offer },
    '@/lib/dating-private-contact-server': { privateContactEnabled: () => true },
  };
  function load(file) {
    const mod = { exports: {} };
    const code = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    new Function('require', 'exports', code)(id => mocks[id] ?? load(id.slice(2) + '.ts'), mod.exports);
    return mod.exports;
  }
  return load('app/api/dating/1on1/contact-intro-offer/route.ts').GET;
}
const manual = { user_id: member, used_at: null, revoked_at: null };
const claim = { user_id: member, match_id: other, used_at: null, status: 'approved' };
const url = origin + '/api/dating/1on1/contact-intro-offer?matchId=' + match;

test('only unused personal credit is offered; failures never promise free use or suppress other options', async () => {
  const read = async rows => (await fixture(rows)(new Request(url))).json();
  const unavailable = await read({ contact_care_manual_vouchers: [
    { ...manual, used_at: 'used' }, { ...manual, revoked_at: 'revoked' }, { ...manual, user_id: 'another' },
  ], contact_care_claims: [{ ...claim, match_id: match }, { ...claim, status: 'pending' }, { ...claim, used_at: 'used' }] });
  assert.equal(unavailable.voucher, null);
  assert.equal((await read({ contact_care_claims: [claim] })).voucher.held, true);
  const failed = await read({ get contact_care_manual_vouchers() { throw Error('unavailable'); } });
  assert.equal(failed.voucher.held, false);
  assert.equal(failed.instagramContactAvailable, true);
});

test('mobile offer: explicit voucher navigation, optional paid path, Instagram and Plus stay separate', async t => {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'gymtools-voucher-offer-'));
  await new Promise((resolve, reject) => {
    const compiler = webpack({ mode: 'development', devtool: false,
      entry: path.join(__dirname, 'fixtures/contact-intro-browser.tsx'),
      output: { path: output, filename: 'fixture.js' },
      resolve: { extensions: ['.tsx', '.ts', '.js'], alias: { '@': root, 'next/link': path.join(__dirname, 'fixtures/profile-ux-adapters.tsx') } },
      module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: path.join(__dirname, 'fixtures/profile-ux-loader.cjs') }] } });
    compiler.run((err, stats) => compiler.close(() => err || stats.hasErrors()
      ? reject(err || Error(stats.toString({ all: false, errors: true }))) : resolve()));
  });
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 900 } });
  page.setDefaultTimeout(5000);
  const requests = [];
  const get = fixture({ contact_care_manual_vouchers: [manual] });
  await page.route('**/*', async route => {
    const request = route.request(), target = new URL(request.url());
    if (target.origin !== origin || request.method() !== 'GET') return route.abort();
    if (target.pathname === '/') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script src="/fixture.js"></script>' });
    if (target.pathname === '/fixture.js') return route.fulfill({ path: path.join(output, 'fixture.js'), contentType: 'text/javascript; charset=utf-8' });
    requests.push(request.url());
    if (target.pathname !== '/api/dating/1on1/contact-intro-offer') return route.abort();
    const response = await get(new Request(request.url()));
    return route.fulfill({ status: response.status, json: await response.json() });
  });
  await page.goto(origin);
  const link = page.getByRole('link', { name: '교환권으로 번호 교환하기' });
  const paid = page.getByRole('button', { name: '연락처 교환하기', exact: true });
  const sent = page.getByLabel('전달한 요청');
  await link.waitFor().catch(async error => { t.diagnostic(await page.locator('body').innerText()); throw error; });
  assert.deepEqual(requests, [url]);
  assert.equal(await link.getAttribute('href'), '/mypage?section=matching&match=one_on_one&care=1&careMatch=' + match + '#contact-care');
  assert.equal(await paid.count(), 0);
  assert.equal(await page.locator('[data-first-purchase-guide]').count(), 0);
  await page.getByRole('button', { name: /교환권 대신 유료 결제 보기 · 18,000원/ }).click();
  await paid.waitFor();
  assert.equal(await sent.innerText(), '');
  await page.getByRole('button', { name: '결제 옵션 닫기' }).click();
  assert.equal(await paid.count(), 0);
  await page.getByLabel('내 번호 대신 인스타 공개').check();
  assert.equal(await link.count(), 0);
  await page.getByLabel('내 인스타그램 아이디').fill('fixture');
  await paid.click();
  assert.deepEqual(JSON.parse(await sent.innerText()), { matchId: match, payerContact: { mode: 'instagram', instagram: 'fixture' } });
  await page.getByLabel('다른 매칭').check();
  await link.waitFor();
  assert.equal(new URL(await link.getAttribute('href'), origin).searchParams.get('careMatch'), other);
  await page.getByLabel('기존 무료 혜택').check();
  await page.getByRole('button', { name: '무료로 번호교환' }).waitFor();
  assert.equal(await link.count(), 0);
});
