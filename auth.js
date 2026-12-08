/* =====================================================================
   CK-GASTOS · Cuentas Google + datos por usuario
   ---------------------------------------------------------------------
   - Login con Google mediante Supabase Auth.
   - Cada usuario guarda su estado en la tabla user_data (RLS).
   - Sincronización automática entre PC y celular.
   - Historial de accesos/cambios en activity_log.
   - El administrador puede abrir admin.html.
   ===================================================================== */
(function () {
  "use strict";

  var CFG = window.SYNC_CONFIG || {};
  var BASE = (CFG.url || "").replace(/\/+$/, "");
  var ANON = CFG.anonKey || "";
  if (!BASE || !ANON) return;

  var SESSION_KEY = "ck-auth-session-v1";
  var LAST_USER_KEY = "ck-auth-last-user-v1";
  var LINKED_KEY = "ck-auth-linked-v1";
  var PREFIX = "control-gastos-";
  var POLL_MS = 10000;
  var PUSH_MS = 1200;
  var LOGIN_FLAG = "ck-auth-login-logged";

  var S = {
    user: null,
    profile: null,
    session: null,
    lastSeen: null,
    lastRemoteAt: 0,
    applying: false,
    busy: false,
    dirty: false,
    watcher: null,
    timer: null,
    pushTimer: null,
    pendingPull: false,
    chipTimer: null,
    lastLogAt: 0,
    gate: null
  };

  /* ----------------------------- almacenamiento ----------------------------- */
  function readJSON(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }
  function readSession() {
    // La sesión vive solo mientras el navegador esté abierto: al cerrar la
    // app o el navegador, se vuelve a pedir la cuenta de Google.
    try {
      var raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      var s = JSON.parse(raw);
      return s && s.access_token ? s : null;
    } catch (e) {
      return null;
    }
  }
  function writeSession(s) {
    try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(s)); } catch (e) {}
  }
  function clearSession() {
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
    try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
  }

  function collect() {
    var out = {};
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k.indexOf(PREFIX) !== 0) continue;
        var raw = localStorage.getItem(k);
        try { out[k] = JSON.parse(raw); } catch (e) { out[k] = raw; }
      }
    } catch (e) {}
    return out;
  }

  // Mezcla lo que viene de la nube con lo que ya hay en este dispositivo.
  // Los valores remotos mandan, pero las claves que solo existen aquí se
  // conservan (así no se pierde nada creado sin conexión).
  function applyData(data) {
    var out = collect();
    if (data && typeof data === "object") {
      Object.keys(data).forEach(function (k) {
        if (k.indexOf(PREFIX) === 0) out[k] = data[k];
      });
    }
    S.applying = true;
    try {
      Object.keys(out).forEach(function (k) {
        var v = out[k];
        localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v));
      });
    } finally {
      S.applying = false;
    }
    return out;
  }

  function clearAppData() {
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(PREFIX) === 0) keys.push(k);
      }
      keys.forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) {}
  }

  function canon(v) {
    if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
    if (v && typeof v === "object") {
      return "{" + Object.keys(v).sort().map(function (k) {
        return JSON.stringify(k) + ":" + canon(v[k]);
      }).join(",") + "}";
    }
    return JSON.stringify(v === undefined ? null : v);
  }

  /* ------------------------------- sesión ---------------------------------- */
  function consumeHash() {
    var h = (location.hash || "").replace(/^#/, "");
    if (!h) return false;
    var p;
    try { p = new URLSearchParams(h); } catch (e) { return false; }
    if (p.get("error")) {
      sessionStorage.setItem("ck-auth-error", p.get("error_description") || p.get("error"));
      try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
      return false;
    }
    var token = p.get("access_token");
    if (!token) return false;
    var expires = parseInt(p.get("expires_in") || "3600", 10);
    writeSession({
      access_token: token,
      refresh_token: p.get("refresh_token") || "",
      expires_at: Date.now() + Math.max(60, expires - 60) * 1000
    });
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    return true;
  }

  async function refreshSession() {
    var s = readSession();
    if (!s || !s.refresh_token) return false;
    try {
      var res = await fetch(BASE + "/auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        headers: { apikey: ANON, "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: s.refresh_token })
      });
      if (!res.ok) { clearSession(); return false; }
      var d = await res.json();
      writeSession({
        access_token: d.access_token,
        refresh_token: d.refresh_token || s.refresh_token,
        expires_at: Date.now() + (parseInt(d.expires_in || "3600", 10) - 60) * 1000,
        user: d.user ? { id: d.user.id, email: d.user.email, meta: d.user.user_metadata } : s.user
      });
      return true;
    } catch (e) {
      return false;
    }
  }

  async function fetchUser() {
    var s = readSession();
    if (!s) return null;
    if (!navigator.onLine) return s.user || null;
    if (Date.now() > (s.expires_at || 0)) {
      if (!(await refreshSession())) return null;
      s = readSession();
    }
    try {
      var res = await fetch(BASE + "/auth/v1/user", {
        headers: { apikey: ANON, Authorization: "Bearer " + s.access_token }
      });
      if (res.status === 401) {
        if (!(await refreshSession())) { clearSession(); return null; }
        s = readSession();
        res = await fetch(BASE + "/auth/v1/user", {
          headers: { apikey: ANON, Authorization: "Bearer " + s.access_token }
        });
      }
      if (!res.ok) return null;
      var u = await res.json();
      s.user = { id: u.id, email: u.email, meta: u.user_metadata || {} };
      writeSession(s);
      return u;
    } catch (e) {
      return s.user || null;
    }
  }

  function loginWithGoogle() {
    var redirect = location.origin + location.pathname;
    location.href = BASE + "/auth/v1/authorize?provider=google&redirect_to=" +
      encodeURIComponent(redirect);
  }

  async function logout() {
    var s = readSession();
    if (s && navigator.onLine) {
      try {
        await fetch(BASE + "/auth/v1/logout", {
          method: "POST",
          headers: { apikey: ANON, Authorization: "Bearer " + s.access_token }
        });
      } catch (e) {}
    }
    clearSession();
    try { sessionStorage.removeItem(LOGIN_FLAG); } catch (e) {}
    location.reload();
  }

  async function api(path, options) {
    var s = readSession();
    if (!s) throw new Error("Sin sesión");
    if (Date.now() > (s.expires_at || 0) && !(await refreshSession())) {
      throw new Error("Sesión vencida");
    }
    s = readSession();
    options = options || {};
    options.headers = Object.assign({
      apikey: ANON,
      Authorization: "Bearer " + s.access_token
    }, options.headers || {});
    var res = await fetch(BASE + path, options);
    if (res.status === 401) {
      if (!(await refreshSession())) throw new Error("Sesión vencida");
      s = readSession();
      options.headers.Authorization = "Bearer " + s.access_token;
      res = await fetch(BASE + path, options);
    }
    return res;
  }

  /* ------------------------------- datos ----------------------------------- */
  async function getRemote() {
    var res = await api("/rest/v1/user_data?user_id=eq." +
      encodeURIComponent(S.user.id) + "&select=data,updated_at");
    if (!res.ok) throw new Error("No se pudieron leer los datos (" + res.status + ")");
    var rows = await res.json();
    return rows && rows[0] ? rows[0] : null;
  }

  async function push(force) {
    if (!S.user || S.busy) return false;
    var data = collect();
    var json = canon(data);
    if (!force && S.lastSeen === json) return true;
    S.busy = true;
    try {
      var res = await api("/rest/v1/user_data?on_conflict=user_id", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Prefer: "resolution=merge-duplicates,return=representation"
        },
        body: JSON.stringify({ user_id: S.user.id, data: data })
      });
      if (!res.ok) throw new Error("No se pudo guardar (" + res.status + ")");
      var rows = await res.json();
      var row = rows && rows[0];
      S.lastSeen = json;
      if (row && row.updated_at) S.lastRemoteAt = Date.parse(row.updated_at) || S.lastRemoteAt;
      maybeLogUpdate(data);
      S.dirty = false;
      return true;
    } catch (e) {
      console.warn("[cuenta] guardar:", e.message);
      return false;
    } finally {
      S.busy = false;
    }
  }

  function userIsBusy() {
    var el = document.activeElement;
    if (!el) return false;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return true;
    return !!(el.isContentEditable);
  }

  function reloadSoon() {
    var n = 0;
    try { n = parseInt(sessionStorage.getItem("ck-auth-reload-count") || "0", 10) || 0; } catch (e) {}
    if (n >= 2) return false;
    try { sessionStorage.setItem("ck-auth-reload-count", String(n + 1)); } catch (e) {}
    setTimeout(function () { location.reload(); }, 700);
    return true;
  }

  async function pull() {
    if (!S.user || S.busy || !navigator.onLine) return;
    if (document.visibilityState !== "visible" && !S.pendingPull) return;
    // Si hay cambios locales sin subir, primero se guardan para no pisarlos.
    if (S.dirty) { await push(true); return; }
    try {
      var row = await getRemote();
      if (!row) return;
      var remoteAt = Date.parse(row.updated_at) || 0;
      if (remoteAt <= S.lastRemoteAt) { S.pendingPull = false; return; }
      var remoteJson = canon(row.data || {});
      var localJson = canon(collect());
      if (remoteJson === localJson) {
        S.lastRemoteAt = remoteAt;
        S.lastSeen = localJson;
        S.pendingPull = false;
        return;
      }
      if (userIsBusy()) { S.pendingPull = true; return; }
      var merged = applyData(row.data || {});
      S.lastRemoteAt = remoteAt;
      S.lastSeen = canon(merged);
      S.pendingPull = false;
      var extra = canon(merged) !== canon(row.data || {});
      var pushed = extra ? await push(true) : true;
      if (pushed && reloadSoon()) return;
      try { sessionStorage.setItem("ck-auth-reload-count", "0"); } catch (e) {}
    } catch (e) {
      console.warn("[cuenta] traer:", e.message);
    }
  }

  function watchLocal() {
    if (!S.user || S.applying) return;
    var json = canon(collect());
    if (S.lastSeen === null) { S.lastSeen = json; return; }
    if (json === S.lastSeen) return;
    S.lastSeen = json;
    S.dirty = true;
    clearTimeout(S.pushTimer);
    S.pushTimer = setTimeout(function () { push(true); }, PUSH_MS);
  }

  function startSync() {
    S.lastSeen = canon(collect());
    clearInterval(S.watcher);
    clearInterval(S.timer);
    S.watcher = setInterval(watchLocal, 1000);
    S.timer = setInterval(function () {
      if (document.visibilityState === "visible") pull();
    }, POLL_MS);
    if (!S._visibility) {
      S._visibility = true;
      document.addEventListener("visibilitychange", function () {
        if (document.visibilityState === "visible") pull();
      });
      window.addEventListener("online", function () {
        if (S.dirty) push(true);
        else pull();
      });
    }
    setTimeout(pull, 2500);
  }

  // Registra la vinculación de un equipo como máximo una vez cada 10 min.
  function logSyncOnce(mode) {
    try {
      var t = parseInt(sessionStorage.getItem("ck-auth-sync-log-at") || "0", 10) || 0;
      if (Date.now() - t < 600000) return;
      sessionStorage.setItem("ck-auth-sync-log-at", String(Date.now()));
    } catch (e) {}
    logEvent("login_sync", { mode: mode });
  }

  async function initialSync() {
    var row = null;
    try { row = await getRemote(); } catch (e) {}
    var local = collect();
    var localHasData = Object.keys(local).length > 0;

    var lastUser = "";
    try { lastUser = localStorage.getItem(LAST_USER_KEY) || ""; } catch (e) {}
    if (lastUser && lastUser !== S.user.id) {
      clearAppData();
      local = {};
      localHasData = false;
    }
    try { localStorage.setItem(LAST_USER_KEY, S.user.id); } catch (e) {}

    if (row && row.data && Object.keys(row.data).length) {
      S.lastRemoteAt = Date.parse(row.updated_at) || 0;
      if (canon(row.data) !== canon(local)) {
        var applied = "";
        try { applied = sessionStorage.getItem("ck-auth-applied") || ""; } catch (e) {}
        if (applied === "1") {
          // La nube ya se aplicó en la carga anterior; ahora se sube el
          // estado tal como lo dejó la app para que todos coincidan.
          try { sessionStorage.removeItem("ck-auth-applied"); } catch (e) {}
          var okPush = await push(true);
          if (okPush) {
            try { sessionStorage.setItem("ck-auth-reload-count", "0"); } catch (e) {}
          }
        } else {
          var merged = applyData(row.data);
          S.lastSeen = canon(merged);
          try { sessionStorage.setItem("ck-auth-applied", "1"); } catch (e) {}
          try { localStorage.setItem(LINKED_KEY, "1"); } catch (e) {}
          if (localHasData) logSyncOnce("download");
          // Si este dispositivo tenía claves que la nube no tenía, se suben
          // para que todos los equipos queden igual y no se entre en bucle.
          var extra = canon(merged) !== canon(row.data);
          var pushed = extra ? await push(true) : true;
          if (pushed && reloadSoon()) return;
        }
      } else {
        try { sessionStorage.setItem("ck-auth-reload-count", "0"); } catch (e) {}
        try { sessionStorage.removeItem("ck-auth-applied"); } catch (e) {}
      }
      try { localStorage.setItem(LINKED_KEY, "1"); } catch (e) {}
    } else if (localHasData) {
      await push(true);
      try { localStorage.setItem(LINKED_KEY, "1"); } catch (e) {}
      logEvent("login_sync", { mode: "upload" });
    } else {
      try { localStorage.setItem(LINKED_KEY, "1"); } catch (e) {}
    }

    startSync();
  }

  /* ----------------------------- historial --------------------------------- */
  async function logEvent(action, detail) {
    if (!S.user || !navigator.onLine) return;
    try {
      await api("/rest/v1/activity_log", {
        method: "POST",
        headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ user_id: S.user.id, action: action, detail: detail || null })
      });
    } catch (e) {}
  }

  function summarize(data) {
    function arr(k) {
      var v = data[k];
      return Array.isArray(v) ? v : [];
    }
    var cuentas = arr("control-gastos-datos-v1");
    var movimientos = arr("control-gastos-movimientos-v1");
    var prestamos = arr("control-gastos-prestamos-v1");
    var alimentos = arr("control-gastos-compras-alimentos-v1");
    var tarjetas = arr("control-gastos-tarjetas-v1");
    var presupuesto = cuentas.reduce(function (s, c) {
      return s + (Number(c && c.presupuesto) || 0);
    }, 0);
    return {
      cuentas: cuentas.length,
      presupuesto: Math.round(presupuesto * 100) / 100,
      movimientos: movimientos.length,
      prestamos: prestamos.length,
      alimentos: alimentos.length,
      tarjetas: tarjetas.length
    };
  }

  function maybeLogUpdate(data) {
    var now = Date.now();
    if (now - S.lastLogAt < 60000) return;
    S.lastLogAt = now;
    logEvent("data_update", summarize(data));
  }

  /* ------------------------------- interfaz -------------------------------- */
  var CSS = [
    "#ck-auth-gate{position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;",
    "padding:22px;background:radial-gradient(circle at 30% 10%,#101a32 0,#030817 52%);",
    "font-family:Arial,Helvetica,sans-serif;color:#f5f7fc}",
    "#ck-auth-gate .ck-gate-card{width:min(420px,100%);background:linear-gradient(160deg,#101a2e,#0a1222);",
    "border:1px solid #2a3e5b;border-radius:20px;padding:30px 28px;box-shadow:0 30px 80px #000c;text-align:center}",
    "#ck-auth-gate .ck-gate-icon{width:58px;height:58px;margin:0 auto 16px;border-radius:16px;background:#19caae;",
    "color:#072334;font-size:27px;line-height:58px;font-weight:800}",
    "#ck-auth-gate h1{font-size:23px;margin:0 0 6px;letter-spacing:-.2px}",
    "#ck-auth-gate p{margin:0 0 20px;color:#9fb0c9;font-size:13px;line-height:1.55}",
    "#ck-auth-gate .ck-google{display:flex;align-items:center;justify-content:center;gap:11px;width:100%;",
    "background:#fff;color:#1f1f1f;border:0;border-radius:11px;padding:12px 16px;font-size:14px;",
    "font-weight:700;cursor:pointer;box-shadow:0 6px 18px #0006}",
    "#ck-auth-gate .ck-google:hover{background:#f1f5fb}",
    "#ck-auth-gate .ck-google svg{width:19px;height:19px;flex:0 0 auto}",
    "#ck-auth-gate .ck-gate-note{margin-top:16px;font-size:11px;color:#7486a3;line-height:1.5}",
    "#ck-auth-gate .ck-gate-err{display:none;margin:0 0 14px;padding:10px 12px;border-radius:9px;",
    "background:#2a0d18;border:1px solid #7a2340;color:#ff9bb2;font-size:12px}",
    "#ck-user{position:relative;flex:0 0 auto;margin:8px 0 0 12px;z-index:5}",
    "#ck-user .ck-user-btn{width:38px;height:38px;border-radius:50%;border:1px solid #2f4664;background:#13233c;",
    "color:#dce8f8;font-weight:800;font-size:15px;cursor:pointer;padding:0;overflow:hidden;display:flex;",
    "align-items:center;justify-content:center}",
    "#ck-user .ck-user-btn img{width:100%;height:100%;object-fit:cover;display:block}",
    "#ck-user .ck-user-menu{display:none;position:absolute;right:0;top:46px;width:232px;background:#0b1424;",
    "border:1px solid #2b4162;border-radius:12px;box-shadow:0 18px 44px #000c;padding:8px;z-index:10002}",
    "#ck-user.open .ck-user-menu{display:block}",
    "#ck-user .ck-user-mail{padding:8px 10px 4px;font-size:12px;color:#dbe7f7;word-break:break-all}",
    "#ck-user .ck-user-role{padding:0 10px 8px;font-size:10px;letter-spacing:.8px;color:#16d9ab;font-weight:800;text-transform:uppercase}",
    "#ck-user .ck-user-item{display:block;width:100%;box-sizing:border-box;text-align:left;background:none;",
    "border:0;border-top:1px solid #1d2f49;color:#b7c6de;font-size:12.5px;padding:10px;cursor:pointer;",
    "text-decoration:none;border-radius:7px}",
    "#ck-user .ck-user-item:hover{background:#15223a;color:#fff}",
    "#ck-user .ck-user-out{color:#ff8ba6}",
    "@media(max-width:700px){#ck-user{position:absolute;top:16px;right:0;margin:0}.topbar{position:relative}",
    "#ck-user .ck-user-menu{top:44px}}"
  ].join("");

  function injectStyle() {
    if (document.getElementById("ck-auth-style")) return;
    var st = document.createElement("style");
    st.id = "ck-auth-style";
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  function googleIcon() {
    return '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.4 5.4 2.5 13.3l7.8 6.1C12.2 13.4 17.6 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z"/><path fill="#FBBC05" d="M10.3 28.6c-.5-1.4-.7-2.9-.7-4.6s.3-3.2.7-4.6l-7.8-6.1C.9 16.5 0 20.1 0 24s.9 7.5 2.5 10.7l7.8-6.1z"/><path fill="#34A853" d="M24 48c6.2 0 11.4-2 15.2-5.5l-7.5-5.8c-2.1 1.4-4.8 2.2-7.7 2.2-6.4 0-11.8-3.9-13.7-9.4l-7.8 6.1C6.4 42.6 14.6 48 24 48z"/></svg>';
  }

  function showGate(message) {
    injectStyle();
    if (S.gate) {
      if (message) {
        var e = S.gate.querySelector(".ck-gate-err");
        if (e) { e.textContent = message; e.style.display = "block"; }
      }
      return;
    }
    var gate = document.createElement("div");
    gate.id = "ck-auth-gate";
    gate.innerHTML =
      '<div class="ck-gate-card">' +
        '<div class="ck-gate-icon">▣</div>' +
        '<h1>Control de Gastos</h1>' +
        '<p>Entra con tu cuenta de Google para ver tus datos en todos tus dispositivos.</p>' +
        '<div class="ck-gate-err"></div>' +
        '<button type="button" class="ck-google">' + googleIcon() + '<span>Continuar con Google</span></button>' +
        '<div class="ck-gate-note">Solo tú puedes ver tus datos personales.<br>El administrador ve únicamente el historial de accesos y cambios.</div>' +
      '</div>';
    document.body.appendChild(gate);
    gate.querySelector(".ck-google").addEventListener("click", loginWithGoogle);
    if (message) {
      var err = gate.querySelector(".ck-gate-err");
      err.textContent = message;
      err.style.display = "block";
    }
    S.gate = gate;
  }

  function hideGate() {
    if (S.gate) { S.gate.remove(); S.gate = null; }
  }

  function initialOf(user) {
    var email = (user && user.email) || "";
    return (email.charAt(0) || "?").toUpperCase();
  }

  function buildChip() {
    if (!S.user || document.getElementById("ck-user")) return;
    var topbar = document.querySelector(".topbar");
    if (!topbar) return;
    injectStyle();
    var meta = (S.user.meta || {});
    var avatar = meta.avatar_url || meta.picture || "";
    var isAdmin = S.profile && S.profile.role === "admin";
    var chip = document.createElement("div");
    chip.id = "ck-user";
    chip.innerHTML =
      '<button type="button" class="ck-user-btn" aria-label="Cuenta" aria-haspopup="true">' +
        (avatar ? '<img src="' + String(avatar).replace(/"/g, "&quot;") + '" alt="">' : initialOf(S.user)) +
      '</button>' +
      '<div class="ck-user-menu" role="menu">' +
        '<div class="ck-user-mail">' + (S.user.email || "") + '</div>' +
        '<div class="ck-user-role">' + (isAdmin ? "Administrador" : "Usuario") + '</div>' +
        (isAdmin ? '<a class="ck-user-item" href="admin.html">Panel de administración</a>' : '') +
        '<button type="button" class="ck-user-item ck-user-out">Cerrar sesión</button>' +
      '</div>';
    var btn = chip.querySelector(".ck-user-btn");
    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      chip.classList.toggle("open");
    });
    chip.querySelector(".ck-user-out").addEventListener("click", logout);
    document.addEventListener("click", function () {
      chip.classList.remove("open");
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") chip.classList.remove("open");
    });
    var img = chip.querySelector("img");
    if (img) img.addEventListener("error", function () {
      img.remove();
      btn.textContent = initialOf(S.user);
    });
    topbar.appendChild(chip);
  }

  function watchChip() {
    if (S.chipTimer) return;
    S.chipTimer = setInterval(function () {
      if (!S.user) return;
      if (!document.getElementById("ck-user")) buildChip();
    }, 1500);
  }

  async function loadProfile() {
    try {
      var res = await api("/rest/v1/profiles?id=eq." + encodeURIComponent(S.user.id) + "&select=*");
      if (!res.ok) return null;
      var rows = await res.json();
      return rows && rows[0] ? rows[0] : null;
    } catch (e) {
      return null;
    }
  }

  /* ------------------------------ equipos ---------------------------------- */
  var DEVICE_KEY = "ck-device-id-v1";

  function getDeviceId() {
    var id = "";
    try { id = localStorage.getItem(DEVICE_KEY) || ""; } catch (e) {}
    if (id) return { id: id, fresh: false };
    id = "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    try { localStorage.setItem(DEVICE_KEY, id); } catch (e) {}
    return { id: id, fresh: true };
  }

  function detectDevice() {
    var ua = navigator.userAgent || "";
    var platform = "Otro", kind = "pc", browser = "Navegador";
    if (/iPad/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1)) {
      platform = "iPadOS"; kind = "tablet";
    } else if (/iPhone|iPod/.test(ua)) {
      platform = "iOS"; kind = "celular";
    } else if (/Android/.test(ua)) {
      platform = "Android"; kind = /Mobile/.test(ua) ? "celular" : "tablet";
    } else if (/Windows/.test(ua)) {
      platform = "Windows"; kind = "pc";
    } else if (/Macintosh|Mac OS X/.test(ua)) {
      platform = "macOS"; kind = "laptop";
    } else if (/CrOS/.test(ua)) {
      platform = "ChromeOS"; kind = "laptop";
    } else if (/Linux/.test(ua)) {
      platform = "Linux"; kind = "pc";
    }
    if (/Edg\//.test(ua)) browser = "Edge";
    else if (/OPR\//.test(ua) || /Opera/.test(ua)) browser = "Opera";
    else if (/SamsungBrowser/.test(ua)) browser = "Samsung";
    else if (/Firefox\//.test(ua) || /FxiOS/.test(ua)) browser = "Firefox";
    else if (/CriOS/.test(ua)) browser = "Chrome";
    else if (/Chrome\//.test(ua)) browser = "Chrome";
    else if (/Safari\//.test(ua)) browser = "Safari";
    return { platform: platform, kind: kind, browser: browser, name: browser + " en " + platform };
  }

  async function registerDevice() {
    if (!S.user || !navigator.onLine) return;
    var dev = getDeviceId();
    var info = detectDevice();
    try {
      await api("/rest/v1/devices?on_conflict=id", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Prefer: "resolution=merge-duplicates,return=minimal"
        },
        body: JSON.stringify({
          id: dev.id,
          user_id: S.user.id,
          name: info.name,
          platform: info.platform,
          kind: info.kind,
          browser: info.browser,
          ua: (navigator.userAgent || "").slice(0, 250),
          last_seen: new Date().toISOString()
        })
      });
      if (dev.fresh) logEvent("device_new", { name: info.name, kind: info.kind });
    } catch (e) {}
  }

  /* -------------------------------- inicio --------------------------------- */
  async function init() {
    var hadHash = consumeHash();
    // Limpia la sesión antigua que quedaba guardada para siempre.
    try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
    var s = readSession();
    if (!s) {
      var err = "";
      try { err = sessionStorage.getItem("ck-auth-error") || ""; } catch (e) {}
      if (err) {
        try { sessionStorage.removeItem("ck-auth-error"); } catch (e) {}
      }
      showGate(err);
      return;
    }

    var user = await fetchUser();
    if (!user) {
      // Sin internet se permite seguir con la copia local.
      if (!navigator.onLine && s.user) {
        user = { id: s.user.id, email: s.user.email, user_metadata: s.user.meta || {} };
      } else {
        showGate("Tu sesión venció. Vuelve a entrar con Google.");
        return;
      }
    }
    S.user = {
      id: user.id,
      email: user.email,
      meta: user.user_metadata || (s.user && s.user.meta) || {}
    };

    hideGate();
    S.profile = await loadProfile();
    buildChip();
    watchChip();

    registerDevice();
    if (!S._deviceVis) {
      S._deviceVis = true;
      document.addEventListener("visibilitychange", function () {
        if (document.visibilityState === "visible") registerDevice();
      });
    }

    if (!hadHash && !sessionStorage.getItem(LOGIN_FLAG)) {
      try { sessionStorage.setItem(LOGIN_FLAG, "1"); } catch (e) {}
      logEvent("login", {
        ua: (navigator.userAgent || "").slice(0, 160),
        lang: navigator.language || ""
      });
    }

    await initialSync();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
