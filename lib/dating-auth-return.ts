import { normalizeDatingApplyReturn } from "@/lib/dating-apply-return";
import { friendReturnPath } from "@/lib/friend-recommendation";
import { ONE_ON_ONE_HOME_HREF } from "@/lib/dating-navigation";
import { ONE_ON_ONE_ONBOARDING_HREF } from "@/lib/dating-onboarding-entry";

const QUICK_MATCH = "/community/dating/cards?tab=quick_match";
// Keep signup destinations separate from payment return URLs. No query or fragment on details.
const OPEN_CARD_DETAIL = /^\/(?:community\/dating\/cards|dating\/paid)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Signup callbacks accept only these exact actions, not arbitrary login redirects.
export function datingAuthReturn(value: string | null | undefined) {
  if (value && (value === QUICK_MATCH || OPEN_CARD_DETAIL.test(value))) return value;
  return normalizeDatingApplyReturn(value);
}

export function datingAuthDestination(value: string) {
  if (value === QUICK_MATCH) return "빠른매칭";
  if (OPEN_CARD_DETAIL.test(value)) return "보고 있던 오픈카드 상세 화면";
  return normalizeDatingApplyReturn(value) ? "오픈카드 지원 화면" : null;
}

export function signupHrefForLogin(next: string) {
  // An expired session on the phone screen wraps the original action once.
  // Signup supplies its own phone gate, so carry only the allowlisted destination.
  const destination = next.startsWith("/phone-verification?next=")
    ? new URLSearchParams(next.slice("/phone-verification?".length)).get("next")
    : next;
  const friend = friendReturnPath(destination);
  if (friend) return `/signup?share_return=${encodeURIComponent(friend)}`;
  if (destination === ONE_ON_ONE_HOME_HREF || destination === ONE_ON_ONE_ONBOARDING_HREF) {
    return "/signup?target=one_on_one";
  }
  const action = datingAuthReturn(destination);
  return action ? `/signup?next=${encodeURIComponent(action)}` : "/signup";
}
