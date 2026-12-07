/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const owner = "00000000-0000-4000-8000-000000000001";
const viewer = "00000000-0000-4000-8000-000000000002";
const paidId = "00000000-0000-4000-8000-000000000003";
const wrongId = "00000000-0000-4000-8000-000000000004";
const media = name => `cards/${owner}/${name}`;
const [first, second, stray, blur, lite] = ["raw/one.jpg", "raw/two.jpg", "raw/three.jpg", "blur/one.webp", "lite/one.webp"].map(media);

function setup({ shared = [first, second], openVisibility = "blur", openStatus = "pending", restricted = false, guest = false,
  blocked = false, contactBlocked = false, banned = false, paidOverrides = {}, liteAvailable = false, ownerMissing = false,
  rawMime = "image/jpeg", previewMime = "image/webp" } = {}) {
  const fetches = [], signs = [];
  const paidRow = { id: paidId, user_id: owner, nickname: "fixture", status: "approved", expires_at: "2099-01-01",
    gender: "F", display_mode: "instant_public", photo_visibility: "public", photo_paths: [first, second],
    blur_thumb_path: blur, instagram_id: null, ...paidOverrides };
  const open = { id: wrongId, owner_user_id: owner, status: openStatus, expires_at: "2099-01-01",
    sex: "female", photo_visibility: openVisibility, members_only: restricted, photo_paths: shared, blur_paths: [blur], blur_thumb_path: blur };
  const records = { dating_cards: [open], dating_paid_cards: [paidRow], profiles: ownerMissing ? [] : [{ user_id: owner, is_banned: banned, phone_verified: true }] };
  let requestUser = guest ? null : { id: viewer };
  const admin = { from(table) {
    let rows = [...(records[table] ?? [])];
    const chain = {
      select: () => chain,
      eq: (key,v) => { rows = rows.filter(r => r[key] === v); return chain; },
      gt: (key,v) => { rows = rows.filter(r => r[key] > v); return chain; },
      in: (key,v) => { rows = rows.filter(r => v.includes(r[key])); return chain; },
      or: () => chain,
      limit: n => { rows = rows.slice(0,n); return chain; },
      abortSignal: () => chain,
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      single: async () => ({ data: rows[0] ?? null, error: null }),
      then: (resolve, reject) => Promise.resolve({ data: rows, error: null }).then(resolve,reject),
    };
    return chain;
  }, storage: { from: bucket => ({ getPublicUrl: key => ({ data: { publicUrl: `https://fixture.invalid/public/${bucket}/${key}` } }) }) } };
  const mocks = {
    "next/server": { NextResponse: Response },
    "@/lib/supabase/request": { getRequestAuthContext: async () => ({ user: requestUser }) },
    "@/lib/supabase/server": { createAdminClient: () => admin, createClient: async () => ({ auth: { getUser: async () => ({ data: { user: requestUser } }) } }) },
    "@/lib/dating-blocks": { getDatingBlockedUserIds: async () => new Set(blocked ? [owner] : []), hasDatingBlockBetween: async () => blocked },
    "@/lib/dating-contact-blocks": { filterDatingCardsByContactBlocks: async (_a,_u,rows) => contactBlocked ? [] : rows, hasDatingContactBlockBetween: async () => contactBlocked },
    "@/lib/dating-viewer-sex": { normalizeDatingSex: v => v, resolveDatingViewerSex: async () => ({ status: "resolved", targetSex: "female" }) },
    "@/lib/dating-city-view": { hasCityViewCardAccess: async () => false },
    "@/lib/dating-more-view": { hasMoreViewAccess: async () => false, normalizeCardSex: v => v },
    "@/lib/admin": { isAllowedAdminUser: () => false },
    "@/lib/request-rate-limit": { checkRouteRateLimit: async () => ({ allowed:true }), extractClientIp: () => null },
    "@/lib/throttled-task": { shouldRunAtMostEvery: async () => false },
    "@/lib/edge-kv": { kvGetString: async () => null, kvSetString: async () => {} },
    "@/lib/dating-blur-thumb": { ensureBlurThumbFromRaw: async () => blur },
    "@/lib/signed-url-cache": { getCachedSignedUrlWithBucket: async ({ bucket, path: key }) => {
      signs.push([bucket,key]);
      if ((key.includes("/lite/") || key.includes("/thumb/")) && !liteAvailable) return { url:"" };
      return { url: `https://fixture.invalid/signed/${bucket}/${key}` };
    } },
    sharp: () => assert.fail("Unexpected optimizer"),
  };
  const upstream = async (url, { method }) => {
    assert.match(url, /^https:\/\/fixture\.invalid\/(?:signed|public)\//);
    fetches.push([method,url]);
    if(url.includes("/public/"))return new Response(null,{status:404});
    return new Response(method==="HEAD"?null:"fixture-image", {headers:{"Content-Type":url.endsWith(".jpg")?rawMime:previewMime}});
  };
  const loaded = new Map();
  function load(file) {
    if(loaded.has(file))return loaded.get(file);
    const out={};loaded.set(file,out);
    const { outputText } = ts.transpileModule(fs.readFileSync(path.join(root,file),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}});
    new Function("exports","require","fetch","console",outputText)(out,name=>{
      if(Object.hasOwn(mocks,name))return mocks[name];
      if(name.startsWith("@/lib/"))return load(name.slice(2)+".ts");
      assert.fail("Unexpected import: "+name);
    },upstream,{log(){},warn(){},error(){}});
    return out;
  }
  const host = "https://fixture.invalid";
  const proxy = load("app/i/[...slug]/route.ts");
  const generic = key => "/i/signed/dating-card-photos/"+key;
  const scoped = (key,id=paidId,preview=false) => generic(key)+"?paidCardId="+id+(preview?"&preview=1":"");
  return { signs,fetches,scoped,generic,paidRow,setViewer(v){requestUser=v;},
    list: () => load("app/api/dating/paid/list/route.ts").GET(new Request(host+"/api/dating/paid/list?sex=female")),
    detail: () => load("app/api/dating/paid/[id]/route.ts").GET(new Request(host+"/api/dating/paid/"+paidId),{params:Promise.resolve({id:paidId})}),
    photo(url,{method="GET", accept="image/jpeg,image/webp;q=0.9,*/*;q=0.8"}={}) {
      const req=new Request(new URL(url,host),{method,headers:{Accept:accept}});
      return proxy[method](req,{params:Promise.resolve({slug:new URL(req.url).pathname.split("/").slice(2)})});
    },
  };
}

test("actual paid list/detail deliver both photos even if the normal card uses the same originals in blur/pending", async () => {
  const f=setup();
  for(const url of [f.generic(first),f.generic(second)])assert.equal((await f.photo(url)).status,404);
  const list=await f.list(), detail=await f.detail();
  assert.equal(list.status,200);assert.equal(detail.status,200);
  const listUrls=(await list.json()).items[0].image_urls, detailUrls=(await detail.json()).card.image_urls;
  for(const urls of [listUrls,detailUrls]) {
    assert.equal(urls.length,2);
    for(const url of urls) {
      assert.equal(new URL(url,"https://fixture.invalid").searchParams.get("paidCardId"),paidId);
      const response=await f.photo(url,{accept:"image/jpeg,image/png,*/*"});
      assert.equal(response.status,200);
      assert.equal(response.headers.get("Content-Type"),"image/jpeg");
      assert.equal(response.headers.get("Cache-Control"),"private, no-store");
      assert.match(response.headers.get("Vary"),/Cookie/);
    }
  }
});

test("pending ordinary public card occludes only the shared slot on the old path; both paid photos recover", async () => {
  const f=setup({shared:[first],openVisibility:"public"});
  assert.equal((await f.photo(f.generic(first))).status,404);
  assert.equal((await f.photo(f.generic(second))).status,200);
  assert.equal((await f.photo(f.scoped(first))).status,200);
  assert.equal((await f.photo(f.scoped(second))).status,200);
});

test("scope is exact, current and cannot authorize a missing photo, other owner, wrong ID, old paid card or blur original", async () => {
  const f=setup();
  for(const url of [f.scoped(stray),f.scoped(first,wrongId),f.scoped(lite),f.scoped(first.replace(owner,viewer)),f.scoped(first,"bad-id")]){
    assert.equal((await f.photo(url)).status,404);
  }
  assert.deepEqual(f.signs,[]);
  for(const paidOverrides of [{status:"expired"},{expires_at:"2020-01-01"},{photo_visibility:"blur"}]){
    const removed=setup({paidOverrides});
    assert.equal((await removed.photo(removed.scoped(first))).status,404);
    assert.deepEqual(removed.signs,[]);
  }
});

test("member-only restrictions still deny guests before scoped storage; bans and member/contact blocks also deny", async () => {
  for (const state of [{restricted:true,guest:true},{blocked:true},{contactBlocked:true},{banned:true},{ownerMissing:true}]) {
    const f=setup(state);
    for (const method of ["GET","HEAD"]) {
      const response=await f.photo(f.scoped(first),{method});
      assert.equal(response.status,404);
      assert.equal(response.headers.get("Cache-Control"),"private, no-store");
    }
    assert.deepEqual(f.signs,[]);
  }
  const f=setup({restricted:true,openStatus:"public",openVisibility:"public"});
  assert.equal((await f.photo(f.scoped(first,wrongId))).status,404);
  assert.equal((await f.photo(f.scoped(first),{method:"HEAD"})).status,200);
});

test("paid previews prefer lightweight private media if decodable, legacy browsers receive the same JPEG", async () => {
  const f=setup({liteAvailable:true});
  const modern=await f.photo(f.scoped(first,paidId,true));
  const older=await f.photo(f.scoped(first,paidId,true),{accept:"image/jpeg,image/png,*/*"});
  const disabled=await f.photo(f.scoped(first,paidId,true),{accept:"image/jpeg,image/webp;q=0,*/*"});
  assert.equal(modern.headers.get("Content-Type"),"image/webp");
  assert.equal(older.headers.get("Content-Type"),"image/jpeg");
  assert.equal(disabled.headers.get("Content-Type"),"image/jpeg");
  assert.equal(modern.headers.get("Cache-Control"),"private, no-store");
  assert.equal(older.headers.get("Cache-Control"),"private, no-store");
  assert.deepEqual(f.signs,[["dating-card-photos",lite],["dating-card-photos",first],["dating-card-photos",first]]);
});

test("bad preview falls back only to its authorized JPEG; bad original fails with private no-store", async () => {
  const badPreview=setup({liteAvailable:true,previewMime:"image/svg+xml"});
  const valid=await badPreview.photo(badPreview.scoped(first,paidId,true));
  assert.equal(valid.status,200);
  assert.equal(valid.headers.get("Content-Type"),"image/jpeg");
  assert.equal(valid.headers.get("X-Content-Type-Options"),"nosniff");
  const badOriginal=setup({rawMime:"text/html"});
  for(const method of ["GET","HEAD"]) {
    const denied=await badOriginal.photo(badOriginal.scoped(first),{method});
    assert.equal(denied.status,502);
    assert.equal(denied.headers.get("Cache-Control"),"private, no-store");
  }
});

test("a paid card set to blur emits only blur links rather than a scoped public original", async () => {
  const f=setup({paidOverrides:{photo_visibility:"blur"}});
  for(const response of [await f.list(),await f.detail()]) {
    assert.equal(response.status,200);
    const data=await response.json(), urls=(data.card??data.items[0]).image_urls;
    assert.ok(urls.length>0);
    assert.ok(urls.every(url=>url.includes("/blur/")&&!url.includes("paidCardId=")));
  }
});
