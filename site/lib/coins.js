// Isolate Coins — shared server-side config: coin packs (real money) and the
// cosmetics catalog mirrored from the IsolateClientMod jar.
//
// The catalog files in public/data/cosmetics/ are verbatim copies of
//   res/assets/isolateclient-hud/cosmetics/{catalog,ely-skins,cosmetica}.json
// from the IsolateClientMod release jar. Prices MUST match the mod exactly —
// never edit prices here, re-sync the JSON files instead (see COINS.md).

// Currency charged by Razorpay. USD confirmed accepted by the account at
// build time. NOTE: UPI is INR-only — if you want UPI, switch to "INR" and
// express the pack prices in rupees (the audit field name stays "usd" as
// the mod-side schema expects; it records the amount paid).
const CURRENCY = "USD";

// Real-money coin packs. sku is used verbatim in the audit record
// (id = "pack_<sku>") and in the Razorpay order notes.
const PACKS = {
  "1000": { coins: 1000, usd: 0.99 },
  "5000": { coins: 5000, usd: 3.99 },
  "12000": { coins: 12000, usd: 8.99 },
};

// Razorpay amounts are in the currency's smallest unit (cents / paise).
const MINOR_UNIT = { USD: 100, INR: 100 };

function packAmountMinor(sku) {
  const p = PACKS[sku];
  if (!p) return null;
  const mult = MINOR_UNIT[CURRENCY] || 100;
  return Math.round(p.usd * mult);
}

// ── Catalog ────────────────────────────────────────────────────────────────
const catalogJson = require("../public/data/cosmetics/catalog.json");
const elyJson = require("../public/data/cosmetics/ely-skins.json");
const cosmeticaJson = require("../public/data/cosmetics/cosmetica.json");

// Every sellable item: { id, displayName, category, texture, price, source }.
// - "defaultOwned" is legacy and IGNORED (everything must be bought).
// - texture starting with "upload:" is a player's own upload: never sold,
//   never listed.
// - duplicate ids across files cannot happen (verified), but the first
//   occurrence wins defensively.
let _items = null;
function allItems() {
  if (_items) return _items;
  const seen = new Set();
  const out = [];
  const push = (list, source) => {
    for (const e of list) {
      if (!e || typeof e.id !== "string") continue;
      if (seen.has(e.id)) continue;
      if (typeof e.texture === "string" && e.texture.startsWith("upload:")) continue;
      seen.add(e.id);
      out.push({
        id: e.id,
        displayName: typeof e.displayName === "string" ? e.displayName : e.id,
        category: e.category === "cape" ? "cape" : "skins",
        texture: typeof e.texture === "string" ? e.texture : "",
        price: Number.isFinite(e.price) ? e.price : 0,
        source,
      });
    }
  };
  push(catalogJson.cosmetics || [], "classic");
  push(elyJson.skins || [], "ely");
  push(cosmeticaJson.cosmetics || [], "cosmetica");
  _items = out;
  return _items;
}

let _byId = null;
function itemById(id) {
  if (!_byId) {
    _byId = new Map();
    for (const it of allItems()) _byId.set(it.id, it);
  }
  return _byId.get(id) || null;
}

module.exports = { CURRENCY, PACKS, packAmountMinor, allItems, itemById };
