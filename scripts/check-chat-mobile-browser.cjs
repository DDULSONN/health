/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { chromium } = require('./test-browser-runtime.cjs');
const { startPreview, roomId, sourceId } = require('./preview-chat-mobile.cjs');

test('actual chat page: mobile navigation, visible receipts, deep links and all inbox states', async () => {
  const preview = await startPreview();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const { origin, log } = preview;
    const makePage = async width => {
      const page = await browser.newPage({ viewport: { width, height: 760 } });
      await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      return page;
    };
    const waitRead = page => page.waitForResponse(response => new URL(response.url()).pathname === '/api/dating/chat/read' && response.ok());
    const waitPrivate = page => page.waitForResponse(response => new URL(response.url()).pathname === '/api/dating/1on1/private-chat/inbox');
    const noOverflow = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    const mobile = await makePage(390);
    await mobile.goto(`${origin}/chat`);
    const room = mobile.getByRole('button', { name: /가상상대/ });
    const pane = mobile.getByRole('region', { name: '선택한 대화' });
    await room.waitFor();
    await mobile.getByRole('link', { name: /별하나/ }).waitFor();
    assert.equal(await pane.isVisible(), false);
    assert.equal(await mobile.getByRole('textbox').count(), 0);
    assert.equal(log.reads.length, 0);
    assert.equal(log.requests.includes('/api/dating/chat/thread'), false);
    await mobile.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }));
    await room.click();
    await pane.getByText('열어야 보이는 가상 메시지', { exact: true }).waitFor();
    assert.equal(log.reads.length, 0);
    await Promise.all([waitRead(mobile), mobile.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    })]);
    await pane.getByText('열어야 보이는 가상 메시지', { exact: true }).waitFor();
    assert.equal(await room.isVisible(), false);
    assert.equal(await pane.isVisible(), true);
    assert.equal(await noOverflow(mobile), true);
    assert.deepEqual(log.reads, [roomId]);
    const receiveMessage = () => mobile.evaluate(threadId => {
      dispatchEvent(new CustomEvent('fixture-chat-incoming', { detail: {
        channel: `dating-chat-thread:${threadId}`,
        message: { id: 'fixture-live', thread_id: threadId, sender_id: 'fixture-peer', receiver_id: 'fixture-member',
          content: '실시간 테스트 메시지', is_read: false, created_at: '2026-12-13T02:00:00.000Z' },
      } }));
    }, roomId);
    await Promise.all([waitRead(mobile), receiveMessage()]);
    await pane.getByText('실시간 테스트 메시지', { exact: true }).waitFor();
    await receiveMessage();
    assert.equal(await pane.getByText('실시간 테스트 메시지', { exact: true }).count(), 1);
    await mobile.getByRole('button', { name: '대화 목록으로 돌아가기' }).click();
    await room.waitFor();
    assert.equal(await pane.isVisible(), false);
    const refresh = mobile.waitForResponse(response => new URL(response.url()).pathname === '/api/dating/chat/inbox');
    await mobile.evaluate(() => window.dispatchEvent(new Event('focus')));
    await refresh;
    assert.deepEqual(log.reads, [roomId, roomId]);
    await mobile.getByRole('button', { name: /새 연결 상대/ }).click();
    await pane.getByRole('heading', { name: '새 연결 상대' }).waitFor();
    assert.deepEqual(log.reads, [roomId, roomId]);
    await mobile.close();

    const deepLink = await makePage(320);
    await deepLink.goto(`${origin}/chat?source_kind=open&source_id=${sourceId}`);
    await deepLink.getByRole('region', { name: '선택한 대화' }).getByText('열어야 보이는 가상 메시지', { exact: true }).waitFor();
    assert.equal(await noOverflow(deepLink), true);
    await deepLink.getByRole('button', { name: '대화 목록으로 돌아가기' }).click();
    await deepLink.getByRole('button', { name: /가상상대/ }).waitFor();
    await deepLink.close();

    const desktop = await makePage(1240);
    const readsBeforeDesktop = log.reads.length;
    await desktop.goto(`${origin}/chat`);
    await desktop.getByText('채팅방이나 연결을 선택해 주세요.', { exact: true }).waitFor();
    assert.equal(log.reads.length, readsBeforeDesktop);
    const desktopRoom = desktop.getByRole('button', { name: /가상상대/ });
    await Promise.all([waitRead(desktop), desktopRoom.click()]);
    assert.equal(await desktopRoom.isVisible(), true);
    assert.equal(await desktop.getByRole('button', { name: '대화 목록으로 돌아가기' }).isVisible(), false);
    await desktop.close();

    const privateOnly = await makePage(390);
    await privateOnly.goto(`${origin}/chat?fixture=private`);
    assert.equal(await privateOnly.getByText('아직 대화가 없어요', { exact: true }).count(), 0);
    const privateLink = privateOnly.getByRole('link', { name: /별하나/ });
    await privateLink.waitFor();
    assert.equal(await privateLink.getAttribute('href'), '/chat/one-on-one/00000000-0000-4000-8000-000000000052');
    assert.equal(await privateOnly.getByText('아직 대화가 없어요', { exact: true }).count(), 0);
    assert.equal(await privateOnly.getByRole('region', { name: '선택한 대화' }).count(), 0);
    const privateRefresh = privateOnly.getByRole('button', { name: '1:1 대화 목록 새로고침' });
    const privateAlert = privateOnly.getByRole('alert').filter({ hasText: '1:1 대화 목록을 불러오지 못했어요.' });
    let refreshStatus = 503;
    await privateOnly.route(url => url.pathname === '/api/dating/1on1/private-chat/inbox', route =>
      route.fulfill({ status: refreshStatus, json: { error: '테스트용 조회 오류' } }));
    await privateRefresh.click();
    await privateAlert.waitFor();
    assert.equal(await privateLink.isVisible(), true);
    refreshStatus = 401;
    await privateRefresh.click();
    await privateLink.waitFor({ state: 'detached' });
    assert.equal(await privateAlert.isVisible(), true);
    assert.equal(await privateOnly.getByRole('heading', { name: '아직 대화가 없어요' }).count(), 0);
    await privateOnly.close();

    const error = await makePage(390);
    await Promise.all([waitPrivate(error), error.goto(`${origin}/chat?fixture=private-error`)]);
    await error.getByRole('alert').filter({ hasText: '1:1 대화 목록을 불러오지 못했어요.' }).waitFor();
    assert.equal(await error.getByText('아직 대화가 없어요', { exact: true }).count(), 0);
    await error.close();

    const empty = await makePage(390);
    await empty.goto(`${origin}/chat?fixture=empty`);
    const emptyHeading = empty.getByRole('heading', { name: '아직 대화가 없어요' });
    await emptyHeading.waitFor();
    assert.equal(await emptyHeading.count(), 1);
    assert.deepEqual(log.blocked, []);
    await empty.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => preview.server.close(resolve));
    fs.rmSync(preview.output, { recursive: true });
  }
});
