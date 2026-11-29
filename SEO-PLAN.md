# SEO Plan — Dominate `isolateclient` & rank for `isolate`

Last updated: 27 Nov 2026 · Site: https://isolateclient.in

**Goal:**
- `#1` for **isolateclient** (one word) — easy & fast, exact-match domain advantage.
- Push **isolate** (bare word) up — harder: common English word + a popular Modrinth mod named "Isolate" already ranks.

Status legend: ✅ already done · ⬜ todo · 🔶 partial

---

## 1. Fix Title & Meta Tags (exact keyword match) — ✅ DONE

Google reads `<title>` and `<h1>` first to decide what the site is.

**Current state (applied & verified in `site/public/index.html`):**
- `<title>` = `IsolateClient — Free Minecraft FPS Boost Launcher & Client` ✅
- `<meta name="description">` = `Download IsolateClient (Isolate Client) — the free lightweight Minecraft launcher for Windows and Linux with built-in 2x FPS boost, performance mods, cosmetics, and profiles.` ✅ (both spellings)
- `<link rel="canonical" href="https://isolateclient.in/">` ✅ already present
- `og:title` / `og:description` / `twitter:title` / `twitter:description` synced to match ✅
- `<h1 class="sr-only">` now reads `IsolateClient (Isolate Client) — free Minecraft FPS boost launcher for Windows and Linux: play Minecraft without the frame drops` ✅
- Visible hero subtitle now reads `IsolateClient — known as Isolate Client — is a free launcher for Windows and Linux, with built-in 2x FPS boost, performance mods, skins and profiles ready before you press play.` ✅ (visual hero `h2` "Play Minecraft without the frame drops" kept as-is)
- Browser render check passed (title/h1/JSON-LD correct, no new console errors) ✅

**Change in `site/public/index.html` `<head>`:**

```html
<title>IsolateClient — Free Minecraft FPS Boost Launcher &amp; Client</title>
<meta name="description" content="Download IsolateClient (Isolate Client) — the free lightweight Minecraft launcher for Windows and Linux with built-in 2x FPS boost, performance mods, cosmetics, and profiles." />
<link rel="canonical" href="https://isolateclient.in/" />
```

**`<h1>`:** keep the visual hero text ("Play Minecraft without the frame drops"), and make sure a clean subtitle/heading contains **IsolateClient** and **Isolate Client** naturally so Google sees both spellings.

- Done: `sr-only` `<h1>` now leads with `IsolateClient (Isolate Client)` ✅, and the visible hero subtitle carries both spellings ✅.

---

## 2. Add WebSite + SoftwareApplication schema with `alternateName` — ✅ DONE

Tells Google directly: *"the official brand name of isolateclient.in is IsolateClient (also known as Isolate Client / Isolate)."*

**Applied & verified (edited the existing graph in `site/public/index.html`, no duplicate added):**
- `WebSite`: `name: "IsolateClient"`, `alternateName: ["Isolate Client", "Isolate Minecraft Client"]`, `url: "https://isolateclient.in/"` ✅
- `SoftwareApplication`: `name: "IsolateClient"`, `alternateName: "Isolate Client"`, `operatingSystem: "Windows, Linux"`, `applicationCategory: "GameApplication"`, `offers: {price: "0", priceCurrency: "USD", url}`, `url: "https://isolateclient.in/"` ✅
- `Organization`, `FAQPage`, `BreadcrumbList` nodes preserved untouched ✅
- JSON parses as valid JSON-LD (single `<script type="application/ld+json">` block, 5 nodes) ✅

```html
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "name": "IsolateClient",
      "alternateName": ["Isolate Client", "Isolate Minecraft Client"],
      "url": "https://isolateclient.in/"
    },
    {
      "@type": "SoftwareApplication",
      "name": "IsolateClient",
      "alternateName": "Isolate Client",
      "operatingSystem": "Windows, Linux",
      "applicationCategory": "GameApplication",
      "offers": { "@type": "Offer", "price": "0", "priceCurrency": "USD" },
      "url": "https://isolateclient.in/"
    }
  ]
}
</script>
```

**Bonus:** this `WebSite` schema replaces the plain domain text `isolateclient.in` above the search result with the clean brand name **IsolateClient** once Google recrawls.

---

## 3. Build "entity authority" (why Modrinth & YouTube outrank us) — ⬜

Google ranks high-trust platforms first until **our own domain** has links pointing back to it. Every profile must link back to `https://isolateclient.in`.

| Where | What to do |
|---|---|
| **GitHub (EscapeXMc)** | Put `https://isolateclient.in` in the repo **Website** field and in `README.md` of IsolateClient / IsolateClientMod. Add repo **topics**: `isolateclient`, `isolate-client`, `minecraft-launcher`, `minecraft-client`. |
| **Modrinth** | In the IsolateClientMod project description + sidebar links, link directly to `https://isolateclient.in` with anchor text **IsolateClient / Isolate Client**. |
| **YouTube (@isolateclient)** | Add the site in channel **Links**, and at the very top of every video description: `Download IsolateClient: https://isolateclient.in` |
| **Discord / socials / server lists** | Discord server invite description, Modrinth profile, Minecraft server/client directories → list `https://isolateclient.in` as the official website. |

---

## 4. Make sure Googlebot sees real HTML (not an empty React root) — ✅ mostly

**Current state (verified):** the site is a **static export** — every page ships full prerendered HTML (headers, features, FAQ text are in the file), so Google reads content without JS. ✅

Manual double-check (2 min):
1. Google Search Console → **URL Inspection** → `https://isolateclient.in/`
2. **Test Live URL → View Tested Page → HTML** — confirm the body is *not* just `<div id="root"></div>`.
3. If it ever comes back empty, enable SSG / prerendering (vite-plugin-ssg or static HTML fallback).

### Sitemap — ✅ done
- `https://isolateclient.in/sitemap.xml` exists with 16 URLs (`/`, locales, `/download`, `/faq`, `/plans/`, `/store`, `/team`, `/contact`, `/account`, `/subdomains`, `/uninstall`, `/preview`, `/privacy`, `/terms`). ✅
- `robots.txt` = `Allow: /` + `Sitemap: https://isolateclient.in/sitemap.xml` ✅
- **Submit/refresh in Google Search Console:** Sitemaps → submit `https://isolateclient.in/sitemap.xml`.

---

## Execution checklist

- [x] **1a.** Update `<title>` in `site/public/index.html` ✅
- [x] **1b.** Update `<meta name="description">` (both spellings: IsolateClient + Isolate Client) ✅
- [x] **1c.** Weave `IsolateClient` (one word) into visible copy near the `<h1>` ✅ (sr-only h1 + hero subtitle; hero `h2` unchanged)
- [x] **2a.** Edit existing JSON-LD: set `name: "IsolateClient"` + `alternateName` on `WebSite` and `SoftwareApplication` ✅
- [ ] **3a.** GitHub repo Website field + README backlinks + topics
- [ ] **3b.** Modrinth project description/sidebar backlink
- [ ] **3c.** YouTube channel link + video-description backlinks
- [ ] **3d.** Discord / directories official-website backlinks
- [ ] **4a.** URL Inspection live-HTML check on `/`
- [ ] **4b.** Submit sitemap in Search Console
- [ ] **Deploy:** commit → push → `cd site && npx vercel --prod --yes` (Vercel does **not** auto-deploy on push)
- [ ] **Request indexing** for `/` in URL Inspection after deploy

## Notes / traps

- **Only one JSON-LD `WebSite`/`SoftwareApplication` entity per page** — edit the existing graph, never append a duplicate.
- Localized pages (`index-de/es/fr/nl`) keep their own titles; the one-word brand goes in the English `index.html` first.
- Ranking for bare **isolate** is a longer game: entity authority (step 3) + brand searches are what eventually flip it past Modrinth/YouTube.
- Keep the AdSense snippet (`ca-pub-2088322830733233`) intact in every page's `<head>` while editing.
