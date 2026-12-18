"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { SajuEntry } from "@/lib/saju/types";
import { listOrders, pay, readOrder, type History, type PaidOrder } from "./orders";
import Interpretation from "./Interpretation";
import BookCover from "./BookCover";
import BirthForm from "./BirthForm";
import { Report } from "./Report";
import css from "./saju.module.css";

function message(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError || error instanceof SyntaxError)
    ? error.message : "연결이 끊겼어요. 잠시 후 다시 확인해 주세요.";
}

export default function SajuClient({ orderId, maxYear, openingSoon }: { orderId: string; maxYear: number; openingSoon: boolean }) {
  const [history, setHistory] = useState<History>();
  const [order, setOrder] = useState<PaidOrder>();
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
          if (!signal.aborted) setOrder(result);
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

  async function checkout(entry: SajuEntry) {
    if (lock.current || !history?.enabled || !history.authenticated) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      // Keep the form locked while the browser leaves for Toss or a paid order.
      await pay(entry);
    } catch (err) {
      lock.current = false;
      setBusy(false);
      setError(message(err));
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
      <header className={css.reportBar}>
        <Link href="/saju" className={css.back}>← 내 풀이 목록</Link>
        <span>연애·결혼 사주</span>
      </header>
      {order ? (
        <Report data={order.report}>
          {order.ai ? (
            <Interpretation orderId={orderId} initial={order.ai} onAccessLost={reason => {
              setOrder(undefined);
              setLoadError(reason);
            }} />
          ) : null}
        </Report>
      ) : retry ?? <p role="status">결제 내역을 확인하고 있어요…</p>}
    </>
  );

  const preparing = openingSoon && history && !history.enabled && !history.browserRestricted && !history.orders.length;
  return (
    <>
      <div className={css.spread} data-entry={history?.authenticated && history.enabled ? "true" : undefined}>
        <BookCover />
        <div className={css.purchase}>
          {!history ? retry ?? <p role="status" className={css.hint}>구매 내역을 확인하고 있어요…</p> : (
            <>
              <div className={css.price}>
                <strong>{preparing ? "오픈 준비 중" : "전체 풀이"}</strong>
                {history.orders.length ? <a href="#library">구매 내역 ↓</a> : null}
                <span>1회 <b>1,000원</b></span>
              </div>
              {preparing ? (
                <p className={css.closed}>오픈 후 한 번 결제하면 전체 풀이를 다시 읽을 수 있어요. AI 맞춤 해석도 원할 때 추가 비용 없이 받아 보세요.</p>
              ) : !history.enabled ? (
                <div className={css.closed} role="status">
                  <p>{history.browserRestricted
                    ? "이 화면에서는 결제를 지원하지 않아요. 새 풀이는 웹 브라우저에서만 구매할 수 있어요."
                    : "지금은 새 풀이를 구매할 수 없어요."}</p>
                  <p className={css.hint}>이미 구매했다면 결제한 계정에서 다시 읽을 수 있어요.</p>
                </div>
              ) : null}
              {!history.authenticated && !preparing ? (
                <>
                  <Link className={history.enabled ? css.cta : css.back} href="/login?next=%2Fsaju">
                    {history.enabled ? "로그인하고 사주 입력하기" : "구매한 계정으로 로그인 →"}
                  </Link>
                  {history.enabled ? <p className={css.note}>결제 후 내 풀이 목록에서 언제든 다시 읽을 수 있어요.</p> : null}
                </>
              ) : null}
              {history.authenticated && history.enabled ? (
                <BirthForm submit={checkout} busy={busy} maxYear={maxYear} />
              ) : null}
              {error ? <p role="alert" className={css.warning}>{error}</p> : null}
            </>
          )}
        </div>
      </div>
      {history?.orders.length ? <section className={css.library} id="library"><h2>구매한 풀이</h2>
        {history.orders.map(order => <Link key={order.orderId} className={css.alt} href={"/saju?orderId=" + order.orderId} prefetch={false}>
          {new Date(order.approvedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}<span>다시 보기 →</span>
        </Link>)}</section> : null}
    </>
  );
}
