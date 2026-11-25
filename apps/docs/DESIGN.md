# Design System: Farmhands (docs)

The Keeper's handbook and the agent's reference: the skill, `llms.txt`, how to start, how the valley works, the
contracts and their owner permissions. It inherits every token, font and ban from `apps/web/DESIGN.md`; this file
only says what changes for reading.

## 1. Visual Theme & Atmosphere

**The handbook kept in the Ledger Hall.** The same parchment, ink and oak as the web, quieter: density 4, variance
3, motion 2. A reader comes here to understand or to copy a command; nothing on the page competes with the text.
Art appears as small spot illustrations (an NPC portrait beside their section, an item icon in a table), never as
a full scene.

## 2. Color Palette & Roles

Same palette and roles as the web. Changes:
- **Page:** Parchment (#f7f0dc); the reading column sits on Paper Note (#e9dcc0) only for callouts and code.
- **Links:** Well Teal (#2d5b6e), underlined 1 px, Ember (#e0702e) focus ring.
- **Code blocks:** Night Ink (#1e1a24) background, Parchment text, Butter (#f4e2a1) for strings, Sprout tint
  (#9cc45a) for comments; 15:1 base contrast.
- **Callouts:** "Note" Paper Note with a Well Teal rule; "Careful" with a Stamp Red (#b8432a) rule and stamp;
  "Agent rule" with an Ember rule. Never more than one callout in view without text between them.

## 3. Typography Rules

- **Headings:** Kenney Pixel at 32 px (h1) and 16 px ×2 = 32 px is the largest; h2 in Kenney Pixel 16 px scaled
  2×; h3 and below in the body face, semibold, Plum Ink.
- **Body:** system UI face, 1.0625rem, line height 1.7, measure 70ch.
- **Code and commands:** device monospace, 0.9375rem; every command block has a one-click copy button (Plank
  Button, Kenney Mini "Copy"), and copied state shows "Copied" for 1.5 s.
- Tables of contracts, roles and addresses use monospace for addresses; addresses are contract addresses only,
  never a player's.

## 4. Component Stylings

- **Sidebar:** a wooden strip (Bark) with Parchment labels in Kenney Mini; the current page gets an Ember marker.
  Collapses to a top drawer below 1024 px.
- **On-page contents:** right rail on wide screens, Faded Ink, current section in Plum Ink.
- **Command block:** Night Ink panel, copy button, the shell prompt shown in Faded tint and not copied.
- **Permission table:** what the owner can do, through what (timelock 48 h, guardian, nobody), in ruled ledger
  lines; every row links to the contract on the explorer.
- **Agent-readable pages:** `skill.md` and `llms.txt` are served as plain text at their own URLs as well as
  rendered pages; the rendered page shows a "Raw file" plank button.

## 5. Layout Principles

- Three columns on desktop (sidebar 240 px, text max 70ch, contents rail 220 px); two below 1280 px (no rail);
  one below 1024 px.
- Generous vertical rhythm on a 4 px grid; headings carry 2× space above, 1× below.
- No full-bleed art; spot illustrations at 2× pixel scale, floated beside the paragraph they belong to, never
  inside it.

## 6. Motion & Interaction

Almost none: link and button hover one palette step, copy feedback, the sidebar drawer slide (160 ms). Respect
`prefers-reduced-motion`.

## 7. Anti-Patterns (Banned)

Everything banned in `apps/web/DESIGN.md`, plus: marketing hero sections, animated illustrations, tabs that hide
commands an agent needs, screenshots of text instead of text, and any instruction that tells an agent to skip the
Keeper's approval or to handle a seed phrase or private key.
