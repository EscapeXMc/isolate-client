#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

fn main() {
    // Linux/Wayland: WebKitGTK's DMA-BUF renderer + surface compositing can
    // fail to negotiate input regions on some Wayland compositors — the
    // window renders fine but the whole UI ignores clicks/keys until you
    // maximize/restore. Must be set before the webview is created.
    // (Ref: cc-switch wiki, tauri-apps/tauri#8541)
    #[cfg(target_os = "linux")]
    {
        if std::env::var("WEBKIT_DISABLE_COMPOSITING_MODE").is_err() {
            std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
        }
        if std::env::var("WEBKIT_DISABLE_DMABUF_RENDERER").is_err() {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
    }
    isolate_lib::run();
}
