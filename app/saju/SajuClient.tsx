"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { SajuEntry, SajuReport } from "@/lib/saju/types";
import { listOrders, pay, readOrder, showPreview, type History, type Preview } from "./orders";
import SajuArt from "./SajuArt";
import BirthForm from "./BirthForm";
import { Overview, Report } from "./Report";
import css from "./saju.module.css";

function message(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError || error instanceof SyntaxError)
    ? error.message : "연결이 끊겼어요. 잠시 후 다시 확인해 주세요.";
}

export default function SajuClient({ orderId, maxYear }: { orderId: string; maxYear: number }) {
  const [history, setHistory] = useState<History>();
  const [report, setReport] = useState<SajuReport>();
  const [preview, setPreview] = useState<Preview>();
  const [input, setInput] = useState<SajuEntry>();
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const load = async () => {
      try {
        if (orderId) {
          const result = await readOrder(orderId, signal);
          if (!signal.aborted) setReport(result.report);
        } else {
          const result = await listOrders(signal);
          if (!signal.aborted) setHistory(result);
        }
      } catch (err) {
        if (!signal.aborted) setLoadError(message(err));
      }
    };
    void load();
    // A cached page restored after checkout or a sign-out must re-check the account.
    function restore(e: PageTransitionEvent) { if (e.persisted) window.location.reload(); }
    window.addEventListener("pageshow", restore);
    return () => { controller.abort(); window.removeEventListener("pageshow", restore); };
  }, [orderId]);

  async function run(entry: SajuEntry, buying = false) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (buying) {
        await pay(entry);
      } else {
        const data = await showPreview(entry);
        setInput(entry);
        setPreview(data);
        window.scrollTo(0, 0);
      }
    } catch (err) {
      setError(message(err));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const retry = loadError ? (
    <div className={css.warning} role="alert">
      {loadError} <button type="button" onClick={() => window.location.reload()}>다시 확인</button>
      {orderId ? <Link href={"/login?next=" + encodeURIComponent("/saju?orderId=" + orderId)}>결제 계정으로 로그인</Link> : null}
    </div>
  ) : null;
  if (orderId) return (
    <>
      <Link href="/saju" className={css.back}>← 내 풀이 목록</Link>
      {report ? <Report data={report} /> : retry ?? <p role="status">결제 내역을 확인하고 있어요…</p>}
    </>
  );

  return (
    <>
      {input && preview ? (
        <>
          <button type="button" className={css.back} disabled={busy} onClick={() => { setPreview(undefined); setError(""); }}>← 다시 입력</button>
          <p className={css.tag}>무료 미리보기 · 양력 {preview.solarDate.replaceAll("-", ". ")} · {input.time ?? "시간 모름"}</p>
          <Overview data={preview.preview} />
          <div className={css.panel}>
            <span className={css.label}>{history?.enabled ? "전체 풀이 · 1회 1,000원" : "전체 풀이 예시"}</span>
            <h2>연애에서 결혼까지</h2>
            <p>처음 끌리는 사람과 오래 편한 사람을 비교하고, 연애 습관과 결혼 전 맞춰 볼 일상을 6개 주제로 읽어요.</p>
            <p className={css.hint}>풀이 시점 기준 12개월 연애운과 3년의 흐름도 포함돼요. 솔로·썸, 연애 중, 결혼 준비에 맞춰 조언을 바꿔 볼 수 있어요.</p>
            <Link className={css.sample} href="/saju/sample" target="_blank" rel="noopener">전체 예시 먼저 보기 ↗</Link>
            {history?.enabled ? (history.authenticated ? (
              <form onSubmit={e => { e.preventDefault(); void run(input, true); }}>
                <label className={css.consent}><input type="checkbox" required disabled={busy} />입력 정보를 확인했고, 결제 후 전체 풀이가 바로 제공되는 것에 동의해요.</label>
                <button className={css.cta} disabled={busy}>{busy ? "내역 확인 중…" : "1,000원 결제하고 전체 보기"}</button>
                <p className={css.note}>정기결제 없이 한 번만 결제해요. 주문 시 풀이가 계정에 저장돼요. 같은 정보로 구매한 풀이는 다시 열려요.</p>
              </form>
            ) : (
              <>
                <Link className={css.cta} href="/login?next=%2Fsaju">로그인하고 전체 풀이 보기</Link>
                <p className={css.note}>로그인 후 생년월일을 다시 입력해 주세요.</p>
              </>
            )) : history ? <p className={css.hint}>현재는 무료 미리보기와 예시만 이용할 수 있어요.</p> : null}
          </div>
        </>
      ) : (
        <>
          <header className={css.cover}>
            <div><span className={css.label}>연애·결혼 사주</span><h1>나는 누구와<br />편안해질까?</h1></div>
            <SajuArt />
          </header>
          <p className={css.lead}>마음이 움직이는 순간부터 함께 사는 일상까지, 태어난 날의 글자로 읽어 봐요.</p>
          <BirthForm submit={run} busy={busy} maxYear={maxYear} initial={input} salesEnabled={history?.enabled === true} />
          <Link className={css.alt} href="/saju/sample">전체 풀이 예시 보기 <span>무료 →</span></Link>
        </>
      )}
      {error ? <p role="alert" className={css.warning}>{error}</p> : null}
      {retry}
      {history?.orders.length ? <section className={css.panel}><h2>구매한 풀이</h2>
        {history.orders.map(order => <Link key={order.orderId} className={css.alt} href={"/saju?orderId=" + order.orderId} prefetch={false}>
          {new Date(order.approvedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}<span>다시 보기 →</span>
        </Link>)}</section> : null}
    </>
  );
}
