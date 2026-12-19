/* eslint-disable @typescript-eslint/no-require-imports */
const assert=require('node:assert/strict'),path=require('node:path');
module.exports=async({browser,mockPreview,origin,output})=>{
  let passed=0;
  const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
  for(const surface of ['home','mypage'])for(const width of [320,390,1280]){
    const context=await browser.newContext({viewport:{width,height:844}}),page=await context.newPage();page.setDefaultTimeout(10000);
    const own={id:id(1),user_id:id(101),name:'본인',sex:'female',age:29,status:'approved',region:'서울'};
    const card={id:id(2),user_id:id(102),name:'복구 후보',sex:'male',age:30,region:'서울',job:'회사원',intro_text:'검증 프로필',photo_signed_urls:[]};
    const hideId=id(700), olderHidden=Array.from({length:96},(_,i)=>({id:id(701+i),cardId:id(201+i),name:`숨긴 프로필 ${i+2}`}));
    let mode='empty',hidden=true,failRestore=true,hiddenReads=0;const mutations=[],errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await context.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin!==origin)throw Error('External traffic forbidden');
      if(!url.pathname.startsWith('/api/'))return route.continue();
      let body={ok:true,items:[],cards:[],applications:[],loggedIn:true};
      if(req.method()!=='GET'){
        mutations.push(url.pathname);
        if(url.pathname==='/api/dating/1on1/recommendations/impressions')return route.fulfill({json:{ok:true}});
        assert.equal(url.pathname,'/api/dating/1on1/candidate-hides');
        assert.deepEqual(req.postDataJSON(),{action:'restore',id:hideId});
        if(failRestore)return route.fulfill({status:503,json:{error:'잠시 후 다시 확인해 주세요.'}});
        hidden=false;mode='one';return route.fulfill({json:{ok:true}});
      }
      switch(url.pathname){
        case '/api/mypage/summary':body={profile:{email:'fixture@example.invalid',nickname:'검증회원',phone_verified:true,nickname_changed_count:0,nickname_change_credits:0,swipe_profile_visible:true},account:{is_banned:false},isAdmin:false,weekly_win_count:0,bodycheck_posts:[]};break;
        case '/api/dating/cards/queue-stats':body={male:{public_count:0,pending_count:0,slot_limit:45},female:{public_count:0,pending_count:0,slot_limit:45}};break;
        case '/api/dating/1on1/my':body={items:[own]};break;
        case '/api/dating/1on1/write-status':body={canWrite:false,phoneVerified:true,writeStatus:'approved',activeRequestStatus:'approved'};break;
        case '/api/dating/1on1/matches/my':body={items:[
          {id:id(51),source_card_id:own.id,role:'candidate',state:'source_selected',contact_exchange_status:'none',counterparty_card:{...card,name:'받은 요청 유지'},action_required:true},
          {id:id(52),source_card_id:own.id,role:'source',state:'mutual_accepted',contact_exchange_status:'approved',counterparty_card:{...card,name:'번호교환 유지'},counterparty_phone:'01000000000',contact_exchange_approved_at:new Date().toISOString()}
        ]};break;
        case '/api/dating/1on1/recommendations/my':{
          const count=mode==='empty'||mode==='no-hides'?0:mode==='one'?1:10;
          const hiddenIds=mode==='no-hides'||mode==='disabled'?[]:[...(hidden?[card.id]:[]),...olderHidden.map(row=>row.cardId)];
          body={items:[{source_card_id:own.id,source_card_status:'approved',hides_enabled:mode!=='disabled',hidden_candidate_ids:hiddenIds,impression_ticket:'local-receipt',
            recommendations:Array.from({length:count},(_,i)=>({...card,id:id(i+2),user_id:id(i+102),name:i?`후보 ${i}`:card.name})),admin_recommendations:[],favorite_candidates:[],
            refresh_limit:2,refresh_used_count:0,refresh_remaining:2,can_refresh:true,candidate_pool_count:count,
            recommendation_availability:count<10?{state:count?'limited':'empty',candidate_count:count,has_hidden_candidates:hiddenIds.length>0,has_request_history:true,has_favorites:false}:null}]};break;
        }
        case '/api/dating/1on1/candidate-hides':hiddenReads++;body={enabled:true,items:[...(hidden?[{id:hideId,name:card.name}]:[]),...olderHidden]
          .map(({id,name})=>({id,name,created_at:new Date().toISOString()}))};break;
        case '/api/dating/cards/viewer-sex':body={status:'resolved',viewerSex:'female',targetSex:'male',source:'one_on_one',canSwitchSex:false,requiresSexSelection:false};break;
        case '/api/dating/cards/my/swipe-status':body={outgoing_likes:[],incoming_likes:[],summary:{incoming_pending:0,outgoing_pending:0}};break;
        case '/api/dating/cards/write-enabled':body={enabled:true};break;
        case '/api/dating/apply-credits/status':body={creditsRemaining:5};break;
      }
      return route.fulfill({json:body});
    });
    try{
      await mockPreview(page, own.id);
      await page.goto(origin+(surface==='home'?'/community/dating/cards?tab=one_on_one':'/mypage?section=matching&matching=one_on_one'));
      await page.getByText('지금 새로 추천할 후보가 없어요.',{exact:true}).waitFor();
      await page.getByText('이미 요청했거나 거절·차단한 상대는 추천에서 제외해요.',{exact:true}).waitFor();
      await page.getByText('숨김을 해제하면 조건에 맞는 후보를 다시 추천받을 수 있어요.',{exact:true}).waitFor();
      assert.equal(await page.getByText(/지금 바로 보여줄 자동 추천 후보가 없어요/).count(),0,'no duplicate empty-pool explanation');
      assert.equal(hiddenReads,0,'no new background query for the hint');
      const availability=page.getByTestId('candidate-availability');
      const restoreEntry=availability.getByRole('button',{name:'숨긴 후보 보기',exact:true});
      await restoreEntry.waitFor();
      await availability.getByText('숨김을 해제해도 새로고침 횟수는 그대로예요.',{exact:true}).waitFor();
      assert.equal(await page.getByRole('button',{name:'숨긴 후보 보기',exact:true}).count(),1,'only one restore entry');
      assert.equal(await restoreEntry.getAttribute('aria-expanded'),'false');
      assert.ok((await restoreEntry.boundingBox()).height>=44,'mobile touch target');
      const unchanged=async()=>{
        await page.getByRole('button',{name:/다른 사람 더 보기 · 2회 남음/}).waitFor();
        const text=await page.locator('body').innerText();assert.ok(text.includes('01000000000'));assert.ok(text.includes('받은 요청 유지'));
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      };
      await unchanged();
      await page.getByText('지금 새로 추천할 후보가 없어요.',{exact:true}).scrollIntoViewIfNeeded();
      await page.screenshot({path:path.join(output,`availability-${surface}-${width}.png`)});
      await restoreEntry.click();
      const collapse=availability.getByRole('button',{name:'숨긴 후보 접기',exact:true});
      const panel=page.locator(`[id=${JSON.stringify(await collapse.getAttribute('aria-controls'))}]`);
      const restore=panel.getByText(card.name,{exact:true}).locator('..').getByRole('button',{name:'숨김 해제',exact:true});
      await restore.waitFor();
      assert.equal(await collapse.getAttribute('aria-expanded'),'true');
      assert.equal(hiddenReads,1);
      assert.equal(await panel.getByRole('button',{name:'숨김 해제',exact:true}).count(),20);
      await panel.getByRole('button',{name:'20명 더 보기'}).click();
      assert.equal(await panel.getByRole('button',{name:'숨김 해제',exact:true}).count(),40);
      assert.equal(mutations.filter(p=>p.endsWith('/candidate-hides')).length,0,'opening and paging never restore members');
      await restore.click();
      await page.getByRole('alert').filter({hasText:'잠시 후 다시 확인해 주세요.'}).waitFor();assert.equal(hidden,true);await unchanged();
      failRestore=false;await restore.click();
      await page.getByText('지금 추천 가능한 후보는 1명이에요.',{exact:true}).waitFor();
      assert.equal(hidden,false);await unchanged();
      assert.equal(await availability.getByRole('button',{name:'숨긴 후보 보기'}).count(),0,'a nonempty pool does not show the prominent restore action');
      await page.getByRole('button',{name:'숨긴 후보 보기',exact:true}).waitFor();
      assert.equal(await page.getByRole('button',{name:'숨긴 후보 보기'}).count(),1,'regular hide management is still available');
      mode='full';await page.reload();await page.getByRole('button',{name:'숨긴 후보 보기'}).waitFor();await unchanged();
      assert.equal(await page.getByText(/지금 추천 가능한 후보는/).count(),0);
      mode='no-hides';await page.reload();await availability.getByText('지금 새로 추천할 후보가 없어요.',{exact:true}).waitFor();
      assert.equal(await availability.getByRole('button',{name:'숨긴 후보 보기'}).count(),0,'empty pool without hidden rows does not suggest recovery');
      mode='disabled';await page.reload();await page.getByRole('button',{name:/다른 사람 더 보기 · 2회 남음/}).waitFor();
      assert.equal(await page.getByRole('button',{name:'숨긴 후보 보기'}).count(),0);
      assert.equal(mutations.filter(p=>p.endsWith('/candidate-hides')).length,2,'only the explicit failed attempt and successful retry were written');
      assert.ok(mutations.every(p=>p.endsWith('/candidate-hides')||p.endsWith('/impressions')),'no refresh, matching, payment or contact mutations');
      assert.deepEqual(errors,[]);passed++;console.log(JSON.stringify({surface,width,passed:true,hiddenReads,mutations}));
    }finally{await context.close();}
  }
  return passed;
};
