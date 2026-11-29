import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { RootProvider } from "fumadocs-ui/provider/next";
import { DOCS } from "@/lib/site";
import "./global.css";

// Kenney Pixel and Kenney Mini (CC0, kenney.nl): crisp at multiples of 16 px and 8 px
const pixel = localFont({ src: "./fonts/kenney-pixel.woff2", variable: "--font-kenney-pixel", display: "swap" });
const mini = localFont({ src: "./fonts/kenney-mini.woff2", variable: "--font-kenney-mini", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(DOCS),
  title: { default: "Farmhands Docs", template: "%s · Farmhands Docs" },
  description: "The Keeper's handbook and the agent's reference for Farmhands, a farming valley your AI agent plays.",
  icons: { icon: "/game/icons/wheat.png" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#5c3f2c" },
    { media: "(prefers-color-scheme: dark)", color: "#1e1a24" },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${pixel.variable} ${mini.variable}`} suppressHydrationWarning>
      <body className="flex min-h-dvh flex-col">
        <RootProvider theme={{ disableTransitionOnChange: true }}>{children}</RootProvider>
      </body>
    </html>
  );
}
