# RESUME — Task A: rewrite `store.html` (start here on next boot)

**Goal:** Remove every product. Show ONLY **"Minecraft Java Edition Account" @ ₹1,250 INR**.
CTA = open a **Discord ticket** → `https://discord.gg/TV2ypJF6TF`.

User words: *"store ke ander se har eak item ko remove karo sirf ye kuch items add karo
'Minecraft Java Edition Account' for 1250 inr to boy make a discord ticket!"*

---

## 1. Do NOT re-explore — these facts are settled

### Why a full rewrite (not an edit)
`site/public/store.html` (63,768 chars, 13 lines) is the **only** page loading Next.js store
chunks (`/_next/static/chunks/3ae_je9jvda02.js`, 239,377 chars). React hydration overwrites
any static markup edit. **Clean static rewrite is mandatory.** Drop all `/_next/` refs.

### Override layers — appended by `page-fx.js` on `DOMContentLoaded`
Order after reorder: `iso-override.css` → `fast-override.css` → `clay-override.css` (clay last = wins).

Hooks that will stomp my markup (**avoid these selectors entirely**):
- `main :is(.card, .panel, .glass, .dl-card, .stat, .hint, [class*="card"], [class*="panel"], article, aside)`
  → iso forces `background:#131316 !important`, fast forces `#fff !important`.
  **Note `[class*="card"]` is a substring match** → class `st-card` also matches. Do not use
  any class containing `card` or `panel`, do not use `.hint`, `<article>`, `<aside>`.
- `html .btn, html button.primary, ...` → clay forces `border-radius:999px !important` + clay shadow
  (this one is *wanted* — use `button.primary` for the CTA, same as subdomains).
- `html h1,h2,h3,h4` → clay forces `"Fredoka"` font `!important` (wanted, matches site).
- `html body` → clay light `#F3EDE6 !important`; `html[data-theme="dark"] body` → `#0F172A !important`.

### Theme system
- `theme-boot.js` (in `<head>`) forces `theme="dark"` pre-paint.
- `page-fx.js` `lightBoot()` on **non-index** pages → sets class `light`, `colorScheme:light`.
- `page-fx.js` `initTheme()` → `data-theme` from `localStorage['isolate-appearance']`, **default `'light'`**.
- ⇒ **`/store` boots LIGHT.** All styles must be defined for BOTH schemes.
- Toggle needs an Appearance button whose `textContent` contains `Appearance|System|Light|Dark`
  AND (`aria-haspopup="menu"` or id starting `radix-`). `updateAppearanceButton()` expects
  `spans[1]` to become the label text and swaps the `<svg>` innerHTML.
  → Build: `<button aria-haspopup="menu" ...><svg/></button>` with ≥1 span holding the word.
  `contact.html` has a working reference button (`id="radix-_R_eslbsnmlb_"`).

### PROVEN TEMPLATE — copy this, not faq.html
`site/public/subdomains/index.html` is the only page that already survives all 3 override layers
in BOTH themes. Reuse its structure wholesale:
- **Token block**: 12,411-char `<style>` at index **2439**, comment says *"Theme tokens — tracked by
  clay-override.css"* — namespaced `--sd-*`, both schemes always defined:
  - light: `--sd-bg:#F3EDE6 --sd-card:#FFFDFB --sd-line:#E7DCD1 --sd-text:#33302C --sd-muted:#6E655C
    --sd-dim:#9A9086 --sd-accent:#D84B7E --sd-shadow:10px 12px 28px …`
  - dark (`html[data-theme="dark"]`): `--sd-bg:#0F172A --sd-card:#1A2744 --sd-line:#334155
    --sd-text:#E2E8F0 --sd-muted:#94A3B8 --sd-dim:#64748B --sd-accent:#D84B7E`
  - **Use a private prefix `--st-*`** so it can never collide with `--sd-*`.
- `.card` carries **layout only**; `.bg-card` hands background/border/shadow to clay-override so
  both schemes stay correct. (BUT `.card` itself is in the stomp list — subdomains gets away with
  it because `.bg-card` re-asserts. Safer: name it `.st-box` + `.bg-card`.)
- `header.top` > `nav.bar` (`.brand`, `.links#nav-links`, `.menu-btn#menu-btn`) — site standard.
- `button.primary.clay-btn-primary` for the main CTA.
- `.hero`, `.issuer` w/ `.dot`, `h1 .accent`, `.sub`, `.steps > .step > .n + b + span`.
- `footer.foot` with `.foot-meta` + `.foot-links` (copy the full link list verbatim).
- `<style id="nav-hamburger">` block for the mobile menu (1,230 chars).
- Scripts at end: hamburger controller; `AD_SLOTS`/`AD_CLIENT="ca-pub-2088322830733233"`.

### Head requirements (keep from current `store.html`)
- `title`: update to reflect the account product (currently *"Isolate Client Store - Minecraft
  Cosmetics & Items"* — now wrong).
- `meta description`, `og:title/description/image`, `twitter:*`, `google-site-verification`
  `XLHyHLzxrX9dOIzV3LxwH6eY3oIbUDtD-8IEKRMbF0s`, favicon set, `canonical`
  `https://isolateclient.in/store`, `theme-color`, `manifest.json`.
- **AdSense**: `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-2088322830733233" crossorigin="anonymous"></script>`
- `<script src="/gate.js">` + `<script src="/page-fx.js">` first in `<head>`.
- `<script src="/theme-boot.js">` (see faq.html placement).
- Google fonts: `Russo+One`, `Chakra+Petch` (as subdomains loads).
- JSON-LD: add a `Product` node — name, `priceCurrency:"INR"`, `price:"1250.00"`,
  `availability:https://schema.org/InStock`, seller IsolateClient.

### Page content plan
1. `header.top` nav (Store = `.active`), + Appearance button.
2. `hero` — `issuer` chip, `h1` "Minecraft Java Edition **Account**", `.sub`.
3. Product box — name **Minecraft Java Edition Account**, price **₹1,250 / 1250 INR**,
   short description, **Buy via Discord ticket** CTA → `https://discord.gg/TV2ypJF6TF`
   (`target="_blank" rel="noopener noreferrer"`), secondary note "Open a ticket in the
   support channel and we'll complete the order with you."
4. `.steps` (3): 1 Open a Discord ticket · 2 We confirm your order · 3 Account delivered.
5. One `.ad-slot` (728×90) — AdSense placeholder like subdomains.
6. `footer.foot` — full link list copied verbatim from subdomains.

---

## 2. Task B (after A) — `sd-fix` theme shield in `subdomains/index.html`
`sd-fix` class does **not** exist yet (grep → -1). It must re-assert the hooks clay/iso/fast stomp:
`.hero`, `button.primary`, `.hint`, `.suffix`, `.ad-slot`, `.step b`, `.foot-links a`.
The `.hint` and `.suffix` elements in the subdomains form are currently being force-painted
`#131316`/`#fff` by the override layers.

## 3. Verification harness (must recreate — `/tmp/opencode/` is wiped on server restart)
- `python3 -m http.server` or static server on **port 8123**, root `site/public`.
- Python Playwright works; Chrome at `/usr/bin/google-chrome`; **no Node playwright**.
- Test: viewport `1360x950`, screenshot `/store` and `/subdomains/` in BOTH
  `localStorage['isolate-appearance']` = `light` and `dark`.
- Assert: exactly ONE product; price reads 1250/₹1,250; Discord CTA href correct;
  0 console errors; AdSense script present once.

## 4. Ship
```
git add site/public/store.html          # explicit paths only, NEVER `git add -A`
git commit -m "..."
git push origin main
cd "/mnt/Data Drive/IsolateClient/site" && npx vercel --prod --yes
```
Live: `https://isolateclient.in/store`

## 5. Other open threads (unchanged)
- RTDB cleanup: `curl -s -X DELETE "https://isolateclient-default-rtdb.firebaseio.com/subdomains/livetest9.json"`
- DNS `*.isolateclient.in` — blocked on user (BigRock creds / Cloudflare NS migration).
- Entity-authority SEO (GitHub website field, Modrinth, YouTube, Discord, GSC sitemap submit).
- `NEXT-STEPS.md` final pass after store ships.
