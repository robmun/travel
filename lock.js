// Travelmap Robert: ontgrendelen, deellinks en beheer.
(function(){
  "use strict";
  const $ = id => document.getElementById(id);
  const b64 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), c => c.charCodeAt(0));
  const enc64 = u => { let s = ""; for(let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
  const url64 = u => enc64(u).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[c]));
  const aes = (raw, use) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, use || ["decrypt"]);
  const unwrap = async (raw, w) => new Uint8Array(await crypto.subtle.decrypt({ name:"AES-GCM", iv:b64(w.iv) }, await aes(raw), b64(w.wrapped)));
  const seal = async (raw, bytes) => { const iv = crypto.getRandomValues(new Uint8Array(12)); return { iv, ct:new Uint8Array(await crypto.subtle.encrypt({ name:"AES-GCM", iv }, await aes(raw, ["encrypt"]), bytes)) }; };
  const ls = k => ({ get(){ try{ return localStorage.getItem(k); }catch(e){ return null; } }, set(v){ try{ localStorage.setItem(k, v); }catch(e){} }, del(){ try{ localStorage.removeItem(k); }catch(e){} } });
  const store = ls("tm-key"), tok = ls("tm-shares-token");
  try{ localStorage.removeItem("tm-gh-token"); }catch(e){} // oud token (schreef in de hele site-repo) niet meer gebruiken
  const dfmt = new Intl.DateTimeFormat("nl-NL", { day:"numeric", month:"long", hour:"2-digit", minute:"2-digit" });
  const fail = (msg, keepForm) => { $("lock-err").textContent = msg; $("pw-go").disabled = false; if(!keepForm){ $("lock-form").querySelectorAll("input,label,button").forEach(e => e.hidden = true); } };
  const gunzip = async bytes => new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
  const gzip = async text => new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());

  const BUILD = (document.querySelector("meta[name=tm-build]") || {}).content || "";
  const DATA_KEYS = ["WORLD", "LABELS", "DATA", "TRIPS", "MANUAL", "WEATHER", "SHARE_LABEL"];
  function parseData(text){
    const out = {};
    for(const m of text.matchAll(/^const (\w+) = ([\s\S]*?);[ \t]*$/gm)) if(DATA_KEYS.includes(m[1])) out[m[1]] = JSON.parse(m[2]);
    return out;
  }
  async function open(key, file, view){
    const r = await fetch(file, { cache:"no-cache" });
    if(!r.ok) throw new Error("data");
    const buf = new Uint8Array(await r.arrayBuffer());
    const plain = await crypto.subtle.decrypt({ name:"AES-GCM", iv:buf.slice(0, 12) }, await aes(key), buf.slice(12));
    const data = parseData(await gunzip(plain));
    window.TM_VIEW = view;
    // alleen bekende velden, alleen als JSON: de data kan nooit als code worden uitgevoerd
    for(const k of DATA_KEYS) window[k] = k in data ? data[k] : (k === "WEATHER" ? {} : k === "SHARE_LABEL" ? "" : undefined);
    if(!window.DATA || !window.WORLD) throw new Error("data");
    await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "app.js?v=" + BUILD; s.onload = ok; s.onerror = no; document.body.appendChild(s); });
    $("lock").hidden = true;
  }

  async function withPassword(pw, remember){
    const K = await (await fetch("keys.json", { cache:"no-cache" })).json();
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name:"PBKDF2", salt:b64(K.salt), iterations:K.iter, hash:"SHA-256" }, base, 256));
    let dk;
    try{ dk = await unwrap(bits, K); }catch(e){ return fail("Wachtwoord klopt niet.", true); }
    if(remember) store.set(enc64(dk));
    await open(dk, "data.enc", "own");
    owner(dk);
  }

  const RAW = "https://raw.githubusercontent.com/robmun/travel-shares/HEAD/s/";
  async function withShare(id, sk){
    $("lock-msg").textContent = "Kijkversie wordt geopend…";
    $("lock-form").querySelectorAll("input,label,button").forEach(e => e.hidden = true);
    const r = await fetch(RAW + id + ".json", { cache:"no-store" });
    const expired = "Deze deellink is verlopen of ongeldig. Vraag Robert om een nieuwe link.";
    if(!r.ok) return fail(expired);
    const j = await r.json();
    if(new Date(j.expires) <= new Date()) return fail(expired);
    try{
      if(!j.data) throw new Error("oud formaat");
      await open(b64(sk), RAW + id + ".enc", "share");
    }catch(e){ return fail(expired); }
    const what = window.SHARE_LABEL ? SHARE_LABEL + ". " : "";
    $("share-note").textContent = "Kijkversie" + (what ? ": " + what : ", ") + (what ? "Te bekijken" : "te bekijken") + " tot " + dfmt.format(new Date(j.expires)) + ".";
    $("share-note").hidden = false;
  }

  // ---------- eigen versie: deellinks maken en beheren via de GitHub-API ----------
  // deellinks staan in een aparte repo: het token kan daardoor nooit de site zelf aanpassen
  const REPO = "robmun/travel-shares", API = `https://api.github.com/repos/${REPO}/contents/s`, DAYS = 7;
  const gh = (path, opt = {}) => fetch(API + path, { ...opt, headers:{ "Authorization":"Bearer " + tok.get(), "Accept":"application/vnd.github+json", ...(opt.headers || {}) } });
  const put = async (name, bytes, msg) => {
    const r = await gh("/" + name, { method:"PUT", body:JSON.stringify({ message:msg, content:enc64(bytes) }) });
    if(r.status === 401 || r.status === 403 || r.status === 404) throw new Error("token");
    if(!r.ok) throw new Error("http " + r.status);
  };

  // deel van de data: alleen een reis, land of jaren
  function subset(scope){
    if(scope.kind === "all") return `const WORLD = ${JSON.stringify(WORLD)};\nconst LABELS = ${JSON.stringify(LABELS)};\nconst DATA = ${JSON.stringify(DATA)};\nconst TRIPS = ${JSON.stringify(TRIPS)};\nconst MANUAL = ${JSON.stringify(MANUAL)};\nconst WEATHER = ${JSON.stringify(typeof WEATHER !== "undefined" ? WEATHER : {})};\nconst SHARE_LABEL = "";\n`;
    const old = DATA.pts, idxMap = new Map(), pts = [], placeMap = new Map(), places = [];
    const Y = scope.kind === "years" ? new Set(scope.ys) : null;
    const tripSet = scope.kind === "trip" ? new Set(TRIPS[scope.idx][4]) : null;
    old.forEach((p, i) => {
      let q = null;
      if(tripSet){ if(tripSet.has(i)) q = p.slice(); }
      else if(scope.kind === "country"){ if(p[9] === scope.code) q = p.slice(); }
      else if(Y){
        const yc = {}, gy = {}; let n = 0, gn = 0;
        for(const y in p[3]) if(Y.has(+y) && p[3][y]){ yc[y] = p[3][y]; n += p[3][y]; }
        for(const y in (p[11] || {})) if(Y.has(+y) && p[11][y]){ gy[y] = p[11][y]; gn += p[11][y]; }
        if(n){
          const ys = Object.keys(yc).map(Number);
          const inY = d => d && Y.has(+d.slice(0, 4)) ? d : null;
          q = [p[0], p[1], n, yc, Math.min(...ys), Math.max(...ys), p[6], inY(p[7]), inY(p[8]), p[9], gn, gy, p[12]];
        }
      }
      if(!q) return;
      if(!placeMap.has(q[12])){ placeMap.set(q[12], places.length); places.push(DATA.places[q[12]]); }
      q[12] = placeMap.get(q[12]);
      idxMap.set(i, pts.length); pts.push(q);
    });
    const cnt = new Map(); let total = 0, from = "", to = "";
    for(const p of pts){ cnt.set(p[9], (cnt.get(p[9]) || 0) + p[2]); total += p[2]; if(p[7] && (!from || p[7] < from)) from = p[7]; if(p[8] && p[8] > to) to = p[8]; }
    const en = Object.fromEntries(DATA.countries.map(c => [c[0], c[1]]));
    const countries = [...cnt.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => [c, en[c] || c, n]);
    const trips = [];
    TRIPS.forEach((t, j) => {
      const ix = t[4].filter(i => idxMap.has(i)).map(i => idxMap.get(i));
      if(!ix.length) return;
      if(scope.kind === "trip" && j !== scope.idx) return;
      if(Y && !Y.has(+t[0].slice(0, 4)) && !Y.has(+t[1].slice(0, 4))) return;
      if(scope.kind === "country" && !t[3].some(c => c[0] === scope.code)) return;
      trips.push([t[0], t[1], t[2], t[3], ix]);
    });
    let manual = [];
    if(scope.kind === "country") manual = MANUAL.filter(m => m[1] === scope.code);
    else if(Y) manual = MANUAL.filter(m => Y.has(m[3]));
    else if(tripSet){ const t = TRIPS[scope.idx]; manual = MANUAL.filter(m => m[3] && t[3].some(c => c[0] === m[1]) && (+t[0].slice(0, 4) === m[3] || +t[1].slice(0, 4) === m[3])); }
    const data = { pts, countries, total, records:total, skipped:0, places, g:{ withLoc:0, noLoc:0, removed:0, added:0, from:from || "", to:to || "" } };
    const W = typeof WEATHER !== "undefined" ? WEATHER : {}, wx = {};
    for(const t of trips){ const k = t[0] + "|" + t[1]; if(W[k]) wx[k] = W[k]; }
    return `const WORLD = ${JSON.stringify(WORLD)};\nconst LABELS = ${JSON.stringify(LABELS)};\nconst DATA = ${JSON.stringify(data)};\nconst TRIPS = ${JSON.stringify(trips)};\nconst MANUAL = ${JSON.stringify(manual)};\nconst WEATHER = ${JSON.stringify(wx)};\nconst SHARE_LABEL = ${JSON.stringify(scope.label)};\n`;
  }

  function owner(dk){
    $("relock").hidden = false;
    $("share-row").hidden = false;
    const box = $("share-box");
    const close = () => { box.hidden = true; box.innerHTML = ""; };
    const tokenError = () => { tok.del(); box.innerHTML = "<p>Het GitHub-token werkt niet (verlopen of onvoldoende rechten). Voer een nieuw token in.</p>"; setTimeout(() => askToken(chooser), 2500); };

    function askToken(next){
      box.hidden = false;
      box.innerHTML = `<p><b>Eenmalig instellen op dit apparaat</b></p>
        <p class="m">Om deellinks te maken heeft deze pagina een GitHub-token nodig dat alleen in de repo <b>travel-shares</b> mag schrijven. Maak er een aan via <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">GitHub → Fine-grained token</a>: kies een vervaldatum van 90 dagen, bij <i>Repository access</i> alleen <b>robmun/travel-shares</b>, en zet bij <i>Permissions</i> → <i>Contents</i> op <b>Read and write</b>. Het token blijft alleen op dit apparaat.</p>
        <input id="gh-tok" type="password" placeholder="github_pat_…" autocomplete="off" aria-label="GitHub-token">
        <div class="btns"><button class="b" id="gh-save">Opslaan</button><button class="b b2" id="gh-cancel">Annuleren</button></div>`;
      $("gh-cancel").onclick = close;
      $("gh-save").onclick = () => { const v = $("gh-tok").value.trim(); if(v){ tok.set(v); next(); } };
    }

    // keuze: wat deel je?
    function chooser(){
      if(!tok.get()) return askToken(chooser);
      box.hidden = false;
      const opts = [];
      const tr = typeof activeTrip !== "undefined" ? activeTrip : null;
      if(tr && tr.idx != null) opts.push({ kind:"trip", idx:tr.idx, label:`${tr.title}, ${tr.when}`, txt:`Alleen de reis: ${tr.title}, ${tr.when}` });
      if(typeof selCountry !== "undefined" && selCountry){ const nm = countryName(selCountry, selCountry); opts.push({ kind:"country", code:selCountry, label:nm, txt:`Alleen het land: ${nm}` }); }
      if(typeof active !== "undefined" && active && active.size){ const ys = [...active].sort(); opts.push({ kind:"years", ys, label:(ys.length > 1 ? "De jaren " : "Het jaar ") + ys.join(", "), txt:`Alleen ${ys.length > 1 ? "de jaren" : "het jaar"} ${ys.join(", ")}` }); }
      opts.push({ kind:"all", label:"", txt:"De hele kaart" });
      box.innerHTML = `<p><b>Wat wil je delen?</b></p>
        <div class="opts">${opts.map((o, i) => `<label><input type="radio" name="scope" value="${i}" ${i === 0 ? "checked" : ""}> ${esc(o.txt)}</label>`).join("")}</div>
        ${opts.length === 1 ? '<p class="m">Tip: kies eerst een reis, land of jaar als je alleen dat wilt delen.</p>' : ""}
        <div class="btns"><button class="b" id="sh-go">Maak link (${DAYS} dagen)</button><button class="b b2" id="sh-cancel">Annuleren</button></div>
        <button class="link" id="sh-manage">Mijn deellinks beheren</button>`;
      $("sh-cancel").onclick = close;
      $("sh-manage").onclick = manage;
      $("sh-go").onclick = () => make(opts[+box.querySelector("input[name=scope]:checked").value]);
    }

    async function make(scope){
      box.innerHTML = "<p>Deellink wordt gemaakt…</p>";
      try{
        const sk = crypto.getRandomValues(new Uint8Array(32));
        const id = url64(crypto.getRandomValues(new Uint8Array(6)));
        const exp = new Date(Date.now() + DAYS * 864e5);
        const meta = await seal(dk, new TextEncoder().encode(JSON.stringify({ label:scope.label || "De hele kaart", sk:url64(sk) })));
        const body = { v:2, expires:exp.toISOString().replace(/\.\d+Z$/, "+00:00"), meta:{ iv:url64(meta.iv), ct:url64(meta.ct) } };
        // altijd een eigen versleutelde kopie: de link geeft nooit toegang tot de hoofdsleutel of latere data
        const d = await seal(sk, await gzip(subset(scope)));
        const bytes = new Uint8Array(12 + d.ct.length); bytes.set(d.iv); bytes.set(d.ct, 12);
        await put(id + ".enc", bytes, "Deellink toegevoegd (data)");
        body.data = true;
        await put(id + ".json", new TextEncoder().encode(JSON.stringify(body, null, 1) + "\n"), "Deellink toegevoegd");
        showLink(location.origin + location.pathname + "#s=" + id + "." + url64(sk), exp, scope.label || "De hele kaart", true);
        cleanupExpired().catch(() => {});
      }catch(e){
        if(e.message === "token") return tokenError();
        box.innerHTML = "<p>Het maken van de deellink is mislukt. Controleer je internetverbinding en probeer het opnieuw.</p>";
      }
    }

    function showLink(link, exp, label, fresh){
      box.hidden = false;
      box.innerHTML = `<p><b>${fresh ? "Deellink gemaakt" : "Deellink"}</b>: ${esc(label)}, geldig tot ${esc(dfmt.format(exp))}.</p>
        <input id="share-link" readonly value="${esc(link)}" aria-label="Deellink">
        <div class="btns">${navigator.share ? '<button class="b" id="share-send">Delen…</button>' : ""}<button class="b ${navigator.share ? "b2" : ""}" id="share-copy">Kopieer</button><button class="b b2" id="share-close">Sluiten</button></div>
        ${fresh ? `<p class="m">De link werkt over 1 à 2 minuten, zodra GitHub de pagina heeft bijgewerkt. Na ${DAYS} dagen verloopt hij vanzelf.</p>` : ""}
        <button class="link" id="sh-manage">Mijn deellinks beheren</button>`;
      if($("share-send")) $("share-send").onclick = () => navigator.share({ title:"Travelmap Robert", url:link }).catch(() => {});
      $("share-copy").onclick = async () => { try{ await navigator.clipboard.writeText(link); $("share-copy").textContent = "Gekopieerd"; }catch(e){ $("share-link").select(); } };
      $("share-close").onclick = close;
      $("sh-manage").onclick = manage;
    }

    // verlopen deellinks opruimen (naast de taak op GitHub, die na lange stilte kan worden uitgezet)
    async function cleanupExpired(){
      const r = await gh(""); if(!r.ok) return;
      const files = await r.json(), sha = Object.fromEntries(files.map(f => [f.name, f.sha])), now = new Date();
      for(const f of files.filter(f => f.name.endsWith(".json"))){
        const j = await (await gh("/" + f.name, { headers:{ "Accept":"application/vnd.github.raw+json" } })).json();
        if(new Date(j.expires) > now) continue;
        const id = f.name.slice(0, -5);
        for(const n of [id + ".enc", id + ".json"]) if(sha[n]) await gh("/" + n, { method:"DELETE", body:JSON.stringify({ message:"Verlopen deellink verwijderd", sha:sha[n] }) });
      }
    }

    async function manage(){
      if(!tok.get()) return askToken(manage);
      box.hidden = false; box.innerHTML = "<p>Deellinks worden opgehaald…</p>";
      try{
        const r = await gh("");
        if(r.status === 401 || r.status === 403) return tokenError();
        const files = r.status === 404 ? [] : await r.json();
        if(r.status !== 404 && !r.ok) throw new Error(r.status);
        const sha = Object.fromEntries(files.map(f => [f.name, f.sha]));
        const rows = [];
        for(const f of files.filter(f => f.name.endsWith(".json"))){
          const id = f.name.slice(0, -5);
          const j = await (await gh("/" + f.name, { headers:{ "Accept":"application/vnd.github.raw+json" } })).json();
          let label = "Onbekende link", sk = null;
          if(j.meta){ try{ const m = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name:"AES-GCM", iv:b64(j.meta.iv) }, await aes(dk), b64(j.meta.ct)))); label = m.label; sk = m.sk; }catch(e){} }
          rows.push({ id, exp:new Date(j.expires), label, sk });
        }
        rows.sort((a, b) => b.exp - a.exp);
        if(rows.some(x => x.exp <= new Date())) cleanupExpired().then(() => {}).catch(() => {});
        const now = new Date();
        box.innerHTML = `<p><b>Mijn deellinks</b></p>` + (rows.length ? `<ul class="shares">${rows.map((x, i) => `<li><span><b>${esc(x.label)}</b><br><span class="m">${x.exp > now ? "geldig tot " + esc(dfmt.format(x.exp)) : "verlopen"}</span></span><span class="btns">${x.sk && x.exp > now ? `<button class="b b2" data-copy="${i}">Link</button>` : ""}<button class="b b2" data-del="${i}">Intrekken</button></span></li>`).join("")}</ul>` : `<p class="m">Je hebt geen actieve deellinks.</p>`) +
          `<div class="btns"><button class="b" id="sh-new">Nieuwe deellink</button><button class="b b2" id="share-close">Sluiten</button></div>`;
        $("sh-new").onclick = chooser;
        $("share-close").onclick = close;
        box.querySelectorAll("[data-copy]").forEach(b => b.onclick = () => { const x = rows[+b.dataset.copy]; showLink(location.origin + location.pathname + "#s=" + x.id + "." + x.sk, x.exp, x.label, false); });
        box.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
          if(b.dataset.sure !== "1"){ b.dataset.sure = "1"; b.textContent = "Zeker?"; return; }
          const x = rows[+b.dataset.del]; b.disabled = true; b.textContent = "Bezig…";
          try{
            for(const n of [x.id + ".json", x.id + ".enc"]) if(sha[n]){
              const d = await gh("/" + n, { method:"DELETE", body:JSON.stringify({ message:"Deellink ingetrokken", sha:sha[n] }) });
              if(!d.ok) throw new Error(d.status);
            }
            manage();
          }catch(e){ b.textContent = "Mislukt"; }
        });
      }catch(e){
        box.innerHTML = "<p>Ophalen van je deellinks is mislukt. Controleer je internetverbinding.</p>";
      }
    }

    $("share-make").onclick = chooser;
  }

  $("relock").addEventListener("click", () => { store.del(); tok.del(); location.reload(); });
  $("lock-form").addEventListener("submit", e => {
    e.preventDefault(); $("pw-go").disabled = true; $("lock-err").textContent = "";
    withPassword($("pw").value, $("remember").checked).catch(() => fail("Openen mislukt. Probeer het opnieuw.", true));
  });

  if(!window.crypto || !crypto.subtle || !window.DecompressionStream) return fail("Deze browser is te oud om de kaart te openen.");
  const m = location.hash.match(/^#s=([\w-]+)\.([\w-]+)$/);
  if(m){ withShare(m[1], m[2]).catch(() => fail("Openen mislukt. Probeer het opnieuw.")); return; }
  const saved = store.get();
  if(saved){
    const dk = Uint8Array.from(atob(saved), c => c.charCodeAt(0));
    open(dk, "data.enc", "own").then(() => owner(dk)).catch(() => { store.del(); $("lock-err").textContent = ""; });
  }
})();
