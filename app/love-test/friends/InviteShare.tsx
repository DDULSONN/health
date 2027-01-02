"use client";

import { useEffect, useState } from "react";
import { sharePath, type StyleResult, type Channel } from "@/lib/friend-style";
import { call } from "./client";
import f from "./Friend.module.css";

const jsKey = process.env.NEXT_PUBLIC_KAKAO_JS_KEY;
type SDK = { init(key: string): void; isInitialized(): boolean; Share: { sendDefault(options: object): void } };
function sdk() { return (window as Window & { Kakao?: SDK }).Kakao; }
function prepareKakao() {
  if (!jsKey || sdk() || document.getElementById("fs-kakao")) return;
  const script = document.createElement("script");
  script.id = "fs-kakao";
  script.src = "https://t1.kakaocdn.net/kakao_js_sdk/2.8.5/kakao.min.js";
  script.integrity = "sha384-v6JKY3z4FUkWq21oZDHZe74YvuPk/WUrVLrDHTBojHXClOSa3iXy7sCXPY1jkFbj";
  script.crossOrigin = "anonymous";
  script.referrerPolicy = "no-referrer";
  document.head.appendChild(script);
}

const text = "네가 보는 내 연애 스타일 궁금함ㅋㅋ";
const title = "친구가 보는 내 연애 스타일";
export default function InviteShare({ result, owner }: { result: StyleResult; owner: string }) {
  const [message, setMessage] = useState("");
  const [fallback, setFallback] = useState("");
  const [drawing, setDrawing] = useState(false);
  useEffect(prepareKakao, []);
  async function share(channel: Channel) {
    const url = window.location.origin + sharePath(result.id);
    setFallback(""); setMessage("");
    void call("share", { key: owner, channel }).catch(() => {});
    try {
      if (channel === "story") {
        setDrawing(true);
        const { story } = await import("./story");
        setMessage(await story(result, url));
        return;
      }
      const kakao = sdk();
      if (channel === "kakao" && jsKey && kakao) {
        if (!kakao.isInitialized()) kakao.init(jsKey);
        kakao.Share.sendDefault({
          objectType: "feed", content: {
            title: text, description: result.nickname + "의 초대 · 익명 6문항",
            imageUrl: window.location.origin + "/api/friend-style/og/" + result.id,
            imageWidth: 1200, imageHeight: 630, link: { mobileWebUrl: url, webUrl: url },
          }, buttons: [{ title: "친구에게 답하기", link: { mobileWebUrl: url, webUrl: url } }],
        });
        return;
      }
      if (channel !== "copy" && navigator.share) {
        if (channel === "kakao") setMessage("공유 메뉴에서 카카오톡을 선택해 주세요.");
        await navigator.share({ title, text, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setMessage(channel === "kakao" ? "친구 링크를 복사했어요. 카카오톡에 붙여 넣어 주세요." : "친구에게 보낼 링크를 복사했어요.");
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") { setMessage(""); return; }
      if (channel === "story") setMessage("이미지 저장에 실패했어요. 다른 브라우저에서 시도해 주세요.");
      else { setMessage("아래 친구 링크를 복사해서 보내 주세요."); setFallback(url); }
    } finally { setDrawing(false); }
  }
  return <section className={f.share}>
    <h2>{result.count ? "다른 친구에게도 물어볼까?" : "친구 눈에는 어떻게 보일까?"}</h2>
    <p>내 답은 비밀! 친구에게는 질문만 보여요.</p>
    <div>
      <button onClick={() => share("kakao")}>카카오톡 공유</button>
      <button onClick={() => share("copy")}>친구 링크 복사</button>
      <button onClick={() => share("mobile")}>다른 앱에 공유</button>
      <button disabled={drawing} onClick={() => share("story")}>{drawing ? "만드는 중…" : "스토리 이미지 저장"}</button>
    </div>
    <p role="status">{message}</p>
    {fallback && <input readOnly value={fallback} aria-label="친구 참여 링크" onFocus={e => e.target.select()} />}
  </section>;
}
