/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('./test-browser-runtime.cjs');
const { startPreview } = require('./preview-profile-writing.cjs');

const partial = '11111111-1111-4111-8111-111111111111';
const blurred = '22222222-2222-4222-8222-222222222222';
const photo = name => '/i/signed/dating-card-photos/' + name;
const failed = photo('missing.jpeg'), good = photo('valid.png'), blur = photo('blur.jpg'), forbidden = photo('raw-must-not-be-requested.jpg');
const fixturePng = fs.readFileSync(path.join(__dirname,'../public/icon-192x192.png'));
const card = { id: partial, nickname: '실제 공개 카드 검증', gender: 'M', age: 29, region: '서울', height_cm: 180,
  thumbUrl: failed, photo_visibility: 'public', image_urls: [failed,good],
  expires_at: '2099-01-01T00:00:00.000Z', display_mode: 'instant_public' };
const blurCard = { ...card, id: blurred, nickname: '블러 공개 카드 검증', thumbUrl: blur,
  photo_visibility:'blur', image_urls:[blur,forbidden] };
const audience = { status:'resolved', viewerSex:'female', targetSex:'male', canSwitchSex:false, requiresSexSelection:false };

async function main(){
  const { origin, server } = await startPreview(0,'open-card-image-browser.tsx');
  let browser;
  try {
    browser = await chromium.launch({headless:true});
    for(const [url, expected, visible, minimumUnavailable] of [
      ['/community/dating/cards?tab=open_cards','실제 공개 카드 검증',true,2],
      ['/dating/paid/'+partial,'실제 공개 카드 검증',true,1],
      ['/dating/paid/'+partial+'/apply','오픈카드 지원하기',true,0],
      ['/dating/paid/'+blurred+'/apply','오픈카드 지원하기',false,1],
    ]) {
      const context=await browser.newContext({viewport:{width:390,height:844}});
      const page=await context.newPage();page.setDefaultTimeout(20000);
      const requests=[],bad=[];
      page.on('pageerror',err=>bad.push(err.message));
      await context.route('**/*',async route=>{
        const req=route.request(),u=new URL(req.url());
        if(u.origin!==origin){bad.push('Non-fixture network');return route.abort();}
        assert.equal(req.method(),'GET');
        if(u.pathname===good){requests.push(good);return route.fulfill({contentType:'image/png',body:fixturePng});}
        if(u.pathname===failed||u.pathname===blur){requests.push(u.pathname);return route.fulfill({status:404,contentType:'text/plain',body:'missing'});}
        if(u.pathname.startsWith('/i/')){bad.push(u.pathname);return route.abort();}
        if(u.pathname==='/api/dating/paid/list')return route.fulfill({json:{items:[card,blurCard]}});
        if(u.pathname==='/api/dating/cards/list')return route.fulfill({json:{items:[],hasMore:false,audience}});
        if(u.pathname==='/api/dating/paid/'+partial)return route.fulfill({json:{card}});
        if(u.pathname==='/api/dating/paid/'+blurred)return route.fulfill({json:{card:blurCard}});
        return route.continue();
      });
      try {
        await page.goto(origin+url);
        await page.getByText(expected,{exact:true}).first().waitFor();
        if(visible){
          const img=page.locator(`img[data-open-card-photo][src="${good}"]`);
          await img.scrollIntoViewIfNeeded();
          await img.waitFor({state:'visible'});
          assert.ok(await img.evaluate(el=>el.complete&&el.naturalWidth>0),'successful sibling/alternate remains viewable');
        }
        if (minimumUnavailable) await page.locator('[data-open-card-photo-unavailable]').nth(minimumUnavailable-1).waitFor({state:'attached'});
        assert.equal(await page.locator(`img[data-open-card-photo][src="${failed}"], img[data-open-card-photo][src="${blur}"]`).count(),0);
        assert.equal(requests.filter(p=>p===good).length,visible?1:0);
        assert.equal(requests.filter(p=>p===failed).length,url.includes(blurred)?0:1);
        assert.equal(requests.filter(p=>p===blur).length,url.includes(blurred)||url.includes('tab=open_cards')?1:0);
        assert.deepEqual(bad,[]);
        if(url.includes('/apply'))await page.getByRole('button',{name:'지원하기',exact:true}).waitFor();
      } finally { await context.close(); }
    }
    console.log(JSON.stringify({engine:process.env.TEST_BROWSER||'chromium',cases:4,productionRequests:0,mutations:0}));
  } finally {if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
