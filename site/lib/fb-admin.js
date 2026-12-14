// Firebase Admin SDK — server-side only. Credentials come from the
// FIREBASE_SERVICE_ACCOUNT env var (a service-account JSON, either raw or
// base64-encoded). The browser never sees this.
//
// Returns null when the env var is missing/invalid so callers can answer
// 503 instead of silently taking money they cannot credit.

const RTDB_URL = "https://isolateclient-default-rtdb.firebaseio.com";

let cached = null;
let tried = false;

function parseServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT || "";
  if (!raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    try {
      return JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
    } catch {
      return null;
    }
  }
}

/** Returns the admin database instance, or null if not configured. */
function getAdminDb() {
  if (tried) return cached;
  tried = true;
  try {
    const sa = parseServiceAccount();
    if (!sa) return null;
    const { initializeApp, getApps, cert } = require("firebase-admin/app");
    const { getDatabase } = require("firebase-admin/database");
    const app = getApps().length
      ? getApps()[0]
      : initializeApp({ credential: cert(sa), databaseURL: RTDB_URL });
    cached = getDatabase(app);
  } catch (e) {
    console.error("firebase-admin init failed:", e.message);
    cached = null;
  }
  return cached;
}

function isConfigured() {
  return !!parseServiceAccount();
}

module.exports = { getAdminDb, isConfigured, RTDB_URL };
