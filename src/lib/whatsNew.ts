// ============================================================
// "What's new" copy for the post-update celebration overlay.
//
// Keyed by the version that was JUST installed (the value
// `consume_just_updated` reports). Plain words only — this is read by
// players, so no internal/admin detail, no jargon, no version-branch
// talk. Every line should answer "what does this do for me?".
//
// A version with no entry falls back to `FALLBACK`, so an update that
// ships before its copy is written still gets a polite screen instead
// of an empty one.
// ============================================================

export interface WhatsNewEntry {
  /** Big line under the version number. */
  headline: string;
  /** Things that are new / better. */
  added: string[];
  /** Things that were broken and are now fixed. */
  fixed: string[];
}

export const WHATS_NEW: Record<string, WhatsNewEntry> = {
  "3.0.5": {
    headline: "Here's what changed",
    added: [
      "Your Profiles page is rebuilt — search, select and duplicate any profile in one click",
      "The Versions page now shows real Minecraft cover art with a quick loader picker",
      "Installing shows exactly what's happening: a live list of every file being downloaded, with a progress bar",
      "Open any version for a full detail view with its loaders, options and a pinned action bar",
    ],
    fixed: [
      "The install bar no longer covers the loader tabs or the version buttons",
      "Java, mod packs and performance packs now report progress too — no bar gets stuck halfway",
    ],
  },
  "3.0.3": {
    headline: "Here's what changed",
    added: [
      "A brand-new Home screen with a live Minecraft runner made from real block textures",
      "Chat messages send instantly now, with a smooth animation when one arrives",
      "Store and Looks let you browse every skin, cape and elytra in real 3D",
      "EscapeXOG is already sitting in your friends list",
    ],
    fixed: [
      "Microsoft sign-in opens the code page for you and shows your code big",
      "The launcher is a lot faster — Store and Looks no longer slow it down",
      "Sign in with email and password straight from the Accounts page",
    ],
  },
};

const FALLBACK: WhatsNewEntry = {
  headline: "Here's what changed",
  added: ["Improvements across the launcher"],
  fixed: ["Bug fixes and performance tweaks"],
};

/** Copy for `version`, falling back so the overlay is never empty. */
export function whatsNewFor(version: string): WhatsNewEntry {
  return WHATS_NEW[version] ?? FALLBACK;
}
