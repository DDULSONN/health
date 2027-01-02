/* eslint-disable @typescript-eslint/no-require-imports */
const assert=require('node:assert/strict'),path=require('node:path');
const {startPreview}=require('./preview-profile-writing.cjs');
const {chromium}=require('./test-browser-runtime.cjs');
const draft={version:1,userId:'fixture-member',savedAt:Date.now(),step:1,targets:{open:true,oneOnOne:true},fields:{nickname:'테스트',sex:'female',name:'미리보기',birthYear:'1996',heightCm:'165',job:'회사원',region:'서울',introText:'작성 중인 소개',strengthsText:'',preferredPartnerText:'',smoking:'non_smoker',workoutFrequency:'',trainingYears:'',instagramId:'',total3Lift:'',photoVisibility:'blur'}};
(async()=>{
 const {server,origin,output}=await startPreview(0, undefined, true);let browser,passed=0;
 try{
  browser=await chromium.launch({headless:true});
  for(const width of [320,390,1280])for(const scenario of ['guest','new','unverified','draft','existing','missing','error']){
   const context=await browser.newContext({viewport:{width,height:844}}),page=await context.newPage();page.setDefaultTimeout(10000);
   const errors=[],writes=[],listChoices=[];page.on('pageerror',e=>errors.push(e.message));
   if(scenario==='new'||scenario==='guest') await page.clock.setFixedTime(new Date('2026-12-26T12:00:00+09:00'));
   const items=Array.from({length:8},(_,i)=>({id:'fixture-'+i,display_nickname:'예시회원'+i,sex:'male',age:29,
    region:'서울',height_cm:178,job:'직장인',training_years:3,photo_visibility:'blur',image_urls:[],
    ideal_type:'대화가 잘 통하는 사람',strengths_text:'주말에 농구를 해요.',expires_at:'2026-12-28T03:00:00Z',created_at:'2026-12-25T12:00:00Z'}));
   if(scenario==='guest')await context.addInitScript(()=>{window.fixtureAuthMode='guest';});
   if(scenario==='draft')await context.addInitScript(d=>localStorage.setItem('gymtools:dating-onboarding-draft:v1:fixture-member',JSON.stringify(d)),draft);
   await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());assert.equal(url.origin,origin,'external request');
    if(url.pathname==='/api/dating/cards/queue-stats' && (scenario==='guest'||scenario==='new'))
     return route.fulfill({json:{male:{public_count:8,pending_count:0,slot_limit:45},female:{public_count:0,pending_count:0,slot_limit:45}}});
    if(req.method()!=='GET'){
     writes.push(url.pathname);assert.ok(['/api/analytics/onboarding','/api/analytics/payment-funnel'].includes(url.pathname),'no account/payment/refresh mutations');
     return route.fulfill({status:204});
    }
    if(url.pathname==='/api/dating/cards/list'){
     const sex=url.searchParams.get('sex');listChoices.push(sex);
     if(scenario==='guest')return route.fulfill({json:{
      items:items.map(item=>({...item,sex,ideal_type:null,strengths_text:null})),hasMore:false,previewOnly:true,
      audience:{status:'guest',viewerSex:null,targetSex:sex,source:'guest',canSwitchSex:true,requiresSexSelection:false}
     }});
     return route.fulfill({json:{items:scenario==='new'?items:[],hasMore:false,audience:{status:scenario==='missing'?'missing':'resolved',viewerSex:scenario==='missing'?null:'female',targetSex:scenario==='missing'?null:'male',source:'metadata',canSwitchSex:false,requiresSexSelection:scenario==='missing'}}});
    }
    if(url.pathname==='/api/mypage/summary')return route.fulfill({json:{profile:{nickname:'테스트',phone_verified:scenario!=='unverified'},isAdmin:false}});
    if(url.pathname==='/api/dating/cards/my')return scenario==='error'?route.fulfill({status:503,json:{error:'조회 실패'}}):route.fulfill({json:{items:scenario==='existing'?[{id:'fixture-open',status:'pending'}]:[]}});
    if(url.pathname==='/api/dating/1on1/write-status')return route.fulfill({json:{phoneVerified:scenario!=='unverified',canWrite:scenario!=='existing',writeStatus:'approved',activeRequestStatus:scenario==='existing'?'approved':null}});
    return route.continue();
   });
   const cardsUrl=origin+'/community/dating/cards?tab=open_cards';
   await page.goto(cardsUrl+(['guest','new'].includes(scenario)?'#preview-men':''));await page.waitForLoadState('networkidle');
   const picker=page.getByRole('group',{name:'오픈카드 보기 설정'});
   if(scenario==='guest'||scenario==='new'){
    assert.deepEqual(listChoices,[scenario==='guest'?'male':'female'],'only a guest can override the initial list');
    assert.equal(await picker.count(),scenario==='guest'?1:0);
    assert.equal(page.url(),cardsUrl,'consume preview without losing tab');
   }
   const start=page.getByRole('region',{name:'내 소개 시작하기',exact:true});
   if(['guest','new','unverified'].includes(scenario)){
    await start.waitFor();assert.equal(await start.count(),1);
    assert.equal(await start.getByRole('link').first().getAttribute('href'),scenario==='guest'?'/signup':'/onboarding/dating');
    assert.equal(await start.getByRole('link').first().innerText(),scenario==='guest'?'가입하고 내 소개 쓰기':scenario==='unverified'?'휴대폰 인증하기':'프로필 작성하기');
    assert.equal(await start.getByRole('link',{name:'이미 가입했어요'}).count(),scenario==='guest'?1:0);
   }else assert.equal(await start.count(),0);
   assert.equal(await page.getByRole('region',{name:'처음 카드 보기'}).count(),scenario==='missing'?1:0);
   assert.equal(await page.getByRole('region',{name:'작성 중인 프로필',exact:true}).count(),scenario==='draft'?1:0);
   if(scenario==='new'||scenario==='guest'){
    const banner=page.locator('a[href="/events/socks"]');
    assert.equal(await banner.count(),1);
    const y=async node=>(await node.boundingBox()).y;
    assert.ok(await y(page.getByText('예시회원1',{exact:true})) < await y(banner));
    assert.ok(await y(banner) < await y(page.getByText('예시회원2',{exact:true})));
    if(scenario==='guest') assert.equal(await page.locator('a[href="/dating/love-pass"]').count(),0);
    if(scenario==='new') assert.ok(await y(page.getByText('예시회원5',{exact:true})) < await y(page.getByText('인스타 소개 신청',{exact:true})));
   }
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await page.screenshot({path:path.join(output,`home-${scenario}-${width}.png`),fullPage:true});
   if(scenario==='guest'){
    const selected=async name=>assert.equal(await picker.getByRole('button',{name,exact:true}).getAttribute('aria-pressed'),'true');
    await selected('남자 카드');
    await page.goto(origin+'/signup');
    await page.goto(cardsUrl+'#preview-women');await page.waitForLoadState('networkidle');
    await selected('여자 카드');
    assert.deepEqual(listChoices,['male','female'],'new selection wins over the previous preview');
    await picker.getByRole('button',{name:'남자 카드',exact:true}).click();
    await page.waitForLoadState('networkidle');await selected('남자 카드');
    await page.reload();await page.waitForLoadState('networkidle');await selected('남자 카드');
    await start.getByRole('link',{name:'가입하고 내 소개 쓰기'}).click();await page.getByRole('heading',{name:'회원가입',exact:true}).waitFor();
    await page.getByText('사진과 연락처는 누가 보나요?',{exact:true}).click();
    assert.ok(await page.getByText(/두 분이 모두 수락한 뒤 유료 교환/).isVisible());
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:path.join(output,`privacy-${width}.png`),fullPage:true});
    assert.equal(await page.getByRole('checkbox').count(),3);
    assert.equal(await page.getByRole('checkbox',{name:'[선택] Meta 가입 전환 측정 동의',exact:true}).isChecked(),false);
    assert.equal(await page.getByRole('checkbox',{name:/이메일 광고성 정보 수신 동의/}).isChecked(),false);
    assert.equal(await page.getByRole('checkbox',{name:'[선택] 광고 효과 측정 동의',exact:true}).isChecked(),false);
    await page.goto(origin+'/community/dating/cards?tab=one_on_one');await page.waitForLoadState('networkidle');
    assert.equal(await page.getByRole('link',{name:'가입하고 내 소개 쓰기'}).count(),1);
    assert.equal(await page.getByRole('link',{name:'가입하고 내 소개 쓰기'}).getAttribute('href'),'/signup?target=one_on_one');
    const login=page.getByRole('link',{name:'이미 가입했어요'});assert.ok((await login.getAttribute('href')).includes(encodeURIComponent('/community/dating/cards?tab=one_on_one')));
    await page.goto(origin+'/community/dating/cards?tab=one_on_one&focus=incoming');await page.waitForLoadState('networkidle');
    assert.equal(await page.getByRole('link',{name:'가입하고 내 소개 쓰기'}).count(),0);
    assert.ok((await page.getByRole('link',{name:'로그인하기',exact:true}).getAttribute('href')).includes(encodeURIComponent('focus=incoming')));
   }
   if(['new','unverified','draft'].includes(scenario)){
    if(scenario==='draft'){
     await page.getByRole('button',{name:/^1대1매칭/}).click();await page.waitForLoadState('networkidle');
     assert.equal(await page.getByText('내 소개를 올리면 추천이 시작돼요',{exact:true}).count(),0);
     await page.getByRole('region',{name:'작성 중인 프로필',exact:true}).getByRole('link').click();
     await page.locator('[data-draft-resumed="1"]').waitFor();
     assert.equal(await page.locator('#onboarding-field-introText').inputValue(),draft.fields.introText);
    }else{
     await start.getByRole('link').first().click();
     if(scenario==='unverified'){
      await page.waitForFunction(()=>window.fixtureRedirect?.startsWith('/phone-verification?'));
      assert.equal(new URL(await page.evaluate(()=>window.fixtureRedirect),origin).searchParams.get('next'),'/onboarding/dating');
     }else await page.getByRole('heading',{name:'소개 프로필 작성'}).waitFor();
    }
   }
   await page.waitForLoadState('networkidle');assert.deepEqual(errors,[]);passed++;await context.close();
  }
  console.log(JSON.stringify({passed,productionRequests:0,screenshots:output}));
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1});
