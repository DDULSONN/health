/* eslint-disable @typescript-eslint/no-require-imports */
// Real shared basket/components -> real API/service -> isolated in-memory store.
const assert=require('node:assert/strict'),path=require('node:path');
const {id}=require('./fixtures/friend-recommendation-store.cjs');
async function runBasketChecks(server,browser){
  let cases=0;
  for(const width of [320,390,1280]){
    const context=await browser.newContext({viewport:{width,height:844}}),page=await context.newPage();
    const requests=[],errors=[];page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if(r.method()==='POST')requests.push({path:new URL(r.url()).pathname,body:r.postDataJSON()});});
    await context.route('**/*',r=>new URL(r.request().url()).origin===server.origin?r.continue():r.abort());
    await context.addInitScript(()=>{
      window.basketShares=[];window.basketCopies=[];
      Object.defineProperty(navigator,'share',{configurable:true,value:async payload=>window.basketShares.push(payload)});
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>window.basketCopies.push(value)}});
    });
    try{
      const sheet=()=>page.locator('dialog[open]');
      const close=()=>page.getByRole('button',{name:'친구 추천 닫기'}).click();
      const create=()=>sheet().getByRole('button',{name:'공유 링크 만들기',exact:true}).click();
      const ready=()=>page.getByRole('button',{name:'친구에게 보내기',exact:true}).waitFor();
      const basket=n=>page.getByRole('button',{name:`친구에게 추천할 담은 후보 ${n}명 보기`,exact:true});
      const card=name=>page.getByRole('article',{name,exact:true});
      async function add(name){await card(name).getByRole('button',{name:'추천에 담기',exact:true}).click();}
      await page.goto(server.origin+'/basket');await page.getByRole('article',{name:'추천회원',exact:true}).waitFor();
      assert.equal(await page.getByRole('button',{name:/담은 후보/}).count(),0);assert.equal(requests.length,0);cases++;
      await add('추천회원');await basket(1).waitFor();
      assert.equal(await card('추천회원').getByRole('button',{name:'추천에 담음',exact:true}).getAttribute('aria-pressed'),'true');
      assert.equal(await sheet().count(),0,'adding to tray keeps the user on the candidates page');
      await card('추천회원').getByRole('button',{name:'친구에게 추천',exact:true}).click();await sheet().waitFor();
      assert.equal(requests.length,0);await create();await ready();const firstKey=requests.at(-1).body.requestKey;
      assert.equal(requests.at(-1).body.items.length,1);await close();
      const rows=server.fixture.tables.dating_friend_shares.length;
      await basket(1).click();await sheet().waitFor();assert.equal(requests.length,1,'no hidden revalidation POST on opening the tray');
      await create();await ready();assert.equal(requests.at(-1).body.requestKey,firstKey);
      assert.equal(server.fixture.tables.dating_friend_shares.length,rows,'basket does not consume another link for the same selection');
      assert.equal(await sheet().getByRole('listitem').count(),1);assert.equal(await page.evaluate(()=>window.basketShares.length),0);
      await page.getByRole('button',{name:'친구에게 보내기',exact:true}).click();assert.equal(await page.evaluate(()=>window.basketShares.length),1);await close();cases++;
      await card('추천회원').getByRole('button',{name:'추천에 담음',exact:true}).click();
      assert.equal(await page.getByRole('button',{name:/담은 후보/}).count(),0,'pressed toggle removes only this candidate');
      await add('추천회원');await add('산책친구');await basket(2).waitFor();
      await card('산책친구').getByRole('button',{name:'친구에게 추천',exact:true}).click();
      assert.equal(await sheet().getByRole('listitem').count(),1,'direct share includes only the card, not the tray');
      assert.match(await sheet().getByRole('listitem').innerText(),/산책친구/);assert.equal(requests.length,2);await close();
      await page.getByRole('button',{name:'1:1 매칭',exact:true}).click();await basket(2).waitFor();
      await add('러닝친구');await basket(3).waitFor();
      assert.match(await basket(3).innerText(),/3\/3/);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      assert.ok((await basket(3).boundingBox()).height<=40,'small, inline entry point');
      await page.screenshot({path:path.join(server.output,`basket-button-${width}.png`),fullPage:true});cases++;
      await add('주말친구');
      await card('주말친구').getByText('최대 3명까지 담을 수 있어요. 한 명을 빼고 담아 주세요.').waitFor();
      assert.equal(await card('주말친구').getByRole('button',{name:'추천에 담기',exact:true}).getAttribute('aria-pressed'),'false');
      await basket(3).click();assert.equal(await sheet().getByRole('listitem').count(),3);
      assert.equal(await sheet().getByText('주말친구',{exact:true}).count(),0);assert.equal(requests.length,2);
      await create();await ready();await page.screenshot({path:path.join(server.output,`basket-sheet-${width}.png`),fullPage:true});
      assert.equal(requests.at(-1).body.items.length,3);assert.deepEqual(requests.at(-1).body.items.map(x=>x.kind),['open_card','open_card','one_on_one']);cases++;
      if(width===390){
        // The candidate changes privacy settings after the basket is prepared.
        const prefs=server.fixture.tables.dating_friend_share_preferences, previous=prefs.find(row=>row.user_id===id(5));
        const old=previous?{...previous}:null, off=previous??{user_id:id(5),enabled:false,revision:0};
        if(!previous)prefs.push(off);off.enabled=false;off.revision++;
        try{
          await sheet().getByLabel('친구에게 한마디').selectOption('hello');assert.equal(requests.length,3);
          await create();await sheet().getByText('지금 공유할 수 없는 후보를 빼고 다시 시도해 주세요.').waitFor();
          assert.equal(await sheet().getByRole('listitem').count(),3,'an unavailable candidate is not silently removed');
          const blocked=sheet().getByRole('listitem').filter({hasText:'산책친구'});
          assert.equal(await blocked.getByText('공유 불가',{exact:true}).count(),1);assert.equal(await sheet().getByText('공유 불가',{exact:true}).count(),1);
          await blocked.getByRole('button',{name:'산책친구 빼기',exact:true}).click();assert.equal(requests.length,4);
          await create();await ready();assert.deepEqual(requests.at(-1).body.items.map(x=>x.cardId),[id(12),id(24)]);cases++;
        }finally{if(old)Object.assign(off,old);else prefs.splice(prefs.indexOf(off),1);}
      }else{
        await sheet().getByRole('button',{name:'산책친구 빼기',exact:true}).click();assert.equal(requests.length,3);
      }
      await close();await basket(2).waitFor();
      await basket(2).click();await sheet().getByRole('button',{name:'추천회원 빼기',exact:true}).click();
      await sheet().getByRole('button',{name:'러닝친구 빼기',exact:true}).click();await sheet().getByText('담은 후보가 없어요.').waitFor();
      assert.equal(await sheet().getByRole('button',{name:'공유 링크 만들기'}).isDisabled(),true);
      assert.equal(await sheet().getByRole('button',{name:'링크 복사'}).isDisabled(),true);
      await close();assert.equal(await page.getByRole('button',{name:/담은 후보/}).count(),0);cases++;
      await add('러닝친구');await basket(1).waitFor();await page.reload();
      await page.getByRole('article',{name:'추천회원',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:/담은 후보/}).count(),0,'temporary basket is not persisted');
      assert.ok(requests.every(r=>r.path==='/api/dating/friend-shares'),'never writes matches/payments/contacts');
      assert.deepEqual(errors,[]);cases++;
    }finally{await context.close();}
  }
  console.log(JSON.stringify({basketCases:cases,productionWrites:0,externalSends:0}));
}
module.exports={runBasketChecks};
