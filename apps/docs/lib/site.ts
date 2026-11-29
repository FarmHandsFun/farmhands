// where the rest of Farmhands lives; set at deploy, local dev defaults otherwise
export const WEB = process.env.NEXT_PUBLIC_WEB_URL ?? "http://localhost:3000";
export const DOCS = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3001";
