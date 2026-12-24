/* eslint-disable @typescript-eslint/no-require-imports */
// Real components and styles, synthetic campaign. Every request is intercepted; no live API or carrier.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const postcss = require('postcss');
const tailwind = require('@tailwindcss/postcss');
const webpack = require('webpack');
const { chromium } = require('./test-browser-runtime.cjs');

const root = path.resolve(__dirname, '..');
const fixture = name => path.join(__dirname, 'fixtures', name);
const origin = 'http://127.0.0.1';
const member = '/events/socks';
const admin = '/admin/events/socks';
const html = '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/app.js"></script></html>';

async function bundle(output) {
  await new Promise((resolve, reject) => {
    const compiler = webpack({
      mode: 'development', devtool: false,
      entry: fixture('year-end-socks-browser.tsx'),
      output: { path: output, filename: 'app.js' },
      resolve: { extensions: ['.tsx', '.ts', '.js'], alias: { '@': root, 'next/link': fixture('love-pass-link.tsx') } },
      module: { rules: [
        { test: /\.tsx?$/, exclude: /node_modules/, use: fixture('profile-ux-loader.cjs') },
        { test: /\.module\.css$/, use: fixture('landing-stories-css-loader.cjs') },
      ] },
    });
    compiler.run((error, stats) => compiler.close(closeError => {
      const failure = error || closeError || (stats.hasErrors() && new Error(stats.toString({ all: false, errors: true })));
      if (failure) reject(failure); else resolve();
    }));
  });
  const from = path.join(root, 'app/globals.css');
  const input = (await fs.readFile(from, 'utf8')).replace('@import "tailwindcss";',
    '@import "tailwindcss" source(none);\n@source "../components/events";\n@source "../components/admin/SocksEventAdmin.tsx";');
  const built = await postcss([tailwind({ base: root })]).process(input, { from });
  const styles = await fs.readFile(path.join(root, 'components/events/SocksEvent.module.css'), 'utf8');
  return {
    js: await fs.readFile(path.join(output, 'app.js')),
    css: built.css + '\n:root { --font-geist-sans: Arial; --font-geist-mono: monospace; }\n' + styles,
  };
}

const note = '다음에도 참여하고 싶어요!';
const address = { name: '테스트', phone: '01000000000', zip: '00000', address: '테스트시 예시로 0', detail: '예시동' };
const items = [
  { orderNo: 'GT26-001', tracking: '000000000001' },
  { orderNo: 'GT26-002', tracking: '000000000002' },
  { orderNo: 'GT26-003', tracking: '000000000003' },
];

async function check(browser, assets, output) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true,
    locale: 'ko-KR', serviceWorkers: 'block', acceptDownloads: true,
  });
  const errors = [], posts = [], confirmations = [];
  const state = { ok: true, phase: 'open', existing: true, entered: false, eligible: [], noteSent: false, winner: null };
  const panel = {
    ok: true, phase: 'closed', entries: 3, counts: { thanks: 2, first: 1, welcome: 1 },
    drawnAt: null, exportedAt: null, purgedAt: null, canDraw: true, canExport: false, canPurge: false,
    notes: [note], winners: [],
  };
  let guest = true;
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin) {
      const file = url.pathname;
      if (file === member || file === admin) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
      if (file === '/style.css') return route.fulfill({ contentType: 'text/css', body: assets.css });
      if (file === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: assets.js });
      if (file === '/favicon.ico') return route.fulfill({ status: 204 });
      if (file === '/api' + member || file === '/api' + admin) {
        if (request.method() === 'GET') {
          if (file === '/api' + member && guest) return route.fulfill({ status: 401, json: { ok: false } });
          return route.fulfill({ json: file === '/api' + member ? state : panel });
        }
        if (request.method() === 'POST') {
          const body = request.postDataJSON();
          posts.push({ file, body });
          if (file === '/api' + member && body.action === 'note') state.noteSent = true;
          if (body.action === 'export') {
            return route.fulfill({
              contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              body: Buffer.from('synthetic workbook response'),
            });
          }
          return route.fulfill({ json: { ok: true } });
        }
      }
    }
    errors.push('Unexpected request: ' + request.url());
    return route.abort();
  });

  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => errors.push(error.message));
  let accept = false;
  page.on('dialog', dialog => {
    confirmations.push(dialog.message());
    return accept ? dialog.accept() : dialog.dismiss();
  });
  const button = name => page.getByRole('button', { name, exact: true });
  const link = name => page.getByRole('link', { name });
  async function shot(name) {
    await page.evaluate(() => document.fonts.ready);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.equal(width, 390, name + ': no horizontal overflow');
    await page.screenshot({ path: path.join(output, name + '.png'), fullPage: true });
  }
  async function confirm(label, action, extra = {}) {
    const count = posts.length;
    const prompts = confirmations.length;
    accept = false;
    await button(label).click();
    assert.equal(confirmations.length, prompts + 1);
    assert.equal(posts.length, count, 'cancel must not post ' + action);
    accept = true;
    await button(label).click();
    await page.getByRole('status').filter({ hasText: /완료되었습니다|다운로드를 시작|발송 처리했습니다|파기했습니다/ }).waitFor();
    assert.equal(confirmations.length, prompts + 2);
    assert.equal(posts.length, count + 1);
    assert.deepEqual(posts[count], { file: '/api' + admin, body: { action, confirmed: true, ...extra } });
  }

  await page.goto(origin + member);
  const login = link('로그인하고 참여 확인하기');
  assert.equal(await login.getAttribute('href'), '/login?next=%2Fevents%2Fsocks');
  guest = false;
  const auto = page.getByRole('heading', { name: '자동 응모됐어요!' });
  const excluded = page.getByText('이번 이벤트의 추첨 대상이 아니에요.');
  const profile = link('프로필 등록하러 가기');
  const badge = page.getByText('추첨 대상', { exact: true });
  const submitNote = button('한마디 보내기');
  await page.reload();
  await excluded.waitFor();
  assert.equal(await profile.count(), 0, 'an ineligible existing account cannot join via onboarding');
  assert.equal(await page.locator('form').count(), 0);
  Object.assign(state, { phase: 'closed', existing: false });
  await page.reload();
  await excluded.waitFor();
  assert.equal(await profile.count(), 0, 'no late profile enrollment');
  Object.assign(state, { phase: 'open' });
  await page.reload();
  assert.equal(await profile.getAttribute('href'), '/onboarding/dating');
  assert.equal(await page.locator('form').count(), 0);
  Object.assign(state, { entered: true, eligible: ['welcome'] });
  await page.reload();
  await auto.waitFor();
  await page.getByRole('region', { name: '내 참여 정보' }).getByText('신규 회원 환영상').waitFor();
  assert.equal(await page.getByText('최대 80분께 한 켤레씩', { exact: true }).count(), 1);
  assert.equal(await page.locator('li').filter({ hasText: '신규 회원 환영상' }).getByText('50명', { exact: true }).count(), 1);
  assert.equal(await badge.count(), 1);
  await shot('01-welcome');
  Object.assign(state, { existing: true, eligible: ['thanks'] });
  await page.reload();
  await auto.waitFor();
  assert.equal(await badge.count(), 1);
  assert.equal(await link('1:1이 처음이라면 프로필 등록하기').getAttribute('href'), '/onboarding/dating?target=one_on_one');
  Object.assign(state, { eligible: ['thanks', 'first'] });
  await page.reload();
  await auto.waitFor();
  await page.getByText('기존 회원 감사상 · 첫 1:1 도전상').waitFor();
  assert.equal(await badge.count(), 2);
  assert.equal(await page.getByRole('button', { name: /응모/ }).count(), 0);
  assert.equal(await page.locator('input').count(), 0, 'no shipping fields before draw');
  await shot('01-entry');
  assert.deepEqual(posts, [], 'eligibility is automatic, with no enrollment POST');
  await page.locator('summary').click();
  await page.getByText(/당첨 확률에는 영향이 없어요/).waitFor();
  assert.equal(await page.locator('[name=note]').getAttribute('maxlength'), '160');
  await page.locator('[name=note]').fill('   ');
  assert.ok(await submitNote.isDisabled());
  await page.locator('[name=note]').fill(' ' + note + ' ');
  assert.ok((await submitNote.boundingBox()).height >= 44, 'mobile CTA includes CSS module styles');
  await shot('01-note');
  await submitNote.click();
  await page.getByRole('status').filter({ hasText: '한마디를 보냈어요' }).waitFor();
  assert.deepEqual(posts, [{ file: '/api' + member, body: { action: 'note', note } }]);
  assert.equal(await badge.count(), 2, 'a note does not change eligibility');
  assert.equal(await page.locator('[name=note]').count(), 0, 'one private note per account');
  assert.equal(await page.getByText(note).count(), 0, 'private message not shown to participants');
  Object.assign(state, { phase: 'closed', noteSent: false });
  await page.reload();
  await auto.waitFor();
  assert.equal(await page.locator('form').count(), 0, 'notes close at the event deadline');

  await page.goto(origin + admin);
  await button('당첨자 추첨').waitFor();
  assert.equal(await page.getByText('최대 50명 추첨', { exact: true }).count(), 1);
  await shot('02-draw');
  await page.locator('summary').click();
  await page.getByText(note).waitFor();
  Object.assign(panel, {
    phase: 'drawn', canDraw: false, drawnAt: '2027-01-02T01:00:00Z',
    winners: items.map(({ orderNo }, i) => ({ orderNo, track: ['first', 'thanks', 'welcome'][i], submitted: i > 0, tracking: null })),
  });
  await confirm('당첨자 추첨', 'draw');
  assert.equal(await button('당첨자 추첨').count(), 0);
  const exportLabel = '배송지 확정 및 엑셀 다운로드';
  assert.ok(await button(exportLabel).isDisabled(), 'do not export before all submissions or cutoff');
  const purgeLabel = '배송 완료 확인 및 파기';
  assert.ok(await button(purgeLabel).isDisabled());

  state.phase = 'drawn';
  state.winner = { ...panel.winners[0], address: null, editable: true };
  await page.goto(origin + member);
  const claim = button('배송지 저장하기');
  await claim.waitFor();
  await shot('03-claim');
  for (const [key, value] of Object.entries(address)) await page.locator('input[name=' + key + ']').fill(value);
  await claim.click();
  assert.equal(posts.length, 2, 'cannot claim without consent');
  await page.getByRole('checkbox').check();
  Object.assign(state.winner, { submitted: true, address });
  await claim.click();
  await button('배송지 확인 · 수정').click();
  assert.deepEqual(posts[2], { file: '/api' + member, body: { action: 'address', address, consent: true } });
  assert.equal(await page.locator('[name=zip]').inputValue(), address.zip);
  await button('수정 취소').click();

  panel.winners[0].submitted = panel.canExport = true;
  await page.goto(origin + admin);
  await button(exportLabel).waitFor();
  assert.equal(await page.getByText(address.address).count(), 0);
  panel.exportedAt = '2027-01-03T01:00:00Z';
  const download = page.waitForEvent('download');
  await confirm(exportLabel, 'export');
  assert.match((await download).suggestedFilename(), /\.xlsx$/);
  assert.equal(await (await download).failure(), null);
  Object.assign(state.winner, { editable: false, address: null });
  await page.goto(origin + member);
  await page.getByText(/배송지가 접수됐어요/).waitFor();
  assert.equal(await page.locator('input').count(), 0);
  assert.equal(await button('배송지 확인 · 수정').count(), 0);

  await page.goto(origin + admin);
  const tracking = page.getByRole('textbox', { name: /주문번호/ });
  const ship = '발송 확정 및 알림 보내기';
  const rows = items.map(({ orderNo, tracking }) => orderNo + '\t' + tracking);
  await tracking.fill(rows[0] + '\n' + rows[0]);
  await page.getByRole('alert').getByText(/주문번호가 중복/).waitFor();
  assert.ok(await button(ship).isDisabled());
  await tracking.fill(rows[0]);
  await page.getByText(/미입력 주문번호: GT26-002, GT26-003/).waitFor();
  await shot('04-shipping');
  await tracking.fill('주문번호\t운송장번호\r\n' + rows.join('\r\n'));
  panel.winners.forEach((winner, i) => { winner.tracking = items[i].tracking; });
  panel.canExport = false;
  panel.canPurge = true;
  await confirm(ship, 'ship', { items });
  assert.equal(await tracking.count(), 0);

  state.winner.tracking = items[0].tracking;
  await page.goto(origin + member);
  const href = new URL(await link(/배송 조회/).getAttribute('href'));
  assert.equal(href.hostname, 'www.hanjin.com');
  assert.equal(href.searchParams.get('wblnumText2'), items[0].tracking);
  await shot('05-tracking');

  await page.goto(origin + admin);
  await button(purgeLabel).waitFor();
  Object.assign(panel, { phase: 'ended', canPurge: false, notes: [], purgedAt: '2027-01-12T01:00:00Z' });
  panel.winners.forEach(winner => { winner.tracking = null; });
  await confirm(purgeLabel, 'purge');
  await page.getByText('파기 완료', { exact: true }).waitFor();
  assert.equal(await page.locator('textarea, summary').count(), 0);
  assert.equal(await page.getByText(note).count(), 0);
  assert.equal(posts.length, 6);
  assert.deepEqual(errors, []);
  await context.close();
}

async function main() {
  const output = await fs.mkdtemp(path.join(os.tmpdir(), 'gymtools-socks-mobile-'));
  const assets = await bundle(output);
  const browser = await chromium.launch({ headless: true }).catch(error => {
    // Use the installed browser on Windows rather than downloading a missing Playwright build.
    if (process.platform !== 'win32' || process.env.TEST_BROWSER || process.env.TEST_BROWSER_CHANNEL ||
        !error.message.includes("Executable doesn't exist")) throw error;
    process.env.TEST_BROWSER_CHANNEL = 'msedge';
    return chromium.launch({ headless: true });
  });
  try {
    await check(browser, assets, output);
    console.log(JSON.stringify({ ok: true, width: 390, screenshots: output, productionWrites: 0 }));
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
