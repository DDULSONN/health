/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const env = {
  EMAIL_UNSUBSCRIBE_SECRET: "unsubscribe-regression-test-secret",
  RESEND_API_KEY: "unsubscribe-regression-test-key",
  NOTIFY_FROM_EMAIL: "GymTools <sender@example.test>",
};
const deletedUserId = "00000000-0000-4000-8000-000000000001";
const liveUserId = "00000000-0000-4000-8000-000000000002";
const oldAddress = "former-member@example.test";
const liveAddress = "member@example.test";
const reminderCampaign = "dating_registration_reminder";
const outreachCampaign = "open_card_outreach";
const db = new PGlite();
const compiled = new Map();

function loadTs(file, imports, { fetch, console: logger = console } = {}) {
  if (!compiled.has(file)) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    const code = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        esModuleInterop: true,
      },
    }).outputText;
    compiled.set(file, new Function("require", "exports", "process", "fetch", "setTimeout", "console", code));
  }
  const exports = {};
  compiled.get(file)((id) => {
    assert.ok(Object.hasOwn(imports, id), `Unexpected module: ${id}`);
    return imports[id];
  }, exports, { env }, fetch ?? (() => {
    assert.fail("Network is forbidden in this test");
  }), queueMicrotask, logger);
  return exports;
}

const marketing = loadTs("lib/marketing-email.ts", { crypto });
const writeRpc = "record_email_marketing_unsubscribe";
const lookupRpc = "is_email_marketing_address_unsubscribed";

function createAdmin() {
  const calls = [];
  return {
    calls,
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === writeRpc) {
        const { p_user_id, p_email, p_campaign_key, p_source, p_reason, p_user_agent, p_ip_address } = args;
        const result = await db.query(
          "select public.record_email_marketing_unsubscribe($1, $2, $3, $4, $5, $6, $7) as result",
          [p_user_id, p_email, p_campaign_key, p_source, p_reason, p_user_agent, p_ip_address],
        );
        return { data: result.rows[0].result, error: null };
      }
      assert.equal(name, lookupRpc);
      const result = await db.query(
        "select public.is_email_marketing_address_unsubscribed($1, $2) as result",
        [args.p_email, args.p_campaign_key],
      );
      return { data: result.rows[0].result, error: null };
    },
  };
}

function unsubscribeRoute(createAdminClient) {
  return loadTs("app/api/email/unsubscribe/route.ts", {
    "next/server": { NextResponse: Response },
    "@/lib/marketing-email": marketing,
    "@/lib/supabase/server": { createAdminClient },
  }).GET;
}

function signedLink(userId, email, campaign) {
  // Keep the historical signature independent of the current link builder.
  const token = crypto.createHmac("sha256", env.EMAIL_UNSUBSCRIBE_SECRET)
    .update(`${userId}:${email.trim().toLowerCase()}:${campaign}`)
    .digest("hex");
  const url = new URL("https://helchang.com/api/email/unsubscribe");
  url.search = new URLSearchParams({ uid: userId, email, campaign, token }).toString();
  return url;
}

function loadSender(fetch, logger) {
  return loadTs("lib/dating-swipe.ts", {
    "@/lib/images": {},
    "@/lib/dating-card-photo-visibility": {},
    "@/lib/dating-open": {},
    "@/lib/dating-blocks": {},
    "@/lib/dating-contact-blocks": {},
    "@/lib/supabase/server": {},
    "@/lib/marketing-email": marketing,
    "@/lib/dating-open-quick-pass": { OPEN_QUICK_PASS: { dailyLikes: 1 } },
  }, { fetch, console: logger }).sendDatingEmailToAddressDetailed;
}

before(async () => {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
  `);
  for (const file of ["email_marketing_unsubscribes.sql", "email_marketing_unsubscribes_by_address.sql"]) {
    await db.exec(fs.readFileSync(path.join(root, "supabase", "sql", file), "utf8"));
  }
  await db.query("insert into auth.users values ($1, $2, now())", [liveUserId, liveAddress]);
});

after(async () => {
  await db.close();
});

test("an old signed link for a deleted member saves an idempotent address opt-out", async () => {
  const admin = createAdmin();
  const GET = unsubscribeRoute(() => admin);
  const link = signedLink(deletedUserId, oldAddress.toUpperCase(), outreachCampaign);
  for (let click = 0; click < 2; click++) {
    const response = await GET(new Request(link));
    assert.equal(response.status, 200);
    assert.match(await response.text(), /수신거부가 완료되었습니다/);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  assert.equal(admin.calls.length, 2);
  assert.deepEqual(admin.calls[0], {
    name: writeRpc,
    args: {
      p_user_id: deletedUserId,
      p_email: oldAddress,
      p_campaign_key: outreachCampaign,
      p_source: "email_link",
      p_reason: null,
      p_user_agent: null,
      p_ip_address: null,
    },
  });
  const { rows } = await db.query(
    "select user_id, email, campaign_key from public.email_marketing_unsubscribes where email = $1",
    [oldAddress],
  );
  assert.deepEqual(rows, [{ user_id: null, email: oldAddress, campaign_key: outreachCampaign }]);
});

test("the signed registration reminder link persists its campaign and current account", async () => {
  const admin = createAdmin();
  const GET = unsubscribeRoute(() => admin);
  const response = await GET(new Request(signedLink(liveUserId, liveAddress, reminderCampaign)));
  assert.equal(response.status, 200);
  const { rows } = await db.query(
    "select user_id, campaign_key from public.email_marketing_unsubscribes where email = $1",
    [liveAddress],
  );
  assert.deepEqual(rows, [{ user_id: liveUserId, campaign_key: reminderCampaign }]);
});

test("malformed links and changes to signed fields never access the writer", async () => {
  const GET = unsubscribeRoute(() => assert.fail("Invalid link must not create an admin client"));
  const tamperedFields = {
    uid: liveUserId,
    email: "unrelated@example.test",
    campaign: "one_on_one_outreach",
    token: "a".repeat(64),
  };
  for (const [field, value] of Object.entries(tamperedFields)) {
    const url = signedLink(deletedUserId, oldAddress, outreachCampaign);
    url.searchParams.set(field, value);
    assert.equal((await GET(new Request(url))).status, 403, field);
  }
  const unknownCampaign = signedLink(deletedUserId, oldAddress, "unknown_campaign");
  assert.equal((await GET(new Request(unknownCampaign))).status, 400);
  const malformedId = signedLink("not-a-uuid", oldAddress, outreachCampaign);
  assert.equal((await GET(new Request(malformedId))).status, 400);
});

test("sending checks the actual destination and skips opted-out addresses before reaching the provider", async () => {
  const admin = createAdmin();
  const send = loadSender(() => assert.fail("Suppressed address must never reach Resend"));
  const address = "blocked-destination@example.test";
  await marketing.recordEmailMarketingUnsubscribe(admin, {
    userId: null,
    email: address,
    campaignKey: "all",
    source: "admin_request",
  });

  const result = await send(`  ${address.toUpperCase()}  `, "Campaign", "Message", {
    unsubscribe: { admin, campaignKey: outreachCampaign },
  });

  assert.deepEqual(result, { ok: false, error: "EMAIL_UNSUBSCRIBED", retryable: false });
  assert.deepEqual(admin.calls.at(-1), {
    name: lookupRpc,
    args: { p_email: address, p_campaign_key: outreachCampaign },
  });
});

test("a provider retry rechecks the destination after it opts out", async () => {
  const admin = createAdmin();
  const address = "retry-optout@example.test";
  const providerCalls = [];
  const send = loadSender(async (url, options) => {
    providerCalls.push({ url, payload: JSON.parse(options.body) });
    await marketing.recordEmailMarketingUnsubscribe(admin, {
      userId: null,
      email: address,
      campaignKey: outreachCampaign,
      source: "email_link",
    });
    return new Response("Try again later", { status: 503 });
  });

  assert.deepEqual(await send(address, "Campaign", "Message", {
    unsubscribe: { admin, campaignKey: outreachCampaign },
  }), { ok: false, error: "EMAIL_UNSUBSCRIBED", retryable: false });
  assert.equal(providerCalls.length, 1);
  assert.deepEqual(providerCalls[0].payload.to, [address]);
  assert.deepEqual(admin.calls.map(({ name }) => name), [lookupRpc, writeRpc, lookupRpc]);
});

test("a lookup outage stops the marketing send and signals a retry", async () => {
  const admin = {
    async rpc() {
      return { error: { code: "PGRST202" } };
    },
  };
  const send = loadSender(() => assert.fail("Missing unsubscribe status must stop the send"), { error() {} });
  assert.deepEqual(await send("recipient@example.test", "Campaign", "Message", {
    unsubscribe: { admin, campaignKey: outreachCampaign },
  }), { ok: false, error: "EMAIL_UNSUBSCRIBE_CHECK_FAILED", retryable: true });
});

test("regular transactional mail to the same address still reaches the provider without marketing options", async () => {
  const address = "transactional-recipient@example.test";
  const admin = createAdmin();
  await marketing.recordEmailMarketingUnsubscribe(admin, {
    userId: null,
    email: address,
    campaignKey: "all",
    source: "admin_request",
  });
  const providerCalls = [];
  const send = loadSender(async (url, options) => {
    providerCalls.push({ url, payload: JSON.parse(options.body) });
    return new Response("{}", { status: 200 });
  });

  assert.deepEqual(await send(address, "Account update", "Your account was updated."), { ok: true, status: 200 });
  assert.equal(providerCalls.length, 1);
  assert.equal(providerCalls[0].url, "https://api.resend.com/emails");
  assert.deepEqual(providerCalls[0].payload.to, [address]);
  assert.deepEqual(admin.calls.map(({ name }) => name), [writeRpc]);
});
