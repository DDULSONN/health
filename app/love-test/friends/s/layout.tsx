import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "친구가 보는 내 연애 스타일 | 짐툴",
  robots: { index: false, follow: false }, referrer: "no-referrer",
};
export default function PrivateLayout({ children }: { children: React.ReactNode }) {
  return children;
}
