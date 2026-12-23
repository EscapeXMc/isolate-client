// ============================================================
// Firebase Auth (Identity Toolkit + securetoken) and Realtime
// Database over plain REST — no SDK.
//
// Rust owns the session: refresh/id tokens live in
// `app_dir()/fb_session.json`, never in the webview's localStorage.
// The TS layer keeps only a sync in-memory mirror of
// {hasSession,email} for the synchronous fbHasSession()/fbEmail()
// call sites, refreshed from the FbState every auth command
// returns (see rust/RULES.md).
//
// The Web API key below is a public client identifier, not a secret.
// Reads: public rules (with token fallback). Writes: admin session.
// ============================================================

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::{app_dir, blocking, http_client};

const RTDB: &str = "https://isolateclient-default-rtdb.firebaseio.com";
const IDP: &str = "https://identitytoolkit.googleapis.com/v1";
const SECURE: &str = "https://securetoken.googleapis.com/v1"; // refresh endpoint
const API_KEY: &str = "AIzaSyCDV6HqagLJtYoZZqO2Fvf9dA1kjTXXTRM";
const ADMIN_SEED: &str = "admin@isolateclient.in";

// ---------------------------------------------------------------- state

/// Returned by every auth command so the TS mirror can be refreshed
/// without a second round-trip.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FbState {
    pub token: Option<String>,
    pub has_session: bool,
    pub email: Option<String>,
}

impl FbState {
    fn empty() -> Self {
        Self { token: None, has_session: false, email: None }
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Session {
    #[serde(default)]
    id_token: String,
    #[serde(default)]
    refresh_token: String,
    /// Unix millis. 0 = unknown / expired.
    #[serde(default)]
    exp: i64,
}

fn session_path() -> PathBuf {
    app_dir().join("fb_session.json")
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn load_session() -> Session {
    fs::read_to_string(session_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_session(s: &Session) {
    let p = session_path();
    if let Some(dir) = p.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let _ = fs::write(&p, serde_json::to_string(s).unwrap_or_else(|_| "{}".into()));
}

/// A live (unexpired) id token, if one is stored.
fn valid_token(s: &Session) -> Option<String> {
    if !s.id_token.is_empty() && now_ms() < s.exp {
        Some(s.id_token.clone())
    } else {
        None
    }
}

// ---------------------------------------------------------------- JWT

fn b64url_decode(s: &str) -> Option<Vec<u8>> {
    base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(s)
        .ok()
        .or_else(|| base64::engine::general_purpose::URL_SAFE.decode(s).ok())
        .or_else(|| {
            let mut t = s.to_string();
            while t.len() % 4 != 0 {
                t.push('=');
            }
            base64::engine::general_purpose::URL_SAFE.decode(&t).ok()
        })
}

/// `email` claim from an id token, if present and decodable.
fn token_email(tok: &str) -> Option<String> {
    let payload = tok.split('.').nth(1)?;
    let raw = b64url_decode(payload)?;
    let v: Value = serde_json::from_slice(&raw).ok()?;
    v.get("email").and_then(|e| e.as_str()).map(|s| s.to_string())
}

fn state_of(s: &Session) -> FbState {
    let token = valid_token(s);
    let has_session = token.is_some() || !s.refresh_token.is_empty();
    let email = token.as_ref().and_then(|t| token_email(t));
    FbState { token, has_session, email }
}

// ---------------------------------------------------------------- HTTP

/// POST JSON, returning (status, parsed body) — Firebase reports failures
/// in the body alongside a 4xx, so the body is needed either way.
fn rest_post(url: &str, body: &Value) -> Result<(u16, Value), String> {
    blocking(|| {
        let c = http_client(30)?;
        let resp = c.post(url).json(body).send().map_err(|e| e.to_string())?;
        let status = resp.status().as_u16();
        let text = resp.text().map_err(|e| e.to_string())?;
        Ok((status, serde_json::from_str(&text).unwrap_or(Value::Null)))
    })
}

fn is_ok(status: u16) -> bool {
    (200..300).contains(&status)
}

/// GET returning (status, parsed body); `null` nodes parse to Value::Null.
fn rest_get(url: &str) -> Result<(u16, Value), String> {
    blocking(|| {
        let c = http_client(30)?;
        let resp = c.get(url).send().map_err(|e| e.to_string())?;
        let status = resp.status().as_u16();
        let text = resp.text().map_err(|e| e.to_string())?;
        Ok((status, serde_json::from_str(&text).unwrap_or(Value::Null)))
    })
}

/// JS `Number(v) || 3600` — identitytoolkit returns `expiresIn` as a
/// *string*, securetoken returns `expires_in` as a number.
fn num_or(v: Option<&Value>, fallback: i64) -> i64 {
    match v {
        Some(Value::Number(n)) => n.as_i64().unwrap_or(fallback),
        Some(Value::String(s)) => s.trim().parse().unwrap_or(fallback),
        _ => fallback,
    }
}

// ---------------------------------------------------------------- auth

/// Mirror of the JS `authMessage()` wording — keep byte-identical.
fn auth_message(msg: &str) -> String {
    if msg.contains("INVALID_LOGIN")
        || msg.contains("EMAIL_NOT_FOUND")
        || msg.contains("INVALID_PASSWORD")
    {
        "Wrong email or password.".into()
    } else if msg.contains("EMAIL_EXISTS") {
        "That email is already registered.".into()
    } else if msg.contains("WEAK_PASSWORD") {
        "Password must be at least 6 characters.".into()
    } else if msg.contains("TOO_MANY_ATTEMPTS") {
        "Too many attempts — try again later.".into()
    } else {
        msg.to_string()
    }
}

/// Shared handler: stores the session or returns a human-readable error.
fn consume_auth(ok: bool, j: &Value, action: &str) -> Result<Session, String> {
    // accounts:* endpoints return camelCase (idToken); keep snake_case as fallback.
    let id = j
        .get("idToken")
        .or_else(|| j.get("id_token"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    if !ok || id.is_none() {
        let msg = j
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(|m| m.as_str())
            .unwrap_or("");
        return Err(if msg.is_empty() {
            format!("{} failed.", action)
        } else {
            format!("{} failed: {}", action, auth_message(msg))
        });
    }
    let exp = num_or(
        j.get("expiresIn").or_else(|| j.get("expires_in")),
        3600,
    );
    let mut s = Session {
        id_token: id.unwrap(),
        refresh_token: String::new(),
        exp: now_ms() + exp * 1000 - 60_000,
    };
    if let Some(rf) = j
        .get("refreshToken")
        .or_else(|| j.get("refresh_token"))
        .and_then(|v| v.as_str())
    {
        s.refresh_token = rf.to_string();
    }
    Ok(s)
}

fn auth_endpoint(path: &str, email: &str, password: &str, action: &str) -> Result<FbState, String> {
    let url = format!("{}/{}?key={}", IDP, path, API_KEY);
    let body = json!({ "email": email, "password": password, "returnSecureToken": true });
    let (status, j) = rest_post(&url, &body)?;
    let s = consume_auth(is_ok(status), &j, action)?;
    save_session(&s);
    Ok(state_of(&s))
}

/// Current id token, refreshing it first when expired.
/// Network failure leaves the stored session untouched (matches JS `catch`).
fn ensure_token() -> FbState {
    let mut s = load_session();
    if let Some(t) = valid_token(&s) {
        return FbState { token: Some(t), has_session: true, email: token_email(&s.id_token) };
    }
    if s.refresh_token.is_empty() {
        return state_of(&s);
    }
    let url = format!("{}/token?key={}", SECURE, API_KEY);
    let body = json!({ "grant_type": "refresh_token", "refresh_token": s.refresh_token });
    match rest_post(&url, &body) {
        Ok((status, j)) => {
            let id = j
                .get("id_token")
                .and_then(|v| v.as_str())
                .map(|t| t.to_string());
            if !is_ok(status) || id.is_none() {
                // refresh rejected — drop the session (JS calls fbSignOut here)
                let _ = fs::remove_file(session_path());
                return FbState::empty();
            }
            s.id_token = id.unwrap();
            s.exp = now_ms() + num_or(j.get("expires_in"), 3600) * 1000 - 60_000;
            if let Some(rf) = j.get("refresh_token").and_then(|v| v.as_str()) {
                s.refresh_token = rf.to_string();
            }
            save_session(&s);
            state_of(&s)
        }
        // Transport error: JS returns null and keeps the session.
        Err(_) => state_of(&s),
    }
}

// ---------------------------------------------------------------- RTDB

/// Public read; retries with the session token when rules answer 401.
fn db_get(path: &str) -> Result<Value, String> {
    let url = format!("{}/{}.json", RTDB, path);
    let (mut status, mut body) = rest_get(&url)?;
    if status == 401 {
        if let Some(tok) = ensure_token().token {
            let (s2, b2) = rest_get(&format!("{}?auth={}", url, tok))?;
            status = s2;
            body = b2;
        }
    }
    if status == 401 {
        return Err("denied".into());
    }
    if !(200..300).contains(&status) {
        return Err(format!("HTTP {}", status));
    }
    Ok(body)
}

/// Authenticated write — requires a live session.
fn db_write(path: &str, method: &str, body: Option<&Value>) -> Result<(), String> {
    let tok = ensure_token().token.ok_or("Not signed in.")?;
    let url = format!("{}/{}.json?auth={}", RTDB, path, tok);
    blocking(|| {
        let c = http_client(30)?;
        let mut req = match method {
            "PUT" => c.put(&url),
            "PATCH" => c.patch(&url),
            "DELETE" => c.delete(&url),
            other => return Err(format!("unsupported method {}", other)),
        };
        if let Some(b) = body {
            req = req.json(b);
        }
        let resp = req.send().map_err(|e| e.to_string())?;
        let status = resp.status().as_u16();
        if status == 401 || status == 403 {
            return Err("Permission denied — sign in again.".into());
        }
        if !(200..300).contains(&status) {
            return Err(format!("HTTP {}", status));
        }
        Ok(())
    })
}

/// Unauthenticated write (telemetry, discord/ely mirrors) — token only
/// when one happens to be available. Never carries admin powers.
fn db_write_public(path: &str, body: &Value, method: &str) -> Result<(), String> {
    let tok = ensure_token().token;
    let q = match &tok {
        Some(t) => format!("?auth={}", t),
        None => String::new(),
    };
    let url = format!("{}/{}.json{}", RTDB, path, q);
    blocking(|| {
        let c = http_client(30)?;
        let mut req = match method {
            "PUT" => c.put(&url),
            "PATCH" => c.patch(&url),
            other => return Err(format!("unsupported method {}", other)),
        };
        req = req.json(body);
        let resp = req.send().map_err(|e| e.to_string())?;
        let status = resp.status().as_u16();
        if !(200..300).contains(&status) {
            return Err(format!("HTTP {}", status));
        }
        Ok(())
    })
}

/// Append-only push (unique key) under a path. Returns the new key.
fn db_push(path: &str, body: &Value) -> Result<String, String> {
    let url = format!("{}/{}.json", RTDB, path);
    let (status, j) = rest_post(&url, body)?;
    if !is_ok(status) {
        return Err(format!("HTTP {}", status));
    }
    Ok(j.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string())
}

// ---------------------------------------------------------------- helpers

/// JS `typeof v === "string" ? v.trim() : ""`
fn str_of(v: Option<&Value>) -> String {
    v.and_then(|x| x.as_str()).map(|s| s.trim().to_string()).unwrap_or_default()
}

/// JS `Number(v) || 0` — strings coerce, everything else falls to 0.
fn num0(v: Option<&Value>) -> i64 {
    match v {
        Some(Value::Number(n)) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)).unwrap_or(0),
        Some(Value::String(s)) => s.trim().parse().unwrap_or(0),
        _ => 0,
    }
}

fn opt_str(v: Option<&Value>) -> Option<String> {
    let s = str_of(v);
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

// ---------------------------------------------------------------- types

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PartnerServer {
    pub id: String,
    pub name: String,
    pub ip: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub tags: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub banner: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logo: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub website: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub discord: Option<String>,
    pub count_mode: String,
    pub players: i64,
    pub players_total: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    pub order: i64,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminLogEntry {
    pub at: i64,
    pub action: String,
    pub target: String,
    pub by: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

/// Accepts both object-map and array shapes; drops disabled/nameless rows.
fn normalize(raw: &Value) -> Vec<PartnerServer> {
    let mut out: Vec<PartnerServer> = Vec::new();

    let mut push = |id: &str, v: &Value| {
        if !v.is_object() {
            return;
        }
        let o = v.as_object().unwrap();
        let name = str_of(o.get("name"));
        if name.is_empty() || o.get("enabled") == Some(&Value::Bool(false)) {
            return;
        }
        let tags = match o.get("tags") {
            Some(Value::Array(a)) => a.iter().map(|t| str_of(Some(t))).filter(|s| !s.is_empty()).collect(),
            _ => Vec::new(),
        };
        out.push(PartnerServer {
            id: id.to_string(),
            name,
            ip: str_of(o.get("ip")),
            summary: opt_str(o.get("summary")),
            description: opt_str(o.get("description")),
            tags,
            banner: opt_str(o.get("banner")),
            logo: opt_str(o.get("logo")),
            website: opt_str(o.get("website")),
            discord: opt_str(o.get("discord")),
            count_mode: if str_of(o.get("countMode")) == "fixed" { "fixed".into() } else { "live".into() },
            players: num0(o.get("players")),
            players_total: num0(o.get("playersTotal")),
            color: opt_str(o.get("color")),
            order: num0(o.get("order")),
            enabled: o.get("enabled") != Some(&Value::Bool(false)),
        });
    };

    if let Value::Array(a) = raw {
        for (i, v) in a.iter().enumerate() {
            let own = if v.is_object() {
                str_of(v.as_object().unwrap().get("id"))
            } else {
                String::new()
            };
            let id = if own.is_empty() { i.to_string() } else { own };
            push(&id, v);
        }
    } else if let Value::Object(map) = raw {
        for (k, v) in map {
            push(k, v);
        }
    }

    // JS: (a.order||0)-(b.order||0) || a.name.localeCompare(b.name).
    // localeCompare is locale-aware; ASCII lowercase compare matches it for
    // the server names we store (see rust/RULES.md).
    out.sort_by(|a, b| {
        a.order
            .cmp(&b.order)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    out
}

// ---------------------------------------------------------------- commands

/// Hydrate the session from disk. `legacy_refresh` seeds the file once for
/// installs that still keep the refresh token in webview localStorage.
// Every command here does blocking HTTP (reqwest::blocking, already wrapped
// in blocking()). As plain sync commands Tauri ran them INLINE on the
// main/event-loop thread — the 3-10s pollers (wallet token, chat, partners,
// config/ban/rank, admin) froze the whole webview repeatedly. `(async)`
// moves them onto the async runtime's threadpool (see lib.rs note).
#[tauri::command(async)]
pub fn fb_boot(legacy_refresh: Option<String>) -> FbState {
    let mut s = load_session();
    if s.refresh_token.is_empty() && s.id_token.is_empty() {
        if let Some(rt) = legacy_refresh.filter(|t| !t.is_empty()) {
            s.refresh_token = rt;
            save_session(&s);
        }
    }
    state_of(&s)
}

#[tauri::command(async)]
pub fn fb_has_session() -> bool {
    state_of(&load_session()).has_session
}

#[tauri::command(async)]
pub fn fb_email() -> Option<String> {
    state_of(&load_session()).email
}

#[tauri::command(async)]
pub fn fb_ensure_token() -> FbState {
    ensure_token()
}

#[tauri::command(async)]
pub fn fb_sign_in(email: String, password: String) -> Result<FbState, String> {
    auth_endpoint("accounts:signInWithPassword", &email, &password, "Sign-in")
}

#[tauri::command(async)]
pub fn fb_sign_up(email: String, password: String) -> Result<FbState, String> {
    auth_endpoint("accounts:signUp", &email, &password, "Sign-up")
}

/// Send Firebase's password-reset email (`accounts:sendOobCode`).
/// An unknown EMAIL_NOT_FOUND answers like success — we don't leak which
/// addresses are registered.
#[tauri::command(async)]
pub fn fb_reset_password(email: String) -> Result<(), String> {
    let url = format!("{}/accounts:sendOobCode?key={}", IDP, API_KEY);
    let body = json!({ "requestType": "PASSWORD_RESET", "email": email });
    let (status, j) = rest_post(&url, &body)?;
    if is_ok(status) {
        return Ok(());
    }
    let msg = j
        .get("error")
        .and_then(|e| e.get("message"))
        .and_then(|m| m.as_str())
        .unwrap_or("");
    if msg.contains("EMAIL_NOT_FOUND") {
        return Ok(());
    }
    if msg.contains("INVALID_EMAIL") {
        return Err("Enter a valid email address.".into());
    }
    Err("Couldn't send the reset email — try again.".into())
}

#[tauri::command(async)]
pub fn fb_sign_out() -> FbState {
    let _ = fs::remove_file(session_path());
    FbState::empty()
}

// ---- identity --------------------------------------------------------

#[tauri::command(async)]
pub fn fb_is_admin() -> bool {
    let s = load_session();
    if !state_of(&s).has_session {
        return false;
    }
    let email = match state_of(&s).email {
        Some(e) => e.to_lowercase(),
        None => return false,
    };
    if email == ADMIN_SEED {
        return true;
    }
    match db_get("admins") {
        Ok(raw) => admin_list_lower(&raw).iter().any(|x| x == &email),
        Err(_) => false,
    }
}

/// `admins` as stored — array or object map of emails, trimmed only.
/// Matches JS `fbFetchAdminEmails`, which must NOT case-fold: the list is
/// written straight back on add/remove.
fn admin_list(raw: &Value) -> Vec<String> {
    match raw {
        Value::Array(a) => a.iter().map(|x| str_of(Some(x))).filter(|s| !s.is_empty()).collect(),
        Value::Object(m) => m.values().map(|x| str_of(Some(x))).filter(|s| !s.is_empty()).collect(),
        _ => Vec::new(),
    }
}

/// Case-folded copy — JS `fbIsAdmin` lowercases before `includes()`.
fn admin_list_lower(raw: &Value) -> Vec<String> {
    admin_list(raw).into_iter().map(|x| x.to_lowercase()).collect()
}

// ---- partners --------------------------------------------------------

/// `null` = unreachable (caller keeps the fallback list).
#[tauri::command(async)]
pub fn fb_fetch_partners() -> Option<Vec<PartnerServer>> {
    match db_get("partnerships") {
        Ok(Value::Null) => Some(Vec::new()),
        Ok(v) => Some(normalize(&v)),
        Err(_) => None,
    }
}

/// RTDB keys may not contain # . $ [ ] /
#[tauri::command(async)]
pub fn slug_id(name: String) -> String {
    let lower = name.to_lowercase();
    let mut out = String::new();
    let mut dash = false;
    for c in lower.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-' {
            out.push(c);
            dash = false;
        } else if !dash {
            out.push('-');
            dash = true;
        }
    }
    let t: String = out.trim_matches('-').chars().take(48).collect();
    if t.is_empty() {
        format!("srv-{}", now_ms())
    } else {
        t
    }
}

#[tauri::command(async)]
pub fn fb_save_partner(p: PartnerServer) -> Result<(), String> {
    let id = if p.id.is_empty() { p.name.clone() } else { p.id.clone() };
    let key = slug_id(id);
    // `{ id, ...rest }` — the key lives in the path, not the value.
    let mut rest = serde_json::to_value(&p).map_err(|e| e.to_string())?;
    if let Some(o) = rest.as_object_mut() {
        o.remove("id");
    }
    db_write(&format!("partnerships/{}", key), "PUT", Some(&rest))
}

#[tauri::command(async)]
pub fn fb_delete_partner(id: String) -> Result<(), String> {
    db_write(&format!("partnerships/{}", slug_id(id)), "DELETE", None)
}

// ---- admin log -------------------------------------------------------

/// Append one entry to `admin_log` (newest first on read).
#[tauri::command(async)]
pub fn fb_log_admin_action(action: String, target: String, by: String, detail: Option<String>) -> Result<(), String> {
    let at = now_ms();
    let mut entry = json!({ "at": at, "action": action, "target": target, "by": by });
    if let Some(d) = detail {
        if let Some(o) = entry.as_object_mut() {
            o.insert("detail".into(), Value::String(d));
        }
    }
    let suffix = rand_key();
    db_write(&format!("admin_log/{}_{}", at, suffix), "PUT", Some(&entry))
}

/// Six base36 chars — stands in for `Math.random().toString(36).slice(2,8)`.
fn rand_key() -> String {
    let mut b = [0u8; 6];
    let _ = getrandom::getrandom(&mut b);
    const A: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    b.iter().map(|x| A[(*x as usize) % 36] as char).collect()
}

/// Last 200 admin actions, newest first. Empty list when unreachable.
#[tauri::command(async)]
pub fn fb_fetch_admin_log() -> Vec<AdminLogEntry> {
    let v = match db_get("admin_log") {
        Ok(v) => v,
        Err(_) => return Vec::new(),
    };
    let map = match v.as_object() {
        Some(m) => m,
        None => return Vec::new(),
    };
    let mut out: Vec<AdminLogEntry> = map
        .values()
        .filter_map(|e| serde_json::from_value::<AdminLogEntry>(e.clone()).ok())
        .collect();
    out.sort_by(|a, b| b.at.cmp(&a.at));
    out.truncate(200);
    out
}

// ---- ranks -----------------------------------------------------------

/// Same slug rule as site/api/verify.js — must stay in sync.
#[tauri::command(async)]
pub fn rank_slug(email: String) -> String {
    let lower = email.trim().to_lowercase();
    let mut out = String::new();
    let mut us = false;
    for c in lower.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c);
            us = false;
        } else if !us {
            out.push('_');
            us = true;
        }
    }
    out.chars().take(60).collect()
}

/// Display label matching site/public/plans data-label values.
#[tauri::command(async)]
pub fn rank_label(plan: String) -> String {
    match plan.as_str() {
        "solute-plus" => "Solute+ · ₹191/mo".into(),
        "solute-pro" => "Solute Pro · ₹299/mo".into(),
        "solute-elite" => "Solute Elite · ₹599/mo".into(),
        "solute-ultra" => "Solute Ultra · ₹999/mo".into(),
        _ => plan,
    }
}

/// Paid rank written by the website after Razorpay verification.
/// Public read. `null` = free / no rank / unreachable.
#[tauri::command(async)]
pub fn fb_fetch_rank(email: String) -> Option<Value> {
    if email.is_empty() {
        return None;
    }
    let v = match db_get(&format!("ranks/{}", rank_slug(email))) {
        Ok(v) => v,
        Err(_) => return None,
    };
    if !v.is_object() {
        return None;
    }
    let plan_is_str = v.get("plan").and_then(|p| p.as_str()).is_some();
    let active = v.get("active") != Some(&Value::Bool(false));
    if plan_is_str && active {
        Some(v)
    } else {
        None
    }
}

// ---- config ----------------------------------------------------------

/// `null` = unreachable; `{}` = no config node.
#[tauri::command(async)]
pub fn fb_fetch_config() -> Option<Value> {
    match db_get("config") {
        Ok(v) => {
            if v.is_object() {
                Some(v)
            } else {
                Some(json!({}))
            }
        }
        Err(_) => None,
    }
}

#[tauri::command(async)]
pub fn fb_save_config(cfg: Value) -> Result<(), String> {
    db_write("config", "PUT", Some(&cfg))
}

// ---- users / telemetry ----------------------------------------------

/// `null` = unreachable; `{}` = no users node / wrong shape.
#[tauri::command(async)]
pub fn fb_fetch_users() -> Option<Value> {
    match db_get("users") {
        Ok(v) => {
            if v.is_object() {
                Some(v)
            } else {
                Some(json!({}))
            }
        }
        Err(_) => None,
    }
}

/// Merge-patch the current device's user row (upsert). PATCH, never PUT —
/// a replace would wipe sibling keys like ely_account / discord / banned*.
#[tauri::command(async)]
pub fn fb_upsert_user(uid: String, patch: Value) -> Result<(), String> {
    db_write_public(&format!("users/{}", uid), &patch, "PATCH")
}

#[tauri::command(async)]
pub fn fb_fetch_user(uid: String) -> Option<Value> {
    match db_get(&format!("users/{}", uid)) {
        Ok(v) if v.is_object() => Some(v),
        Ok(_) => None,
        Err(_) => None,
    }
}

/// Read one chat conversation (`messages/<pairKey>`) — admin moderation only.
/// `null` = unreachable or empty; `{}` = no messages yet.
#[tauri::command(async)]
pub fn fb_fetch_chat(pair: String) -> Option<Value> {
    // pairKey is `uidA_uidB` — reject anything that could traverse the tree.
    if pair.is_empty() || pair.len() > 160 || pair.contains('/') || pair.contains('.') {
        return None;
    }
    match db_get(&format!("messages/{}", pair)) {
        Ok(v) if v.is_object() => Some(v),
        Ok(_) => Some(json!({})),
        Err(_) => None,
    }
}

/// Every friendship row (`friendships/<pairKey>`) so the admin panel can find
/// which conversations a user is actually in, without probing each pair.
#[tauri::command(async)]
pub fn fb_fetch_friendships() -> Option<Value> {
    match db_get("friendships") {
        Ok(v) if v.is_object() => Some(v),
        Ok(_) => Some(json!({})),
        Err(_) => None,
    }
}

/// Permanently delete a user row (telemetry + mirrors + ban record).
#[tauri::command(async)]
pub fn fb_delete_user(uid: String) -> Result<(), String> {
    db_write(&format!("users/{}", uid), "DELETE", None)
}

// ---- moderation ------------------------------------------------------

/// PATCH — banning must not erase hw/events/ely_account on the user row.
#[tauri::command(async)]
pub fn fb_set_ban(uid: String, patch: Value) -> Result<(), String> {
    db_write(&format!("users/{}", uid), "PATCH", Some(&patch))
}

// ---- admins list -----------------------------------------------------

#[tauri::command(async)]
pub fn fb_fetch_admin_emails() -> Result<Vec<String>, String> {
    Ok(admin_list(&db_get("admins")?))
}

#[tauri::command(async)]
pub fn fb_add_admin(email: String) -> Result<(), String> {
    let list = fb_fetch_admin_emails()?;
    let e = email.trim().to_lowercase();
    if e.is_empty() || list.contains(&e) {
        return Ok(());
    }
    let mut all = list;
    all.push(e);
    let arr: Vec<Value> = all.into_iter().map(Value::String).collect();
    db_write("admins", "PUT", Some(&Value::Array(arr)))
}

#[tauri::command(async)]
pub fn fb_remove_admin(email: String) -> Result<(), String> {
    let list = fb_fetch_admin_emails()?;
    let e = email.trim().to_lowercase();
    let kept: Vec<Value> = list
        .into_iter()
        .filter(|x| x != &e)
        .map(Value::String)
        .collect();
    db_write("admins", "PUT", Some(&Value::Array(kept)))
}

// ---- auth-provider mirrors (public, own device) ----------------------

#[tauri::command(async)]
pub fn fb_mirror_ely(uid: String, data: Value) -> Result<(), String> {
    db_write_public(&format!("users/{}/ely_account", uid), &data, "PUT")
}

#[tauri::command(async)]
pub fn fb_mirror_discord(uid: String, data: Value) -> Result<(), String> {
    db_write_public(&format!("users/{}/discord", uid), &data, "PUT")
}

// ---- crypto ----------------------------------------------------------

/// SHA-256 hex of a string (WebCrypto equivalent). Used for the password
/// hash mirror.
#[tauri::command(async)]
pub fn sha256_hex(input: String) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(input.as_bytes());
    digest.iter().map(|b| format!("{:02x}", b)).collect()
}

// ---- mod session handoff -----------------------------------------------
// The Fabric mod keeps its session at
//   <instance>/config/isolateclientcore/firebase-session.json
// with keys { idToken, refreshToken, uid, email, expiresAt (unix ms) } —
// confirmed against a file the mod itself wrote on this machine. The launcher
// ADOPTS it (sign in once → launcher + game) and PUBLISHES its own session
// back after a launcher sign-in (the mod inherits). Both directions are
// best-effort: a missing or mismatched file just falls back to our own
// sign-in, never an error the user sees.

#[derive(Deserialize)]
struct ModSessionFile {
    #[serde(rename = "idToken", default)]
    id_token: String,
    #[serde(rename = "refreshToken", default)]
    refresh_token: String,
    #[serde(default)]
    #[allow(dead_code)]
    uid: String,
    #[serde(default)]
    #[allow(dead_code)]
    email: String,
    #[serde(rename = "expiresAt", default)]
    expires_at: i64,
}

/// `sub` claim (the Firebase uid) from an id token.
fn token_sub(tok: &str) -> Option<String> {
    let payload = tok.split('.').nth(1)?;
    let raw = b64url_decode(payload)?;
    let v: Value = serde_json::from_slice(&raw).ok()?;
    v.get("sub").and_then(|s| s.as_str()).map(|s| s.to_string())
}

/// Installed instances that actually run the IsolateClient mod (its jar present).
fn mod_instances() -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(rd) = fs::read_dir(crate::instances_dir()) {
        for e in rd.flatten() {
            let p = e.path();
            if !p.is_dir() {
                continue;
            }
            if let Ok(md) = fs::read_dir(p.join("mods")) {
                let has = md.flatten().any(|j| {
                    let n = j.file_name().to_string_lossy().to_lowercase();
                    n.starts_with("isolateclient") && n.ends_with(".jar")
                });
                if has {
                    out.push(p);
                }
            }
        }
    }
    out
}

fn mod_session_path(inst: &Path) -> PathBuf {
    inst.join("config")
        .join("isolateclientcore")
        .join("firebase-session.json")
}

/// Adopt the mod's session file when we don't have our own. The file's keys
/// are matched exactly (rename); anything else is skipped like the mod's
/// FirebaseAuthSession would ignore it.
#[tauri::command(async)]
pub fn fb_mod_session_adopt() -> Result<FbState, String> {
    let own = load_session();
    if !own.id_token.is_empty() || !own.refresh_token.is_empty() {
        // Already signed in — our session wins, nothing to adopt.
        return Ok(ensure_token());
    }
    for inst in mod_instances() {
        let text = match fs::read_to_string(mod_session_path(&inst)) {
            Ok(t) => t,
            Err(_) => continue,
        };
        let m: ModSessionFile = match serde_json::from_str(&text) {
            Ok(m) => m,
            Err(_) => continue, // keys mismatch → do our own sign-in
        };
        if m.refresh_token.is_empty()
            && (m.id_token.is_empty() || now_ms() >= m.expires_at)
        {
            continue; // nothing usable in this file
        }
        let s = Session {
            id_token: m.id_token,
            refresh_token: m.refresh_token,
            exp: m.expires_at,
        };
        save_session(&s);
        let st = ensure_token(); // refreshes when expired; a rejected refresh clears it
        if st.has_session {
            return Ok(st);
        }
    }
    Err("No usable mod session".into())
}

/// Write our session into every installed instance's mod config so the game
/// inherits the launcher sign-in. Best-effort per instance.
#[tauri::command(async)]
pub fn fb_mod_session_publish() -> Result<Value, String> {
    let st = ensure_token();
    let tok = st.token.ok_or("Not signed in.")?;
    let s = load_session();
    let uid = token_sub(&tok).ok_or("Session has no uid.")?;
    let body = json!({
        "idToken": tok,
        "refreshToken": s.refresh_token,
        "uid": uid,
        "email": st.email.unwrap_or_default(),
        "expiresAt": s.exp,
    });
    let text = serde_json::to_string_pretty(&body).unwrap_or_else(|_| "{}".into());
    let mut written = 0;
    for inst in mod_instances() {
        let dir = inst.join("config").join("isolateclientcore");
        if fs::create_dir_all(&dir).is_err() {
            continue;
        }
        if fs::write(dir.join("firebase-session.json"), &text).is_ok() {
            written += 1;
        }
    }
    Ok(json!({ "written": written }))
}

/// Sign-out completeness: drop the mod's copy of our session too, so a
/// launcher sign-out can never be resurrected by `fb_mod_session_adopt`.
#[tauri::command(async)]
pub fn fb_mod_session_clear() -> Result<Value, String> {
    let mut removed = 0;
    for inst in mod_instances() {
        if fs::remove_file(mod_session_path(&inst)).is_ok() {
            removed += 1;
        }
    }
    Ok(json!({ "removed": removed }))
}
