import { getVercelOidcToken } from "@vercel/oidc";
import { readingFields, type SajuAIReading, type SajuAIState } from "@/lib/saju/ai-types";

export async function sajuAIEnabled() {
  if (process.env.SAJU_AI_ENABLED !== "true") return false;
  if (process.env.AI_GATEWAY_API_KEY?.trim()) return true;
  try { return !!(await getVercelOidcToken())?.trim(); } catch { return false; }
}

// Check both new generations and stored results; never forward arbitrary JSON
// or a model's raw response to the browser.
export function checkReading(value: unknown): SajuAIReading | null {
  if (!value || typeof value !== "object" || Object.keys(value).length !== readingFields.length) return null;
  const result = {} as SajuAIReading;
  for (const field of readingFields) {
    const part = (value as Record<string, unknown>)[field];
    if (typeof part !== "string") return null;
    const text = part.trim();
    if (text.length < 35 || text.length > 500 || !/[가-힣]{2}/.test(text) ||
        /[<>@#*]|https?:|www\.|01[016789][- .]?\d{3,4}[- .]?\d{4}|100\s*%|무조건|틀림없이|반드시|확실히|예언|운명적으로/.test(text)) return null;
    result[field] = text;
  }
  return new Set(Object.values(result)).size === readingFields.length ? result : null;
}

export async function publicAIState(state: unknown): Promise<SajuAIState | undefined> {
  if (!state || typeof state !== "object" || !("status" in state)) return;
  if (state.status === "ready") {
    const reading = checkReading("reading" in state ? state.reading : null);
    return reading ? { status: "ready", reading } : { status: "unavailable" };
  }
  if (state.status === "processing" || state.status === "unavailable") return { status: state.status };
  if ((state.status === "available" || state.status === "failed") && await sajuAIEnabled()) {
    return { status: state.status };
  }
}
