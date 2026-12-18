import { lunarToSolar } from "@fullstackfamily/manseryeok";
import { MIN_DATING_BIRTH_YEAR, getMaxDatingBirthYear } from "../dating-age";
import type { SajuInput } from "./types";

// Normalize before pricing or deduplication. Do not use JS Date overflow to validate lunar dates.
export function parseSajuInput(raw: unknown): SajuInput | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { date, time, calendar = "solar" } = raw as Record<string, unknown>;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  if (time !== null && (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) return null;
  if (calendar !== "solar" && calendar !== "lunar" && calendar !== "leap") return null;
  const [y, m, d] = date.split("-").map(Number);
  // A late lunar month can fall in January of the following solar year.
  const minInputYear = calendar === "solar" ? MIN_DATING_BIRTH_YEAR : MIN_DATING_BIRTH_YEAR - 1;
  const maxYear = getMaxDatingBirthYear();
  if (y < minInputYear || y > maxYear || m < 1 || m > 12 || d < 1 || d > 31) return null;
  if (calendar === "solar") {
    if (new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) !== date) return null;
    return { date, time };
  }
  try {
    const { solar } = lunarToSolar(y, m, d, calendar === "leap");
    if (solar.year < MIN_DATING_BIRTH_YEAR || solar.year > maxYear) return null;
    return { date: [solar.year, solar.month, solar.day].map(n => String(n).padStart(2, "0")).join("-"), time };
  } catch {
    return null;
  }
}
