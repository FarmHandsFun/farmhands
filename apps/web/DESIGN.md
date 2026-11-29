# Design System: Farmhands (web)

The valley's window: where a Keeper watches their farmhand work, walks the shared valley, reads the Mayor's
decrees and checks Market Row. Every screen is built from this file. `apps/docs/DESIGN.md` inherits it.

## 1. Visual Theme & Atmosphere

**A lantern-lit village ledger.** Warm parchment pages, oak and plank frames, ink stamps and pinned notes,
around a living pixel-art valley of stitched-cloth farmhands. Cozy, handmade, a little uncanny in a gentle way
(the farmhands are rag dolls with button eyes and visible stitches), never cute-sugary.

- **Density 5 — "Village Notice Board".** Calm pages with room to breathe; data screens (Market Row, leaderboards)
  go denser, like a well-kept ledger, never a trading terminal.
- **Variance 6 — "Offset, hand-placed".** Panels sit slightly off a strict grid the way notes are pinned to a
  board: asymmetric splits, a world scene beside text, never a centered hero and three equal cards.
- **Motion 5 — "Stepped and alive".** Sprites animate frame by frame; the UI moves briefly and calmly. Something is
  always gently alive on screen (a farmhand working, smoke from a chimney, a lantern flicker), never everything at
  once.

The world is the hero: real game assets rendered crisp, at whole-number scales, are the main imagery of every
page. No stock photos, no 3D renders, no gradients standing in for art.

Genre reference, not a model: browser pixel farming games (for example pixels.xyz) show how a world, a HUD and a
clear "start playing" path fit on one page. Farmhands takes none of their look: no saturated purple fields,
no lime buttons, no pixel font for body text, no token or staking talk.

## 2. Color Palette & Roles

All colors come from the locked 45-color Farmhands palette (`assets/palette/farmhands.hex`). Nothing outside it.

**Surfaces**
- **Parchment** (#f7f0dc): page background, the default canvas.
- **Paper Note** (#e9dcc0): panels, cards, tooltips, pinned notes.
- **Aged Paper** (#cbc3ae): dividers on paper, disabled fills, table stripes.
- **Bark** (#5c3f2c): wooden frames, the top bar, primary nav.
- **Oak** (#7d5838) and **Honey Wood** (#a3784c): wood highlights and bevels (from the 9-slice UI kit).
- **Night Ink** (#1e1a24): the world canvas behind the map at night, the footer. Never pure black.

**Text**
- **Ink** (#1e1a24): primary text. 15.0:1 on Parchment.
- **Plum Ink** (#3d2f45): headings on paper. 10.9:1 on Parchment.
- **Faded Ink** (#5a4560): secondary text, metadata, timestamps. 7.5:1 on Parchment, 6.3:1 on Paper Note.
- **Butter** (#f4e2a1) and **Parchment** on wood or night: text inside wooden frames (8.4:1 on Bark).

**The one accent**
- **Ember** (#e0702e): the single action color. Primary buttons ("Start farming"), the Ember bar, the active
  tab. Never a focus ring: Ember is under 3:1 on every light surface (2.8 on Parchment, 2.4 on Paper). Text on Ember is always Ink (5.3:1). Named for the game's energy, so the color means "act".

**Focus ring** (one rule, `:focus-visible` in `globals.css`): 2 px Ink with a 2 px offset (15:1 on Parchment,
12.6:1 on Paper). Inside wood or night chrome (`.on-dark`) it turns Butter (7.4:1 on Bark). The skip link is the
first stop on every page and slides into view on focus.

**Game states** (meaning only, never decoration)
- **Sprout Green** (#457a3c): growing, healthy, a done step. Fill and art only: as text it sits at 4.496:1, just
  under the line.
- **Forest** (#2f5a36): Sprout's text color (kickers, the "Can fill" stamp). 7.0:1 on Parchment, 5.9:1 on Paper.
- **Harvest Gold** (#e8c872): ready to harvest, rewards, Gold tier. Fill only, with Ink text.
- **Stamp Red** (#b8432a): risks, warnings, errors, "sold", overloaded. 4.8:1 on Parchment. As text on Paper use
  its ink step `--stamp-ink` (#7a2a22, 7.1:1); the bright step drops to 3.99 there.
- **Well Teal** (#2d5b6e): links, Market Row bids, information. 6.5:1 on Parchment.
- **Clay** (#c06a3e): Market Row asks.
- Tier ribbons: Bronze (#c06a3e), Silver (#c4bfc2), Gold (#e8c872).

**Banned:** purple/blue neon, glows, gradients on text, any color outside the palette, pure black or pure white
(use Night Ink and Parchment), more than one accent on a screen.

## 3. Typography Rules

- **Display: Kenney Pixel** (CC0, Kenney Fonts). Page titles, panel headers, signboards, building names, big
  numbers in the HUD. Rendered only at whole multiples of its pixel grid (16, 32, 48 px) with font smoothing off,
  so every glyph stays crisp. Tracking 0. Never used for paragraphs.
- **Labels: Kenney Mini** (CC0). Buttons, tabs, badges, item counts, small caps-like labels at 16 px.
- **Body: the device's own UI font** (`system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`). Paragraphs,
  descriptions, dialogue, docs. 1rem minimum, line height 1.6, measure 65ch. No font file to license.
- **Numbers: the device's monospace** (`ui-monospace, "SF Mono", Menlo, Consolas, monospace`) with
  `font-variant-numeric: tabular-nums` for prices, quantities, timers, block numbers, so columns line up.
- Hierarchy comes from the pixel display face, weight and Plum vs Faded Ink, not from huge sizes. Headlines scale
  with `clamp()` but snap to 32 or 48 px for the pixel face.
- NPC dialogue is set in the body face inside a paper speech note with the NPC's 64 px portrait.
- **Banned:** Inter, any serif, pixel fonts for running text, fake pixel fonts made by blurring, all-caps
  paragraphs.

## 4. Component Stylings

- **Wooden Button** (primary): 9-slice from `assets/ui/kit`, Ember fill inset, Ink label in Kenney Mini. Hard
  2 px bottom edge in Soil (#3b2a22); on press it moves down 2 px and the edge disappears (a real push). Hover
  lifts the fill one palette step. No glow, no blur shadow, no custom cursor. One primary per view.
- **Plank Button** (secondary): Paper Note fill, Bark 2 px border, Plum Ink label. Same push.
- **Paper Note** (card): Paper Note fill, 2 px Aged Paper border, square corners with a 2 px pixel notch, a hard
  4 px Bark-tinted offset shadow (`0 4px 0 #a89f8a`, never blurred). Used when a thing is a thing (an order, an
  errand, a bundle); lists in dense screens use ruled lines instead.
- **Wood Panel** (frame): `assets/ui/panel_wood.png` 9-slice for the HUD, the world frame and modals.
- **Ink Stamp** (badge): small rotated (-3° to 3°, fixed per item, never random per render) stamp with a 2 px
  border in the state color; "READY", "SOLD", "NEW", tier names.
- **Item Chip:** 32 px icon (16 px art at 2×) + quantity in monospace. The item name is written beside the icon wherever
  space allows (Pack); a bare icon keeps the name for screen readers. Never a hover-only tooltip.
- **Slot Tile:** a work slot drawn from `assets/slots` at its growth stage, a thin progress rail under it (Sprout
  Green growing, Harvest Gold ready) and the time left in monospace.
- **Ember Bar:** segmented pixel bar, Ember fill on Soil, 10 segments, current/100 in monospace beside it.
- **Valley Map:** the shared world, full screen under the site bar, with a camera. Drag follows the pointer 1:1 and rubber-bands
  at the edges; release keeps the drag's speed and springs back inside (none of that under reduced motion). Zoom
  only in whole steps (wheel, pinch, buttons, + and -), so pixels never blur. Arrow keys pan, 0 resets. A tap on a
  place opens its page and hovering names it, and every place is also listed in HTML beside the map, so nothing
  on the map is reachable only by pointer. Live refreshes keep the viewer's camera.
- **Inputs:** label above in Kenney Mini, Paper Note field with a Bark 2 px border, the shared focus ring,
  helper below in Faded Ink, error below in Stamp Red with an icon. No floating labels.
- **Tables (Market Row, leaderboards):** ruled ledger lines in Aged Paper, monospace numbers right-aligned,
  bids in Well Teal, asks in Clay, sticky header on wood.
- **Notice Board:** oak planks in a bark frame with parchment notes pinned on it (a small stamp-ink pin, a fixed
  tilt of -1.5 to 1.5 degrees by position, never random per render). A note is one good: icon, name, a demand stamp
  (Wanted / Steady / Plenty from the live multiplier, with "pays ×1.32" in ink beside it) and plain counts. Goods are
  grouped by where they come from (fields, quarry, woods, kitchen and workshop), each group under a bark tab.
- **Market charts:** a rise is blue (`--market-up` #3a5fc4), a fall clay (`--market-down` #c06a3e). Not
  green and red: that pair fails colour-blind separation (ΔE 3.2); this one passes every check of the dataviz
  validator on Parchment (ΔE 23.9), so charts sit on Parchment, never on Paper (clay drops to 2.9:1 there). The
  colour is never alone: a rising candle is hollow, a falling one filled, and a change is "▲ +3.1%" with the
  figure in ink and only the arrow coloured. The time axis is real time (an hour without trades is a gap), every
  chart has keyboard reading (arrow keys) and its numbers in a table below. Prices are BNB per unit with three
  significant figures; a table names the unit once in its heading.
- **Risk Notice:** Paper Note with a Stamp Red left rule and a red ink stamp; plain words (prices move, orders may
  fill partly or not at all). Always shown on Market Row before any price.
- **Loaders:** skeletons shaped like the final layout, filled with Aged Paper, pulsing in 2 steps (not smooth).
  The world shows its tiles first, then sprites. No circular spinners.
- **Empty states:** an NPC portrait with one line in their voice and the next step ("No orders today. Hesper will
  pin new ones at the next bell.").
- **Errors:** inline, next to what failed, Stamp Red, with what to do next.

## 5. Layout Principles

- **The world first.** Each top-level page opens on a framed world scene (the farm, the valley, a building) with
  the page's facts in panels beside or over its edge, never on top of a sprite.
- **Pixel grid:** everything aligns to a 4 px base; sprite art is drawn at 2×, 3× or 4× only, chosen by viewport,
  with `image-rendering: pixelated`. Never fractional scaling, never CSS smoothing.
- **Asymmetric splits:** 7/5 or 8/4 columns on desktop. Hero: copy and the one CTA on the left, the living scene on
  the right. No centered hero, no row of three equal cards.
- Max content width 1280 px; the world canvas may run full bleed inside its wooden frame.
- CSS Grid for layout; no percentage `calc()` hacks; `min-h-[100dvh]` for full-height screens, never `100vh`.
- No overlapping text and art: labels sit on paper or wood, never directly on busy tiles.
- **Mobile (< 768 px):** single column; the world becomes a pannable canvas with touch drag and pinch zoom
  (snapping to whole scales); HUD collapses to a bottom sheet; no horizontal page scroll; 44 px touch targets.
- Section spacing `clamp(3rem, 8vw, 6rem)`.

### World pages are a game, not an article
- **The world fills the screen.** `/valley` (and later the farm) is the world edge to edge under the site bar.
  Nothing scrolls past it; information rides on it as HUD.
- **HUD in the corners, never the middle:** status on a wooden plate top left, panel buttons top right (Places,
  Right now, Neighborhoods), the camera bar bottom right. Panels open as a side sheet (native modal `<dialog>`).
  On phones the status shrinks to a strip (name and the live switch), its numbers move to a Today panel, and the
  panel buttons sit right above the camera bar.
- **Build towns like towns.** A grove closes the map in, brick roads with stone curbs give it bones, a flagstone
  square is the focal point with the main building at its head, lamps stand at even steps along the curbs,
  every district has a painted sign at its entrance, and every lot is a garden (trees, bushes, flowers,
  planters), never an empty lawn. Rural ground (fields, quarry, woods) is reached by dirt paths.
- **Everything standing casts a shadow:** buildings, trees and props a slanted silhouette falling back and right,
  people a soft ellipse, flat things none. One shared shadow layer at one alpha, so overlaps never double-darken.
- **Names live in the world:** NPCs and farmhands carry a small dark name plate; places have their name painted
  on a signboard. Hover and the Places panel repeat them for pointer and keyboard.

### Art bible (every world asset obeys it; anything that breaks it is regenerated, not placed)
- **One camera: front-facing, seen slightly from above.** Every building's front wall runs parallel to the bottom
  edge of the screen, its side walls hidden, the roof's top visible. Never isometric, never a 45 degree corner
  toward the viewer: the roads and tiles are straight, so the buildings must be too.
- **One light:** from the front left. Shadows fall back and to the right (drawn by the renderer, not in the art).
- **One scale.** A tile is 32 px; a farmhand stands about 34 px tall on a 48 px canvas. A door is about a farmhand
  tall (36 to 44 px). Small buildings (bakery, workshop, Waking Hall) are 160 px wide (5 tiles), tall ones
  (Archive) 160 x 192, the town's landmarks (Ledger Hall, Grand Barn, Old Mill) 192 to 224 px. Stalls and carts
  96 px, props 32 to 64 px.
- **No words in the art.** Generated lettering comes out misspelled; names are painted by the renderer.
- **One family per kind:** one tree family (three variants and a bush), one fence, one lamp. A second style of
  the same thing on one map is a defect.
- **Stages share a footprint.** Restoration stages are drawn from the finished building, so the site, the
  foundation, the walls and the roof all sit on the same ground and the same feet.
- **One family of people.** Every NPC is an Old Hand: drawn with the farmhand base as the style reference
  (PixelLab pro, `style_character_id`), so all share the cream cloth face, button eyes and rosy cheeks, while each
  has its own build, clothes and props. A human face, a dark or eerie doll, or a body copied from the farmhand is
  rejected. Farmhands differ by cloth (cream, oat, linen, tan, chosen from the name); faces stay warm or neutral.
- **Placed like a place, not a template.** Man-made things keep their order (lamps staggered every four tiles,
  buildings square to the road, orchards in offset rows); natural things are nudged and mixed (trees, bushes,
  flowers), ground detail is scattered in small clusters by zone, wild ground has a wavy edge, and brooks bend.
  Props face the way their art faces: a bench looks south, so it stands north of what it looks at. People idle in
  twos and threes turned toward each other, never in a ring.
- **Everything stands inside the valley.** Nothing's feet cross the grove that closes the map in, nothing that
  grows stands in water (the scene leaves out any tree, bush or flower whose foot lands in the brook or the
  grove), and a sign stands on the grass beside the path it names, never on the path or across two grounds.
- **The status plate folds.** A world's plate keeps its title and folds its numbers away, remembered per device,
  so the map can be seen whole.
- **Candidates, then a pick.** Generate two or three per asset and keep only the ones that meet this bible,
  compared side by side on a road with a farmhand at the door before they go in.

### Landing

- The landing is the valley at morning, top to bottom: a stepped pixel sky with drifting clouds, the headline in
  soil ink with an ember shadow, two wooden buttons, then the key art at a whole-number scale (2x, 3x from 1000px,
  4x from 1500px), cropped from the bottom so the ground never moves.
- Under it a forest ticker of plain facts, each beside its icon, and the live numbers. Grounds meet on a dithered
  seam, never a straight edge. Features are snapshots of the real game (WorldScene, never a mock) pinned at a
  slant on a second print, with an Old Hand's portrait as a square sticker. The Mayor's band is oak, the start
  steps are signposts on the forest, the last word is at dusk and runs into the footer.
- Ambient motion (clouds, ticker, the snapshots' idle loops) runs only under `prefers-reduced-motion:
  no-preference`. The landing carries no pause buttons, by choice: the ticker stops under the pointer and the
  keyboard, and reduced motion starts everything still. One layout family per section; no two snapshot rows face the same way
  twice in a row without a full-width band between.
- Ground tiles: the square is irregular flagstone and may be mirrored; the cobble road must not be (a mirrored
  cobble tile meets its twin as a diamond), so pebbles and leaves are scattered on it to break the repeat. Every
  paved set is chained to the one grass base tile, so grass meets paving without a seam.

### Page heads

- Every content page opens with `PageHead`, in the landing's language: the morning sky (its bands kept above the
  title, so no seam runs behind text), the title in soil ink with an ember shadow, one line on what the page is,
  and the page's own Old Hand as a square gold sticker. Market Row has Pim, the Notice Board Hesper, Restoration
  Wren, the Leaderboards Juniper, the Chronicle Lumen, Security the Mayor.
- Beside the copy goes what the page is about: a snapshot of the live world in a polaroid when the page has one
  (Market Row, the restoration site), otherwise a piece of the game's art at a whole-number scale (the Notice
  Board, a gold ribbon, the Ledger Hall). The sticker sits on the art's corner, never over the art. The head
  meets the parchment on a dithered seam.

### Neighborhood

- A neighborhood is a full-screen world like the valley: up to a hundred farms in claim order, two blocks of
  plots either side of a lane, a track along each row of doors, the grove closing it in. Each plot is a cottage,
  a 2 x 2 bed for its profession (crops on soil, stone on a quarry floor, timber on a forest floor) and its
  farmhand waiting on the track at its own door, so its name sits clear of the roof.
- About half the plots are laid out the other way round and every plot is nudged a little: a street of farms,
  never a stamp. The Farms panel lists every farm, so the map is never the only way to reach one.

### Security

- Read from the chain, never promised: the short version (four facts on oak), the timelock queue, what the
  outside keys can do at once, every use of power, and the full role table behind a disclosure.
- The owner's and the Mayor's wallets are named **Owner key** and **Mayor key**, not printed: contract addresses
  link to the explorer, and anyone can check the holders there. Uses of power in one block fold into one moment.

### Chronicle and Decrees

- The Chronicle is a gazette: a masthead between two rules, then the day's lines grouped under the day's date. A
  line leads with what it is about (the farmhand sprite, a badge, the item found) and ends with its UTC time.
- **Runs fold.** Four or more of the same event in a row (a crowd waking up) read as one line with the counts and
  a "Show all names" disclosure, never as a wall of identical rows.
- The Mayor's decrees sit on her own paper beside the news, pinned while the day scrolls. One morning is one card:
  its summary, each change as old value to new in a player's words, the reason, and the state stamp (In effect,
  Recorded only, Vetoed). A card says plainly whether its words match the hash signed on chain; when the words
  are missing it says so and still shows the changes, which come straight from the chain.

## 6. Motion & Interaction

- **Sprites:** frame animation from the asset `anim/` folders at 8 fps (idle) and 10 fps (work), `steps()` timing,
  never tweened between frames. Sprites move on whole pixels.
- **UI:** panels and notes enter with a 4–8 px translate plus fade, 160–220 ms, ease-out; lists cascade at 40 ms
  per item. Buttons push 2 px. Transform and opacity only.
- **Perpetual life, kept small:** one ambient loop per scene (a working farmhand, chimney smoke, a lantern
  flicker, drifting petals during events). Data never blinks.
- **Game moments:** harvest pop with the yield number, a rare-find sparkle, level-up and bundle-complete bursts
  (PixiJS particles from `vfx_workbench` sprites), each under 1.2 s.
- **Reduced motion:** with `prefers-reduced-motion`, sprites hold their first frame, particles are off and UI
  transitions become instant fades. Sound only after the first interaction, with a saved mute.
- **Pause anything that runs on its own** (WCAG 2.2.2): every world scene carries a "Pause animation" / "Play
  animation" button, and every page that re-reads live data carries "Live: pause updates". Reduced motion starts
  scenes paused.

## 7. Voice

Game words: harvest, haul, Marks, Ember, orders, errands, Keepers, the valley. The Mayor and the townsfolk speak in
short, warm lines. Never talk about money, profit, yield or "earning", never promise outcomes, never show a
wallet address or a BNB balance (players are known by their `.ai` name only).

## 8. Anti-Patterns (Banned)

- Emojis anywhere; Inter; serif fonts; pixel fonts in paragraphs.
- Colors outside the Farmhands palette; purple/neon; glows; blurred shadows on pixel art; gradient text.
- Smoothed or fractional sprite scaling; mixed pixel sizes in one scene.
- Centered hero; three equal cards in a row; generic SaaS dashboards; stock photos.
- AI copy clichés ("Elevate", "Seamless", "Unleash", "Next-Gen", "Revolutionize"); "earn", "profit", "yield",
  "passive income", token or staking sections.
- Fake numbers: every number on screen comes from the chain or the indexer, or is labelled as an example.
- Wallet addresses or balances of players; name-to-address lookups.
- Filler UI ("Scroll to explore", bouncing chevrons), custom cursors, spinners.
- Text over busy art; overlapping panels.
