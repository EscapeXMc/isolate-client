// POST /api/coins — dispatcher for the Isolate Coins endpoints.
//
// Vercel Hobby allows only 12 serverless functions per deployment, so the
// three coin paths share one function and route on `action`:
//   { action: "order",  idToken, sku }                 -> lib/coins-order.js
//   { action: "verify", razorpay_order_id, ... }       -> lib/coins-verify.js
//   { action: "buy",    idToken, cosmeticId }          -> lib/coins-buy.js
//
// Each lib handler keeps its own method/auth/validation gates — this file
// only dispatches, so behavior is identical to three separate endpoints.
const order = require("../lib/coins-order");
const verify = require("../lib/coins-verify");
const buy = require("../lib/coins-buy");

module.exports = async (req, res) => {
  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const action = String(body.action || "");
  const handler =
    action === "order" ? order :
    action === "verify" ? verify :
    action === "buy" ? buy :
    null;

  if (!handler) {
    res.status(400).json({ error: "Unknown action." });
    return;
  }
  await handler(req, res);
};
