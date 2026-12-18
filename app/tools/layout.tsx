import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "연애 성향 테스트와 운동 도구",
  description: "운동하는 사람 연애 성향 테스트, 연애·결혼 사주, 1RM 계산기, 3대 합계 계산기 등 짐툴 도구를 모았습니다.",
  alternates: { canonical: "/tools" },
};

export default function ToolsLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
