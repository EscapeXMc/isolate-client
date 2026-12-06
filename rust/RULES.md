# Port rules

Behavior the port must keep exactly, learned from corrections. Every agent prompt rust-anything writes includes these rules. Edit them by hand, or add one with `rust-anything rules --add`.

- Firebase session tokens live in Rust (app_dir/fb_session.json); the TS layer keeps only a sync in-memory mirror of {hasSession,email} for the synchronous fbHasSession()/fbEmail() call sites, refreshed after every auth mutation.
- Tauri commands that do HTTP must use reqwest::blocking inside spawn_blocking (never on the tokio runtime directly) to avoid the Cannot drop a runtime panic.
- HTTP in commands uses the existing blocking() helper (block_in_place when on the tokio runtime), matching http_get/http_post_json — never raw reqwest on the async runtime.
- Tauri commands use the codebase's blocking() helper (block_in_place on the tokio runtime) for HTTP — matching http_get/http_post_json/discord_api — never raw reqwest::blocking on the async runtime.
