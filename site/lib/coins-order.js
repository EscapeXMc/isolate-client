// POST /api/coins-order — mints a Razorpay order for an Isolate Coins pack.
//
// Trust model:
//   - the caller must be signed in (Firebase idToken verified server-side),
//   - the SKU and price come from the server's own PACKS table (the client
//     can never name an amount),
//   - the buyer's uid travels in the Razorpay order notes and is read back
//     server-side in /api/coins-verify — never trusted from the client,
//   - orders are refused entirely while FIREBASE_SERVICE_ACCOUNT is missing,
//     so a payment can never succeed that we would be unable to credit.
const { CURRENCY, PACKS, packAmountMinor } = require("./coins");
const { getAdminDb } = require("./fb-admin");

const FB_KEY = process.env.FB_API_KEY || "AIzaSyCDV6HqagLJtYoZZqO2Fvf9dA1kjTXXTRM"; // public client id
const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || "";
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || "";

/** Verifies a Firebase idToken and returns { uid, email } or null. */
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
  return { uid: u.localId, email: (u.email || "").toLowerCase() };
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed." });
    return;
  }
  if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) {
    res.status(500).json({ error: "Server not configured (Razorpay)." });
    return;
  }
  // Gate on the SAME check the credit path uses (a real, initializable
  // Admin instance) — an order must never be created that verify could
  // not credit.
  if (!getAdminDb()) {
    res.status(503).json({
      error: "Coin purchases are temporarily unavailable (server not configured).",
    });
    return;
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const idToken = String(body.idToken || "");
  const sku = String(body.sku || "");
  if (!idToken || !PACKS[sku]) {
    res.status(400).json({ error: "Unknown coin pack." });
    return;
  }

  const who = await verifyIdToken(idToken);
  if (!who) {
    res.status(401).json({ error: "Sign in required." });
    return;
  }

  const amount = packAmountMinor(sku);
  try {
    const auth = Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString("base64");
    const r = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount,
        currency: CURRENCY,
        receipt: `coins_${sku}_${Date.now()}`,
        notes: { type: "isolate-coins", sku, uid: who.uid, email: who.email },
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.id) {
      console.error("coins order error", r.status, JSON.stringify(j));
      res.status(502).json({ error: "Could not create order. Try again." });
      return;
    }
    res.status(200).json({
      orderId: j.id,
      keyId: RAZORPAY_KEY_ID,
      amount: j.amount,
      currency: j.currency,
      sku,
      coins: PACKS[sku].coins,
      email: who.email,
    });
  } catch (e) {
    console.error("coins-order failed", e);
    res.status(502).json({ error: "Network error creating order." });
  }
};
