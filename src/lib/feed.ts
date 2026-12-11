// Titlebar notification feed — what the bell shows when clicked.
//
// Two public sources, merged newest-first:
//   1. Firebase RTDB `releases/announcement` — the live announcement the
//      Rust release-listener also watches (public read, no auth).
//   2. GitHub releases for this repo — the same history the Rust updater
//      checks, so every past version the client shipped shows up here.
//
// The two fetches run in parallel and never sink each other: if GitHub is
// rate-limited the announcement still shows, and vice versa. Only when BOTH
// fail does fetchReleaseFeed() reject (offline).
import type { Announcement } from "./types";

export type FeedItem = {
  id: string;
  kind: "announcement" | "update";
  title: string;
  message: string;
  /** epoch ms (0 when the source gave no usable date) */
  at: number;
  /** release page, when the source had one */
  url?: string;
};

const RTDB_RELEASES = "https://isolateclient-default-rtdb.firebaseio.com/releases";
const GH_RELEASES =
  "https://api.github.com/repos/EscapeXMc/isolate-client/releases?per_page=15";

type GhRelease = {
  tag_name?: string;
  name?: string;
  body?: string;
  published_at?: string;
  html_url?: string;
  draft?: boolean;
};

async function jget<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as T;
}

function parseAt(v: number | string | undefined): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const t = Date.parse(v);
    if (!Number.isNaN(t)) return t;
  }
  return 0;
}

/** Newest first. Resolves to [] only when both sources answered with nothing. */
export async function fetchReleaseFeed(): Promise<FeedItem[]> {
  const [fb, gh] = await Promise.allSettled([
    jget<{ announcement?: Announcement | null }>(`${RTDB_RELEASES}.json`),
    jget<GhRelease[]>(GH_RELEASES),
  ]);

  if (fb.status === "rejected" && gh.status === "rejected") {
    throw new Error("offline"); // both sources down — caller shows the error
  }

  const out: FeedItem[] = [];

  if (fb.status === "fulfilled") {
    const a = fb.value?.announcement;
    const title = a?.announcementTitle?.trim() || "";
    const message = a?.announcementMessage?.trim() || "";
    if (title || message) {
      out.push({
        id: a?.announcementId || "announcement",
        kind: "announcement",
        title: title || "Announcement",
        message,
        at: parseAt(a?.updatedAt) || Date.now(),
      });
    }
  }

  if (gh.status === "fulfilled" && Array.isArray(gh.value)) {
    for (const r of gh.value) {
      if (r.draft) continue;
      const at = parseAt(r.published_at);
      out.push({
        id: r.tag_name || r.name || `rel-${at}`,
        kind: "update",
        title: r.name?.trim() || r.tag_name?.trim() || "Update",
        message: (r.body || "").trim(),
        at,
        url: r.html_url,
      });
    }
  }

  out.sort((a, b) => b.at - a.at);
  return out;
}
