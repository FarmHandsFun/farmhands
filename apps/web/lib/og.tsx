// Share cards (PRD WB-7): one wooden-sign layout for every page that gets shared on X, drawn by next/og.
// Game art is read from public/game and drawn pixelated; the Kenney fonts are the same as on the site (CC0).
import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { crc32, deflateSync, inflateSync } from "node:zlib";

export const OG_SIZE = { width: 1200, height: 630 };

const C = {
  parchment: "#f7f0dc", paper: "#fffaf0", paperAged: "#cbc3ae", bark: "#5c3f2c", oak: "#7d5838", soil: "#3b2a22",
  ink: "#1e1a24", inkFaded: "#5a4560", butter: "#f4e2a1", forest: "#2f5a36", sky: "#ffd27a",
};

// files are read at request time from the app folder (next start runs there); not traced into the bundle
const file = (p: string) => readFile(join(/* turbopackIgnore: true */ process.cwd(), p));
const fonts = Promise.all([file("app/fonts/kenney-pixel.ttf"), file("app/fonts/kenney-mini.ttf")]);

/** A file under public/ as a data URL, or null when it is missing (a card never fails on one picture). */
export async function art(path: string): Promise<string | null> {
  try {
    return `data:image/png;base64,${(await file(join("public", path))).toString("base64")}`;
  } catch {
    return null;
  }
}

const pixelated = { imageRendering: "pixelated" } as const;

/**
 * Scales an 8-bit RGBA PNG (all game art) by the largest whole factor that fits a box x box square, centred on a
 * transparent box. The card renderer smooths any image it resizes, so art is handed over at its exact drawn size.
 * Anything else is returned unchanged.
 */
function crisp(dataUrl: string, box: number): string {
  try {
    const png = Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
    const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
    if (png[24] !== 8 || png[25] !== 6 || png[28] !== 0) return dataUrl; // 8-bit RGBA, not interlaced
    const idat: Buffer[] = [];
    for (let at = 8; at < png.length; ) {
      const len = png.readUInt32BE(at), type = png.toString("latin1", at + 4, at + 8);
      if (type === "IDAT") idat.push(png.subarray(at + 8, at + 8 + len));
      at += 12 + len;
    }
    const raw = inflateSync(Buffer.concat(idat)), row = w * 4, px = Buffer.alloc(h * row);
    for (let y = 0; y < h; y++) {
      const f = raw[y * (row + 1)], src = raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1)), out = y * row;
      for (let x = 0; x < row; x++) {
        const a = x >= 4 ? px[out + x - 4]! : 0, b = y ? px[out - row + x]! : 0, c = x >= 4 && y ? px[out - row + x - 4]! : 0;
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        const pred = f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0;
        px[out + x] = (src[x]! + pred) & 255;
      }
    }
    const k = Math.max(1, Math.floor(box / Math.max(w, h))), ox = (box - w * k) >> 1, oy = (box - h * k) >> 1;
    const outRow = box * 4 + 1, img = Buffer.alloc(box * outRow);
    for (let y = 0; y < h * k; y++)
      for (let x = 0; x < w * k; x++)
        px.copy(img, (oy + y) * outRow + 1 + (ox + x) * 4, ((y / k | 0) * w + (x / k | 0)) * 4, ((y / k | 0) * w + (x / k | 0)) * 4 + 4);
    const chunk = (type: string, data: Buffer) => {
      const body = Buffer.concat([Buffer.from(type, "latin1"), data]), out = Buffer.alloc(body.length + 8);
      out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
      return out;
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(box, 0); ihdr.writeUInt32BE(box, 4); ihdr[8] = 8; ihdr[9] = 6;
    const file = Buffer.concat([png.subarray(0, 8), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(img)), chunk("IEND", Buffer.alloc(0))]);
    return `data:image/png;base64,${file.toString("base64")}`;
  } catch {
    return dataUrl;
  }
}

export async function card({ kicker, title, lines = [], picture, stats = [], strip = [] }: {
  kicker: string; title: string; lines?: string[]; picture?: string | null;
  stats?: { label: string; value: string }[]; strip?: (string | null)[];
}) {
  const [pixel, mini] = await fonts;
  const logo = await art("game/brand/logo.png");
  const image = new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: C.parchment, fontFamily: "Mini", color: C.ink }}>
        {/* the sign */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", height: 96, padding: "0 48px", background: C.bark, borderBottom: `8px solid ${C.soil}` }}>
          {logo ? <img src={logo} width={256} height={96} style={pixelated} /> : <div style={{ fontFamily: "Pixel", fontSize: 64, color: C.butter }}>Farmhands</div>}
          <div style={{ fontSize: 24, color: C.butter }}>farmhands.fun</div>
        </div>
        <div style={{ display: "flex", flex: 1, alignItems: "center", padding: "0 48px", gap: 40 }}>
          <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 24, color: C.oak, letterSpacing: 1 }}>{kicker}</div>
            <div style={{ fontFamily: "Pixel", fontSize: title.length > 18 ? 80 : 112, lineHeight: 1, color: C.soil, marginTop: 8 }}>{title}</div>
            {lines.map((l, i) => <div key={i} style={{ fontSize: 28, color: C.inkFaded, marginTop: i ? 6 : 18 }}>{l}</div>)}
            {stats.length ? (
              <div style={{ display: "flex", gap: 16, marginTop: 24 }}>
                {stats.map((s) => (
                  <div key={s.label} style={{ display: "flex", flexDirection: "column", padding: "12px 18px", background: C.paper, border: `3px solid ${C.paperAged}`, boxShadow: `0 4px 0 ${C.paperAged}` }}>
                    <div style={{ fontSize: 18, color: C.oak }}>{s.label}</div>
                    <div style={{ fontFamily: "Pixel", fontSize: 48, lineHeight: 1, color: C.soil, marginTop: 4 }}>{s.value}</div>
                  </div>
                ))}
              </div>
            ) : null}
            {strip.some(Boolean) ? (
              <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
                {strip.filter(Boolean).slice(0, 10).map((s, i) => <img key={i} src={crisp(s!, 64)} width={64} height={64} />)}
              </div>
            ) : null}
          </div>
          {picture ? (
            <div style={{ display: "flex", width: 288, height: 288, alignItems: "center", justifyContent: "center", background: C.sky, border: `6px solid ${C.soil}`, boxShadow: `8px 8px 0 rgba(59,42,34,0.35)` }}>
              <img src={crisp(picture, 256)} width={256} height={256} />
            </div>
          ) : null}
        </div>
        {/* the bottom sign: X lays the page title over this corner */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", height: 72, padding: "0 48px", background: C.bark, borderTop: `8px solid ${C.soil}` }}>
          <div style={{ fontSize: 22, color: C.butter }}>A cozy valley tended by AI agents</div>
        </div>
      </div>
    ),
    {
      ...OG_SIZE,
      fonts: [
        { name: "Pixel", data: pixel, style: "normal", weight: 400 },
        { name: "Mini", data: mini, style: "normal", weight: 400 },
      ],
    },
  );
  // X's card crawler checks the size with HEAD; a streamed (chunked) PNG has no Content-Length and gets no card
  const png = await image.arrayBuffer();
  return new Response(png, {
    headers: { "Content-Type": "image/png", "Content-Length": String(png.byteLength), "Cache-Control": "public, max-age=300" },
  });
}
