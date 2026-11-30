---
name: creamy-linux-webapp
description: Builds warm, cream-themed web interfaces using a customizable 60-30-10 color rule and packages them as standalone Linux desktop applications (Tauri/Electron with .AppImage, .deb, and .desktop files). Use when creating a cream-aesthetic UI, warm minimalist web app, or converting a web frontend into a native Linux desktop app.
---

# Creamy Theme Web & Linux Desktop App Builder (60-30-10 Color System)

You are building a cohesive, warm "creamy" aesthetic web application designed to run smoothly as a standalone Linux desktop application.

## Step 1: Mandatory Color Prompt (60-30-10 Rule)
**BEFORE generating any UI code or project files**, stop and ask the user to choose their three core colors following the **60-30-10 design rule**, keeping a soft, creamy, organic warmth (avoiding harsh `#FFFFFF` white or pure `#000000` black):

1. **60% Main Color (Dominant Canvas & Background)**:
   - *Default / Suggested*: Warm Alabaster (`#FAF6F0`), Vanilla Cream (`#F9F4EA`), or Soft Linen (`#F7F2E9`).
2. **30% Secondary Color (Cards, Sidebars, Titlebars & Surfaces)**:
   - *Default / Suggested*: Soft Oat (`#F3ECE1`), Warm Latte (`#EAE0D2`), or Toasted Almond (`#E8DEC8`).
3. **10% Accent Color (Primary Buttons, Active States, Highlights & Focus Rings)**:
   - *Default / Suggested*: Terracotta Clay (`#C86D44`), Matcha Sage (`#5E7C60`), Caramel Honey (`#C88A4B`), or Spiced Plum (`#7D4E68`).

*Note: If the user says "use defaults" or provides only 1–2 colors, auto-complete the remaining slots harmoniously within the creamy aesthetic and confirm the final 3 hex codes before building.*

---

## Step 2: Visual Design System & Token Mapping
Once the user provides their **Main (60%)**, **Secondary (30%)**, and **Accent (10%)** colors, map them into CSS variables and derive harmonious typography, borders, and hover states:

```css
:root {
  /* User's 60-30-10 Core Palette */
  --color-main-60: <USER_MAIN_HEX>;         /* 60%: App canvas, main background */
  --color-secondary-30: <USER_SECONDARY_HEX>; /* 30%: Sidebars, cards, headers, panels */
  --color-accent-10: <USER_ACCENT_HEX>;     /* 10%: Primary buttons, active badges, links */

  /* Derived Creamy Surface & Border Tokens */
  --bg-elevated: color-mix(in srgb, var(--color-main-60) 70%, #FFFFFF 30%);
  --bg-hover: color-mix(in srgb, var(--color-secondary-30) 85%, #2C2520 15%);
  --border-subtle: color-mix(in srgb, var(--color-secondary-30) 80%, #2C2520 20%);
  --accent-hover: color-mix(in srgb, var(--color-accent-10) 85%, #000000 15%);
  --accent-soft: color-mix(in srgb, var(--color-accent-10) 15%, var(--color-main-60) 85%);

  /* Warm Ink Typography (Ensure >= 4.5:1 WCAG contrast against 60% & 30% surfaces) */
  --text-primary: #2C2520;     /* Dark Espresso */
  --text-secondary: #6B5E54;   /* Roasted Mocha */
  --text-muted: #9A8D82;       /* Warm Taupe */
  --text-on-accent: #FFFDF9;   /* Whipped Cream */

  /* Tactile Shadows */
  --shadow-soft: 0 4px 16px -2px rgba(44, 37, 32, 0.06);
  --shadow-card: 0 1px 3px rgba(44, 37, 32, 0.05), 0 8px 24px -4px rgba(44, 37, 32, 0.04);
}
```

### Typography & Layout Rules
- **60-30-10 Enforcement**: Strictly maintain visual balance—60% open creamy canvas (`--color-main-60`), 30% structural containers/cards (`--color-secondary-30`), and 10% focused call-to-actions/highlights (`--color-accent-10`).
- **Font Pairing**: Pair an editorial serif (`Newsreader`, `Fraunces`, or `Lora`) for display headings with a clean sans-serif (`Plus Jakarta Sans`, `Inter`, or system Linux UI fonts) for controls and body text.
- **Tactile Surfaces**: Use `border-radius: 12px`–`16px` on cards, `8px` on buttons/inputs, and `1px solid var(--border-subtle)` borders.
- **Desktop App Polish**: Set `user-select: none` on window chrome/navbars, support keyboard shortcuts (`Ctrl+K`, `Esc`), and design a clean sidebar/header suited for Linux desktop environments (GNOME/KDE/Hyprland).

---

## Step 3: Linux Desktop Application Architecture
1. **Preferred Stack**:
   - **Default (Lightweight)**: **Tauri v2** (Rust backend + Vite/React/HTML frontend) for low RAM usage (~30–50MB) and native WebKitGTK rendering on Linux.
   - **Alternative**: **Electron** if complex Node.js native modules or Chromium APIs are required.
2. **Linux Compatibility**:
   - Pair any `backdrop-filter` glass effects with solid semi-opaque creamy fallbacks (`color-mix(in srgb, var(--color-main-60) 92%, transparent)`) to prevent WebKitGTK rendering artifacts on Linux.
   - Note `WEBKIT_DISABLE_DMABUF_RENDERER=1` in the README/launch script for Wayland + NVIDIA compatibility.

---

## Step 4: Linux Packaging & Desktop Integration
Include ready-to-run Linux packaging files in every generated project:

1. **Bundle Targets**: Configure `tauri.conf.json` (or `electron-builder`) to build `.AppImage` and `.deb` packages.
2. **Desktop Entry (`app-name.desktop`)**:
   ```ini
   [Desktop Entry]
   Name=App Name
   Comment=Creamy themed desktop application
   Exec=/usr/local/bin/app-name
   Icon=app-name
   Terminal=false
   Type=Application
   Categories=Utility;
   ```
3. **Build Script (`build-linux.sh`)**: Provide an executable script (`chmod +x build-linux.sh`) that installs dependencies, builds the production bundle, and outputs the `.AppImage` and `.deb` installers.
