import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { readOnboardingUser } from "@/lib/onboarding-user";
import { createClient } from "@/lib/supabase/server";
import LandingPage, { dynamic, metadata } from "./landing/page";

export { dynamic, metadata };

export default async function HomePage() {
  const cookieStore = await cookies();
  if (cookieStore.get("jimtool_landing_seen")?.value === "1") {
    redirect("/community/dating/cards");
  }

  // A returning member may still be signed in after the landing marker expires.
  // Only use the cookie name to skip work for guests; verify identity with Auth.
  if (cookieStore.getAll().some(({ name, value }) => value && /^sb-.+-auth-token(?:\.0)?$/.test(name))) {
    const member = await createClient()
      .then(({ auth }) => readOnboardingUser(auth, { signal: AbortSignal.timeout(2500), timeoutMs: 1100, retryDelayMs: 100 }))
      .catch(() => null);
    if (member) redirect("/community/dating/cards");
  }

  return <LandingPage />;
}
