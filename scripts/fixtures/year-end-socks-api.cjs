/* eslint-disable @typescript-eslint/no-require-imports */
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { randomBytes } = require("node:crypto");
const ts = require("typescript");

// The actual route handlers, origin checks, crypto, spreadsheet, and RPC. Only
// supply identities and an in-process PostgREST adapter; no external client.
module.exports = function api(call, userId) {
  let actor;
  const admin = {
    async rpc(name, { p_actor, p_action, p_input }) {
      if (name !== "year_end_socks") throw new Error("unexpected RPC");
      return { data: await call(p_actor, p_action, p_input), error: null };
    },
  };
  const env = {
    SOCKS_SHIPPING_KEY: randomBytes(32).toString("base64"),
    NEXT_PUBLIC_YEAR_END_SOCKS_ENABLED: "1",
    CRON_SECRET: "fixture-only",
  };
  const mocks = {
    "@/lib/supabase/server": { createAdminClient: () => admin },
    "@/lib/supabase/request": { getRequestAuthContext: () => ({ user: actor }) },
    "@/lib/admin-route": {
      requireAdminRoute: () => actor?.id === userId(0) ? { ok: true, user: actor, admin }
        : { ok: false, response: { status: actor ? 403 : 401 } },
    },
  };
  function load(name) {
    if (mocks[name]) return mocks[name];
    if (!name.startsWith("@/")) return require(name);
    const source = readFileSync(join(__dirname, "../..", name.slice(2) + ".ts"), "utf8");
    const compiled = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const result = {};
    new Function("exports", "require", "process", compiled)(result, load, { env });
    return result;
  }
  const host = "example.invalid";
  function route(path) {
    const handlers = load("@/app/api/" + path + "/route");
    return async (id, payload, headers = {}) => {
      actor = id === null ? null : { id: userId(id) };
      const method = payload === undefined ? "GET" : "POST";
      return handlers[method](new Request("https://" + host + "/api/" + path, {
        method, headers: { host, origin: "https://" + host, "content-type": "application/json", ...headers },
        body: JSON.stringify(payload),
      }));
    };
  }
  return { member: route("events/socks"), operator: route("admin/events/socks"), cron: route("cron/year-end-socks-cleanup"), env };
};
