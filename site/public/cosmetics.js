/* Isolate Coins — client for /coins
 *
 * Firebase (compat SDK, email/password — same project & paths as the mod):
 *   users/{uid}/coins        live balance   (listener)
 *   users/{uid}/owned/{id}   presence = owned (listener)
 *   users/{uid}/purchases/*  audit trail     (listener)
 *
 * The browser NEVER writes "coins" for a top-up — packs go through
 * /api/coins (action=order) -> Razorpay -> /api/coins (action=verify)
 * (Admin SDK). Cosmetic purchases go through /api/coins (action=buy)
 * (server-side transaction). The only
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

  if (!window.firebase) {
    document.getElementById("co-count").textContent =
      "Could not load the account service — reload the page.";
    return;
  }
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
  var elGrid = $("co-grid"), elCount = $("co-count"), elSearch = $("co-search");
  var elHistBody = $("co-hist-body");
  var dlg = $("co-confirm"), dlgItem = $("co-cf-item"), dlgPrice = $("co-cf-price"),
      dlgAfter = $("co-cf-after"), dlgMsg = $("co-cf-msg"),
      dlgGo = $("co-cf-go"), dlgCancel = $("co-cf-cancel");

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
    owned: {},          // id -> timestamp
    purchases: [],      // sorted newest first
    items: [],          // merged catalog
    itemById: {},
    category: "all",
    query: "",
    ensuredWalletFor: null,
    coinsListener: null,
    ownedListener: null,
    purchasesListener: null,
    pendingItem: null,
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
      renderGrid();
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
    if (state.ownedListener) state.ownedListener.off();
    if (state.purchasesListener) state.purchasesListener.off();
    state.coinsListener = state.ownedListener = state.purchasesListener = null;
    state.balance = null;
    state.owned = {};
    state.purchases = [];
  }

  function attachListeners(uid) {
    var coinsRef = db.ref("users/" + uid + "/coins");
    state.coinsListener = coinsRef;
    coinsRef.on("value", function (snap) {
      var v = snap.val();
      state.balance = typeof v === "number" ? v : 0;
      elBalance.textContent = state.balance.toLocaleString("en-US");
      renderGrid();      // buy buttons depend on balance
      renderHistory();   // depends on nothing, but cheap
    });

    var ownedRef = db.ref("users/" + uid + "/owned");
    state.ownedListener = ownedRef;
    ownedRef.on("value", function (snap) {
      state.owned = snap.val() || {};
      renderGrid();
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

  // ── catalog ─────────────────────────────────────────────────────────
  function textureUrl(texture) {
    if (!texture) return "";
    if (texture.indexOf("https://ely.by/storage/skins/") === 0) {
      // Ely.by sends no CORS header, so WebGL can't texture from it directly.
      // All 120 Ely skins are mirrored same-origin under textures/ely/.
      return "/data/cosmetics/textures/ely/" + texture.split("/").pop();
    }
    if (texture.indexOf("http://") === 0 || texture.indexOf("https://") === 0) return texture;
    if (texture.indexOf("local:") === 0) return "/data/cosmetics/textures/" + texture.slice(6);
    return ""; // upload: and anything else — never sold, never previewed
  }

  // ── 3D previews ─────────────────────────────────────────────────────
  // One shared skinview3d WebGL viewer renders every cosmetic; each card
  // stamps that frame into its own plain 2D canvas, so the 377-card grid
  // never creates 377 GL contexts. Frames are cached as data URLs because
  // renderGrid() rebuilds on every balance/owned listener event. Hovering
  // a card spins the shared viewer live; everything else stays a static
  // 3D render.
  var Preview3D = (function () {
    var SIZE = 400;
    var viewer = null, viewerReady = null, mannequin = null;
    var skinIsMannequin = false, currentItem = null, supported = true;
    var cache = {};                  // item.id -> dataURL of static 3D render
    var queue = [], pumping = false;
    var live = null;                 // { item, canvas, raf, needsResume } while hovering
    var io = null, observed = null;

    function makeMannequin() {
      var c = document.createElement("canvas");
      c.width = c.height = 64;
      var x = c.getContext("2d");
      x.fillStyle = "#41454c";
      x.fillRect(0, 0, 64, 64);
      return c.toDataURL();
    }

    function ensureViewer() {
      if (viewerReady) return viewerReady;
      viewerReady = new Promise(function (resolve) {
        try {
          if (!window.skinview3d || !window.skinview3d.SkinViewer) throw new Error("skinview3d not loaded");
          mannequin = makeMannequin();
          viewer = new skinview3d.SkinViewer({
            canvas: document.createElement("canvas"),
            width: SIZE,
            height: SIZE,
            skin: mannequin,
            preserveDrawingBuffer: true,
          });
          viewer.background = null;
          viewer.autoRotate = false;
          viewer.zoom = 0.55;
          skinIsMannequin = true;
          resolve(viewer);
        } catch (e) {
          supported = false;
          console.warn("3D cosmetic previews unavailable:", e && e.message);
          resolve(null);
        }
      });
      return viewerReady;
    }

    // Synchronous draw — never wait on requestAnimationFrame here: rAF does
    // not fire in background tabs, which would stall the whole queue.
    function drawNow() {
      if (viewer && typeof viewer.render === "function") viewer.render();
    }

    // Load one cosmetic into the shared viewer (serial — queue only).
    function loadItem(item) {
      var v = viewer;
      var url = textureUrl(item.texture);
      if (!url) return Promise.resolve();
      var jobs;
      if (item.category === "cape") {
        // Cape items: neutral mannequin body, cape on the back, 3/4 rear view.
        jobs = [];
        if (!skinIsMannequin) { jobs.push(v.loadSkin(mannequin)); skinIsMannequin = true; }
        jobs.push(v.loadCape(url));
        v.playerObject.rotation.y = Math.PI - 0.55;
      } else {
        // Skin items: the skin itself, no cape, 3/4 front view.
        jobs = [
          v.loadSkin(url, { model: item.model === "slim" ? "slim" : "default" }),
          v.loadCape(null),
        ];
        skinIsMannequin = false;
        v.playerObject.rotation.y = 0.55;
      }
      return Promise.all(jobs).then(function () { currentItem = item.id; });
    }

    function paint(canvas, url) {
      var img = new Image();
      img.onload = function () {
        if (!canvas.isConnected) return;
        var ctx = canvas.getContext("2d");
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      };
      img.src = url;
    }

    function enqueue(job, front) {
      if (front) queue.unshift(job); else queue.push(job);
      pump();
    }

    function suspendLive() {
      if (live && live.raf) {
        cancelAnimationFrame(live.raf);
        live.raf = 0;
        live.needsResume = true;
      }
    }

    function pump() {
      if (pumping || !queue.length) return;
      pumping = true;
      suspendLive();
      var job = queue.shift();
      Promise.resolve()
        .then(job)
        .catch(function (e) { console.warn("3D preview failed:", e); })
        .then(function () {
          pumping = false;
          if (!queue.length && live && live.needsResume) {
            live.needsResume = false;
            enqueue(liveJob(live), true);
            return;
          }
          pump();
        });
    }

    function snapshot(item, canvas) {
      enqueue(function () {
        if (cache[item.id]) { paint(canvas, cache[item.id]); return; }
        return ensureViewer().then(function (v) {
          if (!v) return;
          return loadItem(item).then(function () {
            drawNow();
            var data;
            try { data = v.canvas.toDataURL("image/png"); }
            catch (e) { supported = false; return; } // tainted canvas — shouldn't happen (same-origin textures)
            cache[item.id] = data;
            if (canvas.isConnected) paint(canvas, data);
          });
        });
      });
    }

    // Job that (re)starts the live spin for a hovered card.
    function liveJob(l) {
      return function () {
        if (live !== l || !l.canvas.isConnected) return;
        return ensureViewer().then(function (v) {
          if (!v || live !== l) return;
          var p = currentItem === l.item.id ? Promise.resolve() : loadItem(l.item);
          return p.then(function () {
            if (live !== l || !l.canvas.isConnected) return;
            drawNow();
            var canvas = l.canvas;
            var ctx = canvas.getContext("2d");
            (function step() {
              if (live !== l || !canvas.isConnected) return;
              viewer.playerObject.rotation.y += 0.03;
              ctx.drawImage(viewer.canvas, 0, 0, canvas.width, canvas.height);
              l.raf = requestAnimationFrame(step);
            })();
          });
        });
      };
    }

    function startLive(item, canvas) {
      if (!supported) return;
      if (live) {
        if (live.canvas === canvas && live.item.id === item.id) return;
        stopLive(live.canvas);
      }
      var l = { item: item, canvas: canvas, raf: 0, needsResume: false };
      live = l;
      enqueue(liveJob(l), true);
    }

    function stopLive(canvas) {
      if (!live || (canvas && live.canvas !== canvas)) return;
      var l = live;
      live = null;
      if (l.raf) cancelAnimationFrame(l.raf);
      var data = cache[l.item.id];
      if (data && l.canvas.isConnected) paint(l.canvas, data);
    }

    function attach(card, item) {
      if (!supported) return null;
      var canvas = document.createElement("canvas");
      canvas.className = "co-3d";
      canvas.width = canvas.height = SIZE;
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", item.name + " — 3D preview");

      if (!observed) {
        observed = [];
        io = new IntersectionObserver(function (entries) {
          entries.forEach(function (en) {
            if (!en.isIntersecting) return;
            io.unobserve(en.target);
            var idx = observed.indexOf(en.target);
            if (idx >= 0) observed.splice(idx, 1);
            var m = en.target.__pv3d;
            en.target.__pv3d = null;
            if (m) snapshot(m.item, m.canvas);
          });
        }, { rootMargin: "300px 0px" });
      }
      card.__pv3d = { item: item, canvas: canvas };
      observed.push(card);
      io.observe(card);
      card.addEventListener("mouseenter", function () { startLive(item, canvas); });
      card.addEventListener("mouseleave", function () { stopLive(canvas); });
      return canvas;
    }

    function reset() {
      stopLive(null);
      queue = [];
      if (observed && observed.length) {
        observed.forEach(function (el) { io.unobserve(el); el.__pv3d = null; });
        observed.length = 0;
      }
    }

    ensureViewer(); // decide support synchronously, before the catalog loads
    return { attach: attach, reset: reset, supported: function () { return supported; } };
  })();

  var SRC_LABEL = { classic: "Classic", ely: "Ely.by", cosmetica: "Cosmetica" };

  function loadCatalog() {
    var files = [
      fetch("/data/cosmetics/catalog.json").then(function (r) { return r.json(); }),
      fetch("/data/cosmetics/ely-skins.json").then(function (r) { return r.json(); }),
      fetch("/data/cosmetics/cosmetica.json").then(function (r) { return r.json(); }),
    ];
    Promise.all(files).then(function (res) {
      var seen = {};
      var out = [];
      function push(list, source) {
        (list || []).forEach(function (e) {
          if (!e || typeof e.id !== "string" || seen[e.id]) return;
          if (typeof e.texture === "string" && e.texture.indexOf("upload:") === 0) return;
          seen[e.id] = true;
          out.push({
            id: e.id,
            name: typeof e.displayName === "string" ? e.displayName : e.id,
            category: e.category === "cape" ? "cape" : "skins",
            texture: typeof e.texture === "string" ? e.texture : "",
            model: e.model === "slim" ? "slim" : "default",
            price: typeof e.price === "number" ? e.price : 0,
            source: source,
          });
        });
      }
      push(res[0].cosmetics, "classic");
      push(res[1].skins, "ely");
      push(res[2].cosmetics, "cosmetica");
      state.items = out;
      out.forEach(function (it) { state.itemById[it.id] = it; });
      elSearch.placeholder = "Search " + out.length + " cosmetics…";
      renderGrid();
    }).catch(function (e) {
      console.error("catalog load failed", e);
      elCount.textContent = "Could not load the catalog — reload the page.";
    });
  }

  function filtered() {
    var q = state.query.toLowerCase();
    return state.items.filter(function (it) {
      if (state.category !== "all" && it.category !== state.category) return false;
      if (q && it.name.toLowerCase().indexOf(q) === -1 && it.id.toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
  }

  function renderGrid() {
    Preview3D.reset();
    if (!state.items.length) return;
    var list = filtered();
    elCount.textContent = list.length + (list.length === 1 ? " cosmetic" : " cosmetics") +
      (state.category !== "all" || state.query ? " (of " + state.items.length + ")" : "");

    var frag = document.createDocumentFragment();
    list.forEach(function (it) {
      var owned = Object.prototype.hasOwnProperty.call(state.owned, it.id);
      var canAfford = state.balance !== null && state.balance >= it.price;

      var card = document.createElement("div");
      card.className = "co-item" + (owned ? " owned" : "");
      card.setAttribute("data-id", it.id);

      var url = textureUrl(it.texture);
      var thumb = document.createElement("div");
      thumb.className = "co-thumb";
      var cv3d = url ? Preview3D.attach(card, it) : null;
      if (cv3d) {
        thumb.appendChild(cv3d);           // shared-WebGL 3D render (canvas)
      } else if (url) {
        var img = document.createElement("img");
        img.src = url;
        img.alt = "";
        img.loading = "lazy";
        img.decoding = "async";
        img.onerror = function () {
          thumb.innerHTML = '<i class="fa-solid fa-image co-noimg" aria-hidden="true"></i>';
        };
        thumb.appendChild(img);
      } else {
        thumb.innerHTML = '<i class="fa-solid fa-image co-noimg" aria-hidden="true"></i>';
      }
      var src = document.createElement("span");
      src.className = "co-src";
      src.textContent = SRC_LABEL[it.source] || it.source;
      thumb.appendChild(src);
      if (owned) {
        var tag = document.createElement("span");
        tag.className = "co-owned-tag";
        tag.textContent = "Owned";
        thumb.appendChild(tag);
      }
      card.appendChild(thumb);

      var h = document.createElement("h3");
      h.textContent = it.name;
      h.title = it.name;
      card.appendChild(h);

      var kind = document.createElement("span");
      kind.className = "co-kind";
      kind.textContent = it.category === "cape" ? "Cape" : "Skin";
      card.appendChild(kind);

      var row = document.createElement("div");
      row.className = "co-price-row";
      var price = document.createElement("span");
      price.className = "co-price";
      price.innerHTML = '<i class="fa-solid fa-coins" aria-hidden="true"></i>' + it.price;
      row.appendChild(price);

      var btn = document.createElement("button");
      btn.type = "button";
      if (owned) {
        btn.className = "co-buy owned";
        btn.textContent = "Owned";
        btn.disabled = true;
      } else if (state.balance === null) {
        btn.className = "co-buy";
        btn.textContent = "…";
        btn.disabled = true;
      } else if (!canAfford) {
        btn.className = "co-buy";
        btn.textContent = "Need " + (it.price - state.balance);
        btn.disabled = true;
      } else {
        btn.className = "co-buy go";
        btn.textContent = "Buy";
        btn.addEventListener("click", function () { openConfirm(it); });
      }
      row.appendChild(btn);
      card.appendChild(row);
      frag.appendChild(card);
    });

    elGrid.innerHTML = "";
    if (!list.length) {
      var empty = document.createElement("p");
      empty.className = "co-empty";
      empty.textContent = "Nothing matches that search.";
      elGrid.appendChild(empty);
    } else {
      elGrid.appendChild(frag);
    }
  }

  elSearch.addEventListener("input", function () {
    state.query = elSearch.value.trim();
    renderGrid();
  });
  Array.prototype.forEach.call(document.querySelectorAll(".co-chip"), function (chip) {
    chip.addEventListener("click", function () {
      Array.prototype.forEach.call(document.querySelectorAll(".co-chip"), function (c) {
        c.classList.toggle("active", c === chip);
      });
      state.category = chip.getAttribute("data-cat");
      renderGrid();
    });
  });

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
      var item = isPack ? null : state.itemById[p.id];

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

  // ── confirm dialog (cosmetic purchase) ──────────────────────────────
  var lastFocus = null;
  function openConfirm(item) {
    if (!state.user) { elAuth.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    if (state.balance === null || state.balance < item.price) {
      toast("Not enough coins yet — grab a pack above.", "err");
      return;
    }
    state.pendingItem = item;
    lastFocus = document.activeElement;
    dlgItem.textContent = item.name;
    dlgPrice.textContent = item.price.toLocaleString("en-US") + " coins";
    dlgAfter.textContent = (state.balance - item.price).toLocaleString("en-US") + " coins";
    dlgMsg.textContent = "";
    dlgMsg.className = "msg";
    dlgGo.disabled = false;
    dlgGo.textContent = "Confirm & buy";
    dlg.classList.add("open");
    dlgGo.focus();
  }
  function closeConfirm() {
    dlg.classList.remove("open");
    state.pendingItem = null;
    if (lastFocus && typeof lastFocus.focus === "function") lastFocus.focus();
    lastFocus = null;
  }
  dlgCancel.addEventListener("click", closeConfirm);
  dlg.addEventListener("click", function (e) { if (e.target === dlg) closeConfirm(); });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && dlg.classList.contains("open")) closeConfirm();
  });

  dlgGo.addEventListener("click", function () {
    var item = state.pendingItem;
    if (!item || !state.user) return;
    dlgGo.disabled = true;
    dlgGo.textContent = "Buying…";
    dlgMsg.textContent = "";
    dlgMsg.className = "msg";

    state.user.getIdToken().then(function (token) {
      return fetch("/api/coins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "buy", idToken: token, cosmeticId: item.id }),
      }).then(function (r) {
        return r.json().then(function (j) {
          return { status: r.status, body: j };
        });
      });
    }).then(function (res) {
      var b = res.body || {};
      if (res.status === 200 && b.ok) {
        dlgMsg.textContent = b.already
          ? "Already owned — check your launcher."
          : "Unlocked! Equipped items update in the launcher.";
        dlgMsg.className = "msg ok";
        toast(b.already ? item.name + " was already yours." : item.name + " unlocked!", "ok");
        setTimeout(closeConfirm, 900);
      } else if (res.status === 402) {
        dlgMsg.textContent = b.error || "Not enough coins.";
        dlgMsg.className = "msg err";
        dlgGo.disabled = false;
        dlgGo.textContent = "Try again";
        toast("Not enough coins for " + item.name + ".", "err");
      } else {
        dlgMsg.textContent = (b && b.error) || "Purchase failed — try again.";
        dlgMsg.className = "msg err";
        dlgGo.disabled = false;
        dlgGo.textContent = "Try again";
      }
    }).catch(function () {
      dlgMsg.textContent = "Network error — try again.";
      dlgMsg.className = "msg err";
      dlgGo.disabled = false;
      dlgGo.textContent = "Try again";
    });
  });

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
  loadCatalog();
})();
