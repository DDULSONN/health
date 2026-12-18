export const readingFields = ["love", "partner", "marriage", "timing", "caution"] as const;
export type SajuAIReading = Record<(typeof readingFields)[number], string>;
export type SajuAIState =
  | { status: "available" | "processing" | "failed" | "unavailable" }
  | { status: "ready"; reading: SajuAIReading };
