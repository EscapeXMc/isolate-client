/**
 * Pre-paint theme bootstrap.
 *
 * Loaded from <head> so the page never paints in the wrong colour scheme.
 * It must stay in sync with the ThemeProvider's storageKey ("isolate-appearance")
 * in the app bundle — the two used to disagree, which meant the theme the
 * visitor picked was never the one that was restored.
 *
 * Resolution order (first match wins):
 *   1. An explicit choice the visitor made via the Appearance toggle
 *      (localStorage "isolate-appearance" = "light" | "dark").
 *   2. The operating system preference via prefers-color-scheme.
 *   3. Dark, as a last resort.
 *
 * BOTH the class (light/dark) and the data-theme attribute are set here:
 * clay-override.css — the skin loaded last on every page — keys its dark
 * mode off `html[data-theme="dark"]`, so setting only the class left the
 * attribute stale and the site stuck on light regardless of the OS.
 */
(function () {
  "use strict";

  var KEY = "isolate-appearance";
  var DEFAULT = "dark";
  var root = document.documentElement;

  function systemTheme() {
    try {
      if (
        window.matchMedia &&
        window.matchMedia("(prefers-color-scheme: dark)").matches
      ) {
        return "dark";
      }
      return "light";
    } catch (e) {
      return DEFAULT;
    }
  }

  function apply(theme) {
    if (theme !== "light" && theme !== "dark") theme = DEFAULT;

    // Class + attribute must agree — the skins read both.
    root.classList.remove("light", "dark");
    root.classList.add(theme);
    root.setAttribute("data-theme", theme);

    root.style.colorScheme = theme === "light" ? "light" : "dark";

    // Some Android WebViews force their own dark mode on top of ours and
    // invert the colours. Pinning the scheme stops that.
    var meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute(
        "content",
        theme === "light" ? "only light" : "only dark"
      );
    }
  }

  var stored = null;
  try {
    stored = localStorage.getItem(KEY);
  } catch (e) {
    /* private mode */
  }

  // An explicit visitor choice wins; otherwise follow the OS.
  var theme =
    stored === "light" || stored === "dark" ? stored : systemTheme();

  apply(theme);
})();
