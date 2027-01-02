// Only a visit to an active invite sets fs_touch. Do not send the path, test ID or user ID.
export function recordFriendStyleConversion(pathname: string, signedIn: boolean) {
  if (pathname.startsWith("/love-test/friends/s/")) return;
  if (!document.cookie.includes("gt_seen=")) {
    document.cookie = "gt_seen=1; Path=/; SameSite=Lax; Max-Age=7776000";
  }
  if (!signedIn || !document.cookie.includes("fs_touch=1")) return;
  void fetch("/api/friend-style", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "signup" }), keepalive: true,
  }).catch(() => {});
}
