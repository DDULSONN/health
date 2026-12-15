/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const path = require('node:path');

// Real 1:1 home component and browser history, only local profiles/photos.
module.exports = async function testPhotoBack(browser, fixture) {
  let cases = 0;
  const previous = fixture.origin + '/?mode=guest';
  const url = fixture.origin + '/community/dating/cards?tab=one_on_one&mode=photo-back';
  for (const width of [320, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 700 }, hasTouch: true });
    const problems = [];
    try {
      await context.route('**/*', route => {
        const request = route.request();
        if (new URL(request.url()).origin !== fixture.origin || request.method() !== 'GET') {
          problems.push('Unexpected request: ' + request.method() + ' ' + request.url());
          return route.abort();
        }
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      page.on('pageerror', error => problems.push(error.message));
      page.on('popup', () => problems.push('Photo opened in a new tab'));
      for (const [alt, method] of [
        ['두 번째 회원 후보 사진 1', 'back'],
        ['두 번째 회원 후보 사진 2', 'close'],
        ['매칭 상대 후보 사진', 'escape'],
        ['매칭 상대 추가 사진 2', 'backdrop'],
      ]) {
        await page.goto(previous);
        await page.goto(url);
        const photo = page.getByAltText(alt, { exact: true });
        await photo.waitFor();
        const article = page.getByRole('article').filter({ has: photo });
        await article.getByRole('button', { name: '소개 더보기', exact: true }).click();
        await photo.evaluate(image => image.scrollIntoView({ block: 'center', behavior: 'instant' }));
        const before = await page.evaluate(() => {
          history.replaceState({ fixture: 'keep', __NA: true, tree: ['same-route'] }, '', location.href);
          return { y: scrollY, state: history.state, overflow: document.body.style.overflow };
        });
        assert.ok(before.y > 0, 'exercise non-zero scroll restoration');
        const src = await photo.getAttribute('src');
        await photo.tap();
        const dialog = page.getByRole('dialog', { name: alt, exact: true });
        await dialog.waitFor();
        assert.equal(context.pages().length, 1);
        assert.equal(page.url(), url);
        assert.equal(await dialog.getByAltText(alt, { exact: true }).getAttribute('src'), src);
        const previewState = await page.evaluate(() => history.state);
        assert.equal(previewState.fixture, 'keep');
        assert.doesNotMatch(JSON.stringify(previewState), /fixture-photo|preview-first|preview-second|매칭 상대|두 번째 회원/);
        const close = dialog.getByRole('button', { name: '사진 닫기', exact: true });
        await close.waitFor();
        if (method === 'back') {
          await page.screenshot({ path: path.join(fixture.output, 'photo-back-' + width + '.png') });
          await page.goBack();
        } else if (method === 'close') await close.tap();
        else if (method === 'escape') await page.keyboard.press('Escape');
        else await page.touchscreen.tap(4, 4);
        await dialog.waitFor({ state: 'hidden' });
        await page.waitForFunction(state => JSON.stringify(history.state) === JSON.stringify(state), before.state);
        assert.equal(page.url(), url, 'closing a preview must not leave the 1:1 page');
        assert.equal(await page.evaluate(() => document.body.style.overflow), before.overflow);
        assert.ok(Math.abs(await page.evaluate(() => scrollY) - before.y) <= 1, 'scroll position must not jump');
        await article.getByRole('button', { name: '소개 접기', exact: true }).waitFor();
        assert.equal(await photo.evaluate(image => image.closest('button') === document.activeElement), true, 'return focus to the thumbnail');
        assert.equal(await page.getByLabel('로컬 동작 기록').innerText(), '동작 없음');
        await page.goBack();
        assert.equal(page.url(), previous, 'no extra history entry after ' + method);
        assert.deepEqual(problems, []);
        cases++;
      }
    } finally {
      await context.close();
    }
  }
  return cases;
};
