"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { SOCKS_QUOTAS, type SocksAdmin, type SocksTrack } from "@/lib/socks-event";

const endpoint = "/api/admin/events/socks";
const groups = [
  { key: "first", label: "기존 회원 첫 1:1 등록" },
  { key: "thanks", label: "기존 회원 감사" },
  { key: "welcome", label: "신규 회원" },
] as const satisfies ReadonlyArray<{ key: SocksTrack; label: string }>;

const phases = { before: "응모 예정", open: "응모 중", closed: "응모 마감", drawn: "추첨 완료", ended: "종료" };
const card = "rounded-2xl border border-neutral-200 bg-white p-4 sm:p-6";
const button = "min-h-11 rounded-xl px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";
const primary = button + " bg-emerald-800 text-white enabled:hover:bg-emerald-900";
const hint = "text-sm leading-6 text-neutral-600";

type Action = "draw" | "export" | "ship" | "purge";
type Parcel = { orderNo: string; tracking: string };

function date(value: string) {
  return new Date(value).toLocaleString("ko-KR", {
    timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  });
}

// Validate the complete paste before permitting a single, explicit shipment action.
function readParcels(value: string, winners: SocksAdmin["winners"]) {
  const orders = new Map(winners.map((winner) => [winner.orderNo, winner]));
  const trackingNumbers = new Set(winners.map((winner) => winner.tracking).filter(Boolean));
  const items: Parcel[] = [];
  const errors: string[] = [];
  const selected = new Set<string>();
  value.split(/\r\n?|\n/).forEach((line, index) => {
    if (!line.trim()) return;
    const columns = line.split("\t").map((field) => field.trim());
    const [orderNo, tracking] = columns;
    if (index === 0 && columns.length === 2 && orderNo === "주문번호" && /^(운)?송장번호$/.test(tracking)) return;
    const winner = orders.get(orderNo);
    const row = (index + 1) + "행: ";
    if (columns.length !== 2 || !orderNo || !tracking) errors.push(row + "주문번호와 운송장번호 두 열을 복사해 주세요.");
    else if (!winner?.submitted) errors.push(row + "배송 대상 주문번호가 아닙니다.");
    else if (winner.tracking) errors.push(row + "이미 발송 처리한 주문입니다.");
    else if (selected.has(orderNo)) errors.push(row + "주문번호가 중복됐습니다.");
    else if (!/^\d{10,14}$/.test(tracking)) errors.push(row + "운송장번호는 숫자 10~14자리여야 합니다.");
    else if (trackingNumbers.has(tracking)) errors.push(row + "이미 사용한 운송장번호입니다.");
    else {
      items.push({ orderNo, tracking });
      selected.add(orderNo);
      trackingNumbers.add(tracking);
    }
  });
  const missing = winners.filter((w) => w.submitted && !w.tracking && !selected.has(w.orderNo));
  return { items, missing, errors };
}

async function checked(response: Response) {
  if (response.status === 401 || response.status === 423) {
    window.location.replace(response.status === 401
      ? "/login?next=%2Fadmin%2Fevents%2Fsocks"
      : "/admin/unlock?next=/admin/events/socks");
    throw new Error("관리자 권한을 다시 확인합니다.");
  }
  if (response.status === 403) throw new Error("관리자 권한이 없습니다.");
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error || "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }
  return response;
}

async function fetchStatus(signal?: AbortSignal): Promise<SocksAdmin> {
  const response = await checked(await fetch(endpoint, { cache: "no-store", signal }));
  const data = await response.json();
  if (!data.ok) throw new Error(data.error || "현황을 불러오지 못했습니다.");
  return data;
}

async function download(response: Response) {
  const file = await response.blob();
  if (!file.size) throw new Error("다운로드할 파일이 없습니다. 현황을 다시 확인해 주세요.");
  const url = URL.createObjectURL(file);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "gymtools-socks-hanjin.xlsx";
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function explain(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError) && !(error instanceof SyntaxError)
    ? error.message : "서버 응답을 확인하지 못했습니다. 새로고침해 처리 결과를 확인해 주세요.";
}

export function SocksEventAdmin() {
  const [data, setData] = useState<SocksAdmin | null>(null);
  const [busy, setBusy] = useState<Action | "load" | null>("load");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [paste, setPaste] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetchStatus(controller.signal)
      .then((status) => { if (!controller.signal.aborted) setData(status); })
      .catch((err) => { if (!controller.signal.aborted) setError(explain(err)); })
      .finally(() => { if (!controller.signal.aborted) setBusy(null); });
    return () => controller.abort();
  }, []);

  const winners = data?.winners ?? [];
  const submitted = winners.filter((winner) => winner.submitted);
  const shipped = submitted.filter((winner) => winner.tracking);
  const pending = submitted.length - shipped.length;
  const parcels = readParcels(paste, winners);
  const archived = !!data?.purgedAt || data?.phase === "ended";

  async function run(action: Action | "load") {
    if (busy) return;
    const prompts = {
      draw: "지금 세 부문을 한 번에 추첨하고 당첨자에게 사이트 알림을 보낼까요? 추첨은 되돌릴 수 없습니다.",
      export: (data?.exportedAt ? "" : "다운로드하면 배송지가 확정되어 수정할 수 없습니다.\n") +
        "미발송 " + pending + "건의 개인정보가 포함된 엑셀 파일을 내려받을까요?",
      ship: "운송장번호를 확인하셨나요? " + parcels.items.length + "건을 발송 처리하고 당첨자에게 알림을 보냅니다." +
        (parcels.missing.length ? "\n나머지 " + parcels.missing.length + "건은 미발송으로 남습니다." : ""),
      purge: "배송 완료를 모두 확인하셨나요? 배송 정보와 운송장번호, 응모 메시지를 영구 파기합니다. 복구할 수 없습니다.",
    };
    if (action !== "load" && !window.confirm(prompts[action])) return;

    setBusy(action);
    setError("");
    setMessage("");
    try {
      if (action !== "load") {
        const response = await checked(await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, confirmed: true, items: action === "ship" ? parcels.items : undefined }),
        }));
        if (action === "export") await download(response);
        else {
          const result = await response.json();
          if (!result.ok) throw new Error(result.error || "처리 결과를 확인해 주세요.");
        }
        const messages = {
          draw: "추첨이 완료되었습니다.",
          export: "다운로드를 시작했습니다. 발송 작업 후 파일을 삭제해 주세요.",
          ship: parcels.items.length + "건을 발송 처리했습니다.",
          purge: "서버의 개인정보를 파기했습니다. 다운로드한 파일도 삭제해 주세요.",
        };
        setMessage(messages[action]);
        if (action === "ship" || action === "purge") setPaste("");
      }
    } catch (err) {
      setError(explain(err));
    }
    // Reconcile even after an interrupted download or an ambiguous network error.
    try {
      const latest = await fetchStatus();
      setData(latest);
      if (latest.purgedAt || latest.phase === "ended") setPaste("");
    } catch (err) {
      setData(null);
      setError(explain(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="mx-auto max-w-3xl space-y-4 bg-white px-4 py-7 text-neutral-900 break-keep">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/admin" className="text-sm text-neutral-600 hover:underline">← 관리자</Link>
          <h1 className="mt-2 text-2xl font-bold tracking-tight">양말 이벤트 관리</h1>
          <p className={hint}>응모 2026. 12. 25. ~ 12. 31. · 한국 시간 기준</p>
        </div>
        <button type="button" className={button + " border border-neutral-300 hover:bg-neutral-50"}
          disabled={!!busy} onClick={() => run("load")}>
          {busy === "load" ? "불러오는 중…" : "새로고침"}
        </button>
      </header>

      {(message || error || (busy && busy !== "load")) && (
        <div className="sticky top-20 z-10 rounded-xl bg-white text-sm shadow-sm">
          {busy && <p role="status" className="rounded-xl bg-neutral-100 p-3">처리 중입니다. 잠시만 기다려 주세요.</p>}
          {!busy && message && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-emerald-900">{message}</p>}
          {!busy && error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-rose-800">{error}</p>}
        </div>
      )}

      {data && (
        <>
          <section className="rounded-2xl bg-emerald-950 p-4 text-white sm:p-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold">자동 응모 <span className="ml-1 text-2xl font-bold">{data.entries.toLocaleString("ko-KR")}명</span></h2>
              <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-950">
                {data.purgedAt ? "파기 완료" : phases[data.phase]}
              </span>
            </div>
            <dl className="mt-4 grid gap-2 sm:grid-cols-3">
              {groups.map(({ key, label }) => (
                <div key={key} className="flex items-center justify-between gap-2 rounded-xl bg-white/10 px-3 py-3 sm:block">
                  <dt className="text-sm font-semibold">{label}</dt>
                  <dd className="text-right text-xs text-emerald-100 sm:mt-2 sm:text-left">
                    대상 <strong className="text-base text-white">{data.counts[key].toLocaleString("ko-KR")}명</strong>
                    <span className="block sm:mt-1">{data.drawnAt
                      ? "당첨 " + winners.filter((w) => w.track === key).length + "명"
                      : "최대 " + SOCKS_QUOTAS[key] + "명 추첨"}</span>
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-sm leading-6 text-emerald-100">
              방문이나 한마디 작성 없이도 조건을 충족한 회원은 자동으로 포함됩니다. 첫 1:1 등록 당첨자는 기존 회원 감사상에서 제외합니다.
            </p>
          </section>

          <section className={card}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-bold">1. 당첨자 추첨</h2>
                <p className={hint}>{data.drawnAt
                  ? date(data.drawnAt) + " 추첨 완료 · 총 " + winners.length + "명 당첨"
                  : archived ? "추첨 기간이 종료되었습니다."
                    : "2027년 1월 2일 00:00~8일 23:59(한국 시간)에 관리자가 한 번만 확정합니다. 자동 추첨은 없습니다."}</p>
              </div>
              {!data.drawnAt && !archived && (
                <button type="button" className={primary} disabled={!!busy || !data.canDraw}
                  onClick={() => run("draw")}>당첨자 추첨</button>
              )}
            </div>
            {!archived && (
              <details className="mt-4 border-t border-neutral-100 pt-3">
                <summary className="cursor-pointer py-1 text-sm font-semibold">응모 메시지 · 관리자 전용 (최근 50건)</summary>
                <ul className="mt-2 max-h-60 divide-y divide-neutral-100 overflow-y-auto text-sm text-neutral-700">
                  {data.notes.length === 0 && <li>아직 남긴 메시지가 없습니다.</li>}
                  {data.notes.map((note, index) => <li key={index} className="py-2 whitespace-pre-wrap break-all">{note}</li>)}
                </ul>
              </details>
            )}
          </section>

          {!archived && (
            <>
              <section className={card}>
                <h2 className="font-bold">2. 배송지 확정 및 엑셀 다운로드</h2>
                <p className={hint}>배송지 입력은 1월 9일 23:59까지입니다. 당첨자 전원이 제출하거나 1월 10일이 되면 내려받을 수 있습니다.</p>
                <dl className="my-4 grid grid-cols-3 divide-x divide-neutral-200 rounded-xl bg-neutral-50 py-3 text-center">
                  {[["배송지 미제출", winners.length - submitted.length], ["발송 대기", pending], ["발송 완료", shipped.length]].map(([label, count]) => (
                    <div key={label}>
                      <dt className="text-xs text-neutral-600">{label}</dt>
                      <dd className="mt-1 text-lg font-bold tabular-nums">{count}건</dd>
                    </div>
                  ))}
                </dl>
                <p className="mb-3 text-sm font-medium text-amber-800">{data.exportedAt
                  ? date(data.exportedAt) + " 배송지 확정 · 미발송 건만 다시 받을 수 있습니다."
                  : "처음 내려받으면 배송지가 확정됩니다. 이후에는 수정할 수 없습니다."}</p>
                <button type="button" className={primary} disabled={!!busy || !data.canExport || !pending} onClick={() => run("export")}>
                  {data.exportedAt ? "미발송 엑셀 다시 받기" : "배송지 확정 및 엑셀 다운로드"}
                </button>
                <div className="mt-4 rounded-xl bg-neutral-50 p-3 text-sm leading-6 text-neutral-700">
                  <h3 className="font-semibold text-neutral-900">한진 원클릭 양식 설정 · XLSX</h3>
                  <p>처음 한 번 아래 열 순서로 양식을 설정하세요. 1행은 제목, 2행부터 데이터입니다. 보내는 분은 택배 프로그램에서 설정하세요.</p>
                  <p className="mt-1">A 주문번호 · B 받는 분 · C 휴대폰 · D 우편번호 · E 주소(상세 포함) · F 품목명 · G 수량</p>
                </div>
              </section>

              <section className={card}>
                <h2 className="font-bold">3. 운송장 일괄 등록 및 발송 알림</h2>
                {!data.exportedAt ? (
                  <p className={hint}>배송지를 확정한 뒤 운송장번호를 등록할 수 있습니다.</p>
                ) : pending === 0 ? (
                  <p className={hint}>발송 대기 중인 주문이 없습니다.</p>
                ) : (
                  <>
                    <p id="paste-hint" className={hint}>
                      엑셀에서 주문번호와 운송장번호 두 열만 복사해 붙여넣으세요. 운송장번호는 하이픈 없이 숫자 10~14자리로 입력하세요.
                    </p>
                    <label htmlFor="tracking" className="mt-4 block text-sm font-semibold">주문번호 → 한진 운송장번호</label>
                    <textarea
                      id="tracking" rows={4} aria-describedby="paste-hint" aria-invalid={parcels.errors.length > 0}
                      className="mt-2 block w-full rounded-xl border border-neutral-300 p-3 font-mono text-sm focus:outline-emerald-700"
                      placeholder={"GT26-001\t123456789012\nGT26-002\t123456789013"}
                      value={paste} maxLength={5000} spellCheck={false} autoComplete="off" disabled={!!busy}
                      onChange={(event) => setPaste(event.target.value)}
                    />
                    {parcels.errors.length > 0 && (
                      <ul role="alert" className="mt-2 max-h-32 overflow-y-auto rounded-lg bg-rose-50 p-3 text-sm leading-6 text-rose-800">
                        {parcels.errors.map((problem) => <li key={problem}>{problem}</li>)}
                      </ul>
                    )}
                    <div aria-live="polite" className="my-3 text-sm">
                      <p className="font-semibold">등록 예정 {parcels.items.length}건 · 미입력 {parcels.missing.length}건</p>
                      {parcels.missing.length > 0 && (
                        <p className="mt-1 max-h-28 overflow-y-auto text-neutral-600">
                          미입력 주문번호: {parcels.missing.map((w) => w.orderNo).join(", ")}
                        </p>
                      )}
                    </div>
                    <button type="button" className={primary} disabled={!!busy || parcels.items.length === 0 || parcels.errors.length > 0}
                      onClick={() => run("ship")}>발송 확정 및 알림 보내기</button>
                  </>
                )}
                {shipped.length > 0 && (
                  <details className="mt-4 border-t border-neutral-100 pt-3">
                    <summary className="cursor-pointer py-1 text-sm font-semibold">발송 완료 내역 · {shipped.length}건</summary>
                    <ul className="mt-2 max-h-48 divide-y divide-neutral-100 overflow-y-auto text-sm">
                      {shipped.map((w) => (
                        <li key={w.orderNo} className="flex justify-between gap-2 py-2">
                          <span>{w.orderNo}</span><span>한진 · 끝번호 {w.tracking?.slice(-4)}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </section>
            </>
          )}

          <section className={card}>
            <h2 className="font-bold">4. 배송 완료 확인 및 개인정보 파기</h2>
            {data.purgedAt ? (
              <p className="mt-1 text-sm font-medium text-emerald-800">{date(data.purgedAt)} 파기 완료</p>
            ) : (
              <>
                <p className={hint}>모든 주문의 배송 완료를 확인한 즉시 배송 정보와 운송장번호, 응모 메시지를 파기하세요. 최종 파기 기한은 2027년 2월 1일 00:00입니다.</p>
                <button type="button" className={button + " mt-3 border border-rose-300 text-rose-800 enabled:hover:bg-rose-50"}
                  disabled={!!busy || !data.canPurge} onClick={() => run("purge")}>
                  배송 완료 확인 및 파기
                </button>
              </>
            )}
            <p className="mt-3 text-sm font-medium text-rose-800">내려받은 엑셀 파일과 사본은 별도로 삭제해야 합니다.</p>
          </section>
        </>
      )}
    </main>
  );
}
