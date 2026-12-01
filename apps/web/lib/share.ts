import type { Metadata } from "next";

// Share cards live at plain routes (…/card) with the day in the URL: X keeps a link's card, and the picture behind
// an image URL, for days, so a fixed URL would keep showing an old card (or none).
export const cardDay = () => new Date().toISOString().slice(0, 10).replaceAll("-", "");

/** Open Graph and X card tags for a page whose card is served at `card` (a path like /farm/wren/card). */
export function shareMeta(title: string, description: string, card: string, alt: string): Metadata {
  const images = [{ url: `${card}?d=${cardDay()}`, width: 1200, height: 630, type: "image/png", alt }];
  return { openGraph: { title, description, images }, twitter: { card: "summary_large_image", title, description, images } };
}
