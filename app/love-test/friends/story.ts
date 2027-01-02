import type { StyleResult } from "@/lib/friend-style";
import { portraits } from "@/lib/friend-style";

// Render a public invitation only. Never put a management link, answers or totals in the story.
export async function story(result: Pick<StyleResult, "nickname" | "own">, url: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1920;
  const c = canvas.getContext("2d");
  if (!c) throw new Error("Canvas unavailable");
  const cat = new Image();
  cat.src = portraits[result.own].cat;
  const [qr] = await Promise.all([import("qrcode"), cat.decode(), document.fonts.ready]);
  const code = await qr.toCanvas(url, { width: 296, margin: 4, errorCorrectionLevel: "M", color: { dark: "#281c1f" } });
  function box(x: number, y: number, w: number, h: number, radius: number, color: string) {
    if (!c) return;
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(x, y, w, h, radius);
    c.fill();
  }
  function label(value: string, y: number, size: number, color = "#301d21") {
    if (!c) return;
    c.textAlign = "center";
    c.fillStyle = color;
    c.font = "bold " + size + "px system-ui, sans-serif";
    c.fillText(value, 540, y, 884);
  }
  const berry = "#c91e46";
  box(0, 0, 1080, 1920, 0, "#fff2e9");
  box(367, 246, 346, 86, 43, berry);
  label("짐툴  /  친구 테스트", 303, 35, "#fff");
  label(result.nickname + "의 연애 스타일", 451, 58, berry);
  label("네 눈엔 어때?", 590, 117);
  const scale = Math.min(620 / cat.naturalWidth, 512 / cat.naturalHeight) *
    (cat.src.includes("guide-v2") ? 1.72 : 1);
  const w = cat.naturalWidth * scale;
  c.drawImage(cat, (1080 - w) / 2, 875 - cat.naturalHeight * scale / 2, w, cat.naturalHeight * scale);
  box(100, 1177, 880, 454, 64, "#fff");
  label("익명으로 골라 줘  ·  딱 6문항", 1264, 48);
  c.drawImage(code, 392, 1284);
  label(new URL(url).hostname, 1600, 34, berry);
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("PNG unavailable");
  const file = new File([blob], "gymtools-friend-story.png", { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return "공유 메뉴에서 이미지 저장 또는 스토리를 선택해 주세요."; }
    catch (e) { if (e instanceof Error && e.name === "AbortError") return ""; }
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  return "저장한 이미지를 스토리에 올리고 친구 링크를 스티커로 붙여 보세요.";
}
