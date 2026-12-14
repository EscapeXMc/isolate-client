// ============================================================
// Announcement auto-suppression.
//
// The live banner (`releases/announcement`) is pushed for a NEW version.
// A user who updates still has that node in Firebase, so on every later
// launch the banner reappeared announcing a version they already run —
// "you have an update!" after they already took it.
//
// The rule: an announcement that *names the version this build already
// is* is stale news. Record it as seen (same localStorage key the ✕
// button uses) instead of showing it. Announcements that don't mention
// the running version (maintenance, events) are untouched.
// ============================================================
import type { Announcement } from "./types";

const DISMISS_KEY = "iso_announcement_dismissed";

/** Normalised running version, e.g. "v3.0.3" → "3.0.3". */
function normVersion(v: string | undefined): string {
  return (v || "").trim().toLowerCase().replace(/^v/, "");
}

/**
 * Does `text` contain `v` as its own number? Digit boundaries keep
 * "1.0.0" from matching inside "21.0.0".
 */
function mentionsVersion(text: string, v: string): boolean {
  if (!text || !v) return false;
  const at = text.indexOf(v);
  if (at === -1) return false;
  const isDigit = (c: string) => c >= "0" && c <= "9";
  const before = at > 0 ? text[at - 1] : "";
  const afterIdx = at + v.length;
  const after = afterIdx < text.length ? text[afterIdx] : "";
  if (before && isDigit(before)) return false;
  if (after && isDigit(after)) return false;
  return true;
}

/**
 * True when the announcement is about the version `currentVersion`
 * already is — i.e. the user has taken the update it advertises.
 */
export function announcementIsCurrent(
  ann: Announcement | null | undefined,
  currentVersion: string | undefined,
): boolean {
  const v = normVersion(currentVersion);
  if (!ann || !v) return false;
  const id = (ann.announcementId || "").toLowerCase();
  const title = (ann.announcementTitle || "").toLowerCase();
  const msg = (ann.announcementMessage || "").toLowerCase();
  return mentionsVersion(id, v) || mentionsVersion(title, v) || mentionsVersion(msg, v);
}

/** Persist "seen" under the exact key AnnouncementBanner checks. */
export function markAnnouncementSeen(ann: Announcement | null | undefined): void {
  const id = ann?.announcementId || "";
  if (!id) return;
  try {
    localStorage.setItem(DISMISS_KEY, id);
  } catch {
    /* private mode — worst case the banner shows one more time */
  }
}
