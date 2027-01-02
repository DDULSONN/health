import { validKey } from "@/lib/friend-style";

export const errors: Record<string, string> = {
  nickname: "별명을 다시 확인해 주세요. 연락처나 개인 정보는 넣지 말아 주세요.",
  closed: "친구가 초대를 닫았거나 삭제했어요.",
  duplicate: "이 브라우저에서 이미 답을 보냈어요.",
  self: "내가 만든 초대예요. 친구에게 링크를 보내 주세요.",
  full: "응답이 500개 모여서 참여가 마감됐어요.",
  missing: "결과를 찾지 못했어요. 삭제했거나 관리 링크가 잘못된 것 같아요.",
  limit: "요청이 많아요. 잠시 쉬었다가 다시 시도해 주세요.",
  challenge: "응답 시간이 너무 짧거나 참여 시간이 지났어요. 쿠키를 허용하고 다시 시작해 주세요.",
};
export class QuizError extends Error {
  constructor(public code: string) {
    super(errors[code] ?? "연결이 원활하지 않아요. 잠시 후 다시 시도해 주세요.");
  }
}
export async function call<T = { ok: true }>(action: string, fields: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch("/api/friend-style", {
    method: "POST", headers: { "Content-Type": "application/json" }, referrerPolicy: "no-referrer",
    body: JSON.stringify({ action, ...fields }), keepalive: action === "share",
  }).catch(() => { throw new QuizError("network"); });
  if (!res.ok) throw new QuizError((await res.json().catch(() => ({})))?.code ?? "offline");
  return res.json();
}
export function managementKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2,"0")).join("");
}
const slot = "gymtools.friend-style.owner.v1";
export function saved(tab = false): string {
  try {
    const key = (tab ? sessionStorage : localStorage).getItem(slot);
    if (validKey(key)) return key;
  } catch { /* private browsing */ }
  return "";
}
export function remember(key: string, tab = false) {
  try {
    const storage = tab ? sessionStorage : localStorage;
    if (key) storage.setItem(slot, key);
    else storage.removeItem(slot);
    return true;
  } catch { return false; }
}
