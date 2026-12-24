"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { fetchClientJson } from "@/lib/client-json-request";
import { ONE_ON_ONE_ONBOARDING_HREF } from "@/lib/dating-onboarding-entry";
import { SOCKS_QUOTAS, SOCKS_TOTAL, type SocksAddress, type SocksStatus, type SocksTrack } from "@/lib/socks-event";
import { SocksArt } from "./SocksArt";
import s from "./SocksEvent.module.css";

const endpoint = "/api/events/socks";
const tracks: Record<SocksTrack, { title: string; count: number; rule: string }> = {
  thanks: { title: "기존 회원 감사상", count: SOCKS_QUOTAS.thanks, rule: "12월 25일 전에 가입했다면 프로필이 없어도 자동 응모돼요." },
  first: { title: "첫 1:1 도전상", count: SOCKS_QUOTAS.first, rule: "기존 회원이 이벤트 기간에 1:1 프로필을 처음 등록하면 도전상에도 자동 응모돼요." },
  welcome: { title: "신규 회원 환영상", count: SOCKS_QUOTAS.welcome, rule: "이벤트 기간에 가입하고 오픈카드나 1:1 프로필을 등록하면 자동 응모돼요." },
};

type ApiError = { ok: false; error: string };
type State = "loading" | "guest" | ApiError | SocksStatus;
type Winner = NonNullable<SocksStatus["winner"]>;
type Action = { action: "note"; note: string } | { action: "address"; address: SocksAddress; consent: true };
type Editor = { saving: boolean; save: (action: Action) => void };

async function readStatus(signal: AbortSignal): Promise<State> {
  const { response, body } = await fetchClientJson<SocksStatus | ApiError>(endpoint, { cache: "no-store", signal });
  if (response.status === 401) return "guest";
  if (body && (response.ok || !body.ok)) return body;
  return { ok: false, error: "참여 정보를 확인하지 못했어요." };
}

export function SocksEvent() {
  const [state, setState] = useState<State>("loading");
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function refresh() {
    setState("loading");
    setAttempt(n => n + 1);
    setError("");
  }

  useEffect(() => {
    const controller = new AbortController();
    readStatus(controller.signal).then(result => {
      if (!controller.signal.aborted) setState(result);
    }).catch(() => {
      if (!controller.signal.aborted) setState({ ok: false, error: "연결이 지연되고 있어요." });
    });
    function restore(event: PageTransitionEvent) {
      if (event.persisted) refresh();
    }
    window.addEventListener("pageshow", restore);
    return () => {
      controller.abort();
      window.removeEventListener("pageshow", restore);
    };
  }, [attempt]);

  async function save(action: Action) {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const { response, body } = await fetchClientJson<{ ok: true } | ApiError>(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action),
      });
      if (response.status === 401) setState("guest");
      else if (response.ok && body?.ok) refresh();
      else setError(body && !body.ok ? body.error : "저장하지 못했어요. 다시 시도해 주세요.");
    } catch {
      setError("저장 결과를 확인하지 못했어요. 네트워크 연결을 확인해 주세요.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className={s.page}>
      <article className={s.card}>
        <header className={s.hero}>
          <p className="text-xs font-bold tracking-wide text-[#ffdb83] sm:text-sm">짐툴 연말 이벤트 · 12.25 – 12.31</p>
          <h1>양말은 제가<br />짝 맞춰드릴게요</h1>
          <p className="mt-3 w-3/5 pb-2 text-[clamp(12px,3.6vw,16px)] leading-relaxed">
            일반사람이 직접 만든 스포츠 양말,<br />
            <strong className="text-[#ffdb83]">최대 {SOCKS_TOTAL}분께 한 켤레씩</strong> 선물해요.
          </p>
          <SocksArt className={s.art} />
        </header>
        <div className="px-5 pb-6 sm:px-8">
          <section aria-label="내 참여 정보" aria-busy={saving || state === "loading"} className="py-6 text-center text-sm leading-6">
            {state === "loading" ? <p role="status">참여 정보를 확인하고 있어요…</p>
              : state === "guest" ? <Guest />
              : !state.ok ? <><p role="alert">{state.error}</p><button className={s.textLink} onClick={refresh}>다시 확인하기</button></>
              : state.phase === "ended" ? (
                <p className="font-bold">{state.winner ? tracks[state.winner.track].title + "에 당첨되셨어요. 배송 정보 조회 기간이 끝났어요." : "이벤트가 종료되었어요. 함께해 주셔서 감사합니다!"}</p>
              ) : state.winner ? <Shipping winner={state.winner} save={save} saving={saving} />
              : <Entry status={state} save={save} saving={saving} />}
            {error ? (
              <div className="mt-2">
                <p role="alert" className="text-[#b02637]">{error}</p>
                <button onClick={refresh} className={s.textLink}>참여 상태 새로고침</button>
              </div>
            ) : null}
          </section>
          <Rules status={typeof state === "object" && state.ok ? state : null} />
        </div>
      </article>
    </main>
  );
}

function Rules({ status }: { status: SocksStatus | null }) {
  return (
    <section className="border-t border-dashed border-[#d9d2be] pt-5">
      <h2 className="text-lg font-extrabold">누구에게 드리나요?</h2>
      <ul className="mt-2 divide-y divide-[#eee9db]">
        {Object.entries(tracks).map(([key, track]) => (
          <li key={key} className="py-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[15px] font-bold">{track.title}</h3>
              {status?.entered && (status.phase === "open" || status.phase === "closed") && status.eligible.some(id => id === key) ? (
                <span className="rounded-md bg-[#def2e3] px-1.5 py-0.5 text-xs font-bold text-[#17553b]">
                  추첨 대상
                </span>
              ) : null}
              <strong className="ml-auto text-[#ad293c]">{track.count}명</strong>
            </div>
            <p className="mt-1 text-sm leading-5 text-[#556159]">{track.rule}</p>
          </li>
        ))}
      </ul>
      <div className="mt-2 rounded-xl bg-[#f8f5eb] p-4 text-[13px] leading-[1.65] text-[#50594f]">
        <p><b>이벤트</b> 2026. 12. 25. 00:00 ~ 12. 31. 23:59</p>
        <p><b>추첨</b> 2027. 1. 2. ~ 1. 8. 중 운영자가 한 번 진행해요.</p>
        <p><b>배송지 입력</b> 1. 9. 23:59까지 (한국 시간 기준)</p>
        <p className="mt-2">이 페이지에 오지 않아도 조건에 맞으면 무료로 자동 응모돼요. 추첨 시점에 탈퇴했거나 이용이 제한된 계정은 제외돼요.</p>
        <p className="mt-1">도전상과 환영상은 기간 내에 등록한 프로필이 추첨 때까지 유효해야 해요. 도전상을 먼저 추첨하고, 당첨자는 감사상 추첨에서 제외해요.</p>
        <p className="mt-1">당첨자에게 짐툴 알림을 보내드려요. 기한 안에 배송지를 입력하지 않으면 선물을 받을 수 없어요.</p>
      </div>
    </section>
  );
}

function Guest() {
  return (
    <>
      <p className="mb-3 font-semibold">조건에 맞으면 별도 신청 없이 자동 응모돼요.</p>
      <Link className={s.primary} href="/login?next=%2Fevents%2Fsocks">로그인하고 참여 확인하기</Link>
      <Link className={s.textLink} href="/signup">처음이라면 회원가입</Link>
    </>
  );
}

function Shipping({ winner, save, saving }: Editor & { winner: Winner }) {
  const [editing, setEditing] = useState(!winner.submitted);
  const { address, editable, submitted, tracking } = winner;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (data.get("consent") !== "yes") return;
    const value = (key: keyof SocksAddress) => String(data.get(key) ?? "").trim();
    save({
      action: "address",
      consent: true,
      address: { name: value("name"), phone: value("phone"), zip: value("zip"), address: value("address"), detail: value("detail") },
    });
  }
  return (
    <>
      <h2 className="text-xl font-extrabold">{tracks[winner.track].title} 당첨!</h2>
      {tracking ? (
        <>
          <p className="mt-2 mb-3">한진택배 운송장 번호 <b className="select-all">{tracking}</b></p>
          <a className={s.primary} target="_blank" rel="noreferrer"
            href={`https://www.hanjin.com/kor/CMS/DeliveryMgr/WaybillResult.do?mCode=MN038&schLang=KR&wblnumText2=${encodeURIComponent(tracking)}`}>
            배송 조회하기 <span className="sr-only">(새 창)</span>
          </a>
        </>
      ) : !editable ? (
        <p className="mt-2">{submitted ? "배송지가 접수됐어요. 운송장이 등록되면 이곳에서 확인할 수 있어요." : "배송지 입력 기한이 지났어요."}</p>
      ) : !editing ? (
        <>
          <p className="mt-2 mb-3" role="status">배송지가 저장됐어요. 배송 준비 전까지 수정할 수 있어요.</p>
          <button className={s.secondary} onClick={() => setEditing(true)}>배송지 확인 · 수정</button>
        </>
      ) : (
        <form method="post" onSubmit={submit} className="mt-2">
          <p>1월 9일 23:59까지 선물 받을 곳을 입력해 주세요.</p>
          <fieldset disabled={saving} className="mt-4 grid min-w-0 gap-3 text-left font-semibold">
            <legend className="sr-only">배송지 정보</legend>
            <label>받는 분
              <input className={s.field} name="name" autoComplete="shipping name" required minLength={2} maxLength={30} defaultValue={address?.name} />
            </label>
            <label>휴대폰 번호
              <input className={s.field} name="phone" type="tel" autoComplete="shipping tel-national" required maxLength={13}
                pattern="010-?[0-9]{4}-?[0-9]{4}" placeholder="010-1234-5678" title="010으로 시작하는 휴대폰 번호 11자리" defaultValue={address?.phone} />
            </label>
            <div className="flex items-end gap-3">
              <label className="min-w-0 flex-1">우편번호
                <input className={s.field} name="zip" autoComplete="shipping postal-code" inputMode="numeric" required maxLength={5}
                  pattern="[0-9]{5}" placeholder="숫자 5자리" defaultValue={address?.zip} />
              </label>
              <a className={s.textLink} href="https://www.juso.go.kr/" target="_blank" rel="noreferrer">우편번호 찾기 ↗<span className="sr-only">(새 창)</span></a>
            </div>
            <label>기본 주소
              <input className={s.field} name="address" autoComplete="shipping address-line1" required minLength={5} maxLength={120}
                placeholder="시·군·구, 도로명과 건물 번호" defaultValue={address?.address} />
            </label>
            <label>상세 주소
              <input className={s.field} name="detail" autoComplete="shipping address-line2" required maxLength={100}
                placeholder="동·호수 등 (없으면 ‘없음’)" defaultValue={address?.detail} />
            </label>
            <p id="socks-privacy" className="rounded-xl bg-[#f8f5eb] p-3 text-[13px] leading-5 font-normal">
              짐툴은 선물 배송을 위해 받는 분의 이름, 휴대폰 번호, 우편번호와 주소를 수집·이용하고 한진택배에 전달해요.
              배송 완료 후 관리자가 정리할 때 삭제하며, 늦어도 2027년 2월 1일까지 삭제해요.
              동의를 거부할 수 있으나, 동의하지 않으면 선물을 보낼 수 없어요.
            </p>
            <label className="flex min-h-11 cursor-pointer items-center gap-2">
              <input required type="checkbox" name="consent" value="yes" aria-describedby="socks-privacy" className="size-5 shrink-0 accent-[#175340]" />
              개인정보 수집·이용 및 배송사 전달에 동의합니다 (필수)
            </label>
            <button type="submit" className={s.primary}>{saving ? "저장 중…" : "배송지 저장하기"}</button>
            {submitted ? <button type="button" className={s.secondary} onClick={() => setEditing(false)}>수정 취소</button> : null}
          </fieldset>
        </form>
      )}
    </>
  );
}

function OptionalNote({ save, saving }: Editor) {
  const [text, setText] = useState("");
  const note = text.replace(/\s+/g, " ").trim();
  return (
    <details className="mt-2">
      <summary className="cursor-pointer py-3 font-semibold text-[#216452]">일반사람에게 한마디 남기기 (선택)</summary>
      <form method="post" className="text-left" onSubmit={event => {
        event.preventDefault();
        if (note) save({ action: "note", note });
      }}>
        <p id="socks-note-info" className="text-[13px] leading-5">
          한 번만 보낼 수 있고 당첨 확률에는 영향이 없어요. 관리자만 확인해요. 연락처나 주소는 적지 마세요.
        </p>
        <label className="block py-3 text-[13px] font-semibold">
          한마디 (160자 이내)
          <textarea aria-describedby="socks-note-info" className={s.field} name="note" maxLength={160} rows={2} required
            value={text} onChange={event => setText(event.target.value)} disabled={saving} />
        </label>
        <button className={s.primary} disabled={saving || !note} type="submit">{saving ? "보내는 중…" : "한마디 보내기"}</button>
      </form>
    </details>
  );
}

function Entry({ status, save, saving }: Editor & { status: SocksStatus }) {
  const { entered, phase, eligible, existing, noteSent } = status;
  if (phase === "before") return <p className="font-bold">12월 25일부터 조건에 맞으면 자동 응모돼요.</p>;
  if (phase === "drawn") {
    return entered ? (
      <><h2 className="text-lg font-bold">아쉽게도 이번에는 당첨되지 않았어요.</h2><p>참여해 주셔서 고맙습니다. 새해 복 많이 받으세요!</p></>
    ) : <p className="font-bold">연말 이벤트가 끝났어요.</p>;
  }
  if (!entered || !eligible.length) {
    if (phase === "closed" || existing) return <p className="font-bold">이번 이벤트의 추첨 대상이 아니에요.</p>;
    return (
      <>
        <h2 className="text-lg font-bold">프로필을 등록하면 자동 응모돼요</h2>
        <p className="mt-1 mb-4">12월 31일까지 오픈카드나 1:1 프로필을 하나만 등록해도 환영상 추첨 대상이 돼요.</p>
        <Link className={s.primary} href="/onboarding/dating" prefetch={false}>프로필 등록하러 가기</Link>
      </>
    );
  }
  return (
    <>
      <div className="rounded-2xl bg-[#edf5ee] px-3 py-4">
        <h2 className="text-lg font-extrabold">자동 응모됐어요!</h2>
        <p className="mt-1 font-semibold text-[#216452]">{eligible.map(id => tracks[id].title).join(" · ")}</p>
        <p className="mt-1 text-[13px] leading-5">따로 신청하지 않아도 돼요.<br />추첨 후 당첨자에게 짐툴 알림을 보내드려요.</p>
      </div>
      {phase === "open" && existing && !eligible.includes("first") ? (
        <Link href={ONE_ON_ONE_ONBOARDING_HREF} prefetch={false} className={s.textLink}>1:1이 처음이라면 프로필 등록하기</Link>
      ) : null}
      {phase === "open" && (noteSent
        ? <p role="status" className="mt-3">한마디를 보냈어요. 고맙습니다!</p>
        : <OptionalNote save={save} saving={saving} />)}
    </>
  );
}
