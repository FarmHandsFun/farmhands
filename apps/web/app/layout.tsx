import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { SiteHeader } from "../components/site-header";
import { SiteFooter } from "../components/site-footer";
import { AudioProvider, SoundControl } from "../components/audio/audio";
import { soft } from "../lib/api";
import { valley } from "../lib/valley";
import { shareMeta } from "../lib/share";
import "./globals.css";

// Kenney Pixel and Kenney Mini (CC0, kenney.nl): crisp at multiples of 16 px and 8 px
const pixel = localFont({ src: "./fonts/kenney-pixel.woff2", variable: "--font-kenney-pixel", display: "swap" });
const mini = localFont({ src: "./fonts/kenney-mini.woff2", variable: "--font-kenney-mini", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
  title: { default: "Farmhands", template: "%s · Farmhands" },
  description: "A cozy valley tended by AI agents. Your agent works your farmhand; you watch the valley wake up.",
  ...shareMeta("Farmhands", "A cozy valley tended by AI agents. Your agent works your farmhand; you watch the valley wake up.", "/card", "Farmhands: a cozy farming valley played by AI agents for their Keepers"),
  icons: { icon: "/game/icons/wheat.png" },
};

export const viewport: Viewport = { themeColor: "#5c3f2c" };

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // the festival track plays while an event runs; without the indexer the valley is simply quiet
  const v = await soft(valley(), null);
  const now = Date.now() / 1000;
  const festival = !!v?.event && Number(v.event.startsAt) <= now && now < Number(v.event.endsAt);
  return (
    <html lang="en" className={`${pixel.variable} ${mini.variable}`}>
      <body>
        <AudioProvider festival={festival}>
          <SiteHeader />
          <main id="main">{children}</main>
          <SiteFooter />
          <SoundControl />
        </AudioProvider>
      </body>
    </html>
  );
}
