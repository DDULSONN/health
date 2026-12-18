export type SajuInput = { date: string; time: string | null };
export type SajuCalendar = "solar" | "lunar" | "leap";
export type SajuEntry = SajuInput & { calendar: SajuCalendar };
export const elements = ["목", "화", "토", "금", "수"] as const;
export type ElementName = (typeof elements)[number];
export type Pillar = {
  title: string;
  name: string;
  hanja: string;
  top: ElementName;
  bottom: ElementName;
  relation: string;
};
export type SajuPreview = {
  headline: string;
  symbol: string;
  intro: string;
  pillars: (Pillar | null)[];
  counts: Record<ElementName, number>;
  notes: string[];
};
export type Reading = {
  title: string;
  basis: string;
  paragraphs: string[];
  prompt?: string;
};
export type MonthReading = {
  from: string;
  until: string;
  term: string;
  pair: string;
  relation: string;
  signs: string[];
  topic: string;
  text: string;
  actions: [string, string, string];
  line: string;
};
export type Affinity = { spark: string; steady: string; pattern: string; practice: string; basis: string };
export type SajuReport = SajuPreview & {
  chapters: Reading[];
  years: Reading[];
} & ({ version: 1 } | { version: 2; affinity: Affinity; months: MonthReading[] });
