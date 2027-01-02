import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { User } from "@supabase/supabase-js";
import { readSignupEmailConsentToken } from "@/lib/signup-email-consent-server";

const host = "https://helchang.com";
const consentPath = "/api/signup/email-marketing";
const finishPath = "/api/signup/meta-registration";
const name = "__Host-gym-meta-v1";
const version = "meta-registration-v1";
const day = 86_400_000;
const shape = /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.(\d{13})\.(\d{1,13})\.([a-f0-9]{64})$/;

function keyFor(req: Request, path: string) {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (process.env.VERCEL_ENV !== "production" || process.env.GYM_META_REGISTRATION_DISABLED === "1" ||
      !secret || secret.length < 32 || req.url !== host + path || req.method !== "POST" ||
      req.headers.get("origin") !== host || req.headers.has("authorization") ||
      (req.headers.has("sec-fetch-site") && req.headers.get("sec-fetch-site") !== "same-origin")) return;
  return secret;
}

function mac(key: string, data: string, purpose: string, binding: string) {
  return createHmac("sha256", key).update([version, purpose, data, binding].join("|")).digest("hex");
}

function read(req: Request, key: string, purpose: "offer" | "verified", binding: string) {
  const entries = (req.headers.get("cookie") || "").split(";").map(x => x.trim()).filter(x => x.startsWith(name + "="));
  if (entries.length !== 1) return;
  const match = shape.exec(entries[0].slice(name.length + 1));
  if (!match) return;
  const [, receipt, time, ready, tag] = match;
  const now = Date.now(), started = Number(time), approved = Number(ready);
  if (started > now || now - started >= day || (purpose === "offer" ? ready !== "0" :
    (approved < started || approved > now || now - approved >= 120_000))) return;
  const expected = mac(key, [receipt, time, ready].join("."), purpose, binding);
  if (!timingSafeEqual(Buffer.from(tag), Buffer.from(expected))) return;
  return { receipt, started };
}

function write(res: Response, value: string, seconds: number) {
  res.headers.append("Set-Cookie", name + "=" + value +
    "; Path=/; Max-Age=" + seconds + "; Secure; HttpOnly; SameSite=Lax");
}

// A separate, explicit selection. Neither email marketing nor internal reporting implies this one.
export function prepareMetaRegistration(req: Request, res: Response, token: string) {
  if (req.headers.get("cookie")?.includes(name + "=") &&
      req.headers.get("X-Gym-Meta-Registration") !== version) {
    write(res, "", 0);
    return;
  }
  const key = keyFor(req, consentPath);
  if (!key || req.headers.get("X-Gym-Meta-Registration") !== version || !token || token.length > 2048) return;
  const data = [randomUUID(), Date.now(), 0].join(".");
  write(res, data + "." + mac(key, data, "offer", token), day / 1000);
}

// Do not send the signup token, email, OAuth codes, member ID or an application URL to a third party.
// A verified receipt lives only in the browser that checked the option.
export function markMetaRegistrationReady(req: Request, res: Response, user: User, token: unknown) {
  const key = keyFor(req, consentPath);
  if (!key || !user.id || user.is_anonymous || !user.email_confirmed_at || typeof token !== "string" || token.length > 2048) return;
  const offer = read(req, key, "offer", token);
  if (!offer) return;
  const claim = readSignupEmailConsentToken(token, user);
  const created = Date.parse(user.created_at), verified = Date.parse(user.email_confirmed_at), now = Date.now();
  if (!claim || !Number.isSafeInteger(claim.issuedAt) || claim.issuedAt > offer.started ||
      offer.started - claim.issuedAt > 5000 || now - claim.issuedAt >= day ||
      !Number.isFinite(created) || !Number.isFinite(verified) || created < claim.issuedAt || verified < created || verified > now) return;
  const data = [offer.receipt, claim.issuedAt, now].join(".");
  write(res, data + "." + mac(key, data, "verified", user.id), 120);
  res.headers.set("X-Gym-Meta-Ready", "1");
}

export function canRedeem(req: Request) {
  return Boolean(keyFor(req, finishPath) && req.headers.get("X-Gym-Meta-Ready") === "1" &&
    !req.headers.has("transfer-encoding") && (req.headers.get("content-length") ?? "0") === "0" &&
    req.headers.get("cookie")?.includes(name + "="));
}

export function metaRegistrationClaim(req: Request, user: User) {
  const key = keyFor(req, finishPath);
  if (!key || !canRedeem(req) || !user.id || user.is_anonymous || !user.email_confirmed_at) return;
  const signed = read(req, key, "verified", user.id);
  if (!signed) return;
  return { member: user.id, receipt: signed.receipt, issued_ms: signed.started };
}

export function clearRegistrationGrant(res: Response) {
  write(res, "", 0);
}
