export const SOCKS_QUOTAS = { thanks: 20, first: 10, welcome: 50 } as const;
export const SOCKS_TOTAL = SOCKS_QUOTAS.thanks + SOCKS_QUOTAS.first + SOCKS_QUOTAS.welcome;
export type SocksTrack = keyof typeof SOCKS_QUOTAS;
export type SocksPhase = "before" | "open" | "closed" | "drawn" | "ended";

export type SocksAddress = {
  name: string;
  phone: string;
  zip: string;
  address: string;
  detail: string;
};

export type SocksStatus = {
  ok: true;
  phase: SocksPhase;
  existing: boolean;
  eligible: SocksTrack[];
  entered: boolean;
  noteSent: boolean;
  winner: null | {
    track: SocksTrack;
    orderNo: string;
    submitted: boolean;
    tracking: string | null;
    editable: boolean;
    address: SocksAddress | null;
  };
};

export type SocksAdmin = {
  ok: true;
  phase: SocksPhase;
  entries: number;
  counts: Record<SocksTrack, number>;
  canDraw: boolean;
  canExport: boolean;
  canPurge: boolean;
  drawnAt: string | null;
  exportedAt: string | null;
  purgedAt: string | null;
  notes: string[];
  winners: {
    orderNo: string;
    track: SocksTrack;
    submitted: boolean;
    tracking: string | null;
  }[];
};
