# Isolate Coins — build notes

The `/coins` store section: coin packs for real money (Razorpay) and a
cosmetics catalog bought with coins, sharing the exact Firebase backend the
IsolateClient Fabric mod already uses.

## Files

| File | Purpose |
|---|---|
| `public/coins.html` | The store page (same `--st-*` design system as `/store`) |
| `public/coins.js` | Auth UI, live RTDB listeners, catalog, buy + pack flows |
| `public/data/cosmetics/*.json` | Mirrors of the mod's 3 catalog files (230 + 120 + 27 = 377 items) |
| `public/data/cosmetics/textures/` | All 257 preview PNGs, extracted from the mod jar |
| `api/coins.js` | One dispatcher for all three coin actions (Hobby-plan 12-function limit) |
| `lib/coins-order.js` | Mints a Razorpay order for a pack (server-fixed price) |
| `lib/coins-verify.js` | Verifies payment, credits coins (Admin SDK transaction) |
| `lib/coins-buy.js` | Buys one cosmetic (Admin SDK transaction: deduct + owned + audit) |
| `lib/coins.js` | Pack table, currency, catalog loader — single source of prices |
| `lib/fb-admin.js` | Firebase Admin init from `FIREBASE_SERVICE_ACCOUNT` |
| `firebase-rules-coins.json` | RTDB rules to paste into the console |
| `package.json` | Adds `firebase-admin` for the functions |

## Database contract (unchanged — the mod owns these paths)

```
users/{uid}/coins              integer balance (live listener on the page)
users/{uid}/owned/{cosmeticId} purchase timestamp ms — presence = owned
users/{uid}/purchases/{key}    audit { id, price, at, balanceAfter [, usd, provider, ref] }
```

- **Starter grant:** the page runs the mod's exact absent-only rule —
  `transaction: if coins == null set 500 else leave unchanged`. Never
  overwrites, never re-grants.
- **Top-ups:** only `lib/coins-verify` (via `action=verify`) writes coins upward, only after the
  Razorpay HMAC signature verifies AND the order is re-read from Razorpay
  (sku/uid/amount come from our own notes on Razorpay's side, never from the
  browser). The browser never writes coins.
- **Cosmetic buys:** only `lib/coins-buy` (via `action=buy`), price taken from the server's
  catalog mirror, one transaction covering deduct + `owned` + audit.
  Idempotent: buying something already owned succeeds without charging.
- **defaultOwned is ignored** (legacy); `upload:` textures are never listed
  or sellable.

## One-time setup before deploy

1. **Service account (required — payments are refused without it):**
   Firebase console → Project settings → Service accounts →
   *Generate new private key*. Then:
   ```bash
   cd site
   npx vercel env add FIREBASE_SERVICE_ACCOUNT production
   # paste the whole JSON file contents as the value
   ```
   (Raw JSON or base64 both accepted. Without it, `/api/coins` (action=order)
   answers 503 on purpose — we never take money we can't credit.)

2. **RTDB rules:** console → Realtime Database → Rules → paste
   `firebase-rules-coins.json` → Publish.
   Why the extra keys: the exact `users` block from the brief is included
   verbatim, and every other top-level path that exists today
   (admin_log, config, friends, friendships, lastMsg, messages,
   partnerships, presence, ranks, read, releases, revision, stats,
   subdomains, usernames) is explicitly kept open so the launcher, subdomains
   and download counter keep working. A rules file containing only `users`
   would deny all of them (no rule = deny). Note: the current live rules
   could not be read through the API (console-only), so they were
   reconstructed from observed behaviour — review before publishing.
   Honest caveat kept from the brief: with owner-writes allowed on `coins`
   (the mod needs that to deduct), a signed-in client can still PATCH its
   own balance. Full anti-cheat = v2, purchases through a Cloud Function as
   the only writer of `coins`.

3. **Deploy:** `cd site && npx vercel --prod --yes` (add
   `FIREBASE_SERVICE_ACCOUNT` first — see 1).

## Currency

`lib/coins.js` → `CURRENCY = "USD"` (packs $0.99 / $3.99 / $8.99 for
1 000 / 5 000 / 12 000 coins). The Razorpay account accepts USD orders
(verified at build time). **UPI only works with INR** — if you want UPI at
checkout, set `CURRENCY = "INR"` and express `usd:` pack prices in rupees
(the audit field name stays `usd` as the schema specifies; it records the
amount paid).

## Re-syncing the catalog after a mod release

```bash
# download the release jar, then:
unzip -o mod.jar "assets/isolateclient-hud/cosmetics/*.json" \
                 "assets/isolateclient-hud/cosmetics/textures/*" -d extracted
cp extracted/assets/isolateclient-hud/cosmetics/*.json public/data/cosmetics/
rm -rf public/data/cosmetics/textures
cp -r extracted/assets/isolateclient-hud/cosmetics/textures \
      public/data/cosmetics/textures
cp -r extracted/assets/isolateclient-hud/cosmetics/cosmetica_capes \
      public/data/cosmetics/textures/cosmetica_capes
```
Prices are read from those JSONs at runtime by both the page and the API —
never edit prices by hand.

## Interop guarantees

- Same Firebase project + email/password ⇒ same uid on site and mod.
- Site purchase → mod shows it on next wallet load; mod purchase → the
  page's listeners update it live.
- The 500 starter grant fires once, on whichever surface the user touches
  first.
- Different uid ⇒ completely separate tree.
