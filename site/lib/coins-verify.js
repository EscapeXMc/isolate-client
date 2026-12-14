// POST /api/coins-verify — confirms a Razorpay payment and credits the pack.
//
// This is the ONLY path that adds coins from real money, and it runs
// server-side with the Firebase Admin SDK — the browser never writes
// "coins" for a top-up (the mod's client only ever decreases coins or
// writes the one-time 500 starter grant).
//
// Trust model:
//   - HMAC-SHA256(order_id|payment_id) signature proves Razorpay issued it,
//   - the order is then re-fetched from Razorpay so sku/uid/amount come from
//     Razorpay's copy of our own notes — never from the client,
//   - one Admin-SDK transaction on users/{uid} both adds the coins and
//     writes the purchases audit record, so balance and audit can never
//     disagree; a replayed verify finds its own ref inside the transaction
//     and grants nothing twice.
const crypto = require("crypto");
const { CURRENCY, PACKS, packAmountMinor } = require("./coins");
const { getAdminDb } = require("./fb-admin");

const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || "";
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || "";

async function fetchRazorpayOrder(orderId) {
  const auth = Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString("base64");
  const r = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}`, {
    headers: { Authorization: `Basic ${auth}` },
  });
  if (!r.ok) return null;
  return r.json().catch(() => null);
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed." });
    return;
  }
  if (!RAZORPAY_KEY_SECRET) {
    res.status(500).json({ error: "Server not configured (Razorpay)." });
    return;
  }
  const db = getAdminDb();
  if (!db) {
    res.status(503).json({ error: "Coin purchases are temporarily unavailable." });
    return;
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const paymentId = String(body.razorpay_payment_id || "");
  const orderId = String(body.razorpay_order_id || "");
  const signature = String(body.razorpay_signature || "");
  if (!paymentId || !orderId || !signature) {
    res.status(400).json({ error: "Missing payment fields." });
    return;
  }

  // 1. Signature check: HMAC-SHA256(order_id + "|" + payment_id).
  const expected = crypto
    .createHmac("sha256", RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(signature, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(400).json({ error: "Signature verification failed." });
    return;
  }

  // 2. Read our own notes back from Razorpay (server-to-server).
  const order = await fetchRazorpayOrder(orderId);
  if (!order || !order.notes) {
    res.status(502).json({ error: "Could not read order. Try again." });
    return;
  }
  const sku = String(order.notes.sku || "");
  const uid = String(order.notes.uid || "");
  const pack = PACKS[sku];
  if (!pack || !uid || order.notes.type !== "isolate-coins") {
    res.status(400).json({ error: "Order is not a coin pack." });
    return;
  }
  if (order.amount !== packAmountMinor(sku) || order.currency !== CURRENCY) {
    console.error("coins-verify amount mismatch", orderId, order.amount, order.currency);
    res.status(400).json({ error: "Order amount mismatch." });
    return;
  }

  // 3. One transaction: add coins + write the audit record (idempotent on
  //    ref = payment id, so a double-submit can never double-grant).
  try {
    const ref = db.ref(`users/${uid}`);
    const at = Date.now();
    let granted = false;
    let already = false;
    let balanceAfter = 0;

    const result = await ref.transaction((cur) => {
      // The callback may run several times: its FIRST run is always against
      // the Admin SDK's local cache, which is empty (null) until this
      // transaction's temporary listener fetches server state. Reset every
      // flag at the top of each run so only the last (server-backed) run
      // shapes the response. We deliberately still run the grant logic on a
      // null read: if the node truly is absent the grant commits (payment
      // always delivered), and if the node exists the CAS mismatch discards
      // this speculative write and re-runs us with the real data.
      granted = false;
      already = false;
      balanceAfter = 0;
      const node = cur && typeof cur === "object" ? cur : {};
      const purchases =
        node.purchases && typeof node.purchases === "object" ? node.purchases : {};
      const seen = Object.values(purchases).some(
        (p) => p && p.ref === paymentId,
      );
      if (seen) {
        already = true;
        balanceAfter = typeof node.coins === "number" ? node.coins : 0;
        return; // abort — nothing to do
      }
      const bal = typeof node.coins === "number" ? node.coins : 0;
      const nb = bal + pack.coins;
      const key = db.ref(`users/${uid}/purchases`).push().key;
      purchases[key] = {
        id: `pack_${sku}`,
        price: pack.coins,
        at,
        balanceAfter: nb,
        usd: pack.usd,
        provider: "razorpay",
        ref: paymentId,
      };
      node.purchases = purchases;
      node.coins = nb;
      balanceAfter = nb;
      granted = true;
      return node;
    });

    if (!result.committed && !already) {
      res.status(500).json({ error: "Could not credit coins. Contact support." });
      return;
    }
    res.status(200).json({
      ok: true,
      already,
      granted,
      sku,
      coins: pack.coins,
      balance: balanceAfter,
    });
  } catch (e) {
    console.error("coins-verify grant failed", e);
    res.status(500).json({ error: "Could not credit coins. Contact support." });
  }
};
