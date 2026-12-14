// The pre-added Owner friend — every signed-in account gets this one row
// in its friend list. It is a plain client-side constant merged on each
// chat refresh: no RTDB write, no dependency on the Owner account existing
// in Firebase, and it can never duplicate or drift. Signed-out users never
// reach the merge (chat's refresh returns at the session gate), which is
// the "wait for login, then add" behaviour.
export const OWNER_UID = "isolate-owner";
export const OWNER_NAME = "EscapeXOG";
export const OWNER_EMAIL = "escapex112233@gmail.com";
export const OWNER_PHOTO = "/owner-logo.png";
