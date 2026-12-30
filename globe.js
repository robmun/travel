// Travelmap Robert: 3D-wereldbol
import * as THREE from "./lib/three-0.160.0.module.min.js";
import { OrbitControls } from "./lib/OrbitControls-0.160.0-local.js";

const $ = id => document.getElementById(id);

// ---------- data ontsleutelen (zelfde sleutel als de travelmap) ----------
const b64 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const aes = raw => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
const ls = { get(){ try{ return localStorage.getItem("tm-key"); }catch(e){ return null; } }, set(v){ try{ localStorage.setItem("tm-key", v); }catch(e){} } };
async function loadData(dk){
  const buf = new Uint8Array(await (await fetch("data.enc", { cache:"no-cache" })).arrayBuffer());
  const plain = await crypto.subtle.decrypt({ name:"AES-GCM", iv:buf.slice(0, 12) }, await aes(dk), buf.slice(12));
  const text = await new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
  // alleen bekende velden, alleen als JSON: de data kan nooit als code worden uitgevoerd
  const d = { WEATHER:{} };
  for(const m of text.matchAll(/^const (\w+) = ([\s\S]*?);[ \t]*$/gm))
    if(["DATA", "MANUAL", "LABELS", "TRIPS", "WEATHER"].includes(m[1])) d[m[1]] = JSON.parse(m[2]);
  if(!d.DATA) throw new Error("data");
  return d;
}
async function keyFromPassword(pw){
  const K = await (await fetch("keys.json", { cache:"no-cache" })).json();
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name:"PBKDF2", salt:b64(K.salt), iterations:K.iter, hash:"SHA-256" }, base, 256));
  return new Uint8Array(await crypto.subtle.decrypt({ name:"AES-GCM", iv:b64(K.iv) }, await aes(bits), b64(K.wrapped)));
}
function getKey(){
  const saved = ls.get();
  if(saved) return Promise.resolve(Uint8Array.from(atob(saved), c => c.charCodeAt(0)));
  return new Promise(resolve => {
    $("lock").hidden = false;
    $("lock-form").onsubmit = async e => {
      e.preventDefault(); $("lock-err").textContent = "";
      try{
        const dk = await keyFromPassword($("pw").value);
        let s = ""; dk.forEach(b => s += String.fromCharCode(b)); ls.set(btoa(s));
        $("lock").hidden = true; resolve(dk);
      }catch(err){ $("lock-err").textContent = "Wachtwoord klopt niet."; }
    };
  });
}

// ---------- werelddelen (voor de ringen boven gebieden zonder foto's) ----------
const REGIONS = [
  [45, -100, "US CA GL"],
  [16, -86, "MX GT BZ HN SV NI CR PA CU JM HT DO PR BS TT BB AW CW LC GD"],
  [-15, -60, "BR AR CL PE CO VE EC BO PY UY GY SR"],
  [62, 16, "SE NO FI DK IS EE LV LT IE GB"],
  [48, 6, "NL BE LU FR DE AT CH LI MC"],
  [41, 13, "ES PT IT GR MT HR SI BA RS ME AL MK SM VA AD CY XK"],
  [52, 32, "PL CZ SK HU RO BG UA BY MD RU"],
  [27, 14, "MA DZ TN LY EG SD EH"],
  [12, -4, "SN GM GW GN SL LR CI GH TG BJ NG NE BF ML MR CV"],
  [1, 20, "CM CF TD CG CD GA GQ AO ST"],
  [-4, 37, "KE TZ UG RW BI ET SO DJ ER SS MZ MW ZM ZW MG MU SC KM"],
  [-26, 23, "ZA NA BW LS SZ"],
  [29, 46, "TR SA AE OM QA BH KW IQ IR SY JO LB IL PS YE GE AM AZ"],
  [44, 66, "KZ UZ TM KG TJ AF"],
  [22, 80, "IN PK BD LK NP BT MV"],
  [36, 112, "CN JP KR KP MN TW HK MO"],
  [8, 110, "TH VN LA KH MM MY SG ID PH BN TL"],
  [-26, 138, "AU NZ"],
  [-14, 172, "FJ PG SB VU NC PF WS TO KI"],
  [-82, 20, "AQ"]
].map(([la, lo, codes]) => ({ la, lo, codes:new Set(codes.split(" ")) }));

// ---------- scène ----------
const canvas = $("stage");
const renderer = new THREE.WebGLRenderer({ canvas, antialias:true, alpha:true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, 1, 0.005, 100);
const R = 1;
const vec = (lat, lon, r = R) => {
  const phi = (90 - lat) * Math.PI / 180, th = (lon + 180) * Math.PI / 180;
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th));
};
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[c]));
const nf = new Intl.NumberFormat("nl-NL");
const dLong = new Intl.DateTimeFormat("nl-NL", { day:"numeric", month:"short", year:"numeric" });
const dShort = new Intl.DateTimeFormat("nl-NL", { day:"numeric", month:"short" });
const D = s => new Date(s + "T12:00:00");
let dn = null; try{ dn = new Intl.DisplayNames(["nl"], { type:"region" }); }catch(e){}
const cname = (code, en) => { try{ return dn && code && code.length === 2 ? dn.of(code) : (en || code || ""); }catch(e){ return en || code || ""; } };
const isSmall = () => innerWidth < 700;
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

// ---------- bol en ondergronden ----------
const earthGeo = new THREE.SphereGeometry(R, 160, 120);
const mapMat = new THREE.MeshPhongMaterial({ color:0x9cc8ee, specular:0x335577, shininess:14 });
const earth = new THREE.Mesh(earthGeo, mapMat);
scene.add(earth);
const ambient = new THREE.AmbientLight(0xffffff, 1.55); scene.add(ambient);
const sun = new THREE.DirectionalLight(0xfff6e8, 1.25); sun.position.set(-2.5, 2, 4);
scene.add(camera); camera.add(sun); // licht beweegt mee: de kant die je ziet is belicht

const glowMat = new THREE.ShaderMaterial({
  side:THREE.BackSide, blending:THREE.AdditiveBlending, transparent:true, depthWrite:false,
  uniforms:{ col:{ value:new THREE.Color(0.42, 0.70, 1.0) }, k:{ value:1.5 } },
  vertexShader:`varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader:`uniform vec3 col; uniform float k; varying vec3 vN; void main(){ float i = pow(max(0.0, 0.72 - dot(vN, vec3(0.0, 0.0, 1.0))), 3.2); gl_FragColor = vec4(col, 1.0) * i * k; }`
});
scene.add(new THREE.Mesh(new THREE.SphereGeometry(R * 1.17, 64, 48), glowMat));
const rimMat = new THREE.ShaderMaterial({
  blending:THREE.AdditiveBlending, transparent:true, depthWrite:false,
  uniforms:{ k:{ value:.45 } },
  vertexShader:`varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader:`uniform float k; varying vec3 vN; void main(){ float i = pow(1.0 - abs(dot(vN, vec3(0.0, 0.0, 1.0))), 4.0); gl_FragColor = vec4(0.55, 0.78, 1.0, 1.0) * i * k; }`
});
scene.add(new THREE.Mesh(new THREE.SphereGeometry(R * 1.003, 96, 64), rimMat));

// kaart in Google Maps-kleuren: landen (world-atlas 1:50m), meren en rivieren (Natural Earth)
const DESERT = new Set([12,434,818,729,148,562,466,478,732,682,784,512,887,634,414,368,400,364,36,516,72,398,795,860,496,4,586,760,48,706,232,262]);
const TROPIC = new Set([76,170,604,862,180,178,266,120,360,598,458,328,740,254,68,140,226,430,694,324,384,288,800,646,108,834,24,218,591,188,558,340,320,84,764,704,418,116,104,608,90]);
const ICE = new Set([304, 10]);
function drawMap(world, water){
  const maxTex = renderer.capabilities.maxTextureSize;
  const W = Math.min(maxTex, isIOS || isSmall() ? 5760 : 8192), H = W / 2, s = W / 4096;
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d");
  const px = (lon, lat) => [(lon + 180) / 360 * W, (90 - lat) / 180 * H];
  const sea = x.createLinearGradient(0, 0, 0, H);
  sea.addColorStop(0, "#7fb3e0"); sea.addColorStop(.3, "#9fcbf0"); sea.addColorStop(.5, "#aad3f5"); sea.addColorStop(.7, "#9fcbf0"); sea.addColorStop(1, "#86b8e2");
  x.fillStyle = sea; x.fillRect(0, 0, W, H);
  // ringen die de datumgrens kruisen eerst uitvouwen en dan drie keer tekenen
  const unwrap = ring => { let prev = null; return ring.map(([lo, la]) => { if(prev !== null){ while(lo - prev > 180) lo -= 360; while(lo - prev < -180) lo += 360; } prev = lo; return [lo, la]; }); };
  const traceRings = rings => { x.beginPath(); for(const raw of rings){ const ring = unwrap(raw); for(const off of [-360, 0, 360]){ ring.forEach(([lo, la], i) => { const [X, Y] = px(lo + off, la); i ? x.lineTo(X, Y) : x.moveTo(X, Y); }); x.closePath(); } } };
  for(const f of topojson.feature(world, world.objects.countries).features){
    const g = f.geometry; if(!g) continue;
    const id = +f.id;
    let col = DESERT.has(id) ? "#efe3c2" : TROPIC.has(id) ? "#b9dca0" : ICE.has(id) ? "#f6f9fb" : "#d4e8c2";
    if(id === 643 || id === 124) col = "#d9e9cf";
    const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
    traceRings(polys.flat()); x.fillStyle = col; x.fill("evenodd");
  }
  x.fillStyle = "#f6f9fb"; x.fillRect(0, px(0, -84)[1], W, H);
  const lines = m => { x.beginPath(); for(const line of m){ let prev = null; for(const [lo, la] of line){ const [X, Y] = px(lo, la); prev === null || Math.abs(lo - prev) > 180 ? x.moveTo(X, Y) : x.lineTo(X, Y); prev = lo; } } };
  const pairs = a => { const o = []; for(let i = 0; i < a.length; i += 2) o.push([a[i], a[i + 1]]); return o; };
  if(water){
    // rivieren: grote rivieren iets dikker
    x.lineJoin = x.lineCap = "round"; x.strokeStyle = "#a3cdf2";
    for(const sr of [6, 5, 4, 3, 2, 1]){
      lines(water.rivers.filter(r => r[0] === sr).map(r => pairs(r.slice(1))));
      x.lineWidth = s * (sr <= 2 ? 2.4 : sr <= 4 ? 1.6 : 1.1); x.stroke();
    }
    traceRings(water.lakes.flatMap(p => p.slice(0, 1).map(pairs)));
    x.fillStyle = "#a6cff3"; x.fill("evenodd"); x.strokeStyle = "rgba(90,140,190,.45)"; x.lineWidth = s; x.stroke();
  }
  x.lineJoin = "round";
  lines(topojson.mesh(world, world.objects.countries, (a, b) => a === b).coordinates); x.strokeStyle = "rgba(70,120,175,.5)"; x.lineWidth = 1.4 * s; x.stroke();
  lines(topojson.mesh(world, world.objects.countries, (a, b) => a !== b).coordinates);
  x.strokeStyle = "rgba(255,255,255,.95)"; x.lineWidth = 2 * s; x.stroke();
  x.strokeStyle = "rgba(150,130,160,.35)"; x.lineWidth = .7 * s; x.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  if(mapMat.map) mapMat.map.dispose();
  mapMat.map = tex; mapMat.color.set(0xffffff); mapMat.needsUpdate = true;
}
const ATLAS = "lib/";
fetch(ATLAS + "countries-110m.json").then(r => r.json()).then(w => {
  if(!mapMat.map) drawMap(w, null);
  // daarna de gedetailleerde kaart met meren en rivieren
  return Promise.all([fetch(ATLAS + "countries-50m.json").then(r => r.json()), fetch("geo-lakes-rivers.json").then(r => r.json()).catch(() => null)]);
}).then(([w, water]) => drawMap(w, water)).catch(() => {});

// satelliet en nacht (beelden van NASA, via het three-globe-pakket)
const IMG = "img/";
const loader = new THREE.TextureLoader();
let satMat = null, nightMat = null;
const raw = t => { t.colorSpace = THREE.NoColorSpace; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); return t; };
function getSat(){
  if(!satMat){
    const t = loader.load(IMG + "earth-blue-marble.jpg"); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    satMat = new THREE.MeshPhongMaterial({ map:t, specular:0x222a33, shininess:10 });
  }
  return satMat;
}
function sunDir(){
  // stand van de zon nu: breedte = declinatie, lengte volgt de UTC-tijd
  const d = new Date(), start = Date.UTC(d.getUTCFullYear(), 0, 0);
  const day = (d - start) / 864e5;
  const decl = -23.44 * Math.cos(2 * Math.PI / 365 * (day + 10));
  const hours = d.getUTCHours() + d.getUTCMinutes() / 60;
  return vec(decl, -(hours - 12) * 15).normalize();
}
function getNight(){
  if(!nightMat){
    nightMat = new THREE.ShaderMaterial({
      uniforms:{ day:{ value:raw(loader.load(IMG + "earth-blue-marble.jpg")) }, night:{ value:raw(loader.load(IMG + "earth-night.jpg")) }, sunDir:{ value:sunDir() } },
      vertexShader:`varying vec3 vP; varying vec2 vUv; void main(){ vP = normalize(position); vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader:`uniform sampler2D day; uniform sampler2D night; uniform vec3 sunDir; varying vec3 vP; varying vec2 vUv;
        void main(){
          float d = dot(vP, sunDir);
          float k = smoothstep(-0.10, 0.12, d);
          vec3 dc = texture2D(day, vUv).rgb * (0.30 + 0.85 * max(d, 0.0));
          vec3 nc = texture2D(night, vUv).rgb * 1.7 + vec3(0.010, 0.016, 0.035);
          gl_FragColor = vec4(mix(nc, dc, k), 1.0);
        }`
    });
    setInterval(() => nightMat.uniforms.sunDir.value.copy(sunDir()), 60000);
  }
  return nightMat;
}
let base = "map";
function setBase(b){
  base = b;
  earth.material = b === "sat" ? getSat() : b === "night" ? getNight() : mapMat;
  document.body.dataset.base = b;
  glowMat.uniforms.k.value = b === "night" ? .8 : 1.5;
  rimMat.uniforms.k.value = b === "night" ? .25 : .45;
  document.querySelectorAll("[data-base]").forEach(x => x.setAttribute("aria-pressed", x.dataset.base === b));
  try{ localStorage.setItem("tm-globe-base", b); }catch(e){}
}

// ---------- camera en besturing ----------
let FAR = 3.2, NEAR = 1.6;
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true; controls.dampingFactor = .08;
controls.enablePan = false; controls.minDistance = 1.04; controls.maxDistance = 6;
controls.rotateSpeed = .5; controls.zoomSpeed = .7;
controls.autoRotateSpeed = .55;
function resize(){
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = 42; camera.updateProjectionMatrix();
  const half = Math.min(21, Math.atan(Math.tan(21 * Math.PI / 180) * w / h) * 180 / Math.PI) * Math.PI / 180;
  FAR = Math.max(3.2, 1.3 / Math.sin(half));
  NEAR = Math.max(1.6, FAR * .5);
  controls.maxDistance = FAR * 2;
}
addEventListener("resize", resize); resize();
camera.position.copy(vec(22, 5, FAR)); controls.update();
// rotatesnelheid kleiner als je dichtbij bent, zodat je fijn kunt sturen
const zoomLevel = () => 1.3 + Math.log2((FAR - 1) / Math.max(.01, camera.position.length() - 1));

// ---------- plekken: lichtzuilen ----------
const labels = [], rings = [], pool = [];
let WXD = {}, pillarMat = null, HS = 1, places = [], pillars = null, basePts = null, maxN = 1, focus = null, home = null, TRIP_LIST = [], YEARS = [];
const up = new THREE.Vector3(0, 1, 0), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3();
const height = n => n <= 0 ? 0 : .012 + .26 * (Math.log(1 + n) / Math.log(1 + maxN)) ** 1.6;
function applyHeights(countOf){
  const pos = basePts.geometry.attributes.position;
  places.forEach((a, i) => {
    const n = countOf(a, i); a.cur = n;
    const h = height(n), w = n > 0 ? 1 + .9 * (n / maxN) ** .4 : 0;
    Q.setFromUnitVectors(up, a.dir);
    M.compose(a.dir.clone().multiplyScalar(R * 1.001), Q, S.set(w, Math.max(h, 1e-5), w));
    pillars.setMatrixAt(i, M);
    const b = a.dir.clone().multiplyScalar(n > 0 ? R * 1.003 : R * .5);
    pos.setXYZ(i, b.x, b.y, b.z);
    a.h = h; a.top.copy(a.dir).multiplyScalar(R + h * HS + .015);
  });
  pillars.instanceMatrix.needsUpdate = true; pos.needsUpdate = true;
}

function build({ DATA, LABELS, TRIPS, WEATHER }){
  WXD = WEATHER || {};
  // plekken: zelfde naam in hetzelfde land samen
  const agg = new Map(), perCountry = new Map(), placeOfPt = [];
  DATA.pts.forEach((p, pi) => {
    let name = DATA.places[p[12]] || ""; if(name.startsWith("bij ")) name = name.slice(4);
    const k = (name || p[0].toFixed(1) + "," + p[1].toFixed(1)) + "|" + p[9];
    let a = agg.get(k);
    if(!a){ a = { name, cc:p[9], n:0, la:0, lo:0, first:"", last:"", ys:{}, trips:new Set() }; agg.set(k, a); }
    a.n += p[2]; a.la += p[0] * p[2]; a.lo += p[1] * p[2];
    if(p[7] && (!a.first || p[7] < a.first)) a.first = p[7];
    if(p[8] && p[8] > a.last) a.last = p[8];
    for(const y in p[3]) a.ys[y] = (a.ys[y] || 0) + p[3][y];
    placeOfPt[pi] = a;
    let c = perCountry.get(p[9]); if(!c){ c = { n:0, la:0, lo:0 }; perCountry.set(p[9], c); }
    c.n += p[2]; c.la += p[0] * p[2]; c.lo += p[1] * p[2];
  });
  places = [...agg.values()].map(a => Object.assign(a, { la:a.la / a.n, lo:a.lo / a.n })).sort((a, b) => b.n - a.n);
  places.forEach((a, i) => { a.i = i; a.dir = vec(a.la, a.lo).normalize(); a.top = new THREE.Vector3(); a.land = cname(a.cc); });
  maxN = places[0].n; home = places[0];

  // reizen (zelfde indeling als de travelmap)
  const enName = Object.fromEntries(DATA.countries.map(c => [c[0], c[1]]));
  TRIP_LIST = TRIPS.map((t, idx) => {
    const n = t[2], cc = t[3];
    let main = cc.filter(c => c[1] >= Math.max(10, n * .1)).slice(0, 3).map(c => c[0]);
    if(!main.length) main = [cc[0][0]];
    const title = main.map(c => cname(c, enName[c])).join(", ").replace(/, ([^,]*)$/, " en $1");
    let la = 0, lo = 0, w = 0; const pc = new Map();
    for(const i of t[4]){ const p = DATA.pts[i]; if(!main.includes(p[9])) continue; la += p[0] * p[2]; lo += p[1] * p[2]; w += p[2]; const a = placeOfPt[i]; pc.set(a, (pc.get(a) || 0) + p[2]); }
    if(!w){ const p = DATA.pts[t[4][0]]; la = p[0]; lo = p[1]; w = 1; }
    const s = D(t[0]), e = D(t[1]), days = Math.round((e - s) / 864e5) + 1;
    const when = t[0] === t[1] ? dLong.format(s) : s.getFullYear() === e.getFullYear() ? `${dShort.format(s)} – ${dLong.format(e)}` : `${dLong.format(s)} – ${dLong.format(e)}`;
    const tops = [...pc.entries()].sort((a, b) => b[1] - a[1]).map(x => x[0]);
    const centre = vec(la / w, lo / w).normalize();
    // bestemming = de plek met de meeste foto's; spreiding bepaalt hoe ver de camera uitzoomt
    const dest = tops.length ? tops[0].dir.clone() : centre;
    const spread = tops.length ? Math.max(...tops.slice(0, 12).map(a => a.dir.angleTo(centre))) : 0;
    const trip = { idx, s:t[0], e:t[1], n, title, when, days, dir:dest, centre, spread, places:tops, short:n < 20 };
    tops.forEach(a => a.trips.add(trip));
    return trip;
  }).sort((a, b) => b.s.localeCompare(a.s));

  // jaren voor de tijdreis
  YEARS = [...new Set(places.flatMap(a => Object.keys(a.ys).map(Number)))].filter(y => y > 1990).sort((a, b) => a - b);
  for(const a of places){ let c = 0; a.cum = YEARS.map(y => (c += a.ys[y] || 0)); }

  // zuilen
  const geo = new THREE.CylinderGeometry(.0034, .0034, 1, 10, 1, true); geo.translate(0, .5, 0);
  const mat = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, uniforms:{ hs:{ value:1 }, ws:{ value:1 } },
    vertexShader:`uniform float hs; uniform float ws; varying float vH; void main(){ vH = position.y; vec3 p = vec3(position.x * ws, position.y * hs, position.z * ws); gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0); }`,
    fragmentShader:`varying float vH; void main(){ vec3 c = mix(vec3(0.78, 0.04, 0.10), vec3(1.0, 0.27, 0.30), vH); gl_FragColor = vec4(c, mix(1.0, 0.45, vH)); }`
  });
  pillars = new THREE.InstancedMesh(geo, mat, places.length); pillarMat = mat;
  pillars.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(pillars);
  const dotTex = (() => { const c = document.createElement("canvas"); c.width = c.height = 64; const x = c.getContext("2d"); const g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, "rgba(255,90,95,1)"); g.addColorStop(.45, "rgba(215,20,40,.8)"); g.addColorStop(1, "rgba(215,20,40,0)"); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
  const bg = new THREE.BufferGeometry(); bg.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(places.length * 3), 3));
  basePts = new THREE.Points(bg, new THREE.PointsMaterial({ map:dotTex, size:.018, transparent:true, depthWrite:false }));
  scene.add(basePts);
  applyHeights(a => a.n);

  // labels: eigen plekken, dan landen, dan steden; hoe verder ingezoomd, hoe meer
  const chosen = [];
  for(const a of places){
    if(chosen.length >= 90) break;
    if(!a.name || chosen.some(c => c.dir.angleTo(a.dir) < .004)) continue;
    const i = chosen.length; chosen.push(a);
    labels.push({ kind:"photo", name:a.name, place:a, pos:a.top, dir:a.dir, minZ:i < 14 ? 0 : i < 40 ? 3.4 : 4.4 });
  }
  for(const c of [...LABELS.countries].sort((a, b) => b[4] - a[4])){
    const minZ = c[4] >= 60 ? 1.6 : c[4] >= 12 ? 2.4 : c[4] >= 2.5 ? 3.2 : c[4] >= .4 ? 4.1 : 5;
    const dir = vec(c[0], c[1]).normalize();
    labels.push({ kind:"country", name:cname(c[2], c[3]), pos:dir.clone().multiplyScalar(R * 1.002), dir, minZ });
  }
  for(const c of [...LABELS.cities].sort((a, b) => a[3] - b[3] || b[4] - a[4])){
    if(c[0] < -60) continue;
    const dir = vec(c[0], c[1]).normalize();
    labels.push({ kind:"city", cap:!!c[4], name:c[2], pos:dir.clone().multiplyScalar(R * 1.002), dir, minZ:c[3] - .4 });
  }
  labels.forEach(l => { l.w = l.name.length * (l.kind === "country" ? 7.6 : 6.4) + (l.kind === "city" ? 14 : 6); });

  // land met de meeste foto's: daar zoomt de bol op in
  const [code, c] = [...perCountry.entries()].sort((a, b) => b[1].n - a[1].n)[0];
  focus = { code, dir:vec(c.la / c.n, c.lo / c.n).normalize() };

  // pulserende ringen boven gebieden zonder foto's
  const have = new Set(perCountry.keys());
  const ringGeo = new THREE.RingGeometry(.94, 1, 72);
  for(const r of REGIONS){
    if([...r.codes].some(c => have.has(c))) continue;
    for(let k = 0; k < 2; k++){
      const mesh = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color:0x1f6fd6, transparent:true, opacity:0, side:THREE.DoubleSide, depthWrite:false }));
      const n = vec(r.la, r.lo).normalize();
      mesh.position.copy(n.clone().multiplyScalar(R * 1.012));
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
      scene.add(mesh);
      rings.push({ mesh, phase:k * .5 + Math.random() * .2 });
    }
  }

  buildArcs();
  buildTripList();
  $("bar").hidden = false;
}

// ---------- camera-regie ----------
const ease = t => t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
let show = { phase:"spin", t0:performance.now() }, task = null, idleSince = 0;
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
function tween(fromDir, toDir, fromD, toD, k){
  const e = ease(k);
  qb.setFromUnitVectors(fromDir, toDir); qa.identity().slerp(qb, e);
  camera.position.copy(fromDir).applyQuaternion(qa).multiplyScalar(fromD + (toD - fromD) * e);
}
function fly(dir, dist, ms, then){
  controls.enabled = false; controls.autoRotate = false;
  show = { phase:"task", t0:performance.now() };
  task = { from:camera.position.clone().normalize(), to:dir.clone().normalize(), fromD:camera.position.length(), toD:dist, ms, then };
}
const busy = () => !$("card").hidden || !$("panel").hidden || tt.on;
controls.addEventListener("start", () => { show = { phase:"free", t0:performance.now() }; task = null; controls.enabled = true; controls.autoRotate = false; idleSince = 0; });
controls.addEventListener("end", () => { idleSince = performance.now(); });
function direct(now){
  const t = now - show.t0;
  if(show.phase === "spin"){
    controls.autoRotate = true;
    if(t > 7000 && focus){ controls.autoRotate = false; controls.enabled = false; show = { phase:"in", t0:now, from:camera.position.clone().normalize(), d:camera.position.length() }; }
  } else if(show.phase === "in"){
    const k = Math.min(1, Math.max(0, t / 3200)); tween(show.from, focus.dir, show.d, NEAR, k);
    if(k >= 1) show = { phase:"hold", t0:now };
  } else if(show.phase === "hold"){
    if(t > 3800) show = { phase:"out", t0:now, from:camera.position.clone().normalize() };
  } else if(show.phase === "out"){
    const k = Math.min(1, Math.max(0, t / 2800)); tween(show.from, show.from.clone().applyAxisAngle(up, .5), NEAR, FAR, k);
    if(k >= 1){ show = { phase:"free", t0:now }; controls.enabled = true; controls.autoRotate = true; }
  } else if(show.phase === "task"){
    const k = Math.min(1, Math.max(0, t / task.ms)); tween(task.from, task.to, task.fromD, task.toD, k);
    if(k >= 1){ const then = task.then; task = null; show = { phase:"free", t0:now }; controls.enabled = true; idleSince = now; then && then(); }
  } else if(show.phase === "free"){
    if(!controls.autoRotate && idleSince && now - idleSince > 6000 && (!busy() || tt.on)) controls.autoRotate = true;
    if(controls.autoRotate && busy() && !tt.on) controls.autoRotate = false;
  }
  controls.rotateSpeed = Math.max(.08, .5 * Math.min(1, (camera.position.length() - 1) / 1.2));
}
const stopIntro = () => { if(show.phase !== "task"){ show = { phase:"free", t0:performance.now() }; controls.enabled = true; controls.autoRotate = false; idleSince = performance.now(); } };

// ---------- 1. tik op een zuil: details ----------
const gPhotos = q => `https://photos.google.com/search/${encodeURIComponent(q)}`;
const mark = new THREE.Mesh(new THREE.RingGeometry(.7, 1, 48), new THREE.MeshBasicMaterial({ color:0xd7263d, transparent:true, side:THREE.DoubleSide, depthWrite:false }));
mark.visible = false; scene.add(mark);
function markAt(dir){ mark.visible = !!dir; if(dir){ mark.position.copy(dir).multiplyScalar(R * 1.004); mark.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir); } }
function period(a){
  if(!a.first) return "";
  const fy = +a.first.slice(0, 4), ly = +a.last.slice(0, 4);
  if(a.first === a.last) return dLong.format(D(a.first));
  if(fy === ly) return `${dShort.format(D(a.first))} – ${dLong.format(D(a.last))}`;
  const ys = Object.keys(a.ys).length;
  return `${fy} – ${ly}${ys > 2 ? `, ${ys} verschillende jaren` : ""}`;
}
function openCard(html){ $("card-body").innerHTML = html; $("card").hidden = false; stopIntro(); }
function closeCard(){ $("card").hidden = true; markAt(null); }
$("card-x").onclick = closeCard;
function showPlace(a){
  markAt(a.dir);
  const trips = [...a.trips].sort((x, y) => y.s.localeCompare(x.s));
  const single = Object.keys(a.ys).length === 1 ? " " + Object.keys(a.ys)[0] : "";
  openCard(`<h3>${esc(a.name || "Onbekende plek")}</h3><p class="m">${esc(a.land)}</p>
    <p><b>${nf.format(a.n)}</b> foto${a.n === 1 ? "" : "'s"}${period(a) ? " · " + esc(period(a)) : ""}</p>
    ${trips.length ? `<p class="m">Reizen</p><div class="chips">${trips.slice(0, 5).map((t, i) => `<button class="chip" data-t="${i}">${esc(t.title === a.land ? t.when : t.title + ", " + t.when)}</button>`).join("")}${trips.length > 5 ? `<span class="m">en nog ${trips.length - 5}</span>` : ""}</div>` : ""}
    <div class="acts"><a href="./?zoek=${encodeURIComponent(a.name)}">In de travelmap</a><a href="${gPhotos(a.name + single)}" target="_blank" rel="noopener">Google Foto's</a></div>`);
  $("card-body").querySelectorAll("[data-t]").forEach(b => b.onclick = () => playTrip(trips[+b.dataset.t]));
}
let downAt = null;
canvas.addEventListener("pointerdown", e => { downAt = { x:e.clientX, y:e.clientY, t:performance.now() }; });
canvas.addEventListener("pointerup", e => {
  if(!downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 7 || performance.now() - downAt.t > 600) return;
  const hit = pick(e.clientX, e.clientY);
  if(hit) showPlace(hit); else if(!$("card").hidden) closeCard();
});
const pa = new THREE.Vector3(), pb = new THREE.Vector3();
function pick(x, y){
  const camDir = camera.position.clone().normalize(), w = innerWidth, h = innerHeight;
  let best = null, bd = isSmall() ? 22 : 16;
  for(const a of places){
    if(a.cur <= 0 || a.dir.dot(camDir) < .1) continue;
    pa.copy(a.dir).multiplyScalar(R).project(camera); pb.copy(a.top).project(camera);
    const ax = (pa.x * .5 + .5) * w, ay = (-pa.y * .5 + .5) * h, bx = (pb.x * .5 + .5) * w, by = (-pb.y * .5 + .5) * h;
    const vx = bx - ax, vy = by - ay, l2 = vx * vx + vy * vy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / l2)) : 0;
    const d = Math.hypot(x - (ax + vx * t), y - (ay + vy * t)) - Math.log10(1 + a.n) * .8;
    if(d < bd){ bd = d; best = a; }
  }
  return best;
}

// ---------- 2. reisbogen vanuit huis ----------
const arcsGroup = new THREE.Group(); arcsGroup.visible = false; scene.add(arcsGroup);
const arcMat = new THREE.LineBasicMaterial({ color:0xffffff, transparent:true, opacity:.55, depthWrite:false });
function arcCurve(a, b){
  const ang = a.angleTo(b), hgt = .03 + .32 * ang / Math.PI, pts = [];
  const q = new THREE.Quaternion().setFromUnitVectors(a, b), qi = new THREE.Quaternion();
  for(let i = 0; i <= 64; i++){ const t = i / 64; qi.identity().slerp(q, t); pts.push(a.clone().applyQuaternion(qi).multiplyScalar(R * (1.003 + hgt * Math.sin(Math.PI * t)))); }
  return new THREE.CatmullRomCurve3(pts);
}
function buildArcs(){
  const pos = [];
  for(const t of TRIP_LIST){
    if(t.short || t.dir.angleTo(home.dir) < .01) continue;
    const pts = arcCurve(home.dir, t.dir).getPoints(48);
    for(let i = 0; i < pts.length - 1; i++) pos.push(pts[i].x, pts[i].y, pts[i].z, pts[i + 1].x, pts[i + 1].y, pts[i + 1].z);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  arcsGroup.add(new THREE.LineSegments(g, arcMat));
}
let live = null; // de reis die nu wordt afgespeeld
const liveMat = new THREE.MeshBasicMaterial({ color:0xff2f45 });
const liveDot = new THREE.Mesh(new THREE.SphereGeometry(.009, 16, 12), new THREE.MeshBasicMaterial({ color:0xffffff })); liveDot.visible = false; scene.add(liveDot);
function clearLive(){ if(live){ scene.remove(live.mesh); live.mesh.geometry.dispose(); live = null; } liveDot.visible = false; }
function tripCard(t){
  markAt(t.dir);
  openCard(`<h3>${esc(t.title)}</h3><p class="m">${esc(t.when)}${t.days > 1 ? ` · ${t.days} dagen` : ""}</p>
    <p><b>${nf.format(t.n)}</b> foto's</p>${wxLine(t)}
    ${t.places.length ? `<p class="m">${esc(t.places.slice(0, 6).map(a => a.name).filter(Boolean).join(", "))}</p>` : ""}
    <div class="acts"><button class="lnk" id="trip-again">Opnieuw afspelen</button><a href="${gPhotos(t.title + " " + t.s.slice(0, 4))}" target="_blank" rel="noopener">Google Foto's</a></div>`);
  $("trip-again").onclick = () => playTrip(t);
}
function wxLine(t){
  let on = true; try{ on = JSON.parse(localStorage.getItem("tm-settings") || "{}").weather !== false; }catch(e){}
  const w = on && WXD[t.s + "|" + t.e]; if(!w || !w.length) return "";
  const ic = c => c === 0 ? "☀️" : c <= 2 ? "🌤️" : c === 3 ? "☁️" : c <= 48 ? "🌫️" : c <= 57 ? "🌦️" : c <= 67 ? "🌧️" : c <= 77 ? "🌨️" : c <= 82 ? "🌦️" : c <= 86 ? "🌨️" : "⛈️";
  const days = w.slice(0, 10).map(x => `<span title="${esc(x[0])}">${x[1] >= 51 && x[4] < 1 ? "🌤️" : ic(x[1])}<br>${Math.round(x[2])}°</span>`).join("");
  return `<div class="wxrow">${days}</div>`;
}
function playTrip(t){
  closeCard(); $("panel").hidden = true; stopTime(); clearLive();
  arcsGroup.visible = true;
  const a = home.dir, b = t.dir, ang = a.angleTo(b);
  const mid = a.clone().add(b).normalize(); if(mid.lengthSq() < .1) mid.copy(b);
  const dist = Math.min(FAR, Math.max(NEAR * .95, 1.35 + ang * 1.25));
  fly(mid, dist, 1400, () => {
    const curve = arcCurve(a, b);
    const geo = new THREE.TubeGeometry(curve, 160, .0024, 8, false);
    const mesh = new THREE.Mesh(geo, liveMat); scene.add(mesh);
    live = { mesh, curve, t0:performance.now(), ms:Math.max(1400, 900 + ang * 900), count:geo.index.count, done:false };
    geo.setDrawRange(0, 0); liveDot.visible = true;
    live.after = () => fly(t.centre, Math.max(1.3, Math.min(FAR * .8, 1.22 + t.spread * 3.2)), 1500, () => tripCard(t));
  });
}
function stepLive(now){
  if(!live || live.done) return;
  const k = Math.min(1, Math.max(0, (now - live.t0) / live.ms)), e = ease(k);
  live.mesh.geometry.setDrawRange(0, Math.floor(live.count * e / 6) * 6);
  liveDot.position.copy(live.curve.getPoint(e));
  if(k >= 1){ live.done = true; liveDot.visible = false; live.after(); }
}
function buildTripList(){
  const ul = $("trip-list"); ul.innerHTML = "";
  let year = null;
  for(const t of TRIP_LIST.filter(t => !t.short)){
    const y = t.s.slice(0, 4);
    if(y !== year){ year = y; const h = document.createElement("li"); h.className = "yh"; h.textContent = y; ul.appendChild(h); }
    const li = document.createElement("li"), b = document.createElement("button");
    b.innerHTML = `<b></b><span></span>`; b.querySelector("b").textContent = t.title;
    b.querySelector("span").textContent = `${t.when} · ${nf.format(t.n)} foto's`;
    b.onclick = () => playTrip(t);
    li.appendChild(b); ul.appendChild(li);
  }
}
$("b-trips").onclick = () => {
  const open = $("panel").hidden;
  closeCard(); $("panel").hidden = !open; arcsGroup.visible = open || !!live; stopIntro();
  if(open) fly(home.dir, FAR, 1200);
};
$("panel-x").onclick = () => { $("panel").hidden = true; if(!live) arcsGroup.visible = false; };

// ---------- 3. tijdreis door de jaren ----------
const tt = { on:false, playing:false, f:0, last:0 };
function setTime(f){
  tt.f = Math.max(0, Math.min(YEARS.length, f));
  const k = Math.floor(tt.f), fr = tt.f - k;
  applyHeights(a => { const prev = k > 0 ? a.cum[Math.min(k, YEARS.length) - 1] : 0, next = k < YEARS.length ? a.cum[k] : a.cum[YEARS.length - 1]; return prev + (next - prev) * fr; });
  $("yr").textContent = YEARS[Math.min(YEARS.length - 1, Math.max(0, Math.ceil(tt.f) - 1))] || YEARS[0];
  $("y-range").value = tt.f;
}
function startTime(){
  closeCard(); $("panel").hidden = true; clearLive(); arcsGroup.visible = false; stopIntro();
  tt.on = true; tt.playing = true; tt.last = performance.now();
  $("y-range").max = YEARS.length; $("y-range").step = .01;
  $("yhud").hidden = false; $("bar").hidden = true;
  $("y-play").textContent = "❚❚"; $("y-play").setAttribute("aria-label", "Pauzeren");
  setTime(0);
  fly(focus.dir.clone().applyAxisAngle(up, -.35), FAR, 1200, () => { controls.autoRotate = true; });
}
function stopTime(){
  if(!tt.on) return;
  tt.on = tt.playing = false; $("yhud").hidden = true; $("bar").hidden = false;
  applyHeights(a => a.n);
}
function stepTime(now){
  if(!tt.on || !tt.playing){ tt.last = now; return; }
  const dt = (now - tt.last) / 1000; tt.last = now;
  setTime(tt.f + dt / .95);
  if(tt.f >= YEARS.length){ tt.playing = false; $("y-play").textContent = "▶"; $("y-play").setAttribute("aria-label", "Opnieuw afspelen"); }
}
$("b-time").onclick = startTime;
$("y-x").onclick = stopTime;
$("y-play").onclick = () => {
  if(tt.f >= YEARS.length) setTime(0);
  tt.playing = !tt.playing; tt.last = performance.now();
  $("y-play").textContent = tt.playing ? "❚❚" : "▶"; $("y-play").setAttribute("aria-label", tt.playing ? "Pauzeren" : "Afspelen");
};
$("y-range").addEventListener("input", e => { tt.playing = false; $("y-play").textContent = "▶"; setTime(+e.target.value); });

// ---------- 4. ondergrond ----------
document.querySelectorAll("[data-base]").forEach(b => b.onclick = () => setBase(b.dataset.base));
let savedBase = null; try{ savedBase = localStorage.getItem("tm-globe-base"); }catch(e){}
setBase(["map", "sat", "night"].includes(savedBase) ? savedBase : "map");

// ---------- tekenen ----------
const tmp = new THREE.Vector3();
let last = performance.now();
function frame(now){
  const dt = Math.min(.1, Math.max(0, (now - last) / 1000)); last = now;
  direct(now);
  if(controls.enabled) controls.update(dt);
  camera.lookAt(0, 0, 0);
  stepLive(now); stepTime(now);
  // zuilen krimpen mee als je inzoomt, zodat de kaart zichtbaar blijft
  if(pillarMat){
    const r = Math.min(1, Math.max(0, (camera.position.length() - 1) / (FAR - 1)));
    const hs = Math.max(.1, r ** .75), ws = Math.max(.3, r ** .5);
    if(Math.abs(hs - HS) > .002){ HS = hs; pillarMat.uniforms.hs.value = hs; pillarMat.uniforms.ws.value = ws; for(const a of places) a.top.copy(a.dir).multiplyScalar(R + a.h * HS + .015); }
  }
  const s = now / 1000;
  for(const r of rings){
    const f = ((s / 3.2) + r.phase) % 1;
    r.mesh.scale.setScalar(.05 + f * .16);
    r.mesh.material.opacity = Math.sin(f * Math.PI) * (base === "map" ? .6 : .75);
  }
  if(mark.visible){ const f = (s / 1.4) % 1; mark.scale.setScalar((.012 + f * .03) * Math.max(.25, HS)); mark.material.opacity = 1 - f; }
  renderer.render(scene, camera);
  // labels volgen de bol; achterkant onzichtbaar, overlappende labels vallen weg
  const camDir = camera.position.clone().normalize(), w = innerWidth, h = innerHeight;
  const z = zoomLevel();
  const taken = []; let k = 0;
  const free = (x, y, bw, bh) => { for(const r of taken) if(x < r[0] + r[2] && x + bw > r[0] && y < r[1] + r[3] && y + bh > r[1]) return false; taken.push([x, y, bw, bh]); return true; };
  for(const l of labels){
    if(k >= 160) break;
    if(z < l.minZ) continue;
    if(l.place && l.place.cur <= 0) continue;
    const facing = l.dir.dot(camDir);
    if(facing < .2) continue;
    tmp.copy(l.pos).project(camera);
    const sx = (tmp.x * .5 + .5) * w, sy = (-tmp.y * .5 + .5) * h;
    if(sx < -60 || sx > w + 60 || sy < -20 || sy > h + 20) continue;
    const bh = 14;
    const bx = l.kind === "city" ? sx - 2 : sx - l.w / 2, by = l.kind === "photo" ? sy - bh * 1.6 : sy - bh / 2;
    if(!free(bx - 2, by - 1, l.w + 4, bh + 2)) continue;
    const el = pool[k] || (pool[k] = $("labels").appendChild(document.createElement("div")));
    const cls = "lbl " + l.kind + (l.cap ? " cap" : "");
    if(el.className !== cls) el.className = cls;
    if(el.textContent !== l.name) el.textContent = l.name;
    el.style.visibility = "visible";
    el.style.opacity = Math.min(1, (facing - .2) * 5);
    el.style.transform = `translate(${bx}px, ${by}px)`;
    k++;
  }
  for(let i = k; i < pool.length; i++) if(pool[i].style.visibility !== "hidden") pool[i].style.visibility = "hidden";
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function start(retry){
  getKey().then(loadData).then(build).catch(err => {
    console.error(err);
    try{ localStorage.removeItem("tm-key"); }catch(e){}
    if(!retry){ start(true); return; }
    $("lock").hidden = false; $("lock-err").textContent = "Openen mislukt. Probeer het opnieuw.";
  });
}
start(false);
addEventListener("keydown", e => {
  if(e.key !== "Escape") return;
  if(!$("card").hidden) closeCard(); else if(!$("panel").hidden) $("panel-x").click(); else if(tt.on) stopTime(); else location.href = "./";
});
