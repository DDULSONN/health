/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path"), fs = require("node:fs"), vm = require("node:vm");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");
const src = read("lib/meta-registration-client.ts");
const compiled = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const host = "https://helchang.com", id = "cdef5678-1234-45a5-ad69-3281a4a54000";
async function run({origin=host, header="1", status=200, claim=200, event=id, broken=false}={}) {
  const pixel=[], calls=[], mod={};
  const window={ location:{ origin, href:origin+"/auth/callback?code=SECRET&email=member@example.invalid#session" } };
  class Image {
    set src(url) { pixel.push({url, ref:this.referrerPolicy}); }
  }
  vm.runInNewContext(compiled, {
    exports:mod,window,Image,
    fetch:async (url,opts) => {
      calls.push({url,opts});
      if (broken) throw Error("offline");
      return {status:claim,json:async()=>({eventId:event,token:"SECRET",email:"test@example.invalid"})};
    }
  });
  const result=mod.requestMetaRegistration(new Response("{}",{status,headers:{"X-Gym-Meta-Ready":header}}));
  assert.equal(result,undefined,"must not wait on optional measurement");
  await new Promise(resolve=>setImmediate(resolve));
  return {calls,pixel};
}
test("no signup choice, foreign host, or failed confirmation starts no tracking",async()=>{
  for(const opts of [{origin:"https://preview.helchang.com"},{origin:"http://helchang.com"},{status:401},{header:""},{header:"yes"}]){
    const r=await run(opts);assert.equal(r.calls.length,0);assert.equal(r.pixel.length,0);
  }
});
test("only a unique positive server claim can release one registration",async()=>{
  for(const opts of [{broken:true},{claim:204},{claim:401},{claim:500},{event:""},{event:"bad&email=secret"},{event:id+"#bad"}]){
    const r=await run(opts);assert.equal(r.calls.length,1);assert.equal(r.pixel.length,0);
  }
});
test("only an isolated image request with no referrer, user info, token, profile, pageview or current URL",async()=>{
  const {calls,pixel}=await run();assert.equal(calls.length,1);assert.equal(pixel.length,1);
  const {url,opts}=calls[0];assert.equal(url,"/api/signup/meta-registration");assert.equal(opts.method,"POST");
  assert.equal(opts.body,undefined);assert.equal(opts.referrerPolicy,"no-referrer");assert.equal(opts.redirect,"error");
  assert.equal(opts.credentials,"same-origin");assert.equal(opts.keepalive,true);assert.equal(opts.headers["X-Gym-Meta-Ready"],"1");
  const p=new URL(pixel[0].url);assert.equal(pixel[0].ref,"no-referrer");
  assert.equal(p.origin+p.pathname,"https://www.facebook.com/tr/");assert.equal(p.hash,"");
  assert.match(p.searchParams.get("id"),/^\d{10,20}$/);
  assert.deepEqual([...p.searchParams.keys()].sort(),["dl","eid","ev","id","noscript"]);
  assert.equal(p.searchParams.get("ev"),"CompleteRegistration");assert.equal(p.searchParams.get("eid"),id);
  assert.equal(p.searchParams.get("dl"),host+"/");assert.doesNotMatch(p.href,/SECRET|@|session|auth|signup|profile|fbclid/i);
});
test("only verified signup confirmation hooks this response, never login, profile or signup prepare",()=>{
  for(const file of ["app/signup/page.tsx","app/auth/callback/page.tsx"]) {
    const source=read(file), hook=".then(requestMetaRegistration)";
    assert.equal(source.split(hook).length,2);
    const prefix=source.slice(0,source.indexOf(hook)).split('fetch("/api/signup/email-marketing"').at(-1);
    assert.match(prefix,/JSON\.stringify\(\{ action: "record", token: (signupConsentToken|consentToken) \}\)/);
    assert.doesNotMatch(prefix,/action: "prepare"/);
  }
  for (const f of ["app/login/page.tsx","app/layout.tsx","lib/growth-analytics.ts"]) {
    assert.doesNotMatch(read(f),/requestMetaRegistration|facebook\.com\/tr\/|connect\.facebook\.net\/.*fbevents/i);
  }
});
