/* Isolate Coins — client for /coins (coin packs only)
 *
 * Firebase (compat SDK, email/password — same project & paths as the mod):
 *   users/{uid}/coins        live balance   (listener)
 *   users/{uid}/purchases/*  audit trail     (listener)
 *
 * The browser NEVER writes "coins" for a top-up — packs go through
 * /api/coins (action=order) -> Razorpay -> /api/coins (action=verify)
 * (Admin SDK). Cosmetic purchases live on /store. The only
 * client-side coins write is the one-time 500 starter grant, using the
 * same absent-only rule as the mod: transaction, if coins == null set 500,
 * else leave unchanged.
 */
(function () {
  "use strict";

  // ── Firebase config (project "isolateclient" — public client config) ──
  var FB_CONFIG = {
    apiKey: "AIzaSyCDV6HqagLJtYoZZqO2Fvf9dA1kjTXXTRM",
    authDomain: "isolateclient.firebaseapp.com",
    databaseURL: "https://isolateclient-default-rtdb.firebaseio.com",
    projectId: "isolateclient",
  };

  firebase.initializeApp(FB_CONFIG);
  var auth = firebase.auth();
  var db = firebase.database();

  // ── element helpers ─────────────────────────────────────────────────
  function $(id) { return document.getElementById(id); }
  var elAuth = $("co-auth"), elWallet = $("co-wallet");
  var elBalance = $("co-balance"), elWho = $("co-who-email");
  var elAuthMsg = $("co-auth-msg"), elAuthSubmit = $("co-auth-submit");
  var elTabIn = $("co-tab-in"), elTabUp = $("co-tab-up");
  var elForm = $("co-auth-form"), elEmail = $("co-email"), elPass = $("co-pass");
  var elForgot = $("co-forgot"), elSignout = $("co-signout");
  var elHistBody = $("co-hist-body");

  var toastEl = $("co-toast"), toastTimer = null;
  function toast(msg, kind) {
    toastEl.textContent = msg;
    toastEl.className = "co-toast show" + (kind ? " " + kind : "");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.className = "co-toast";
    }, 4200);
  }

  function authMsg(text, cls) {
    elAuthMsg.textContent = text || "";
    elAuthMsg.className = "co-msg" + (cls ? " " + cls : "");
  }

  // Friendly Firebase error mapping.
  var AUTH_ERRORS = {
    "auth/invalid-credential": "Wrong email or password.",
    "auth/wrong-password": "Wrong email or password.",
    "auth/user-not-found": "No account with that email. Register instead?",
    "auth/email-already-in-use": "That email is already registered — sign in instead.",
    "auth/weak-password": "Password must be at least 6 characters.",
    "auth/invalid-email": "That email doesn't look right.",
    "auth/too-many-requests": "Too many attempts — wait a minute and try again.",
    "auth/network-request-failed": "Network error — check your connection.",
    "auth/user-disabled": "This account has been disabled.",
  };
  function authError(e) {
    var code = e && e.code ? e.code : "";
    return AUTH_ERRORS[code] || (e && e.message ? e.message : "Something went wrong.");
  }

  // ── state ───────────────────────────────────────────────────────────
  var state = {
    user: null,
    balance: null,
    purchases: [],      // sorted newest first
    ensuredWalletFor: null,
    coinsListener: null,
    purchasesListener: null,
  };

  // ── auth UI ─────────────────────────────────────────────────────────
  var mode = "signin";
  function setMode(m) {
    mode = m;
    var isIn = m === "signin";
    elTabIn.classList.toggle("active", isIn);
    elTabUp.classList.toggle("active", !isIn);
    elTabIn.setAttribute("aria-selected", String(isIn));
    elTabUp.setAttribute("aria-selected", String(!isIn));
    elPass.autocomplete = isIn ? "current-password" : "new-password";
    elAuthSubmit.textContent = isIn ? "Sign in" : "Create account";
    elForgot.hidden = !isIn;
    authMsg("");
  }
  elTabIn.addEventListener("click", function () { setMode("signin"); });
  elTabUp.addEventListener("click", function () { setMode("signup"); });

  elForgot.addEventListener("click", function () {
    var email = elEmail.value.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      authMsg("Enter your email first, then tap forgot password.", "err");
      elEmail.focus();
      return;
    }
    authMsg("Sending reset link…");
    auth.sendPasswordResetEmail(email)
      .then(function () { authMsg("Reset link sent — check your inbox.", "ok"); })
      .catch(function (e) { authMsg(authError(e), "err"); });
  });

  elForm.addEventListener("submit", function (e) {
    e.preventDefault();
    var email = elEmail.value.trim();
    var pass = elPass.value;
    if (!email || !pass) { authMsg("Email and password are required.", "err"); return; }
    elAuthSubmit.disabled = true;
    authMsg(mode === "signin" ? "Signing in…" : "Creating your account…");
    var job = mode === "signin"
      ? auth.signInWithEmailAndPassword(email, pass)
      : auth.createUserWithEmailAndPassword(email, pass);
    job.catch(function (e) {
      elAuthSubmit.disabled = false;
      authMsg(authError(e), "err");
    });
    // onAuthStateChanged takes over on success (submit re-enabled there).
  });

  elSignout.addEventListener("click", function () {
    auth.signOut(); // listeners detach in onAuthStateChanged
  });

  // ── auth state ──────────────────────────────────────────────────────
  auth.onAuthStateChanged(function (user) {
    state.user = user || null;
    detachListeners();

    if (!user) {
      elAuth.hidden = false;
      elWallet.hidden = true;
      elBalance.textContent = "—";
      elWho.textContent = "";
      elHistBody.innerHTML = '<tr><td colspan="4" class="co-empty">Sign in to see your purchases.</td></tr>';
      setMode("signin");
      return;
    }

    elAuth.hidden = true;
    elWallet.hidden = false;
    elAuthSubmit.disabled = false;
    elWho.textContent = user.email || "";
    attachListeners(user.uid);
    ensureWallet(user.uid);
  });

  // ── starter grant: absent-only 500 (same rule as the mod) ──────────
  function ensureWallet(uid) {
    if (state.ensuredWalletFor === uid) return;
    state.ensuredWalletFor = uid;
    db.ref("users/" + uid + "/coins").transaction(function (cur) {
      return cur === null || cur === undefined ? 500 : cur;
    }).catch(function (e) {
      console.error("starter grant failed", e);
    });
  }

  // ── live listeners ─────────────────────────────────────────────────
  function detachListeners() {
    if (state.coinsListener) state.coinsListener.off();
    if (state.purchasesListener) state.purchasesListener.off();
    state.coinsListener = state.purchasesListener = null;
    state.balance = null;
    state.purchases = [];
  }

  function attachListeners(uid) {
    var coinsRef = db.ref("users/" + uid + "/coins");
    state.coinsListener = coinsRef;
    coinsRef.on("value", function (snap) {
      var v = snap.val();
      state.balance = typeof v === "number" ? v : 0;
      elBalance.textContent = state.balance.toLocaleString("en-US");
      renderHistory();
    });

    var purRef = db.ref("users/" + uid + "/purchases");
    state.purchasesListener = purRef;
    purRef.on("value", function (snap) {
      var v = snap.val() || {};
      state.purchases = Object.keys(v).map(function (k) {
        var p = v[k] || {};
        p.key = k;
        return p;
      }).sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
      renderHistory();
    });
  }

  // ── history ─────────────────────────────────────────────────────────
  function renderHistory() {
    if (!state.user) return;
    if (!state.purchases.length) {
      elHistBody.innerHTML = '<tr><td colspan="4" class="co-empty">No purchases yet.</td></tr>';
      return;
    }
    var frag = document.createDocumentFragment();
    state.purchases.forEach(function (p) {
      var tr = document.createElement("tr");
      var isPack = typeof p.id === "string" && p.id.indexOf("pack_") === 0;
      var item = null;

      var tdItem = document.createElement("td");
      tdItem.className = "item";
      tdItem.textContent = isPack
        ? "Coin pack (+" + (p.price || 0).toLocaleString("en-US") + ")"
        : (item ? item.name : p.id);
      tr.appendChild(tdItem);

      var tdCoins = document.createElement("td");
      tdCoins.className = "num " + (isPack ? "pos" : "neg");
      tdCoins.textContent = (isPack ? "+" : "−") + (p.price || 0).toLocaleString("en-US");
      tr.appendChild(tdCoins);

      var tdWhen = document.createElement("td");
      tdWhen.className = "co-when";
      tdWhen.textContent = p.at ? new Date(p.at).toLocaleString() : "—";
      tr.appendChild(tdWhen);

      var tdAfter = document.createElement("td");
      tdAfter.className = "num";
      tdAfter.textContent = typeof p.balanceAfter === "number"
        ? p.balanceAfter.toLocaleString("en-US") : "—";
      tr.appendChild(tdAfter);

      frag.appendChild(tr);
    });
    elHistBody.innerHTML = "";
    elHistBody.appendChild(frag);
  }

  // ── coin packs (Razorpay) ──────────────────────────────────────────
  function openRazorpay(order) {
    if (!window.Razorpay) {
      toast("Payment widget still loading — try again in a second.", "err");
      return;
    }
    var rzp = new Razorpay({
      key: order.keyId,
      order_id: order.orderId,
      amount: order.amount,
      currency: order.currency,
      name: "Isolate Client",
      description: order.coins.toLocaleString("en-US") + " Isolate Coins",
      prefill: { email: order.email || "" },
      theme: { color: "#D1376A" },
      handler: function (resp) { verifyPack(resp); },
      modal: { ondismiss: function () { toast("Checkout closed — no charge was made."); } },
    });
    rzp.on("payment.failed", function (r) {
      toast((r.error && r.error.description) || "Payment failed — no charge.", "err");
    });
    rzp.open();
  }

  function verifyPack(resp) {
    toast("Payment received — confirming…");
    fetch("/api/coins", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "verify",
        razorpay_payment_id: resp.razorpay_payment_id,
        razorpay_order_id: resp.razorpay_order_id,
        razorpay_signature: resp.razorpay_signature,
      }),
    }).then(function (r) {
      return r.json().then(function (j) { return { status: r.status, body: j }; });
    }).then(function (res) {
      var b = res.body || {};
      if (res.status === 200 && b.ok) {
        toast(b.already
          ? "Already credited — balance unchanged."
          : "+" + (b.coins || 0).toLocaleString("en-US") + " coins added! New balance: " +
            (b.balance || 0).toLocaleString("en-US"), "ok");
      } else {
        toast((b && b.error) || "Payment made but confirmation failed — contact support with your payment id.", "err");
        console.error("verify failed", res);
      }
    }).catch(function () {
      toast("Payment made but confirmation failed — contact support with your payment id.", "err");
    });
  }

  Array.prototype.forEach.call(document.querySelectorAll(".co-pack-buy"), function (btn) {
    btn.addEventListener("click", function () {
      if (!state.user) {
        elAuth.scrollIntoView({ behavior: "smooth", block: "center" });
        authMsg("Sign in first — coins are tied to your account.", "err");
        return;
      }
      var sku = btn.getAttribute("data-sku");
      var label = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Starting checkout…";
      state.user.getIdToken().then(function (token) {
        return fetch("/api/coins", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "order", idToken: token, sku: sku }),
        }).then(function (r) {
          return r.json().then(function (j) { return { status: r.status, body: j }; });
        });
      }).then(function (res) {
        btn.disabled = false;
        btn.textContent = label;
        if (res.status === 200 && res.body && res.body.orderId) {
          openRazorpay(res.body);
        } else {
          toast((res.body && res.body.error) || "Could not start checkout.", "err");
        }
      }).catch(function () {
        btn.disabled = false;
        btn.textContent = label;
        toast("Network error — try again.", "err");
      });
    });
  });

  // ── boot ────────────────────────────────────────────────────────────
})();
