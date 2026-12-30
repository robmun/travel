"use strict";
// Travelmap Robert: de app. Wordt pas geladen nadat de data is ontsleuteld en ingelezen (zie lock.js).
// punt: [lat, lon, aantal, {jaar:aantal}, eersteJaar, laatsteJaar, map, eersteDatum, laatsteDatum, landcode]
const $ = id => document.getElementById(id);
const nf = new Intl.NumberFormat("nl-NL");
let dn = null; try{ dn = new Intl.DisplayNames(["nl"], { type:"region" }); }catch(e){}
const countryName = (code, fallback) => { try{ return (code && code.length === 2 && dn) ? dn.of(code) : fallback; }catch(e){ return fallback; } };
const enNames = Object.fromEntries(DATA.countries.map(c => [c[0], c[1]]));
const df = new Intl.DateTimeFormat("nl-NL", { day:"numeric", month:"long", year:"numeric" });
const fmtD = s => { if(!s) return ""; const d = new Date(s + "T12:00:00"); return isNaN(d) ? s : df.format(d); };
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

const map = L.map("map", { worldCopyJump:true, preferCanvas:true, minZoom:2, maxZoom:19, zoomSnap:.1, zoomDelta:.5, wheelPxPerZoomLevel:180, wheelDebounceTime:30 }).setView([30, 10], 2);
map.attributionControl.setPrefix(false).addAttribution("Kaart: Natural Earth");
const renderer = L.canvas({ padding:.5 });

// landen
const visited = new Set(DATA.countries.map(c => c[0]));
for(const m of MANUAL) if(!enNames[m[1]]) enNames[m[1]] = m[2];
const manualShown = m => activeTrip ? activeTrip.manual.includes(m) : (source === "all" || source === "M") && (!active || active.has(m[3]));
const feats = topojson.feature(WORLD, WORLD.objects.countries).features;
// landen over de datumgrens (Rusland, Fiji) aan één kant tekenen, anders trekt Leaflet strepen over de kaart
function fixRing(r){
  let w = false, e = false;
  for(const c of r){ if(c[0] < -170) w = true; if(c[0] > 170) e = true; }
  if(w && e) for(const c of r) if(c[0] < 0) c[0] += 360;
}
for(const f of feats){
  const g = f.geometry; if(!g) continue;
  const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  polys.forEach(poly => poly.forEach(fixRing));
  // eilanden net over de datumgrens (Chatham, Aleuten) naar dezelfde kant schuiven als de rest van het land
  const all = polys.flat(2);
  if(all.some(c => c[0] > 170) && all.some(c => c[0] < -170))
    polys.forEach(poly => { if(poly[0].every(c => c[0] < -160)) poly.forEach(r => r.forEach(c => c[0] += 360)); });
}
const visitedNames = new Set([...DATA.countries.map(c => c[1]), ...MANUAL.map(m => m[2])]);
map.createPane("land").style.zIndex = 300;
const landRenderer = L.svg({ padding:.5, pane:"land" });
const landLayer = L.geoJSON(feats, { renderer:landRenderer, interactive:false, style: f => landStyle(f) }).addTo(map);
function landStyle(f){
  const v = visitedNames.has(f.properties.name);
  return { fillColor: v ? css("--land-visited") : css("--land"), fillOpacity:1, color: css("--border"), weight:.6 };
}

// ondergrond: eenvoudige kaart (zit in de pagina), of kaartbeelden van internet
const attrOSM = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>';
const tiles = {
  light: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}", { maxZoom:19, attribution:"Kaart &copy; Esri, HERE, Garmin, &copy; OpenStreetMap" }),
  dark:  L.layerGroup([L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", { maxZoom:19, maxNativeZoom:16, attribution:"Kaart &copy; Esri" }), L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", { maxZoom:19, maxNativeZoom:16, pane:"labels" })]),
  sat:   L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom:19, attribution:"Beelden &copy; Esri" }),
  satLabels: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", { maxZoom:19, pane:"labels" })
};
let base = "simple", tilesWork = null;
// ---------- instellingen (altijd terug te zetten) ----------
const SET_KEY = "tm-settings", SET_DEFAULT = { mapStyle:"ofm", nlPhoto:true, weather:true }, SET_OLD = { mapStyle:"esri", nlPhoto:false, weather:false };
let SET = { ...SET_DEFAULT };
try{ Object.assign(SET, JSON.parse(localStorage.getItem(SET_KEY) || "{}")); }catch(e){}
const saveSet = () => { try{ localStorage.setItem(SET_KEY, JSON.stringify(SET)); }catch(e){} };
// luchtfoto's van Nederland (Beeldmateriaal Nederland via PDOK), alleen binnen Nederland
const nlPhoto = L.tileLayer("https://service.pdok.nl/hwh/luchtfotorgb/wmts/v1_0/Actueel_orthoHR/EPSG:3857/{z}/{x}/{y}.jpeg", {
  minZoom:8, maxZoom:19, maxNativeZoom:19, bounds:[[50.70, 3.20], [53.70, 7.25]], attribution:"Luchtfoto &copy; Beeldmateriaal Nederland via PDOK (CC BY 4.0)"
});
// OpenFreeMap (vectorkaart via MapLibre), pas geladen als hij nodig is
let ofmLayer = null, ofmTheme = null, ofmLoading = null, ofmFailed = false;
const loadScript = src => new Promise((ok, no) => { const e = document.createElement("script"); e.src = src; e.onload = ok; e.onerror = no; document.head.appendChild(e); });
function loadOfm(){
  if(ofmLoading) return ofmLoading;
  const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "lib/maplibre-gl-4.7.1.css"; document.head.appendChild(css);
  return (ofmLoading = loadScript("lib/maplibre-gl-4.7.1-csp.js").then(() => { maplibregl.setWorkerUrl("lib/maplibre-gl-4.7.1-csp-worker.js"); return loadScript("lib/leaflet-maplibre-gl-0.0.22.js"); }));
}
function ofmFallback(){
  if(ofmFailed) return; ofmFailed = true;
  $("base-note").textContent = "OpenFreeMap is nu niet bereikbaar; de klassieke kaart wordt getoond.";
  $("base-note").hidden = false;
  if(base === "map") setBase("map");
}
function showOfm(){
  const theme = isDark() ? "dark" : "liberty";
  if(ofmLayer && ofmTheme === theme){ ofmLayer.addTo(map); return; }
  loadOfm().then(() => {
    if(base !== "map" || SET.mapStyle !== "ofm" || ofmFailed) return;
    if(ofmLayer) map.removeLayer(ofmLayer);
    ofmTheme = theme;
    ofmLayer = L.maplibreGL({ style:"lib/ofm-" + theme + ".json", attribution:'Kaart: <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> &copy; OpenMapTiles &copy; OpenStreetMap' });
    ofmLayer.addTo(map);
    let ok = false;
    const gl = ofmLayer.getMaplibreMap();
    gl.on("data", e => { if(e.dataType === "source" && e.isSourceLoaded) ok = true; });
    gl.on("error", () => { if(!ok) ofmFallback(); });
    setTimeout(() => { if(!ok && base === "map" && SET.mapStyle === "ofm") ofmFallback(); }, 12000);
  }).catch(ofmFallback);
}
function isDark(){ const t = document.documentElement.getAttribute("data-theme"); return t ? t === "dark" : matchMedia("(prefers-color-scheme: dark)").matches; }
// per bron bijhouden of de kaartstukjes laden; pas bij aanhoudende fouten (en nul geslaagde stukjes)
// terugvallen, en alleen voor die bron. Opnieuw kiezen = opnieuw proberen.
const tileHealth = { esri:{ ok:0, err:0 }, sat:{ ok:0, err:0 } };
const tileKind = { light:"esri", dark:"esri", sat:"sat", satLabels:"sat" };
function tilesFailed(kind){
  const h = tileHealth[kind];
  if(h.ok || ++h.err < 8) return;
  h.err = -1e9; // één melding per poging
  const note = $("base-note");
  if(kind === "sat" && base === "sat"){
    note.textContent = "Satellietbeelden laden nu niet. Je ziet de kaart; kies later opnieuw Satelliet om het nog eens te proberen.";
    note.hidden = false; setBase("map");
  } else if(kind === "esri" && base === "map" && (SET.mapStyle === "esri" || ofmFailed)){
    note.textContent = "De kaartbeelden laden nu niet. Je ziet de eenvoudige kaart; kies later opnieuw Kaart om het nog eens te proberen.";
    note.hidden = false; setBase("simple");
  }
}
for(const [name, t] of Object.entries(tiles)){
  const kind = tileKind[name];
  (t.eachLayer ? t.getLayers() : [t]).forEach(l => { l.on("tileerror", () => tilesFailed(kind)); l.on("tileload", () => { tileHealth[kind].ok++; tilesWork = true; }); });
}
function setBase(b){
  // een nieuwe keuze is een nieuwe poging
  if(b === "sat") tileHealth.sat = { ok:0, err:0 };
  if(b === "map") tileHealth.esri = { ok:0, err:0 };
  base = b;
  Object.values(tiles).forEach(t => map.removeLayer(t));
  map.removeLayer(nlPhoto); if(ofmLayer) map.removeLayer(ofmLayer);
  if(b === "simple"){ if(!map.hasLayer(landLayer)) landLayer.addTo(map); }
  else {
    map.removeLayer(landLayer);
    if(b === "map"){ if(SET.mapStyle === "ofm" && !ofmFailed) showOfm(); else (isDark() ? tiles.dark : tiles.light).addTo(map); }
    else { tiles.sat.addTo(map); if(SET.nlPhoto) nlPhoto.addTo(map); tiles.satLabels.addTo(map); }
  }
  ["simple","map","sat"].forEach(k => $("b-" + k).setAttribute("aria-pressed", k === b));
  document.body.dataset.base = b;
  drawLabels();
}
["simple","map","sat"].forEach(k => $("b-" + k).onclick = () => setBase(k));
function syncSettings(){
  document.querySelectorAll("input[name=mstyle]").forEach(r => r.checked = r.value === SET.mapStyle);
  $("set-nl").checked = SET.nlPhoto; $("set-weather").checked = SET.weather;
}
document.querySelectorAll("input[name=mstyle]").forEach(r => r.onchange = () => { SET.mapStyle = r.value; ofmFailed = false; $("base-note").hidden = true; saveSet(); if(base === "map") setBase("map"); });
$("set-nl").onchange = e => { SET.nlPhoto = e.target.checked; saveSet(); if(base === "sat") setBase("sat"); };
$("set-weather").onchange = e => { SET.weather = e.target.checked; saveSet(); drawTrips(); };
$("set-reset").onclick = () => { SET = { ...SET_OLD }; saveSet(); syncSettings(); ofmFailed = false; setBase(base); drawTrips(); };
syncSettings();
function setMode(m){
  mode = m;
  $("v-pts").setAttribute("aria-pressed", m === "pts");
  $("v-heat").setAttribute("aria-pressed", m === "heat");
  draw();
}
$("v-pts").onclick = () => setMode("pts");
$("v-heat").onclick = () => setMode("heat");

// plaatsnamen en landnamen (zonder internet-kaarttegels: de namen zitten in de pagina)
map.createPane("labels").style.zIndex = 450;
map.getPane("labels").style.pointerEvents = "none";
const labelLayer = L.layerGroup([], { pane:"labels" }).addTo(map);
function drawLabels(){
  labelLayer.clearLayers();
  if(base !== "simple") return;
  const z = map.getZoom(), b = map.getBounds().pad(0.05), taken = [];
  const fits = (x, y, w, h) => {
    for(const r of taken) if(x < r[0] + r[2] && x + w > r[0] && y < r[1] + r[3] && y + h > r[1]) return false;
    taken.push([x, y, w, h]); return true;
  };
  const cands = [];
  // landnamen op lage zoom; kleinere landen pas bij verder inzoomen
  if(z <= 6){
    const minArea = z < 3 ? 60 : z < 4 ? 12 : z < 5 ? 2.5 : 0.4;
    for(const c of LABELS.countries) if(c[4] >= minArea) cands.push({ t:"country", la:c[0], lo:c[1], name:countryName(c[2], c[3]), pr:0 });
  }
  for(const c of LABELS.cities){
    if(c[3] - 1 > z || c[0] < -60) continue;
    cands.push({ t:"city", la:c[0], lo:c[1], name:c[2], cap:c[4], big:c[3] <= 3, pr:1 });
  }
  let n = 0;
  for(const c of cands){
    if(n > 260) break;
    if(!b.contains([c.la, c.lo])) continue;
    const pt = map.latLngToContainerPoint([c.la, c.lo]);
    const w = c.name.length * (c.t === "country" ? 8.2 : 6.6) + 10, h = 14;
    const x = c.t === "country" ? pt.x - w / 2 : pt.x - 3, y = pt.y - h / 2;
    if(!fits(x, y, w, h)) continue;
    const cls = c.t === "country" ? "lbl country" : "lbl city" + (c.cap ? " cap" : "") + (c.big ? " big" : "");
    const span = document.createElement("span"); span.className = cls; span.textContent = c.name;
    labelLayer.addLayer(L.marker([c.la, c.lo], { pane:"labels", interactive:false, keyboard:false,
      icon:L.divIcon({ className:"", html:span.outerHTML, iconSize:null, iconAnchor:c.t === "country" ? [0, 0] : [2, 7] }) }));
    n++;
  }
}
map.on("zoomend moveend", drawLabels);

// stippen
const dotLayer = L.layerGroup().addTo(map);
let active = null; // null = alle jaren, anders Set
const source = "all";
let activeTrip = null; // gekozen reis: alleen die stippen tonen
function countFor(p){
  if(activeTrip) return activeTrip.pts.has(p) ? p[2] : 0;
  if(source === "M") return 0;
  const g = p[11] || {};
  const yearCount = y => source === "G" ? (g[y] || 0) : source === "E" ? (p[3][y] || 0) - (g[y] || 0) : (p[3][y] || 0);
  if(!active){
    if(source === "G") return p[10] || 0;
    if(source === "E") return p[2] - (p[10] || 0);
    return p[2];
  }
  let n = 0; for(const y in p[3]) if(active.has(+y)) n += yearCount(y);
  return n;
}
function radius(n){ return Math.min(9, 2.6 + Math.log10(n) * 2); }
let mode = "pts", heat = null;
// ver ingezoomd: stippen als zachte vlekken van ~100 m (zo groot als de afronding van de locaties),
// zodat het raster van de data niet als losse puntjes opvalt
let softOn = null, softPts = [];
// eigen laag: zachte, doorschijnende vlekken die in elkaar overlopen
const SoftLayer = L.Layer.extend({
  onAdd(m){ this._c = L.DomUtil.create("canvas", "leaflet-zoom-hide soft-dots"); this._c.style.pointerEvents = "none"; this._c.style.opacity = ".5"; m.getPanes().overlayPane.prepend(this._c); m.on("moveend resize", this._draw, this); this._draw(); },
  onRemove(m){ this._c.remove(); m.off("moveend resize", this._draw, this); },
  _draw(){
    const m = this._map, sz = m.getSize(), c = this._c, dpr = Math.min(2, devicePixelRatio || 1);
    c.width = sz.x * dpr; c.height = sz.y * dpr; c.style.width = sz.x + "px"; c.style.height = sz.y + "px";
    L.DomUtil.setPosition(c, m.containerPointToLayerPoint([0, 0]));
    const x = c.getContext("2d"); x.scale(dpr, dpr); x.globalCompositeOperation = "lighter";
    const mpp = 156543.03 * Math.cos(m.getCenter().lat * Math.PI / 180) / Math.pow(2, m.getZoom());
    const b = m.getBounds().pad(.2);
    for(const [la, lo, n] of softPts){
      if(!b.contains([la, lo])) continue;
      const p = m.latLngToContainerPoint([la, lo]), r = (85 + 12 * Math.log10(n)) / mpp, a = Math.min(.75, .34 + .12 * Math.log10(n));
      const g = x.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(.55, `rgba(255,255,255,${a * .6})`); g.addColorStop(1, "rgba(255,255,255,0)");
      x.fillStyle = g; x.fillRect(p.x - r, p.y - r, r * 2, r * 2);
    }
    x.globalCompositeOperation = "source-in"; x.fillStyle = css("--dot"); x.fillRect(0, 0, sz.x, sz.y);
  }
});
const softLayer = new SoftLayer();
function softDots(){
  const z = map.getZoom(), soft = z >= 14.5 && mode === "pts";
  if(!soft && softOn === false) return;
  softOn = soft;
  const fill = css("--dot"), edge = css("--dot-edge"); softPts = [];
  const mpp = 156543.03 * Math.cos(map.getCenter().lat * Math.PI / 180) / Math.pow(2, z);
  dotLayer.eachLayer(m => {
    if(m._n == null) return;
    if(soft && m._fine){
      // nauwkeurige locaties: gewone, iets kleinere stippen
      m.setRadius(Math.max(3, radius(m._n) * .8)); m.setStyle({ weight:.8, color:edge, fillColor:fill, fillOpacity:.85 });
    } else if(soft){
      // afgeronde oude locaties: onzichtbaar maar klikbaar; de vlekken eronder laten zien waar je foto's maakte
      m.setRadius(Math.max(8, 45 / mpp)); m.setStyle({ weight:0, fillOpacity:0 });
      const ll = m.getLatLng(); softPts.push([ll.lat, ll.lng, m._n]);
    } else {
      m.setRadius(radius(m._n)); m.setStyle({ weight:.8, color:edge, fillColor:fill, fillOpacity:.85 });
    }
  });
  if(soft){ if(map.hasLayer(softLayer)) softLayer._draw(); else softLayer.addTo(map); }
  else if(map.hasLayer(softLayer)) map.removeLayer(softLayer);
}
map.on("zoomend", () => softDots());
function draw(){
  if(playing) stopPlay(false);
  dotLayer.clearLayers();
  if(heat){ map.removeLayer(heat); heat = null; }
  const heatPts = [];
  const fill = css("--dot"), edge = css("--dot-edge");
  let photos = 0, places = 0; const cc = new Map();
  for(const p of DATA.pts){
    const n = countFor(p); if(!n) continue;
    photos += n; places++;
    if(p[9]) cc.set(p[9], (cc.get(p[9]) || 0) + n);
    if(mode === "heat"){ heatPts.push([p[0], p[1], Math.min(1, 0.25 + Math.log10(n) / 2.5)]); continue; }
    const mk = L.circleMarker([p[0], p[1]], { renderer, radius:radius(n), color:edge, weight:.8, fillColor:fill, fillOpacity:.85, bubblingMouseEvents:false });
    mk._n = n; mk._lat = p[0]; mk._fine = (p[10] || 0) > 0; // nauwkeurig (Google Foto's) of afgerond (oud archief)
    mk.bindPopup(() => popup(p, n)).on("click", () => p[9] && selectCountry(p[9])).addTo(dotLayer);
  }
  for(const m of MANUAL){
    if(!manualShown(m)) continue;
    places++;
    if(!cc.has(m[1])) cc.set(m[1], 0);
    if(mode === "heat"){ heatPts.push([m[4], m[5], 0.4]); continue; }
    L.circleMarker([m[4], m[5]], { renderer, radius:4.5, color:css("--ink"), weight:1.5, fillColor:fill, fillOpacity:1, bubblingMouseEvents:false })
      .bindPopup(() => manualPopup(m)).on("click", () => selectCountry(m[1])).addTo(dotLayer);
  }
  if(mode === "heat" && window.L && L.heatLayer)
    heat = L.heatLayer(heatPts, { radius:18, blur:20, minOpacity:.35, maxZoom:10, max:1,
      gradient:{ .2:"#3b6fb6", .45:"#4fb3a3", .65:"#f0c040", .85:"#f0782d", 1:"#d7263d" } }).addTo(map);
  $("t-photos").textContent = nf.format(photos);
  $("t-places").textContent = nf.format(places);
  $("t-countries").textContent = nf.format(cc.size);
  drawCountries(cc);
  softDots();
  if(typeof drawTrips === "function") drawTrips();
  if(typeof drawRoute === "function") drawRoute();
}
function popup(p, n){
  const land = countryName(p[9], enNames[p[9]] || "");
  const period = p[7] && p[8] ? (p[7] === p[8] ? fmtD(p[7]) : `${fmtD(p[7])} – ${fmtD(p[8])}`) : "";
  const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
  const g = p[10] || 0, e = p[2] - g;
  const split = g && e ? `<div class="pop-f">${nf.format(e)} uit eigen archief, ${nf.format(g)} uit Google Foto's</div>`
    : g ? `<div class="pop-f">Uit Google Foto's</div>` : `<div class="pop-f">Map: ${esc(p[6])}</div>`;
  const place = DATA.places[p[12]] || "";
  const where = [place, land].filter(Boolean).join(", ");
  return `<div class="pop-n">${esc(where)}</div><div class="pop-m">${nf.format(n)} foto${n === 1 ? "" : "'s"}</div>` +
    (period ? `<div class="pop-m">${period}</div>` : "") + split +
    `<a href="https://www.google.com/maps?q=${p[0]},${p[1]}" target="_blank" rel="noopener">Bekijk in Google Maps</a>` +
    (VIEW === "own" && place ? `<a class="pop-g" href="${gPhotos(place + (p[4] === p[5] ? " " + p[4] : ""))}" target="_blank" rel="noopener">Foto's in Google Foto's</a>` : "");
}

function manualPopup(m){
  const land = countryName(m[1], m[2]);
  return `<div class="pop-n">${m[0]} · ${land}</div>` +
    `<div class="pop-m">${m[3] ? m[3] : "Jaar onbekend"}</div>` +
    `<div class="pop-f">Zelf toegevoegd, geen foto's met locatie${m[6] ? ". De plek is bij benadering." : "."}</div>` +
    `<a href="https://www.google.com/maps?q=${m[4]},${m[5]}" target="_blank" rel="noopener">Bekijk in Google Maps</a>`;
}

// landenlijst
let showAll = false;
function drawCountries(cc){
  const list = [...cc.entries()].map(([c, n]) => [c, countryName(c, enNames[c] || c), n]).sort((a, b) => b[2] - a[2] || a[1].localeCompare(b[1], "nl"));
  const ul = $("countries"); ul.innerHTML = "";
  (showAll ? list : list.slice(0, 10)).forEach(([c, name, n]) => {
    const li = document.createElement("li"), b = document.createElement("button");
    b.innerHTML = `<span></span><span class="n">${n ? nf.format(n) : "zonder foto's"}</span>`;
    b.firstChild.textContent = name;
    b.title = "Zoom naar " + name;
    b.dataset.code = c;
    if(c === selCountry) b.classList.add("sel");
    b.onclick = () => { zoomTo(c); selectCountry(c); };
    li.appendChild(b); ul.appendChild(li);
  });
  $("more").hidden = list.length <= 10;
  $("more").textContent = showAll ? "Toon minder" : `Toon alle ${list.length} landen`;
}
$("more").onclick = () => { showAll = !showAll; draw(); };
function zoomTo(code){
  const ll = DATA.pts.filter(p => p[9] === code && countFor(p)).map(p => [p[0], p[1]])
    .concat(MANUAL.filter(m => m[1] === code && manualShown(m)).map(m => [m[4], m[5]]));
  if(!ll.length) return;
  map.fitBounds(L.latLngBounds(ll), { padding:[40,40], maxZoom:11 });
  if(window.matchMedia("(max-width:760px)").matches) $("map").scrollIntoView({ behavior:"smooth" });
}

// jaren
const yearTotals = {};
for(const p of DATA.pts) for(const y in p[3]) yearTotals[y] = (yearTotals[y] || 0) + p[3][y];
const years = [...new Set([...Object.keys(yearTotals).map(Number), ...MANUAL.map(m => m[3])])].filter(y => y > 0).sort((a, b) => a - b);
const yb = $("years");
years.forEach(y => {
  const b = document.createElement("button");
  b.textContent = y; b.title = yearTotals[y] ? nf.format(yearTotals[y]) + " foto's" : "Zelf toegevoegde reis";
  b.setAttribute("aria-pressed", "false");
  b.onclick = () => {
    if(!active) active = new Set();
    active.has(y) ? active.delete(y) : active.add(y);
    activeTrip = null;
    if(!active.size) active = null;
    syncYears(); draw();
  };
  yb.appendChild(b);
});
function syncYears(){ [...yb.children].forEach(b => b.setAttribute("aria-pressed", !!(active && active.has(+b.textContent)))); }
$("y-all").onclick = () => { active = null; syncYears(); draw(); };
$("fit").onclick = () => { map.setView([30, 10], 2); activeTrip = null; selectCountry(null); draw(); };

// gekozen land: jaartallen kleuren waarin je er was
let selCountry = null;
const codeByName = {};
for(const c of LABELS.countries) codeByName[c[3]] = c[2];
for(const c in enNames) codeByName[enNames[c]] = c;
function yearsIn(code){
  const s = new Set();
  for(const p of DATA.pts) if(p[9] === code) for(const y in p[3]) if(p[3][y]) s.add(+y);
  for(const m of MANUAL) if(m[1] === code && m[3]) s.add(m[3]);
  return s;
}
function selectCountry(code, nameFallback){
  selCountry = code;
  const box = $("picked");
  showAllPlaces = false;
  if(!code && !nameFallback){
    yb.classList.remove("picked");
    [...yb.children].forEach(b => b.classList.remove("been"));
    $("picked-wrap").hidden = true;
  } else {
    const ys = code ? yearsIn(code) : new Set();
    yb.classList.add("picked");
    [...yb.children].forEach(b => b.classList.toggle("been", ys.has(+b.textContent)));
    const name = code ? countryName(code, enNames[code] || nameFallback || code) : nameFallback;
    const list = [...ys].sort((a, b) => a - b);
    const unknown = code && MANUAL.some(m => m[1] === code && !m[3]);
    const txt = list.length ? list.join(", ") + (unknown ? " (en een keer onbekend)" : "")
      : unknown ? "jaar onbekend" : "nog niet geweest";
    box.innerHTML = `<span><b></b> <span class="m"></span></span><button class="link" id="picked-x">Wis keuze</button>`;
    box.querySelector("b").textContent = name;
    box.querySelector(".m").textContent = "· " + txt;
    $("picked-x").onclick = () => selectCountry(null);
    $("picked-wrap").hidden = false;
  }
  drawPlaces();
  drawTrips();
  drawRoute();
  [...$("countries").querySelectorAll("button")].forEach(b => b.classList.toggle("sel", b.dataset.code === selCountry));
}
// plaatsen in het gekozen land
let showAllPlaces = false;
function drawPlaces(){
  const ul = $("places"), more = $("places-more");
  ul.innerHTML = ""; more.hidden = true;
  if(!selCountry) return;
  const agg = new Map();
  for(const p of DATA.pts){
    if(p[9] !== selCountry) continue;
    const name = DATA.places[p[12]] || "Onbekend";
    let a = agg.get(name); if(!a){ a = { name, n:0, ys:new Set(), pts:[] }; agg.set(name, a); }
    a.n += p[2]; a.pts.push([p[0], p[1]]);
    for(const y in p[3]) if(p[3][y]) a.ys.add(+y);
  }
  for(const m of MANUAL){
    if(m[1] !== selCountry) continue;
    let a = agg.get(m[0]); if(!a){ a = { name:m[0], n:0, ys:new Set(), pts:[] }; agg.set(m[0], a); }
    a.pts.push([m[4], m[5]]); if(m[3]) a.ys.add(m[3]);
  }
  const list = [...agg.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, "nl"));
  (showAllPlaces ? list : list.slice(0, 8)).forEach(a => {
    const li = document.createElement("li"), b = document.createElement("button");
    b.innerHTML = `<span></span><span class="y"></span>`;
    b.firstChild.textContent = a.name;
    const ys = [...a.ys].sort((x, y) => x - y);
    b.lastChild.textContent = ys.length > 3 ? `${ys[0]}–${ys[ys.length - 1]}` : ys.join(", ");
    b.title = (a.n ? nf.format(a.n) + " foto's" : "Zelf toegevoegd") + " · zoom naar " + a.name;
    b.onclick = () => { map.fitBounds(L.latLngBounds(a.pts), { padding:[40,40], maxZoom:13 }); if(window.matchMedia("(max-width:760px)").matches) $("map").scrollIntoView({ behavior:"smooth" }); };
    li.appendChild(b); ul.appendChild(li);
  });
  if(list.length > 8){
    more.hidden = false;
    more.textContent = showAllPlaces ? "Toon minder plaatsen" : `Toon alle ${list.length} plaatsen`;
    more.onclick = () => { showAllPlaces = !showAllPlaces; drawPlaces(); };
  }
}

// reizen: buitenlandse fotodagen die dicht bij elkaar liggen, samen één reis
const dShort = new Intl.DateTimeFormat("nl-NL", { day:"numeric", month:"short" });
const dShortY = new Intl.DateTimeFormat("nl-NL", { day:"numeric", month:"short", year:"numeric" });
const D = s => new Date(s + "T12:00:00");
const TRIP_LIST = TRIPS.map((t, idx) => ({ idx, s:t[0], e:t[1], n:t[2], cc:t[3], pts:new Set(t[4].map(i => DATA.pts[i])), manual:[] }));
const VIEW = window.TM_VIEW || "own";
const gPhotos = q => `https://photos.google.com/search/${encodeURIComponent(q)}`;
for(const m of MANUAL){
  if(!m[3]) continue;
  const hit = TRIP_LIST.find(t => t.s && t.cc.some(c => c[0] === m[1]) && (+t.s.slice(0,4) === m[3] || +t.e.slice(0,4) === m[3]));
  if(hit){ hit.manual.push(m); continue; }
  let own = TRIP_LIST.find(t => !t.s && t.year === m[3] && t.cc[0][0] === m[1]);
  if(!own){ own = { s:null, e:null, year:m[3], n:0, cc:[[m[1], 0]], pts:new Set(), manual:[] }; TRIP_LIST.push(own); }
  own.manual.push(m);
}
for(const t of TRIP_LIST){
  t.years = t.s ? new Set([+t.s.slice(0,4), +t.e.slice(0,4)]) : new Set([t.year]);
  t.sortKey = t.s || `${t.year}-07-01`;
  // hoofdlanden: minstens 10% van de foto's, overstappen tellen niet mee
  const main = t.n ? t.cc.filter(c => c[1] >= Math.max(10, t.n * .1)).slice(0, 3) : t.cc;
  t.main = (main.length ? main : t.cc.slice(0, 1)).map(c => c[0]);
  t.title = t.main.map(c => countryName(c, enNames[c] || c)).join(", ").replace(/, ([^,]*)$/, " en $1");
  const agg = new Map();
  for(const p of t.pts){ if(!t.main.includes(p[9])) continue; const nm = DATA.places[p[12]]; if(nm && !nm.startsWith("bij ")) agg.set(nm, (agg.get(nm) || 0) + p[2]); }
  for(const m of t.manual) agg.set(m[0], (agg.get(m[0]) || 0) + 1);
  t.places = [...agg.entries()].sort((a, b) => b[1] - a[1]).map(a => a[0]);
  if(t.s){
    const s = D(t.s), e = D(t.e), days = Math.round((e - s) / 864e5) + 1;
    const sy = s.getFullYear(), ey = e.getFullYear();
    t.when = t.s === t.e ? dShortY.format(s) : sy === ey ? `${dShort.format(s)} – ${dShortY.format(e)}` : `${dShortY.format(s)} – ${dShortY.format(e)}`;
    t.days = days;
  } else t.when = String(t.year);
  t.short = !t.manual.length && t.n < 20;
}
TRIP_LIST.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
// ---------- weer per reisdag (vooraf opgehaald bij Open-Meteo, zit versleuteld in de data) ----------
const WX = typeof WEATHER !== "undefined" ? WEATHER : {};
const wxIcon = c => c == null ? "" : c === 0 ? "☀️" : c <= 2 ? "🌤️" : c === 3 ? "☁️" : c <= 48 ? "🌫️" : c <= 57 ? "🌦️" : c <= 67 ? "🌧️" : c <= 77 ? "🌨️" : c <= 82 ? "🌦️" : c <= 86 ? "🌨️" : "⛈️";
const wxText = c => c == null ? "" : c === 0 ? "zonnig" : c <= 2 ? "licht bewolkt" : c === 3 ? "bewolkt" : c <= 48 ? "mist" : c <= 57 ? "motregen" : c <= 67 ? "regen" : c <= 77 ? "sneeuw" : c <= 82 ? "buien" : c <= 86 ? "sneeuwbuien" : "onweer";
// regen/onweer-icoon alleen bij echte neerslag (vanaf 1 mm); anders licht bewolkt
const dayIcon = x => x[1] >= 51 && x[4] < 1 ? "🌤️" : wxIcon(x[1]);
const wxDays = t => (SET.weather && t.s && WX[t.s + "|" + t.e]) || null;
function wxDay(t, day){ const w = wxDays(t); if(!w) return null; return w.find(x => x[0] === day) || null; }
function wxSummary(t){
  const w = wxDays(t); if(!w || !w.length) return "";
  const tmax = Math.round(w.reduce((a, x) => a + x[2], 0) / w.length);
  const rain = w.filter(x => x[4] >= 1).length;
  const cnt = {}; for(const x of w){ const k = dayIcon(x); cnt[k] = (cnt[k] || 0) + 1; }
  const icon = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0];
  return `${icon} gem. ${tmax}°` + (w.length > 1 ? (rain ? ` · ${rain} ${rain === 1 ? "regendag" : "regendagen"}` : " · droog") : (w[0][4] >= 1 ? ` · ${Math.round(w[0][4])} mm` : ""));
}
let showAllTrips = false, showShort = false;
function tripVisible(t){
  if(selCountry && !t.cc.some(c => c[0] === selCountry)) return false;
  if(active && ![...t.years].some(y => active.has(y))) return false;
  return true;
}
function drawTrips(){
  const ul = $("trips"); ul.innerHTML = "";
  const pool = TRIP_LIST.filter(tripVisible);
  const list = showShort || selCountry ? pool : pool.filter(t => !t.short);
  const nShort = pool.filter(t => t.short).length;
  // standaard alleen de reizen van de laatste 12 maanden; bij een gekozen land of jaar alles wat past
  const since = new Date(); since.setFullYear(since.getFullYear() - 1);
  const cut = since.toISOString().slice(0, 10);
  const filtered = !!(selCountry || active);
  const recent = list.filter(t => t.e && t.e >= cut);
  const shown = showAllTrips || filtered ? list : recent;
  shown.forEach(t => {
    const li = document.createElement("li"), b = document.createElement("button");
    b.innerHTML = `<span class="t"></span><span class="d"></span><span class="p"></span>`;
    b.querySelector(".t").textContent = t.title;
    const showCol = t.s && ((selCountry && !activeTrip) || t === activeTrip) && mode === "pts";
    if(showCol){ const sw = document.createElement("span"); sw.className = "sw"; sw.style.background = tripColor(t); b.querySelector(".t").prepend(sw); }
    const bits = [t.when];
    if(t.days > 1) bits.push(`${t.days} dagen`);
    if(t.n) bits.push(`${nf.format(t.n)} foto${t.n === 1 ? "" : "'s"}`); else bits.push("zelf toegevoegd");
    b.querySelector(".d").textContent = bits.join(" · ");
    b.querySelector(".p").textContent = t.places.slice(0, 5).join(", ");
    const wx = wxSummary(t); if(wx){ const x = document.createElement("span"); x.className = "d wx"; x.textContent = wx; b.appendChild(x); }
    if(t === activeTrip) b.classList.add("sel");
    b.onclick = () => selectTrip(t === activeTrip ? null : t);
    li.appendChild(b); ul.appendChild(li);
  });
  if(list.length && !shown.length){
    const li = document.createElement("li"); li.className = "empty";
    li.textContent = "Geen reizen in de laatste 12 maanden.";
    ul.appendChild(li);
  }
  if(!list.length){
    const li = document.createElement("li"); li.className = "empty";
    li.textContent = selCountry === "NL" ? "Nederland telt niet als reis." : "Geen reizen bij deze keuze.";
    ul.appendChild(li);
  }
  const more = $("trips-more");
  more.hidden = filtered || list.length <= recent.length;
  more.textContent = showAllTrips ? "Alleen laatste 12 maanden" : `Toon alle ${list.length} reizen`;
  const sh = $("trips-short");
  sh.hidden = !!selCountry || !nShort || !(showAllTrips || filtered);
  sh.textContent = showShort ? "Verberg korte uitstapjes" : `Ook ${nShort} korte uitstapjes`;
  const on = $("trip-on");
  if(activeTrip){
    on.hidden = false;
    const canPlay = activeTrip.s && mode === "pts" && tripStops(activeTrip).length > 1;
    const gq = activeTrip.title + " " + (activeTrip.s ? activeTrip.s.slice(0, 4) : activeTrip.year);
    on.innerHTML = `<span>Je ziet alleen: <b></b></span><span class="acts">${canPlay ? '<button class="link" id="trip-play">▶ Speel reis af</button>' : ""}${VIEW === "own" ? `<a class="link" href="${gPhotos(gq)}" target="_blank" rel="noopener">Google Foto's</a>` : ""}<button class="link" id="trip-x">Toon alles</button></span>`;
    on.querySelector("b").textContent = `${activeTrip.title}, ${activeTrip.when}`;
    { const wx = wxSummary(activeTrip); if(wx){ const x = document.createElement("span"); x.className = "wx"; x.textContent = wx; on.querySelector("span").appendChild(document.createTextNode(" ")); on.querySelector("span").appendChild(x); } }
    $("trip-x").onclick = () => selectTrip(null);
    if(canPlay) $("trip-play").onclick = () => playTrip(activeTrip);
  } else on.hidden = true;
}
$("trips-more").onclick = () => { showAllTrips = !showAllTrips; drawTrips(); };
$("trips-short").onclick = () => { showShort = !showShort; drawTrips(); };
function selectTrip(t){
  activeTrip = t;
  draw();
  if(!t) return;
  const ll = [...t.pts].filter(p => t.main.includes(p[9])).map(p => [p[0], p[1]]).concat(t.manual.map(m => [m[4], m[5]]));
  if(ll.length) map.fitBounds(L.latLngBounds(ll), { padding:[40,40], maxZoom:11 });
  if(window.matchMedia("(max-width:760px)").matches) $("map").scrollIntoView({ behavior:"smooth" });
}

// route van de gekozen reis: plaatsen in de volgorde waarin je er was
map.createPane("route").style.zIndex = 390;
map.getPane("route").style.pointerEvents = "none";
const routeLayer = L.layerGroup().addTo(map), routeNums = L.layerGroup().addTo(map);
const addDays = (s, n) => { const d = D(s); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
function tripStops(t){
  if(t._stops) return t._stops;
  const lo = addDays(t.s, -2), hi = addDays(t.e, 2), groups = new Map();
  for(const p of t.pts){
    const day = p[7] >= lo && p[7] <= hi ? p[7] : p[8] >= lo && p[8] <= hi ? p[8] : null;
    if(!day || !t.main.includes(p[9])) continue; // overstappen in andere landen niet in de route
    const name = DATA.places[p[12]] || "?", k = day + "|" + name;
    let a = groups.get(k); if(!a){ a = { day, name, la:0, lo:0, w:0 }; groups.set(k, a); }
    a.la += p[0] * p[2]; a.lo += p[1] * p[2]; a.w += p[2];
  }
  const byDay = new Map();
  for(const a of groups.values()){ a.la /= a.w; a.lo /= a.w; if(!byDay.has(a.day)) byDay.set(a.day, []); byDay.get(a.day).push(a); }
  const dist = (a, b) => { const c = Math.cos((a.la + b.la) / 2 * Math.PI / 180); return (a.la - b.la) ** 2 + ((a.lo - b.lo) * c) ** 2; };
  const km = (a, b) => 111.2 * Math.sqrt(dist(a, b));
  const seq = []; let last = null;
  for(const day of [...byDay.keys()].sort()){
    // binnen één dag weten we de volgorde niet: steeds naar de dichtstbijzijnde plaats
    const items = byDay.get(day);
    while(items.length){
      let k = 0;
      if(last) items.forEach((it, i) => { if(dist(last, it) < dist(last, items[k])) k = i; });
      else items.forEach((it, i) => { if(it.w > items[k].w) k = i; });
      const it = items.splice(k, 1)[0];
      if(last && (last.name === it.name || km(last, it) < 15)){
        // samenvoegen: de plaats met de meeste foto's geeft de naam
        if(it.w > last.top){ last.name = it.name; last.top = it.w; }
        const w = last.w + it.w;
        last.la = (last.la * last.w + it.la * it.w) / w; last.lo = (last.lo * last.w + it.lo * it.w) / w; last.w = w;
        last.days.add(it.day); continue;
      }
      last = { name:it.name, la:it.la, lo:it.lo, w:it.w, top:it.w, day:it.day, days:new Set([it.day]) }; seq.push(last);
    }
  }
  return (t._stops = seq);
}
// kleuren voor routes; meerdere reizen in één land krijgen elk een eigen kleur
const ROUTE_COLORS = ["#1f6feb", "#f76707", "#2f9e44", "#ae3ec9", "#e03131", "#0c8599", "#f59f00", "#5f3dc4", "#c2255c", "#74b816"];
function routeTrips(){
  if(mode !== "pts" || playing) return [];
  if(selCountry && !activeTrip)
    return TRIP_LIST.filter(t => t.s && t.cc.some(c => c[0] === selCountry) && tripVisible(t)).map((t, i) => ({ t, col:ROUTE_COLORS[i % ROUTE_COLORS.length] }));
  if(activeTrip && activeTrip.s) return [{ t:activeTrip, col:tripColor(activeTrip) }];
  return [];
}
function tripColor(t){
  if(selCountry){
    const list = TRIP_LIST.filter(x => x.s && x.cc.some(c => c[0] === selCountry) && tripVisible(x));
    const i = list.indexOf(t); if(i >= 0) return ROUTE_COLORS[i % ROUTE_COLORS.length];
  }
  return ROUTE_COLORS[0];
}
function drawRoute(){
  routeLayer.clearLayers(); routeNums.clearLayers();
  for(const { t, col } of routeTrips()){
    const st = tripStops(t);
    if(st.length < 2) continue;
    const ll = st.map(s => [s.la, s.lo]);
    // witte rand eronder zodat de lijn ook op satelliet goed zichtbaar is
    L.polyline(ll, { pane:"route", color:"#fff", weight:7, opacity:.85, interactive:false, lineJoin:"round" }).addTo(routeLayer);
    L.polyline(ll, { pane:"route", color:col, weight:4, opacity:1, interactive:false, lineJoin:"round" }).addTo(routeLayer);
    st.forEach((s, i) => L.marker([s.la, s.lo], { pane:"route", interactive:false, keyboard:false,
      icon:L.divIcon({ className:"", iconSize:null, html:`<div class="rstop${i === 0 ? " first" : ""}" style="background:${i === 0 ? "#fff" : col};border-color:${i === 0 ? col : "#fff"}"></div>` }) }).addTo(routeLayer));
  }
  drawRouteNums();
}
function drawRouteNums(){
  routeNums.clearLayers();
  const taken = [];
  const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
  for(const { t, col } of routeTrips()){
    const st = tripStops(t);
    for(let i = 0; i < st.length - 1; i++){
      const a = map.latLngToContainerPoint([st[i].la, st[i].lo]), b = map.latLngToContainerPoint([st[i + 1].la, st[i + 1].lo]);
      if(a.distanceTo(b) < 30) continue; // te kort om een nummer te zetten; zoom verder in
      const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
      if(taken.some(r => Math.abs(r[0] - x) < 24 && Math.abs(r[1] - y) < 20)) continue;
      taken.push([x, y]);
      const when = dShort.format(D(st[i + 1].day));
      const tip = `${t.when}: ${i + 1}. ${st[i].name} → ${st[i + 1].name} (${when})`;
      L.marker(map.containerPointToLatLng([x, y]), { keyboard:false, interactive:true, bubblingMouseEvents:false,
        icon:L.divIcon({ className:"", iconSize:null, html:`<div class="rnum" style="border-color:${col};color:${col}" title="${esc(tip)}">${i + 1}</div>` }) }).addTo(routeNums);
    }
  }
}
map.on("zoomend", drawRouteNums);

// klik op de kaart: welk land ligt daar?
function inRing(x, y, r){
  let inside = false;
  for(let i = 0, j = r.length - 1; i < r.length; j = i++){
    const xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
    if((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function featureAt(lat, lng){
  lng = ((lng + 180) % 360 + 360) % 360 - 180;
  for(const f of feats){
    const g = f.geometry; if(!g) continue;
    const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
    for(const poly of polys)
      for(const x of [lng, lng + 360])
        if(inRing(x, lat, poly[0]) && !poly.slice(1).some(h => inRing(x, lat, h))) return f;
  }
  return null;
}
map.on("click", e => {
  const f = featureAt(e.latlng.lat, e.latlng.lng);
  if(!f) return;
  const name = f.properties.name, code = codeByName[name];
  selectCountry(code || null, code ? null : name);
});

(function(){
  const G = DATA.g; if(!G || !$("added")) return;
  const per = new Map();
  for(const p of DATA.pts){ if(!p[10]) continue; const c = p[9] || "?"; per.set(c, (per.get(c) || 0) + p[10]); }
  const rows = [...per.entries()].sort((a, b) => b[1] - a[1]);
  const isNew = c => !DATA.pts.some(p => p[9] === c && p[2] - (p[10] || 0) > 0);
  const box = $("added");
  box.innerHTML = `<div><b>Toegevoegd uit Google Foto's</b><br>Periode ${fmtD(G.from)} – ${fmtD(G.to)}</div>` +
    `<div class="m">${nf.format(G.added)} nieuwe foto's met locatie. ${nf.format(G.withLoc - G.added - (G.removed || 0))} stonden al op de kaart of waren dubbel; ${nf.format(G.noLoc)} hadden geen locatie${G.removed ? `; ${nf.format(G.removed)} zijn op jouw verzoek weggelaten` : ""}.</div>` +
    `<ul>${rows.map(([c, n]) => `<li><span>${countryName(c, enNames[c] || c)}</span><span class="m">${isNew(c) ? "niet in eigen archief" : ""}</span><span class="m">${nf.format(n)}</span></li>`).join("")}</ul>`;
})();

// ---------- zoeken op plaats of land ----------
const norm = s => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const escH = s => String(s).replace(/[&<>"]/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[c]));
const SEARCH = (() => {
  const tripsOf = new Map();
  for(const t of TRIP_LIST) for(const p of t.pts){ if(!tripsOf.has(p)) tripsOf.set(p, new Set()); tripsOf.get(p).add(t); }
  const m = new Map();
  const get = (name, cc) => { const k = name + "|" + cc; let a = m.get(k); if(!a){ a = { name, cc, n:0, first:null, last:null, ys:new Set(), ll:[], trips:new Set() }; m.set(k, a); } return a; };
  for(const p of DATA.pts){
    let name = DATA.places[p[12]]; if(!name) continue;
    if(name.startsWith("bij ")) name = name.slice(4);
    const a = get(name, p[9]);
    a.n += p[2]; a.ll.push([p[0], p[1]]);
    if(p[7] && (!a.first || p[7] < a.first)) a.first = p[7];
    if(p[8] && (!a.last || p[8] > a.last)) a.last = p[8];
    for(const y in p[3]) if(p[3][y]) a.ys.add(+y);
    for(const t of tripsOf.get(p) || []) a.trips.add(t);
  }
  for(const t of TRIP_LIST) for(const mm of t.manual) get(mm[0], mm[1]).trips.add(t);
  for(const mm of MANUAL){ const a = get(mm[0], mm[1]); a.ll.push([mm[4], mm[5]]); if(mm[3]) a.ys.add(mm[3]); }
  const places = [...m.values()]; places.forEach(a => { a.key = norm(a.name); a.land = countryName(a.cc, enNames[a.cc] || a.cc || ""); });
  const codes = new Set([...DATA.pts.map(p => p[9]), ...MANUAL.map(mm => mm[1])].filter(Boolean));
  const countries = [...codes].map(c => ({ code:c, name:countryName(c, enNames[c] || c) })).map(c => (c.key = norm(c.name), c));
  return { places, countries };
})();
function runSearch(){
  const q = norm($("q").value), ul = $("results");
  ul.innerHTML = "";
  if(q.length < 2) return;
  const score = k => k === q ? 0 : k.startsWith(q) ? 1 : k.split(/[\s\-']/).some(w => w.startsWith(q)) ? 2 : k.includes(q) ? 3 : 9;
  const cs = SEARCH.countries.map(c => [score(c.key), c]).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0]).slice(0, 3);
  const ps = SEARCH.places.map(a => [score(a.key), a]).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0] || b[1].n - a[1].n).slice(0, 8 - cs.length);
  if(!cs.length && !ps.length){ ul.innerHTML = `<li class="empty">Niets gevonden voor “${escH($("q").value.trim())}”.</li>`; return; }
  const toMap = () => { if(window.matchMedia("(max-width:760px)").matches) $("map").scrollIntoView({ behavior:"smooth" }); };
  for(const [, c] of cs){
    const li = document.createElement("li");
    const ys = [...yearsIn(c.code)].sort((a, b) => a - b);
    const nTrips = TRIP_LIST.filter(t => t.cc.some(x => x[0] === c.code)).length;
    li.innerHTML = `<button class="go">${escH(c.name)} <span class="k">· land</span></button><span class="d">${ys.length ? (ys.length > 4 ? `${ys[0]}–${ys[ys.length - 1]}, ${ys.length} verschillende jaren` : ys.join(", ")) : "jaar onbekend"}${nTrips ? ` · ${nTrips} ${nTrips === 1 ? "reis" : "reizen"}` : ""}</span>`;
    li.querySelector(".go").onclick = () => { activeTrip = null; zoomTo(c.code); selectCountry(c.code); draw(); toMap(); };
    ul.appendChild(li);
  }
  for(const [, a] of ps){
    const li = document.createElement("li");
    const ys = [...a.ys].sort((x, y) => x - y);
    const when = a.first && a.first === a.last ? fmtD(a.first) : ys.length > 4 ? `${ys[0]}–${ys[ys.length - 1]}` : ys.join(", ");
    const bits = [when || "jaar onbekend", a.n ? `${nf.format(a.n)} foto${a.n === 1 ? "" : "'s"}` : "zelf toegevoegd"];
    const trips = [...a.trips].sort((x, y) => y.sortKey.localeCompare(x.sortKey));
    li.innerHTML = `<button class="go">${escH(a.name)} <span class="k">· ${escH(a.land)}</span></button><span class="d">${escH(bits.join(" · "))}</span>` +
      (trips.length ? `<span class="tr">${trips.slice(0, 6).map((t, i) => `<button class="link" data-t="${i}">${escH(t.title === a.land ? t.when : t.title + ", " + t.when)}</button>`).join("")}${trips.length > 6 ? `<span class="d">en nog ${trips.length - 6}</span>` : ""}</span>` : "");
    li.querySelector(".go").onclick = () => { map.fitBounds(L.latLngBounds(a.ll), { padding:[40, 40], maxZoom:12 }); toMap(); };
    li.querySelectorAll("[data-t]").forEach(b => b.onclick = () => selectTrip(trips[+b.dataset.t]));
    ul.appendChild(li);
  }
}
$("q").addEventListener("input", () => { $("q-x").hidden = !$("q").value; runSearch(); });
$("q-x").onclick = () => { $("q").value = ""; $("q-x").hidden = true; runSearch(); $("q").focus(); };
$("q").addEventListener("keydown", e => { if(e.key === "Enter"){ const b = $("results").querySelector(".go"); if(b){ b.click(); $("q").blur(); } } });

// ---------- reis afspelen ----------
let playing = null;
const playLayer = L.layerGroup().addTo(map);
const HudCtl = L.Control.extend({ options:{ position:"bottomleft" }, onAdd(){ const d = L.DomUtil.create("div", "play-hud"); d.id = "play-hud"; d.hidden = true; L.DomEvent.disableClickPropagation(d); return d; } });
new HudCtl().addTo(map);
function stopPlay(redraw = true){
  if(playing && playing.raf) cancelAnimationFrame(playing.raf);
  playing = null; playLayer.clearLayers(); $("play-hud").hidden = true;
  if(redraw) drawRoute();
}
function playTrip(t){
  stopPlay(false);
  const st = tripStops(t); if(st.length < 2) return;
  const col = tripColor(t);
  playing = { raf:0 };
  routeLayer.clearLayers(); routeNums.clearLayers();
  map.fitBounds(L.latLngBounds(st.map(s => [s.la, s.lo])), { padding:[60, 60], maxZoom:10 });
  if(window.matchMedia("(max-width:760px)").matches) $("map").scrollIntoView({ behavior:"smooth" });
  const opt = { pane:"route", interactive:false, lineJoin:"round" };
  const under = L.polyline([], { ...opt, color:"#fff", weight:7, opacity:.85 }).addTo(playLayer);
  const line = L.polyline([], { ...opt, color:col, weight:4, opacity:1 }).addTo(playLayer);
  const stop = (s, r) => L.circleMarker([s.la, s.lo], { pane:"route", interactive:false, radius:r, color:"#fff", weight:2, fillColor:col, fillOpacity:1 }).addTo(playLayer);
  stop(st[0], 5);
  const dot = L.circleMarker([st[0].la, st[0].lo], { pane:"route", interactive:false, radius:9, color:"#fff", weight:3, fillColor:col, fillOpacity:1 }).addTo(playLayer);
  const hud = $("play-hud"), total = t.days || 1;
  const show = (s, done) => {
    const day = Math.round((D(s.day) - D(t.s)) / 864e5) + 1;
    hud.innerHTML = done
      ? `<span><b>${escH(t.title)}</b> · ${total} dagen, ${st.length} plaatsen</span><button class="link" id="play-again">Opnieuw</button><button class="link" id="play-stop">Sluiten</button>`
      : `<span><b>Dag ${Math.max(1, day)}</b> van ${total} · ${escH(dShort.format(D(s.day)))} · ${escH(s.name)}${(w => w ? ` · ${w[1] == null ? "" : dayIcon(w) + " "}${Math.round(w[2])}°` : "")(wxDay(t, s.day))}</span><button class="link" id="play-stop">Stop</button>`;
    $("play-stop").onclick = () => stopPlay();
    if(done) $("play-again").onclick = () => playTrip(t);
  };
  hud.hidden = false; show(st[0]);
  const SEG = Math.max(450, 1300 * Math.min(1, 20 / st.length)), HOLD = SEG * .45;
  const done = [[st[0].la, st[0].lo]];
  let i = 0, t0 = performance.now() + 700;
  const frame = now => {
    if(!playing) return;
    const k = Math.min(1, Math.max(0, (now - t0) / SEG)), e = k < .5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    const a = st[i], b = st[i + 1], cur = [a.la + (b.la - a.la) * e, a.lo + (b.lo - a.lo) * e];
    line.setLatLngs([...done, cur]); under.setLatLngs([...done, cur]); dot.setLatLng(cur);
    if(k >= 1){
      done.push([b.la, b.lo]); stop(b, 5); dot.bringToFront(); i++;
      if(i >= st.length - 1){ show(b, true); playing.raf = 0; return; }
      show(b); t0 = now + HOLD;
    }
    playing.raf = requestAnimationFrame(frame);
  };
  playing.raf = requestAnimationFrame(frame);
}

const VERSION = "26.12.15";
// wereldbol altijd vers laden na een nieuwe versie (anders toont de telefoon soms nog de oude)
if($("globe-link")) $("globe-link").href = "globe.html?v=" + VERSION;
{
  let last = "";
  for(const p of DATA.pts) if(p[8] && p[8] > last) last = p[8];
  $("meta").textContent = (last ? `Foto's t/m ${fmtD(last)} · ` : "") + `versie ${VERSION}`;
}
$("note").textContent = DATA.src
  ? `Gebaseerd op ${nf.format(DATA.total)} foto's met locatie: ${nf.format(DATA.src.google)} uit Google Foto's, nauwkeurig tot op zo'n 30 meter, en ${nf.format(DATA.src.archive)} uit mijn eigen archief, afgerond op zo'n 100 meter (die zie je bij ver inzoomen als zachte vlekken). Een stip met een donkere rand is een plek die ik zelf heb toegevoegd, zonder foto's. Klik op een stip voor details.`
  : `Gebaseerd op ${nf.format(DATA.records)} bestanden uit mijn eigen archief en Google Foto's van ${DATA.g.from.slice(0,4)} tot nu, samen ${nf.format(DATA.total)} foto's met GPS-locatie. Foto's die vlak bij elkaar zijn gemaakt (binnen zo'n 100 meter) vormen samen één stip. Een stip met een donkere rand is een plek die ik zelf heb toegevoegd, zonder foto's. Klik op een stip voor details.`;
if(Object.keys(WX).length) $("note").textContent += " Weer: Open-Meteo (CC BY 4.0).";

// thema-wissel volgen
function restyle(){ landLayer.setStyle(landStyle); if(base === "map") setBase("map"); draw(); }
const mq = window.matchMedia("(prefers-color-scheme: dark)");
mq.addEventListener && mq.addEventListener("change", restyle);
new MutationObserver(restyle).observe(document.documentElement, { attributes:true, attributeFilter:["data-theme"] });

// scheiding tussen paneel en kaart verslepen
(function(){
  const app = document.querySelector(".app"), sp = $("splitter");
  const MIN = 240, DEF = 320;
  const clamp = w => Math.round(Math.max(MIN, Math.min(w, window.innerWidth * .7)));
  const set = w => { app.style.setProperty("--side", clamp(w) + "px"); map.invalidateSize(); };
  try{ const s = +localStorage.getItem("side"); if(s) set(s); }catch(e){}
  const save = () => { try{ localStorage.setItem("side", parseInt(getComputedStyle(app).getPropertyValue("--side")) || DEF); }catch(e){} };
  sp.addEventListener("pointerdown", e => {
    e.preventDefault(); sp.setPointerCapture(e.pointerId);
    sp.classList.add("drag"); app.classList.add("dragging");
    const left = app.getBoundingClientRect().left;
    const move = ev => set(ev.clientX - left - 4);
    const up = () => { sp.removeEventListener("pointermove", move); sp.removeEventListener("pointerup", up); sp.classList.remove("drag"); app.classList.remove("dragging"); save(); };
    sp.addEventListener("pointermove", move); sp.addEventListener("pointerup", up);
  });
  sp.addEventListener("dblclick", () => { set(DEF); save(); });
  sp.addEventListener("keydown", e => {
    const cur = parseInt(getComputedStyle(app).getPropertyValue("--side")) || DEF;
    if(e.key === "ArrowLeft"){ set(cur - 20); save(); e.preventDefault(); }
    if(e.key === "ArrowRight"){ set(cur + 20); save(); e.preventDefault(); }
  });
  window.addEventListener("resize", () => { const cur = parseInt(getComputedStyle(app).getPropertyValue("--side")); if(cur) set(cur); });
})();

// paneel in- en uitklappen (alleen zichtbaar op een telefoon in liggende stand)
(function(){
  const app = document.querySelector(".app"), b = $("panel-toggle");
  const apply = c => {
    app.classList.toggle("collapsed", c);
    b.setAttribute("aria-expanded", !c);
    b.textContent = c ? "Menu ›" : "‹ Verberg paneel";
    setTimeout(() => map.invalidateSize(), 50);
  };
  b.addEventListener("click", () => apply(!app.classList.contains("collapsed")));
  matchMedia("(orientation:landscape) and (max-height:500px)").addEventListener("change", () => setTimeout(() => map.invalidateSize(), 100));
})();

draw();
setBase("map");
// start: uitzoomen zodat alle stippen te zien zijn
map.fitBounds(L.latLngBounds(DATA.pts.map(p => [p[0], p[1]]).concat(MANUAL.map(m => [m[4], m[5]]))), { padding:[20,20] });

// ---------- Liquid Glass: vormgeving, zwevende knoppen en onderblad ----------
(function(){
  const body = document.body, panel = $("panel"), gbar = $("gbar"), gpop = $("gpop");
  if(SET.ui == null) SET.ui = "glass";
  if(SET.motion == null) SET.motion = true;
  if(SET.solid == null) SET.solid = false;
  const phone = matchMedia("(max-width:760px) and (orientation:portrait)");
  const isSheet = () => body.classList.contains("glass") && phone.matches;
  let sheet = "peek";
  const heights = () => ({ peek:Math.min(190, innerHeight * .26), half:Math.round(innerHeight * .52), full:innerHeight - 64 });
  function setSheet(st, h){
    sheet = st; panel.classList.toggle("peek", st === "peek");
    panel.style.setProperty("--sheet", (h != null ? h : heights()[st]) + "px");
  }
  function applyUI(){
    const glass = SET.ui === "glass";
    body.classList.toggle("glass", glass);
    body.classList.toggle("no-motion", glass && !SET.motion);
    body.classList.toggle("solid", glass && SET.solid);
    if(!glass){ body.classList.remove("panel-hidden"); panel.classList.remove("peek"); panel.style.removeProperty("--sheet"); }
    else if(isSheet()) setSheet(sheet);
    map.zoomControl.setPosition(glass ? "bottomright" : "topleft");
    $("g-globe").hidden = VIEW !== "own";
    if(VIEW === "own") $("g-globe").href = "globe.html?v=" + VERSION;
    syncGlass();
    setTimeout(() => map.invalidateSize(), 60);
  }
  function syncGlass(){
    document.querySelectorAll("input[name=ui]").forEach(r => r.checked = r.value === SET.ui);
    $("set-motion").checked = !!SET.motion; $("set-solid").checked = !!SET.solid;
    $("g-heat").setAttribute("aria-pressed", mode === "heat");
  }
  document.querySelectorAll("input[name=ui]").forEach(r => r.onchange = () => { SET.ui = r.value; saveSet(); applyUI(); });
  $("set-motion").onchange = e => { SET.motion = e.target.checked; saveSet(); applyUI(); };
  $("set-solid").onchange = e => { SET.solid = e.target.checked; saveSet(); applyUI(); };
  $("set-reset").addEventListener("click", () => { SET.ui = "classic"; SET.motion = true; SET.solid = false; saveSet(); applyUI(); });

  // knoppenbalk
  $("g-panel").onclick = () => body.classList.toggle("panel-hidden");
  $("g-heat").onclick = () => { $(mode === "heat" ? "v-pts" : "v-heat").click(); syncGlass(); };
  $("g-settings").onclick = () => {
    body.classList.remove("panel-hidden"); if(isSheet()) setSheet("full");
    const d = $("settings"); d.open = true; setTimeout(() => d.scrollIntoView({ behavior:"smooth", block:"start" }), 120);
  };
  const closePop = () => { gpop.hidden = true; $("g-layers").setAttribute("aria-expanded", false); };
  $("g-layers").onclick = e => {
    e.stopPropagation();
    if(!gpop.hidden) return closePop();
    gpop.querySelectorAll("[data-b]").forEach(b => b.setAttribute("aria-checked", $("b-" + b.dataset.b).getAttribute("aria-pressed") === "true"));
    gpop.hidden = false; $("g-layers").setAttribute("aria-expanded", true);
    const r = $("g-layers").getBoundingClientRect(), pr = gpop.getBoundingClientRect();
    if(gbar.getBoundingClientRect().height > gbar.getBoundingClientRect().width){ gpop.style.top = r.top + "px"; gpop.style.left = (r.left - pr.width - 10) + "px"; }
    else { gpop.style.left = Math.max(8, r.left + r.width / 2 - pr.width / 2) + "px"; gpop.style.top = (r.top - pr.height - 10) + "px"; }
  };
  gpop.querySelectorAll("[data-b]").forEach(b => b.onclick = () => { const k = $("b-" + b.dataset.b); if(!k.disabled) k.click(); closePop(); });
  document.addEventListener("click", e => { if(!gpop.hidden && !gpop.contains(e.target)) closePop(); });
  $("info-btn").onclick = () => { const h = panel.querySelector("header"); const on = h.classList.toggle("show-lede"); $("info-btn").setAttribute("aria-expanded", on); };

  // knoppen krimpen tijdens het bewegen van de kaart, en het onderblad gaat omlaag
  let t = null;
  map.on("movestart", () => { if(!body.classList.contains("glass")) return; clearTimeout(t); body.classList.add("moving"); closePop(); });
  map.on("moveend", () => { clearTimeout(t); t = setTimeout(() => body.classList.remove("moving"), 650); });
  map.on("dragstart zoomstart", () => { if(isSheet() && sheet !== "peek") setSheet("peek"); });

  // onderblad slepen (iPhone rechtop): omhoog = meer, omlaag = minder; tik op het greepje = volgende stand
  let drag = null;
  const startDrag = e => {
    if(!isSheet()) return;
    if(e.target.closest("button, a, input, label, summary") && !e.target.closest("#sheet-handle")) return;
    drag = { y:e.clientY, h:panel.getBoundingClientRect().height, moved:false, id:e.pointerId };
    panel.style.transition = "none";
  };
  const moveDrag = e => {
    if(!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y; if(Math.abs(dy) > 6) drag.moved = true;
    if(drag.moved){ const H = heights(); setSheet(sheet, Math.max(H.peek * .8, Math.min(H.full, drag.h - dy))); e.preventDefault(); }
  };
  const endDrag = e => {
    if(!drag) return;
    panel.style.transition = "";
    const H = heights(), h = panel.getBoundingClientRect().height;
    if(!drag.moved){ if(e.target.closest("#sheet-handle")) setSheet(sheet === "peek" ? "half" : sheet === "half" ? "full" : "peek"); else setSheet(sheet); }
    else { const order = ["peek", "half", "full"], v = e.clientY - drag.y;
      let best = order.reduce((a, b) => Math.abs(H[b] - h) < Math.abs(H[a] - h) ? b : a);
      if(Math.abs(v) > 40 && best === sheet) best = order[Math.max(0, Math.min(2, order.indexOf(sheet) + (v < 0 ? 1 : -1)))];
      setSheet(best); }
    drag = null;
  };
  $("sheet-handle").addEventListener("pointerdown", startDrag);
  panel.querySelector("header").addEventListener("pointerdown", startDrag);
  addEventListener("pointermove", moveDrag, { passive:false });
  addEventListener("pointerup", endDrag); addEventListener("pointercancel", endDrag);
  // in het onderblad: zoekveld aantikken = blad omhoog
  $("q").addEventListener("focus", () => { if(isSheet() && sheet === "peek") setSheet("half"); });
  phone.addEventListener("change", applyUI);
  addEventListener("resize", () => { if(isSheet()) setSheet(sheet); });
  applyUI();
})();
// vanuit de wereldbol: ?zoek=Plaatsnaam opent meteen de zoekresultaten
{ const zq = new URLSearchParams(location.search).get("zoek"); if(zq){ $("q").value = zq; $("q-x").hidden = false; runSearch(); const first = $("results").querySelector(".go"); if(first) first.click(); history.replaceState(null, "", location.pathname + location.hash); } }
