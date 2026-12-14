// POST /api/coins-buy — buys one cosmetic with Isolate Coins.
//
// Flow (server-side transaction, price is NEVER taken from the client):
//   read users/{uid} -> if owned/{id} exists treat as success (idempotent)
//   -> if coins < price reject -> else coins = coins - price and
//   owned/{id} = Date.now() in ONE transaction, then the purchases audit
//   record is written inside that same transaction.
//
// The client sends only { idToken, cosmeticId }. The catalog and its
// prices come from the same mirrored JSON files the mod ships in-jar.
const crypto = require("crypto");
const { itemById } = require("./coins");
const { getAdminDb } = require("./fb-admin");

const FB_KEY = process.env.FB_API_KEY || "AIzaSyCDV6HqagLJtYoZZqO2Fvf9dA1kjTXXTRM"; // public client id

async function verifyIdToken(idToken) {
  const r = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FB_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken }),
    },
  );
  const j = await r.json().catch(() => ({}));
  const u = j.users && j.users[0];
  if (!r.ok || !u || !u.localId) return null;
  return { uid: u.localId };
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed." });
    return;
  }
  const db = getAdminDb();
  if (!db) {
    res.status(503).json({ error: "Purchases are temporarily unavailable." });
    return;
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const idToken = String(body.idToken || "");
  const cosmeticId = String(body.cosmeticId || "");
  if (!idToken || !cosmeticId) {
    res.status(400).json({ error: "Missing item." });
    return;
  }

  const who = await verifyIdToken(idToken);
  if (!who) {
    res.status(401).json({ error: "Sign in required." });
    return;
  }

  const item = itemById(cosmeticId);
  if (!item) {
    res.status(404).json({ error: "Unknown cosmetic." });
    return;
  }
  if (item.texture.startsWith("upload:")) {
    res.status(400).json({ error: "That item is not for sale." });
    return;
  }

  try {
    const uid = who.uid;
    const at = Date.now();
    let insufficient = false;
    let already = false;
    let balanceAfter = 0;

    const result = await db.ref(`users/${uid}`).transaction((cur) => {
      // The callback may run several times. Its FIRST run is always against
      // the Admin SDK's local cache, which is empty (null) until this
      // transaction's temporary listener fetches server state — a null `cur`
      // is NOT proof the node is missing. Reset every flag each run so only
      // the last (server-backed) run shapes the response.
      insufficient = false;
      already = false;
      balanceAfter = 0;

      if (cur === null) {
        // Untrusted read: aborting here would skip the server round-trip
        // entirely and the real balance would never be seen. Return a no-op
        // delete instead — if the node genuinely is absent this commits
        // nothing and 0 coins is already "insufficient"; if the node exists
        // the CAS mismatch re-runs this callback with the real data.
        insufficient = true;
        balanceAfter = 0;
        return null;
      }

      const node = cur && typeof cur === "object" ? cur : {};
      const owned =
        node.owned && typeof node.owned === "object" ? node.owned : {};
      if (Object.prototype.hasOwnProperty.call(owned, cosmeticId)) {
        // Owned already = success (spec: treat as success).
        already = true;
        balanceAfter = typeof node.coins === "number" ? node.coins : 0;
        return; // abort — no changes needed
      }
      const bal = typeof node.coins === "number" ? node.coins : 0;
      if (bal < item.price) {
        insufficient = true;
        balanceAfter = bal;
        return; // abort — RTDB keeps the original value
      }
      const nb = bal - item.price;
      const purchases =
        node.purchases && typeof node.purchases === "object" ? node.purchases : {};
      const key = db.ref(`users/${uid}/purchases`).push().key;
      purchases[key] = {
        id: cosmeticId,
        price: item.price,
        at,
        balanceAfter: nb,
      };
      owned[cosmeticId] = at;
      node.owned = owned;
      node.purchases = purchases;
      node.coins = nb;
      balanceAfter = nb;
      return node;
    });

    if (insufficient) {
      res.status(402).json({
        error: `Not enough coins — ${item.price} needed.`,
        balance: balanceAfter,
        price: item.price,
      });
      return;
    }
    if (!result.committed && !already) {
      res.status(500).json({ error: "Purchase could not be completed. Try again." });
      return;
    }
    res.status(200).json({
      ok: true,
      already,
      id: cosmeticId,
      price: item.price,
      balance: balanceAfter,
      ownedAt: at,
    });
  } catch (e) {
    console.error("coins-buy failed", e);
    res.status(500).json({ error: "Purchase could not be completed. Try again." });
  }
};
