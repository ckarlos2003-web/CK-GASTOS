/* ------------------------------------------------------------------
   Sincronización cifrada entre dispositivos (Supabase)
   ------------------------------------------------------------------
   - Guarda en la nube un único texto cifrado (AES-GCM).
   - La clave de sincronización nunca se envía: se usa para derivar
     la clave de cifrado con PBKDF2.
   - En Supabase solo se puede leer un texto ilegible.
   - Los datos locales siguen funcionando aunque no haya internet.
------------------------------------------------------------------ */
(function () {
  "use strict";

  var PREFIX = "control-gastos-";
  var TABLE = "sync_rooms";
  var POLL_MS = 5000;
  var META_KEY = "ck-sync-meta-v1";
  var CODE_KEY = "ck-sync-code-v1";
  var CONFIG_KEY = "ck-sync-config-v1";

  var S = {
    config: null,
    code: "",
    room: "",
    key: null,
    meta: {},
    timer: null,
    watcher: null,
    pushTimer: null,
    applying: false,
    localJson: null,
    lastChangeAt: 0,
    lastActivityAt: 0,
    busy: false,
    started: false,
    ui: {}
  };

  document.addEventListener("pointerdown", markActivity, true);
  document.addEventListener("keydown", markActivity, true);

  function markActivity() {
    S.lastActivityAt = Date.now();
  }

  /* No aplicar cambios de otro equipo mientras el usuario escribe. */
  function userIsBusy() {
    return Date.now() - (S.lastActivityAt || 0) < 15000;
  }

  /* ----------------------- utilidades ----------------------- */
  function readJSON(key, def) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : def;
    } catch (e) {
      return def;
    }
  }

  function writeJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) { /* sin espacio: se ignora */ }
  }

  function getConfig() {
    var local = readJSON(CONFIG_KEY, null);
    if (local && local.url && local.anonKey) return local;
    return window.SYNC_CONFIG || {};
  }

  function hasConfig() {
    return !!(S.config && S.config.url && S.config.anonKey);
  }

  function collect() {
    var out = {};
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf(PREFIX) === 0) out[k] = localStorage.getItem(k);
    }
    return out;
  }

  function canonical(obj) {
    var keys = Object.keys(obj).sort();
    var out = {};
    keys.forEach(function (k) { out[k] = obj[k]; });
    return JSON.stringify(out);
  }

  function applyData(obj) {
    S.applying = true;
    try {
      Object.keys(obj).forEach(function (k) {
        if (k.indexOf(PREFIX) === 0 && typeof obj[k] === "string") {
          localStorage.setItem(k, obj[k]);
        }
      });
    } finally {
      S.applying = false;
    }
    S.localJson = canonical(collect());
    S.lastChangeAt = 0;
  }

  /* ----------------------- cifrado ----------------------- */
  function toB64(bytes) {
    var s = "";
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }

  function fromB64(str) {
    var s = atob(str);
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  async function derive(code) {
    if (!window.crypto || !crypto.subtle) {
      throw new Error("Este navegador no permite cifrado seguro (usa HTTPS).");
    }
    var enc = new TextEncoder();
    var digest = await crypto.subtle.digest("SHA-256", enc.encode("ck-gastos-room|" + code));
    var room = Array.prototype.map.call(new Uint8Array(digest), function (b) {
      return b.toString(16).padStart(2, "0");
    }).join("").slice(0, 40);
    var baseKey = await crypto.subtle.importKey(
      "raw", enc.encode(code), "PBKDF2", false, ["deriveKey"]
    );
    var key = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: enc.encode("ck-gastos|" + room), iterations: 150000, hash: "SHA-256" },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
    S.room = room;
    S.key = key;
  }

  async function encrypt(text) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var ct = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv },
      S.key,
      new TextEncoder().encode(text)
    );
    var all = new Uint8Array(iv.length + ct.byteLength);
    all.set(iv, 0);
    all.set(new Uint8Array(ct), iv.length);
    return toB64(all);
  }

  async function decrypt(b64) {
    var all = fromB64(b64);
    var iv = all.slice(0, 12);
    var ct = all.slice(12);
    var pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv }, S.key, ct);
    return new TextDecoder().decode(pt);
  }

  /* ----------------------- Supabase REST ----------------------- */
  function baseUrl() {
    return String(S.config.url || "").replace(/\/+$/, "");
  }

  function headers() {
    return {
      apikey: S.config.anonKey,
      Authorization: "Bearer " + S.config.anonKey
    };
  }

  async function pull() {
    var url = baseUrl() + "/rest/v1/" + TABLE +
      "?room=eq." + encodeURIComponent(S.room) +
      "&select=payload,updated_at&limit=1";
    var r = await fetch(url, { headers: headers(), cache: "no-store" });
    if (!r.ok) {
      var detail = "";
      try { detail = (await r.text()).slice(0, 160); } catch (e) {}
      throw new Error("No se pudo leer la nube (" + r.status + "). " + detail);
    }
    var rows = await r.json();
    return rows && rows[0] ? rows[0] : null;
  }

  async function pushEnc(enc) {
    var now = new Date().toISOString();
    var url = baseUrl() + "/rest/v1/" + TABLE + "?on_conflict=room";
    var h = headers();
    h["Content-Type"] = "application/json";
    h.Prefer = "resolution=merge-duplicates,return=minimal";
    var r = await fetch(url, {
      method: "POST",
      headers: h,
      body: JSON.stringify([{ room: S.room, payload: enc, updated_at: now }])
    });
    if (!r.ok) {
      var detail = "";
      try { detail = (await r.text()).slice(0, 160); } catch (e) {}
      throw new Error("No se pudo guardar en la nube (" + r.status + "). " + detail);
    }
    return now;
  }

  /* ----------------------- motor de sincronización ----------------------- */
  function writeMeta(lastRemote, lastLocal) {
    S.meta = {
      room: S.room,
      lastRemote: lastRemote || 0,
      lastLocal: lastLocal || "",
      lastSync: Date.now()
    };
    writeJSON(META_KEY, S.meta);
    updateMetaText();
  }

  async function pushLocal() {
    var json = canonical(collect());
    var enc = await encrypt(json);
    var now = await pushEnc(enc);
    S.localJson = json;
    S.lastChangeAt = 0;
    writeMeta(Date.parse(now) || Date.now(), json);
    setStatus("ok", "Datos subidos a la nube");
    toast("Datos guardados en la nube.");
  }

  async function downloadRow(row) {
    var obj = JSON.parse(await decrypt(row.payload));
    applyData(obj);
    writeMeta(Date.parse(row.updated_at) || Date.now(), S.localJson);
    setStatus("ok", "Datos recibidos");
    toast("Cambios recibidos desde otro dispositivo. Recargando…");
    reloadSoon();
  }

  async function syncNow(opts) {
    if (!S.code || !S.key || !hasConfig() || S.busy) return;
    S.busy = true;
    setStatus("busy", "Sincronizando…");
    try {
      if (opts && opts.mode === "upload") {
        await pushLocal();
        return;
      }

      var row = await pull();
      var localJson = canonical(collect());
      var meta = (S.meta && S.meta.room === S.room) ? S.meta : {};

      if (opts && opts.mode === "download") {
        if (!row) {
          setStatus("ok", "La nube está vacía todavía");
          toast("La nube está vacía. Usa «Subir ahora».", "warn");
          return;
        }
        await downloadRow(row);
        return;
      }

      if (!row) {
        await pushLocal();
        return;
      }

      var remoteAt = Date.parse(row.updated_at) || 0;
      var remoteObj = JSON.parse(await decrypt(row.payload));
      var remoteJson = canonical(remoteObj);

      if (remoteJson === localJson) {
        sessionStorage.setItem("ck-reload-count", "0");
        writeMeta(remoteAt, localJson);
        setStatus("ok", "Todo sincronizado");
        return;
      }

      var remoteIsNewer = remoteAt > (meta.lastRemote || 0);
      var localIsNewer = S.lastChangeAt > remoteAt;

      if (remoteIsNewer && !localIsNewer) {
        if (userIsBusy()) {
          setStatus("busy", "Cambios nuevos. Se aplicarán al terminar de editar.");
          return;
        }
        await downloadRow(row);
      } else {
        await pushLocal();
      }
    } catch (e) {
      console.error("[sync]", e);
      setStatus("err", "Error: " + e.message);
    } finally {
      S.busy = false;
      updateMetaText();
    }
  }

  function watchLocal() {
    var json = canonical(collect());
    if (S.localJson === null) {
      S.localJson = json;
      return;
    }
    if (json !== S.localJson) {
      S.localJson = json;
      if (!S.applying) {
        S.lastChangeAt = Date.now();
        if (S.code && S.key && hasConfig()) {
          clearTimeout(S.pushTimer);
          S.pushTimer = setTimeout(function () {
            syncNow({ mode: "auto" });
          }, 1200);
        }
      }
    }
  }

  function reloadSoon() {
    /* Corta bucles si algo impide quedar sincronizado tras recargar. */
    var n = Number(sessionStorage.getItem("ck-reload-count") || 0);
    if (n >= 3) {
      setStatus("err", "Hay cambios nuevos. Recarga la página.");
      toast("Hay cambios nuevos. Recarga la página para verlos.", "warn");
      return;
    }
    sessionStorage.setItem("ck-reload-count", String(n + 1));
    var active = document.activeElement;
    if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) {
      toast("Datos nuevos guardados. Recarga para verlos.", "warn");
      return;
    }
    setTimeout(function () { location.reload(); }, 900);
  }

  /* ----------------------- interfaz ----------------------- */
  var CSS = [
    "#ck-sync-menu{margin:18px 15px 26px;padding-top:14px;border-top:1px solid rgba(255,255,255,.10)}",
    "#ck-sync-menu .ck-menu-title{font-size:11px;letter-spacing:.12em;color:#7f93b0;font-weight:800;margin:0 0 8px 2px}",
    "#ck-sync-menu-btn{display:flex;width:100%;align-items:center;gap:9px;box-sizing:border-box;",
    "background:#12233d;border:1px solid #2a3e5b;color:#dce8f8;border-radius:8px;padding:10px 12px;",
    "font:700 13px Arial,Helvetica,sans-serif;cursor:pointer;text-align:left}",
    "#ck-sync-menu-btn:hover{background:#1a3050}",
    "#ck-sync-menu-dot{width:8px;height:8px;border-radius:50%;background:#7f93b0;flex:0 0 auto}",
    "#ck-sync-panel{position:fixed;right:18px;bottom:18px;z-index:9999;width:350px;",
    "max-width:calc(100vw - 24px);max-height:calc(100vh - 40px);overflow:auto;",
    "background:#0b1427;border:1px solid #2b4162;border-radius:16px;box-shadow:0 26px 70px #000d;",
    "color:#e8eefb;font:13px/1.45 Arial,Helvetica,sans-serif;display:none}",
    "#ck-sync-panel.open{display:block}",
    "#ck-sync-panel .ck-head{display:flex;justify-content:space-between;align-items:center;",
    "padding:14px 16px;border-bottom:1px solid #223550;position:sticky;top:0;background:#0b1427;z-index:1}",
    "#ck-sync-panel .ck-head b{font-size:14px;letter-spacing:.2px}",
    "#ck-sync-panel .ck-close{background:#14233b;border:1px solid #35506f;color:#fff;border-radius:8px;",
    "width:30px;height:30px;font-size:18px;line-height:1;cursor:pointer;padding:0}",
    "#ck-sync-panel .ck-body{padding:15px 16px 18px}",
    "#ck-sync-panel p{margin:0 0 11px;color:#b9c7dc}",
    "#ck-sync-panel .ck-warn{color:#ffd76a}",
    "#ck-sync-panel label.ck-label{display:block;font-size:11px;font-weight:800;letter-spacing:.5px;",
    "color:#8fa3c0;margin:12px 0 5px;text-transform:uppercase}",
    "#ck-sync-panel input[type=text],#ck-sync-panel input[type=password]{width:100%;box-sizing:border-box;",
    "background:#050c1c;border:1px solid #2a3e5b;color:#fff;border-radius:9px;padding:10px 11px;font-size:13px;outline:0}",
    "#ck-sync-panel input:focus{border-color:#1fd6ad}",
    "#ck-sync-panel .ck-check{display:flex;gap:8px;align-items:flex-start;color:#a9b8cd;font-size:12px;margin:11px 0}",
    "#ck-sync-panel .ck-check input{margin-top:2px}",
    "#ck-sync-panel .ck-btn{display:block;width:100%;border:1px solid #1cbf9c;background:#073b36;color:#19d6a9;",
    "border-radius:9px;padding:11px;font-weight:800;cursor:pointer;margin-top:10px;font-size:13px}",
    "#ck-sync-panel .ck-btn:hover{background:#0a4a43}",
    "#ck-sync-panel .ck-btn.alt{border-color:#35506f;background:#12233d;color:#dce8f8}",
    "#ck-sync-panel .ck-btn.alt:hover{background:#1a3050}",
    "#ck-sync-panel .ck-btn.danger{border-color:#7a2340;background:#2a0d18;color:#ff8ba6}",
    "#ck-sync-panel .ck-row{display:grid;grid-template-columns:1fr 1fr;gap:9px}",
    "#ck-sync-panel .ck-row .ck-btn{margin-top:0}",
    "#ck-sync-panel .ck-status{display:flex;align-items:center;gap:8px;font-weight:700;color:#dbe7f7}",
    "#ck-sync-panel .ck-dot{width:9px;height:9px;border-radius:50%;background:#16d9ab;flex:0 0 auto}",
    "#ck-sync-panel .ck-dot.busy{background:#ffd34d}",
    "#ck-sync-panel .ck-dot.err{background:#ff5d7d}",
    "#ck-sync-panel .ck-meta{font-size:11px;color:#7f93b0;margin-top:6px}",
    "#ck-sync-panel .ck-link{background:none;border:0;color:#ff8ba6;font-size:12px;cursor:pointer;",
    "padding:12px 0 0;text-decoration:underline}",
    "#ck-sync-panel details{margin-top:10px;color:#8fa3c0;font-size:11px}",
    "#ck-sync-panel details summary{cursor:pointer;color:#6fdcc4}",
    "#ck-sync-panel code{color:#9fe7d6;font-size:11px}",
    "#ck-sync-toast{position:fixed;left:50%;top:18px;transform:translateX(-50%);z-index:10001;",
    "max-width:min(460px,calc(100vw - 24px));background:#0d1a30;border:1px solid #2b4162;color:#e9f1ff;",
    "padding:12px 16px;border-radius:11px;box-shadow:0 16px 40px #000b;font:13px Arial,Helvetica,sans-serif;",
    "opacity:0;transition:opacity .2s,transform .2s;pointer-events:none;text-align:center}",
    "#ck-sync-toast.show{opacity:1;transform:translateX(-50%) translateY(4px)}",
    "#ck-sync-toast.warn{border-color:#8a6a13;color:#ffe08a}",
    "#ck-sync-toast.err{border-color:#8a2340;color:#ff9bb2}",
    "@media(max-width:600px){#ck-sync-panel{right:12px;left:12px;bottom:12px;width:auto}}"
  ].join("");

  function buildUI() {
    var style = document.createElement("style");
    style.id = "ck-sync-style";
    style.textContent = CSS;
    document.head.appendChild(style);

    var panel = document.createElement("div");
    panel.id = "ck-sync-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Sincronización");
    panel.innerHTML = [
      '<div class="ck-head"><b>☁ Sincronización</b><button class="ck-close" type="button" aria-label="Cerrar">×</button></div>',
      '<div class="ck-body">',
      '  <div id="ck-sec-config" style="display:none">',
      '    <p class="ck-warn">Falta conectar la nube. Pega la URL y la clave pública (anon) de tu proyecto Supabase.</p>',
      '    <label class="ck-label" for="ck-url">URL del proyecto</label>',
      '    <input id="ck-url" type="text" placeholder="https://xxxx.supabase.co" autocomplete="off" spellcheck="false">',
      '    <label class="ck-label" for="ck-anon">Clave pública (anon)</label>',
      '    <input id="ck-anon" type="text" placeholder="eyJhbGciOi..." autocomplete="off" spellcheck="false">',
      '    <button id="ck-save-config" class="ck-btn" type="button">Guardar configuración</button>',
      '  </div>',
      '  <div id="ck-sec-code" style="display:none">',
      '    <p>Crea una clave larga y úsala en todos tus dispositivos. Tus datos se cifran con ella antes de subirlos.</p>',
      '    <label class="ck-label" for="ck-code">Clave de sincronización</label>',
      '    <input id="ck-code" type="password" placeholder="Ej: gatos-casa-2026-fuerte" autocomplete="off">',
      '    <label class="ck-check"><input id="ck-overwrite" type="checkbox"> Subir y reemplazar la nube con los datos de este dispositivo</label>',
      '    <button id="ck-activate" class="ck-btn" type="button">Activar sincronización</button>',
      '  </div>',
      '  <div id="ck-sec-active" style="display:none">',
      '    <p class="ck-status"><span id="ck-dot" class="ck-dot"></span><span id="ck-status-text">Conectado</span></p>',
      '    <p class="ck-meta" id="ck-meta"></p>',
      '    <div class="ck-row" style="margin-top:12px">',
      '      <button id="ck-push" class="ck-btn alt" type="button">Subir ahora</button>',
      '      <button id="ck-pull" class="ck-btn alt" type="button">Bajar ahora</button>',
      '    </div>',
      '    <button id="ck-off" class="ck-link" type="button">Desconectar este dispositivo</button>',
      '    <details><summary>¿Cómo funciona?</summary><p style="margin-top:8px">Se guarda una copia cifrada en Supabase. Cuando cambias un dato, se sube sola. Cuando abres la app en otro dispositivo, baja los cambios. La clave no se envía a ningún servidor.</p></details>',
      '  </div>',
      '</div>'
    ].join("");
    document.body.appendChild(panel);

    S.ui = {
      panel: panel,
      config: panel.querySelector("#ck-sec-config"),
      code: panel.querySelector("#ck-sec-code"),
      active: panel.querySelector("#ck-sec-active"),
      url: panel.querySelector("#ck-url"),
      anon: panel.querySelector("#ck-anon"),
      saveConfig: panel.querySelector("#ck-save-config"),
      codeInput: panel.querySelector("#ck-code"),
      overwrite: panel.querySelector("#ck-overwrite"),
      activate: panel.querySelector("#ck-activate"),
      dot: panel.querySelector("#ck-dot"),
      statusText: panel.querySelector("#ck-status-text"),
      meta: panel.querySelector("#ck-meta"),
      push: panel.querySelector("#ck-push"),
      pull: panel.querySelector("#ck-pull"),
      off: panel.querySelector("#ck-off")
    };

    panel.querySelector(".ck-close").addEventListener("click", function () {
      panel.classList.remove("open");
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") panel.classList.remove("open");
    });

    S.ui.saveConfig.addEventListener("click", function () {
      var url = S.ui.url.value.trim().replace(/\/+$/, "");
      var anon = S.ui.anon.value.trim();
      if (!/^https?:\/\/.+/i.test(url)) { toast("La URL no parece válida.", "err"); return; }
      if (anon.length < 20) { toast("La clave pública no parece válida.", "err"); return; }
      S.config = { url: url, anonKey: anon };
      writeJSON(CONFIG_KEY, S.config);
      refreshUI();
      toast("Nube configurada. Ahora crea tu clave de sincronización.");
    });

    S.ui.activate.addEventListener("click", function () {
      activate(S.ui.overwrite.checked);
    });
    S.ui.push.addEventListener("click", function () { syncNow({ mode: "upload" }); });
    S.ui.pull.addEventListener("click", function () { syncNow({ mode: "download" }); });
    S.ui.off.addEventListener("click", function () {
      if (confirm("¿Desconectar este dispositivo? Los datos locales no se borran.")) deactivate();
    });
  }

  function refreshUI() {
    if (!S.ui.panel) return;
    var showConfig = !hasConfig();
    var showCode = hasConfig() && !S.code;
    var showActive = hasConfig() && !!S.code;
    S.ui.config.style.display = showConfig ? "block" : "none";
    S.ui.code.style.display = showCode ? "block" : "none";
    S.ui.active.style.display = showActive ? "block" : "none";
    if (showConfig) {
      S.ui.url.value = (S.config && S.config.url) || "";
      S.ui.anon.value = (S.config && S.config.anonKey) || "";
    }
    syncMenuDot();
    updateMetaText();
  }

  function syncMenuDot() {
    var dot = document.getElementById("ck-sync-menu-dot");
    if (!dot) return;
    var kind = S.ui && S.ui.dot ? (S.ui.dot.classList.contains("err") ? "err" : S.ui.dot.classList.contains("busy") ? "busy" : "ok") : "";
    if (dot.dataset.kind === kind) return;
    dot.dataset.kind = kind;
    dot.style.background = kind === "err" ? "#ff5d7d" : kind === "busy" ? "#ffd34d" : S.code ? "#16d9ab" : "#7f93b0";
  }

  function openSyncPanel() {
    if (!S.ui.panel) return;
    var bd = document.querySelector(".drawer-backdrop");
    if (bd) bd.click();
    setTimeout(function () {
      S.ui.panel.classList.add("open");
      refreshUI();
    }, 140);
  }

  function mountMenuEntry() {
    var nav = document.querySelector(".module-menu");
    if (!nav) return;
    var old = document.getElementById("ck-sync-menu");
    if (old && nav.contains(old)) return;
    var wrap = document.createElement("div");
    wrap.id = "ck-sync-menu";
    wrap.style.order = "99";
    wrap.innerHTML =
      '<div class="ck-menu-title">SINCRONIZACIÓN</div>' +
      '<button type="button" id="ck-sync-menu-btn">' +
        '<span style="font-size:15px;line-height:1">☁</span>' +
        '<span style="flex:1">Sincronización</span>' +
        '<span id="ck-sync-menu-dot"></span>' +
      '</button>';
    nav.appendChild(wrap);
    wrap.querySelector("#ck-sync-menu-btn").addEventListener("click", openSyncPanel);
    syncMenuDot();
  }

  function watchMenu() {
    mountMenuEntry();
    if (!window.MutationObserver) return;
    var pending = false;
    new MutationObserver(function () {
      if (pending) return;
      pending = true;
      setTimeout(function () { pending = false; mountMenuEntry(); }, 80);
    }).observe(document.body, { childList: true, subtree: true });
  }

  function setStatus(kind, msg) {
    if (!S.ui.dot) return;
    S.ui.dot.className = "ck-dot" + (kind === "busy" ? " busy" : kind === "err" ? " err" : "");
    S.ui.statusText.textContent = msg || "Conectado";
    var mdot = document.getElementById("ck-sync-menu-dot");
    if (mdot) {
      mdot.dataset.kind = kind;
      mdot.style.background = kind === "err" ? "#ff5d7d" : kind === "busy" ? "#ffd34d" : "#16d9ab";
    }
  }

  function updateMetaText() {
    if (!S.ui.meta) return;
    if (!S.code) { S.ui.meta.textContent = ""; return; }
    var m = (S.meta && S.meta.room === S.room) ? S.meta : {};
    var last = m.lastSync ? new Date(m.lastSync).toLocaleString() : "nunca";
    S.ui.meta.textContent = "Última sync: " + last + " · Sala " + (S.room ? S.room.slice(0, 8) : "—");
  }

  var toastTimer = null;
  function toast(msg, kind) {
    var el = document.getElementById("ck-sync-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "ck-sync-toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.className = "show" + (kind ? " " + kind : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = ""; }, 4200);
  }

  /* ----------------------- activación ----------------------- */
  async function activate(overwrite) {
    var code = S.ui.codeInput.value.trim();
    if (code.length < 8) {
      toast("Usa una clave de al menos 8 caracteres.", "err");
      return;
    }
    S.busy = true;
    setStatus("busy", "Activando…");
    try {
      await derive(code);
      S.code = code;
      localStorage.setItem(CODE_KEY, code);
      S.localJson = canonical(collect());

      if (overwrite) {
        await pushLocal();
      } else {
        var row = await pull();
        if (row) await downloadRow(row);
        else await pushLocal();
      }
      refreshUI();
      setStatus("ok", overwrite ? "Datos subidos" : "Conectado");
      startTimers();
    } catch (e) {
      console.error("[sync]", e);
      setStatus("err", "Error: " + e.message);
      toast("No se pudo activar: " + e.message, "err");
      S.code = "";
      S.key = null;
      S.room = "";
      localStorage.removeItem(CODE_KEY);
    } finally {
      S.busy = false;
    }
  }

  function deactivate() {
    stopTimers();
    localStorage.removeItem(CODE_KEY);
    localStorage.removeItem(META_KEY);
    S.code = "";
    S.key = null;
    S.room = "";
    S.meta = {};
    S.localJson = null;
    refreshUI();
    setStatus("ok", "Desconectado");
    toast("Sincronización desactivada en este dispositivo.");
  }

  /* ----------------------- temporizadores ----------------------- */
  function startTimers() {
    stopTimers();
    S.localJson = canonical(collect());
    S.watcher = setInterval(watchLocal, 1000);
    S.timer = setInterval(function () {
      if (document.visibilityState === "visible") syncNow({ mode: "auto" });
    }, POLL_MS);
    if (!S.started) {
      S.started = true;
      document.addEventListener("visibilitychange", function () {
        if (document.visibilityState === "visible" && S.code && S.key) {
          syncNow({ mode: "auto" });
        }
      });
    }
  }

  function stopTimers() {
    clearInterval(S.watcher);
    clearInterval(S.timer);
    clearTimeout(S.pushTimer);
    S.watcher = null;
    S.timer = null;
    S.pushTimer = null;
  }

  /* ----------------------- inicio ----------------------- */
  function init() {
    S.config = getConfig();
    S.meta = readJSON(META_KEY, {});
    buildUI();
    watchMenu();
    var saved = "";
    try { saved = localStorage.getItem(CODE_KEY) || ""; } catch (e) {}
    if (hasConfig() && saved) {
      S.code = saved;
      S.busy = true;
      setStatus("busy", "Conectando…");
      derive(saved).then(function () {
        S.busy = false;
        refreshUI();
        startTimers();
        syncNow({ mode: "auto" });
      }).catch(function (e) {
        S.busy = false;
        setStatus("err", "Error: " + e.message);
        refreshUI();
      });
    } else {
      refreshUI();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
