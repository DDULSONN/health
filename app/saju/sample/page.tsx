import Link from "next/link";
import { buildSajuReport } from "@/lib/saju/report";
import { Report } from "../Report";
import css from "../saju.module.css";

export const dynamic = "force-dynamic";

export default function Sample() {
  const report = buildSajuReport({ date: "1995-09-25", time: "14:20" });
  return (
    <>
      <Link href="/saju" className={css.back}>← 내 연애·결혼 사주</Link>
      <p className={css.tag}>가상 인물의 전체 예시 · 양력 1995. 9. 25. 오후 2:20</p>
      <Report data={report} />
      <Link href="/saju" className={css.cta}>내 사주 무료로 미리보기</Link>
    </>
  );
}
