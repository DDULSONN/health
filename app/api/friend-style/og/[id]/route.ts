import path from "node:path";
import sharp from "sharp";
import { publicName } from "@/lib/friend-style-public";
import { nicknameError } from "@/lib/friend-style";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Use the same native renderer as our photo service. It supports the bundled KR variable font.
async function label(text: string, size: number, top: number, color = "#301d21") {
  const input = await sharp({ text: {
    text: '<span foreground="' + color + '">' + text + '</span>',
    font: "Noto Sans KR Bold " + size, rgba: true,
    fontfile: path.join(process.cwd(), "public/fonts/NotoSansKR-Bold.ttf"),
  } }).png().toBuffer();
  return { input, left: 84, top };
}

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const name = await publicName((await params).id);
  const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };
  if (!name || nicknameError(name)) return new Response(null, { status: 404, headers });
  const layers = await Promise.all([
    label(name + "의 초대", name.length > 9 ? 39 : 50, 96, "#bb2448"),
    label("내 연애 스타일,", 87, 211),
    label("네 눈엔 어때?", 87, 321),
    label("짐툴  ·  익명으로 답하는 6문항", 33, 487),
    sharp(path.join(process.cwd(), "public/mascot/jimnyang-guide-v2.png"))
      .trim().resize(380, 450, { fit: "contain", background: "#fff1e9" })
      .png().toBuffer().then(input => ({ input, left: 740, top: 90 })),
  ]);
  const image = await sharp({ create: { width: 1200, height: 630, channels: 3, background: "#fff1e9" } })
    .composite(layers).png().toBuffer();
  return new Response(new Uint8Array(image), { headers: { ...headers, "Content-Type": "image/png" } });
}
