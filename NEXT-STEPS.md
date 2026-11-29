# Next Steps — IsolateClient.in

Last updated: 27 Nov 2026
Repo: `main` @ `0380256` · Live: https://isolateclient.in (Vercel, manual `npx vercel --prod`)

---

## ✅ Done (live)

1. **Theme toggle** — direct light/dark toggle on the Appearance button (`17115e8`).
2. **Google AdSense** — snippet in `<head>` of all **23 pages**, Adsterra removed, verified live on every URL. Site is ready for AdSense site verification.
3. **Subdomain backend** — registration works end-to-end in production (register → lookup → duplicate-block → reserved-name/IP validation → Firebase RTDB persistence). RTDB writes are now **anonymous-first** because the `ADMIN_EMAIL`/`ADMIN_PASSWORD` in Vercel are invalid placeholders (`admin auth failed`). Same fix repaired the download counter (`fb-count.js`) and Razorpay rank writer (`verify.js`). Committed `0380256`, pushed, deployed.

---

## 🛒 TASK A — Store overhaul (NEW, do first)

**File:** `site/public/store.html`

1. **Remove every existing item** from the store (all current products/listings — clear them out entirely).
2. **Add exactly one item:**
   - **Name:** `Minecraft Java Edition Account`
   - **Price:** `1250 INR`
   - **CTA / instructions:** *"To buy, make a Discord ticket!"* — the button/link must open a **Discord ticket** (find the existing Discord invite/ticket link already used in the repo/site and wire it to the button; do not invent a new invite).
3. Keep intact while editing:
   - The AdSense `<head>` snippet (`ca-pub-2088322830733233`).
   - The theme system (`page-fx.js`, `clay-override.css` tokens) — the item must look correct in **both light and dark mode**.
4. Verify visually (light + dark), then commit explicitly (`git add site/public/store.html`), push `main`, deploy with `npx vercel --prod` from `site/`.

---

## 🎨 TASK B — Finish `/subdomains/` visual fixes

**File:** `site/public/subdomains/index.html`
**Root cause (fully diagnosed — no re-diagnosis needed):** `page-fx.js` injects `iso-override.css` → `fast-override.css` → `clay-override.css` **after** the page's own CSS; their `html … !important` rules beat the page's normal rules.

Defect map (from `/tmp/opencode/diag.py`):

| # | Element | Light | Dark | Source |
|---|---------|-------|------|--------|
| 1 | `.hero` background | grey `#ecedf0` (should be theme bg) | stays light grey — white h1 on grey | `fast-override.css` ~L674 |
| 2 | `button.primary` | orange `#e98a1e` (should be pink `#D84B7E`) | orange | `fast-override` ~L305-322/870-884, `iso-override` ~L848-880 |
| 3 | `.hint` | boxed white background | boxed `#131316` + border | `fast-override` ~L810, `iso-override` ~L786 |
| 4 | `.suffix` / `.ad-slot` | light grey `#f6f5f3` | **stays light grey** (should be dark) | `fast-override` ~L1102 |
| 5 | `.step b`, `.foot-links a` | ok | **near-black on navy** | override sheets |

**Fix approach (decided):** write a `sd-fix` style shield — higher-specificity `!important` rules inside `subdomains/index.html` (or a stylesheet loaded **after** `clay-override.css`), so other pages (`faq.html`, etc.) stay untouched.

**Then:** restart the local test server, run diagnostics + screenshots in **both themes**, confirm 0 console errors, commit explicitly, push, `npx vercel --prod`.

- Server: `cd /tmp/opencode && ADMIN_EMAIL="local-test@example.com" ADMIN_PASSWORD="local-test" node subdomains-server.mjs` → http://127.0.0.1:8123/subdomains/
- Diagnostics: `cd /tmp/opencode && python3 diag.py` (uses `/usr/bin/google-chrome`, 1360x950, toggles `localStorage['isolate-appearance']`)

---

## 🧹 TASK C — Cleanup

1. **Delete test record `livetest9`** from Firebase RTDB:
   `curl -X DELETE "https://isolateclient-default-rtdb.firebaseio.com/subdomains/livetest9.json"`
   then verify `GET /api/lookup-subdomain?name=livetest9` returns `available: true`.
2. Check for stray untracked files: `site/public/api/` (should NOT exist — serverless functions live only in `site/api/`) and `site/public/assets/fast-override.css.bak-20261125-pass2` (delete if present).
3. **Never use `git add -A`** — a concurrent launcher session shares this tree (Rust files got swept into `0380256`). Always `git status` + stage explicit paths.

---

## 🌐 TASK D — Live DNS for `*.isolateclient.in` (BLOCKED — needs user)

Subdomains register in the DB but **do not resolve publicly yet**:

- DNS is at **BigRock** (`dns1-4.bigrock.in`), no wildcard `*.isolateclient.in` exists.
- Code already supports Cloudflare automatically via env vars `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ZONE_ID`.

**Waiting on the user to choose one:**
1. Provide **BigRock API credentials**, or
2. Point nameservers to **Cloudflare** and provide an **API Token + Zone ID**.

Once configured, registrations will auto-create the A record (plus SRV for non-25565 ports) and `dns` flips from `"pending"` to created.

---

## 📝 Notes / traps

- **Vercel does not auto-deploy on git push** — run `npx vercel --prod` from `site/` manually.
- **`ADMIN_EMAIL`/`ADMIN_PASSWORD` in Vercel are broken placeholders** (`[SENSITIVE]`) — that's why all RTDB writes are anonymous-first. Do not rely on admin auth until real creds are set.
- **Clean URLs:** `/faq.html` 308-redirects to `/faq` — use `curl -L`.
- **AdSense snippet must remain in `<head>` of every page** (client `ca-pub-2088322830733233`).
