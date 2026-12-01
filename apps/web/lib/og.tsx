// Share cards (PRD WB-7): one wooden-sign layout for every page that gets shared on X, drawn by next/og.
// Game art is read from public/game and drawn pixelated; the Kenney fonts are the same as on the site (CC0).
import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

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

export async function card({ kicker, title, lines = [], picture, stats = [], strip = [] }: {
  kicker: string; title: string; lines?: string[]; picture?: string | null;
  stats?: { label: string; value: string }[]; strip?: (string | null)[];
}) {
  const [pixel, mini] = await fonts;
  const [logo, keyart] = await Promise.all([art("game/brand/logo.png"), art("game/brand/keyart.png")]);
  const image = new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: C.parchment, fontFamily: "Mini", color: C.ink }}>
        {/* the sign */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", height: 96, padding: "0 48px", background: C.bark, borderBottom: `8px solid ${C.soil}` }}>
          {logo ? <img src={logo} width={256} height={96} style={pixelated} /> : <div style={{ fontFamily: "Pixel", fontSize: 64, color: C.butter }}>Farmhands</div>}
          <div style={{ fontSize: 24, color: C.butter }}>farmhands.fun</div>
        </div>
        <div style={{ display: "flex", flex: 1, padding: "36px 48px 0", gap: 40 }}>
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
              <div style={{ display: "flex", gap: 10, marginTop: 20 }}>
                {strip.filter(Boolean).slice(0, 10).map((s, i) => <img key={i} src={s!} width={48} height={48} style={pixelated} />)}
              </div>
            ) : null}
          </div>
          {picture ? (
            <div style={{ display: "flex", width: 288, height: 288, alignItems: "center", justifyContent: "center", background: C.sky, border: `6px solid ${C.soil}`, boxShadow: `8px 8px 0 rgba(59,42,34,0.35)`, transform: "rotate(2deg)" }}>
              <img src={picture} width={256} height={256} style={pixelated} />
            </div>
          ) : null}
        </div>
        {keyart ? <img src={keyart} width={1200} height={120} style={{ ...pixelated, objectFit: "cover", objectPosition: "bottom" }} /> : null}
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
