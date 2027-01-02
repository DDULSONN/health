/* eslint-disable @typescript-eslint/no-require-imports */
// Local only. Real Next pages + handlers, same SQL on in-memory Postgres, no remote service.
const { test } = require("node:test");
const { chromium } = require("./test-browser-runtime.cjs");
const http = require("node:http");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
async function listen(server) {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return server.address().port;
}
test("mobile creator, anonymous friend, share, response, revoke, delete", { timeout: 240000 }, async t => {
  const { db, rpc } = await require("./fixtures/friend-style-db.cjs")();
  const fake = http.createServer(async (req, res) => {
    res.setHeader("content-type","application/json");
    try {
      const url = new URL(req.url,"http://localhost");
      if (url.pathname === "/rest/v1/rpc/friend_style_action") {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const data = await rpc("friend_style_action",JSON.parse(raw));
        return res.end(JSON.stringify(data));
      }
      if (url.pathname === "/rest/v1/friend_style_tests") {
        assert.equal(url.searchParams.get("select"),"nickname");
        assert.equal(url.searchParams.get("stopped"),"eq.false");
        const {rows} = await db.query("select nickname from friend_style_tests where not stopped and id=$1",
          [url.searchParams.get("id").slice(3)]);
        return res.end(JSON.stringify(rows));
      }
      res.statusCode=404;
      res.end("{}");
    } catch (e) { console.error(e.message); res.statusCode=500; res.end("{}"); }
  });
  const port = await listen(fake);
  const free = http.createServer();
  const appPort = await listen(free);
  await new Promise(resolve => free.close(resolve));
  const origin = "http://127.0.0.1:" + appPort;
  const base = origin + "/love-test/friends";
  const proc = spawn(process.execPath, ["-e",
    "process.execArgv=[];require('next/dist/server/lib/start-server').startServer({dir:process.cwd(),port:" + appPort + ",hostname:'127.0.0.1',isDev:true})"
  ], { cwd:path.join(__dirname,".."), windowsHide:true, env: {
    ...process.env, NODE_ENV:"development", NEXT_TELEMETRY_DISABLED:"1", NEXT_PUBLIC_SITE_URL:origin,
    NEXT_PUBLIC_SUPABASE_URL:"http://127.0.0.1:"+port, NEXT_PUBLIC_SUPABASE_ANON_KEY:"local-test-anon",
    SUPABASE_SERVICE_ROLE_KEY:"local-test-only",NEXT_PUBLIC_KAKAO_JS_KEY:"fixture-public-key",
    UPSTASH_REDIS_REST_URL:"", KV_REST_API_URL:"",
  },stdio:["ignore","pipe","pipe"] });
  proc.stdout.on("data", d=>console.log(String(d).trim()));
  proc.stderr.on("data", d=>console.error(String(d).slice(0,1000)));
  t.after(async () => { proc.kill(); fake.closeAllConnections(); fake.close(); await db.close(); });
  const browser = await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const errors = [];
  const screens = fs.mkdtempSync(path.join(os.tmpdir(), "friend-style-"));
  console.log("Screens:",screens);
  async function phone(width) {
    const page = await browser.newPage({viewport:{width,height:844},isMobile:true,hasTouch:true});
    page.setDefaultTimeout(17000);
    page.on("pageerror", e=> { errors.push(e.message.slice(0,250)); console.warn(errors.at(-1)); });
    await page.addInitScript(()=>{
      // Serve unrelated header/session fixtures in-page, including during page teardown.
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const u = new URL(input instanceof Request ? input.url : input, location.href);
        if (u.origin === location.origin && u.pathname.startsWith("/api/") && !u.pathname.startsWith("/api/friend-style")) {
          return Promise.resolve(new Response("{}", { headers: { "Content-Type":"application/json" } }));
        }
        return realFetch(input, init);
      };
      Object.defineProperty(navigator,"clipboard",{value:{writeText:async url => {window.copied=url;}}});
      Object.defineProperty(navigator,"share",{value:async opts=>{window.shared=opts.url;}});
      Object.defineProperty(navigator,"canShare",{value:()=>false});
    });
    await page.route("**/*", route => {
      const u = new URL(route.request().url());
      if (u.origin !== origin) return route.abort();
      if (u.pathname.startsWith("/api/") && !u.pathname.startsWith("/api/friend-style")) return route.fulfill({json:{}});
      return route.continue();
    });
    return page;
  }
  async function snap(page,name) {
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:path.join(screens,name+".png"),fullPage:true});
  }
  const button=(p,name)=>p.getByRole("button",{name,exact:true});
  async function answer(p,which) {
    for (let i=0;i<6;i++) {
      await p.locator("main progress").evaluate((el,n)=>{if(el.value!==n) throw Error("wrong step")},i+1);
      await p.locator("main [aria-pressed]").nth(which).tap();
      await p.waitForTimeout(285);
    }
  }
  const me=await phone(390);
  for (let i=0;i<80;i++) {
    if (await fetch(base).then(()=>true).catch(()=>false)) break;
    await new Promise(r=>setTimeout(r,250));
  }
  // Precompile routes before WebKit starts; dev-only HMR can reload a tab mid-navigation.
  await fetch(base + "/s/manage");
  await fetch(base + "/s/00000000-0000-4000-8000-000000000000");
  await fetch(origin + "/api/friend-style/og/00000000-0000-4000-8000-000000000000");
  await fetch(origin + "/api/friend-style", { method:"POST" });
  await me.goto(base);
  await me.waitForFunction(()=>document.cookie.includes("gt_seen="));
  await me.locator("main input").first().fill("헬스장막내");
  await snap(me,"intro");
  await button(me,"내 연애 스타일 고르기").tap();
  await answer(me,0);
  await button(me,"내 결과 보고 초대 링크 만들기").tap();
  await button(me,"친구 링크 복사").tap();
  const publicUrl=await me.evaluate(()=>window.copied);
  assert.match(publicUrl,/\/friends\/s\/[a-f0-9-]{36}$/);
  assert.equal(me.url(),base+"/s/manage");
  assert.ok((await me.locator("main").innerText()).includes("첫 답이 오면"));
  await button(me,"다른 앱에 공유").tap();
  assert.equal(await me.evaluate(()=>window.shared),publicUrl);
  await me.evaluate(()=>{ window.shared = null; });
  await button(me,"카카오톡 공유").tap();
  assert.equal(await me.evaluate(()=>window.shared),publicUrl);
  await me.evaluate(()=>{
    window.Kakao = { isInitialized:()=>false, init:k=>{window.initialized=k;},
      Share:{sendDefault:opts=>{window.feed=opts;}} };
  });
  await button(me,"카카오톡 공유").tap();
  const {feed, initialized}=await me.evaluate(()=>({feed:window.feed,initialized:window.initialized}));
  assert.equal(initialized,"fixture-public-key");
  assert.equal(feed.content.link.mobileWebUrl,publicUrl);
  assert.equal(feed.buttons[0].link.webUrl,publicUrl);
  assert.ok(!JSON.stringify(feed).includes("manage"));
  await me.getByText("나만의 관리 링크 보관하기").tap();
  await button(me,"비공개 관리 링크 복사").tap();
  const privateUrl=await me.evaluate(()=>window.copied);
  assert.match(privateUrl,/manage#[a-f0-9]{64}$/);
  const invoke=(body, from=origin)=>fetch(origin+"/api/friend-style",{
    method:"POST",headers:{"Content-Type":"application/json",Origin:from},body:JSON.stringify(body)
  });
  assert.equal((await invoke({action:"start"},"https://not-gymtools.invalid")).status,403);
  assert.equal((await invoke({action:"manage",key:publicUrl.split("/").pop()})).status,400);
  assert.equal((await invoke({action:"manage",key:"a".repeat(64)})).status,404);
  const actual = await (await invoke({action:"manage",key:privateUrl.split("#")[1]})).json();
  assert.equal(actual.percent,null);
  assert.equal(actual.count,0);
  assert.ok(!("votes" in actual));
  const download=me.waitForEvent("download");
  await button(me,"스토리 이미지 저장").tap();
  const img = await (await download).path();
  await sharp(img).resize(360).toFile(path.join(screens,"story.png"));
  const meta=await sharp(img).metadata();
  assert.deepEqual([meta.width,meta.height],[1080,1920]);
  const friend=await phone(320);
  await friend.goto(publicUrl);
  await button(friend,"익명으로 답하기").waitFor();
  await snap(friend,"invite");
  const ogUrl=await friend.locator("meta[property='og:image']").getAttribute("content");
  assert.ok(ogUrl.endsWith("/api/friend-style/og/"+publicUrl.split("/").pop()));
  const png=await fetch(origin+new URL(ogUrl).pathname);
  if (!png.ok) throw new Error("OG " + png.status + ": " + (await png.text()).slice(-650));
  const preview=sharp(Buffer.from(await png.arrayBuffer()));
  const og=await preview.metadata();
  await preview.resize(600).toFile(path.join(screens,"og.png"));
  assert.deepEqual([og.width,og.height],[1200,630]);
  await button(friend,"익명으로 답하기").tap();
  await answer(friend,1);
  await button(friend,"이대로 익명 제출").tap();
  await friend.getByText("익명으로 답을 보냈어!").waitFor();
  await friend.getByText("나도 내 테스트 만들기").tap();
  await friend.getByText("내 연애 스타일 고르기").waitFor();
  await friend.waitForLoadState("networkidle");
  await friend.goto(publicUrl);
  await friend.getByText(/이미 답을 보냈어요/).waitFor();
  await friend.waitForLoadState("networkidle");
  await me.goto("about:blank");
  await me.goto(privateUrl);
  await me.getByText("질문별 응답 보기").tap();
  await me.waitForFunction(()=>!location.hash);
  await me.evaluate(()=>window.scrollTo(0,0));
  assert.ok((await me.locator("main").innerText()).includes("0%"));
  await snap(me,"results");
  me.on("dialog", d=>d.accept());
  await me.getByText("공유 중단 및 결과 삭제").tap();
  await button(me,"공유 중단").tap();
  await me.getByText("공유를 중단했어요.").waitFor();
  await friend.goto(publicUrl);
  await friend.getByText(/초대가 끝났거나/).waitFor();
  assert.equal((await fetch(origin+new URL(ogUrl).pathname)).status,404);
  await button(me,"결과 삭제").tap();
  await me.getByText("삭제 완료").waitFor();
  await me.waitForLoadState("networkidle");
  await me.goto("about:blank");
  await me.goto(privateUrl);
  await me.getByText(/결과를 찾지 못했어요/).waitFor();
  assert.deepEqual(errors,[]);
});
