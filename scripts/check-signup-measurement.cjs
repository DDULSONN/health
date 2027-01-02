// Compiled app/ handlers with signed synthetic attempts and in-memory SQL only.
const path=require("node:path"),fs=require("node:fs"),assert=require("node:assert/strict");
const {createRequire}=require("node:module"),vm=require("node:vm"),crypto=require("node:crypto");
const test=require("node:test");
const root=path.resolve(__dirname,"..");
const req=createRequire(path.join(root,"package.json")),ts=req("typescript");
const {NextRequest,NextResponse}=req("next/server");
const host="https://helchang.com";
const endpoint=host+"/api/signup/email-marketing";
const secrets=()=>crypto.randomBytes(32).toString("hex");
const sources=new Map();
function model(options={}){
 const env={NODE_ENV:"production", VERCEL_ENV:"production", SUPABASE_SERVICE_ROLE_KEY:secrets(),
   NEXT_PUBLIC_SUPABASE_URL:"http://127.0.0.1:54321", EMAIL_UNSUBSCRIBE_SECRET:secrets(), ...options.env};
 const state={jobs:[],saved:[],called:[],user:null,existing:false,mode:"",env};
 const mod={
   "node:crypto":crypto, "next/server":{NextResponse,after:job=>{if(state.mode==="noContext")throw Error("test");state.jobs.push(job)}},
   "@/lib/auth-confirmed":{isEmailConfirmed:u=>!!u.email_confirmed_at},
   "@/lib/supabase/server":{createAdminClient:()=>({
     from:()=>({upsert:async row=>{state.saved.push(row.consented);return {error:null}}}),
     rpc:async(name,args)=>{state.called.push({name,args});if(state.mode==="throw")throw Error("test");
       if(state.mode==="hang")return new Promise(()=>{});
       if(options.rpc)return options.rpc(name,args);
       return {data:"active",error:null};}
   })},
   "@/lib/supabase/request":{getRequestAuthContext:async()=>({user:state.user,authMode:"cookie"})},
   "@/lib/request-origin":{ensureAllowedMutationOrigin:()=>null},
   "@/lib/referral-code":{normalizeReferralCode:()=>"",isValidReferralCode:()=>false},
   "@/lib/referrals-server":{claimReferralRelationship:async()=>({ok:true})},
   "@/lib/safe-internal-path":{safeInternalPath:p=>p||"/"},
   "@supabase/ssr":{createServerClient:(_a,_b,{cookies})=>{
     let first=true;
     const confirm=async()=>{cookies.setAll([{name:"fixture-auth",value:"confirmed",options:{path:"/"}}]);return {error:null}};
     return {auth:{getUser:async()=>{const user=first&&!state.existing?null:state.user;first=false;return {data:{user},error:null}},
       exchangeCodeForSession:confirm,verifyOtp:confirm,setSession:confirm}};
   }},
 };
 function load(file) {
   if(!sources.has(file)) sources.set(file,ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText);
   const obj={};vm.runInNewContext(sources.get(file),{exports:obj,require:key=>{if(!(key in mod))throw Error(key);return mod[key]},
    process:{env},Buffer,URL,Request,Response,AbortSignal,console:{info(){},error(){},warn(){}},setTimeout,clearTimeout});
   return obj;
 }
 for(const p of ["signup-email-consent","signup-email-consent-server"])mod["@/lib/"+p]=load(path.join(root,"lib",p+".ts"));
 for(const p of ["signup-measurement","signup-measurement-server"])mod["@/lib/"+p]=load(path.join(root,"lib",p+".ts"));
 if(options.crash)mod["@/lib/signup-measurement-server"]={noteSignupChoice(){throw Error()},finishSignupMeasurement(){throw Error()}};
 mod["@/lib/meta-registration-server"]=load(path.join(root,"lib","meta-registration-server.ts"));
 const prepareRoute=load(path.join(root,"app/api/signup/email-marketing/route.ts")).POST;
 const callback=load(path.join(root,"app/auth/callback/complete/route.ts")).GET;
 const settings=load(path.join(root,"app/api/adkeke/signup-measurement/route.ts"));
 state.preference=async(choice)=>{
   const method=choice==="status"?"GET":"POST";
   const res=await settings[method](new NextRequest(host+"/api/adkeke/signup-measurement",{method,
     headers:{"x-signup-choice":choice,"x-account-user-id":state.user.id,origin:host}}));
   assert.equal(res.status,200);
   return (await res.json()).state;
 };
 const mail="test@example.invalid";
 async function post(body,headers) {
   const res=await prepareRoute(new NextRequest(endpoint,{method:"POST",headers:{"Content-Type":"application/json",origin:host,...headers},body:JSON.stringify(body)}));
   assert.equal(res.status,200);const json=await res.json();assert.equal(json.ok,true);return {json,cookie:res.headers.get("set-cookie")||""};
 }
 state.prepare=async(provider,checked,marketing,prev="")=>{
   const {json,cookie}=await post({action:"prepare",provider,email:provider==="email"?mail:"",consented:marketing},
      {cookie:prev,...(checked?{"x-gym-signup-measurement":"signup-v1"}:{})});
   const at=new Date().toISOString();
   state.user={id:crypto.randomUUID(),app_metadata:{provider},user_metadata:provider==="email"?{signup_email_consent_token:json.token}:{},
     email:mail,email_confirmed_at:at,created_at:at};
   assert.equal(typeof json.token,"string");
   return {token:json.token,cookie:cookie.split(";")[0],raw:cookie};
 };
 state.record=({token,cookie})=>post({action:"record",token},{cookie});
 state.callback=async({cookie,token},provider,type="")=>{
   const u=new URL("/auth/callback/complete",host);
   u.searchParams.set("next","/onboarding/dating?target=one_on_one");
   if(provider==="email"){u.searchParams.set("type","signup");u.searchParams.set("token_hash","fixture")}
   else{u.searchParams.set("code","fixture");u.searchParams.set("signup_consent",token)}
   if(type)u.searchParams.set("type",type);
   const res=await callback(new NextRequest(u,{headers:{cookie}}));
   assert.equal(res.status,307);assert.equal(res.headers.get("location"),host+"/onboarding/dating?target=one_on_one");
   if(!state.existing)assert.match(res.headers.get("set-cookie"),/fixture-auth=confirmed/);
 };
 state.guard=async(headers,mode="cookie",href=host+"/api/adkeke/signup-measurement")=>{
   mod["@/lib/supabase/request"].getRequestAuthContext=async()=>({user:state.user,authMode:mode});
   return settings.POST(new NextRequest(href,{method:"POST",headers:{origin:host,"x-account-user-id":state.user.id,"x-signup-choice":"withdraw",...headers}}));
 };
 return state;
}
test("preference changes require the displayed account, a same-origin cookie session and a withdrawal",async()=>{
 for(const [headers,mode,status] of [
   [{"x-account-user-id":crypto.randomUUID()},"cookie",409],
   [{origin:"https://example.invalid"},"cookie",403],
   [{"x-signup-choice":"accept"},"cookie",400],
   [{authorization:"test"},"cookie",403],
   [{},"bearer",401],
 ]){
   const s=model();await s.prepare("email",false,false);
   const r=await s.guard(headers,mode);
   assert.equal(r.status,status);assert.equal(s.called.length,0);
 }
});
for(const provider of ["email","google","apple"]){
 test(provider+" independent choices and callback retains login cookie and destination",async()=>{
   for(const marketing of [false,true])for(const check of [false,true]){
     const s=model();const a=await s.prepare(provider,check,marketing);
     assert.equal(!!a.cookie,check);
     if(check){assert.match(a.raw,/HttpOnly; SameSite=Lax/);assert(!a.raw.includes(a.token));assert(!a.raw.includes("@"))}
     await s.callback(a,provider);
     assert.deepEqual(s.saved,[marketing]);assert.equal(s.jobs.length,0); // Unmodified server-only return
     const client=model();const c=await client.prepare(provider,check,marketing);
     await client.record(c);assert.deepEqual(client.saved,[marketing]);assert.equal(client.jobs.length,Number(check));assert.equal(client.called.length,0);
     for(const job of client.jobs)await job();
     if(check){
       const call=client.called[0];assert.equal(call.name,"gym_signup_measure_claim_v1");
       assert.deepEqual(Object.keys(call.args).sort(),["issued_ms","member","receipt"]);assert.equal(call.args.member,client.user.id);
     }
   }
 });
 test(provider+" immediate or browser completion tolerates rejected, unavailable or unresponsive measurement",async()=>{
   for(const mode of ["throw","hang","noContext","crash"]){
     const s=model({crash:mode==="crash"});s.mode=mode;
     const a=await s.prepare(provider,true,false);
     await s.record(a);assert.deepEqual(s.saved,[false]);assert.equal(s.called.length,0);
     await s.record(a);assert.equal(s.called.length,0);
     if(mode==="throw"||mode==="hang"){assert.equal(s.jobs.length,2);for(const job of s.jobs){if(mode==="throw")await job();else void job();}
       assert.equal(s.called[0].args.receipt,s.called[1].args.receipt);}
     else assert.equal(s.jobs.length,0);
   }
 });
}
test("no cross-account, delayed or invalid callback opt-in",async()=>{
 for(const kind of ["old","late","unverified","provider","email","lost","tampered","other","repeat","existing","recovery"]){
   const s=model(),a=await s.prepare("email",true,false);
   if(kind==="old")s.user.created_at=new Date(Date.now()-7200000).toISOString();
   if(kind==="late")s.user.created_at=new Date(Date.now()+7200000).toISOString();
   if(kind==="unverified")s.user.email_confirmed_at=null;
   if(kind==="provider")s.user.app_metadata.provider="apple";
   if(kind==="email")s.user.email="other@example.invalid";
   if(kind==="lost")a.cookie="";
   if(kind==="tampered")a.cookie+="x";
   if(kind==="other")a.cookie=(await s.prepare("google",true,false)).cookie;
   if(kind==="repeat")a.cookie+="; "+a.cookie;
   if(kind==="existing"){s.existing=true;await s.callback(a,"email");}
   else if(kind==="recovery")await s.callback(a,"email","recovery");
   else await s.record(a);
   assert.equal(s.jobs.length,0,kind);
 }
});
test("previous selection clears on next unchecked attempt",async()=>{
 const s=model(),a=await s.prepare("apple",true,false),b=await s.prepare("apple",false,true,a.cookie);
 assert.match(b.raw,/Max-Age=0/);await s.record(b);assert.equal(s.jobs.length,0);
});
test("preview builds and missing signing material never issue a receipt",async()=>{
 for(const env of [{VERCEL_ENV:"preview"},{VERCEL_ENV:"development"},{SUPABASE_SERVICE_ROLE_KEY:""}]){
   const s=model({env}),a=await s.prepare("google",true,true);assert.equal(a.cookie,"");
   await s.record(a);assert.equal(s.jobs.length,0);assert.deepEqual(s.saved,[true]);
 }
});
test("email confirmed after two hours on same browser still counts once, 24h expiry and stale token skip safely",async()=>{
 for(const age of [2,25]){
   const s=model(),a=await s.prepare("email",true,false);
   const issued=Date.now()-age*3600000;
   const sign=(data,key)=>crypto.createHmac("sha256",key).update(data).digest("hex");
   const payload=JSON.parse(Buffer.from(a.token.split(".")[0],"base64url").toString());
   const raw=Buffer.from(JSON.stringify({...payload,issuedAt:issued})).toString("base64url");
   a.token=raw+"."+sign("signup-email-consent:"+raw,s.env.EMAIL_UNSUBSCRIBE_SECRET);
   const receipt=a.cookie.split("=")[1].split(".")[0];
   const originalCookie=a.cookie;
   a.cookie="__Host-gym-signup-v1="+receipt+"."+sign("gym-signup-measure-v1|"+receipt+"|"+a.token,s.env.SUPABASE_SERVICE_ROLE_KEY);
   s.user.created_at=new Date(issued+1000).toISOString();
   await s.record({...a,cookie:originalCookie});assert.equal(s.jobs.length,0);
   await s.record(a);assert.equal(s.jobs.length,age<24?1:0);
 }
});
test("signed browser returns through the API to a disposable database, including retries, profile and withdrawal",async t=>{
 const {PGlite}=req("@electric-sql/pglite");
 const db=new PGlite();
 t.after(()=>db.close());
 await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
 create table auth.users(id uuid primary key,created_at timestamptz,email_confirmed_at timestamptz,deleted_at timestamptz,is_anonymous boolean default false,banned_until timestamptz);
 create table public.profiles(user_id uuid primary key,role text default 'user',is_banned boolean default false);
 create table public.dating_cards(owner_user_id uuid,created_at timestamptz default now());
 create table public.dating_1on1_cards(user_id uuid,created_at timestamptz default now());`);
 await db.exec(fs.readFileSync(path.join(root,"supabase/sql/signup_measurement.sql"),"utf8"));
 await db.exec("update signup_measure_v1.window_start set opened=now()-interval '1 hour'");
 const totals=async(a,b)=>assert.deepEqual((await db.query("select opted_in::int as a,with_profile::int as b from public.gym_signup_measure_totals_v1()")).rows,[{a,b}]);
 await db.exec('set role authenticated');
 await assert.rejects(db.query("select public.gym_signup_measure_totals_v1()"),/permission denied/);
 await assert.rejects(db.query("select * from signup_measure_v1.choice"),/permission denied/);
 await db.exec('reset role');
 const rpc=async(name,args)=>{
   const isClaim=name==="gym_signup_measure_claim_v1";
   assert.ok(isClaim||name==="gym_signup_measure_pref_v1");
   const value=await db.query(isClaim?"select public.gym_signup_measure_claim_v1($1,$2,$3) as s":"select public.gym_signup_measure_pref_v1($1,$2) as s",
     isClaim?[args.member,args.receipt,args.issued_ms]:[args.member,args.decision]);
   return {data:value.rows[0].s,error:null};
 };
 for(const provider of ["email","google","apple"])for(const checked of [false,true]){
   const s=model({rpc}),a=await s.prepare(provider,checked,!checked);
   const key=s.user.id;
   await db.query("insert into auth.users(id,created_at,email_confirmed_at) values ($1,now(),now())",[key]);
   await db.query("insert into public.profiles(user_id) values ($1)",[key]);
   await s.record(a);await s.record(a);
   await totals(0,0);
   assert.equal(s.jobs.length,checked?2:0);
   await Promise.all(s.jobs.map(fn=>fn()));
   assert.equal(await s.preference("status"),checked?"active":"hidden");
   await totals(Number(checked),0);
   await db.query("insert into public.dating_cards(owner_user_id) values ($1)",[key]);
   await db.query("insert into public.dating_1on1_cards(user_id) values ($1)",[key]);
   await totals(Number(checked),Number(checked));
   if(checked){
     assert.equal(await s.preference("withdraw"),"withdrawn");
     await s.record(a);await s.jobs.at(-1)();
     assert.equal(await s.preference("status"),"hidden");
   }
   await totals(0,0);
   assert.equal((await db.query("select count(*)::int as n from public.dating_cards where owner_user_id=$1",[key])).rows[0].n,1);
 }
 const rpcMember=crypto.randomUUID(),receipt=crypto.randomUUID(),issued=Date.now()-2000;
 await db.query("insert into auth.users(id,created_at,email_confirmed_at) values ($1,now(),now())",[rpcMember]);
 await db.query("insert into public.profiles(user_id) values ($1)",[rpcMember]);
 await db.exec('set role service_role');
 const grant=async key=>(await db.query("select public.gym_signup_measure_claim_v1($1,$2,$3) ok",[rpcMember,key,issued])).rows[0].ok;
 assert.equal(await grant(receipt),true);
 assert.equal(await grant(receipt),false);
 await totals(1,0);
 await db.exec('reset role');
 await db.exec("update signup_measure_v1.choice set selected=now()-interval '9 days', confirmed=now()-interval '8 days'");
 await totals(0,0);
 await db.query("select public.gym_signup_measure_expire_v1()");
 assert.equal((await db.query("select count(*)::int n from signup_measure_v1.choice")).rows[0].n,0);
});
