/* eslint-disable @typescript-eslint/no-require-imports */
// In-memory route tests only: no real DB, mail, payment or network.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const compile=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function load(file,deps={},clock=Date){const exports={};vm.runInNewContext(compile(read(file)),{exports,module:{exports},require:n=>{assert.ok(deps[n],n);return deps[n];},crypto:require('node:crypto').webcrypto,URL,Date:clock,console:{log(){},error(){}}});return exports;}
function initializer(file,name){const tree=ts.createSourceFile(file,read(file),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let found;const visit=n=>{if(ts.isVariableDeclaration(n)&&n.name.getText(tree)===name)found=n.initializer.getText(tree);ts.forEachChild(n,visit);};visit(tree);assert.ok(found,name);return found;}
const future=()=>new Date(Date.now()+3600000).toISOString();
const valid={id:'paid',gender:'F',age:30,height_cm:165,training_years:2,instagram_id:'fixture_member',photo_visibility:'public',display_mode:'instant_public',photo_paths:['cards/owner/raw/a.jpg','cards/owner/raw/b.jpg']};
const next={'next/server':{NextResponse:{json:(body,options={})=>({status:options.status||200,headers:options.headers||{},body})}}};
function fixture(options={}){
 const writes=[],calls=[],signed=[],sent=[];
 const user=options.signedOut?null:{id:options.actor||'owner'};
 const tables={profiles:[{user_id:'owner',nickname:'Fixture owner',phone_verified:true,is_banned:!!options.banned},{user_id:'reader',nickname:'Fixture reader',phone_verified:true,is_banned:false}],dating_cards:options.source===false?[]:[{id:'open',owner_user_id:'owner',status:'pending'}],dating_paid_cards:[{id:'paid',user_id:'owner',gender:'F',status:'approved',display_mode:'instant_public',photo_visibility:'public',photo_paths:options.photos?valid.photo_paths:[],expires_at:future(),...options.card}]};
 if(options.missingOwner)tables.profiles=tables.profiles.filter(p=>p.user_id!=='owner');
 const admin={from(table){
   calls.push(table);
   let rows=[...(tables[table]||[])],op='read',patch,columns='';
   const q={
     select(fields){columns=fields;return q;},
     eq(k,v){rows=rows.filter(x=>x[k]===v);return q;},
     in(k,v){rows=rows.filter(x=>v.includes(x[k]));return q;},
     gt(k,v){rows=rows.filter(x=>x[k]>v);return q;},
     limit(n){rows=rows.slice(0,n);return q;},
     update(p){op='update';patch=p;return q;},
     insert(p){op='insert';patch=p;return q;},
     result(single){
       if(table===options.failedTable||(table==='profiles'&&options.ownerReadError&&rows.some(r=>r.user_id==='owner')))return {data:null,error:{code:'XX000'}};
       if(table==='dating_paid_cards'&&options.missingColumns?.some(key=>columns.split(',').includes(key)||Object.hasOwn(patch??{},key))){
         return {data:null,error:{code:op==='read'?'42703':'PGRST204'}};
       }
       if(op!=='read'){
         writes.push({table,op,patch});
         if(op==='insert')rows=[{id:'new',...patch}];else rows.forEach(r=>Object.assign(r,patch));
       }
       return {data:single?(rows[0]||null):rows,error:null};
     },
     async single(){return q.result(true);},
     async maybeSingle(){return q.result(true);},
     then(r){return Promise.resolve(q.result(false)).then(r);},
   };
   return q;
 }};
 const supabase={...admin,auth:{getUser:async()=>({data:{user}})}};
 const deps={...next,'@/lib/supabase/request':{getRequestAuthContext:async()=>({user})},'@/lib/supabase/server':{createAdminClient:()=>admin,createClient:async()=>supabase},'@/lib/request-origin':{ensureAllowedMutationOrigin:()=>options.badOrigin?next['next/server'].NextResponse.json({}, {status:403}):null},'@/lib/user-ban-guard':load('lib/user-ban-guard.ts',next),'@/lib/dating-blur-thumb':{ensureBlurThumbFromRaw:async()=>{signed.push('blur');return 'cards/owner/blur/a.webp';}},'@/lib/images':{extractStorageObjectPathFromBuckets:()=>null,buildPublicLiteImageUrl:()=>'',buildSignedImageUrl:(_b,p)=>{signed.push(p);return '/signed/blur';},buildSignedImageUrlAllowRaw:(_b,p)=>{signed.push(p);return '/signed/raw';}},'@/lib/admin':{isAllowedAdminUser:()=>false},'@/lib/dating-viewer-sex':{normalizeDatingSex:s=>s,resolveDatingViewerSex:async()=>({status:'resolved',targetSex:'female'})},'@/lib/dating-blocks':{getDatingBlockedUserIds:async()=>new Set(options.blocked?['owner']:[]),hasDatingBlockBetween:async()=>!!options.blocked},'@/lib/dating-contact-blocks':{filterDatingCardsByContactBlocks:async(_a,_u,rows)=>options.contactBlocked?[]:rows,hasDatingContactBlockBetween:async()=>!!options.contactBlocked},'@/lib/request-rate-limit':{extractClientIp:()=>'',checkRouteRateLimit:async()=>({allowed:true})},'@/lib/throttled-task':{shouldRunAtMostEvery:async()=>false},'@/lib/edge-kv':{kvGetString:async()=>null},'@/lib/expo-push':{sendExpoPushToUser:async()=>sent.push('push')},'@/lib/dating-swipe':{sendDatingEmailNotification:async()=>sent.push('email')}};
 deps['@/lib/images'].buildPaidDatingCardImageUrl=(id,photo,options)=>{
   assert.equal(id,'paid');assert.equal(options?.preview,true);signed.push(photo);
   return '/signed/raw?paidCardId='+id+'&photo='+encodeURIComponent(photo);
 };
 deps['@/lib/dating-christmas']=load('lib/dating-christmas.ts',{},class extends Date {
   static now(){return Date.parse(options.eventTime??'2026-12-24T12:00:00+09:00');}
 });
 return {deps,tables,writes,calls,signed,sent};
}
const request=(method,body)=>new Request('https://example.invalid/api/dating/paid/create',{method,body:JSON.stringify(body),headers:{'Content-Type':'application/json'}});
const create=(f,method,payload=valid)=>load('app/api/dating/paid/create/route.ts',f.deps)[method](request(method,payload));
for(const source of [true,false])test('active paid card remains editable with original source '+source,async()=>{const f=fixture({source}),before={...f.tables.dating_paid_cards[0]},result=await create(f,'PATCH');assert.equal(result.status,200);assert.equal(f.writes.length,1);assert.equal(f.calls.includes('dating_cards'),false);for(const field of ['status','expires_at','user_id'])assert.equal(f.tables.dating_paid_cards[0][field],before[field]);});
for(const method of ['POST','PATCH'])test(method+' unpaid instant request still requires original card',async()=>{const f=fixture({source:false,card:{status:'pending'}}),r=await create(f,method);assert.equal(r.body.code,'OPEN_CARD_REQUIRED');assert.equal(f.writes.length,0);});
for(const card of [{status:'expired'},{status:'rejected'},{expires_at:'2000-01-01T00:00:00Z'},{expires_at:null},{expires_at:'bad'},{user_id:'someone-else'}])test('editing rejects inactive, expired or unrelated card '+JSON.stringify(card),async()=>{const f=fixture({card,source:false}),r=await create(f,'PATCH');assert.ok(r.status>=400);assert.equal(f.writes.length,0);});
for(const options of [{signedOut:true},{badOrigin:true},{banned:true},{ownerReadError:true}])test('edit authentication/ban remains fail closed '+JSON.stringify(options),async()=>{const f=fixture(options),r=await create(f,'PATCH');assert.ok(r.status>=400);assert.equal(f.writes.length,0);});
for(const method of ['POST','PATCH']){
 for(const [field,values] of Object.entries({age:[17,18.8,100,'NaN','abc',true,[]],height_cm:[119,231,-1,999,'oops',{}],training_years:[-1,51,2.5,'Infinity',false]}))for(const value of values)test(method+' rejects invalid '+field+' '+JSON.stringify(value),async()=>{const f=fixture(),r=await create(f,method,{...valid,[field]:value});assert.equal(r.status,400);assert.equal(r.body.code,'VALIDATION_ERROR');assert.equal(f.writes.length,0);});
 for(const values of [{age:19,height_cm:120,training_years:0},{age:99,height_cm:230,training_years:50},{age:'30',height_cm:'165',training_years:'2'},{age:null,height_cm:null,training_years:null},{age:'',height_cm:' ',training_years:undefined}])test(method+' preserves valid/optional values '+JSON.stringify(values),async()=>{const f=fixture(),r=await create(f,method,{...valid,...values});assert.equal(r.status,200);assert.equal(f.writes.length,1);assert.equal(f.writes[0].table,'dating_paid_cards');});
}
const list=f=>load('app/api/dating/paid/list/route.ts',f.deps).GET(new Request('https://example.invalid/api/dating/paid/list?sex=female'));
const detail=f=>load('app/api/dating/paid/[id]/route.ts',f.deps).GET(new Request('https://example.invalid/api/dating/paid/paid'),{params:Promise.resolve({id:'paid'})});
const editCard=f=>load('app/api/dating/paid/create/route.ts',f.deps).GET(new Request('https://example.invalid/api/dating/paid/create?id=paid'));
const eventCard={christmas_plan_2026:'coffee'};
const eventEnd='2026-12-26T00:00:00+09:00';
test('Christmas: instant registration saves only the five choices on the pending paid card',async()=>{
  for(const plan of ['workout','coffee','dinner','undecided','date']){
    const f=fixture(),r=await create(f,'POST',{...valid,christmas_plan:plan});
    assert.equal(r.status,200);
    assert.equal(f.writes.length,1);
    const {table,patch}=f.writes[0];
    assert.equal(table,'dating_paid_cards');
    assert.equal(patch.status,'pending');
    assert.equal(patch.christmas_plan_2026,plan);
    assert.equal(patch.display_mode,'instant_public');
    assert.equal(f.sent.length,0);
  }
});
for(const method of ['POST','PATCH'])test('Christmas '+method+': no invalid, priority or out-of-window plan; missing schema never silently saves a selection',async()=>{
  for(const [options,payload,status] of [
    [{},{christmas_plan:'constructor'},400],
    [{},{christmas_plan:['coffee']},400],
    [{},{christmas_plan:'coffee',display_mode:'priority_24h'},400],
    [{eventTime:eventEnd},{christmas_plan:'coffee'},409],
    [{missingColumns:['christmas_plan_2026']},{christmas_plan:'dinner'},503],
  ]){
    const f=fixture(options),r=await create(f,method,{...valid,...payload});
    assert.equal(r.status,status);
    assert.equal(f.writes.length,0);
    if(status===503)assert.equal(r.body.code,'CHRISTMAS_UNAVAILABLE');
  }
  for(const options of [{eventTime:eventEnd},{missingColumns:['christmas_plan_2026']}]){
    const f=fixture(options),r=await create(f,method,{...valid,christmas_plan:null});
    assert.equal(r.status,200);
    assert.equal(f.writes.length,1);
  }
});
test('Christmas: owner can change and remove a plan; legacy edit preserves it; priority clears it', async()=>{
  const f=fixture({card:{...eventCard,intro_text:'기존 소개'},source:false});
  const row=f.tables.dating_paid_cards[0],expiry=row.expires_at;
  for(const [patch,expected] of [
    [{},'coffee'],[{christmas_plan:'dinner'},'dinner'],[{christmas_plan:null},null],
    [{christmas_plan:'workout'},'workout'],[{display_mode:'priority_24h'},null]
  ]){
    assert.equal((await create(f,'PATCH',{...valid,...patch})).status,200);
    assert.equal(row.christmas_plan_2026,expected);
    assert.equal(row.intro_text,'기존 소개');
    assert.equal(row.status,'approved');assert.equal(row.expires_at,expiry);
  }
});
for(const route of [list,detail,editCard])test('Christmas: '+route.name+' respects audience, event dates and migration fallback',async()=>{
  const cases=[
    [{card:eventCard,eventTime:'2026-12-23T00:00:00+09:00'},'instant_public','coffee',true],
    [{card:{christmas_plan_2026:null},eventTime:'2026-12-25T23:59:59+09:00'},'instant_public',null,true],
    [{card:{christmas_plan_2026:null},eventTime:'2026-12-22T23:59:59+09:00'},'instant_public',null],
    [{card:eventCard,eventTime:eventEnd},'instant_public',null],
    [{card:{christmas_plan_2026:'not-a-plan'}},'instant_public',null,true],
    [{card:{...eventCard,display_mode:'priority_24h'}},'priority_24h',null],
    [{missingColumns:['christmas_plan_2026']},'instant_public',null,true],
    [{missingColumns:['christmas_plan_2026','display_mode']},'priority_24h',null],
  ];
  if(route!==editCard)cases.push([{card:eventCard,signedOut:true},'instant_public',null]);
  for(const [options,mode,plan,framed=false] of cases){
    const f=fixture({actor:route===editCard?'owner':'reader',...options});
    for(const key of options.missingColumns??[])delete f.tables.dating_paid_cards[0][key];
    const response=await route(f);
    assert.equal(response.status,200);
    const card=response.body.card??response.body.items[0];
    assert.equal(card.display_mode,mode);
    if(route!==editCard)assert.equal(card.christmas_frame,framed);
    assert.equal(card.christmas_plan,plan);
    assert.equal('christmas_plan_2026' in card,false);
    assert.equal(f.writes.length,0);
  }
});
for(const options of [{banned:true},{missingOwner:true},{ownerReadError:true},{blocked:true},{contactBlocked:true}])test('paid visibility denies unsafe owner before photo signing '+JSON.stringify(options),async()=>{for(const route of [list,detail]){const f=fixture({...options,actor:'reader',photos:true}),r=await route(f);assert.ok(r.status>=400||r.body.items.length===0);assert.equal(f.signed.length,0);assert.equal(f.writes.length,0);}});
for(const route of [list,detail])test('normal public paid card requests both scoped photos: '+route.name,async()=>{const f=fixture({actor:'reader',photos:true}),r=await route(f);assert.equal(r.status,200);assert.deepEqual(f.signed,valid.photo_paths);const card=r.body.card??r.body.items[0];assert.equal(card.image_urls.length,2);assert.ok(card.image_urls.every(url=>url.includes('paidCardId=paid')));});
test('list profile read failure is explicit retryable error, not an empty success',async()=>{const r=await list(fixture({ownerReadError:true}));assert.equal(r.status,503);assert.equal(r.body.code,'OWNER_STATUS_UNAVAILABLE');});
const application={paid_card_id:'paid',age:30,height_cm:170,training_years:2,instagram_id:'reader',intro_text:'반갑습니다. 가상 지원서입니다.',consent:true,photo_paths:['paid-card-applications/reader/a.jpg','paid-card-applications/reader/b.jpg']};
const apply=f=>load('app/api/dating/paid/apply/route.ts',f.deps).POST(request('POST',application));
for(const options of [{banned:true},{missingOwner:true},{ownerReadError:true},{blocked:true},{contactBlocked:true},{card:{expires_at:'bad'}},{card:{status:'expired'}}])test('paid application refuses unavailable owner without insert or notification '+JSON.stringify(options),async()=>{const f=fixture({...options,actor:'reader'}),r=await apply(f);assert.ok(r.status>=400);assert.equal(f.writes.length,0);assert.equal(f.sent.length,0);});
test('normal paid application and both notifications remain functional',async()=>{const f=fixture({actor:'reader'}),r=await apply(f);assert.equal(r.status,200);assert.deepEqual(f.writes.map(w=>w.table),['dating_paid_card_applications','notifications']);assert.equal(f.sent.length,2);});
const anchors=load('lib/mypage-matching-anchor.ts');
for(const [hash,filter] of Object.entries({'#paid-card-received':'received','#open-card-received':'received','#paid-card-applied':'applied','#open-card-applied':'applied','#one-on-one-status':'one_on_one','#dating-connections':'all'}))test('legacy link selects matching section and intended group: '+hash,()=>{const source=initializer('app/mypage/page.tsx','applyNavigationFromUrl'),state={};const ctx={...anchors,URLSearchParams,window:{location:{search:'',hash}},MY_PAGE_SECTION_TABS:new Set(['profile','matching','settings','admin']),MY_PAGE_MATCHING_FILTERS:new Set(['all','received','applied','one_on_one','quick']),MY_PAGE_CERT_TABS:new Set(['my_cert','request_status','admin_review']),setPageSectionTab:v=>state.section=v,setMatchingFilter:v=>state.filter=v,setActiveTab:v=>state.settings=v,setNavigationStateReady:()=>{},setPendingOpenCardAnchor:v=>state.anchor=v};vm.runInNewContext(compile('('+source+')();'),ctx);assert.equal(state.section,'matching');assert.equal(state.filter,filter);assert.equal(state.anchor?.id??null,hash==='#open-card-received'?'open-card-received':null);
 ctx.window.location.search='?section=settings&settings=request_status&match=applied';vm.runInNewContext(compile('('+source+')();'),ctx);assert.equal(state.section,'settings');assert.equal(state.settings,'request_status');assert.equal(state.filter,'applied');});
test('unknown anchors cannot select another tab',()=>{for(const hash of ['','#unknown','#paid-card-received-evil'])assert.equal(anchors.getMypageMatchingAnchorFilter(hash),null);});
test('deferred open-card scroll targets allow only the two direct entry links',()=>{
  assert.equal(anchors.getMypageOpenCardAnchor('#open-card-received')?.filter,'received');
  assert.equal(anchors.getMypageOpenCardAnchor('#my-open-card-status')?.filter,'all');
  for(const hash of ['', '#my-open-card-status-other', '#one-on-one-status', '#contact-care', '#paid-card-received'])assert.equal(anchors.getMypageOpenCardAnchor(hash),null);
});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
test('both quick-match registration links carry only a fixed entry tag', () => {
  const home = read('app/community/dating/cards/page.tsx');
  assert.equal(home.split('href="/dating/card/new?from=quick_match"').length - 1, 2);
});
for (const [search, edit, saved, expected] of [
  ['?from=quick_match', false, true, '/community/dating/cards?tab=quick_match'],
  ['?from=quick_match&next=https://invalid.example', false, true, '/community/dating/cards?tab=quick_match'],
  ['?from=quick_match', true, true, '/mypage'],
  ['', false, true, '/mypage'],
  ['?from=//invalid.example', false, true, '/mypage'],
  ['?from=quick_match', false, false, null],
]) test(`open-card return after save: ${search} edit=${edit} success=${saved}`, async () => {
  const f = formFixture(), visits = [];
  Object.assign(f.ctx, { isEditMode: edit, editId: edit ? 'open' : '', URLSearchParams,
    window: { location: { search } }, router: { push: path => visits.push(path) } });
  const submit = f.run();
  f.gate.resolve({ ok: saved, json: async () => ({ message: '완료' }) });
  await submit;
  assert.equal(f.calls(), 1);
  assert.deepEqual(visits, expected ? [expected] : []);
});
function formFixture(){let calls=0;const gate=deferred(),state={};const ctx={formStep:4,FORM_STEPS:[1,2,3,4],editLoading:false,writeSettingLoading:false,submissionInFlightRef:{current:false},photoPreparation:{isProcessing:()=>false},setError:v=>state.error=v,setFormStep:()=>{},validateStep:()=>'',writeEnabled:true,photos:[null,null],existingRawPaths:['raw/a','raw/b'],existingBlurPaths:['blur/a','blur/b'],existingBlurThumbPath:'blur/a',setSubmitting:v=>state.submitting=v,isEditMode:true,editId:'open',sex:'female',age:'30',region:'서울',heightCm:'165',job:'회사원',trainingYears:'2',idealType:'편한 대화',strengthsText:'배려',photoVisibility:'public',instagramId:'fixture',total3Lift:'',normalizeInstagramId:s=>s,fetch:async()=>{calls++;return gate.promise;},readErrorMessage:async()=> '저장 실패',router:{push:()=>{state.navigated=true;}},alert:()=>{},recordGrowthProfileCreated:()=>{}};const run=vm.runInNewContext(compile('const run='+initializer('app/community/dating/cards/new/page.tsx','submit')+';run;'),ctx);return {ctx,state,gate,run:()=>run({preventDefault(){}}),calls:()=>calls};}
test('early steps/loading never submit even through implicit Enter',async()=>{for(const override of [{formStep:1},{formStep:2},{formStep:3},{editLoading:true},{writeSettingLoading:true}]){const f=formFixture();Object.assign(f.ctx,override);await f.run();assert.equal(f.calls(),0);}});
test('final save locks synchronously, rejects duplicate clicks, unlocks after success',async()=>{const f=formFixture(),first=f.run();await f.run();assert.equal(f.calls(),1);assert.equal(f.ctx.submissionInFlightRef.current,true);f.gate.resolve({ok:true,json:async()=>({message:'완료'})});await first;assert.equal(f.state.navigated,true);assert.equal(f.ctx.submissionInFlightRef.current,false);assert.equal(f.state.submitting,false);});
test('failed final save unlocks for retry without navigating',async()=>{const f=formFixture(),first=f.run();f.gate.resolve({ok:false});await first;assert.equal(f.state.error,'저장 실패');assert.equal(f.state.navigated,undefined);assert.equal(f.ctx.submissionInFlightRef.current,false);await f.run();assert.equal(f.calls(),2);});
test('next and submit are distinct DOM buttons and in-flight step navigation is ignored',()=>{const s=read('app/community/dating/cards/new/page.tsx');assert.match(s,/<button key="next-step" type="button"/);assert.match(s,/<button key="submit-card" type="submit"/);let moved=false;const run=vm.runInNewContext(compile('const run='+initializer('app/community/dating/cards/new/page.tsx','moveToStep')+';run;'),{submissionInFlightRef:{current:true},setError:()=>{moved=true;}});run(1);assert.equal(moved,false);});
