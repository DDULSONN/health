import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/server";
import { validId } from "@/lib/friend-style";

export const publicName = cache(async (id: string): Promise<string | null> => {
  if (!validId(id)) return null;
  const { data, error } = await createAdminClient().from("friend_style_tests")
    .select("nickname").eq("id", id).eq("stopped", false).maybeSingle();
  if (error) throw new Error("Invite unavailable");
  return data?.nickname ?? null;
});
