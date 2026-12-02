# Release Checklist (Isolate Client)

Har release par ye steps. Updater + live announcements isi flow se chalte hain.

## 1. Version bump
- [ ] `package.json` → `version` (semver: `X.Y.Z`)
- [ ] `src-tauri/Cargo.toml` → `[package] version`
- [ ] `src-tauri/tauri.conf.json` → `version` (agar set hai)
- [ ] `npm run build` passes (tsc + vite)

## 2. Build via CI (primary)
- [ ] Commit + push (`client: …` / `site: …` prefix, author EscapeXMc)
- [ ] GitHub Actions → `build.yml` → **Run workflow**
- [ ] Release job clobbers assets on `v0.1.0` release:
      `IsolateClient_<ver>_windows64-setup.exe`, `_x64.msi`, `_windows-x64.zip`
- [ ] Release page par asset URL + size note kar lo (sirf manual push ke liye)

## 3. Checksum — sirf manual/single-platform push ke liye
```bash
curl -4 -L -o /tmp/rel.exe <asset-url>
sha256sum /tmp/rel.exe   # → sha256
```
**Warning:** `downloadUrl`/`sha256`/`size` kabhi multi-platform release par mat
push karo. `apply_fb_latest` (lib.rs) inhe GitHub se chune hue *per-OS asset*
ki jagah overwrite kar deta hai — yaani Linux clients ko Windows `.exe` mil
jayega aur sha256 mismatch par install ruk jayega. Default flow me ye fields
**push hi nahi hote**, har OS apna asset (`pick_release_asset`) khud chunta hai
(Windows → setup.exe, Linux → AppImage).

## 4. Firebase push (live release state + announcement)

**Primary (automatic):** `release-notify.yml`
- Release publish hote hi khud chalta hai, ya manually:
  `gh workflow run release-notify.yml -f version=X.Y.Z`
- Sirf `FIREBASE_DB_URL` repo secret chahiye (already set). `FIREBASE_AUTH`
  optional hai — RTDB rules abhi public write allow karte hain; rules lock
  karne par secret add kar dena aur workflow auth khud use kar lega.
- Ye `releases/latest` (update gating) + `releases/announcement` (banner)
  dono push karta hai.

**Fallback (manual, advanced flags):**
```bash
FIREBASE_DB_URL=https://isolateclient-default-rtdb.firebaseio.com \
node scripts/push-release.mjs \
  --version X.Y.Z \
  --url <asset-url> [--sha256 <hex> --size <bytes>] \
  [--notes-file /tmp/notes.md] \
  [--announce-id "YYYY-MM-DD-X.Y.Z" \
   --announce-title "X.Y.Z is live!" \
   --announce-message "<one-liner>"]
```
- `--force` → clients ko "Later" nahi dikhega (forceUpdate)
- `--min-version A.B.C` → usse purane clients forced update honge
- Open clients ke liye: **15 second** me `release-update` event chala jayega
  (announcement banner + update modal turant).

## 5. Verify
- [ ] `curl -4 "https://isolateclient-default-rtdb.firebaseio.com/releases/latest.json"`
      → `latestVersion` naya dikh raha
- [ ] `…/releases/announcement.json` → banner title/message aa gaya
- [ ] App restart → update modal + banner aaya (dismiss ke baad wahi id
      dobara nahi dikhti)
- [ ] Update Now → Downloading → Installing → Restart
      (sha256 verify tabhi jab manually `sha256` push kiya ho)
- [ ] `~/.isolate/install.log` me `[start]/[done]` lines (instance installs)

## Firebase schema (reference)
```json
{
  "releases": {
    "latest": {
      "latestVersion": "X.Y.Z",
      "minSupportedVersion": "0.1.0",
      "forceUpdate": false,
      "updatedAt": 1763800000000
    },
    "announcement": {
      "announcementId": "YYYY-MM-DD-X.Y.Z",
      "announcementTitle": "X.Y.Z is live!",
      "announcementMessage": "…",
      "updatedAt": 1763800000000
    }
  }
}
```
Optional (manual/single-platform hi — dekho §3 warning):
`downloadUrl`, `sha256`, `size`, `releaseNotes`, `forceUpdate`, `minSupportedVersion`.

Rules: public **read** ✅ — aur abhi public **write** bhi (yanic koi bhi
`releases/*` overwrite kar sakta hai). Firebase Console → Realtime Database →
Rules me `releases/` par lock kar dena, phir `FIREBASE_AUTH` (database secret)
repo secret me daal do — workflow auth ko already support karta hai. Client
sirf **padhta** hai, isliye lock karne se user side par koi farak nahi padta.
