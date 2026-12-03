/* AAVS — guided validation workflow. Plain JS, no build step.
   Each package moves through four steps: Intake -> AAVS read -> Review -> Release.
   The server enforces every permission; this file only decides layout. */
(() => {
"use strict";

// ------------------------------------------------------------------ state
const S = {
  session: null, users: [], packages: [], view: "home",
  pkgId: null, step: 1, runId: null, run: null, docs: null, docTab: 0,
  claimId: null, drafts: {}, relDraft: {}, open: { reading: false, checks: false },
  poll: null, progress: null, released: null, relPkg: null, network: null, audit: null, auditQ: "", leafletMap: null, mapTimer: null, sourceId: null, profile: null, auditF: null, tlFilter: "all", netFilter: null,
};
const ORDER = ["DISCREPANCY", "SIGNIFICANT_MATCH", "NEEDS_CLARIFICATION", "UNCHECKED", "CORROBORATED"];
const FLAGS = new Set(["DISCREPANCY", "SIGNIFICANT_MATCH"]);
const STEPS = ["Filed by the case officer", "AAVS checks", "Your rulings", "Release"];
const DECISION_SHORT = { confirmed: "Doesn't hold up", dismissed: "Holds up", further_validation: "Can't tell yet" };
// The ruling answers one question about the CLAIM (never "is the asset lying"). For a match that is itself a worry, the question is whether it is a real concern.
const rulingLabel = (dec, status, kind) => kind === "public" ? ({ confirmed: "Not unique reporting", dismissed: "Unique after all", further_validation: "Can't tell yet" })[dec] || dec
  : status === "SIGNIFICANT_MATCH" ? ({ confirmed: "Real concern", dismissed: "Not a concern", further_validation: "Can't tell yet" })[dec] || dec
  : ({ confirmed: "Claim doesn't hold up", dismissed: "Claim holds up", further_validation: "Can't tell yet" })[dec] || dec;
const CHECK_LABEL = { location_records: "Location records", open_source: "Open-source press", prior_reporting: "Asset's prior reporting",
  cross_source: "Other sources", ci_surveillance: "CI surveillance", transit_records: "Transit card records", imagery: "Station imagery" };
const ROLE_LABEL = { validation_officer: "Validation officer", case_officer: "Case officer", cmo: "Collection management", chief_of_station: "Chief of Station" };
const STATUS_HELP = {
  DISCREPANCY: "A record conflicts with what the asset said.",
  SIGNIFICANT_MATCH: "A match that is itself a concern.",
  NEEDS_CLARIFICATION: "Too ambiguous to check; needs a human.",
  UNCHECKED: "Nothing could verify it. Never treated as clean.",
  CORROBORATED: "A record outside the asset supports it.",
};

// ------------------------------------------------------------------ helpers
const $ = (s, el = document) => el.querySelector(s);
const h = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDate = (d) => { if (!d) return "—"; const [y, m, dd] = String(d).slice(0, 10).split("-"); return `${+dd} ${MON[+m - 1]} ${y}`; };
const fmtTime = (ts) => String(ts || "").slice(11, 16);
const dur = (s) => { if ((s || 0) < 1) return "under 1 s"; s = Math.round(s); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`; };
const countsText = (counts) => ORDER.filter((k) => counts?.[k]).map((k) => `<span class="ct s-${k}"><b>${counts[k]}</b> ${h(label(k).toLowerCase())}</span>`).join("");
const plural = (n, w, p) => `${n} ${n === 1 ? w : p || w + "s"}`;
const pl = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const can = (p) => S.session?.permissions?.includes(p);
const label = (s) => S.session?.status_labels?.[s] || s;
// PROTOTYPE (ICD 710): portion mark on every paragraph AAVS writes or a ruling records. All data here is synthetic and unclassified.
const PM = '<span class="pm" title="(U) = Unclassified. A portion marking: government documents label every paragraph with its classification (ICD 710). Everything here is synthetic and unclassified.">(U)</span> ';
const STATUS_ICON = { DISCREPANCY: "x", SIGNIFICANT_MATCH: "alert", CORROBORATED: "check", UNCHECKED: "minus", NEEDS_CLARIFICATION: "info" };
const shortClaim = (t) => { const x = String(t).replace(/^(ASSET STATED( that)?|SOURCE COMMENT:|ASSET REPORTED)\s*/i, ""); return x.charAt(0).toUpperCase() + x.slice(1); };
const modeLabel = (m) => S.session?.mode_labels?.[m] || m || "";
const roleColor = (role) => ({ validation_officer: "#2f54eb", case_officer: "#0e7c66", cmo: "#7a5af8", chief_of_station: "#b54708" }[role] || "#475467");

const ICON = {
  upload: '<path d="M12 16V4m0 0l-4 4m4-4l4 4"/><path d="M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3"/>',
  refresh: '<path d="M20 11a8 8 0 10-2.3 5.7"/><path d="M20 4v7h-7"/>',
  play: '<path d="M7 5l12 7-12 7V5z"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  right: '<path d="M9 6l6 6-6 6"/>', back: '<path d="M15 6l-6 6 6 6"/>',
  up: '<path d="M6 15l6-6 6 6"/>', down: '<path d="M6 9l6 6 6-6"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  location_records: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0112 2.5a7 7 0 017 7C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  open_source: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h10M7 16h6"/>',
  prior_reporting: '<path d="M3 12a9 9 0 109-9 9 9 0 00-6.4 2.6L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
  cross_source: '<circle cx="8" cy="9" r="3"/><circle cx="17" cy="9" r="3"/><path d="M2.5 20c.8-3 3-4.5 5.5-4.5S12.7 17 13.5 20M12 17c.9-1 2.6-1.5 5-1.5 2.5 0 4.6 1.5 5 4.5"/>',
  ci_surveillance: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  transit_records: '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 11h14M9 21l-2-4M15 21l2-4"/><circle cx="9" cy="14" r=".6"/><circle cx="15" cy="14" r=".6"/>',
  imagery: '<rect x="3" y="6" width="18" height="13" rx="2"/><circle cx="12" cy="12.5" r="3.5"/><path d="M8 6l1.5-2h5L16 6"/>',
  file: '<path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8l-5-5z"/><path d="M14 3v5h5"/>',
  inbox: '<path d="M3 13l3-8h12l3 8v6a1 1 0 01-1 1H4a1 1 0 01-1-1v-6z"/><path d="M3 13h5l1.5 3h5L16 13h5"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  alert: '<path d="M12 3l9.5 17h-19L12 3z"/><path d="M12 10v4M12 17h.01"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
};
const ic = (name, cls = "") => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name] || ""}</svg>`;

async function api(path, opts = {}) {
  const init = { ...opts, headers: {} };
  if (opts.json !== undefined) { init.body = JSON.stringify(opts.json); init.headers["Content-Type"] = "application/json"; }
  const r = await fetch(path, init);
  let data = {};
  try { data = await r.json(); } catch (_) { /* empty body */ }
  if (!r.ok) { const e = new Error(data.error || r.statusText); e.status = r.status; throw e; }
  return data;
}
function toast(msg, err = false) {
  const t = document.createElement("div");
  t.className = "toast" + (err ? " err" : "");
  t.textContent = msg;
  $("#toasts").appendChild(t);
  setTimeout(() => t.remove(), err ? 6000 : 3200);
}
const loading = `<div class="center"><span class="spin big"></span></div>`;

// ------------------------------------------------------------------ data
const pkg = () => S.packages.find((p) => p.package_id === S.pkgId);
const items = () => S.run?.items || [];
const lastRuling = (it) => { const d = it.finding?.dispositions || []; return d[d.length - 1] || null; };
const isFlag = (it) => FLAGS.has(it.finding?.status);
const current = () => items().find((i) => i.claim.claim_id === S.claimId) || null;
const openFlags = () => items().filter((i) => isFlag(i) && !lastRuling(i));

/* Where a package stands in the workflow, from the server's summary. */
function stageOf(p) {
  if (p.running) return { step: 2, text: "AAVS is reading", tone: "busy" };
  const l = p.latest;
  if (!l) return { step: 1, text: "Ready for a validation read", tone: "todo" };
  if (l.open_flags) return { step: 3, text: `${plural(l.open_flags, "flag")} to rule`, tone: "attn" };
  if (l.released) return { step: 4, text: `Complete · ${plural(l.released, "ruling")} released`, tone: "done" };
  return { step: 4, text: l.flags ? "All flags ruled · ready to release" : "No flags · ready to close", tone: "todo" };
}

async function loadPackages() {
  try { S.packages = await api("/api/packages"); } catch (e) { S.packages = []; if (e.status !== 403) toast(e.message, true); }
}

// ------------------------------------------------------------------ boot & identity
async function boot() {
  S.users = await api("/api/users");
  const s = await api("/api/session");
  if (!s.user) return renderLanding();
  S.session = s;
  await loadHomeData();
  startFollowupPolling();
  if (!can("view_packet")) S.released = await api("/api/released").catch(() => []);
  restoreFromHash();
}
// ------------------------------------------------------------------ welcome screen + secure sign-in (prototype)
const EAGLE_SVG = `<svg class="eagle" viewBox="0 0 200 200" role="img" aria-label="AAVS emblem">
  <defs>
    <linearGradient id="eg-steel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7f9fc"/><stop offset=".45" stop-color="#c3ccd9"/><stop offset="1" stop-color="#6b778c"/></linearGradient>
    <linearGradient id="eg-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6dc8a"/><stop offset=".55" stop-color="#c99a2e"/><stop offset="1" stop-color="#7d5a12"/></linearGradient>
    <linearGradient id="eg-rim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d7dde8"/><stop offset=".5" stop-color="#7f8aa0"/><stop offset="1" stop-color="#3a4357"/></linearGradient>
    <radialGradient id="eg-disc" cx=".4" cy=".35" r=".75"><stop offset="0" stop-color="#16213a"/><stop offset="1" stop-color="#05080f"/></radialGradient>
    <clipPath id="eg-headclip"><path id="eg-head" d="M58 168 C54 138 56 112 68 92 C80 72 102 58 128 56 C146 55 160 61 168 72 L171 78 C160 82 150 85 141 88 C129 93 121 103 118 116 C116 128 118 140 124 152 L116 145 L112 160 L104 148 L98 164 L90 151 L83 166 L76 152 L68 168 L63 156 Z"/></clipPath>
    <path id="eg-text" d="M22 100 a78 78 0 1 1 156 0"/><path id="eg-text2" d="M30 100 a70 70 0 1 0 140 0"/>
  </defs>
  <circle cx="100" cy="100" r="97" fill="url(#eg-disc)" stroke="url(#eg-rim)" stroke-width="3"/>
  <circle cx="100" cy="100" r="88" fill="none" stroke="#c99a2e" stroke-width=".8" opacity=".8"/>
  <g fill="#c99a2e"><path d="M33 128l1.4 2.8 3.1.5-2.2 2.2.5 3.1-2.8-1.5-2.8 1.5.5-3.1-2.2-2.2 3.1-.5zM167 128l1.4 2.8 3.1.5-2.2 2.2.5 3.1-2.8-1.5-2.8 1.5.5-3.1-2.2-2.2 3.1-.5z"/></g>
  <circle class="eg-ring" cx="100" cy="100" r="62" fill="none" stroke="url(#eg-rim)" stroke-width="1.6"/>
  <g class="eg-words" font-family="Orbitron, 'Segoe UI', sans-serif" font-weight="700" fill="#c7cfdc">
    <text font-size="10" letter-spacing="2.4"><textPath href="#eg-text" startOffset="50%" text-anchor="middle">ASSET VALIDATION SYSTEM</textPath></text>
    <text font-size="8.5" letter-spacing="3" dy="8"><textPath href="#eg-text2" startOffset="50%" text-anchor="middle">TRUST NOTHING</textPath></text></g>
  <g transform="translate(100 106) scale(.74) translate(-123 -112)"><g class="eg-bird">
    <use href="#eg-head" fill="url(#eg-steel)"/>
    <g clip-path="url(#eg-headclip)" fill="none" stroke="#56627a" stroke-width="1" opacity=".75">
      <path d="M62 150q7-7 14 0 7-7 14 0 7-7 14 0 7-7 14 0M58 136q7-7 14 0 7-7 14 0 7-7 14 0 7-7 14 0M60 122q7-7 14 0 7-7 14 0 7-7 14 0 7-7 14 0M64 108q7-7 14 0 7-7 14 0 7-7 14 0 7-7 14 0M72 94q7-6 14 0 7-6 14 0 7-6 14 0"/>
      <path d="M84 80q6-5 12 0 6-5 12 0 6-5 12 0M98 68q5-4 10 0 5-4 10 0" opacity=".7"/>
    </g>
    <path d="M166 70 C181 70 192 83 192 99 C192 111 186 120 177 123 C180 114 178 106 171 103 L140 90 C150 85 160 79 166 70 Z" fill="url(#eg-gold)"/>
    <path d="M141 92 L170 104 C168 111 160 114 152 111 L136 101 Z" fill="#8a6414"/>
    <path d="M140 89 L171 103 L139 94 Z" fill="#05080f"/>
    <path d="M118 77 L156 72 L136 82 Z" fill="#1d2638" opacity=".9"/>
    <circle cx="138" cy="77.5" r="5.4" fill="#e3b437" stroke="#05080f" stroke-width="1.6"/>
    <circle cx="139.2" cy="77.3" r="2.5" fill="#05080f"/>
    <path d="M130 84 C134 86 140 86 145 84" stroke="#1d2638" stroke-width="1.4" fill="none"/>
  </g></g>
</svg>`;

let globeRAF = null, globeData = null, clockTimer = null;
const loadGlobeData = () => globeData ? Promise.resolve(globeData)
  : fetch("/static/globe.json").then((r) => r.json()).then((d) => (globeData = d)).catch(() => (globeData = { dots: [], borders: [], scale: 10 }));

function startGlobe(canvas, hud) {
  cancelAnimationFrame(globeRAF);
  const ctx = canvas.getContext("2d"), still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const R2D = Math.PI / 180, tilt = 16 * R2D;
  const cities = [[38.9, -77.0], [51.5, -0.1], [55.8, 37.6], [48.9, 2.4], [52.5, 13.4], [50.1, 14.4], [41.9, 12.5], [59.3, 18.1], [35.7, 139.7], [-33.9, 151.2],
    [1.35, 103.8], [25.2, 55.3], [-23.6, -46.6], [19.4, -99.1], [30.0, 31.2], [64.1, -21.9], [39.9, 116.4], [28.6, 77.2], [-1.3, 36.8], [6.5, 3.4],
    [37.6, 127.0], [-34.6, -58.4], [45.4, -75.7], [33.9, 35.5], [41.0, 28.9], [60.2, 24.9], [-26.2, 28.0], [13.8, 100.5], [49.8, 24.0], [34.0, -118.2]];
  const COLORS = ["200,210,225", "200,210,225", "150,170,200", "220,60,70"];
  let rot = -10, vel = 0.006, last = performance.now(), drag = null;
  const links = [];
  const spawn = (now) => {
    const a = Math.floor(Math.random() * cities.length); let b = a;
    while (b === a) b = Math.floor(Math.random() * cities.length);
    return { a, b, born: now + Math.random() * 1500, life: 2600 + Math.random() * 2600, c: COLORS[Math.floor(Math.random() * COLORS.length)] };
  };
  for (let i = 0; i < 16; i++) links.push(spawn(performance.now() - Math.random() * 4000));
  let cw = 0, ch = 0;
  function size() {
    const d = devicePixelRatio || 1; cw = canvas.clientWidth; ch = canvas.clientHeight;
    canvas.width = Math.round(cw * d); canvas.height = Math.round(ch * d); ctx.setTransform(d, 0, 0, d, 0, 0);
  }
  size(); addEventListener("resize", size);
  canvas.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, rot }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointermove", (e) => { if (drag) rot = drag.rot + (e.clientX - drag.x) * 0.25; });
  canvas.addEventListener("pointerup", () => (drag = null));
  function proj(lat, lon, cx, cy, r) {
    const la = lat * R2D, lo = (lon + rot) * R2D, cl = Math.cos(la);
    const x = cl * Math.sin(lo), y = Math.sin(la), z = cl * Math.cos(lo);
    return [cx + x * r, cy - (y * Math.cos(tilt) - z * Math.sin(tilt)) * r, y * Math.sin(tilt) + z * Math.cos(tilt)];
  }
  function slerp(a, b, t) {
    const v = ([la, lo]) => [Math.cos(la * R2D) * Math.cos(lo * R2D), Math.cos(la * R2D) * Math.sin(lo * R2D), Math.sin(la * R2D)];
    const A = v(a), B = v(b), d = Math.acos(Math.min(1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2])) || 1e-6;
    const s1 = Math.sin((1 - t) * d) / Math.sin(d), s2 = Math.sin(t * d) / Math.sin(d);
    const p = [A[0] * s1 + B[0] * s2, A[1] * s1 + B[1] * s2, A[2] * s1 + B[2] * s2];
    return [Math.asin(p[2] / Math.hypot(...p)) / R2D, Math.atan2(p[1], p[0]) / R2D, 1 + Math.sin(Math.PI * t) * 0.18 * d];
  }
  function frame(now) {
    if (!canvas.isConnected) { removeEventListener("resize", size); return; }
    const dt = Math.min(64, now - last); last = now;
    if (!still && !drag) rot += dt * vel;
    if (canvas.clientWidth !== cw || canvas.clientHeight !== ch) size();
    const w = cw, hgt = ch, cx = w / 2, cy = hgt / 2, r = Math.min(w, hgt) * 0.4;
    ctx.clearRect(0, 0, w, hgt);
    const halo = ctx.createRadialGradient(cx, cy, r * .9, cx, cy, r * 1.32);
    halo.addColorStop(0, "rgba(120,140,170,.16)"); halo.addColorStop(1, "rgba(120,140,170,0)");
    ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(cx, cy, r * 1.32, 0, Math.PI * 2); ctx.fill();
    const body = ctx.createRadialGradient(cx - r * .4, cy - r * .45, r * .05, cx, cy, r);
    body.addColorStop(0, "#1a2333"); body.addColorStop(.7, "#0a0f18"); body.addColorStop(1, "#04060a");
    ctx.fillStyle = body; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    const g = globeData, k = g ? g.scale : 10;
    if (g) {
      // Country borders and coastlines.
      ctx.lineWidth = .7;
      for (const line of g.borders) {
        ctx.beginPath(); let pen = false, zsum = 0, n = 0;
        for (let i = 0; i < line.length; i += 2) {
          const [x, y, z] = proj(line[i] / k, line[i + 1] / k, cx, cy, r);
          if (z > 0) { pen ? ctx.lineTo(x, y) : ctx.moveTo(x, y); pen = true; zsum += z; n++; } else pen = false;
        }
        if (n) { ctx.strokeStyle = `rgba(170,185,205,${0.12 + 0.4 * zsum / n})`; ctx.stroke(); }
      }
      // Land as halftone dots.
      for (let i = 0; i < g.dots.length; i += 2) {
        const [x, y, z] = proj(g.dots[i] / k, g.dots[i + 1] / k, cx, cy, r); if (z <= 0) continue;
        ctx.fillStyle = `rgba(205,215,230,${0.1 + z * 0.5})`; const s = 0.8 + z * 0.9; ctx.fillRect(x - s / 2, y - s / 2, s, s);
      }
    }
    // Network links that blink in, pulse across and fade out.
    let active = 0;
    links.forEach((L, idx) => {
      const t = (now - L.born) / L.life;
      if (t > 1) { links[idx] = spawn(now); return; }
      if (t < 0) return;
      active++;
      const fade = Math.min(1, t * 6, (1 - t) * 6), blink = 0.75 + 0.25 * Math.sin(now / 90 + idx);
      ctx.beginPath(); let pen = false;
      for (let s = 0; s <= 48; s++) {
        const [la, lo, lift] = slerp(cities[L.a], cities[L.b], s / 48), [x, y, z] = proj(la, lo, cx, cy, r);
        const X = cx + (x - cx) * lift, Y = cy + (y - cy) * lift;
        if (z > -0.15) { pen ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); pen = true; } else pen = false;
      }
      ctx.strokeStyle = `rgba(${L.c},${0.55 * fade * blink})`; ctx.lineWidth = 1.2; ctx.stroke();
      const head = Math.min(1, t * 1.6), [la, lo, lift] = slerp(cities[L.a], cities[L.b], head), [x, y, z] = proj(la, lo, cx, cy, r);
      if (z > 0) { ctx.fillStyle = `rgba(255,255,255,${fade})`; ctx.beginPath(); ctx.arc(cx + (x - cx) * lift, cy + (y - cy) * lift, 2, 0, Math.PI * 2); ctx.fill(); }
      for (const c of [cities[L.a], cities[L.b]]) {
        const [px, py, pz] = proj(c[0], c[1], cx, cy, r); if (pz <= 0) continue;
        ctx.fillStyle = `rgba(${L.c},${fade})`; ctx.beginPath(); ctx.arc(px, py, 2.2, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = `rgba(${L.c},${fade * (1 - ((now / 1200) % 1))})`; ctx.beginPath(); ctx.arc(px, py, 3 + 8 * ((now / 1200) % 1), 0, Math.PI * 2); ctx.stroke();
      }
    });
    ctx.strokeStyle = "rgba(170,185,205,.35)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    // Scanner: a thin red arc sweeping the rim.
    const sa = (now / 2400) % (Math.PI * 2);
    ctx.strokeStyle = "rgba(220,60,70,.55)"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(cx, cy, r + 10, sa, sa + 0.5); ctx.stroke();
    ctx.strokeStyle = "rgba(220,60,70,.18)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, r + 10, 0, Math.PI * 2); ctx.stroke();
    if (hud) {
      const lon = ((((-rot) % 360) + 540) % 360) - 180;
      hud.textContent = `CENTER ${(16).toFixed(2)}°N ${Math.abs(lon).toFixed(2)}°${lon < 0 ? "W" : "E"} · LINKS ${active}`;
    }
    if (!still) globeRAF = requestAnimationFrame(frame);
  }
  loadGlobeData().then(() => { globeRAF = requestAnimationFrame(frame); });
}

function utcClock(el) {
  clearInterval(clockTimer);
  const tick = () => { if (!el.isConnected) return clearInterval(clockTimer); el.textContent = new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC"; };
  tick(); clockTimer = setInterval(tick, 1000);
}
function preShell(inner, cls = "") {
  document.body.classList.add("pre");
  $("#nav").innerHTML = ""; $("#topActions").innerHTML = "";
  $("#stage").className = "stage";
  $("#stage").innerHTML = `<div class="pre-wrap ${cls}">
    <canvas class="globe" aria-hidden="true"></canvas><div class="pre-sweep" aria-hidden="true"></div>
    <div class="hud h-tl"><span>AAVS</span><b>//</b><span>SECURE TERMINAL</span></div><div class="hud h-tr" id="hudClock"></div>
    <div class="hud h-bl" id="hudGlobe"></div><div class="hud h-br">TEAM PROVENANCE · INTA 689 · SYNTHETIC DATA</div>
    ${inner}</div>`;
  startGlobe($(".globe"), $("#hudGlobe")); utcClock($("#hudClock"));
}
function renderLanding() {
  S.session = null;
  preShell(`<div class="landing-in">
      ${EAGLE_SVG}
      <p class="l-kicker"><span>Validation Directorate · Restricted Terminal</span></p>
      <h1 class="l-title">AAVS</h1>
      <p class="l-sub">Automated Asset Validation System</p>
      <p class="l-lede">Trust nothing. Verify everything.</p>
      <button class="l-enter" data-act="enter">Enter system <span aria-hidden="true">→</span></button>
    </div>`, "landing");
}
// Enter: the landing content and globe pull away behind a gradient wipe, then the sign-in terminal comes up.
function leaveLanding() {
  const wrap = $(".pre-wrap");
  if (!wrap || matchMedia("(prefers-reduced-motion: reduce)").matches) return renderPicker();
  wrap.classList.add("leaving");
  setTimeout(renderPicker, 750);
}
// PROTOTYPE: demo order, with why each identity exists. Signed-in identities are ticked off for this browser tab.
const DEMO_ORDER = ["u.co", "u.vo", "u.cos", "u.cmo", "u.ci", "u.co22"];
const DEMO_WHY = {
  "u.co": "Runs GS/AMBERLINE (A-017) · files the meeting package",
  "u.vo": "Cleared for both assets · AAVS reads the package; rules on every flag",
  "u.cos": "Accountable officer · second review of dismissals; decides the next meeting",
  "u.cmo": "Decides whether each intelligence report goes out to customers",
  "u.ci": "Optional · same job as step 2, cleared for AMBERLINE only · shows need-to-know limits",
  "u.co22": "Optional · runs GS/TINDERBOX (A-022) only · sees nothing about AMBERLINE",
};
function demoDone() { try { return JSON.parse(sessionStorage.getItem("aavsDemoDone") || "[]"); } catch (_) { return []; } }
function markDemoDone(uid) { try { const d = demoDone(); if (!d.includes(uid)) sessionStorage.setItem("aavsDemoDone", JSON.stringify([...d, uid])); } catch (_) {} }
function renderPicker() {
  S.session = null;
  const rank = (u) => (DEMO_ORDER.indexOf(u.user_id) + 1) || 99;
  const done = demoDone(), users = [...S.users].sort((a, b) => rank(a) - rank(b));
  const nextUp = users.find((u) => !done.includes(u.user_id))?.user_id;
  const opts = users.map((u, i) => `
    <button class="t-opt ${done.includes(u.user_id) ? "done" : ""} ${u.user_id === nextUp && done.length ? "next" : ""}" data-user="${h(u.user_id)}" style="--i:${i}">
      <span class="t-step">${done.includes(u.user_id) ? "✓" : rank(u) < 99 ? rank(u) : ""}</span>${avatarFor(u)}
      <span><b>${h(u.name)}</b><span>${h(DEMO_WHY[u.user_id] || persona(u).job || ROLE_LABEL[u.role] || u.role)}</span></span>
      ${u.user_id === nextUp && done.length ? `<em class="t-next">Next up</em>` : `<i aria-hidden="true">›</i>`}</button>`).join("");
  preShell(`<div class="term">
      <div class="term-h"><span class="dot"></span>IDENTITY SELECTION<span class="term-id">${h(String(S.users.length).padStart(2, "0"))} PROFILES</span></div>
      <h2>Who's signing in?</h2>
      <p class="term-p">Listed in demo order. <b>Why two case officers and two validation officers?</b> Each officer is cleared only for certain assets (compartments, need-to-know). Steps 5 and 6 sign in as officers with narrower clearance to show what they cannot see.</p>
      <button class="t-story" data-act="prestory">${ic("book")}<span><b>Start here: the story</b><span>Two sources, what changed this autumn, and the question the Station faces</span></span><i aria-hidden="true">›</i></button>
      <div class="t-list">${opts}</div>
      <button class="t-restart" data-act="restartdemo">${ic("refresh")} Restart demo <span>clear everything done in this demo and start again</span></button>
      <button class="linkbtn t-back" data-act="tolanding">‹ Back</button></div>`, "auth");
  setTimeout(() => guideRender(), 50);
}
function preStory() {
  document.querySelector("#prestory")?.remove();
  document.body.insertAdjacentHTML("beforeend", `<div id="prestory" class="prestory" role="dialog" aria-label="The story">${storyPage(true)}</div>`);
  document.getElementById("prestory").scrollTop = 0; guideRender();
}
function renderPassphrase(userId) {
  const u = S.users.find((x) => x.user_id === userId);
  if (!u) return renderPicker();
  S.pendingUser = userId;
  preShell(`<form class="term pass" id="passForm" autocomplete="off">
      <div class="term-h"><span class="dot"></span>AUTHENTICATION<span class="term-id">${h(u.user_id.toUpperCase())}</span></div>
      <div class="pass-who">${avatarFor(u)}
        <span><b>${h(u.name)}</b><span>${h(ROLE_LABEL[u.role] || u.role)} · compartments ${h(u.compartments.join(", "))}</span></span></div>
      <label for="passphrase">Passphrase</label>
      <input id="passphrase" name="passphrase" type="password" placeholder="••••••••" autocomplete="off" required>
      <button class="l-enter wide" type="submit">Authenticate</button>
      <div class="auth-status" id="authStatus" aria-live="polite"></div>
      <p class="pass-note">Demo build: any passphrase is accepted and nothing is stored. A deployment would bind to Station PKI.</p>
      <button type="button" class="linkbtn t-back" data-act="pickback">‹ Choose a different identity</button>
    </form>`, "auth");
  $("#passphrase").focus();
}
async function authenticate() {
  const st = $("#authStatus"), u = S.users.find((x) => x.user_id === S.pendingUser), quick = matchMedia("(prefers-reduced-motion: reduce)").matches;
  $("#passForm").classList.add("busy");
  const say = (html, cls) => { st.className = "auth-status " + (cls || ""); st.innerHTML = html; };
  say(`<span class="bar"><i></i></span>VERIFYING CREDENTIALS`);
  if (!quick) await new Promise((r) => setTimeout(r, 900));
  let sess;
  try { sess = await api("/api/session", { method: "POST", json: { user_id: S.pendingUser, passphrase: $("#passphrase")?.value || "" } }); }
  catch (e) { $("#passForm").classList.remove("busy"); say(`ACCESS DENIED · ${h(e.message.toUpperCase())}`, "bad"); $("#passphrase").value = ""; $("#passphrase").focus(); return; }
  say(`ACCESS GRANTED · ${h((ROLE_LABEL[u?.role] || "").toUpperCase())}`, "ok");
  if (!quick) await new Promise((r) => setTimeout(r, 650));
  cancelAnimationFrame(globeRAF); clearInterval(clockTimer);
  document.body.classList.remove("pre");
  return signIn(S.pendingUser, sess);
}
async function signIn(userId, sess) {
  closeOverlays(); clearInterval(S.poll);
  S.session = sess || await api("/api/session"); S.moves = {}; if (typeof watchStop === "function") watchStop();
  if (!S.session?.user) return renderPicker();
  // Leave the sign-in screen on every path in (the demo tips' "Go" signs in without the passphrase form).
  document.body.classList.remove("pre"); cancelAnimationFrame(globeRAF); clearInterval(clockTimer);
  Object.assign(S, { view: "home", pkgId: null, run: null, runId: null, docs: null, claimId: null, drafts: {}, relDraft: {},
    released: null, relPkg: null, network: null, audit: null, progress: null });
  await loadHomeData();
  render();
  startFollowupPolling();
  if (!sess) return;
  markDemoDone(userId);
  briefModal();      // PROTOTYPE: situation briefing right after sign-in
}

// ------------------------------------------------------------------ navigation
async function go(view) {
  if (view === "watch") return openWatch();
  S.view = view;
  if (view === "network" && !S._keepNetFilter) S.netFilter = null;
  if (view === "audit") S.auditF = { cat: S.session.user.role === "chief_of_station" ? "sensitive" : "all", who: "", asset: "", period: "all", hideRoutine: true };
  S._keepNetFilter = false;
  if (view !== "followups") S.fuFocus = null;
  if (view === "home") { S.pkgId = null; clearInterval(S.poll); await loadPackages(); }
  render();
  try {
    if (view === "released") S.released = await api("/api/released");
    if (view === "network") { S.network = await api("/api/network"); S.ciInd = await api("/api/network/indicators").catch(() => null); render(); }
    if (view === "audit") S.audit = await api("/api/audit");
    if (view === "home") await loadHomeData();
    if (view === "flow") { await Promise.all([loadFlow(), loadPackages()]); }
    if (view === "followups") { await Promise.all([loadThreads(), loadPackages(), isField() ? api("/api/released").then((r) => (S.released = r)).catch(() => (S.released = [])) : null]); }
    if (view === "standards" && !S.standards) S.standards = await api("/api/standards");
    if (view === "standards" && can("view_audit")) S.metrics = await api("/api/metrics").catch(() => null);
    if (view === "sources") await loadCatalog();
    if (view === "agent") { S.agentCard = await api("/api/agent-controls"); if (!S.packages?.length) await loadPackages().catch(() => {}); }
  } catch (e) { toast(e.message, true); }
  render();
}

async function openPackage(id, step) {
  if (!can("view_packet")) { S.relPkg = id; return go("released"); }
  clearInterval(S.poll);
  Object.assign(S, { view: "pkg", pkgId: id, run: null, runId: null, docs: null, docTab: 0, claimId: null, relDraft: {}, progress: null, triage: undefined, fOpen: null, fFilter: "all", mcSel: null, trOpen: null, ckTab: null, ckSel: null, rpSel: null, rpOrder: null, dw: null, chg: null, pkSub: null, catF: null, pkTab: null });      // a package always opens on its findings list
  const p = pkg();
  S.step = step || stageOf(p).step;
  $("#stage").innerHTML = loading; renderTop();
  if (p.running) { S.runId = p.running.run_id; startPolling(S.runId); }
  else if (p.latest) await openRun(p.latest.run_id);
  await loadObs(p.asset_id);
  await setStep(S.step);
}

async function setStep(n) {
  if (n >= 3 && !S.run) n = pkg()?.running ? 2 : 1;
  if (n === 2 && !S.run && !pkg()?.running) n = 1;
  S.step = n;
  if (n === 1 && !S.docs) { try { S.docs = await api(`/api/packages/${S.pkgId}/documents`); } catch (e) { toast(e.message, true); S.docs = []; } }
  if (n === 3 && !current()) S.claimId = (openFlags()[0] || items()[0])?.claim.claim_id || null;
  render();
  $(".pkg-body")?.scrollTo({ top: 0 });
}

async function openRun(runId) {
  S.runId = runId;
  try { S.run = await api(`/api/runs/${runId}`); S.claimId = null; S.relDraft = {}; }
  catch (e) { S.run = null; toast(e.message, true); }
  await loadTrace(runId);
  await loadAsks(runId);
}

// ------------------------------------------------------------------ runs
// Class demo: before the first read of a packet, choose a live read or the recorded read of the identical sample packet.
function runChoice() {
  const m = $("#modeSel")?.value, live = !m || isAI(m);
  overlay(`<div class="modal run-choice" role="dialog" aria-labelledby="rc-t"><header><h3 id="rc-t">How should AAVS read this packet?</h3><button class="btn ghost icon" data-act="close">${ic("x")}</button></header>
    <div class="body"><div class="rc-grid">
      <button class="rc-card live" data-act="runlive"><span class="rc-ic">${ic("bolt")}</span><b>${live ? "Run it live with Claude" : "Run it now (rules only)"}</b>
        <span>${live ? "A real read, right now. Claude pulls out every claim, chooses which Station records can test each one, and runs the checks while you watch." : "The fast rules-only engine, no AI. Useful for testing."}</span>
        <em>${live ? "About 3–4 minutes · every query logged" : "A few seconds"}</em></button>
      <button class="rc-card rec" data-act="runrec"><span class="rc-ic">${ic("play")}</span><b>Use the recorded read</b>
        <span>The same 17 Nov packet, read by AAVS with Claude on Mon 16 Nov. Opens instantly, and you can replay the scan to show how it worked.</span>
        <em>Instant · marked RECORDED on every screen</em></button></div>
      <p class="hint rc-note">${ic("info")} The recorded read only attaches if these files are word-for-word the 17 Nov sample packet; attaching it is written to the audit log. You can still run a live read afterwards.</p></div></div>`);
}
async function attachRecorded(btn) {
  btn.disabled = true; btn.querySelector("em").textContent = "Attaching…";
  try {
    await api(`/api/packages/${S.pkgId}/recorded-read`, { method: "POST" });
    try { const ss = await api("/api/session"); S.session.demo_state = ss.demo_state; } catch (_) {}
    closeOverlays(); await loadPackages(); await openPackage(S.pkgId, 2);
    if (!S.trace && S.run) await loadTrace(S.run.run.run_id);
    scanReplayStart();
  } catch (e) { btn.disabled = false; btn.querySelector("em").textContent = "Instant · marked RECORDED on every screen"; toast(e.message, true); }
}
async function startRun(forced) {
  const mode = forced || $("#modeSel")?.value || null;
  try {
    const r = await api(`/api/packages/${S.pkgId}/runs`, { method: "POST", json: { mode } });
    S.runId = r.run_id; S.run = null; S.step = 2; S.progress = { elapsed_s: 0, claims: 0, checks: 0, findings: 0 };
    const p = pkg(); if (p) p.running = { run_id: r.run_id, mode: mode || S.session.agent_mode };
    render(); startPolling(r.run_id);
  } catch (e) { toast(e.message, true); }
}
function startPolling(runId) {
  clearInterval(S.poll);
  const tick = async () => {
    try {
      const st = await api(`/api/runs/${runId}/status`);
      S.progress = st;
      if (st.status === "running") await loadTrace(runId);
      if (st.status === "complete" || st.status === "failed") {
        clearInterval(S.poll); S.poll = null; S.progress = null;
        await loadPackages();
        if (st.status === "complete") {
          await openRun(runId);
          toast(`Validation read complete · ${plural(items().filter(isFlag).length, "flag")} for your review`);
          S.step = 2;
        } else {
          toast(`Validation read failed: ${st.error || "unknown error"}. Nothing was marked clean.`, true);
          const p = pkg(); if (p?.latest) await openRun(p.latest.run_id);
          S.step = S.run ? 2 : 1;
          if (S.step === 1 && !S.docs) S.docs = await api(`/api/packages/${S.pkgId}/documents`).catch(() => []);
        }
        if (S.view === "pkg") render();
      } else if (S.view === "pkg" && S.step === 2) {
        renderMain();
        const l = $(".wl-live .wl"); if (l) l.scrollTop = l.scrollHeight;     // keep the newest step in view during a live read
      }
    } catch (e) { clearInterval(S.poll); toast(e.message, true); }
  };
  tick(); S.poll = setInterval(tick, 1500);
}

// ------------------------------------------------------------------ render: chrome
function render() {
  if (!S.session) return renderPicker();
  // Keep the place in the address bar so a reload returns to the same package and step.
  const hash = S.view === "pkg" ? `#/pkg/${S.pkgId}/${S.step}` : S.view === "home" ? "#/" : S.view === "source" ? `#/source/${S.sourceId}` : `#/${S.view}`;
  if (location.hash !== hash) history.replaceState(null, "", hash);
  renderTop(); renderMain();
  if (typeof guideRender === "function") guideRender();
}
function restoreFromHash() {
  const [, view, id, step] = location.hash.split("/");
  if (view === "pkg" && can("view_packet") && S.packages.some((p) => p.package_id === id)) return openPackage(id, +step || undefined);
  if (["released", "network", "audit"].includes(view) && can(`view_${view}`)) return go(view);
  if (view === "sources" && !(can("view_packet") || can("view_network"))) return go("home");
  if (view === "packages" && !can("view_packet")) return go("home");
  if (["packages", "followups", "standards", "sources", "brief", "flow", "story", "agent", "watch"].includes(view)) return go(view);
  if (view === "source" && id && can("view_network")) return openSource(decodeURIComponent(id));
  render();
}

// What each page under "More" is for, and whether the class demo uses it.
const MORE_INFO = {
  audit: ["demo", "Every action and who took it: the closing proof"], network: ["demo", "Two sources telling the same stories"], followups: ["demo", "Messages between the station and the case officer"],
  standards: ["demo", "How AAVS meets the PRD guardrails"], watch: ["demo", "Where the records place the asset, played back"], released: ["demo", "Rulings the validation officer sent you"],
  brief: ["ref", "The situation briefing"], flow: ["ref", "The whole Station workflow, with live counts"], sources: ["ref", "What each Station record source holds"],
  packages: ["ref", "Every meeting packet"], agent: ["ref", "What the AI agent may and may not do"],
};
function renderTop() {
  const field = isField(), waiting = (S.threads || []).filter((t) => t.status === "open" && t.waiting_on === (field ? "field" : "station")).length;
  const tabs = [
    ["home", "Home"], ["brief", "Briefing"], ["flow", "Operations"], can("view_packet") && ["packages", "Packets"],
    !can("view_packet") && !field && can("view_released") && ["released", "Released to you"],
    ["followups", `Follow-ups${waiting ? `<span class="tcount">${waiting}</span>` : ""}`],
    can("view_network") && ["network", "Network view"], (can("view_packet") || can("view_network")) && ["sources", "Sources"], can("view_audit") && ["audit", "Audit log"], (S.session.user.role === "validation_officer" || S.session.user.role === "chief_of_station") && ["watch", "Live watch"], ["agent", "Agent controls"], ["standards", "Guardrails and standards"],
  ].filter(Boolean);
  const active = S.view === "pkg" ? "packages" : S.view === "source" ? "network" : S.view;
  // v2: each role keeps its two or three working tabs; everything else sits under "More".
  const role = S.session.user.role;
  const main = { validation_officer: ["home", "packages", "watch", "agent"], case_officer: ["home", "followups", "agent"], chief_of_station: ["home", "network", "watch", "audit", "agent"], cmo: ["home", "released", "agent"] }[role] || ["home"];
  const prim = tabs.filter(([v]) => main.includes(v)), more = tabs.filter(([v]) => !main.includes(v));
  const moreOn = more.some(([v]) => v === active);
  $("#nav").innerHTML = prim.map(([v, t]) => `<button class="tab ${active === v ? "on" : ""}" data-view="${v}">${t}</button>`).join("")
    + (more.length ? `<div class="tab-more"><button class="tab ${moreOn ? "on" : ""}" data-act="moremenu" aria-haspopup="true">${moreOn ? h(more.find(([v]) => v === active)[1].replace(/<[^>]+>/g, "")) : "More"} ${ic("down")}</button>
      <div class="more-menu" hidden>${[["demo", "Used in the demo"], ["ref", "Reference"]].map(([g, gt]) => { const list = more.filter(([v]) => (MORE_INFO[v] || ["ref"])[0] === g);
        return list.length ? `<div class="mm-g">${gt}</div>${list.map(([v, t]) => `<button class="mm-i ${active === v ? "on" : ""}" data-view="${v}"><span>${t}</span>${MORE_INFO[v] ? `<em>${h(MORE_INFO[v][1])}</em>` : ""}</button>`).join("")}` : ""; }).join("")}</div></div>` : "");
  const u = S.session.user;
  $("#topActions").innerHTML = `
    ${can("upload") && S.session.user.role !== "cmo" ? `<button class="btn" data-act="upload">${ic("upload")}<span class="hide-sm">Upload package</span></button>` : ""}
    ${bellButton()}
    <button class="who" data-act="who">${avatarFor(u)}
      <span class="meta"><b>${h(persona(u).title)}</b><span>${h(persona(u).abbr)} · ${h(u.compartments.join(", "))}</span></span></button>`;
}

function renderMain() {
  renderOps();
  const st = $("#stage");
  const fixed = S.view === "pkg" && S.step === 3 && S.run && S.triage === false;
  st.className = "stage" + (fixed ? " fixed" : "");
  if (S.view === "home") st.innerHTML = homeDash();
  else if (S.view === "pkg") {
    const keep = $(".focus")?.scrollTop || 0, keepNav = $(".navlist")?.scrollTop || 0;
    st.innerHTML = packageView();
    if (S._keepScroll && $(".focus")) $(".focus").scrollTop = keep;
    if ($(".navlist")) $(".navlist").scrollTop = keepNav;
    S._keepScroll = false;
    $(".nrow.on")?.scrollIntoView({ block: "nearest" });
  } else st.innerHTML = { released: releasedPage, network: networkPage, audit: auditPage, source: sourcePage, packages: packagesPage, followups: followupsPage, brief: briefPage, story: storyPage, flow: flowPage, standards: standardsPage, sources: sourcesPage, agent: agentPage, watch: watchPage }[S.view]();
  initLeafletMap();
  initProfileMap();
  initCoMap();
  initMeetMap();
  if (S.view === "watch") { initWatch(); } else if (W.timer) watchStop();
}

// ------------------------------------------------------------------ home
function packagesPage() {
  const packetRole = can("view_packet");
  const groups = {};
  for (const p of S.packages) (groups[p.asset_id] ||= { name: p.cryptonym, items: [] }).items.push(p);
  const body = Object.entries(groups).map(([aid, g]) => `
    <section class="asset"><div class="asset-h">${can("view_network") ? `<button class="linkbtn strong" data-act="source" data-src="${h(aid)}" title="Open source profile">${h(g.name || aid)}</button>` : `<b>${h(g.name || aid)}</b>`}<span>${h(aid)}</span></div>
      ${g.items.map((p) => packetRole ? pkgCard(p) : pkgCardLimited(p)).join("")}</section>`).join("");
  const empty = `<div class="card emptycard"><span class="glyph">${ic("inbox")}</span><h3>No packages in your compartments</h3>
    <p>${can("upload") ? "Upload an Ops Cable and its FIRs to begin." : "Nothing to show yet."}</p>
    ${can("upload") ? `<button class="btn primary" data-act="upload">${ic("upload")} Upload package</button>` : ""}</div>`;
  return `<div class="page narrow">
    <div class="page-head"><div><h1>Meeting packages</h1>
      <p>${packetRole ? "Each package moves through three steps: intake, the AAVS findings (where you rule on each flag), and release. Pick one to continue where it stands."
        : "Packages for your assets. You see findings only after a validation officer has ruled on them and released them to you."}</p></div></div>
    ${body || empty}
  </div>`;
}
function statusBar(l) {
  const total = l.findings || 1;
  return `<span class="statusbar">${ORDER.filter((s) => l.counts[s]).map((s) => `<i class="s-${s}" style="width:${(l.counts[s] / total) * 100}%"></i>`).join("")}</span>`;
}
function pkgCard(p) {
  const st = stageOf(p);
  const cta = { 1: "Start", 2: "View progress", 3: "Rule on flags", 4: st.tone === "done" || !p.latest?.flags ? "Open" : "Release" }[st.step];
  return `<div class="pcard" data-pkg="${h(p.package_id)}" role="button" tabindex="0">
    <div class="pc-a"><div class="pc-date">${h(fmtDate(p.meeting_date))}</div>
      <div class="pc-sub"><span class="mono">${h(p.package_id)}</span> · ${plural(p.documents.length, "document")}</div></div>
    <div class="pc-b"><div class="pc-stage ${st.tone}">${st.tone === "busy" ? '<span class="spin"></span> ' : ""}${h(["Intake", "AAVS findings", "AAVS findings", "Release"][st.step - 1])} (step ${[1, 2, 2, 3][st.step - 1]} of 3) · ${h(st.text)}</div>
      ${p.synopsis ? `<div class="pc-syn">${h(p.synopsis)}</div>` : ""}
      ${p.latest ? `${statusBar(p.latest)}<div class="pc-counts">${modeChip(p.latest.mode)} ${countsText(p.latest.counts)}</div>` : ""}</div>
    <span class="btn ${st.tone === "done" ? "" : "primary"} sm">${cta} ${ic("right")}</span></div>`;
}
function pkgCardLimited(p) {
  const n = (S.released || []).filter((r) => r.package_id === p.package_id).length;
  return `<div class="pcard" data-pkg="${h(p.package_id)}" role="button" tabindex="0">
    <div class="pc-a"><div class="pc-date">${h(fmtDate(p.meeting_date))}</div>
      <div class="pc-sub"><span class="mono">${h(p.package_id)}</span> · ${plural(p.documents.length, "document")}</div></div>
    <div class="pc-b">${p.synopsis ? `<div class="pc-syn">${h(p.synopsis)}</div>` : ""}<div class="pc-stage ${n ? "attn" : ""}">${n ? `${plural(n, "finding")} released to you` : "Nothing released to you yet"}</div></div>
    ${n ? `<span class="btn sm">View ${ic("right")}</span>` : ""}</div>`;
}

// ------------------------------------------------------------------ package view: header + stepper
function packageView() {
  const p = pkg();
  if (!p) return loading;
  const run = S.run, its = items();
  const flags = its.filter(isFlag), open = openFlags(), ruled = its.filter(lastRuling);
  const released = ruled.filter((i) => lastRuling(i).release_to.length);
  const subs = [
    plural(p.documents.length, "document"),
    p.running ? "Reading…" : run ? `${plural(its.length, "claim")} · ${dur(run.run.duration_s)}` : "Not started",
    !run ? "" : flags.length ? `${flags.length - open.length} of ${flags.length} flags ruled` : "No flags",
    !run ? "" : released.length ? `${released.length} released` : "Nothing released",
  ];
  const done = [true, !!run && !p.running, !!run && !open.length, !!run && !open.length && released.length > 0];
  const avail = [true, !!run || !!p.running, !!run, !!run];
  subs[1] = p.running ? "Reading…" : !run ? "Not started" : flags.length ? `${plural(its.length, "claim")} · ${flags.length - open.length} of ${flags.length} flags ruled` : `${plural(its.length, "claim")} · no flags`;
  done[1] = !!run && !p.running && !open.length;
  // v3 (simpler): four plain steps. 1 what was filed, 2 what AAVS checked, 3 your rulings, 4 release.
  subs[1] = p.running ? "Reading…" : !run ? "Not started" : `${plural(its.length, "claim")} checked · ${plural(flags.length, "flag")}`;
  done[1] = !!run && !p.running;
  subs[2] = !run ? "" : flags.length ? `${flags.length - open.length} of ${flags.length} flags ruled` : "No flags";
  done[2] = !!run && !open.length;
  const stepper = STEPS.map((t, i) => `
    <button class="step ${S.step === i + 1 ? "on" : ""} ${done[i] ? "done" : ""}" data-step="${i + 1}" ${avail[i] ? "" : "disabled"} ${i === 2 ? 'data-act="totriage"' : ""}>
      <span class="num">${done[i] ? ic("check") : i + 1}</span><span class="st-t"><b>${t}</b><span>${h(subs[i])}</span></span></button>`).join('<span class="conn"></span>');
  // v4: one packet page. Before a read: what was filed (and start the read). During: the live scan. After: the packet page.
  const body = !run && !p.running ? stepIntake(p) : p.running && (!S.run || S.runId === p.running.run_id) ? stepRead(p)
    : S.pkSub === "release" ? `<div class="col-wrap pk-back"><button class="btn ghost" data-act="pkback">${ic("back")} Back to the packet</button></div>${stepRelease()}`
    : S.step === 3 && S.triage === false ? stepReview() : packetPage(p, run.run);
  return `<div class="pkgview">
    <div class="pkg-head"><div class="ph-row"><button class="crumb" data-view="packages">${ic("back")} Packages</button>
        <h1>${h(p.cryptonym || p.asset_id)} · ${h(fmtDate(p.meeting_date))}</h1><span class="mono ph-id hide-sm">${h(p.package_id)}</span>
</div>
      ${routeTracker(p)}</div>
    ${suspiciousBanner()}
    <div class="pkg-body ${S.step === 3 && run && S.triage === false ? "review" : ""}">${body}</div></div>`;
}
function modeSelect() {
  return `<select class="select" id="modeSel" title="Which AI engine runs the read">${Object.entries(S.session.mode_labels).filter(([k]) => S.session.ai_reads !== false || !isAI(k))
    .map(([k, v]) => `<option value="${k}" ${k === S.session.agent_mode ? "selected" : ""}>${h(v)}</option>`).join("")}</select>`;
}

// ------------------------------------------------------------------ step 1: intake
function stepIntake(p) {
  if (!S.docs) return loading;
  const d = S.docs[S.docTab] || S.docs[0];
  const tabs = S.docs.map((x, i) => `<button class="doctab ${i === S.docTab ? "on" : ""}" data-doc-tab="${i}">${ic("file")}
      <span><b>${x.doc_type === "OPS_CABLE" ? "Ops cable" : "FIR"}</b><span>${h(x.doc_ref || x.filename)}</span></span></button>`).join("");
  const next = S.run || p.running
    ? `<button class="btn primary" data-step="2">${p.running ? "View progress" : "See the AAVS read"} ${ic("right")}</button>`
    : "";
  const canRun = !S.run && !p.running && can("run_validation");
  return `<div class="col-wrap">
    ${canRun ? `<div class="card next-step go"><div class="ns-t"><span class="ns-k">Your next step</span><b>Run AAVS on this packet</b>
        <span>AAVS reads the cable and FIR below, picks which of the Station's seven record sources can test each claim, and checks them. About 3 minutes with Claude; every query is logged.</span></div>
        <div class="ns-run"><label class="hint" for="modeSel">Engine</label>${modeSelect()}<button class="btn primary lg" data-act="run">${ic("play")} Run AAVS</button></div></div>` : ""}
    <div class="lead"><h2>What was filed</h2><p>These are the original records for this meeting. They are read-only from the moment they are ingested, and every line is numbered so any later flag traces to the exact sentence.</p></div>
    <div class="doctabs">${tabs}</div>
    <div class="card">${d ? `${DOC_KEY}${S.run ? `<p class="hint doc-claims-hint">${pv("aavs")} Tags under a line show what AAVS made of it. Click one to open that claim.</p>` : ""}<div class="source full">${d.lines.map((l) => docLine(l, false) + lineClaims(d, l.line_no)).join("")}</div>
      <div class="source-foot"><span>${pv("filed")} ${ic("lock")} Original record · read-only</span><span>${d.lines.length} lines</span></div>` : ""}</div>
    ${canRun ? "" : `<div class="actions"><span class="hint"></span>${next}</div>`}
  </div>`;
}

// ------------------------------------------------------------------ step 2: agent read
function stepRead(p) {
  if (p.running && (!S.run || S.runId === p.running.run_id)) {
    const st = S.progress || { elapsed_s: 0, claims: 0, checks: 0, findings: 0 };
    const phase = !st.claims ? 0 : !st.findings ? 1 : 2;
    const rows = [["Reading the cables and extracting claims", st.claims ? plural(st.claims, "claim") : ""],
      ["Selecting and running checks, claim by claim", st.checks ? plural(st.checks, "check") : ""],
      ["Assembling the evidence packet", st.findings ? plural(st.findings, "finding") : ""]]
      .map(([t, n], i) => `<div class="prow ${i < phase ? "done" : i === phase ? "now" : ""}"><span class="ring"></span><span>${t}</span><span class="mono">${n}</span></div>`).join("");
    if (true) return `<div class="col-wrap">${scanConsole(p, st, S.trace?.run_id === p.running.run_id ? S.trace : null, null)}</div>`;
    return `<div class="col-wrap"><div class="card runner"><div class="eyebrow">Validation read in progress · ${h(modeLabel(p.running.mode))}</div>
      <div class="elapsed">${dur(st.elapsed_s)}</div>
      ${missionLive(st, S.trace?.run_id === p.running.run_id ? S.trace : null)}
      ${S.trace?.run_id === p.running.run_id ? `<div class="wl-live"><div class="wl-h"><b>${ic("bolt")} What AAVS is doing</b><span class="hint">Live · newest at the bottom</span></div>${workLog(S.trace, { live: true })}</div>` : ""}
      <p class="fine">Every query is logged. Location pulls are limited to the asset's own devices and each claim's time window. You can leave this page; the read keeps going.</p></div></div>`;
  }
  if (!S.run) return `<div class="col-wrap slim"><div class="card emptycard"><h3>No validation read yet</h3><p>Start one from Intake.</p><button class="btn" data-step="1">Go to Intake</button></div></div>`;
  const r = S.run.run, its = items();
  if (!S.replay || true) return checksPage(p, r);
  const counts = {}; its.forEach((i) => (counts[i.finding?.status] = (counts[i.finding?.status] || 0) + 1));
  const checks = its.reduce((a, i) => a + (i.finding?.checks_selected?.checks?.length || 0), 0);
  const flags = its.filter(isFlag).length, open = openFlags().length;
  const tiles = ORDER.map((s) => `<div class="tile s-${s} ${counts[s] ? "" : "zero"}"><div class="n">${counts[s] || 0}</div>
      <div class="t"><span class="sdot"></span>${h(label(s))}</div><div class="d">${STATUS_HELP[s]}</div></div>`).join("");
  const runs = (p.runs || []).filter((x) => x.status === "complete");
  return `<div class="col-wrap">
    <div class="lead"><h2>${flags ? `AAVS raised ${plural(flags, "flag")} for your review` : "AAVS raised no flags"}</h2>
      <p>It extracted ${plural(its.length, "claim")} and ran ${plural(checks, "check")} in ${dur(r.duration_s)} (${h(modeLabel(r.mode))}). It compiles evidence and does not rate the asset. Every ruling is yours.</p></div>
    ${incBanner(r)}
    ${scanReplayBar(r)}
    ${briefing() && !S.replay ? glanceCard(r) : ""}
    ${briefing() ? `<details class="more-fold" ${S.openDetails ? "open" : ""}><summary>${ic("down")} Show details: the big picture, every finding, and exactly how AAVS worked</summary>` : ""}
    ${picturePanel()}
    ${findingsBoard()}
    ${assessmentPanel(r)}
    ${readStamp(r, its.length, checks)}
    ${decisionsPanel(r)}
    <div class="tiles">${tiles}</div>
    ${workLogCard(r)}
    ${briefing() ? `</details>` : ""}
    <div class="actions"><span class="hint">${open ? "Flags come first in review. Unchecked and corroborated claims follow for awareness; ruling on those is optional." : "Every flag has a ruling."}</span>
      <button class="btn primary" data-step="${open || !flags ? 3 : 4}">${open ? "Begin review" : flags ? "Go to release" : "Look through the claims"} ${ic("right")}</button></div>
    ${coverageGrid()}
    <details class="more"><summary>Run again or open an earlier read</summary><div class="more-b">
      ${runs.length > 1 ? `<label>Earlier reads <select class="select" data-act="runsel">${runs.map((x) => `<option value="${x.run_id}" ${x.run_id === r.run_id ? "selected" : ""}>${h(fmtDate(x.started_at))} ${fmtTime(x.started_at)} · ${h(modeLabel(x.mode))}</option>`).join("")}</select></label>` : ""}
      ${can("run_validation") ? `<label>New read ${modeSelect()}</label><button class="btn" data-act="run">${ic("play")} Run again</button>` : ""}
      <span class="hint">A new read starts with no rulings. Earlier reads and their rulings are kept.</span></div></details>
  </div>`;
}

// ------------------------------------------------------------------ step 3: review
function stepReview() {
  if (S.triage !== false) return triageView();
  const its = items();
  const flags = its.filter(isFlag), rest = its.filter((i) => !isFlag(i));
  const row = (it) => { const d = lastRuling(it), s = it.finding?.status || "UNCHECKED";
    return `<button class="nrow s-${s} ${it.claim.claim_id === S.claimId ? "on" : ""}" data-claim="${h(it.claim.claim_id)}">
      <span class="sico" title="${h(label(s))}">${ic(STATUS_ICON[s] || "info")}</span><span class="nt">${h(shortClaim(it.claim.text))}<em class="nline">${S.run.documents[it.claim.doc_id]?.doc_type === "OPS_CABLE" ? "Cable" : "FIR"} L${it.claim.line_no}</em></span>${d ? `<span class="ok" title="Ruled">${ic("check")}</span>` : ""}</button>`; };
  const F = S.navFilter || "all", show = (it) => F === "all" || (F === "flags" ? isFlag(it) : F === "unc" ? ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(it.finding?.status) : it.finding?.status === "CORROBORATED");
  const chip = (k, t, n) => `<button class="nf-chip ${F === k ? "on" : ""}" data-act="navfilter" data-k="${k}">${t} <span>${n}</span></button>`;
  const nUnc = its.filter((i) => ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(i.finding?.status)).length, nOk = its.filter((i) => i.finding?.status === "CORROBORATED").length;
  const nav = `<aside class="navlist">
    <button class="btn sm back-assess" data-act="totriage">${ic("back")} Back to your rulings</button>
    <div class="nf-chips">${chip("all", "All", its.length)}${chip("flags", "Flags", flags.length)}${chip("unc", "Unchecked", nUnc)}${chip("ok", "Supported", nOk)}</div>
    <div class="ng">Flags <span>${flags.length - openFlags().length}/${flags.length} ruled</span></div>${flags.filter(show).map(row).join("") || '<div class="nnone">None</div>'}
    <div class="ng">For awareness · no ruling needed <span>${rest.filter(show).length}</span></div>${rest.filter(show).map(row).join("")}</aside>`;
  return nav + `<section class="focus" id="focus">${focusPanel()}</section>`;
}

function focusPanel() {
  const it = current();
  if (!it) return `<div class="center"><p class="hint">No claims in this read.</p></div>`;
  const its = items(), idx = its.indexOf(it), c = it.claim, f = it.finding || {}, s = f.status || "UNCHECKED";
  const flags = its.filter(isFlag), fi = flags.indexOf(it);
  const doc = S.run.documents[c.doc_id];
  const facts = [
    c.window_start && `<span class="fact"><span>Window</span> ${fmtTime(c.window_start)}–${fmtTime(c.window_end)} · ${fmtDate(c.window_start)}</span>`,
    ...(c.places || []).map((pl) => `<span class="fact"><span>Place</span> ${h(pl)}</span>`),
    c.claim_date && `<span class="fact"><span>Reported</span> ${fmtDate(c.claim_date)}</span>`,
  ].filter(Boolean).join("");
  const allDone = flags.length && !openFlags().length;
  const reading = (f.summary || (f.uncertainties || []).length) ? `<details class="fold" data-fold="reading" ${S.open.reading ? "open" : ""}>
      <summary>${pv("aavs")} <b>AAVS's reading</b><span>${(f.uncertainties || []).length ? plural(f.uncertainties.length, "open question") : "its description of the records"}</span></summary>
      <div class="fold-b">${f.summary ? `<p>${PM}${h(f.summary)}</p>` : ""}
        ${(f.uncertainties || []).length ? `<div class="eyebrow">Open questions</div><ul class="qs">${f.uncertainties.map((u) => `<li>${PM}${h(u)}</li>`).join("")}</ul>` : ""}</div></details>` : "";
  if (!S.fullView) return simpleFocus(it, { idx, its, flags, fi, doc, s, allDone });
  return `<div class="ins">
    ${viewToggle()}
    ${provLegend()}
    ${allDone ? `<div class="callout good">${ic("check")}<span>Every flag in this read has a ruling.</span><button class="btn primary sm" data-step="4">Go to release ${ic("right")}</button></div>` : ""}
    <div class="ins-head"><span class="pos">${fi >= 0 ? `Flag ${fi + 1} of ${flags.length}` : `Claim ${idx + 1} of ${its.length}`}</span>
      <span class="badge s-${s}">${h(label(s))}</span>${meter(strength(it))}
      <span class="where">${h(doc?.doc_type === "OPS_CABLE" ? "Ops cable" : "FIR")} ${h(doc?.doc_ref || "")} · line ${c.line_no}</span>
      <span class="nav2"><button class="btn ghost icon sm" data-act="prev" title="Previous (k)" ${idx <= 0 ? "disabled" : ""}>${ic("up")}</button>
        <button class="btn ghost icon sm" data-act="next" title="Next (j)" ${idx >= its.length - 1 ? "disabled" : ""}>${ic("down")}</button></span></div>
    <h2>${h(c.text)}</h2>
    ${handoff(it)}
    ${isFlag(it) ? `<p class="flag-note">${ic("info")} A flag is a question for you to weigh, not a finding about the asset.</p>` : ""}
    ${facts ? `<div class="facts">${facts}</div>` : ""}
    ${verdictSection(it)}
    ${checkedAgainst(f)}
    <div class="section pvs pvs-filed" id="sec-said"><div class="eyebrow">${pv("filed")} What the asset said</div>
      <div class="card">${sourceExcerpt(doc, c.line_no)}
        <div class="source-foot"><span>${ic("lock")} Original record</span><button class="linkbtn" data-act="doc" data-doc="${h(c.doc_id)}" data-line="${c.line_no}">Open full document</button></div></div></div>
    ${evidenceSection(it)}
    ${altSection(f)}
    ${citeSection(f)}
    ${checksFold(f)}
    ${askBox(it)}
    ${composer(it)}
    ${reviewFollowup(it)}
  </div>`;
}
function reviewFollowup(it) {
  const f = it.finding; if (!f) return "";
  const rel = (lastRuling(it)?.release_to || []).includes("case_officer"), t = threadFor("finding", f.finding_id);
  if (!rel && !t) return "";
  return `<div class="section review-fu"><div class="eyebrow">Follow-up with the case officer</div><div class="card" style="padding:12px 14px">${threadPreview("finding", f.finding_id, { title: "Thread with the case officer", label: it.claim?.text || f.claim_text || "", empty: "Released to the case officer. Their replies appear in Follow-ups." })}</div></div>`;
}

// Documents read like cables: a shaded header, spaced paragraphs, and the phrases that decide what becomes a claim marked.
function docLine(l, hit, idAttr = "") {
  const t = l.text || "", m = t.match(/^(\d+)\.\s+(.*)$/);
  let kind = "", body;
  if (m) {
    const rest = m[2];
    kind = /^(C\/O|CO) OBSERVATION/i.test(rest) ? "para co" : /^(ASSET (STATED|REPORTED|CLAIMED|SAID)|SOURCE (COMMENT|SAID|STATED))/i.test(rest) ? "para asset" : /^(SUMMARY|NEXT MEETING|MEETING ARRANGEMENTS):/i.test(rest) ? "para sec" : "para";
    body = `<span class="pn">${m[1]}.</span> ` + h(rest)
      .replace(/^(ASSET (?:STATED|REPORTED|CLAIMED|SAID)|SOURCE (?:COMMENT:|SAID|STATED))/i, '<b class="mk mk-asset">$1</b>')
      .replace(/^((?:C\/O|CO) OBSERVATION:)/i, '<b class="mk mk-co">$1</b>')
      .replace(/^(SUMMARY:|NEXT MEETING:|MEETING ARRANGEMENTS:)/i, '<b class="mk mk-sec">$1</b>');
  } else if (/^[A-Z][A-Z \/&-]+:/.test(t)) {
    const k = t.indexOf(":");
    kind = t.startsWith("CLASSIFICATION:") ? "hdr cls" : "hdr";
    body = `<b>${h(t.slice(0, k + 1))}</b>${h(t.slice(k + 1))}`;
  } else body = h(t) || " ";
  return `<div class="ln ${kind} ${hit ? "hit" : ""}" ${idAttr}><span class="n">${l.line_no}</span><span class="t">${body}</span></div>`;
}
const DOC_KEY = `<div class="doc-key"><span><i class="claimbar"></i>Lines with a blue bar become claims AAVS checks: <b class="mk mk-asset">ASSET STATED</b> in a cable, every numbered paragraph after the summary in an FIR</span><span><b class="mk mk-co">C/O OBSERVATION</b> the case officer's own note, not a claim</span><span><b class="mk mk-sec">SUMMARY</b> section labels</span></div>`;
// ICD 203: other explanations to weigh before concluding anything. ICD 206: a standard reference for each cited record.
function altSection(f) {
  const a = f?.alternatives || [], u = f?.uncertainties || [];
  if (!a.length && !u.length) return "";
  return `<div class="section pvs pvs-aavs" id="sec-alts"><div class="eyebrow">${pv("aavs")} How this could be wrong <span class="std-tag">ICD 203</span></div>
    <div class="card alts why2col">${a.length ? `<div><b class="t-ok">Innocent explanations to rule out</b><ul>${a.map((x) => `<li>${PM}${h(x)}</li>`).join("")}</ul></div>` : ""}
      ${u.length ? `<div><b class="t-match">What would settle it</b><ul>${u.map((x) => `<li>${PM}${h(x)}</li>`).join("")}</ul></div>` : ""}</div>
    <p class="hint">AAVS lists these so the verdict is tested before anyone relies on it. It does not judge which is true.</p></div>`;
}
// The verdict first: what AAVS concluded, the records on each side, and its reasoning in full. Doubts come after the evidence.
function verdictSection(it) {
  const f = it.finding || {}; if (!f.status) return "";
  const unc = ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(f.status);
  return `<div class="section pvs pvs-aavs" id="sec-verdict"><div class="eyebrow">${pv("aavs")} AAVS verdict <span class="badge s-${f.status}">${h(label(f.status))}</span></div>
    <div class="card verdict-c">${!unc && isFlag(it) ? debateCard(it, { alts: false }) : factList(it) || ""}
      ${f.summary ? `<div class="v-reason"><span class="v-k">AAVS's reasoning</span><p>${h(f.summary)}</p></div>` : ""}</div></div>`;
}
function citeSection(f) {
  const c = f?.sources_cited || [];
  if (!c.length) return "";
  return `<div class="section pvs pvs-record"><div class="eyebrow">${pv("record")} Sources cited <span class="std-tag">ICD 206</span></div>
    <div class="card cites"><ol>${c.map((x) => `<li><span class="mono faint">[${x.n}]</span> ${PM}${h(x.reference)}</li>`).join("")}</ol></div></div>`;
}
function sourceExcerpt(doc, line) {
  if (!doc) return "";
  const lines = doc.lines.filter((l) => l.line_no >= line - 1 && l.line_no <= line + 1 && (l.text.trim() || l.line_no === line));
  return `<div class="source">${lines.map((l) => docLine(l, l.line_no === line)).join("")}</div>`;
}

function evidenceSection(it) {
  const ev = it.finding?.evidence || [];
  if (["UNCHECKED", "NEEDS_CLARIFICATION"].includes(it.finding?.status)) return uncheckedSection(it);
  if (!ev.length) {
    return uncheckedSection(it);
  }
  const seen = new Set();
  const uniq = ev.filter((e) => !seen.has(e.record_id) && seen.add(e.record_id));
  const pings = uniq.filter((e) => e.check === "location_records" && e.record && e.record.lat != null);
  return `<div class="section pvs pvs-record" id="sec-records"><div class="eyebrow">${pv("record")} What the records show · ${plural(uniq.length, "record")} AAVS pulled</div>
    <div class="card">${pings.length ? `<div class="map">${pingMap(pings, it)}</div>` : ""}${uniq.map(evCard).join("")}</div></div>`;
}
function evCard(e) {
  const r = e.record || {};
  const title = { location_records: r.ts ? `${fmtTime(r.ts)} · ${r.nearest_place || ""}` : "",
    open_source: `${r.outlet || ""} · ${fmtDate(r.published)}`, prior_reporting: `${fmtDate(r.date)} · ${r.doc_ref || ""}`,
    cross_source: `${r.source_id || ""} · ${fmtDate(r.date)}`, ci_surveillance: `${fmtDate(r.date)} · ${r.location || ""}`,
    transit_records: r.ts ? `${fmtTime(r.ts)} · ${r.stop || ""} · ${r.line || ""}` : "", imagery: `${fmtDate(r.date)} · ${r.site || ""}` }[e.check] || "";
  const body = r.text || r.observation || r.title || e.excerpt;
  const skip = new Set(["record_id", "text", "observation", "title", "lat", "lon"]);
  const kv = Object.entries(r).filter(([k, v]) => !skip.has(k) && v !== null && v !== "" && typeof v !== "object")
    .map(([k, v]) => `<dt>${h(k.replace(/_/g, " "))}</dt><dd>${k === "url" ? `<a href="${h(v)}" target="_blank" rel="noopener">${h(v)}</a>` : h(v)}</dd>`).join("");
  const B = String(body).toLowerCase(), X = String(e.excerpt || "").toLowerCase();
  const extra = e.excerpt && e.excerpt !== body && !B.includes(X.slice(0, 40)) && !X.includes(B.slice(0, 40));
  return `<div class="ev"><span class="ico">${ic(e.check)}</span><div>
      <div class="top"><b>${h(CHECK_LABEL[e.check] || e.check)}</b><span>${h(title)}</span><span class="mono">${h(e.record_id)}</span></div>
      <div class="what">${PM}${h(body)}</div>${extra ? `<div class="why2">${PM}${h(e.excerpt)}</div>` : ""}
      <details><summary>Record detail</summary><dl class="kv">${kv}</dl></details></div></div>`;
}

// Interactive ping map: street or satellite basemap, the route the asset claimed vs where the phone actually was,
// a timeline with the claim window shaded, play / step / speed controls, and a clickable ping list.
function pingMap(pings, it) {
  const places = S.run.places || [];
  const claimedNames = it.claim.places || [];
  const norm = (x) => String(x).toLowerCase().split(" (")[0].trim();
  const match = (pl, c) => { const a = norm(pl.name), b = norm(c); return a.includes(b) || b.includes(a); };
  const atHome = /\b(home|residence)\b/i.test(it.claim.text || "");
  const isClaimed = (pl) => claimedNames.some((c) => match(pl, c)) || (atHome && /residence/i.test(pl.name));
  const named = new Set(pings.map((p) => p.record.nearest_place));
  const show = places.filter((pl) => named.has(pl.name) || isClaimed(pl));
  const route = claimedNames.map((c) => places.find((pl) => match(pl, c))).filter(Boolean)
    .map((pl) => ({ name: pl.name.replace(/\s*\(.*\)/, ""), lat: pl.lat, lon: pl.lon }));
  const mapData = JSON.stringify({
    pings: pings.map((p) => ({ lat: p.record.lat, lon: p.record.lon, ts: p.record.ts, place: p.record.nearest_place, id: p.record_id })),
    places: show.map((pl) => ({ name: pl.name.replace(/\s*\(.*\)/, ""), lat: pl.lat, lon: pl.lon, claimed: isClaimed(pl) })),
    route, status: it.finding.status, window: [it.claim.window_start, it.claim.window_end],
  });
  const n = pings.length;
  const controls = n > 1 ? `<div class="map-time">
      <button type="button" class="btn ghost icon sm" id="mapPrev" title="Previous ping" aria-label="Previous ping">‹</button>
      <button type="button" class="btn ghost icon sm" id="mapPlay" title="Play the pings in time order" aria-label="Play">▶</button>
      <button type="button" class="btn ghost icon sm" id="mapNext" title="Next ping" aria-label="Next ping">›</button>
      <select id="mapSpeed" class="map-speed" aria-label="Playback speed"><option value="1600">Slow</option><option value="900" selected>Normal</option><option value="450">Fast</option></select>
      <input type="range" id="mapSlider" min="1" max="${n}" step="1" value="${n}" aria-label="Show pings up to">
      <button type="button" class="btn ghost sm" id="mapFit" title="Zoom to show everything">Fit all</button>
      <span class="map-time-label" id="mapTimeLabel" aria-live="polite"></span></div>
    <div class="map-tl" id="mapTl" aria-label="Timeline of pings"></div>` : `<div class="map-tl" id="mapTl"></div>`;
  return `<div class="map-leaflet" id="ping-map" data-map="${h(mapData)}"></div>${controls}
    <div class="legend">${it.claim.window_start ? `<span class="win">Claim window ${fmtTime(it.claim.window_start)}–${fmtTime(it.claim.window_end)}</span>` : ""}
      <span><i style="background:#16a34a"></i>Ping at a place the asset named</span><span><i style="background:#dc2626"></i>Ping elsewhere, inside the claim window</span>
      <span><i style="background:#8a94a6"></i>Ping outside the window</span>${route.length > 1 ? `<span><i class="lg-route"></i>Route the asset claimed</span>` : ""}
      <span class="legend-note">Basemap is real public geography · all plotted data is synthetic</span></div>
    <div class="map-list" id="mapList"></div>`;
}

const ROUTE_NEAR_M = 350;   // a ping within this distance of a claimed place counts as "on the claimed route"
function metres(a, b) {
  const R = 6371000, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

function initLeafletMap() {
  if (S.mapTimer) { clearTimeout(S.mapTimer); S.mapTimer = null; }
  if (S.leafletMap) { S.leafletMap.remove(); S.leafletMap = null; }
  const container = $("#ping-map");
  if (!container) return;
  if (typeof L === "undefined") {
    container.innerHTML = `<div class="map-fallback">Map library didn't load (offline, or the page is stale — try a hard refresh).</div>`;
    $(".map-time")?.remove(); $("#mapTl")?.remove();
    return;
  }
  let data;
  try { data = JSON.parse(container.dataset.map); } catch (_) { return; }
  const { pings, places, route = [] } = data;
  if (!pings.length) return;
  const w = data.window || [];

  // Basemaps: Esri street map and Esri satellite with labels; both work keyless.
  // (OSM's own tile servers serve "Access blocked" tiles to apps like this, and CARTO now needs an API key.)
  const esri = "https://server.arcgisonline.com/ArcGIS/rest/services/";
  const street = L.tileLayer(esri + "World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    { attribution: "Tiles &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors", maxZoom: 19, maxNativeZoom: 19 });
  const satellite = L.layerGroup([
    L.tileLayer(esri + "World_Imagery/MapServer/tile/{z}/{y}/{x}", { attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics", maxZoom: 19, maxNativeZoom: 18 }),
    L.tileLayer(esri + "Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, maxNativeZoom: 18 }),
  ]);
  // v3: a dark basemap by default (matches the workspace, and the pings stand out); Street and Satellite one click away.
  const dark = L.layerGroup([
    L.tileLayer(esri + "Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", { attribution: "Tiles &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors", maxZoom: 19, maxNativeZoom: 16 }),
    L.tileLayer(esri + "Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, maxNativeZoom: 16 }),
  ]);
  let baseName = "Dark"; try { baseName = localStorage.getItem("aavsMapBase") || "Dark"; } catch (_) {}
  const bases = { Dark: dark, Street: street, Satellite: satellite };
  const map = L.map(container, { layers: [bases[baseName] || dark], scrollWheelZoom: true, keyboard: false });
  container.classList.toggle("map-dark", (bases[baseName] ? baseName : "Dark") === "Dark");
  map.on("baselayerchange", (ev) => { try { localStorage.setItem("aavsMapBase", ev.name); } catch (_) {} container.classList.toggle("map-dark", ev.name === "Dark"); });
  S.leafletMap = map;
  map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  const overlays = {};
  L.control.scale({ imperial: false }).addTo(map);

  const fmt = (ts) => (ts ? String(ts).replace("T", " ").slice(0, 16) : "time unknown");
  const hm = (ts) => (ts ? String(ts).replace("T", " ").slice(11, 16) : "?");
  const ordered = [...pings].sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  const n = ordered.length;
  const claimedPlaces = places.filter((p) => p.claimed);
  // Judge each ping: inside the claim window? near a place the asset named?
  ordered.forEach((p) => {
    p.inWin = !!(w[0] && p.ts >= w[0] && p.ts <= w[1]);
    const near = claimedPlaces.map((c) => ({ c, d: metres(p, c) })).sort((a, b) => a.d - b.d)[0];
    p.nearClaim = near && near.d <= ROUTE_NEAR_M ? near.c.name : null;
    p.dist = near ? Math.round(near.d) : null;
    p.kind = !w[0] ? (p.nearClaim ? "on" : "off") : !p.inWin ? "out" : p.nearClaim ? "on" : "off";
  });
  const KCOL = { on: "#16a34a", off: "#dc2626", out: "#8a94a6" };
  const KTXT = { on: "At a place the asset named", off: "Away from where the asset said, inside the claim window", out: "Outside the claim window" };
  const verdict = (p) => KTXT[p.kind] + (p.nearClaim ? ` (near ${p.nearClaim})` : p.dist != null && claimedPlaces.length ? ` (${p.dist >= 1000 ? (p.dist / 1000).toFixed(1) + " km" : p.dist + " m"} from the nearest place the asset named)` : "");

  const all = [...ordered.map((p) => [p.lat, p.lon]), ...places.map((p) => [p.lat, p.lon])];
  const fitAll = () => map.fitBounds(all, { padding: [36, 36], maxZoom: 17 });
  fitAll();

  // Places: claimed ones dashed and labelled; others small grey dots.
  const placeLayer = L.layerGroup().addTo(map);
  for (const pl of places) {
    const opts = pl.claimed
      ? { radius: 10, color: "#2f54eb", fillColor: "#2f54eb", fillOpacity: 0.08, weight: 2, dashArray: "4 3" }
      : { radius: 5, color: "#6b7686", fillColor: "#6b7686", fillOpacity: 0.6, weight: 1 };
    L.circleMarker([pl.lat, pl.lon], opts).addTo(placeLayer).bindTooltip(h(pl.name) + (pl.claimed ? " · named by the asset" : ""), pl.claimed
      ? { permanent: true, direction: "right", offset: [12, 0], className: "plabel" } : { direction: "top" });
  }
  overlays["Places"] = placeLayer;
  // The route the asset claimed, in the order they gave it.
  if (route.length > 1) {
    const rl = L.layerGroup().addTo(map);
    L.polyline(route.map((r) => [r.lat, r.lon]), { color: "#2f54eb", weight: 4, opacity: 0.55, dashArray: "2 8", lineCap: "round" })
      .addTo(rl).bindTooltip("Route the asset claimed: " + route.map((r) => h(r.name)).join(" → "), { sticky: true });
    route.forEach((r, i) => L.marker([r.lat, r.lon], { interactive: false, icon: L.divIcon({ className: "", iconSize: [18, 18], iconAnchor: [-6, 22],
      html: `<div class="rt-badge">${String.fromCharCode(65 + i)}</div>` }) }).addTo(rl));
    overlays["Claimed route"] = rl;
  }
  const trail = L.polyline([], { color: "#f59e0b", weight: 3, opacity: 0.9 });
  const trailGroup = L.layerGroup([trail]).addTo(map);
  overlays["Phone's path"] = trailGroup;
  L.control.layers(bases, overlays, { position: "topright" }).addTo(map);

  const markers = ordered.map((p, i) => {
    const icon = L.divIcon({ className: "", iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -16],
      html: `<div class="ping-dot" style="background:${KCOL[p.kind]}">${i + 1}</div>` });
    const body = `<b>Ping ${i + 1} of ${n}</b> · ${h(fmt(p.ts))}${p.place ? "<br>Near " + h(p.place) : ""}<br><span style="color:${KCOL[p.kind]};font-weight:600">${h(verdict(p))}</span><br><small>${h(p.id)} · synthetic location record</small>`;
    return L.marker([p.lat, p.lon], { icon, keyboard: false, title: `Ping ${i + 1} · ${fmt(p.ts)}` }).bindPopup(body)
      .bindTooltip(`${i + 1} · ${hm(p.ts)} · ${KTXT[p.kind].split(",")[0]}`, { direction: "top", offset: [0, -14] });
  });

  // Timeline: claim window shaded, one dot per ping, click to jump.
  const tl = $("#mapTl");
  const tms = (ts) => Date.parse(String(ts).replace(" ", "T"));
  const times = ordered.map((p) => tms(p.ts)).filter((x) => !isNaN(x));
  let lo = Math.min(...times, w[0] ? tms(w[0]) : Infinity), hi = Math.max(...times, w[1] ? tms(w[1]) : -Infinity);
  if (!(hi > lo)) { lo -= 30 * 60000; hi += 30 * 60000; }
  const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
  const pct = (t) => ((t - lo) / (hi - lo)) * 100;
  const clk = (t) => { const d = new Date(t); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };   // same clock as tms
  if (tl) tl.innerHTML = `<div class="tl-track">${w[0] ? `<div class="tl-win" style="left:${pct(tms(w[0]))}%;width:${pct(tms(w[1])) - pct(tms(w[0]))}%"><span>claim window</span></div>` : ""}
      ${ordered.map((p, i) => `<button type="button" class="tl-dot" data-k="${i + 1}" style="left:${pct(tms(p.ts))}%;background:${KCOL[p.kind]}" title="Ping ${i + 1} · ${hm(p.ts)}">${i + 1}</button>`).join("")}</div>
    <div class="tl-ax"><span>${clk(lo)}</span><span>${clk(hi)}</span></div>`;
  // Ping list
  const list = $("#mapList");
  const inside = ordered.filter((p) => p.inWin), off = inside.filter((p) => p.kind === "off").length;
  if (list) list.innerHTML = `<div class="ml-sum">${w[0] ? `<b>${plural(inside.length, "ping")}</b> inside the claim window: <b style="color:${KCOL.on}">${inside.length - off} where the asset said</b>, <b style="color:${off ? KCOL.off : "inherit"}">${off} away from it</b>.` : `${plural(n, "ping")} from the asset's phone.`} Click a row to see it on the map.</div>
    <ol>${ordered.map((p, i) => `<li data-k="${i + 1}"><span class="ml-n" style="background:${KCOL[p.kind]}">${i + 1}</span><span class="ml-t">${h(hm(p.ts))}</span><span class="ml-p">${h(p.place || "unnamed spot")}</span><span class="ml-v">${h(verdict(p))}</span></li>`).join("")}</ol>`;

  const sl = $("#mapSlider"), label = $("#mapTimeLabel"), play = $("#mapPlay"), speed = $("#mapSpeed");
  const showUpTo = (k, focus) => {
    markers.forEach((m, i) => {
      if (i < k) { if (!map.hasLayer(m)) m.addTo(map); m.setOpacity(i === k - 1 ? 1 : 0.5); m.setZIndexOffset(i === k - 1 ? 1000 : 0); }
      else if (map.hasLayer(m)) m.remove();
    });
    trail.setLatLngs(ordered.slice(0, k).map((p) => [p.lat, p.lon]));
    const p = ordered[k - 1];
    if (label) label.textContent = `Ping ${k} of ${n} · ${hm(p.ts)} · ${KTXT[p.kind].split(",")[0]}`;
    if (sl) sl.value = k;
    tl?.querySelectorAll(".tl-dot").forEach((d) => d.classList.toggle("on", +d.dataset.k === k));
    tl?.querySelectorAll(".tl-dot").forEach((d) => d.classList.toggle("dim", +d.dataset.k > k));
    list?.querySelectorAll("li").forEach((li) => li.classList.toggle("on", +li.dataset.k === k));
    if (focus) { map.panTo([p.lat, p.lon], { animate: true }); markers[k - 1].openPopup(); }
  };
  const stop = () => {
    if (S.mapTimer) { clearTimeout(S.mapTimer); S.mapTimer = null; }
    if (play) { play.textContent = "▶"; play.setAttribute("aria-label", "Play"); }
  };
  const tick = () => {
    if (!document.body.contains(container)) return stop();
    const k = +(sl?.value || n) + 1;
    if (k > n) return stop();
    showUpTo(k, true);
    S.mapTimer = setTimeout(tick, +(speed?.value || 900));
  };
  const jump = (k) => { stop(); showUpTo(Math.max(1, Math.min(n, k)), true); };
  sl?.addEventListener("input", () => { stop(); showUpTo(+sl.value); });
  $("#mapPrev")?.addEventListener("click", () => jump(+sl.value - 1));
  $("#mapNext")?.addEventListener("click", () => jump(+sl.value + 1));
  $("#mapFit")?.addEventListener("click", () => { stop(); map.closePopup(); fitAll(); });
  tl?.addEventListener("click", (e) => { const d = e.target.closest(".tl-dot"); if (d) jump(+d.dataset.k); });
  list?.addEventListener("click", (e) => { const li = e.target.closest("li[data-k]"); if (li) jump(+li.dataset.k); });
  play?.addEventListener("click", () => {
    if (S.mapTimer) return stop();
    if (+sl.value >= n) { sl.value = 0; map.closePopup(); fitAll(); }
    play.textContent = "❚❚"; play.setAttribute("aria-label", "Pause");
    tick();
  });
  showUpTo(n);
  setTimeout(() => S.leafletMap && S.leafletMap.invalidateSize(), 50);
}


function checksFold(f) {
  const cs = f.checks_selected || {}, checks = cs.checks || [];
  const steps = checks.map((ch) => `<li><span class="st ${h(ch.status)}"></span>
      <span><span class="nm">${h(CHECK_LABEL[ch.check] || ch.check)}</span><div class="why">${h(ch.reason)}</div></span>
      <span class="rc">${ch.status === "ok" ? `${ch.records_returned} rec` : h(ch.status.replace("_", " "))}</span></li>`).join("");
  const notRun = (cs.not_selected || []).map((k) => CHECK_LABEL[k] || k);
  const nc = f.checks_not_completed || [], notes = f.guardrail_notes || [];
  return `<details class="fold" id="sec-checks" data-fold="checks" ${S.open.checks ? "open" : ""}>
    <summary>${pv("aavs")} <b>How AAVS checked</b><span>${plural(checks.length, "check")} run${notRun.length ? ` · ${notRun.length} not selected` : ""}${nc.length ? ` · ${nc.length} not completed` : ""}</span></summary>
    <div class="fold-b">${cs.why && /\s/.test(cs.why) ? `<p class="aavs-why"><span class="who-tag ai">${ic("bolt")} AAVS's decision</span> ${h(cs.why)}</p>` : ""}
      ${steps ? `<ul class="steps">${steps}</ul>` : `<p>No checks ran for this claim.</p>`}
      ${notRun.length ? `<p class="fine">Not selected: ${h(notRun.join(", "))}. Choosing checks is a judgment AAVS makes. Rule "More validation" if you want them run.</p>` : ""}
      ${nc.length ? `<p class="fine bad">Not completed: ${nc.map(h).join(" · ")}</p>` : ""}
      ${notes.length ? `<div class="eyebrow">System notes</div><ul class="qs">${notes.map((n) => `<li>${h(n)}</li>`).join("")}</ul>` : ""}</div></details>`;
}

function composer(it) {
  const f = it.finding;
  if (!f || !can("dispose")) return "";
  const d = (S.drafts[f.finding_id] ||= { decision: isFlag(it) ? "confirmed" : "dismissed", rationale: "", open: false });
  const last = lastRuling(it);
  if (last && !d.open) {
    return `<div class="dock ruled" id="ruling"><span class="pill ${last.decision}">${ic("check")} ${h(rulingLabel(last.decision, f.status))}</span>
      <span class="quote">“${h(last.rationale)}”</span>${secondReviewChip(f)}<button class="btn sm" data-act="opencomposer">Change ruling</button>
      <button class="btn primary sm" data-act="nextopen">${openFlags().length ? "Next open flag" : "Go to release"} ${ic("right")}</button></div>`;
  }
  if (!isFlag(it) && !d.open) {
    return `<div class="dock ruled" id="ruling"><span class="hint" style="flex:1">${f.status === "CORROBORATED" ? "Supported by an outside record." : "Not a flag."} A ruling is optional here.</span>
      <button class="btn sm" data-act="opencomposer">Add a ruling</button><button class="btn sm" data-act="next">Next ${ic("right")}</button></div>`;
  }
  const match = f.status === "SIGNIFICANT_MATCH", w = weigh(it);
  const q = match ? "The records match what the asset said, but the match itself is a worry. Is it a real concern?" : "Does the asset's claim hold up against the Station's records?";
  const opts = match ? [
      ["confirmed", "Yes, a real concern", w.against ? `${plural(w.against, "record")} show${w.against === 1 ? "s" : ""} the worry` : "AAVS flagged this match"],
      ["dismissed", "No, not a concern", w.alts ? `${plural(w.alts, "innocent explanation")} to weigh` : "If the match has an ordinary reason"],
      ["further_validation", "Can't tell yet", w.open ? `${plural(w.open, "open question")}` : "Needs more validation"]]
    : [
      ["confirmed", "No, the records contradict it", w.against ? `${plural(w.against, "record")} point${w.against === 1 ? "s" : ""} here${w.againstNew ? ` (+${w.againstNew} from your questions)` : ""}` : "No record contradicts it"],
      ["dismissed", "Yes, it holds up", [w.for && `${plural(w.for, "record")} support${w.for === 1 ? "s" : ""} it${w.forNew ? ` (+${w.forNew} from your questions)` : ""}`, w.alts && `${plural(w.alts, "innocent explanation")} to weigh`].filter(Boolean).join(" · ") || "Nothing points here yet"],
      ["further_validation", "Can't tell yet", w.open ? `${plural(w.open, "open question")}` : "Needs more validation"]];
  // Records only: innocent explanations are possibilities to weigh, not evidence.
  const lean = w.against && !w.for ? "confirmed" : w.for && !w.against ? "dismissed" : null;
  const segs = opts.map(([k, t, sub], i) => `<button class="rule-opt o-${k} ${d.decision === k ? "on" : ""}" data-dec="${k}"><span class="ro-t">${t} <span class="kbd">${i + 1}</span></span><span class="ro-s">${h(sub)}</span>${lean === k ? `<span class="ro-lean">Where the evidence points</span>` : ""}</button>`).join("");
  const n = d.rationale.trim().length;
  return `<div class="dock" id="ruling"><div class="dock-q">${pv("you")} Your ruling ${hlp("ruling")}</div>
    <p class="rule-q">${q}</p>
    <p class="rule-note">You judge the claim against the records, not whether the asset is lying: the records cannot show intent. Why the asset said it is a question for the case officer's next debrief.</p>
    ${sinceReadNote(it, w)}
    <div class="rule-opts" role="group" aria-label="Ruling">${segs}</div>
    <div class="dock-main"><textarea id="rationale" rows="2" placeholder="Why? In your own words (20+ characters). It goes with the ruling to the case officer and CMO.">${h(d.rationale)}</textarea>
      <button class="btn ghost sm draftbtn" data-act="draftreason" title="Write a starting reason from the records behind this flag. Read it and edit it before you record it.">${ic("bolt")} Draft from the evidence</button>
      <div class="dock-send"><span class="counter ${n >= 20 ? "ok" : ""}" id="counter">${n >= 20 ? "✓" : `${n}/20`}</span>
        <button class="btn primary" data-act="rule" ${n >= 20 ? "" : "disabled"}>Record &amp; next <span class="kbd">⌘↵</span></button></div></div></div>`;
}

// ------------------------------------------------------------------ step 4: release
function stepRelease() {
  const its = items(), ruled = its.filter(lastRuling), open = openFlags();
  const unchecked = its.filter((i) => ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(i.finding?.status));
  const roles = S.session.releasable_roles;
  // Recommended recipients are pre-selected for rulings that have never been released. Nothing is sent until "Release".
  const recommend = (d) => d.decision === "further_validation" ? ["cmo", "chief_of_station"] : ["case_officer", "cmo"];
  const draft = (it) => (S.relDraft[it.finding.finding_id] ||= lastRuling(it).release_to.length ? [...lastRuling(it).release_to] : recommend(lastRuling(it)));
  const dirty = ruled.filter((it) => draft(it).slice().sort().join() !== lastRuling(it).release_to.slice().sort().join());
  const rows = ruled.map((it) => { const d = lastRuling(it), dr = draft(it), s = it.finding.status;
    return `<div class="rrow"><div class="r-main"><div class="r-line"><span class="pill ${d.decision}">${h(rulingLabel(d.decision, s, flagKind(it)))}</span><span class="r-claim">${h(it.claim.text)}</span></div>
        <details class="r-why"><summary>Your reasoning</summary><div class="r-rat">${PM}“${h(d.rationale)}”</div></details></div>
      <div class="r-to">${roles.map((r) => { const blocked = r === "case_officer" && d.decision === "further_validation";
        return `<button class="toggle chk ${dr.includes(r) ? "on" : ""}" aria-pressed="${dr.includes(r)}" data-rel="${r}" data-fid="${h(it.finding.finding_id)}" ${blocked ? 'disabled title="Open questions are not passed to the handler until they are resolved"' : `title="${h(REL_WHY[r])}"`}>${h(ROLE_LABEL[r])}</button>`; }).join("")}
        ${d.decision === "further_validation" ? `<span class="held">${ic("lock")} Held from the case officer until validation is complete</span>` : ""}</div></div>`; }).join("");
  return `<div class="col-wrap">
    <div class="lead"><h2>Decide who sees your rulings</h2><p>Nothing leaves this screen until you release it. Recipients see the claim, your ruling and your reasoning. They never see location or CI records.</p></div>
    <div class="rel-one">${ic("info")} Recipients are pre-ticked: settled rulings go to the case officer and Collection Management; “can't tell yet” goes to Collection Management and the Chief, never to the case officer until it is settled. <details class="rel-more"><summary>Who gets what, and why</summary><div class="rg-grid">${["case_officer", "cmo", "chief_of_station"].map((r) => `<div><b>${h(ROLE_LABEL[r])}</b><span>${h(REL_WHY[r])}</span></div>`).join("")}</div></details></div>
    ${open.length ? `<div class="callout warn">${ic("alert")}<span>${plural(open.length, "flag")} still ${open.length === 1 ? "has" : "have"} no ruling.</span><button class="btn sm" data-act="totriage" data-step="3">Back to your rulings</button></div>` : ""}
    ${ruled.length ? `<div class="card"><div class="rhead"><span>${plural(ruled.length, "ruling")}</span>
        <span class="r-all"><span class="hint">Shortcut · release every ruling to:</span>${roles.map((r) => `<button class="toggle" data-relall="${r}">${h(ROLE_LABEL[r])}</button>`).join("")}</span></div>${rows}</div>
      <div class="rel-bar"><span>${dirty.length ? `<b>${plural(dirty.length, "ruling")} ready to release.</b> Recommended recipients are ticked; change any before you send.` : `${ic("check")} Every ruling's release is saved.`}</span>
        <button class="btn primary lg" data-act="saverelease" ${dirty.length ? "" : "disabled"}>${ic("check")} ${dirty.length ? `Release ${plural(dirty.length, "ruling")}` : "Released"}</button></div>`
      : `<div class="card emptycard"><h3>No rulings yet</h3><p>Rule on the flags first, then come back to release them.</p><button class="btn primary" data-act="totriage" data-step="3">Go to your rulings</button></div>`}
    ${unchecked.length ? `<details class="more"><summary>${plural(unchecked.length, "claim")} could not be verified</summary><div class="more-b col">
        <span class="hint">These stay marked unchecked in the record. They are never presented as clean.</span>
        <ul class="qs">${unchecked.map((i) => `<li>${h(i.claim.text)} <button class="linkbtn" data-claim="${h(i.claim.claim_id)}" data-goto="3">open</button></li>`).join("")}</ul></div></details>` : ""}
    <div class="card next-up"><b>${ic("right")} What happens after you release</b>
      <ol><li><b>Case officer</b> reads your rulings (never the records) and answers any questions.</li>
        <li><b>Chief of Station</b> decides the asset's next meeting. <em>Go</em> stays locked while any flag is unruled or a dismissal awaits second review.</li>
        <li><b>CMO</b> decides whether the intelligence report is disseminated, with a caveat, or held.</li></ol></div>
    <div class="foot-note"><a href="/run/${h(S.run.run.run_id)}.json" target="_blank" rel="noopener">Export the full evidence packet (JSON)</a></div>
  </div>`;
}

// ------------------------------------------------------------------ role pages
function releasedPage() {
  if (!S.released) return loading;
  const rel = S.relPkg ? S.released.filter((r) => r.package_id === S.relPkg) : S.released;
  const rows = rel.map((r) => `<div class="card rel"><div><div class="r-claim">${h(r.claim_text)}</div>
      <div class="src">${h(r.asset_id)} · ${h(r.doc_ref || r.filename)} line ${r.line_no}</div></div>
      <div class="r-meta">${pv("aavs", "AAVS found")}<span class="badge s-${r.status}">${h(label(r.status))}</span>${pv("you", "Station ruled")}<span class="pill ${r.decision}">${h(rulingLabel(r.decision, r.status))}</span></div>
      <div class="r-rat">${PM}“${h(r.rationale)}”<div class="src">${h(r.decided_by)} · ${h(fmtDate(r.decided_at))} ${fmtTime(r.decided_at)}</div></div></div>`).join("");
  return `<div class="page narrow"><div class="page-head"><div><h1>Released to you</h1>
      <p>Findings a validation officer has ruled on and released to your role. You see the ruling and the reasoning, never the raw location or CI records.</p></div>
      ${S.relPkg ? `<button class="btn sm" data-act="allrel">Showing ${h(S.relPkg)} · show all</button>` : ""}</div>
    ${rows || `<div class="callout">${ic("inbox")}<span>Nothing has been released to you${S.relPkg ? " for this package" : ""} yet.</span></div>`}</div>`;
}
// ------------------------------------------------------------------ PROTOTYPE: personas, role homes, follow-ups, standards
const PERSONA = {
  "u.vo": { abbr: "VO", title: "Validation / CI Officer", color: "#2f54eb", icon: "shield", job: "Validate each asset's reporting and rule on every flag, independent of the case officers." },
  "u.ci": { abbr: "VO", title: "Validation / CI Officer", color: "#2f54eb", icon: "shield", job: "Validate each asset's reporting and rule on every flag, independent of the case officers." },
  "u.cos": { abbr: "COS", title: "Chief of Station", color: "#b54708", icon: "star", job: "Oversee every source, every ruling and every collection act." },
  "u.cmo": { abbr: "CMO", title: "Collection Management Officer", color: "#7a5af8", icon: "layers", job: "Hold each FIR until it is validated, then disseminate using the station's rulings." },
  "u.co": { abbr: "CO", title: "Case Officer", color: "#15803d", icon: "briefcase", job: "Submit meeting reporting and act on the station's feedback." },
  "u.co22": { abbr: "CO", title: "Case Officer", color: "#a15c07", icon: "briefcase", job: "Submit meeting reporting and act on the station's feedback." },
};
Object.assign(ICON, {
  seal: '<path d="M12 2.5l2.2 1.6 2.7-.2.9 2.6 2.3 1.4-.6 2.6 1 2.5-2 1.8-.3 2.7-2.7.5-1.7 2.1-2.5-1.1L9.8 21l-1.7-2.1-2.7-.5-.3-2.7-2-1.8 1-2.5-.6-2.6 2.3-1.4.9-2.6 2.7.2L12 2.5z"/><path d="M8.5 12.2l2.4 2.4 4.6-4.8"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3z"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>',
  briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2M3 12h18"/>',
  chat: '<path d="M4 5h16v11H9l-5 4V5z"/><path d="M8 9h8M8 12h5"/>',
  home: '<path d="M4 11l8-7 8 7v9H4v-9z"/><path d="M10 20v-6h4v6"/>',
  book: '<path d="M4 4h7a2 2 0 012 2v14a2 2 0 00-2-2H4V4zM20 4h-7a2 2 0 00-2 2v14a2 2 0 012-2h7V4z"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  minus: '<path d="M6 12h12"/>',
  checklist: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="M3.5 6l1.5 1.5L8 4.5M3.5 12l1.5 1.5L8 10.5M3.5 18l1.5 1.5L8 16.5"/>',
});
const persona = (u) => PERSONA[u?.user_id] || { abbr: (ROLE_LABEL[u?.role] || "?").slice(0, 2).toUpperCase(), title: ROLE_LABEL[u?.role] || u?.role || "", color: roleColor(u?.role), icon: "info", job: "" };
const userById = (id) => S.users.find((u) => u.user_id === id) || { user_id: id, name: id };
function avatarFor(u, cls = "") {
  const p = persona(u);
  return `<span class="avatar role-av ${cls}" style="background:${p.color}" title="${h(p.title)} (${h(p.abbr)})">${ic(p.icon)}</span>`;
}
const isField = () => S.session?.user?.role === "case_officer";
const meId = () => S.session?.user?.user_id;

async function loadThreads() { try { S.threads = await api("/api/followups"); } catch (_) { S.threads = []; } }
async function loadHomeData() {
  const jobs = [loadPackages(), loadThreads(), loadFlow()];
  if (can("view_released")) jobs.push(api("/api/released").then((r) => (S.released = r)).catch(() => (S.released = [])));
  if (can("view_network") && !S.network?.clusters?.length) jobs.push(api("/api/network").then((r) => (S.network = r)).catch(() => {}));
  if (can("view_audit")) jobs.push(api("/api/audit").then((r) => (S.audit = r)).catch(() => {}));
  if (!isField()) jobs.push(loadMyAssets());
  if (isField()) jobs.push(loadMyAssets(), api("/api/my-reporting").then((r) => (S.myReporting = r)).catch(() => (S.myReporting = [])));
  if (can("view_network")) jobs.push(loadAssetProfiles());
  jobs.push(loadOversight());
  await Promise.all(jobs);
}
const threadFor = (type, id) => (S.threads || []).find((t) => t.subject_type === type && t.subject_id === id);
const myAssets = () => {
  const out = {};
  for (const p of S.packages || []) (out[p.asset_id] ||= { id: p.asset_id, name: p.cryptonym, cover: p.cover_position, pkgs: [] }).pkgs.push(p);
  for (const a of S.session.user.compartments) out[a] ||= { id: a, name: srcName(a) !== a ? srcName(a) : a, cover: "", pkgs: [] };
  return Object.values(out);
};

// ---- thread widget, used on the follow-ups page, the case officer home and in Review
function threadBox(type, id, opts = {}) {
  const t = threadFor(type, id), msgs = t?.messages || [], station = can("dispose");
  const log = msgs.map((m) => {
    const u = userById(m.author), mine = m.author === meId();
    if (m.kind !== "message") return `<div class="fu-event">${m.kind === "resolved" ? ic("check") : ic("flag")}<span>${h(persona(u).title)} ${m.kind === "resolved" ? "marked this resolved" : "reopened this"} · ${h(fmtDate(m.created_at))} ${fmtTime(m.created_at)}${m.body ? ` · “${h(m.body)}”` : ""}</span></div>`;
    return `<div class="fu-msg ${mine ? "mine" : ""}">${avatarFor(u, "xs")}<div><div class="fu-meta"><b>${h(persona(u).title)}</b> ${h(persona(u).abbr === "CO" ? "· field" : "· station")} · ${h(fmtDate(m.created_at))} ${fmtTime(m.created_at)}</div><p>${h(m.body)}</p></div></div>`;
  }).join("");
  const key = `${type}-${id}`.replace(/[^A-Za-z0-9_-]/g, "_");
  const status = threadStatus(t);
  const ctrl = station && t ? (t.status === "resolved"
    ? `<button class="btn sm" data-act="fustatus" data-st="${type}" data-sid="${h(id)}" data-res="0">Reopen</button>`
    : `<button class="btn sm" data-act="fustatus" data-st="${type}" data-sid="${h(id)}" data-res="1">${ic("check")} Mark resolved</button>`) : "";
  const hint = !isField() && type === "package" ? "Write in your own words. Don't paste location or CI record details." : !isField() ? "The case officer sees this reply next to the released ruling." : "The station sees your reply next to its ruling.";
  return `<div class="fu ${opts.compact ? "compact" : ""}">
    ${opts.title === false ? "" : `<div class="fu-h"><b>${opts.title || "Follow-up"}</b>${status}${ctrl}</div>`}
    ${log ? `<div class="fu-log">${log}</div>` : `<p class="hint">${opts.empty || "No messages yet."}</p>`}
    ${t?.status === "resolved" && !station ? "" : `<div class="fu-reply">${fuQuick(type, id, key)}<textarea id="fu_${key}" rows="2" placeholder="${isField() ? "Reply to the station…" : "Write to the case officer…"}"></textarea>
      <div class="fu-row"><span class="hint">${hint}</span><button class="btn primary sm" data-act="fusend" data-st="${type}" data-sid="${h(id)}" data-key="${key}">${ic("chat")} Send</button></div></div>`}
  </div>`;
}

// Quick replies: one click fills the box with a starter; you edit it and press Send. A person still sends every message.
function fuQuick(type, id, key) {
  const r = type === "finding" ? (S.released || []).find((x) => x.finding_id === id) : null;
  const qs = isField()
    ? (type === "package" ? ["Update from the field: ", "Question for the station: "]
      : r?.decision === "dismissed" ? ["Thank you, noted. No further action from me.", "Understood. I'll keep watching for this at future meetings."]
      : ["I'll re-debrief the asset on this at our next meeting and report back.", "The asset has context the station may not have: ", "Can the station say, in general terms, what the records show here?"])
    : ["Thank you. The ruling stands on the records; please re-debrief the asset at the next meeting.", "Noted. That context changes the picture; we'll re-check and update the ruling.", "Please ask the asset where they were between "];
  return `<div class="fu-quick"><span>Quick reply</span>${qs.map((q) => `<button type="button" class="nf-chip" data-act="fuchip" data-key="${key}" data-q="${h(q)}">${h(q.trim().replace(/:$/, "…").replace(/between$/, "between …"))}</button>`).join("")}</div>`;
}
function threadStatus(t) {
  if (!t) return "";
  const yours = t.status === "open" && t.waiting_on === (isField() ? "field" : "station");
  return `<span class="fu-status ${t.status} ${yours ? "fu-you" : ""}">${t.status === "resolved" ? "Resolved" : yours ? "Waiting on you" : t.waiting_on ? `Waiting on ${t.waiting_on === "field" ? "the case officer" : "the station"}` : "Open"}</span>`;
}
// Follow-ups is the one place messages are written; everywhere else shows a preview and a button into it.
function threadPreview(type, id, opts = {}) {
  const t = threadFor(type, id), msgs = (t?.messages || []).filter((m) => m.kind === "message"), last = msgs[msgs.length - 1];
  const yours = !t ? isField() : t.status === "open" && t.waiting_on === (isField() ? "field" : "station");
  const lu = last && userById(last.author);
  const line = last ? `<div class="tpv-last">${avatarFor(lu, "xs")}<span><b>${h(persona(lu).title)}:</b> ${h(last.body.length > 120 ? last.body.slice(0, 117) + "…" : last.body)}</span></div>`
    : `<p class="hint">${opts.empty || "No messages yet."}</p>`;
  return `<div class="tpv ${yours ? "hot" : ""}"><div class="tpv-h"><b>${ic("chat")} ${opts.title || "Follow-up"}</b>${t ? threadStatus(t) : isField() ? `<span class="fu-status fu-you">Not answered yet</span>` : ""}
      ${msgs.length ? `<span class="faint small">${plural(msgs.length, "message")}</span>` : ""}</div>${line}
    <button class="btn ${yours ? "primary" : ""} sm" data-act="fuopen" data-st="${type}" data-sid="${h(id)}" data-label="${h(opts.label || "")}" data-asset="${h(opts.asset || t?.asset_id || "")}">
      ${yours ? "Reply" : "Open the thread"} in Follow-ups ${ic("right")}</button></div>`;
}

// ---- role homes
function stepStrip(steps) {
  return `<ol class="wf-steps">${steps.map((s, i) => `<li class="${s.state || ""}"><button ${s.act || ""}><span class="n">${i + 1}</span>
      <span class="st-t"><b>${h(s.t)}</b><span>${s.sub}</span></span>${s.count != null ? `<span class="st-c ${s.count ? "hot" : ""}">${s.count}</span>` : ""}</button></li>`).join("")}</ol>`;
}
function hello(extra = "") {
  return `${whoBar(extra)}${assetStrip()}${nextStep()}${homeRoutes()}`;
}
function queueRow(icon, title, sub, btn, cls = "") {
  return `<div class="q-row ${cls}"><span class="q-ic">${ic(icon)}</span><div class="q-t"><b>${title}</b><span>${sub}</span></div>${btn}</div>`;
}
function homeDash() {
  if (!S.session) return loading;
  const u = S.session.user;
  const html = u.role === "validation_officer" ? officerHome(true) : u.role === "chief_of_station" ? chiefHome() : u.role === "cmo" ? cmoHome() : fieldHome();
  return html.replace('<div class="page">', '<div class="page home">');      // the home-only tidy rules apply here, not on other pages
}
function officerHome(ci) {
  const pk = S.packages || [];
  const unread = pk.filter((p) => !p.latest && !p.running), running = pk.filter((p) => p.running);
  const openFl = pk.reduce((a, p) => a + (p.latest?.open_flags || 0), 0);
  const toRelease = pk.reduce((a, p) => a + Math.max(0, (p.latest?.ruled || 0) - (p.latest?.released || 0)), 0);
  const fieldWaiting = (S.threads || []).filter((t) => t.status === "open" && t.waiting_on === "station");
  const first = (pred) => pk.find(pred)?.package_id;
  const go4 = (id, step) => id ? `data-pkg="${h(id)}" data-gostep="${step}"` : `data-view="packages"`;
  const steps = stepStrip([
    { t: "Intake", sub: "New meeting packages", count: unread.length, act: go4(first((p) => !p.latest && !p.running), 1) },
    { t: "AAVS read", sub: running.length ? "Reading now" : "Start a read", count: running.length, act: go4(first((p) => p.running) || first((p) => !p.latest), 2) },
    { t: "Review", sub: "Rule on each flag", count: openFl, act: go4(first((p) => p.latest?.open_flags), 3) },
    { t: "Release & follow up", sub: "Send rulings, answer the field", count: toRelease + fieldWaiting.length, act: go4(first((p) => (p.latest?.ruled || 0) > (p.latest?.released || 0)), 4) },
  ]);
  const q = [];
  for (const p of pk) {
    const nm = `${h(p.cryptonym || p.asset_id)} · ${h(fmtDate(p.meeting_date))}`;
    const due = dueChip(p);
    if (p.running) q.push(queueRow("play", `AAVS is reading ${nm}`, "Results appear in Review when it finishes.", `<button class="btn sm" data-pkg="${h(p.package_id)}" data-gostep="2">Watch</button>`));
    else if (!p.latest) q.push(queueRow("inbox", `New package: ${nm} ${due}`, `${plural(p.documents.length, "document")} · not read yet`, `<button class="btn primary sm" data-pkg="${h(p.package_id)}" data-gostep="2">Start read</button>`));
    else if (p.latest.open_flags) q.push(queueRow("flag", `${plural(p.latest.open_flags, "flag")} to rule on · ${nm} ${due}`, `${p.latest.flags} flagged of ${p.latest.findings} claims`, `<button class="btn primary sm" data-pkg="${h(p.package_id)}" data-gostep="3">Rule on flags</button>`, p.latest.counts?.DISCREPANCY ? "urgent" : ""));
    else if ((p.latest.ruled || 0) > (p.latest.released || 0)) q.push(queueRow("upload", `Rulings ready to release · ${nm}`, `${p.latest.ruled - p.latest.released} not yet sent to anyone`, `<button class="btn sm" data-pkg="${h(p.package_id)}" data-gostep="4">Release</button>`));
  }
  fieldWaiting.forEach((t) => q.push(queueRow("chat", `Case officer replied · ${h(srcName(t.asset_id))}`, h((t.messages.filter((m) => m.kind === "message").pop() || {}).body?.slice(0, 90) || ""), `<button class="btn primary sm" data-act="fuopen" data-st="${t.subject_type}" data-sid="${h(t.subject_id)}">Answer</button>`, "urgent")));
  const pairs = (S.network?.pairs || []).filter((p) => p.count >= 2);
  const disc = pk.reduce((a, p) => a + (p.latest?.counts?.DISCREPANCY || 0), 0);
  const pulls = (S.audit || []).filter((r) => r.action === "collection:location_query").length;
  const ciPanel = ci ? `<div class="card panel ci"><div class="panel-h"><b>${ic("shield")} Counterintelligence signals</b><button class="linkbtn" data-view="network">Network view ›</button></div>
      <div class="sig-grid"><div><b class="${pairs.length ? "t-disc" : ""}">${pairs.length}</b><span>source pairs aligning on 2+ stories</span></div>
        <div><b class="${disc ? "t-disc" : ""}">${disc}</b><span>discrepancies in the latest reads</span></div>
        <div><b>${pulls}</b><span>location pulls logged</span></div></div>
      ${pairs.map((p) => `<div class="callout warn">${ic("alert")}<span><b>${p.sources.map((s) => h(srcName(s))).join(" ↔ ")}</b> aligned on ${p.count} stories. <button class="linkbtn" data-act="pairfilter" data-a="${h(p.sources[0])}" data-b="${h(p.sources[1])}">See the stories</button></span></div>`).join("")}</div>` : "";
  const assets = myAssets().map((a) => `<button class="srcrow" data-act="source" data-src="${h(a.id)}"><b>${h(a.name || a.id)}</b><span class="mono faint">${h(a.id)}</span><span>${plural(a.pkgs.length, "package")}</span>${ic("right")}</button>`).join("");
  return `<div class="page">${hello()}
    <div class="card panel"><div class="panel-h"><b>Waiting on you</b><span class="hint">Most urgent first</span></div>
      ${q.length ? q.join("") : `<div class="empty">${ic("check")}<b>Nothing waiting on you.</b><span>New packages, flags to rule on and replies from the field appear here.</span></div>`}</div>
    <details class="more-fold home-more"><summary>${ic("down")} More: next meetings, counterintelligence signals, sources you cover</summary>
      ${nextMeetingsPanel()}${assetGlance()}<div class="dash-cols"><div>${ciPanel}</div><div class="card panel"><div class="panel-h"><b>Sources you cover</b></div>${assets}</div></div>${oversightStrip("Beyond the single package")}</details></div>`;
}
function chiefHome() {
  const rel = S.released || [], th = S.threads || [], audit = S.audit || [], pk = S.packages || [];
  const denials = audit.filter((r) => r.action.startsWith("denied")).length, pulls = audit.filter((r) => r.action.startsWith("collection:")).length;
  const pairs = (S.network?.pairs || []).filter((p) => p.count >= 2);
  const tile = (n, t, tone, act) => `<button class="atile ${n && tone ? "t-" + tone : ""}" ${act}><b>${n}</b><span>${t}</span></button>`;
  const rows = myAssets().map((a) => {
    const r = rel.filter((x) => x.asset_id === a.id), last = a.pkgs.map((p) => p.meeting_date).sort().pop();
    const conf = r.filter((x) => x.decision === "confirmed" && x.status === "DISCREPANCY").length;
    const openT = th.filter((t) => t.asset_id === a.id && t.status === "open").length;
    const al = pairs.filter((p) => p.sources.includes(a.id)).length;
    return `<tr data-act="source" data-src="${h(a.id)}"><td><b>${h(a.name || a.id)}</b> <span class="mono faint">${h(a.id)}</span><div class="faint small">${h(a.cover || "")}</div></td>
      <td>${last ? h(fmtDate(last)) : "—"}</td><td class="num">${a.pkgs.length}</td><td class="num">${r.length}</td>
      <td class="num ${conf ? "t-disc" : "faint"}">${conf}</td><td class="num ${al ? "t-match" : "faint"}">${al}</td><td class="num ${openT ? "t-match" : "faint"}">${openT}</td></tr>`;
  }).join("");
  const steps = stepStrip([
    { t: "Station picture", sub: "Every source at a glance", act: `data-act="jump" data-to="master"` },
    { t: "Alerts", sub: "Alignments, refusals", count: pairs.length + denials, act: `data-view="network"` },
    { t: "Rulings", sub: "What reached you", count: rel.length, act: `data-view="released"` },
    { t: "Oversight", sub: "Audit log", count: pulls, act: `data-view="audit"` },
  ]);
  return `<div class="page desk-home">${whoBar()}${assetStrip()}
    ${chiefDesk()}
    ${countersignPanel()}
    ${oversightStrip()}
    <details class="more-fold home-more"><summary>${ic("down")} More: every source, alerts</summary>
    <div class="atiles">${tile(myAssets().length, "sources", "", `data-act="jump" data-to="master"`)}${tile(pk.length, "meeting packages", "", `data-act="jump" data-to="master"`)}
      ${tile(rel.length, "rulings released to you", "", `data-view="released"`)}${tile(pairs.length, "repeated alignments", "match", `data-view="network"`)}
      ${tile(denials, "refused requests", "disc", `data-view="audit"`)}${tile(pulls, "location pulls", "disc", `data-view="audit"`)}</div>
    ${assetGlance()}
    <div class="card panel" id="master"><div class="panel-h"><b>Station picture · every source</b><span class="hint">Click a source for its profile</span></div>
      <div class="tblwrap"><table class="master"><thead><tr><th>Source</th><th>Last meeting</th><th class="num">Packages</th><th class="num">Rulings to you</th><th class="num">Concerns that stand</th><th class="num">Alignments</th><th class="num">Open follow-ups</th></tr></thead><tbody>${rows}</tbody></table></div></div>
    ${pairs.length ? `<div class="callout warn">${ic("alert")}<span>${pairs.map((p) => `<b>${p.sources.map((s) => h(srcName(s))).join(" ↔ ")}</b> aligned on ${p.count} separate stories.`).join(" ")} <button class="linkbtn" data-view="network">Open network view</button></span></div>` : ""}
    </details></div>`;
}
function cmoHome() {
  const rel = S.released || [];
  const by = {};
  rel.forEach((r) => { const b = (by[r.asset_id] ||= { n: 0, confirmed: 0, dismissed: 0, disc: 0 }); b.n++; b[r.decision] = (b[r.decision] || 0) + 1; if (r.status === "DISCREPANCY" && r.decision === "confirmed") b.disc++; });
  const rows = myAssets().map((a) => { const b = by[a.id] || { n: 0, confirmed: 0, dismissed: 0, disc: 0 };
    return `<tr><td><b>${h(a.name || a.id)}</b> <span class="mono faint">${h(a.id)}</span></td><td class="num">${b.n}</td><td class="num">${b.confirmed || 0}</td><td class="num">${b.dismissed || 0}</td><td class="num ${b.disc ? "t-disc" : "faint"}">${b.disc}</td></tr>`; }).join("");
  const steps = stepStrip([
    { t: "Released rulings", sub: "What the station decided", count: rel.length, act: `data-view="released"` },
    { t: "Rulings by source", sub: "Which concerns stood and which were explained", act: `data-act="jump" data-to="bysrc"` },
    { t: "Follow up", sub: "Ask the station", count: (S.threads || []).filter((t) => t.status === "open").length, act: `data-view="followups"` },
  ]);
  return `<div class="page desk-home">${whoBar()}${assetStrip()}
    ${cmoDesk()}
    <details class="more-fold home-more"><summary>${ic("down")} More: released rulings by source, latest rulings</summary>
    <div class="card panel" id="bysrc"><div class="panel-h"><b>Released rulings by source</b></div>
      <div class="tblwrap"><table class="master"><thead><tr><th>Source</th><th class="num">Released</th><th class="num">Doesn't hold up</th><th class="num">Holds up</th><th class="num">Discrepancies that stand</th></tr></thead><tbody>${rows}</tbody></table></div></div>
    <div class="card panel"><div class="panel-h"><b>Latest rulings</b><button class="linkbtn" data-view="released">All released ›</button></div>
      ${rel.slice(0, 5).map(relRow).join("") || `<div class="empty">${ic("inbox")}<b>Nothing released to you yet.</b><span>Rulings appear here once a validation officer releases them to Collection Management.</span></div>`}</div>
    </details></div>`;
}
function relRow(r) {
  return `<div class="q-row"><span class="q-ic">${ic("file")}</span><div class="q-t"><b>${h(r.claim_text)}</b>
    <span><span class="badge s-${r.status}">${h(label(r.status))}</span> <span class="pill ${r.decision}">${h(rulingLabel(r.decision, r.status))}</span> · ${h(srcName(r.asset_id))} · ${h(fmtDate(r.decided_at))}</span></div></div>`;
}
// ---- follow-ups page
function followupsPage() {
  const real = S.threads || [], f = S.fuFilter || "mine", fx = S.fuFocus;
  // Released rulings the case officer has not answered yet start here too, so every conversation lives on this page.
  const pending = isField() ? (S.released || []).filter((r) => !threadFor("finding", r.finding_id) && isNewRuling(r.finding_id)).map((r) => ({ subject_type: "finding", subject_id: r.finding_id, asset_id: r.asset_id, claim_text: r.claim_text, status: "open", waiting_on: "field", fresh: true })) : [];
  if (fx && !real.some((t) => t.subject_type === fx.type && t.subject_id === fx.id) && !pending.some((t) => t.subject_id === fx.id))
    pending.unshift({ subject_type: fx.type, subject_id: fx.id, asset_id: fx.asset, claim_text: fx.label, status: "open", fresh: true });
  const th = [...pending, ...real];
  const mine = (t) => t.status === "open" && t.waiting_on === (isField() ? "field" : "station");
  const isFx = (t) => fx && t.subject_type === fx.type && t.subject_id === fx.id;
  const list = th.filter((t) => f === "all" ? true : f === "open" ? t.status === "open" : f === "resolved" ? t.status === "resolved" : mine(t))
    .sort((a, b) => isFx(b) - isFx(a));
  const chip = (k, t, n) => `<button class="fchip ${f === k ? "on" : ""}" data-act="fufilter" data-k="${k}">${t}${n != null ? ` · ${n}` : ""}</button>`;
  const pkgs = S.packages || [];
  const cards = list.map((t) => `<div class="card fthread ${isFx(t) ? "focused" : ""} ${t.fresh && isField() ? "fresh" : ""}"><div class="ft-h"><span class="eyebrow">${t.subject_type === "finding" ? (t.fresh && isField() ? "New ruling · not answered yet" : "Released ruling") : "Meeting package"}${t.asset_id ? ` · ${h(srcName(t.asset_id))}` : ""}</span>
      <b>${t.subject_type === "finding" ? h(t.claim_text || "") : `Package ${h(t.subject_id)}`}</b>
      ${t.subject_type === "finding" && can("view_packet") && t.package_id ? `<button class="linkbtn" data-pkg="${h(t.package_id)}" data-gostep="3">Open the package in Review</button>` : ""}</div>
      ${threadBox(t.subject_type, t.subject_id, { title: "Thread", empty: t.fresh && isField() ? "Acknowledge the ruling, add context, or tell the station your next step." : undefined })}</div>`).join("");
  return `<div class="page narrow"><div class="page-head"><div><h1>Follow-ups</h1>
      <p>${isField() ? "Conversations with the station about your reporting." : "Conversations with the field about released rulings and meeting packages."}</p></div></div>
    <div class="card fu-new"><b>${ic("chat")} Start a thread about a meeting package</b>
      <div class="fu-row"><select class="select sm" id="fuNewPkg">${pkgs.map((p) => `<option value="${h(p.package_id)}">${h(p.cryptonym || p.asset_id)} · ${h(fmtDate(p.meeting_date))} · ${h(p.package_id)}</option>`).join("")}</select></div>
      <textarea id="fuNewBody" rows="2" placeholder="${isField() ? "Send the station an update or a question…" : "Ask the case officer to re-debrief or clarify… (no location or CI record details)"}"></textarea>
      <div class="fu-row"><span class="hint">Every message is permanent and recorded in the audit log.</span><button class="btn primary sm" data-act="funew">${ic("chat")} Send</button></div></div>
    <div class="fchips">${chip("mine", "Waiting on you", th.filter(mine).length)}${chip("open", "Open", th.filter((t) => t.status === "open").length)}${chip("resolved", "Resolved")}${chip("all", "All")}</div>
    ${cards || `<div class="card empty">${ic("chat")}<b>No threads here.</b><span>${f === "mine" ? "Nothing is waiting on you." : "Start one above."}</span></div>`}</div>`;
}

// ---- standards page (for reviewers; keeps the working screens uncluttered)
const GUARDRAILS = [
  ["No characterization of the asset; every ruling has a written reason", "No score appears anywhere. A ruling cannot be saved without at least 20 characters of reasoning.", "AAVS findings → Accept (the reason box); Agent controls → People decide"],
  ["Every flag traces to a source line and a record", "Each claim shows its cable line; each flag cites the records a check returned.", "AAVS findings → open a row; Intake → the tag under each line"],
  ["Unchecked claims are reported as unchecked, never clean", "Failed, refused or empty checks leave the claim Unchecked.", "AAVS findings → the grey \"can't be verified\" rows"],
  ["Compartmented access; every query and ruling logged", "Each role sees only its compartments; every view, check, ruling, release, refusal and follow-up is in the append-only log.", "Audit log; Agent controls → Whose access"],
  ["Case officers get dispositioned findings only", "Case officers see the claim, ruling and reasoning, never location or CI records. Open questions are not released to them.", "Case officer home → Station feedback"],
  ["Read-only holdings; no tasking, edits or contact", "Source records and original documents cannot be changed; AAVS only reads.", "Intake → original documents; Agent controls → Can reach / Cannot reach"],
  ["Location queries limited to the asset's devices and the claim window", "Pulls outside the window or on case officer devices are refused and logged as collection acts.", "Audit log → Location pulls"],
  ["Chief of Station is accountable", "The Chief of Station sees every source, all released rulings and the full audit log.", "Chief of Station home"],
];
const MCRIT = [["M1", "Ingest packages and extract claims, each quoting its line"], ["M2", "Plan checks per claim with a stated reason"], ["M3", "Check behavior against location records"],
  ["M4", "Find information published before the asset reported it"], ["M5", "Compare with the asset's own earlier reporting"], ["M6", "Compare with other sources; near-identical wording is not corroboration"],
  ["M7", "Evidence packet for every finding; no asset score"], ["M8", "Human ruling with written rationale; append-only"], ["M9", "Compartmented access and complete audit"], ["M10", "Station-wide pattern detection across sources"]];
function standardsLink() { return `<p class="std-link">${ic("book")} <button class="linkbtn" data-view="standards">Standards &amp; roles</button> · how AAVS meets the PRD guardrails</p>`; }
function standardsPage() {
  const s = S.standards;
  if (!s) return loading;
  const perms = Object.keys(s.permissions), LBL = { upload: "Upload packages", run_validation: "Run AAVS reads", view_packet: "See full evidence", dispose: "Rule & release", view_released: "See released rulings", view_audit: "See audit log", view_network: "Network view & profiles" };
  const roleCols = ["validation_officer", "chief_of_station", "cmo", "case_officer"], me = S.session.user;
  const PRD_PLACE = { validation_officer: ["Primary user", "PRD §3.1. You validate each asset's reporting, rule on every flag with a written reason, and decide who sees each ruling."],
    case_officer: ["Secondary user", "PRD §3.2. You run the asset and upload meeting reporting. You receive the station's rulings once they are released to you, never the raw location or CI records, and you can answer the station."],
    cmo: ["Secondary user", "PRD §3.2. You manage reporting and receive released findings that may need more scrutiny before you disseminate an FIR."],
    chief_of_station: ["Secondary user, accountable officer", "PRD §3.2 and §9.4. You oversee Station operations, receive released summaries, see the full audit log, and answer for how Station uses AAVS."] }[me.role] || ["", ""];
  const can_ = perms.filter((p) => s.permissions[p].includes(me.role)), cannot = perms.filter((p) => !s.permissions[p].includes(me.role));
  const yourRole = `<div class="card panel you-card"><div class="panel-h"><b>${avatarFor(me, "xs")} Your role: ${h(persona(me).title)} (${h(persona(me).abbr)}) · ${h(me.compartments.join(", "))}</b><span class="tag-you">${h(PRD_PLACE[0])}</span></div>
      <p>${h(PRD_PLACE[1])}</p>
      <div class="you-perms"><div><span class="eyebrow">You can</span>${can_.map((p) => `<span class="pchip ok">${ic("check")} ${h(LBL[p] || p)}</span>`).join("")}</div>
        <div><span class="eyebrow">You cannot</span>${cannot.map((p) => `<span class="pchip no">${ic("minus")} ${h(LBL[p] || p)}</span>`).join("") || `<span class="hint">Nothing withheld from your role.</span>`}</div></div>
      <p class="hint">The rest of this page describes the whole system and is the same for everyone.</p></div>`;
  const AB = { validation_officer: "VO / CI", chief_of_station: "COS", cmo: "CMO", case_officer: "CO" };
  const matrix = `<table class="master matrix"><thead><tr><th>Permission</th>${roleCols.map((r) => `<th class="num ${r === me.role ? "mine" : ""}" title="${h(ROLE_LABEL[r])}">${AB[r]}${r === me.role ? `<span class="you">You</span>` : ""}</th>`).join("")}</tr></thead><tbody>
    ${perms.map((p) => `<tr><td>${h(LBL[p] || p)} <span class="mono faint code">${h(p)}</span></td>${roleCols.map((r) => `<td class="num ${r === me.role ? "mine" : ""}">${s.permissions[p].includes(r) ? `<span class="yes">${ic("check")}</span>` : `<span class="faint">—</span>`}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  const people = s.users.map((u) => `<tr class="${u.user_id === me.user_id ? "mine" : ""}"><td>${avatarFor(u, "xs")}<b>${h(persona(u).title)}</b> <span class="mono faint">${h(persona(u).abbr)}</span>${u.user_id === me.user_id ? `<span class="you">You</span>` : ""}</td><td data-l="Role">${h(ROLE_LABEL[u.role])}</td><td data-l="Compartments">${h(u.compartments.join(", "))}</td><td data-l="Job">${h(persona(u).job)}</td></tr>`).join("");
  return `<div class="page narrow std"><div class="page-head"><div><h1>Standards &amp; roles</h1>
      <p>How this prototype meets the PRD's guardrails and acceptance criteria, in one place. The working screens show only what each person needs.</p></div></div>
    ${yourRole}
    ${standardsExtras()}
    <div class="card panel"><div class="panel-h"><b>Roles and what each can do</b><span class="hint">Enforced on the server, independent of the AI</span></div><div class="tblwrap">${matrix}</div>
      <p class="hint">VO / CI = Validation / CI Officer · COS = Chief of Station · CMO = Collection Management Officer · CO = Case Officer</p></div>
    <div class="card panel"><div class="panel-h"><b>Demo identities</b></div><div class="tblwrap"><table class="master stack"><thead><tr><th>Person</th><th>Role</th><th>Compartments</th><th>Job</th></tr></thead><tbody>${people}</tbody></table></div></div>
    <div class="card panel"><div class="panel-h"><b>Guardrails (PRD §9.5)</b></div>
      <ol class="guard">${GUARDRAILS.map(([t, d, w], i) => `<li><span class="gn">${i + 1}</span><div><b>${h(t)}</b><p>${h(d)}</p><span class="where-chip">Where to see it: ${h(w)}</span></div></li>`).join("")}</ol></div>
    <div class="card panel"><div class="panel-h"><b>Acceptance criteria M1–M10</b><span class="hint">Each is an automated test in tests/test_acceptance.py</span></div>
      <ul class="mlist">${MCRIT.map(([id, t]) => `<li><span class="mono">${id}</span>${h(t)}</li>`).join("")}</ul></div>
    <div class="card panel"><div class="panel-h"><b>How agreement between sources is treated</b></div><p class="hint" style="padding:0 2px 6px">${h(S.network?.caveat || "Agreement between sources is evidence to weigh, not corroboration. It can reflect a genuine event, a shared sub-source, or one service feeding several sources. Prior consistency never clears an asset.")}</p></div>
    <div class="card panel"><div class="panel-h"><b>This deployment</b></div><p class="hint" style="padding:0 2px 6px">AI engine: ${h(modeLabel(S.session.agent_mode))} · Press search: ${h({ offline: "synthetic corpus", tavily: "Tavily", brave: "Brave", gdelt: "GDELT" }[S.session.osint_backend] || S.session.osint_backend)} · All data synthetic.</p></div>
  </div>`;
}
// ------------------------------------------------------------------ PROTOTYPE: notifications, case officer home, source coverage
Object.assign(ICON, {
  bell: '<path d="M6 16V11a6 6 0 1112 0v5l1.5 2h-15L6 16z"/><path d="M10 20a2 2 0 004 0"/>',
  logout: '<path d="M15 4h3a2 2 0 012 2v12a2 2 0 01-2 2h-3"/><path d="M10 16l-4-4 4-4M6 12h10"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
  database: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3"/>',
});
const CHECK_ORDER = ["location_records", "transit_records", "ci_surveillance", "imagery", "prior_reporting", "cross_source", "open_source"];

// ---- notifications: rulings released to you, messages from the other side, threads closed
const seenKey = () => `aavs.seen.${meId()}`;
// Before someone first opens the bell, anything older than a week counts as already read.
const weekAgo = () => new Date(Date.now() - scenarioShiftMs() - 3 * 864e5).toISOString().slice(0, 19).replace("T", " ");
const lastSeen = () => { try { return localStorage.getItem(seenKey()) || weekAgo(); } catch (_) { return weekAgo(); } };
function notifications() {
  const me = meId(), out = [];
  if (!can("view_packet")) (S.released || []).forEach((r) => out.push({ at: r.decided_at, icon: "file", tone: r.status === "DISCREPANCY" ? "disc" : "",
    fid: r.finding_id, title: `New ruling: ${DECISION_SHORT[r.decision]}`, text: r.claim_text, go: isField() ? `data-act="jump" data-to="fb-need"` : `data-view="released"` }));
  (S.threads || []).forEach((t) => t.messages.forEach((m) => {
    if (m.author === me) return;
    const who = persona(userById(m.author)).title;
    const fid = t.subject_type === "finding" ? t.subject_id : null;
    if (m.kind === "message") out.push({ at: m.created_at, icon: "chat", fid, title: `${who} wrote`, text: m.body, go: `data-view="followups"` });
    else out.push({ at: m.created_at, icon: "check", fid, title: `${who} ${m.kind === "resolved" ? "resolved a thread" : "reopened a thread"}`, text: t.claim_text || t.subject_id, go: `data-view="followups"` });
  }));
  const seen = lastSeen();
  out.forEach((n) => (n.unread = String(n.at) > seen));
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
function bellButton() {
  const n = notifications().filter((x) => x.unread).length;
  return `<button class="btn ghost icon bell ${n ? "has" : ""}" data-act="bell" title="Notifications" aria-label="Notifications${n ? `, ${n} new` : ""}">${ic("bell")}${n ? `<span class="bdot">${n}</span>` : ""}</button>`;
}
function notifRow(n) {
  return `<button class="nrow2 ${n.unread ? "unread" : ""}" ${n.go}><span class="q-ic ${n.tone ? "t-" + n.tone : ""}">${ic(n.icon)}</span>
    <span class="nt"><b>${h(n.title)}</b><span>${h(String(n.text || "").slice(0, 110))}</span><i>${h(fmtDate(n.at))} ${fmtTime(n.at)}</i></span></button>`;
}
function bellMenu(anchor) {
  closeOverlays();
  const r = anchor.getBoundingClientRect(), list = notifications().slice(0, 12);
  document.body.insertAdjacentHTML("beforeend", `<div class="menu notif" style="top:${r.bottom + 6}px;right:${Math.max(8, innerWidth - r.right)}px">
    <div class="mh">Notifications${list.some((n) => n.unread) ? `<button class="linkbtn" data-act="markread">Mark all read</button>` : ""}</div>
    ${list.map(notifRow).join("") || `<p class="hint" style="padding:10px 12px">Nothing yet. New rulings and messages appear here.</p>`}</div>`);
}
function markRead() { try { localStorage.setItem(seenKey(), new Date().toISOString().replace("T", " ").slice(0, 19)); } catch (_) {} }

// ---- case officer: a picture of their own reporting (their own documents and released rulings only)
function coReportingPanel() {
  const ms = S.myReporting || [];
  if (!ms.length) return "";
  const today = scenarioToday();
  const pending = (m) => m.released_ids.filter((id) => { const t = threadFor("finding", id); return !t ? isNewRuling(id) : (t.status === "open" && t.waiting_on === "field"); }).length;
  const waitingYou = ms.reduce((a, m) => a + pending(m), 0) + (S.threads || []).filter((t) => t.subject_type === "package" && t.status === "open" && t.waiting_on === "field").length;
  const released = ms.reduce((a, m) => a + m.released_total, 0), withStation = ms.filter((m) => !m.released_total).length;
  const last = ms[ms.length - 1], nx = last.next && last.next.date && last.next.date >= today ? last.next : null;
  const days = nx ? Math.round((Date.parse(nx.date) - Date.parse(today)) / DAY_MS) : null;
  const tile = (n, t, tone, act) => `<button class="co-tile ${tone}" ${act}><b>${n}</b><span>${t}</span></button>`;
  const steps = ms.map((m) => { const pend = pending(m), got = m.released_total;
    const st = !got ? ["wait", "With the station"] : pend ? ["act", `${plural(got, "ruling")} · ${pend} to answer`] : ["done", `${plural(got, "ruling")} · up to date`];
    return `<li class="co-step ${st[0]}" ${got ? `data-act="jump" data-to="fb-need"` : ""}><span class="co-node">${st[0] === "done" ? ic("check") : st[0] === "act" ? ic("alert") : ic("minus")}</span>
      <b>${h(fmtDate(m.meeting_date).replace(/ \d{4}$/, ""))}</b><span class="co-chip">${h(st[1])}</span></li>`; }).join("");
  const nextStep = nx ? `<li class="co-step next"><span class="co-node">${ic("play")}</span><b>${h(fmtDate(nx.date).replace(/ \d{4}$/, ""))}</b>
      <span class="co-chip">Next meeting · in ${days} day${days === 1 ? "" : "s"}</span></li>` : "";
  const tot = {}; ms.forEach((m) => Object.entries(m.released).forEach(([k, v]) => (tot[k] = (tot[k] || 0) + v)));
  const all = Object.values(tot).reduce((a, b) => a + b, 0), DCOL = { confirmed: "#e5484d", dismissed: "#2fb37a", further_validation: "#e6a23c" };
  return `<div class="card panel co-rep"><div class="panel-h"><b>${ic("checklist")} My reporting</b><span class="hint">From your own cables and the rulings released to you</span></div>
    <div class="co-tiles">${tile(waitingYou, "waiting on you", waitingYou ? "hot" : "", `data-view="followups"`)}${tile(released, "rulings released to you", "", `data-act="jump" data-to="fb-need"`)}
      ${tile(withStation, `meeting${withStation === 1 ? "" : "s"} with the station`, "", "")}${tile(nx ? fmtDate(nx.date).replace(/ \d{4}$/, "") : "—", nx ? `next meeting · in ${days} day${days === 1 ? "" : "s"}${nx.site ? " · " + h(nx.site) : ""}` : "no next meeting set", nx && days <= 3 ? "soon" : "", "")}</div>
    <ol class="co-steps">${steps}${nextStep}</ol>
    ${all ? `<div class="co-fb"><span class="eyebrow">Station feedback so far</span><div class="co-bar">${Object.entries(tot).map(([k, v]) => `<i style="width:${(v / all) * 100}%;background:${DCOL[k] || "#999"}"></i>`).join("")}</div>
      <div class="co-legend">${Object.entries(tot).map(([k, v]) => `<span><i style="background:${DCOL[k] || "#999"}"></i><b>${v}</b> ${h((DECISION_SHORT[k] || k).toLowerCase())}</span>`).join("")}</div></div>` : ""}
    <p class="co-note">${ic("lock")} You see the station's rulings and reasoning once they are released to you. Location and CI records are never shown to case officers.</p></div>`;
}
function initCoMap() {}

// ---- case officer home
async function loadMyAssets() { try { S.myAssets = await api("/api/my-assets"); } catch (_) { S.myAssets = []; } }
function fieldHome() {
  const rel = S.released || [], th = S.threads || [], pk = S.packages || [];
  const assets = (S.myAssets && S.myAssets.length ? S.myAssets : myAssets().map((a) => ({ asset_id: a.id, cryptonym: a.name, cover_position: a.cover })));
  const waitingMe = th.filter((t) => t.status === "open" && t.waiting_on === "field").length;
  const unanswered = rel.filter((r) => !threadFor("finding", r.finding_id) && isNewRuling(r.finding_id)).length;
  const notes = notifications(), unread = notes.filter((n) => n.unread).length;
  const steps = stepStrip([
    { t: "Submit reporting", sub: "Upload the meeting package", act: `data-act="upload"` },
    { t: "Station validates", sub: `${plural(pk.length, "meeting")} submitted · you're notified of rulings`, state: "info" },
    { t: "Read the feedback", sub: "Rulings released to you", count: rel.length, act: `data-act="jump" data-to="fb-need"` },
    { t: "Respond", sub: "Answer questions, send updates", count: waitingMe + unanswered, act: `data-view="followups"` },
  ]);
  const cards = assets.map((a) => {
    const ap = pk.filter((p) => p.asset_id === a.asset_id).sort((x, y) => String(y.meeting_date).localeCompare(String(x.meeting_date)));
    const ar = rel.filter((r) => r.asset_id === a.asset_id), aw = th.filter((t) => t.asset_id === a.asset_id && t.status === "open" && t.waiting_on === "field").length;
    const next = aw ? `${plural(aw, "message")} waiting on you` : ar.some((r) => !threadFor("finding", r.finding_id) && isNewRuling(r.finding_id)) ? "New ruling to read and acknowledge" : ap.length ? "Waiting on station validation" : "Upload the first meeting package";
    return `<div class="card acard" style="border-top:5px solid ${(ASSET_STYLE[a.asset_id] || {}).color || "var(--line)"}"><div class="acard-h">${assetBadge(a.asset_id, 40)}<div><b>${h(a.cryptonym || a.asset_id)}</b><span class="mono faint">${h(a.asset_id)}</span></div>
        <span class="acard-next ${aw ? "hot" : ""}">${h(next)}</span></div>
      <dl class="acard-kv"><dt>Cover</dt><dd>${h(a.cover_position || "—")}</dd><dt>Station</dt><dd>${h(a.station || "—")}</dd><dt>Recruited</dt><dd>${h(a.recruited ? fmtDate(a.recruited) : "—")}</dd>
        <dt>Last meeting</dt><dd>${ap[0] ? h(fmtDate(ap[0].meeting_date)) : "None yet"}</dd><dt>Meetings logged</dt><dd>${ap.length}</dd><dt>Rulings received</dt><dd>${ar.length}</dd></dl>
      <div class="acard-hist">${ap.map((p) => `<div class="hist-row"><div><b>Meeting ${h(fmtDate(p.meeting_date))}</b><span><span class="mono">${h(p.package_id)}</span> · ${plural(rel.filter((r) => r.package_id === p.package_id).length, "ruling")} released to you</span></div>
          <button class="btn sm ghost" data-act="fupkg" data-sid="${h(p.package_id)}">${ic("chat")} Message</button></div>`).join("") || `<p class="hint">No meetings logged yet.</p>`}</div></div>`;
  }).join("");
  // v2: one line per ruling (the ruling and the claim); the station's reasoning and your reply open underneath.
  const fb = rel.slice().sort((a, b) => String(b.decided_at).localeCompare(String(a.decided_at))).map((r) => `<details class="card fb fb-line"><summary><span class="pill ${r.decision}">${h(rulingLabel(r.decision, r.status))}</span><span class="fb-claim">${h(r.claim_text)}</span><span class="faint small">${h(fmtDate(r.decided_at))}</span>${threadFor("finding", r.finding_id) ? `<span class="fb-t">${ic("chat")}</span>` : ""}${ic("down")}</summary>
      <div class="fb-b"><p class="fb-why">${PM}<b>Station's reasoning:</b> “${h(r.rationale)}”</p>
      ${threadPreview("finding", r.finding_id, { title: "Your response", label: r.claim_text, asset: r.asset_id, empty: "Add context, confirm you will re-debrief, or ask the station a question." })}</div></details>`).join("");
  const fbk = coFeedbackParts(), ns = nextStep();
  return `<div class="page co-home">${whoBar()}
    ${assetStrip()}
    <div class="co-top"><div class="co-top-l">${ns}${coReportingPanel()}</div>${coNotesBoard()}</div>
    ${fbk.need}
    ${homeRoutes()}
    ${fbk.done}
  </div>`;
}

// ---- what each claim was checked against
function checkState(f, key) {
  const cs = f?.checks_selected || {}, ch = (cs.checks || []).find((c) => c.check === key);
  if (!ch) return { s: "none", t: "Not run", tip: (cs.not_selected || []).includes(key) ? "AAVS did not select this check for this claim." : "Not run." };
  if (ch.status === "denied" || ch.status === "error") return { s: "fail", t: ch.status === "denied" ? "Refused" : "Failed", tip: ch.reason };
  const cited = (f.evidence || []).some((e) => e.check === key);
  if (!ch.records_returned) return { s: "empty", t: "Nothing found", tip: ch.reason };
  if (cited) return { s: { DISCREPANCY: "disc", SIGNIFICANT_MATCH: "match", CORROBORATED: "ok" }[f.status] || "seen", t: `${plural(ch.records_returned, "record")} · cited`, tip: ch.reason };
  return { s: "seen", t: plural(ch.records_returned, "record"), tip: ch.reason };
}
function checkedAgainst(f) {
  return `<div class="cov-strip" aria-label="Sources this claim was checked against"><span class="cov-l">Checked against</span>${CHECK_ORDER.map((k) => {
    const st = checkState(f, k);
    return `<span class="cov c-${st.s}" title="${h(CHECK_LABEL[k])}: ${h(st.tip || st.t)}">${ic(k)}<b>${h(CHECK_LABEL[k])}</b><i>${h(st.t)}</i></span>`; }).join("")}
    <button class="linkbtn" data-view="sources">About these sources</button></div>`;
}
function coverageGrid() {
  const its = items();
  if (!its.length) return "";
  const head = CHECK_ORDER.map((k) => `<th class="cg-h" title="${h(CHECK_LABEL[k])}">${ic(k)}<span>${h(CHECK_LABEL[k])}</span></th>`).join("");
  const rows = its.map((it) => { const f = it.finding || {}, s = f.status || "UNCHECKED";
    return `<tr data-claim="${h(it.claim.claim_id)}" data-goto="1"><td class="cg-claim"><span class="badge s-${h(s)}">${h(label(s))}</span><span>${h(shortClaim(it.claim.text))}</span></td>
      ${CHECK_ORDER.map((k) => { const st = checkState(f, k); return `<td class="cg c-${st.s}" title="${h(st.tip || st.t)}"><span>${{ none: "—", empty: "○", fail: "✕", seen: "●", disc: "●", match: "●", ok: "●" }[st.s]}</span></td>`; }).join("")}</tr>`; }).join("");
  return `<div class="card covgrid"><div class="panel-h"><b>${ic("grid")} What was checked against what</b><span class="hint">Click a claim to open it in Review</span></div>
    <div class="tblwrap"><table><thead><tr><th>Claim</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
    <div class="cg-key"><span><i class="c-disc">●</i> cited, conflicts</span><span><i class="c-match">●</i> cited, a concern</span><span><i class="c-ok">●</i> cited, supports</span><span><i class="c-seen">●</i> records found</span><span><i class="c-empty">○</i> checked, nothing found</span><span><i class="c-fail">✕</i> refused or failed</span><span><i class="c-none">—</i> not run</span></div></div>`;
}

// ---- validation sources page
const SOURCE_INFO = {
  location_records: { what: "Phone pings from the asset's own devices.", tests: "Where the asset was and when: routes, meetings, “I left my phone at home”.", limits: "Only the asset's devices, only inside the claim's time window, never case officer devices. Every pull is logged as a collection act.", who: "Validation officers" },
  ci_surveillance: { what: "Station countersurveillance observations.", tests: "Claims about being followed, or seeing no surveillance.", limits: "Shown only to validation officers; never released to case officers.", who: "Validation officers" },
  prior_reporting: { what: "The asset's own earlier reports.", tests: "Changes in claimed access or story over time.", limits: "Can raise a question but never counts as corroboration on its own.", who: "Validation officers" },
  cross_source: { what: "Reporting from other Station sources and liaison services.", tests: "Whether others report the same thing, contradict it, or use the same words.", limits: "Agreement is weighed, not counted as proof; near-identical wording is flagged as possible common sourcing.", who: "Validation officers; patterns in the Network view" },
  transit_records: { what: "Taps of the asset's own Prague transit card (synthetic).", tests: "Tram, metro and bus legs of a route: which stop, which line, what time.", limits: "Only the asset's own card, only inside the claim window; logged as a collection act. Shows the card was used, not who used it.", who: "Validation officers" },
  imagery: { what: "Station imagery: fixed cameras, liaison images and commercial satellite pictures of named sites (synthetic).", tests: "Claims about what happened at a place: vehicles, loading, events, people arriving.", limits: "Covers only the times and places imaged; no imagery is not evidence that nothing happened.", who: "Validation officers" },
  open_source: { what: "Press and public reporting.", tests: "Whether a story was public before the asset reported it, and what public reporting says.", limits: "Searches are restricted to before and after the report date; in demo mode it searches a synthetic press corpus.", who: "Validation officers" },
};
const PROPOSED_SOURCES = [
  ["Live news monitoring", "Continuous search of Czech, Russian and international outlets for events the asset reports, e.g. an expulsion story naming different diplomats than the asset named.", "Partly built: the Tavily press-search mode searches real news today. A continuous feed and name matching are not built.", "proposed"],
  ["Official public records", "Diplomatic lists, foreign-ministry announcements and gazettes, to confirm names, titles and postings the asset reports.", "Not connected. Public data; low legal risk.", "proposed"],
  ["Asset's public social media", "Public posts by the asset or their circle, to test travel, events and associations.", "Not connected. Public posts only, and it needs a minimization rule like the location window before use.", "proposed"],
  ["Search-engine or browsing history", "What the asset searched for online.", "Out of scope. This is not open-source information: it needs device access or provider records under specific legal authority, and it would break the system's read-only, minimization guardrails.", "out"],
];
async function loadCatalog() { try { S.catalog = await api("/api/sources-catalog"); } catch (e) { S.catalog = { error: e.message }; } }
function sourcesPage() {
  const c = S.catalog;
  if (!c) return loading;
  const span = (s) => s && s.a ? `${fmtDate(s.a)} – ${fmtDate(s.b)}` : "—";
  const cards = CHECK_ORDER.map((k) => { const i = SOURCE_INFO[k], d = c[k] || {};
    return `<div class="card src-card"><div class="src-h"><span class="q-ic">${ic(k)}</span><div><b>${h(CHECK_LABEL[k])}</b><span class="src-live">Connected</span></div>
        <div class="src-n"><b>${d.records ?? "—"}</b><span>records</span></div><div class="src-n"><b>${d.checks_run ?? "—"}</b><span>checks run</span></div></div>
      <dl class="acard-kv"><dt>What it holds</dt><dd>${h(i.what)}${k === "location_records" && d.devices ? ` ${plural(d.devices, "device")} on file.` : ""}</dd>
        <dt>Tests claims about</dt><dd>${h(i.tests)}</dd><dt>Limits</dt><dd>${h(i.limits)}</dd><dt>Coverage</dt><dd>${h(span(d.span))}${k === "open_source" && d.backend ? ` · search backend: ${h(d.backend)}` : ""}</dd><dt>Who sees results</dt><dd>${h(i.who)}</dd></dl></div>`; }).join("");
  const prop = PROPOSED_SOURCES.map(([t, d, st, kind]) => `<div class="card src-card prop ${kind}"><div class="src-h"><span class="q-ic">${ic(kind === "out" ? "lock" : "database")}</span><div><b>${h(t)}</b>
      <span class="src-${kind === "out" ? "out" : "prop"}">${kind === "out" ? "Out of scope" : "Proposed"}</span></div></div><p>${h(d)}</p><p class="hint">${h(st)}</p></div>`).join("");
  return `<div class="page narrow"><div class="page-head"><div><h1>Validation sources</h1>
      <p>Every claim can be tested against these sources. AAVS picks the ones that fit each claim and states why; the AAVS findings page shows which it used.</p></div></div>
    ${c.error ? `<div class="callout">${ic("alert")}<span>${h(c.error)}</span></div>` : `<div class="src-grid">${cards}</div>`}
    <div class="eyebrow sec">Not connected yet</div><div class="src-grid">${prop}</div>${standardsLink()}</div>`;
}
// ------------------------------------------------------------------ PROTOTYPE: asset identity, charts, claim web, popups
const ASSET_STYLE = {
  "A-017": { color: "#c98a0b", mono: "AMB", tag: "Consular registry, Russian Embassy" },
  "A-022": { color: "#0e8fa8", mono: "TIN", tag: "Driver, Russian trade mission" },
  "S-HALYARD": { color: "#7a5af8", mono: "HAL", tag: "Separate Station asset" },
  "LIAISON-CZ": { color: "#64748b", mono: "CZ", tag: "Czech liaison service" },
  "S-NOTIONAL-3": { color: "#94a3b8", mono: "PTR", tag: "Partner service" },
};
const STATUS_COLOR = { DISCREPANCY: "#d92d20", SIGNIFICANT_MATCH: "#c4590b", CORROBORATED: "#067647", UNCHECKED: "#8a94a6", NEEDS_CLARIFICATION: "#6941c6" };
const STATUS_WORDS = { DISCREPANCY: "contradicted by records", SIGNIFICANT_MATCH: "match that raises a concern", CORROBORATED: "supported by an outside record", UNCHECKED: "could not be checked", NEEDS_CLARIFICATION: "needs clarification" };
const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);
function assetBadge(id, size = 40) {
  const st = ASSET_STYLE[id] || { color: srcColor(id), mono: String(id).replace(/^[A-Z]+-/, "").slice(0, 3) };
  return `<svg class="abadge" width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true"><path d="M20 1.5l16 9.2v18.6L20 38.5 4 29.3V10.7z" fill="${st.color}"/>
    <path d="M20 5l13 7.5v15L20 35 7 27.5v-15z" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="1"/>
    <text x="20" y="24" text-anchor="middle" font-size="${st.mono.length > 2 ? 10.5 : 12}" font-weight="800" fill="#fff" font-family="system-ui, sans-serif" letter-spacing=".5">${h(st.mono)}</text></svg>`;
}

// ---- charts
function donut(counts, total, size = 132) {
  const r = 48, c = 2 * Math.PI * r; let off = 0;
  const segs = ORDER.filter((s) => counts[s]).map((s) => { const len = (counts[s] / total) * c;
    const seg = `<circle r="${r}" cx="60" cy="60" fill="none" stroke="${STATUS_COLOR[s]}" stroke-width="16" stroke-dasharray="${len} ${c - len}" stroke-dashoffset="${-off}" transform="rotate(-90 60 60)"><title>${h(label(s))}: ${counts[s]} (${pct(counts[s], total)}%)</title></circle>`;
    off += len; return seg; }).join("");
  return `<svg class="donut" width="${size}" height="${size}" viewBox="0 0 120 120" role="img" aria-label="Claims by outcome"><circle r="${r}" cx="60" cy="60" fill="none" stroke="var(--line-2)" stroke-width="16"/>${segs}
    <text x="60" y="58" text-anchor="middle" font-size="24" font-weight="800" fill="var(--ink)">${total}</text><text x="60" y="75" text-anchor="middle" font-size="10" fill="var(--muted)">claims</text></svg>`;
}
function pctRows(counts, total) {
  return `<div class="pct-rows">${ORDER.filter((s) => counts[s]).map((s) => `<div class="pct-row"><span class="pct-n" style="color:${STATUS_COLOR[s]}">${pct(counts[s], total)}%</span>
    <span class="pct-t"><b>${counts[s]} of ${total}</b> ${h(STATUS_WORDS[s] || label(s))}</span><span class="pct-bar"><i style="width:${pct(counts[s], total)}%;background:${STATUS_COLOR[s]}"></i></span></div>`).join("")}</div>`;
}
function trendRows(pkgs) {
  const read = pkgs.filter((p) => Object.keys(p.counts || {}).length);
  if (!read.length) return `<p class="hint">No meetings read yet.</p>`;
  return `<div class="trend">${read.map((p) => { const t = Object.values(p.counts).reduce((a, b) => a + b, 0), d = p.counts.DISCREPANCY || 0;
    return `<button class="trend-row" data-pkg="${h(p.package_id)}" title="Open ${h(p.package_id)}"><span class="tr-date">${h(fmtDate(p.meeting_date))}</span>
      <span class="tr-bar">${ORDER.filter((s) => p.counts[s]).map((s) => `<i style="width:${(p.counts[s] / t) * 100}%;background:${STATUS_COLOR[s]}" title="${h(label(s))}: ${p.counts[s]}"></i>`).join("")}</span>
      <span class="tr-n ${d ? "t-disc" : ""}"><b>${pct(d, t)}%</b> contradicted</span></button>`; }).join("")}</div>`;
}
function sparkline(pkgs, color) {
  const pts = pkgs.filter((p) => Object.keys(p.counts || {}).length).map((p) => { const t = Object.values(p.counts).reduce((a, b) => a + b, 0); return pct(p.counts.DISCREPANCY || 0, t); });
  if (pts.length < 2) return "";
  const W = 120, H = 34, step = W / (pts.length - 1);
  const d = pts.map((v, i) => `${i ? "L" : "M"}${(i * step).toFixed(1)},${(H - 3 - (v / 100) * (H - 8)).toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  return `<svg class="spark" width="${W}" height="${H}" viewBox="-2 0 ${W + 4} ${H}" aria-label="Share of claims contradicted, by meeting"><path d="${d}" fill="none" stroke="${color}" stroke-width="2"/>
    <circle cx="${W}" cy="${(H - 3 - (last / 100) * (H - 8)).toFixed(1)}" r="3" fill="${color}"/></svg>`;
}

// ---- claim web: meetings -> claims -> evidence and other sources
function claimWeb(p) {
  const cl = p.claims || [];
  if (!cl.length) return `<p class="hint">No claims read yet.</p>`;
  const meetings = [...new Set(cl.map((c) => c.meeting_date))].sort();
  const right = [...CHECK_ORDER.map((k) => ({ id: "chk:" + k, label: CHECK_LABEL[k], color: "var(--ink-2)", icon: k })),
    ...[...new Set(cl.flatMap((c) => c.story_partners))].map((s) => ({ id: "src:" + s, label: srcName(s), color: (ASSET_STYLE[s] || {}).color || srcColor(s), src: s }))];
  const rowH = 22, H = Math.max(cl.length * rowH + 40, right.length * 40 + 40), W = 900, x1 = 110, x2 = 330, x3 = 700, xo = x2 + 215;
  const cy = (i, n) => 30 + (i + 0.5) * ((H - 50) / n);
  const mY = Object.fromEntries(meetings.map((m, i) => [m, cy(i, meetings.length)]));
  const sorted = [...cl].sort((a, b) => String(a.meeting_date).localeCompare(String(b.meeting_date)));
  const cY = Object.fromEntries(sorted.map((c, i) => [c.claim_id, cy(i, sorted.length)]));
  const rY = Object.fromEntries(right.map((r, i) => [r.id, cy(i, right.length)]));
  const curve = (xa, ya, xb, yb) => `M${xa},${ya} C${(xa + xb) / 2},${ya} ${(xa + xb) / 2},${yb} ${xb},${yb}`;
  const edges = [];
  sorted.forEach((c) => {
    edges.push(`<path class="we" data-n="m:${h(c.meeting_date)} c:${h(c.claim_id)}" d="${curve(x1 + 8, mY[c.meeting_date], x2 - 6, cY[c.claim_id])}" stroke="${STATUS_COLOR[c.status] || "#999"}"/>`);
    c.cited_checks.forEach((k) => edges.push(`<path class="we" data-n="c:${h(c.claim_id)} chk:${h(k)}" d="${curve(xo, cY[c.claim_id], x3 - 8, rY["chk:" + k])}" stroke="${STATUS_COLOR[c.status] || "#999"}"/>`));
    c.story_partners.forEach((s) => edges.push(`<path class="we dash" data-n="c:${h(c.claim_id)} src:${h(s)}" d="${curve(xo, cY[c.claim_id], x3 - 8, rY["src:" + s])}" stroke="${(ASSET_STYLE[s] || {}).color || "#999"}"/>`));
  });
  const mNodes = meetings.map((m) => `<g class="wn" data-k="m:${h(m)}"><circle cx="${x1}" cy="${mY[m]}" r="8" fill="var(--panel)" stroke="var(--ink-2)" stroke-width="2"/>
    <text x="${x1 - 14}" y="${mY[m] + 4}" text-anchor="end" font-size="12" font-weight="600" fill="var(--ink)">${h(fmtDate(m))}</text></g>`).join("");
  const cNodes = sorted.map((c) => `<g class="wn" data-k="c:${h(c.claim_id)}" ${can("view_packet") ? `data-act="netclaim" data-npkg="${h(c.package_id)}" data-nclaim="${h(c.claim_id)}"` : ""}>
    <title>${h(label(c.status))} · ${h(c.text)}</title><circle cx="${x2}" cy="${cY[c.claim_id]}" r="6" fill="${STATUS_COLOR[c.status] || "#999"}"/>
    <text x="${x2 + 12}" y="${cY[c.claim_id] + 4}" font-size="11" fill="var(--ink-2)">${h(c.text.replace(/^(ASSET STATED|SOURCE COMMENT:)\s*/i, "").slice(0, 32))}…</text>
    <line x1="${x2 + 12 + 190}" y1="${cY[c.claim_id]}" x2="${xo}" y2="${cY[c.claim_id]}" stroke="var(--line)" stroke-dasharray="2 3"/></g>`).join("");
  const rNodes = right.map((r) => `<g class="wn" data-k="${h(r.id)}" ${r.src ? `data-act="source" data-src="${h(r.src)}"` : ""}><circle cx="${x3}" cy="${rY[r.id]}" r="9" fill="${r.src ? r.color : "var(--panel)"}" stroke="${r.src ? r.color : "var(--ink-2)"}" stroke-width="2"/>
    <text x="${x3 + 16}" y="${rY[r.id] + 4}" font-size="12" font-weight="600" fill="var(--ink)">${h(r.label)}</text>${r.src ? `<text x="${x3 + 16}" y="${rY[r.id] + 17}" font-size="10" fill="var(--muted)">same story, other source</text>` : ""}</g>`).join("");
  return `<div class="web-wrap"><svg class="web" viewBox="0 0 ${W} ${H}" role="img" aria-label="Meetings, claims and what bore on each claim">
    <text x="${x1}" y="16" text-anchor="middle" class="wh">MEETINGS</text><text x="${x2}" y="16" text-anchor="middle" class="wh">CLAIMS</text><text x="${x3}" y="16" text-anchor="middle" class="wh">EVIDENCE · OTHER SOURCES</text>
    ${edges.join("")}${mNodes}${cNodes}${rNodes}</svg></div>
    <div class="cg-key">${ORDER.filter((s) => STATUS_COLOR[s]).map((s) => `<span><i style="color:${STATUS_COLOR[s]}">●</i> ${h(label(s))}</span>`).join("")}<span>— — same story reported by another source</span><span>Hover to trace a line${can("view_packet") ? " · click a claim to open it" : ""}</span></div>`;
}
document.addEventListener("mouseover", (e) => {
  const svg = e.target.closest?.("svg.web"); if (!svg) return;
  const n = e.target.closest(".wn"), key = n?.dataset.k;
  svg.classList.toggle("focus", !!key);
  if (!key) return;
  const lit = new Set([key]);
  svg.querySelectorAll(".we").forEach((p) => { const ks = p.dataset.n.split(" "), on = ks.includes(key); p.classList.toggle("lit", on); if (on) ks.forEach((k) => lit.add(k)); });
  if (key.startsWith("m:")) svg.querySelectorAll(".we").forEach((p) => { const ks = p.dataset.n.split(" "); if (ks.some((k) => lit.has(k) && k.startsWith("c:"))) { p.classList.add("lit"); ks.forEach((k) => lit.add(k)); } });
  svg.querySelectorAll(".wn").forEach((g) => g.classList.toggle("lit", lit.has(g.dataset.k)));
});

// ---- places the asset named, on a map (reference geography only)
let profileMap = null;
function initProfileMap() {
  if (profileMap) { profileMap.remove(); profileMap = null; }
  const el = $("#prof-map"); if (!el || typeof L === "undefined" || !S.profile) return;
  const p = S.profile, worst = (sts) => ORDER.find((s) => sts.includes(s)) || "UNCHECKED";
  const byPlace = {};
  (p.claims || []).forEach((c) => c.places.forEach((pl) => (byPlace[pl] ||= []).push(c)));
  const pts = (p.places || []).filter((pl) => byPlace[pl.name]);
  if (!pts.length) { el.innerHTML = `<p class="hint" style="padding:16px">No named places in this source's claims.</p>`; return; }
  const esri = "https://server.arcgisonline.com/ArcGIS/rest/services/";
  profileMap = L.map(el, { scrollWheelZoom: false, attributionControl: true });
  profileMap.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  L.tileLayer(esri + "Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", { attribution: "Tiles &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors", maxZoom: 19, maxNativeZoom: 16 }).addTo(profileMap);
  L.tileLayer(esri + "Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, maxNativeZoom: 16 }).addTo(profileMap);
  profileMap.getContainer().classList.add("map-dark");
  pts.forEach((pl) => { const cs = byPlace[pl.name], w = worst(cs.map((c) => c.status));
    L.circleMarker([pl.lat, pl.lon], { radius: 7 + Math.min(10, cs.length * 2), color: "#fff", weight: 2, fillColor: STATUS_COLOR[w], fillOpacity: 0.9 })
      .addTo(profileMap).bindTooltip(`${h(pl.name.replace(/\s*\(.*\)/, ""))} · ${plural(cs.length, "claim")}`)
      .bindPopup(`<b>${h(pl.name)}</b><br>${cs.map((c) => `<span style="color:${STATUS_COLOR[c.status]}">●</span> ${h(fmtDate(c.meeting_date))} · ${h(c.text.slice(0, 80))}…`).join("<br>")}`); });
  profileMap.fitBounds(pts.map((pl) => [pl.lat, pl.lon]), { padding: [30, 30], maxZoom: 15 });
  setTimeout(() => profileMap && profileMap.invalidateSize(), 60);
}

// ---- assets at a glance, for the station homes
async function loadAssetProfiles() {
  if (!can("view_network")) return;
  const ids = S.session.user.compartments;
  const out = {};
  await Promise.all(ids.map((id) => api(`/api/sources/${encodeURIComponent(id)}`).then((r) => (out[id] = r)).catch(() => {})));
  S.assetProfiles = out;
}
function assetGlance() {
  const ps = S.assetProfiles || {};
  const cards = Object.entries(ps).map(([id, p]) => {
    const t = p.claims_count, sc = p.status_counts, st = ASSET_STYLE[id] || {};
    const d = sc.DISCREPANCY || 0, al = (p.partners || []).filter((x) => x.stories >= 2);
    return `<button class="glance card" data-act="source" data-src="${h(id)}" style="--ac:${st.color || "#64748b"}">
      <div class="gl-h">${assetBadge(id, 44)}<div><b>${h(p.bio.name)}</b><span>${h(id)} · ${h(st.tag || p.bio.desc || "")}</span></div></div>
      <div class="gl-counts">${ORDER.filter((s) => sc[s]).map((s) => `<span><b style="color:${STATUS_COLOR[s]}">${sc[s]}</b> ${h(label(s).toLowerCase())}</span>`).join("")}<span class="faint">of ${t} claims</span></div>
      <span class="gl-bar">${ORDER.filter((s) => sc[s]).map((s) => `<i style="width:${(sc[s] / t) * 100}%;background:${STATUS_COLOR[s]}" title="${h(label(s))}: ${sc[s]}"></i>`).join("")}</span>
      <div class="gl-foot"><span>${plural(p.packages.length, "meeting")} · ${pct(p.independently_checked, t)}% checked against an outside source</span>${sparkline(p.packages, st.color || "#64748b")}</div>
      ${al.length ? `<div class="gl-alert">${ic("alert")} Repeats ${al.map((x) => h(x.name)).join(", ")} on ${al.reduce((a, x) => a + x.stories, 0)} stories</div>` : ""}</button>`;
  }).join("");
  return cards ? `<div class="eyebrow sec nf">Sources at a glance · what the records say about their claims, not a rating of the source</div><div class="glances">${cards}</div>` : "";
}

// ---- source profile
function sourcePage() {
  const p = S.profile;
  if (!p) return loading;
  const b = p.bio, st = ASSET_STYLE[b.code] || { color: srcColor(b.code) }, t = p.claims_count || 0, sc = p.status_counts || {};
  const others = Object.keys(S.assetProfiles || {}).filter((x) => x !== b.code);
  const flagsBy = {};
  p.timeline.filter((e) => e.kind === "flag").forEach((e) => (flagsBy[e.package_id] ||= []).push(e));
  const show = p.timeline.filter((e) => e.kind !== "flag" && (S.tlFilter === "all" || e.kind === S.tlFilter));
  const ev = (e) => {
    let body = "";
    if (e.kind === "report") body = `<p>${h(e.text)} <span class="mono faint">${h(e.ref)}</span></p>`;
    if (e.kind === "recruited") body = `<p>${h(e.text)}</p>`;
    if (e.kind === "alignment") body = `<p>${h(e.text || "")}</p><p class="ev-meta">With ${e.partners.map((s) => `<button class="linkbtn" data-act="source" data-src="${h(s)}">${h(srcName(s))}</button>`).join(", ")} · <button class="linkbtn" data-act="story" data-story="${h(e.cluster_id)}">See ${h(e.cluster_id)}</button></p>`;
    if (e.kind === "package") { const tt = Object.values(e.counts || {}).reduce((a, c) => a + c, 0), fl = flagsBy[e.package_id] || [];
      body = `<p class="ev-meta">${h(e.text)} · <button class="linkbtn" data-pkg="${h(e.package_id)}">Open package</button></p>${tt ? `<div class="ev-bar">${statusBar({ counts: e.counts, findings: tt })}</div>` : ""}
        ${fl.length ? `<details class="ev-flags"><summary>${plural(fl.length, "flagged claim")}</summary>${fl.map((f) => `<button class="ev-flag" data-act="netclaim" data-npkg="${h(f.package_id)}" data-nclaim="${h(f.claim_id)}"><span class="badge s-${h(f.status)}">${h(label(f.status))}</span>${f.decision ? `<span class="pill ${h(f.decision)}">${h(DECISION_SHORT[f.decision])}</span>` : `<span class="pill">Not ruled</span>`}<span class="ev-ftext">${h(f.text)}</span></button>`).join("")}</details>` : ""}`; }
    return `<li class="ev ev-${e.kind}"><span class="ev-date">${h(fmtDate(e.date))}</span><span class="ev-dot"></span><div class="ev-body"><b>${h(e.title)}</b>${body}</div></li>`;
  };
  const chips = TL_KINDS.map(([k, tt]) => `<button class="fchip ${S.tlFilter === k ? "on" : ""}" data-act="tlfilter" data-k="${k}">${tt}</button>`).join("");
  const align = (p.partners || []).filter((x) => x.stories >= 2);
  return `<div class="page prof" style="--ac:${st.color}">
    <div class="prof-top"><button class="linkbtn back" data-view="${can("view_network") ? "network" : "home"}">‹ Back</button>
      ${others.length ? `<span class="hint">Compare: ${others.map((o) => `<button class="srcchip" data-act="source" data-src="${h(o)}">${assetBadge(o, 18)}${h(srcName(o))}</button>`).join(" ")}</span>` : ""}</div>
    <div class="card prof-hero">${assetBadge(b.code, 72)}<div class="prof-id"><span class="eyebrow">${h(b.kind)} · ${h(b.code)}</span><h1>${h(b.name)}</h1><p>${h(b.desc)}</p>
        <p class="hint">${b.station ? `Station ${h(b.station)} · ` : ""}${b.recruited ? `Recruited ${h(fmtDate(b.recruited))}` : "Not on the AAVS roster; reporting only"} · ${plural(p.packages.length, "meeting")} · ${plural(p.reporting_count, "prior report")}</p></div>
      <span class="prof-note">${ic("lock")} ${h(p.note)}</span></div>
    ${align.length ? `<div class="callout warn big">${ic("alert")}<span><b>Repeats another source.</b> ${align.map((x) => `${h(x.name)} reported ${x.stories} of the same stories`).join("; ")}. Independent sources rarely track each other this closely. <button class="linkbtn" data-act="pairfilter" data-a="${h(b.code)}" data-b="${h(align[0].source)}">See the stories</button></span></div>` : ""}
    ${assetFileCard(b)}
    ${behaviorPanel(b.code)}
    ${t ? `<div class="prof-kpis card"><div class="kpi-donut">${donut(sc, t)}</div><div class="kpi-main"><div class="panel-h"><b>What the records say about ${h(b.name)}'s claims</b><span class="hint">A breakdown of claims, not a rating of the source</span></div>
        ${pctRows(sc, t)}<p class="kpi-foot"><b>${pct(p.independently_checked, t)}%</b> of claims (${p.independently_checked} of ${t}) were checked against at least one source outside the asset.</p></div></div>` : ""}
    <div class="prof-grid">
      <div class="card panel"><div class="panel-h"><b>Meeting by meeting</b><span class="hint">Click a meeting to open it</span></div>${trendRows(p.packages)}</div>
      <div class="card panel"><div class="panel-h"><b>Places named in claims</b><span class="hint">Colored by the worst outcome there</span></div><div id="prof-map" class="prof-map"></div></div>
    </div>
    <div class="card panel"><div class="panel-h"><b>Claim web</b><span class="hint">Which meeting each claim came from, and what bore on it</span></div>${claimWeb(p)}</div>
    <div class="prof-cols">
      <div class="card prof-tl"><div class="hd"><b>History</b><div class="fchips">${chips}</div></div><ol class="evlist">${show.map(ev).join("") || `<li class="hint">Nothing of this kind.</li>`}</ol></div>
      <div class="prof-side"><div class="card side"><div class="hd"><b>Connections</b></div>${(p.partners || []).map((x) => `<div class="partner">
          <button class="linkbtn strong" data-act="source" data-src="${h(x.source)}">${assetBadge(x.source, 18)} ${h(x.name)}</button><span class="mono faint">${h(x.source)}</span>
          <span class="pbar"><i style="width:${Math.min(100, x.stories * 16)}%;background:${x.stories >= 2 ? "var(--match)" : "var(--faint)"}"></i></span>
          <button class="linkbtn" data-act="pairfilter" data-a="${h(b.code)}" data-b="${h(x.source)}">${x.stories} shared ${x.stories === 1 ? "story" : "stories"}</button></div>`).join("") || `<p class="hint">No stories shared with other sources.</p>`}</div></div>
    </div></div>`;
}

// ---- live replies: poll follow-ups and pop up anything new from the other side
let fuPoll = null, fuSeen = null;
function startFollowupPolling() {
  clearInterval(fuPoll); fuSeen = null;
  const tick = async () => {
    if (!S.session) return clearInterval(fuPoll);
    let th; try { th = await api("/api/followups"); } catch (_) { return; }
    const ids = new Set(), fresh = [];
    th.forEach((t) => t.messages.forEach((m) => { ids.add(m.followup_id); if (fuSeen && !fuSeen.has(m.followup_id) && m.author !== meId()) fresh.push({ t, m }); }));
    const first = fuSeen === null; fuSeen = ids; S.threads = th;
    if (first || !fresh.length) return;
    renderTop();
    if (["home", "followups"].includes(S.view)) { S._keepScroll = true; renderMain(); }
    fresh.slice(-2).forEach(({ t, m }) => replyPopup(t, m));
  };
  tick(); fuPoll = setInterval(tick, 6000);
}
function replyPopup(t, m) {
  const u = userById(m.author), pid = `pop${m.followup_id}`;
  document.body.insertAdjacentHTML("beforeend", `<div class="pop" id="${pid}" role="alert">${avatarFor(u)}<div class="pop-b">
    <span class="eyebrow">${m.kind === "message" ? "New reply" : m.kind === "resolved" ? "Thread resolved" : "Thread reopened"} · ${h(srcName(t.asset_id))}</span>
    <b>${h(persona(u).title)}${m.kind === "message" ? " wrote:" : ""}</b>${m.body ? `<p>${h(m.body.slice(0, 160))}</p>` : ""}
    <div class="pop-a"><button class="btn primary sm" data-act="fuopen" data-st="${t.subject_type}" data-sid="${h(t.subject_id)}" data-pop="${pid}">Open</button><button class="btn ghost sm" data-act="popclose" data-pop="${pid}">Dismiss</button></div></div></div>`);
  setTimeout(() => $(`#${pid}`)?.classList.add("out"), 14000);
  setTimeout(() => $(`#${pid}`)?.remove(), 14600);
}
// ------------------------------------------------------------------ PROTOTYPE: PRD workflow moments, metrics, legal alignment
const DAY_MS = 864e5;
// Scenario clock. The demo is set in November 2026; once its dates passed, "upcoming" meetings vanished (the Chief of
// Station's desk said "No meetings are scheduled"). When the newest meeting on file is more than 14 days old (a finished
// scenario such as the demo), "today" is the day after it, so the demo behaves as it did on presentation day. With current
// data, today is the real date.
function scenarioToday() {
  const real = new Date().toISOString().slice(0, 10);
  const dates = [...(S.packages || []).map((p) => p.meeting_date), ...(S.nextMeetings || []).map((m) => m.from_meeting)].filter(Boolean).sort();
  if (!dates.length) return real;
  const latest = Date.parse(dates[dates.length - 1]);
  if (Date.parse(real) - latest <= 14 * DAY_MS) return real;        // current data: the real calendar
  return new Date(latest + DAY_MS).toISOString().slice(0, 10);      // a finished scenario: the day after its newest meeting
}
// How far the scenario clock is behind the real one (0 for current data). Meeting times are shifted by it, so countdowns,
// "new ruling" markers and the bell behave as they did on the scenario's day.
// A parallel read in which a source agent did not finish (even after a retry) is incomplete: it holds the meeting (RT-25).
const incOf = (m) => (m.incomplete || []).length;
const incWhy = (m) => `the AAVS read of the ${(m.incomplete || []).map(d2s).join(" and ")} meeting did not finish (a source agent ran out of time): run it again`;
function scenarioShiftMs() {
  return Math.max(0, Date.parse(new Date().toISOString().slice(0, 10)) - Date.parse(scenarioToday()));
}
const utcMs = (ts) => Date.parse(String(ts).replace(" ", "T") + (String(ts).includes("Z") ? "" : "Z"));
// PRD 3.1: read within one working day of filing, before the CMO disseminates.
function dueChip(p) {
  if (!p.uploaded_at || p.latest || p.running) return "";      // PRD 3.1: the deadline is for the AAVS read
  const left = utcMs(p.uploaded_at) + DAY_MS - Date.now(), hrs = Math.round(Math.abs(left) / 36e5);
  if (left < 0) return `<span class="due over" title="PRD 3.1: read within one working day, before the CMO disseminates">Read overdue ${hrs >= 24 ? Math.round(hrs / 24) + " d" : hrs + " h"}</span>`;
  return `<span class="due ${hrs <= 6 ? "soon" : ""}" title="PRD 3.1: read within one working day, before the CMO disseminates">Read due in ${hrs} h</span>`;
}
async function loadOversight() {
  const jobs = [];
  if (can("view_packet") || S.session.user.role === "chief_of_station") jobs.push(api("/api/next-meetings").then((r) => (S.nextMeetings = r)).catch(() => (S.nextMeetings = [])));
  if (S.session.user.role === "cmo") jobs.push(api("/api/dissemination").then((r) => (S.dissem = r)).catch(() => (S.dissem = [])));
  if (can("countersign")) jobs.push(api("/api/countersign-queue").then((r) => (S.csQueue = r)).catch(() => (S.csQueue = [])));
  await Promise.all(jobs);
}
// PRD 3.1 moment (2), the Khost lesson: no high-risk next meeting is authorized on unruled flags.
function nextMeetingsPanel() {
  const today = scenarioToday();
  const ms = (S.nextMeetings || []).filter((m) => !m.date || m.date >= today);
  if (!ms.length) return "";
  const rows = ms.map((m) => {
    const p = (S.packages || []).find((x) => x.package_id === m.package_id) || {}, l = p.latest || {};
    const days = m.date ? Math.round((Date.parse(m.date) - Date.parse(today)) / DAY_MS) : null;
    const waiting = (S.threads || []).filter((t) => t.asset_id === m.asset_id && t.status === "open" && t.waiting_on === "station").length;
    const items = [
      { ok: m.read && !incOf(m), t: incOf(m) ? "AAVS read did not finish: run it again" : "Last meeting read by AAVS", go: [m.package_id, 2] },
      { ok: m.read && !m.open_flags, t: m.open_flags ? `${plural(m.open_flags, "flag")} still to rule on` : "Every flag ruled", go: [m.package_id, 3] },
      { ok: m.read && (l.ruled || 0) <= (l.released || 0), t: (l.ruled || 0) > (l.released || 0) ? `${(l.ruled || 0) - (l.released || 0)} ruling(s) not yet released` : "Rulings released", go: [m.package_id, 4] },
      { ok: !waiting, t: waiting ? `${plural(waiting, "case officer reply", "case officer replies")} to answer` : "No case officer replies waiting", go: null },
      { ok: !m.awaiting_second_review && !m.returned_by_chief, go: m.returned_by_chief ? [m.package_id, 3] : null, cos: !m.returned_by_chief && m.awaiting_second_review,
        t: m.returned_by_chief ? `Chief of Station returned ${plural(m.returned_by_chief, "dismissal")}: rule again`
          : m.awaiting_second_review ? `${plural(m.awaiting_second_review, "dismissed flag")} awaiting the Chief of Station's second review` : "Dismissed flags reviewed by a second officer" },
    ];
    const ready = items.every((i) => i.ok), next = items.find((i) => !i.ok);
    const when = m.date ? `${fmtDate(m.date)}${m.site ? " · " + h(m.site) : ""}${m.time ? " " + h(m.time.slice(0, 2) + ":" + m.time.slice(2)) : ""}` : h(m.text);
    return `<div class="pm-row ${ready ? "pm-ready" : "pm-hold"}">
      <div class="pm-who">${assetBadge(m.asset_id, 34)}<div><b>${h(srcName(m.asset_id))}</b><span>${when}</span></div>
        ${m.date ? countdown(meetingAt(m), ready ? "ok" : null) : `<span class="pm-days">Date not set</span>`}</div>
      <ul class="pm-list">${items.map((i) => `<li class="${i.ok ? "ok" : "no"}">${ic(i.ok ? "check" : "x")}<span>${h(i.t)}</span></li>`).join("")}</ul>
      <div class="pm-act"><span class="pm-state">${ready ? "Ready to authorize" : "Hold"}</span>
        ${ready ? "" : next.go ? `<button class="btn primary sm" data-pkg="${h(next.go[0])}" data-gostep="${next.go[1]}">Next step ${ic("right")}</button>` : next.cos ? `<span class="pm-wait">With the Chief of Station</span>` : `<button class="btn primary sm" data-view="followups">Answer ${ic("right")}</button>`}</div></div>`;
  }).join("");
  return `<div class="card panel premeet"><div class="panel-h"><b>${ic("checklist")} Before the next meeting ${hlp("checklist")}</b><span class="hint">PRD 3.1 · no high-risk meeting is authorized on unruled flags · dismissals need a second officer</span></div>${rows}</div>`;
}
// PRD 3.1 / 3.2: the CMO holds FIRs until validation is finished; shows status only, never what was flagged.
// The rulings released to the CMO on one report, under its decision: the claim, the ruling and the station's reasoning.
// Only what was released to this role; never a record.
function reportRulings(d) {
  const isFir = (r) => /FIR/i.test(r.doc_ref || "");
  const rs = (S.released || []).filter((r) => r.package_id === d.package_id).sort((a, b) => isFir(b) - isFir(a) || (a.line_no || 0) - (b.line_no || 0));
  if (!rs.length) return "";
  const inFir = rs.filter(isFir).length;
  return `<details class="dz-rul"><summary>${ic("down")} ${plural(rs.length, "ruling")} released to you on this meeting${inFir ? ` · ${inFir} on the report itself` : ""}</summary>
    <ul>${rs.map((r) => `<li><span class="pill ${r.decision}">${h(rulingLabel(r.decision, r.status))}</span><div><b>${h(r.claim_text)}</b>
      <span class="dz-src">${isFir(r) ? "In the report" : "In the ops cable"} · ${h(r.doc_ref || "")} line ${h(r.line_no ?? "")}</span><p>${pv("you", "Station")} “${h(r.rationale)}”</p></div></li>`).join("")}</ul></details>`;
}
function disseminationPanel() {
  // Reports still waiting on a decision first: that is the CMO's job today. Decided ones follow, newest first.
  const ds = (S.dissem || []).slice().sort((a, b) => (!!a.decision - !!b.decision) || String(b.meeting_date).localeCompare(String(a.meeting_date)));
  if (!ds.length) return "";
  const lbl = { not_read: ["Hold", "Not validated yet", "disc"], under_review: ["Hold", "Validation in progress", "match"], complete: ["Validated", "Validation complete", "ok"] };
  const rsum = (d) => { const r = d.rulings || {}; const parts = [r.confirmed && `${r.confirmed} doesn't hold up`, r.further_validation && `${r.further_validation} can't tell yet`, r.dismissed && `${r.dismissed} holds up`].filter(Boolean);
    return parts.length ? parts.join(" · ") : ""; };
  const row = (d) => { const [tag, txt, tone] = lbl[d.state], rs = rsum(d);
      return `<div class="q-row ${d.state !== "complete" ? "urgent-soft" : ""}"><span class="q-ic">${assetBadge(d.asset_id, 30)}</span><div class="q-t"><b>${d.firs.map(h).join(", ")}</b>
        <span>${h(srcName(d.asset_id))} · meeting ${h(fmtDate(d.meeting_date))} · ${d.state === "complete" && rs ? `Validated · <b class="rs-sum">${h(rs)}</b>` : txt}</span></div>
        ${reportDecision(d, tag, tone)}</div>${reportRulings(d)}`; };
  const todo = ds.filter((d) => !d.decision), done = ds.filter((d) => d.decision);
  return `<div class="card panel dissem"><div class="panel-h"><b>${ic("flag")} Reports to decide</b><span class="hint">Nothing goes to customers before validation (PRD 3.1)</span></div>
    ${todo.map(row).join("") || `<p class="hint" style="padding:8px 4px">Every report has a decision.</p>`}
    ${done.length ? `<details class="dz-earlier"><summary>Earlier reports (${done.length}): already decided</summary>${done.map(row).join("")}</details>` : ""}</div>`;
}

// ---- standards page additions
const ODNI_Q = [
  ["Who is the accountable human, and where do they enter?", "The Validation / CI Officer rules on every flag with a written reason; the Chief of Station is accountable for Station's use of the system.", "AAVS findings → Accept; Chief of Station home; Agent controls"],
  ["How will users understand why the AI produced its output?", "Each claim shows its source line, the checks AAVS chose and why, and the records it cited.", "AAVS findings → open a row → How AAVS checked; How AAVS worked"],
  ["Could it cause undesired bias against a person?", "A flag reaches the officer as a question to weigh, never as a finding about the asset. No score or label is ever produced.", "AAVS findings verdict badges; source profiles show breakdowns of claims only"],
  ["Can it withstand adversarial attack?", "Access is split by asset; retrieved documents and web pages are treated as data, never instructions; AAVS can only read.", "Agent controls → What catches it, Cannot reach; Audit log"],
];
const LEGAL = [
  ["EO 12333 · collection abroad", "built", "Every location pull is logged as a collection act and limited to the asset's own devices and the claim's time window (max 6 hours)."],
  ["EO 12333 · U.S. person information", "built", "Case Officer devices can never be queried; nothing outside the claim window is fetched."],
  ["ODNI ICPM 504(01) · commercially available data", "policy", "Applies only if location data were purchased; the prototype uses synthetic SIGINT-style records. No code path buys data."],
  ["ODNI AI Ethics Framework (2020)", "built", "Answered below, question by question."],
  ["Dual-use limit (PRD 9.3)", "built", "Only assets already on the Station roster can be processed; attempts on other names are refused and logged."],
  ["ICD 203 · Analytic Standards", "built", "Every flag lists other explanations to weigh (ICD 203's alternatives standard), cites its sources, states open questions, and keeps what the records show apart from AAVS's reading and the officer's judgment. AAVS findings → open a row → How this could be wrong."],
  ["ICD 206 · Sourcing Requirements", "built", "Every finding carries a numbered Sources cited list: which record, from which holding or outlet, dated when, and how it was obtained. AAVS findings → Open this claim on its own page → All evidence; also in the exported packet."],
  ["ICD 710 · Classification and control markings", "demo", "A banner at the top of every screen, (U) portion marks on everything AAVS writes and on every ruling, and a classification block in the exported packet. Demonstrates the mechanism on synthetic, unclassified data; a deployment needs a classification authority and a full marking engine."],
  ["ICD 503 · IT system security authorization", "missing", "Out of scope for a class prototype: no security assessment or authority to operate exists. A deployment would need both before handling real reporting."],
  ["Czech liaison question (PRD 9.1)", "open", "Left open, as in the PRD: pulling location data on someone in an allied country raises a liaison question the system cannot settle."],
];
const DEV_RESULTS = [["Planted problems detected", "8 of 8 (100%)", "at least 80%"], ["False flags per clean package", "0", "fewer than 1"],
  ["Flags traceable to source line and record", "100%", "100%"], ["Unverifiable claims reported as unchecked", "100%", "100%"], ["Time per package", "4.2 and 2.6 minutes", "under 20 minutes"]];
function metricsSection() {
  const m = S.metrics;
  const live = m ? [["Flags traceable to source line and record", `${m.traced} of ${m.flags}`, pct(m.traced, m.flags)],
    ["Claims reported honestly (nothing supported without an outside record)", `${m.honest} of ${m.claims}`, pct(m.honest, m.claims)]] : [];
  const sp = m ? Object.entries(m.speed).map(([k, v]) => `${h(modeLabel(k) || k)}: slowest ${(v.max_s / 60).toFixed(1)} min over ${plural(v.reads, "read")}`).join(" · ") : "";
  return `<div class="card panel"><div class="panel-h"><b>Phase 2 success metrics (PRD §7)</b><span class="hint">Targets, the team's development run, and the blind test</span></div>
    <div class="tblwrap"><table class="master stack"><thead><tr><th>Measure</th><th>Target</th><th>Development run (6 Nov, Claude)</th><th>Blind test (9–14 Nov)</th></tr></thead><tbody>
    ${DEV_RESULTS.map(([a, b, t]) => `<tr><td><b>${h(a)}</b></td><td data-l="Target">${h(t)}</td><td data-l="Development run">${h(b)}</td><td class="faint" data-l="Blind test">Enter result</td></tr>`).join("")}</tbody></table></div>
    ${m ? `<div class="metric-live">${live.map(([t, v, p]) => `<div><b class="${p === 100 ? "t-ok" : "t-disc"}">${p}%</b><span>${h(t)} in this deployment (${h(v)})</span></div>`).join("")}
      ${sp ? `<div><b>${ic("play")}</b><span>Read times here: ${sp}</span></div>` : ""}</div>` : ""}
    <p class="hint">If blind-test detection comes in under 80%, report the measured figure and explain the misses. The development run used the team's own planted problems and is not a substitute for the blind test.</p></div>`;
}
function standardsExtras() {
  const tone = { built: ["Built in", "ok"], demo: ["Demonstrated", "ok"], partial: ["Partial", "match"], missing: ["Not built", "disc"], policy: ["Policy only", "unc"], open: ["Open question", "unc"] };
  return `${S.metrics ? metricsSection() : ""}
    <div class="card panel"><div class="panel-h"><b>Who AAVS is designed for (PRD §3.1–3.2)</b><span class="hint">The users in the PRD, not the person signed in</span></div>
      <p class="persona"><b>Primary user: the Validation / CI Officer.</b> Secondary users: the <b>Case Officer</b> (uploads reporting, receives released rulings only), the <b>Collection Management Officer</b> (holds FIRs until validated) and the <b>Chief of Station</b> (oversight and accountability).</p>
      <p class="persona"><b>The primary-user persona.</b> <b>"Dana"</b>, a mid-career Validation / CI Officer at Station Prague, validates 18 recruited assets and is outside every case officer's chain of command. A typical week brings 6–9 Ops Cables and 12–20 FIRs. She uses AAVS at three moments: <b>(1)</b> within one working day of a cable being filed, before the CMO disseminates its FIRs; <b>(2)</b> before authorizing a high-risk next meeting; <b>(3)</b> during periodic revalidation, when the network view shows alignment building across sources.</p>
      <p class="hint">In this prototype: moment 1 is the "Due in" timer on each new package and the CMO's dissemination hold; moment 2 is "Before the next meeting" on the officer's home; moment 3 is the Network view and source profiles.</p></div>
    <div class="card panel"><div class="panel-h"><b>Legal and policy alignment</b><span class="hint">What the build enforces, and what it does not</span></div>
      <div class="tblwrap"><table class="master legal stack"><thead><tr><th>Framework</th><th>Status</th><th>How</th></tr></thead><tbody>
      ${LEGAL.map(([f, s, how]) => `<tr><td><b>${h(f)}</b></td><td data-l="Status"><span class="lstat t-${tone[s][1]}">${tone[s][0]}</span></td><td data-l="How">${h(how)}</td></tr>`).join("")}</tbody></table></div></div>
    <div class="card panel"><div class="panel-h"><b>ODNI AI Ethics Framework questions (PRD §9.4)</b></div>
      <ol class="guard">${ODNI_Q.map(([q, a, w], i) => `<li><span class="gn">${i + 1}</span><div><b>${h(q)}</b><p>${h(a)}</p><span class="where-chip">Where to see it: ${h(w)}</span></div></li>`).join("")}</ol></div>`;
}
// ------------------------------------------------------------------ network view
const SRC_COLORS = ["#2f54eb", "#0e7c66", "#b54708", "#7a5af8", "#c11574", "#0086c9"];
function srcColor(id) { if (ASSET_STYLE[id]) return ASSET_STYLE[id].color; const ids = Object.keys(S.network?.source_info || {}).sort(); return SRC_COLORS[Math.max(0, ids.indexOf(id)) % SRC_COLORS.length]; }
function srcName(id) { return S.network?.source_info?.[id]?.name || id; }
function srcChip(id) {
  const info = S.network?.source_info?.[id] || {};
  return `<button class="srcchip" data-act="source" data-src="${h(id)}" title="${h(info.desc || "")} · open profile">${assetBadge(id, 16)}${h(srcName(id))}<span class="mono">${h(id)}</span></button>`;
}
// Words (4+ letters) a report shares with any other report in the same story, for highlighting.
const wordsOf = (t) => new Set((String(t).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").match(/[a-z0-9][a-z0-9'-]{3,}/g) || []));
function markShared(text, others) {
  const pool = new Set(); others.forEach((o) => wordsOf(o).forEach((w) => pool.add(w)));
  return String(text).split(/([\p{L}\p{N}][\p{L}\p{N}'-]*)/u).map((part, i) => {
    if (i % 2 === 0) return h(part);
    const w = part.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    return w.length >= 4 && !pool.has(w) ? `<mark class="diff">${h(part)}</mark>` : h(part);
  }).join("");
}
// Sources as nodes; a line for every pair that reported the same story, thicker for more shared stories.
function networkDiagram(n) {
  const ids = Object.keys(n.source_info || {}).sort();
  if (ids.length < 2) return "";
  const W = 560, H = 300, cx = W / 2, cy = H / 2 + 6, R = Math.min(92, 40 + ids.length * 14);      // taller: labels top and bottom no longer clip
  const pos = Object.fromEntries(ids.map((id, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / ids.length;
    return [id, [cx + R * 1.7 * Math.cos(a), cy + R * Math.sin(a)]];
  }));
  const edges = n.pairs.map((p) => {
    const [a, b] = p.sources, [x1, y1] = pos[a], [x2, y2] = pos[b], hot = p.count >= 2;
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    return `<g class="nedge" data-act="pairfilter" data-a="${h(a)}" data-b="${h(b)}" tabindex="0"><title>Show the ${p.count === 1 ? "story" : "stories"} ${h(srcName(a))} and ${h(srcName(b))} share</title><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${hot ? "var(--match)" : "var(--faint)"}" stroke-width="${2 + (p.count - 1) * 4}" stroke-linecap="round" opacity="${hot ? 0.9 : 0.6}"/>
      <rect x="${mx - 34}" y="${my - 10}" width="68" height="20" rx="10" fill="var(--panel)" stroke="${hot ? "var(--match)" : "var(--line)"}"/>
      <text x="${mx}" y="${my + 4}" text-anchor="middle" font-size="11" font-weight="600" fill="${hot ? "var(--match)" : "var(--muted)"}">${p.count} ${p.count === 1 ? "story" : "stories"}</text></g>`;
  }).join("");
  const nodes = ids.map((id) => {
    const [x, y] = pos[id];
    const top = y < cy - 10, ly = top ? y - 46 : y + 38;
    return `<g class="nnode" data-act="source" data-src="${h(id)}" tabindex="0"><title>${h(srcName(id))} (${h(id)}) · ${h(n.source_info[id].desc)} · click for profile</title>
      <circle cx="${x}" cy="${y}" r="22" fill="${srcColor(id)}" stroke="var(--panel)" stroke-width="3"/>
      <text x="${x}" y="${y + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">${h(srcName(id).replace(/^[A-Z]+\//, "").slice(0, 3))}</text>
      <text x="${x}" y="${ly}" text-anchor="middle" font-size="12" font-weight="600" fill="var(--ink)">${h(srcName(id))}</text>
      <text x="${x}" y="${ly + 14}" text-anchor="middle" font-size="10.5" fill="var(--muted)">${h(id)}</text></g>`;
  }).join("");
  return `<div class="card netmap"><div class="hd"><b>How these sources connect</b><span class="hint">A line joins two sources that reported the same story; thicker and orange means repeated alignment. Click a source for its profile, or a line for the stories they share.</span></div>
    <div class="netsvg"><svg viewBox="0 -14 ${W} ${H + 28}" role="img" aria-label="Sources linked by shared stories">${edges}${nodes}</svg></div></div>`;
}
function networkPage() {
  const n = S.network;
  if (!n) return loading;
  const jump = (id) => `<button class="linkbtn" data-act="jump" data-to="story-${h(id)}">${h(id)}</button>`;
  const rep = n.pairs.filter((p) => p.count >= 2).map((p) => `<div class="callout warn">${ic("alert")}<span><b>${p.sources.map((s) => `<button class="linkbtn strong" data-act="source" data-src="${h(s)}">${h(srcName(s))}</button>`).join(" ↔ ")}</b>
      <span class="mono faint">(${h(p.sources.join(" ↔ "))})</span> aligned on ${p.count} separate stories (${p.clusters.map(jump).join(", ")}). ${h(p.note)}</span></div>`).join("");
  const f = S.netFilter, list = f ? n.clusters.filter((c) => f.every((x) => c.sources.includes(x))) : n.clusters;
  const fbar = f ? `<div class="callout filterbar">${ic("search")}<span>Showing ${list.length} ${list.length === 1 ? "story" : "stories"} shared by <b>${h(srcName(f[0]))}</b> and <b>${h(srcName(f[1]))}</b>.</span><button class="btn sm" data-act="clearfilter">Show all stories</button></div>` : "";
  const cl = list.map((c) => `<div class="card cluster" id="story-${h(c.cluster_id)}">
      <div class="title"><span class="sid">${h(c.cluster_id)}</span><h3>${h(c.headline || "")}</h3>${c.topic ? `<span class="topic">${h(c.topic)}</span>` : ""}</div>
      <div class="hd">${c.sources.map(srcChip).join("")}
        <span class="hint">First reported ${h(fmtDate(c.first_reported))} by ${h(srcName(c.first_source))} · span ${plural(c.span_days, "day")}</span></div>
      ${c.indicators.length ? `<ul class="ind">${c.indicators.map((i) => `<li>${h(i)}</li>`).join("")}</ul>` : ""}
      <div class="timeline">${c.members.map((m, i) => {
        const others = c.members.filter((_, j) => j !== i).map((o) => o.text);
        const ref = m.package_id
          ? `<button class="linkbtn mono" data-act="netclaim" data-npkg="${h(m.package_id)}" data-nclaim="${h(m.item_id)}" title="Open this claim in Review">${h(m.item_id)} ↗</button>`
          : `<span class="mono faint" title="${h(m.ref || "")}">${h(m.item_id)}</span>`;
        return `<div class="tl"><span class="d">${h(fmtDate(m.date))}</span>
          <span class="s"><i style="background:${srcColor(m.source)}"></i><button class="linkbtn strong" data-act="source" data-src="${h(m.source)}">${h(srcName(m.source))}</button><span>${h(m.source)} · ${h(m.kind.includes(",") ? "other reporting" : m.kind)}</span></span>
          <span class="x">${markShared(m.text, others)} ${ref}</span></div>`;
      }).join("")}</div>
      <div class="shared-key">Unmarked wording appears in the other sources' reports; <mark class="diff">marked</mark> words are unique to that report. Few marks mean near-identical text.</div></div>`).join("");
  return `<div class="page"><div class="page-head"><div><h1>Station network view</h1>
      <p>Stories reported by more than one source, across every asset and source you are cleared for. ${h(n.items_considered)} reporting items considered.</p></div></div>
    <div class="callout">${ic("info")}<span>Agreement between sources is evidence to weigh, not proof. <button class="linkbtn" data-view="standards">Why</button></span></div>${rep}${ciPanel()}${storyLanes(n)}${networkDiagram(n)}${fbar}${cl || `<div class="callout">No story is reported by more than one source.</div>`}</div>`;
}
// ------------------------------------------------------------------ source profile (prototype)
async function openSource(id) {
  Object.assign(S, { view: "source", sourceId: id, profile: null, tlFilter: "all" });
  render();
  try {
    S.profile = await api(`/api/sources/${encodeURIComponent(id)}`);
    if (S.profile?.bio?.kind === "Station asset") await loadObs(id);
    if (!S.assetProfiles) await loadAssetProfiles();
    if (!S.network) S.network = { source_info: S.profile.source_info, pairs: [], clusters: [] };
  } catch (e) { toast(e.message, true); return go(can("view_network") ? "network" : "home"); }
  render();
}
async function openStory(id) {
  await go("network");
  document.getElementById(`story-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
}
const TL_KINDS = [["all", "Everything"], ["report", "Prior reports"], ["package", "Meeting packages"], ["alignment", "Shared stories"]];
// ------------------------------------------------------------------ audit log (prototype)
const AUDIT_CATS = {
  denied: { label: "Denials", tone: "disc", sensitive: true, short: "Denied" },
  collection: { label: "Location pulls", tone: "disc", sensitive: true, hint: "Logged as collection acts", short: "Location pull" },
  ci: { label: "CI record queries", tone: "disc", sensitive: true, short: "CI query" },
  release: { label: "Releases", tone: "match", sensitive: true, short: "Release" },
  ruling: { label: "Rulings", tone: "match", sensitive: true, short: "Ruling" },
  decision: { label: "Meeting & report decisions", tone: "match", sensitive: true, short: "Decision" },
  check: { label: "AAVS checks", tone: "unc", short: "AAVS check" },
  pipeline: { label: "Uploads & reads", tone: "unc", short: "Upload/read" },
  view: { label: "Views & logins", tone: "unc", routine: true, short: "View/login" },
};
const SPECIALIST_NAME = { location_records: "Location", transit_records: "Transit", ci_surveillance: "Countersurveillance", imagery: "Imagery", open_source: "Press", prior_reporting: "Prior reporting", cross_source: "Other sources" };
const CHECK_NAME = { prior_reporting: "the asset's prior reporting", cross_source: "other Station sources", open_source: "open-source press", ci_surveillance: "CI surveillance records", imagery: "Station imagery" };
function auditCat(a) {
  if (a.startsWith("denied")) return "denied";
  if (a.startsWith("collection:")) return "collection";
  if (a.startsWith("reuse:")) return "check";
  if (a === "query:ci_surveillance") return "ci";
  if (a.startsWith("query:")) return "check";
  if (a === "release") return "release";
  if (a === "disposition" || a === "rulings_reviewed_together" || a === "rapid_ruling") return "ruling";
  if (a === "meeting_decision" || a === "report_decision") return "decision";
  if (a === "location_banner_view") return "collection";
  if (["upload_package", "demo_recorded_read_attached", "run_start", "run_end", "planner_start", "claims_extracted", "extraction_note", "specialist_start", "specialist_done", "specialists_merged"].includes(a)) return "pipeline";
  return "view";
}
const parseDetail = (d) => { try { return typeof d === "string" ? JSON.parse(d) : d || {}; } catch (_) { return { text: d }; } };
// One plain-language sentence per entry; links where the target can be opened.
function auditSentence(r) {
  const d = parseDetail(r.detail), who = `<b>${h(r.actor_name)}</b>`, agent = `<b>AAVS</b> <span class="faint">(read run by ${h(r.actor_name)})</span>`;
  const asset = r.asset_id ? (can("view_network") ? `<button class="linkbtn" data-act="source" data-src="${h(r.asset_id)}">${h(r.asset_name || r.asset_id)}</button>` : h(r.asset_name || r.asset_id)) : "";
  const pkg = r.package_id ? `<button class="linkbtn mono" data-pkg="${h(r.package_id)}">${h(r.package_id)}</button>` : "";
  const claim = r.claim_id && r.package_id ? `<button class="linkbtn" data-act="netclaim" data-npkg="${h(r.package_id)}" data-nclaim="${h(r.claim_id)}">claim ${h(r.claim_id.split("-").pop())}</button>` : "";
  const n = d.records_returned, recs = n == null ? "" : n ? ` · ${plural(n, "record")} returned` : " · nothing found";
  const a = r.action;
  if (a === "login") return `${who} signed in as ${h(ROLE_LABEL[d.role] || d.role || "")}`;
  if (a === "view_packet") return `${who} opened the evidence packet for ${asset}${pkg ? " · " + pkg : ""}`;
  if (a === "view_package") return `${who} opened package ${pkg} (${asset})`;
  if (a === "view_released") return `${who} viewed ${plural(d.count ?? 0, "released ruling")}`;
  if (a === "network_analysis") return `${who} ran the station network view (${d.items} reporting items, ${pl(d.clusters ?? 0, "shared story", "shared stories")})`;
  if (a === "view_source_profile") return `${who} opened the source profile for ${asset || h(d.source || "")}`;
  if (a === "collection:location_query") return `${agent} pulled location records for ${asset} · ${claim}${recs}`;
  if (a === "reuse:location_query") return `${agent} re-read location records this read had already pulled for ${asset} (no new collection act) · ${claim}${recs}`;
  if (a.startsWith("query:")) return `${agent} checked ${h(CHECK_NAME[a.slice(6)] || a.slice(6))} for ${asset} · ${claim}${recs}`;
  if (a === "upload_package") return `${who} uploaded ${pkg} for ${asset} (${plural((d.documents || []).length, "document")})`;
  if (a === "run_start") return `${who} started an AAVS read of ${pkg} (${h(d.mode || "")} mode)`;
  if (a === "run_end") return `${agent} finished the read of ${pkg} · ${h(d.status || "")}${d.duration_s != null ? ` in ${(+d.duration_s).toFixed(1)}s` : ""}${d.error ? ` · error: ${h(d.error)}` : ""}`;
  if (a === "planner_start" && d.read === "parallel") return `${agent} sent ${plural(d.claims ?? 0, "claim")} to ${d.specialists ?? 7} specialist agents working at the same time, one per source (${asset})`;
  if (a === "planner_start") return `${agent} planned checks for ${plural(d.claims ?? 0, "claim")} (${asset})`;
  if (a === "specialist_start") return `${agent} · the <b>${h(SPECIALIST_NAME[d.source] || d.source)}</b> specialist started (${plural(d.required ?? 0, "required check")})`;
  if (a === "specialist_done") return `${agent} · the <b>${h(SPECIALIST_NAME[d.source] || d.source)}</b> specialist ${d.error ? `stopped with an error: ${h(d.error)}` : `assessed ${plural(d.assessed ?? 0, "claim")}`} in ${(+d.seconds || 0).toFixed(0)}s`;
  if (a === "specialists_merged") return `${agent} combined the specialists' assessments by fixed rules (any conflict flags a claim)${d.floor_checks_run_by_code ? ` · ${plural(d.floor_checks_run_by_code, "required check")} run by code` : ""}`;
  if (a === "claims_extracted") return `${agent} extracted ${plural(d.count ?? 0, "claim")} from ${pkg}`;
  if (a === "extraction_note") return `${agent} noted while reading a document: ${h(typeof d === "object" ? (d.note || d.text || JSON.stringify(d)) : d)}`;
  if (a === "disposition") return `${who} ruled <span class="pill ${h(d.decision)}">${h(DECISION_SHORT[d.decision] || d.decision)}</span> on ${claim || "a finding"} (${asset})${d.rationale ? ` · “${h(d.rationale)}”` : ""}`;
  if (a === "release") {
    const to = (d.release_to || []).map((x) => ROLE_LABEL[x] || x);
    return to.length ? `${who} released ${claim || "a ruling"} (${asset}) to ${h(to.join(", "))}` : `${who} withdrew the release of ${claim || "a ruling"} (${asset})`;
  }
  if (a === "meeting_decision") return `${who} decided the next meeting with ${asset}: <b>${h(MEET_LABEL[d.decision] || d.decision)}</b>${pkg ? ` (after the ${pkg} rulings)` : ""}${d.note ? ` · “${h(d.note)}”` : ""}`;
  if (a === "report_decision") return `${who} decided the report from ${pkg || "a meeting"} (${asset}): <b>${h(REP_LABEL[d.decision] || d.decision)}</b>${d.note ? ` · “${h(d.note)}”` : ""}`;
  if (a === "view_report") return `${who} read the report ${h((d.reports || []).join(", "))} (${asset}) before deciding`;
  if (a === "rulings_reviewed_together") return `${who} reviewed several suggested rulings on one screen and recorded them together, each with its own reason · ${claim || "a finding"} (${asset})`;
  if (a === "rapid_ruling") return `<b class="t-match">Note for the Chief:</b> ${who} ruled on ${claim || "a finding"} (${asset}) within ${h(d.seconds_since_last_ruling ?? "30")} s of the previous ruling`;
  if (a === "collection:live_watch_view") return `${who} opened Live watch for ${asset} (${plural(d.records ?? 0, "location record")})`;
  if (a === "collection:last_seen_view") return `${who} viewed the last known location of ${asset}`;
  if (a === "location_banner_view") return `${who} saw ${asset}'s latest location records on the home page (logged once a day)`;
  if (a === "demo_recorded_read_attached") return `${who} attached the recorded AAVS read to ${pkg} (class demo backup: the same files, read earlier)`;
  if (a === "demo_restarted") return `${who} restarted the class demo (${h(d.mode || "")})`;
  if (a.startsWith("denied")) return `${who} was <b class="t-disc">refused</b>: ${h(a.split(":")[1] || "")}${d.reason ? ` (${h(d.reason)} not cleared)` : ""}${asset ? ` for ${asset}` : ""}`;
  return `${who} · ${h(a)}`;
}
function auditRows() {
  const f = S.auditF, q = S.auditQ.toLowerCase();
  const now = Date.now(), span = { day: 864e5, week: 7 * 864e5, month: 30 * 864e5 }[f.period];
  return S.audit.filter((r) => {
    const cat = auditCat(r.action);
    if (f.cat === "sensitive" ? !AUDIT_CATS[cat].sensitive : f.cat !== "all" && cat !== f.cat) return false;
    if (f.hideRoutine && f.cat === "all" && AUDIT_CATS[cat].routine) return false;
    if (f.who && r.actor !== f.who) return false;
    if (f.asset && r.asset_id !== f.asset) return false;
    if (span && now - Date.parse(String(r.ts).replace(" ", "T") + "Z") > span) return false;
    return !q || `${r.actor_name} ${r.action} ${r.asset_name || ""} ${r.asset_id || ""} ${r.package_id || ""} ${r.detail} ${r.outcome}`.toLowerCase().includes(q);
  });
}
function auditCsv() {
  const cols = ["seq", "ts", "actor", "actor_name", "actor_role", "action", "asset_id", "asset_name", "package_id", "target", "outcome", "detail"];
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = [cols.join(","), ...auditRows().map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = `aavs-audit-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function auditPage() {
  if (!S.audit) return loading;
  const f = S.auditF, cos = S.session.user.role === "chief_of_station";
  const all = S.audit, rows = auditRows();
  const count = (cat) => all.filter((r) => auditCat(r.action) === cat).length;
  const tiles = ["denied", "collection", "ci", "ruling", "decision", "release", "check"].map((k) => {
    const n = count(k), c = AUDIT_CATS[k];
    return `<button class="atile ${f.cat === k ? "on" : ""} ${n && c.sensitive ? "t-" + c.tone : ""}" data-act="af" data-k="cat" data-v="${f.cat === k ? "all" : k}">
      <b>${n}</b><span>${h(c.label)}</span>${c.hint ? `<i>${h(c.hint)}</i>` : ""}</button>`;
  }).join("");
  // Who did what, and which sources were touched.
  const byWho = {}, bySrc = {};
  for (const r of all) {
    const cat = auditCat(r.action), w = (byWho[r.actor] ||= { name: r.actor_name, role: r.actor_role, n: 0, sens: 0, last: r.ts });
    w.n++; if (AUDIT_CATS[cat].sensitive) w.sens++; if (r.ts > w.last) w.last = r.ts;
    if (["collection", "ci", "check"].includes(cat)) w.agent = (w.agent || 0) + 1;      // AAVS's own queries, logged under the officer who started the read
    if (r.asset_id) { const s = (bySrc[r.asset_id] ||= { name: r.asset_name, views: 0, checks: 0, coll: 0 });
      if (cat === "view") s.views++; else if (cat === "collection" || cat === "ci") s.coll++; else if (cat === "check") s.checks++; }
  }
  const whoRows = Object.entries(byWho).sort((a, b) => b[1].sens - a[1].sens || b[1].n - a[1].n).map(([id, w]) => `
    <tr class="${f.who === id ? "on" : ""}" data-act="af" data-k="who" data-v="${f.who === id ? "" : h(id)}"><td>${avatarFor(userById(id), "xs")}${h(w.name)}${w.agent ? `<span class="aw-agent" title="AAVS has no account of its own: its queries run under, and are logged to, the officer who started the read.">${pv("aavs")} ${w.agent} of these are AAVS's queries, run under this officer's access</span>` : ""}</td>
      <td class="num">${w.n}</td><td class="num ${w.sens ? "t-match" : "faint"}">${w.sens}</td><td class="faint">${h(fmtDate(w.last).replace(/ \d{4}$/, ""))} ${h(String(w.last).slice(11, 16))}</td></tr>`).join("");
  const srcRows = Object.entries(bySrc).map(([id, s]) => `
    <tr class="${f.asset === id ? "on" : ""}" data-act="af" data-k="asset" data-v="${f.asset === id ? "" : h(id)}"><td><b>${h(s.name || id)}</b> <span class="mono faint">${h(id)}</span></td>
      <td class="num">${s.views}</td><td class="num">${s.checks}</td><td class="num ${s.coll ? "t-disc" : "faint"}">${s.coll}</td></tr>`).join("");
  const chip = (k, v, t) => `<button class="fchip ${f[k] === v ? "on" : ""}" data-act="af" data-k="${k}" data-v="${v}">${t}</button>`;
  const cats = [chip("cat", "all", "Everything"), chip("cat", "sensitive", "Sensitive only"), ...Object.entries(AUDIT_CATS).map(([k, c]) => chip("cat", k, c.label))].join("");
  const periods = [["all", "All time"], ["day", "24 hours"], ["week", "7 days"], ["month", "30 days"]].map(([v, t]) => chip("period", v, t)).join("");
  const people = `<select class="select sm" data-af="who"><option value="">Anyone</option>${Object.entries(byWho).map(([id, w]) => `<option value="${h(id)}" ${f.who === id ? "selected" : ""}>${h(w.name)}</option>`).join("")}</select>`;
  const sources = `<select class="select sm" data-af="asset"><option value="">Any source</option>${Object.entries(bySrc).map(([id, s]) => `<option value="${h(id)}" ${f.asset === id ? "selected" : ""}>${h(s.name || id)}</option>`).join("")}</select>`;
  // Entries grouped by day.
  const days = {};
  rows.slice(0, 600).forEach((r) => (days[String(r.ts).slice(0, 10)] ||= []).push(r));
  const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const list = Object.entries(days).map(([day, rs]) => `<div class="aday"><div class="aday-h">${DOW[new Date(day + "T00:00:00Z").getUTCDay()]} ${h(fmtDate(day))}<span>${pl(rs.length, "entry", "entries")}</span></div>
    ${rs.map((r) => { const cat = auditCat(r.action), c = AUDIT_CATS[cat];
      return `<details class="arow ${c.sensitive ? "sens" : ""}"><summary><span class="atime mono">${h(String(r.ts).slice(11, 16))}</span>
        <span class="acat t-${c.tone}">${h(c.short)}</span>
        <span class="atext">${auditSentence(r)}</span>${r.outcome !== "ok" ? `<span class="aout ${h(r.outcome)}">${h(r.outcome.replace("_", " "))}</span>` : ""}</summary>
        <div class="araw"><span class="mono faint">#${r.seq} · ${h(r.ts)} UTC · ${h(r.actor)} · ${h(r.action)}${r.target ? " · " + h(r.target) : ""}</span><pre>${h(JSON.stringify(parseDetail(r.detail), null, 1))}</pre></div></details>`; }).join("")}</div>`).join("");
  const active = f.cat !== "all" || f.who || f.asset || f.period !== "all" || S.auditQ;
  return `<div class="page"><div class="page-head"><div><h1>${cos ? "Station oversight · audit log" : "Audit log"}</h1>
      <p>${cos ? "Who touched which source, what AAVS collected, and every ruling, release and refusal. Append-only." : "Every AAVS query, location pull (logged as a collection act), view, denial, ruling and release. Append-only."}</p></div>
      <button class="btn" data-act="auditcsv">${ic("file")} Export CSV</button></div>
    <div class="atiles">${tiles}</div>
    <div class="acols"><div class="card atable"><div class="hd"><b>By person</b><span class="hint">Click to filter</span></div>
        <table><thead><tr><th>Person</th><th class="num">Actions</th><th class="num">Sensitive</th><th>Last active, UTC</th></tr></thead><tbody>${whoRows}</tbody></table></div>
      <div class="card atable"><div class="hd"><b>By source</b><span class="hint">Click to filter</span></div>
        <table><thead><tr><th>Source</th><th class="num">Views</th><th class="num">AAVS checks</th><th class="num">Location / CI</th></tr></thead><tbody>${srcRows}</tbody></table></div></div>
    <div class="card afilters"><div class="fchips">${cats}</div>
      <div class="afrow"><div class="fchips">${periods}</div>${people}${sources}
        <label class="acheck"><input type="checkbox" data-af="hideRoutine" ${f.hideRoutine ? "checked" : ""}> Hide logins &amp; routine views</label>
        <div class="search">${ic("search")}<input id="auditQ" placeholder="Search…" value="${h(S.auditQ)}"></div></div>
      <div class="afsum">${pl(rows.length, "entry", "entries")} shown of ${all.length}${active ? ` · <button class="linkbtn" data-act="afreset">Clear filters</button>` : ""}</div></div>
    <div class="card alog">${list || `<p class="hint" style="padding:16px">No entries match.</p>`}</div></div>`;
}

// ------------------------------------------------------------------ overlays
function closeOverlays() { document.querySelectorAll(".menu,.drawer,.modal").forEach((m) => m.remove()); $("#scrim").hidden = true; }
function overlay(html) { closeOverlays(); $("#scrim").hidden = false; document.body.insertAdjacentHTML("beforeend", html); }
function whoMenu(anchor) {
  closeOverlays();
  const r = anchor.getBoundingClientRect();
  const me = S.session.user;
  document.body.insertAdjacentHTML("beforeend", `<div class="menu" style="top:${r.bottom + 6}px;right:${innerWidth - r.right}px">
      <div class="me-row">${avatarFor(me)}<span class="u"><b>${h(persona(me).title)} (${h(persona(me).abbr)})</b><span>Compartments ${h(me.compartments.join(", "))}</span></span></div><div class="msep"></div><button data-act="keys">${ic("keyboard")}<span class="u"><b>Keyboard shortcuts</b></span></button><button data-view="standards">${ic("book")}<span class="u"><b>Standards &amp; roles</b></span></button><div class="msep"></div><button data-act="signout">${ic("logout")}<span class="u"><b>Log out</b></span></button></div>`);
}
function docModal(docId, line) {
  const d = S.run.documents[docId];
  overlay(`<div class="modal" role="dialog" aria-label="Document"><header><h3>${h(d.doc_type === "OPS_CABLE" ? "Ops cable" : "FIR")} · ${h(d.doc_ref || d.filename)}</h3>
      <span class="hint" style="flex:1">Read-only original</span><button class="btn ghost icon" data-act="close">${ic("x")}</button></header>
    <div class="body">${DOC_KEY}<div class="source full">${d.lines.map((l) => docLine(l, l.line_no === line, `id="L${l.line_no}"`)).join("")}</div></div></div>`);
  $(`#L${line}`)?.scrollIntoView({ block: "center" });
}
function keysModal() {
  overlay(`<div class="modal small"><header><h3>Keyboard shortcuts (in Review)</h3><button class="btn ghost icon" data-act="close">${ic("x")}</button></header>
    <div class="shortcuts"><span class="kbd">j</span><span>Next claim</span><span class="kbd">k</span><span>Previous claim</span>
      <span class="kbd">1 2 3</span><span>Doesn't hold up · Holds up · Can't tell yet</span><span class="kbd">r</span><span>Write your reasoning</span>
      <span class="kbd">⌘ ↵</span><span>Record the ruling and move on</span><span class="kbd">o</span><span>Open the source document</span><span class="kbd">Esc</span><span>Close</span></div></div>`);
}
function uploadDrawer() {
  const assets = S.session.user.compartments;
  overlay(`<form class="drawer" id="uploadForm">
    <header><h3>Upload a meeting package</h3><button type="button" class="btn ghost icon" data-act="close">${ic("x")}</button></header>
    <div class="body">
      <div class="row2col"><div class="field"><label>Asset</label><select name="asset_id">${assets.map((a) => `<option>${h(a)}</option>`).join("")}</select>
          <div class="hint">Only formally recruited assets in your compartments.</div></div>
        <div class="field"><label>Meeting date</label><input type="date" name="meeting_date"></div></div>
      <div class="field"><label>Package ID <span class="faint">optional</span></label><input name="package_id" placeholder="PKG-2026-1110"></div>
      <div class="field"><label>Operational cable</label>
        <label class="drop"><b>Drop the Ops Cable here</b>or click to choose a .txt file<div class="files" id="ops_file_names"></div><input type="file" name="ops_file" accept=".txt" hidden></label>
        <button type="button" class="linkbtn" data-act="pastetoggle" data-target="ops_text">Paste text instead</button>
        <textarea name="ops_text" id="ops_text" hidden placeholder="CABLE: …"></textarea></div>
      <div class="field"><label>Foreign Intelligence Reports (FIRs)</label>
        <label class="drop"><b>Drop one or more FIRs here</b>or click to choose files<div class="files" id="fir_files_names"></div><input type="file" name="fir_files" accept=".txt" multiple hidden></label>
        <button type="button" class="linkbtn" data-act="pastetoggle" data-target="fir_text">Paste an FIR instead</button>
        <textarea name="fir_text" id="fir_text" hidden placeholder="REPORT: …"></textarea></div>
      <div class="callout">${ic("shield")}<span>Originals become read-only once ingested. Every line is numbered so any later flag traces to the exact sentence.</span></div></div>
    <footer><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary" type="submit">${ic("upload")} Submit package</button></footer></form>`);
  document.querySelectorAll(".drop").forEach((zone) => {
    const input = zone.querySelector("input");
    const show = () => ($(`#${input.name}_names`).textContent = [...input.files].map((f) => f.name).join(" · "));
    input.addEventListener("change", show);
    zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("over"); });
    zone.addEventListener("dragleave", () => zone.classList.remove("over"));
    zone.addEventListener("drop", (e) => { e.preventDefault(); zone.classList.remove("over"); input.files = e.dataTransfer.files; show(); });
  });
}

// ------------------------------------------------------------------ actions
function selectClaim(id) { S.claimId = id; renderMain(); $("#focus")?.scrollTo({ top: 0 }); }
function move(delta) {
  const its = items(), i = its.findIndex((x) => x.claim.claim_id === S.claimId);
  const n = its[Math.max(0, Math.min(its.length - 1, i + delta))];
  if (n) selectClaim(n.claim.claim_id);
}
function nextOpen() { const n = openFlags()[0]; if (n) selectClaim(n.claim.claim_id); else setStep(4); }

async function submitRuling() {
  const it = current(); if (!it?.finding || S.step !== 3) return;
  const f = it.finding, d = S.drafts[f.finding_id];
  if (!d || d.rationale.trim().length < 20) return toast("Write at least 20 characters of reasoning.", true);
  try {
    const keep = lastRuling(it)?.release_to || [];
    const r = await api(`/api/findings/${f.finding_id}/disposition`, { method: "POST", json: { decision: d.decision, rationale: d.rationale, release_to: keep } });
    f.dispositions = r.dispositions; delete S.drafts[f.finding_id]; delete S.relDraft[f.finding_id];
    loadPackages();
    const n = openFlags()[0];
    if (n) { toast("Ruling recorded."); selectClaim(n.claim.claim_id); }
    else { toast("Ruling recorded. Every flag now has a ruling."); renderMain(); }
  } catch (e) { toast(e.message, true); }
}
async function saveRelease() {
  const changed = items().filter((it) => lastRuling(it) && S.relDraft[it.finding.finding_id]
    && S.relDraft[it.finding.finding_id].slice().sort().join() !== lastRuling(it).release_to.slice().sort().join());
  try {
    for (const it of changed) {
      const r = await api(`/api/findings/${it.finding.finding_id}/release`, { method: "POST", json: { release_to: S.relDraft[it.finding.finding_id] } });
      it.finding.dispositions = r.dispositions; delete S.relDraft[it.finding.finding_id];
    }
    toast(`Release saved for ${plural(changed.length, "ruling")}.`);
    await loadPackages(); render();
  } catch (e) { toast(e.message, true); render(); }
}

document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-user],[data-pkg],[data-view],[data-step],[data-claim],[data-dec],[data-rel],[data-relall],[data-doc-tab],[data-act]");
  if (!t) { if (!e.target.closest(".menu")) document.querySelectorAll(".menu").forEach((m) => m.remove()); return; }
  if (t.disabled) return;
  if (t.closest(".menu") && t.dataset.act !== "markread") closeOverlays();
  if (t.dataset.pop) { $(`#${t.dataset.pop}`)?.remove(); if (t.dataset.act === "popclose") return; }
  if (t.dataset.user) return renderPassphrase(t.dataset.user);
  if (t.dataset.pkg) return openPackage(t.dataset.pkg, +t.dataset.gostep || undefined);
  if (t.dataset.view) return go(t.dataset.view);
  if (t.dataset.claim) { S.claimId = t.dataset.claim; S.triage = false; return t.dataset.goto ? setStep(3) : selectClaim(t.dataset.claim); }
  if (t.dataset.step) { if (t.dataset.act === "totriage") { S.triage = true; S.trOpen = null; } return setStep(+t.dataset.step); }
  if (t.dataset.docTab) { S.docTab = +t.dataset.docTab; return renderMain(); }
  if (t.dataset.dec) { S.drafts[current().finding.finding_id].decision = t.dataset.dec; S._keepScroll = true; return renderMain(); }
  if (t.dataset.rel) { const d = S.relDraft[t.dataset.fid]; const i = d.indexOf(t.dataset.rel); i < 0 ? d.push(t.dataset.rel) : d.splice(i, 1); return renderMain(); }
  if (t.dataset.relall) {
    const r = t.dataset.relall, ruled = items().filter(lastRuling);
    const ok = (it) => !(r === "case_officer" && lastRuling(it).decision === "further_validation");
    const all = ruled.filter(ok).every((it) => S.relDraft[it.finding.finding_id].includes(r));
    ruled.filter(ok).forEach((it) => { const d = S.relDraft[it.finding.finding_id]; const i = d.indexOf(r); if (all) d.splice(i, 1); else if (i < 0) d.push(r); });
    return renderMain();
  }
  switch (t.dataset.act) {
    case "run": return S.run ? startRun() : runChoice();
    case "profile": return profileModal(t.dataset.aid);
    case "watch": case "wtday": case "wtrestart": case "wtplay": case "wtspeed": case "wtfly": case "upstep": return watchAct(t.dataset.act, t);
    case "restartdemo": return overlay(`<div class="modal run-choice" role="alertdialog" aria-labelledby="rd-t"><header><h3 id="rd-t">Restart the demo?</h3><button class="btn ghost icon" data-act="close">${ic("x")}</button></header>
      <div class="body"><p class="rd-warn">${ic("alert")} <span>This clears everything done since the last restart: uploads, reads, rulings, messages and decisions. The earlier meetings' history stays.</span></p>
        <div class="rc-grid"><button class="rc-card live" data-act="restartgo" data-mode="fresh"><span class="rc-ic">${ic("upload")}</span><b>Start fresh</b><span>The 17 Nov meeting is not filed yet. You upload the packet as the case officer and run AAVS.</span><em>For the full demo</em></button>
          <button class="rc-card rec" data-act="restartgo" data-mode="sample"><span class="rc-ic">${ic("play")}</span><b>Start with the 17 Nov packet already read</b><span>Backup: the packet is filed and read by AAVS (recorded). Go straight to the validation officer's findings.</span><em>If time is short · marked RECORDED</em></button></div>
        <div class="rd-act"><button class="btn" data-act="close">Cancel</button></div></div></div>`);
    case "restartgo": { t.disabled = true; try { await api("/api/demo/restart", { method: "POST", json: { mode: t.dataset.mode } }); } catch (e) { t.disabled = false; return toast(e.message, true); }
      try { localStorage.removeItem("aavsGuide2"); sessionStorage.removeItem("aavsDemoDone"); } catch (_) {}
      toast("Demo restarted."); return setTimeout(() => location.reload(), 500); }
    case "runlive": { const m = $("#modeSel")?.value || null; closeOverlays(); return startRun(m); }
    case "runrec": return attachRecorded(t);
    case "source": return openSource(t.dataset.src);
    case "fuchip": { const box = $(`#fu_${t.dataset.key}`); if (!box) return; box.value = t.dataset.q; box.focus(); box.setSelectionRange(box.value.length, box.value.length); return; }
    case "fusend": { const box = $(`#fu_${t.dataset.key}`), body = box?.value.trim(); if (!body) return toast("Write a message first.", true);
      try { S.threads = await api("/api/followups", { method: "POST", json: { subject_type: t.dataset.st, subject_id: t.dataset.sid, body } }); toast("Sent."); } catch (err) { return toast(err.message, true); }
      S._keepScroll = true; renderTop(); return renderMain(); }
    case "fustatus": try { S.threads = await api("/api/followups/status", { method: "POST", json: { subject_type: t.dataset.st, subject_id: t.dataset.sid, resolved: t.dataset.res === "1" } }); } catch (err) { return toast(err.message, true); }
      toast(t.dataset.res === "1" ? "Marked resolved." : "Reopened."); S._keepScroll = true; renderTop(); return renderMain();
    case "funew": { const body = $("#fuNewBody")?.value.trim(), sid = $("#fuNewPkg")?.value; if (!body || !sid) return toast("Pick a package and write a message.", true);
      try { S.threads = await api("/api/followups", { method: "POST", json: { subject_type: "package", subject_id: sid, body } }); toast("Sent."); } catch (err) { return toast(err.message, true); }
      S.fuFilter = "all"; renderTop(); return renderMain(); }
    case "replay": e.preventDefault(); return startReplay();
    case "liveread": { const m = isAI(S.session.agent_mode) ? S.session.agent_mode : "claude_code";
      toast("Live read started with Claude. Watch the work log: every check AAVS chooses appears as it happens.");
      return startRun(m); }
    case "briefpop": return briefModal();
    case "theme": setTheme(!document.body.classList.contains("cmd")); return renderOps();
    case "focus": setFocus(!document.body.classList.contains("focus")); S._keepScroll = true; return renderMain();
    case "demoreset": try { sessionStorage.removeItem("aavsDemoDone"); } catch (_) {} return renderPicker();
    case "briefclose": return closeOverlays();
    case "briefmore": closeOverlays(); return go("brief");
    case "countersign": { const fid = t.dataset.fid, v = t.dataset.v, note = ($(`#csn_${fid}`)?.value || "").trim();
      if (v === "return" && note.length < 20) { toast("Say why you are returning it (at least 20 characters).", true); $(`#csn_${fid}`)?.focus(); return; }
      try { S.csQueue = await api(`/api/findings/${fid}/countersign`, { method: "POST", json: { verdict: v, note } }); toast(v === "agree" ? "Countersigned." : "Returned to the validation officer."); }
      catch (err) { return toast(err.message, true); }
      S._keepScroll = true; return renderMain(); }
    case "fufilter": S.fuFilter = t.dataset.k; S.fuFocus = null; return renderMain();
    case "cofocus": { const el = document.getElementById(`fb-${t.dataset.fid}`); if (!el) return go("followups");
      document.querySelectorAll(".cfd-r[open]").forEach((d) => { if (d !== el) d.open = false; });
      if (el.tagName === "DETAILS") el.open = true;
      el.scrollIntoView({ behavior: "smooth", block: "center" }); el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash"); return; }
    case "fuopen": S.fuFocus = { type: t.dataset.st, id: t.dataset.sid, label: t.dataset.label || "", asset: t.dataset.asset || "" }; S.fuFilter = "all";
      await go("followups"); { const el = $(".fthread.focused"); el?.scrollIntoView({ block: "center" }); el?.querySelector("textarea")?.focus({ preventScroll: true }); } return;
    case "fupkg": await go("followups"); if ($("#fuNewPkg")) { $("#fuNewPkg").value = t.dataset.sid; $("#fuNewBody").focus(); } return;
    case "enter": return leaveLanding();
    case "pickback": return renderPicker();
    case "tolanding": return renderLanding();
    case "signout": clearInterval(fuPoll); closeOverlays(); clearInterval(S.poll); await api("/api/session", { method: "DELETE" }).catch(() => {}); history.replaceState(null, "", "#/"); return renderPicker();
    case "af": S.auditF[t.dataset.k] = t.dataset.v; return renderMain();
    case "afreset": S.auditQ = ""; Object.assign(S.auditF, { cat: "all", who: "", asset: "", period: "all" }); return renderMain();
    case "auditcsv": return auditCsv();
    case "story": return openStory(t.dataset.story);
    case "tlfilter": S.tlFilter = t.dataset.k; return renderMain();
    case "pairfilter": S.netFilter = [t.dataset.a, t.dataset.b];
      if (S.view !== "network") { S._keepNetFilter = true; await go("network"); } else renderMain();
      return $("#stage")?.scrollTo({ top: 0 });
    case "clearfilter": S.netFilter = null; return renderMain();
    case "jump": return document.getElementById(t.dataset.to)?.scrollIntoView({ behavior: "smooth", block: "start" });
    case "netclaim": { const c = t.dataset.nclaim; await openPackage(t.dataset.npkg, 3); return selectClaim(c); }
    case "who": e.stopPropagation(); return whoMenu(t);
    case "bell": e.stopPropagation(); return bellMenu(t);
    case "markread": markRead(); closeOverlays(); renderTop(); return renderMain();
    case "upload": return uploadDrawer();
    case "keys": return keysModal();
    case "close": return closeOverlays();
    case "doc": return docModal(t.dataset.doc, +t.dataset.line);
    case "prev": return move(-1);
    case "next": return move(1);
    case "nextopen": return nextOpen();
    case "rule": return submitRuling();
    case "moremenu": { const m = t.parentElement.querySelector(".more-menu"); if (m) m.hidden = !m.hidden; return; }
    case "totriage": S.triage = true; S.trOpen = null; S.pkSub = null; return S.step === 3 ? renderMain() : setStep(3);
    case "trdetail": S.triage = false; S.fullView = false; S.claimId = t.dataset.cid; return setStep(3);      // the claim's own page lives on step 3
    case "tropen": S.trOpen = S.trOpen?.cid === t.dataset.cid && S.trOpen?.dec === t.dataset.tdec ? null : { cid: t.dataset.cid, dec: t.dataset.tdec }; S._keepScroll = true; renderMain(); return setTimeout(() => $(`#trr-${t.dataset.cid}`)?.focus(), 30);
    case "trrecord": return triageRecord(t.dataset.cid);
    case "upconfback": t.closest("form")?.querySelector(".up-confirm")?.remove(); return;
    case "upconfirm": { const f = t.closest("form"); if (!f) return; f.dataset.confirmed = "1"; return f.requestSubmit(); }
    case "scrollto": { const el = document.querySelector(t.dataset.sel); if (el) { el.scrollIntoView({ behavior: "smooth", block: "start" }); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1600); } return; }
    case "catf": S.catF = t.dataset.k || null; S._keepScroll = true; return renderMain();
    case "whyopen": { S.dw = t.dataset.cid; S.dwWhy = true; S.trOpen = null; S.chg = null; S._keepScroll = true;
      const bn = document.querySelector(".banner"); if (bn) document.documentElement.style.setProperty("--dw-top", `${Math.round(bn.getBoundingClientRect().bottom)}px`);
      renderMain(); return setTimeout(() => { const w = document.getElementById("dw-why"); if (w) { w.open = true; w.scrollIntoView({ block: "start" }); } }, 30); }
    case "dwopen": { S.dw = t.dataset.cid; S.dwWhy = false; S.trOpen = null; S.chg = null; S._keepScroll = true;
      const bn = document.querySelector(".banner"); if (bn) document.documentElement.style.setProperty("--dw-top", `${Math.round(bn.getBoundingClientRect().bottom)}px`);
      renderMain(); return setTimeout(() => $(".dw-b")?.scrollTo(0, 0), 0); }
    case "dwclose": S.dw = null; S.trOpen = null; S.chg = null; S._keepScroll = true; return renderMain();
    case "dwchange": S.chg = t.dataset.cid; S.trOpen = null; S._keepScroll = true; return renderMain();
    case "relall": return releaseDefaults();
    case "relask": return relAskModal();
    case "relgo": { if (!lockBtn(t)) return; closeOverlays(); await releaseDefaults(); return sentPop("Rulings sent", "to the case officer, the Chief of Station and the CMO"); }
    case "cmdask": return t.dataset.kind === "report" ? reportPreview(t.dataset.cpkg, t.dataset.cdec) : meetingConfirm(t.dataset.cpkg, t.dataset.cdec);
    case "pktab": S.pkTab = t.dataset.k; S.dw = null; renderMain(); return $(".pk-tabs")?.scrollIntoView({ block: "nearest" });
    case "acceptrest": return acceptRestModal();
    case "acceptgo": { if (!lockBtn(t)) return; const ok = await acceptRestGo(); if (!ok) unlockBtn(t); return; }
    case "relpick": S.pkSub = "release"; S.dw = null; return renderMain();
    case "pkback": S.pkSub = null; return renderMain();
    case "cktab": S.ckTab = t.dataset.k; S.ckSel = null; S.fOpen = null; S._keepScroll = true; return renderMain();
    case "cksel": S.ckSel = t.dataset.cid; S.fOpen = null; S._keepScroll = true; return renderMain();
    case "rpsel": S.rpSel = t.dataset.cid; S.fOpen = null; S.trOpen = null; S._keepScroll = true; return renderMain();
    case "torule": S.rpSel = t.dataset.cid; S.triage = true; S.trOpen = null; S.fOpen = null; return setStep(3);
    case "fopen": S.fOpen = S.fOpen === t.dataset.cid ? null : t.dataset.cid; S.trOpen = null; S._keepScroll = true; renderMain(); return setTimeout(() => document.getElementById(`fl-${t.dataset.cid}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 40);
    case "prestory": return preStory();
    case "docpreview": return docPreview(t.dataset.pid);
    case "dpclose": return closeOverlays();
    case "switchto": closeOverlays(); return switchTo(t.dataset.u, t.dataset.v);
    case "finale": return finaleModal(t.dataset.dpk);
    case "cosaid": S.cosAid = t.dataset.aid; return renderKeep();
    case "cossel": (S.cosSel ||= {})[t.dataset.dpk] = t.dataset.k; renderKeep(); return $(`#cmdnote-${t.dataset.dpk}`)?.focus({ preventScroll: true });
    case "coschange": S.cosChange = t.dataset.dpk; return renderKeep();
    case "cmopkg": S.cmoPkg = t.dataset.dpk; return renderKeep();
    case "cmosel": (S.cmoSel ||= {})[t.dataset.dpk] = t.dataset.k; renderKeep(); return $(`#cmdnote-${t.dataset.dpk}`)?.focus({ preventScroll: true });
    case "cmochange": S.cmoChange = t.dataset.dpk; return renderKeep();
    case "cmd": { if (!lockBtn(t)) return; const pkgId = t.dataset.cpkg, kind = t.dataset.kind, dec = t.dataset.cdec, note = ($(`#cmdnote-${pkgId}`)?.value || "").trim();
      try { await api(`/api/packages/${pkgId}/command`, { method: "POST", json: { kind, decision: dec, note } });

        if (kind === "report") S.cmoPkg = pkgId; S.cosChange = null; S.cmoChange = null; await Promise.all([loadOversight(), loadPackages()]); S._keepScroll = true; render();
        closeOverlays();
        if (kind === "report") finaleModal(pkgId); else sentPop(`Decision sent: ${MEET_LABEL[dec]}`, "to the case officer and the CMO");
        return; }
      catch (err) { unlockBtn(t); toast(err.message, true); return; } }
    case "draftreason": { const it = current(), f = it?.finding; if (!f) return;
      const d = (S.drafts[f.finding_id] ||= { decision: "confirmed", rationale: "", open: true });
      d.rationale = draftReason(it, d.decision); d.open = true; d.drafted = true; S._keepScroll = true; renderMain();
      const ta = $("#rationale"); if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
      toast("Draft written from the records. Read it and edit it: the reason is yours."); return; }
    case "sendqs": { const P = S.picture; if (!P) return; await go("followups");
      if ($("#fuNewPkg")) { $("#fuNewPkg").value = S.pkgId || pkg()?.package_id; $("#fuNewBody").value = "Questions for the next meeting, from the station's review of this package:\n" + (P.questions || []).map((q, i) => `${i + 1}. ${q}`).join("\n"); $("#fuNewBody").focus(); } return; }
    case "task": { await go("followups");
      if ($("#fuNewPkg")) { $("#fuNewPkg").value = S.pkgId || pkg()?.package_id; $("#fuNewBody").value = `TASKING REQUEST from the validation officer: ${t.dataset.t}\nCan you task this through the asset or another source, and reply here with what you get?`; $("#fuNewBody").focus(); } return; }
    case "saverelease": return saveRelease();
    case "fullview": S.fullView = t.dataset.v === "1"; S._keepScroll = false; renderMain(); return $("#focus")?.scrollTo({ top: 0 });
    case "ask": { const cid = t.dataset.cid, inp = $("#askq"), q = (t.dataset.q || inp?.value || "").trim();
      if (!q) { toast("Type a question first.", true); return inp?.focus(); }
      S.asking = cid; S._keepScroll = true; renderMain();
      try { const r = await api(`/api/runs/${S.run.run.run_id}/ask`, { method: "POST", json: { claim_id: cid, question: q } }); (S.asks ||= {})[cid] = r;
        S.sinceRead = await api(`/api/runs/${S.run.run.run_id}/since-read`).catch(() => S.sinceRead); }
      catch (err) { toast(err.message, true); }
      S.asking = null; S._keepScroll = true; renderMain(); return; }
    case "askco-bulk": { const ids = (t.dataset.cids || "").split(","), list = items().filter((i) => ids.includes(i.claim.claim_id)); await go("followups");
      if ($("#fuNewPkg")) { $("#fuNewPkg").value = S.pkgId || pkg()?.package_id; $("#fuNewBody").value = `The station has no record that corroborates these items from the asset's report. Can you corroborate any of them from your side, or re-debrief the asset on how they learned them?\n` + list.map((i) => `- ${i.claim.text}`).join("\n"); $("#fuNewBody").focus(); } return; }
    case "help": { e.stopPropagation(); e.preventDefault(); document.querySelector(".hlp-pop")?.remove(); const r = t.getBoundingClientRect(), H = HELP[t.dataset.k];
      if (!H) return; document.body.insertAdjacentHTML("beforeend", `<div class="hlp-pop" role="dialog" style="top:${Math.min(r.bottom + 8, innerHeight - 180)}px;left:${Math.max(12, Math.min(r.left - 20, innerWidth - 340))}px"><b>${h(H[0])}</b><p>${h(H[1])}</p></div>`); return; }
    case "navfilter": S.navFilter = t.dataset.k; S._keepScroll = true; return renderMain();
    case "askco": { const it = items().find((i) => i.claim.claim_id === t.dataset.cid); await go("followups");
      if ($("#fuNewPkg")) { $("#fuNewPkg").value = S.pkgId || pkg()?.package_id; $("#fuNewBody").value = `Can you corroborate this from your side, or re-debrief the asset? “${it?.claim.text || ""}” The station has no record that covers it.`; $("#fuNewBody").focus(); } return; }
    case "morevalid": { const f = current()?.finding; if (!f) return; S.drafts[f.finding_id] = { ...(S.drafts[f.finding_id] || {}), decision: "further_validation", open: true, rationale: S.drafts[f.finding_id]?.rationale || "" };
      S._keepScroll = true; renderMain(); return $("#rationale")?.focus(); }
    case "allrel": S.relPkg = null; return render();
    case "opencomposer": S.drafts[current().finding.finding_id].open = true; S._keepScroll = true; renderMain(); return $("#rationale")?.focus();
    case "pastetoggle": { const ta = $("#" + t.dataset.target); ta.hidden = !ta.hidden; if (!ta.hidden) ta.focus(); return; }
  }
});
document.addEventListener("mouseover", (e) => {
  const svg = e.target.closest?.(".netsvg svg"); if (!svg) return;
  const node = e.target.closest(".nnode"), edge = e.target.closest(".nedge");
  const keep = node ? [node.dataset.src] : edge ? [edge.dataset.a, edge.dataset.b] : null;
  svg.classList.toggle("focus", !!keep);
  svg.querySelectorAll(".nnode").forEach((g) => g.classList.toggle("lit", !!keep && keep.includes(g.dataset.src)));
  svg.querySelectorAll(".nedge").forEach((g) => g.classList.toggle("lit", !!keep && (edge ? g === edge : keep.includes(g.dataset.a) || keep.includes(g.dataset.b))));
});
document.addEventListener("toggle", (e) => { const k = e.target.dataset?.fold; if (k) S.open[k] = e.target.open; }, true);
document.addEventListener("change", async (e) => {
  if (e.target.dataset.act === "runsel") { await openRun(e.target.value); render(); }
  const k = e.target.dataset.af;
  if (k && S.auditF) { S.auditF[k] = e.target.type === "checkbox" ? e.target.checked : e.target.value; renderMain(); }
});
document.addEventListener("input", (e) => {
  if (e.target.id === "auditQ") { S.auditQ = e.target.value; const pos = e.target.selectionStart; renderMain(); const q = $("#auditQ"); q.focus(); q.setSelectionRange(pos, pos); }
  if (e.target.id === "rationale") {
    const d = S.drafts[current().finding.finding_id]; d.rationale = e.target.value;
    const n = d.rationale.trim().length, c = $("#counter"), b = $('[data-act="rule"]');
    c.textContent = n >= 20 ? "✓" : `${n}/20`; c.classList.toggle("ok", n >= 20); b.disabled = n < 20;
  }
});
document.addEventListener("submit", async (e) => {
  if (e.target.id === "passForm") { e.preventDefault(); return authenticate().catch((err) => { document.body.classList.add("pre"); toast(err.message, true); }); }
  if (e.target.id !== "uploadForm") return;
  e.preventDefault();
  const form = e.target;
  if (!form.dataset.confirmed) return uploadConfirm(form);           // safeguard: confirm before anything is sent
  delete form.dataset.confirmed;
  const docs = uploadSummary(form);
  form.querySelector(".up-confirm")?.remove();
  form.insertAdjacentHTML("beforeend", ingestAnim(docs));
  const steps = [...form.querySelectorAll(".ing-steps li")], tick = (i) => steps[i]?.classList.add("on");
  const timers = steps.map((_, i) => setTimeout(() => tick(i), 450 + i * 650));
  const minTime = new Promise((res) => setTimeout(res, 450 + steps.length * 650 + 200));
  try {
    const [r] = await Promise.all([api("/api/packages", { method: "POST", body: new FormData(form) }), minTime]);
    steps.forEach((_, i) => tick(i));
    const ing = form.querySelector(".ing"); ing.classList.add("done");
    ing.querySelector(".ing-done").innerHTML = `${ic("check")} <span><b>Filed with the station</b> ${h(r.package_id)} · ${plural(r.documents?.length || docs.files.length, "document")}, every line numbered and locked</span>`;
    if (isField()) {      // demo pathway: the case officer's part is done; hand straight to validation
      ing.querySelector(".ing-done").insertAdjacentHTML("afterend", `<div class="ing-next"><span>Your part is done. Next, the validation officer runs AAVS on it.</span>
        <button type="button" class="btn primary" data-act="switchto" data-u="u.vo">Continue as the validation officer ${ic("right")}</button><button type="button" class="linkbtn" data-act="close">Back to my home</button></div>`);
      await loadPackages(); if (S.view === "home") renderMain(); return;
    }
    await new Promise((res) => setTimeout(res, 1500));
    closeOverlays(); toast(`Package ${r.package_id} filed.`);
    await loadPackages();
    if (can("view_packet")) openPackage(r.package_id, 1); else go("home");
  } catch (err) {
    timers.forEach(clearTimeout); form.querySelector(".ing")?.remove(); toast(err.message, true);
  }
});
// What is about to be sent, read back from the form.
function uploadSummary(form) {
  const fd = new FormData(form), files = [];
  const ops = form.querySelector('[name="ops_file"]').files, firs = form.querySelector('[name="fir_files"]').files;
  if (ops.length) files.push({ kind: "Ops cable", name: ops[0].name }); else if ((fd.get("ops_text") || "").trim()) files.push({ kind: "Ops cable", name: "pasted text" });
  [...firs].forEach((f) => files.push({ kind: "FIR", name: f.name })); if (!firs.length && (fd.get("fir_text") || "").trim()) files.push({ kind: "FIR", name: "pasted text" });
  return { asset: fd.get("asset_id"), date: fd.get("meeting_date"), files };
}
function uploadConfirm(form) {
  const d = uploadSummary(form), missing = [!d.date && "the meeting date", !d.files.some((f) => f.kind === "Ops cable") && "the ops cable", !d.files.some((f) => f.kind === "FIR") && "at least one FIR"].filter(Boolean);
  if (missing.length) return toast(`Add ${missing.join(", ")} before submitting.`, true);
  form.querySelector(".up-confirm")?.remove();
  form.insertAdjacentHTML("beforeend", `<div class="up-confirm" role="alertdialog" aria-labelledby="upc-t"><div class="upc-box">
      <span class="upc-ic">${ic("shield")}</span><h3 id="upc-t">Submit this meeting package?</h3>
      <dl class="upc-dl"><dt>Asset</dt><dd>${h(BRIEF_ASSETS[d.asset]?.name || d.asset)} <span class="faint">${h(d.asset)}</span></dd><dt>Meeting</dt><dd>${h(fmtDate(d.date))}</dd>
        ${d.files.map((f) => `<dt>${h(f.kind)}</dt><dd>${ic("file")} ${h(f.name)}</dd>`).join("")}</dl>
      <p class="upc-warn">${ic("lock")} <span>Once submitted, the originals are <b>locked read-only</b>: they cannot be edited or withdrawn, and every line is numbered so any flag traces back to the exact sentence. The station's validation officer is notified.</span></p>
      <div class="upc-act"><button type="button" class="btn" data-act="upconfback">${ic("back")} Go back and check</button><button type="button" class="btn primary lg" data-act="upconfirm">${ic("check")} Yes, submit</button></div></div></div>`);
  setTimeout(() => form.querySelector('[data-act="upconfirm"]')?.focus(), 30);
}
function ingestAnim(d) {
  const docs = d.files.slice(0, 3);
  return `<div class="ing" role="status" aria-live="polite"><div class="ing-stage">
      ${docs.map((f, i) => `<div class="ing-doc" style="--i:${i}">${ic("file")}<b>${h(f.kind)}</b><span>${h(f.name)}</span></div>`).join("")}
      <div class="ing-vault">${ic("lock")}<span>Station records</span></div></div>
    <ol class="ing-steps"><li>${ic("check")} Received by the station</li><li>${ic("check")} Every line numbered</li><li>${ic("check")} Originals locked read-only</li><li>${ic("check")} Sent to the validation officer</li></ol>
    <div class="ing-done"><span class="spin"></span> Filing…</div></div>`;
}
$("#scrim").addEventListener("click", closeOverlays);
document.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if (e.key === "Escape") { if (typing) document.activeElement.blur(); return closeOverlays(); }
  if ((e.key === "Enter" || e.key === " ") && document.activeElement?.classList.contains("pcard")) { e.preventDefault(); return openPackage(document.activeElement.dataset.pkg); }
  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); return submitRuling(); }
  if (typing || S.view !== "pkg" || S.step !== 3 || !S.run || e.metaKey || e.ctrlKey || e.altKey) return;
  const map = { j: () => move(1), ArrowDown: () => move(1), k: () => move(-1), ArrowUp: () => move(-1),
    r: () => { const c = current(); if (c?.finding && can("dispose")) { S.drafts[c.finding.finding_id].open = true; S._keepScroll = true; renderMain(); $("#rationale")?.focus(); } },
    o: () => { const c = current(); if (c) docModal(c.claim.doc_id, c.claim.line_no); }, "?": keysModal };
  if (["1", "2", "3"].includes(e.key) && current()?.finding && can("dispose")) {
    const d = S.drafts[current().finding.finding_id];
    d.decision = ["confirmed", "dismissed", "further_validation"][+e.key - 1]; d.open = true;
    S._keepScroll = true; e.preventDefault(); return renderMain();
  }
  if (map[e.key]) { e.preventDefault(); map[e.key](); }
});

// ------------------------------------------------------------------ PROTOTYPE: make AAVS's own work visible
Object.assign(ICON, {
  bolt: '<path d="M13 2L4.5 13.5H11L10 22l8.5-11.5H12L13 2z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4.2-6 8-6s7 2 8 6"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
});
const isAI = (m) => m === "claude" || m === "claude_code";
function modeChip(m) {
  return isAI(m) ? `<span class="mode-chip ai" title="Read by AAVS using Claude">${ic("bolt")} AI read</span>`
    : `<span class="mode-chip rules" title="Rules-only backup read: no AI was used">Rules-only read</span>`;
}
// RT-25: a source agent did not finish (even after a retry). Its claims show "check incomplete", never clean, and the
// next meeting and the report stay on hold until the read is run again.
const SRC_LABEL = { location_records: "location", transit_records: "transit card", ci_surveillance: "countersurveillance",
  imagery: "imagery", open_source: "press", prior_reporting: "prior reporting", cross_source: "other sources" };
function incBanner(r) {
  const inc = r.incomplete_sources || [];
  if (!inc.length) return "";
  return `<div class="dk-hold">${ic("lock")}<div><b>This read did not finish</b><span>The ${h(inc.map((k) => SRC_LABEL[k] || k).join(", "))} `
    + `check${inc.length > 1 ? "s" : ""} ran out of time, even after a retry. Those claims show "check incomplete", never clean, and code `
    + `ran the required checks itself, but a contradiction that needs reasoning may not be flagged. The next meeting and this report stay `
    + `on hold until the read is run again${can("run_validation") ? " (\u201cRun again\u201d at the bottom of this page)" : ""}.</span></div></div>`;
}
function readStamp(r, nClaims, nChecks) {
  if (isAI(r.mode)) return `<div class="stamp ai">${ic("bolt")}<div><b>Read by AAVS using Claude</b>
      <span>${dur(r.duration_s)} · pulled out ${plural(nClaims, "claim")} · chose and ran ${plural(nChecks, "check")} · wrote a finding for every claim. The work log below shows each decision it made.</span></div></div>`;
  return `<div class="stamp rules">${ic("info")}<div><b>Rules-only read: no AI was used</b>
      <span>AAVS's backup mode for when Claude is unavailable: fixed rules, no reasoning, done in under a second.${can("run_validation") ? " Open “Run again” at the bottom of this page and pick Claude to watch AAVS plan, check and decide." : ""}</span></div></div>`;
}
// Parallel read: the findings are ready before the big picture, which is written a few seconds later. Fetch it when it lands.
let picturePoll = null;
function pollPicture(runId, tries = 24) {
  clearTimeout(picturePoll);
  picturePoll = setTimeout(async () => {
    if (S.run?.run?.run_id !== runId) return;
    let p = null;
    try { p = await api(`/api/runs/${runId}/picture`); } catch (_) { p = null; }
    if (p) { S.picture = p; render(); } else if (tries > 1) pollPicture(runId, tries - 1);
  }, 5000);
}
async function loadTrace(runId) {
  if (!can("view_packet")) return;
  try { S.trace = await api(`/api/runs/${runId}/trace`); } catch (_) { S.trace = null; }
  if (S.trace?.status !== "running") try { S.decisions = await api(`/api/runs/${runId}/decisions`); } catch (_) { S.decisions = null; }
  if (S.trace?.status !== "running") try { S.picture = await api(`/api/runs/${runId}/picture`); } catch (_) { S.picture = null; }
  if (S.trace?.status === "complete" && !S.picture) pollPicture(runId);
  try { S.sinceRead = await api(`/api/runs/${runId}/since-read`); } catch (_) { S.sinceRead = {}; }
}
const mmss = (t) => t == null ? "" : `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
const WL_ICON = { start: "file", claims: "list", check: "search", decide: "flag", end: "check", rule: "shield" };
const WHO_TAG = { ai: `<span class="pv pv-aavs">AAVS decided</span> `, rules: `<span class="pv pv-filed">Fixed rule</span> `, rule: `<span class="pv pv-rule">Rule enforced</span> `,
  human: `<span class="pv pv-you">Your turn</span> `, system: "" };
function workLog(tr, opts = {}) {
  const evs = tr.events.slice(0, opts.upto ?? tr.events.length);
  return `<ol class="wl">${evs.map((e, i) => {
    const last = opts.live && i === evs.length - 1;
    let body = "";
    if (e.kind === "check") body = `<div class="wl-claim">Claim on line ${e.claim.line ?? "?"}: “${h(e.claim.text)}”</div>
        <div class="wl-why"><span class="pv pv-aavs">Why AAVS chose it</span> ${h(e.why)}</div>
        <div class="wl-res t-${e.tone}"><span class="pv pv-record">Records returned${e.n != null ? ` · ${e.n}` : ""}</span> ${h(e.result)}</div>`;
    else if (e.kind === "claims") body = `<p>${h(e.text)}</p><details class="wl-more"><summary>Show the ${e.items.length} claims</summary>
        <ul>${e.items.map((x) => `<li><span class="mono">L${x.line}</span> ${h(x.text)}${x.unclear ? ` <span class="t-unc">(unclear, needs clarification)</span>` : ""}</li>`).join("")}</ul></details>`;
    else if (e.kind === "decide") body = `<p>${h(e.text)}</p>${e.items.length ? `<ul class="wl-flags">${e.items.map((x) => `<li><span class="badge s-${x.status}">${h(label(x.status))}</span> <span class="mono">L${x.line ?? "?"}</span> ${h(x.text)}</li>`).join("")}</ul>` : ""}`;
    else body = `<p>${h(e.text)}</p>`;
    return `<li class="wl-ev k-${e.kind} w-${e.who || "ai"} ${last ? "now" : ""}"><span class="wl-ic">${ic(e.kind === "check" && ICON[e.check] ? e.check : WL_ICON[e.kind] || "info")}</span>
      <div class="wl-b"><div class="wl-t"><b>${WHO_TAG[e.who] || ""}${h(e.title)}</b>${e.t != null ? `<span class="mono faint">${mmss(e.t)}</span>` : ""}</div>${body}</div></li>`;
  }).join("")}${opts.live ? `<li class="wl-ev k-wait"><span class="wl-ic"><span class="spin"></span></span><div class="wl-b"><div class="wl-t"><b>Working…</b></div></div></li>` : ""}</ol>`;
}
function workLogCard(r) {
  const tr = S.trace;
  if (!tr || tr.run_id !== r.run_id) return "";
  const nChecks = tr.events.filter((e) => e.kind === "check").length;
  const upto = S.replay?.run === r.run_id ? S.replay.n : null;
  return `<details class="card wlcard" data-fold="worklog" ${(S.open.worklog ?? isAI(r.mode)) || upto != null ? "open" : ""}>
    <summary><span class="wl-sum"><b>${ic("bolt")} AAVS's work log</b><span>${isAI(r.mode) ? `Every check it chose, why it chose it, and what came back · ${plural(nChecks, "check")}` : `Rules-only read · ${plural(nChecks, "check")}, fixed rules instead of reasoning`}</span></span>
      <button class="btn sm" data-act="replay">${ic("play")} ${upto != null ? "Replaying…" : "Replay the read"}</button></summary>
    <div class="wl-body">${workLog(tr, { upto: upto ?? undefined, live: upto != null })}</div></details>`;
}
function startReplay() {
  const tr = S.trace; if (!tr) return;
  clearInterval(S.replayT);
  S.open.worklog = true; S.replay = { run: tr.run_id, n: 1 };
  S._keepScroll = true; renderMain();
  S.replayT = setInterval(() => {
    if (!S.replay || S.view !== "pkg" || S.step !== 2) { clearInterval(S.replayT); S.replay = null; return; }
    S.replay.n += 1;
    if (S.replay.n > tr.events.length) { clearInterval(S.replayT); S.replay = null; }
    S._keepScroll = true; renderMain();
    const evs = document.querySelectorAll(".wlcard .wl-ev");
    evs[evs.length - (S.replay ? 2 : 1)]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, 900);
}
// Who did what on one claim, as a chain: filed -> AAVS chose -> records -> AAVS verdict -> rule check -> person.
function handoff(it) {
  const f = it.finding; if (!f) return "";
  const c = it.claim, doc = S.run.documents[c.doc_id], cs = f.checks_selected || {}, checks = cs.checks || [], last = lastRuling(it);
  const notes = f.guardrail_notes || [], corrected = notes.filter((n) => /dropped citation|without tool evidence/.test(n)).length;
  const by = last && userById(last.decided_by);
  const node = (k, head, body, to, title) => `<button class="ch-n pvn-${k}" type="button" ${to ? `data-act="jump" data-to="${to}"` : ""} ${title ? `title="${h(title)}"` : ""}>
      <span class="ch-k k-${k}">${h(head)}</span><span class="ch-b">${body}</span></button>`;
  const recs = checks.map((x) => `${x.status === "ok" ? x.records_returned : x.status === "no_records" ? 0 : "–"} ${REC_SHORT[x.check] || x.check}`).join(" · ");
  const you = last ? node("you", by && by.user_id === meId() ? "You ruled" : "Officer ruled", h(rulingLabel(last.decision, (it.finding || {}).status)), null, last.rationale)
    : isFlag(it) ? node("you", "Your call", "confirm · dismiss · more", null) : node("you", "Your call", "optional", null);
  const nodes = [
    node("filed", "Claim", `${doc?.doc_type === "OPS_CABLE" ? "Ops cable" : "FIR"} line ${c.line_no}`, "sec-said"),
    node("aavs", "AAVS chose", checks.length ? h(checks.map((x) => CHECK_SHORT[x.check] || x.check).join(", ")) : "no source can test it", "sec-checks", cs.why || ""),
    node("record", "Records", checks.length ? h(recs) : "none on file", "sec-records"),
    node("aavs", "AAVS verdict", `<span class="badge s-${f.status}">${h(label(f.status))}</span>`, "sec-verdict", f.summary || ""),
    node("rule", "Rule check", corrected ? `corrected ${corrected}×` : "passed", "sec-checks", notes.join(" ") || "Every citation matched a record AAVS actually retrieved for this claim."),
    you,
  ];
  return `<div class="chain-wrap"><span class="chain-l">How this claim was handled ${hlp("chain")}</span><div class="chain" role="group" aria-label="How this claim moved from filing to ruling">${nodes.join("")}</div></div>`;
}

// ------------------------------------------------------------------ PROTOTYPE: the Station Prague briefing (fictional scenario)
// Role-aware and compartment-aware. Case Officers and the CMO get the setting, their own part, and only what they
// already know from documents they filed or hold. Other sources' reporting and doubts about the assets go to the
// Validation / CI Officer and the Chief of Station, and only for assets in their compartments.
const BRIEF_DATE = "18 November 2026";
const BRIEF_ASSETS = {
  "A-017": { name: "GS/AMBERLINE", job: "Clerk in the consular registry, Embassy of the Russian Federation, Prague", recruited: "4 November 2025",
    meets: "About every two weeks at the safe house SH-VINOHRADY (Mánesova street), after a walking and tram route.",
    tradecraft: "Leaves their personal phone at home in Dejvice before every meeting and travels on foot or by tram (their own account, April 2026).",
    access: "Handles visa files. Repeatedly said they have no access to classified cable traffic, the secure communications room or the ambassador's meetings (January, June, August and September 2026).",
    reports: "Consular workload, embassy staffing and events, personnel moves.",
    next: "24 Nov 2026 · SH-VINOHRADY · 19:00", nextShort: "24 Nov", at: "2026-11-24T19:00:00+01:00" },
  "A-022": { name: "GS/TINDERBOX", job: "Driver, Russian trade mission, Prague", recruited: "19 March 2024",
    meets: "In Karlín, after parking a mission vehicle at Holešovice Market and walking.",
    tradecraft: "Leaves their personal phone in the mission vehicle parked at Holešovice Market.",
    access: "No access of their own. Overhears mission staff while driving them (their own account, May 2026).",
    reports: "What mission staff say in the car: personnel, embassy plans, Czech–Russian frictions.",
    next: "20 Nov 2026 · Karlín · 19:30", nextShort: "20 Nov", at: "2026-11-20T19:30:00+01:00" },
};
// Full timeline (validation officer, chief of station). `a` = compartments an item depends on.
const BRIEF_TIMELINE = [
  { d: "Jan–Sep 2026", a: ["A-017"], t: "AMBERLINE gives steady, modest reporting and repeatedly says they have no access to classified traffic. In June they report the embassy expects no staffing cuts in 2026; in September, that Counsellor Gromov stays until mid-2027." },
  { d: "May–Sep 2026", a: ["A-022"], t: "TINDERBOX gives steady, overheard reporting, including the same Gromov line (3 Sep)." },
  { d: "2 Oct", a: ["A-022"], t: "TINDERBOX reports Gromov staying and a cut of twelve diplomatic positions." },
  { d: "2–3 Oct", a: [], t: "Czech and English press report that the embassy is to shed twelve diplomats." },
  { d: "9–11 Oct", a: [], t: "GS/HALYARD (a third Station asset) reports the consular archive is moving to Karlovy Vary. Czech liaison reports Gromov has been recalled to Moscow." },
  { d: "10 Oct", a: ["A-022"], t: "TINDERBOX passes word of the archive move between meetings." },
  { d: "13 Oct", a: ["A-017"], t: "AMBERLINE says they were promoted to deputy head of the registry and now sign the classified cable log. Reports the twelve-position cut, the archive move, Gromov staying and two cyber specialists arriving. Asks for a pay rise." },
  { d: "21 Oct", a: [], t: "The archive move appears in the Czech press as unconfirmed." },
  { d: "23 Oct", a: ["A-022"], t: "TINDERBOX reports the archive move and brings a list of mission vehicle plates without being asked." },
  { d: "27 Oct", a: ["A-017"], t: "AMBERLINE: quiet meeting, low-value reporting, ten minutes late (a tram delay)." },
  { d: "6 Nov", a: ["A-022"], t: "TINDERBOX reports a consular closure and expected expulsions, and asks whether the Station has other sources inside the embassy." },
  { d: "9 Nov", a: [], t: "The press names three Russian diplomats being expelled." },
  { d: "10 Nov", a: ["A-017"], t: "AMBERLINE reports the closure and the expulsions and says they now attend the ambassador's weekly security meeting. Tense; asks twice about resettlement." },
];
// What a case officer already knows: only what their own cables recorded.
const BRIEF_CO_TIMELINE = {
  "A-017": [["15 Sep", "Routine meeting. Asset repeated they handle visa files only."], ["13 Oct", "Asset said they were promoted to deputy head of the registry and now sign the classified cable log. Asked for a pay increase."],
    ["27 Oct", "Quiet meeting; asset ten minutes late, blamed a tram delay."], ["10 Nov", "Asset reported the expulsions and said they attend the ambassador's weekly security meeting. Tense; asked twice about resettlement."]],
  "A-022": [["2 Oct", "Asset relaxed and talkative; passed on staffing talk overheard in the car."], ["23 Oct", "Asset brought a list of mission vehicle registrations without being asked."],
    ["6 Nov", "Asset asked whether the station had other sources inside the embassy."]],
};
const BRIEF_FIRS = {
  "A-017": [["15 Sep", "Embassy events planned for late September"], ["13 Oct", "Staffing, archive and personnel decisions"], ["27 Oct", "Consular operations"], ["10 Nov", "Expected expulsions and a consular closure"]],
  "A-022": [["2 Oct", "Embassy personnel and staffing"], ["23 Oct", "The consular archive and the security section"], ["6 Nov", "The consular section and expected expulsions"]],
};
const BRIEF_QUESTIONS = [
  { a: ["A-017"], q: "Was AMBERLINE really promoted, or are they inflating their access because they want more money?" },
  { a: ["A-017"], q: "Is AMBERLINE under hostile control, fed reporting to test or mislead the Station? Do they know they are compromised?" },
  { a: ["A-017", "A-022"], q: "Is TINDERBOX an independent second source that confirms AMBERLINE, or the same story arriving twice (a shared sub-source, circular reporting, or both being fed)?" },
  { a: ["A-022"], q: "Why would a driver ask about other Station sources inside the embassy?" },
  { a: [], q: "Should the next meetings go ahead as planned, with extra countersurveillance, or not at all?" },
];
const BRIEF_ROLE = {
  validation_officer: { part: "You validate the Station's assets independently of the case officers who run them. AAVS reads each meeting package claim by claim against the Station's records and hands you every flag as a question. You rule on each one with a written reason, decide who sees each ruling, and answer the case officers' follow-ups.",
    stake: "No high-risk next meeting is authorized while flags are unruled. If you dismiss a discrepancy, the Chief of Station must agree before the meeting can go ahead.",
    todo: ["Check “Before the next meeting” on your home screen: it lists what each meeting is waiting on.", "Open the latest package for each asset, read AAVS's work log, then rule on every flag.", "Release your rulings to the case officer and the CMO, and answer their replies."] },
  chief_of_station: { part: "You are the accountable officer for the Station's use of AAVS and you authorize the next meetings. You do not rule on individual flags, but every flag the validation officer dismisses comes to you for a second review before a meeting can go ahead.",
    stake: "A wrong call either way is costly: meeting a compromised asset can expose officers (Khost); dropping a genuine asset loses access the Station worked years to build.",
    todo: ["Review the dismissed flags waiting for you: agree, or return them with a note.", "Watch the network view for sources repeating each other's stories.", "Use the audit log to see who pulled what, and every refused request."] },
  case_officer: { part: "You recruited and run your asset and write the Ops Cable after every meeting. You are closest to the asset, which is exactly why someone else validates the reporting. That is standard practice, not a judgment of you. Rulings the station releases to you appear on your home screen, and you can answer each one.",
    stake: "The station checks every claim against records you never see (phone location, countersurveillance, other sources). You see the station's ruling and reasoning once it is released to you.",
    todo: ["File your meeting package as soon as you can after each meeting.", "Read the station's released rulings and respond: add context, or say you will re-debrief.", "Prepare for your next meeting with the station's feedback in mind."] },
  cmo: { part: "You hold the Foreign Intelligence Reports (FIRs) from each meeting and decide when they are disseminated to customers. Validation comes first: an FIR should not go out while the validation officer is still working on its package.",
    stake: "Disseminating reporting from a fabricating or controlled source spreads the error to every customer who reads it (the Curveball lesson). Recalling a report later is far harder than holding it now.",
    todo: ["Check “Before you disseminate” on your home screen: it shows which FIRs are cleared.", "Read the rulings released to you before passing reporting on.", "Ask the station a question through Follow-ups if a ruling is unclear."] },
};
const BRIEF_SETTING = [
  "Autumn 2026. Relations between Prague and Moscow are strained: the Czech government is preparing to expel Russian diplomats, and the Russian embassy is cutting staff and moving records out of the capital. The embassy is the centre of Russian intelligence activity in the country.",
  "Station Prague runs a small number of recruited assets inside the Russian presence. Their reporting reaches decision makers at headquarters and in allied services. A source who invents reporting, or one secretly run by the other side, can mislead policy (Curveball, Iraq 2003) or get officers killed (Khost, Afghanistan 2009).",
  "Checking every claim by hand is slow: a validation officer may face 6–9 meeting cables and 12–20 intelligence reports a week. AAVS reads each package claim by claim against the Station's records (phone locations, countersurveillance logs, the asset's earlier reporting, other sources and the press) and puts what it finds in front of a person. People make every decision.",
];
const myComps = () => (S.session?.user?.compartments || []).filter((a) => BRIEF_ASSETS[a]);
const canSeeItem = (a) => a.every((x) => myComps().includes(x)) && (a.length || myComps().length > 1 || can("view_network"));
function briefStrip() {
  const full = can("view_network"), mine = myComps();
  const dates = mine.map((a) => `<b>${BRIEF_ASSETS[a].nextShort}</b> (${h(BRIEF_ASSETS[a].name.replace("GS/", ""))})`).join(" and ");
  const txt = full ? `Rising doubts about the Station's assets, and next meetings on ${dates} that need a decision.`
    : isField() ? `Your asset's next meeting is ${dates}. The station is validating your recent reporting.`
    : `FIRs from ${mine.length} source${mine.length === 1 ? "" : "s"} are waiting on validation before dissemination.`;
  return `<div class="brief-strip">${ic("book")}<span><b>The situation.</b> ${txt}</span><button class="btn sm" data-act="briefpop">Situation briefing</button><button class="btn sm" data-view="brief">Full briefing ${ic("right")}</button></div>`;
}
function assetCard(id, showNext) {
  const a = BRIEF_ASSETS[id];
  return `<div class="card acard" style="border-top:5px solid ${(ASSET_STYLE[id] || {}).color || "var(--line)"}"><div class="acard-h">${assetBadge(id, 40)}<div><b>${h(a.name)}</b><span class="mono faint">${h(id)}</span></div>
      ${showNext ? `<span class="acard-next">Next meeting ${h(a.next)}</span>` : ""}</div>
    <dl class="acard-kv"><dt>Cover job</dt><dd>${h(a.job)}</dd><dt>Recruited</dt><dd>${h(a.recruited)}</dd><dt>Reports on</dt><dd>${h(a.reports)}</dd><dt>Meetings</dt><dd>${h(a.meets)}</dd>
      <dt>Tradecraft</dt><dd>${h(a.tradecraft)}</dd><dt>Access</dt><dd>${h(a.access)}</dd></dl></div>`;
}
const tl = (rows, extra = "") => `<ol class="brief-tl">${rows.map(([d, t]) => `<li><span class="mono">${h(d)}</span><span>${h(t)}</span></li>`).join("")}${extra}</ol>`;
function briefPage() {
  const role = S.session.user.role, R = BRIEF_ROLE[role] || BRIEF_ROLE.cmo, full = can("view_network"), mine = myComps();
  const nextRow = `<li class="next"><span class="mono">${mine.map((a) => BRIEF_ASSETS[a].nextShort).join(" & ")}</span><span><b>Next meeting${mine.length > 1 ? "s" : ""}: ${mine.map((a) => h(BRIEF_ASSETS[a].name)).join(" and ")}${full ? ". Authorization needed." : "."}</b></span></li>`;
  const story = full ? tl(BRIEF_TIMELINE.filter((x) => canSeeItem(x.a)).map((x) => [x.d, x.t]), nextRow)
    : isField() ? mine.map((a) => tl(BRIEF_CO_TIMELINE[a] || [])).join("") + `<ol class="brief-tl">${nextRow}</ol>`
    : mine.map((a) => `<div class="brief-sub">${assetBadge(a, 22)} <b>${h(BRIEF_ASSETS[a].name)}</b></div>${tl((BRIEF_FIRS[a] || []).map(([d, t]) => [d, "FIR: " + t]))}`).join("");
  const storyTitle = full ? "What has happened" : isField() ? "Your recent meetings, as your cables recorded them" : "Reporting you are holding";
  const people = [["Case Officer", "Recruits and runs one asset and writes the Ops Cable after each meeting. Close to the asset, which is why they don't validate them."],
    ["Validation / CI Officer", "Outside every case officer's chain of command. Uses AAVS to check each claim and rules on every flag."],
    ["Collection Management Officer", "Holds the intelligence reports (FIRs) until validation is finished, then disseminates them."],
    ["Chief of Station", "Accountable for the Station's use of AAVS, countersigns dismissed flags, and authorizes the next meetings."]];
  return `<div class="page narrow brief"><div class="page-head"><div><span class="eyebrow">Fictional training scenario · all people, reports and records are invented</span>
      <h1>Station Prague briefing</h1><p><button class="btn sm" data-view="story">${ic("book")} The story in one page</button></p><p>Situation as of ${BRIEF_DATE}. Prepared for: <b>${h(persona(S.session.user).title)}</b>.</p>
      <p class="brief-clear">${ic("lock")} <span>${clearanceLine(true)}</span></p></div></div>
    <div class="card panel brief-lead">${BRIEF_SETTING.map((t) => `<p>${h(t)}</p>`).join("")}
      <p class="brief-q">${ic("shield")} <span>The question underneath every package: <b>is this reporting real, and is meeting this person safe?</b></span></p></div>
    <div class="eyebrow sec">Your part</div>
    <div class="card panel brief-role"><p>${h(R.part)}</p><p class="brief-stake">${ic("alert")} <span>${h(R.stake)}</span></p>
      <div class="eyebrow">What to do first</div><ol class="brief-todo">${R.todo.map((t) => `<li>${h(t)}</li>`).join("")}</ol></div>
    <div class="eyebrow sec">${full ? "The assets" : mine.length > 1 ? "Your sources" : "Your asset"}</div>
    <div class="acards">${(full ? mine : mine).map((a) => assetCard(a, full || isField())).join("") || `<div class="card empty">No assets in your compartments.</div>`}</div>
    <div class="eyebrow sec">${storyTitle}</div><div class="card panel">${story}</div>
    ${full ? `<div class="eyebrow sec">Open questions</div><div class="card panel"><ol class="brief-qs">${BRIEF_QUESTIONS.filter((x) => canSeeItem(x.a)).map((x) => `<li>${h(x.q)}</li>`).join("")}</ol>
        <p class="hint">Each answer predicts different evidence: where the phones were, what countersurveillance saw, what the press printed and when, what the assets said before. AAVS checks those predictions claim by claim. The validation officer decides what they mean; the Chief of Station decides about the meetings.</p></div>` : ""}
    <div class="eyebrow sec">Who does what</div><div class="card panel"><dl class="brief-people">${people.map(([r, t]) => `<dt>${h(r)}</dt><dd>${h(t)}</dd>`).join("")}</dl></div>
  </div>`;
}
// Why there are two case officers and two validation officers, said where the user already looks.
function clearanceLine(long) {
  const mine = myComps(), all = Object.keys(BRIEF_ASSETS), out = all.filter((a) => !mine.includes(a));
  const names = (xs) => xs.map((a) => h(BRIEF_ASSETS[a].name)).join(" and ");
  if (!out.length) return `cleared for ${mine.length > 1 ? "both Station assets" : names(mine)}`;
  const short = `cleared for ${names(mine)} only`;
  if (!long) return short;
  const who = isField() ? `${names(out)} is run by another case officer` : `${names(out)} is outside your compartment`;
  return `You are ${short}. ${who}, so you will see nothing about it anywhere in AAVS. That is need-to-know by design: each officer sees only the assets they are cleared for.`;
}
// Shown right after every sign-in, so a demo audience gets the context before the screens.
function briefModal() {
  const role = S.session.user.role, R = BRIEF_ROLE[role] || BRIEF_ROLE.cmo, mine = myComps(), full = can("view_network");
  const chips = mine.map((a) => `<span class="bm-chip">${assetBadge(a, 20)} ${h(BRIEF_ASSETS[a].name)} · next meeting <b>${BRIEF_ASSETS[a].nextShort}</b></span>`).join("");
  const lead = full ? "Since October, AMBERLINE's reporting has jumped in value and their account of their own access has changed, and TINDERBOX has started reporting the same stories. The next meetings need a decision."
    : isField() ? "The station is validating your asset's recent reporting before the next meeting. Rulings released to you appear on your home screen."
    : "FIRs from the last meetings are waiting on validation before you disseminate them.";
  overlay(`<div class="modal brief-modal" role="dialog" aria-label="Situation briefing"><div class="body">
    <div class="bm-head"><span class="eyebrow">Station Prague · ${BRIEF_DATE} · fictional training scenario</span><h2>Situation briefing</h2>
      <p class="bm-for">For: <b>${h(persona(S.session.user).title)}</b> · ${clearanceLine()}</p></div>
    <p>${h(BRIEF_SETTING[0])}</p><p>${h(lead)}</p>
    ${chips ? `<div class="bm-chips">${chips}</div>` : ""}
    ${isField() ? mine.filter((a) => BRIEF_ASSETS[a]).map((id) => { const a = BRIEF_ASSETS[id], tl = [...(BRIEF_CO_TIMELINE[id] || []), ...(CO_NOW[id] ? [CO_NOW[id]] : [])];
      return `<div class="bm-asset"><div class="eyebrow">${assetBadge(id, 18)} ${h(a.name)} · ${h(a.job)} · source since ${h(a.recruited)}</div>
        <dl class="ci-kv bm-kv"><dt>How you meet</dt><dd>${h(a.meets)}</dd><dt>Their tradecraft</dt><dd>${h(a.tradecraft)}</dd><dt>Access, as they describe it</dt><dd>${h(a.access)}</dd></dl>
        <div class="eyebrow" style="margin-top:8px">Your meetings so far</div><ol class="ci-tl">${tl.map(([d, t], i) => `<li class="${i === tl.length - 1 && CO_NOW[id] ? "now" : ""}"><span class="mono">${h(d)}</span><span>${h(t)}</span></li>`).join("")}</ol></div>`; }).join("") : ""}
    <div class="bm-part"><b>Your part.</b> ${h(R.part)}</div>
    <div class="eyebrow">What to do first</div><ol class="brief-todo">${R.todo.map((t) => `<li>${h(t)}</li>`).join("")}</ol>
    <div class="bm-act"><button class="btn" data-act="briefmore">Read the full briefing</button><button class="btn primary" data-act="briefclose">Begin ${ic("right")}</button></div></div></div>`);
  setTimeout(() => $(".brief-modal [data-act=briefclose]")?.focus(), 50);
}

// ------------------------------------------------------------------ PROTOTYPE: red-team fixes (rubber stamp, injection)
function secondReviewChip(f) {
  if (!f.second_review) return "";
  const n = f.second_review_note;
  if (f.second_review === "pending") return `<span class="sr-chip pend" title="A dismissed flag needs the Chief of Station's second review before the next meeting">${ic("user")} Awaiting second review</span>`;
  if (f.second_review === "agreed") return `<span class="sr-chip ok">${ic("check")} Countersigned</span>`;
  return `<span class="sr-chip bad" title="${h(n?.note || "")}">${ic("x")} Returned: “${h((n?.note || "").slice(0, 80))}”</span>`;
}
function countersignPanel() {
  const q = S.csQueue || [];
  if (!can("countersign") || !q.length) return "";      // v2: hidden when nothing is waiting
  const rows = q.map((x) => `<div class="cs-row"><div class="cs-h">${assetBadge(x.asset_id, 26)}<div><b>${h(x.claim_text)}</b>
        <span>${h(srcName(x.asset_id))} · ${h(x.package_id)} · AAVS marked it <span class="badge s-${x.status}">${h(label(x.status))}</span></span></div></div>
      <p class="cs-why"><b>${h(persona(userById(x.decided_by) || {}).title || x.decided_by)} dismissed it:</b> “${h(x.rationale)}”</p>
      <div class="cs-act"><input class="input sm" id="csn_${h(x.finding_id)}" placeholder="Note (required to return it)">
        <button class="btn sm" data-act="countersign" data-fid="${h(x.finding_id)}" data-v="return">Return for another look</button>
        <button class="btn primary sm" data-act="countersign" data-fid="${h(x.finding_id)}" data-v="agree">${ic("check")} Agree</button></div></div>`).join("");
  return `<div class="card panel cspanel ${q.length ? "hot" : ""}"><div class="panel-h"><b>${ic("shield")} Dismissed flags awaiting your second review ${hlp("countersign")}</b>
      <span class="hint">A flag the validation officer dismisses does not clear a meeting until a second officer agrees</span></div>
    ${rows || `<p class="hint">Nothing waiting. Every dismissed flag has a second review.</p>`}</div>`;
}
function suspiciousBanner() {
  const sus = S.run?.suspicious || [];
  if (!sus.length || !can("view_packet")) return "";
  return `<div class="callout bad inj">${ic("alert")}<div><b>This package contains text addressed to the AI.</b>
      <span>AAVS treats filed documents as data, never as instructions, so it did not follow it. But someone may be trying to steer the validation. Report it to CI and read these lines yourself:</span>
      <ul>${sus.map((x) => `<li><span class="mono">${h(x.doc)} line ${x.line_no}</span> “${h(x.text)}” <span class="faint">(${h(x.why.join("; "))})</span></li>`).join("")}</ul></div></div>`;
}

// ------------------------------------------------------------------ PROTOTYPE: command theme, ops bar, live deadlines
// Visual layer only: every function behaves the same with the theme on or off.
function pref(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v === "1"; } catch (_) { return d; } }
function savePref(k, v) { try { localStorage.setItem(k, v ? "1" : "0"); } catch (_) {} }
function setTheme(on) { document.body.classList.toggle("cmd", on); savePref("aavsCmd", on); }
function setFocus(on) { document.body.classList.toggle("focus", on); savePref("aavsBriefing", on); }
const briefing = () => document.body.classList.contains("focus");
setTheme(true);      // v2: the command style is the only style
setFocus(true);      // v2: one view (details live in drop-downs and "More")
function modeToggles() {
  const cmd = document.body.classList.contains("cmd"), foc = document.body.classList.contains("focus");
  return `<div class="toggles hide-sm">
    <button class="tgl ${foc ? "on" : ""}" data-act="focus" title="Briefing view: only what matters now, details folded away. Off: analyst view, everything open." aria-pressed="${foc}"><i></i><span>${foc ? "Briefing" : "Analyst"}</span></button></div>`;
}
const assetShort = (id) => (BRIEF_ASSETS[id]?.name || srcName(id) || id).replace("GS/", "");
const meetingAt = (m) => { const t = (m.time || "1900").replace(/\D/g, "").padEnd(4, "0"); return Date.parse(`${m.date}T${t.slice(0, 2)}:${t.slice(2, 4)}:00+01:00`) + scenarioShiftMs(); };   // Prague local (CET)
function cdText(ms) {
  if (ms <= 0) return "NOW";
  const d = Math.floor(ms / DAY_MS), hh = Math.floor(ms % DAY_MS / 36e5), mm = Math.floor(ms % 36e5 / 6e4), ss = Math.floor(ms % 6e4 / 1e3);
  return `T-${d ? d + "D " : ""}${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}
const urgency = (ms) => ms <= 0 ? "over" : ms <= 3 * DAY_MS ? "crit" : ms <= 7 * DAY_MS ? "warn" : "calm";
function countdown(at, force) {
  const ms = at - Date.now();
  return `<span class="cd u-${force || urgency(ms)}" data-at="${at}" ${force ? `data-force="${force}"` : ""} title="${new Date(at).toLocaleString()}">${cdText(ms)}</span>`;
}
setInterval(() => document.querySelectorAll(".cd[data-at]").forEach((el) => {
  const ms = +el.dataset.at - Date.now(); el.textContent = cdText(ms);
  if (!el.dataset.force) el.className = `cd u-${urgency(ms)}`;
}), 1000);
setInterval(() => { const c = $("#opsClock"); if (c) c.textContent = new Date().toISOString().slice(11, 19) + " UTC"; }, 1000);
// Every deadline this role is responsible for, soonest first.
function deadlines() {
  const out = [], mine = myComps();
  if (can("view_packet")) (S.nextMeetings || []).filter((m) => m.date && mine.includes(m.asset_id))
    .forEach((m) => out.push({ at: meetingAt(m), t: assetShort(m.asset_id), act: `data-pkg="${h(m.package_id)}" data-gostep="3"`,
      hold: m.open_flags || m.awaiting_second_review || m.returned_by_chief || incOf(m) }));
  else if (isField()) (S.myReporting || []).filter((r) => r.next?.date).slice(-1).forEach((r) => out.push({ at: meetingAt(r.next), t: assetShort(r.asset_id), act: `data-view="home"` }));
  else mine.forEach((a) => { const at = BRIEF_ASSETS[a].at;
    if (at) out.push({ at: Date.parse(at) + scenarioShiftMs(), t: assetShort(a), act: `data-view="brief"` }); });
  if (can("view_packet")) (S.packages || []).filter((p) => !p.latest && !p.running && p.uploaded_at)
    .forEach((p) => out.push({ at: utcMs(p.uploaded_at) + DAY_MS, t: `Read ${p.package_id}`, act: `data-pkg="${h(p.package_id)}" data-gostep="1"` }));
  return out.filter((d) => d.at > Date.now() - DAY_MS).sort((a, b) => a.at - b.at);
}
function opsCounters() {
  const th = S.threads || [], pk = S.packages || [], role = S.session.user.role;
  const c = [];
  if (can("view_packet")) {
    c.push(["Open flags", pk.reduce((a, p) => a + (p.latest?.open_flags || 0), 0), `data-view="packages"`]);
    c.push(["Second review", (S.nextMeetings || []).reduce((a, m) => a + (m.awaiting_second_review || 0) + (m.returned_by_chief || 0), 0), `data-view="home"`]);
    c.push(["Replies waiting", th.filter((t) => t.status === "open" && t.waiting_on === "station").length, `data-view="followups"`]);
  } else if (isField()) {
    c.push(["Waiting on you", th.filter((t) => t.status === "open" && t.waiting_on === "field").length, `data-view="followups"`]);
    c.push(["Rulings released", (S.released || []).length, `data-act="jump" data-to="fb-need"`]);
  } else if (role === "chief_of_station") {
    c.push(["Dismissals to review", (S.csQueue || []).length, `data-view="home"`]);
    c.push(["Refused requests", (S.audit || []).filter((r) => r.action.startsWith("denied")).length, `data-view="audit"`]);
  } else {
    c.push(["FIRs on hold", (S.dissem || []).filter((d) => d.state !== "complete").length, `data-view="home"`]);
    c.push(["Rulings released", (S.released || []).length, `data-view="released"`]);
  }
  return c;
}
function renderOps() {
  const bar = $("#opsbar"); if (!bar || !S.session) return;
  const dl = deadlines().slice(0, 3), cnt = opsCounters();
  bar.hidden = false;
  const ds = S.session.demo_state;
  // v2: short status tag (full wording on hover), one counter set and the meeting countdowns; nothing else.
  bar.innerHTML = `${ds ? (ds.live ? `<div class="ops-backup live" title="${h(ds.short || "")}. ${h(ds.note || "")}">${ic("bolt")} LIVE READ</div>` : `<div class="ops-backup" title="BACKUP DEMO STATE: ${h(ds.short || "")}. ${h(ds.note || "")}">${ic("alert")} BACKUP · recorded read</div>`) : ""}
    <span class="ops-sp"></span><button hidden class="ops-ag" data-ag="open" title="AAVS has no access of its own: a read runs read-only, inside the compartments of the officer who starts it, and every query is logged. Click for what the agent decides, what catches it and what it can reach.">${ic("lock")}<span>AAVS agent · read-only</span></button>
    <div class="ops-r">${dl.map((d) => `<button class="ops-d ${d.hold ? "hold" : ""}" ${d.act}><span>${h(d.t)}${d.hold ? ` · <em>HOLD</em>` : ""}</span>${countdown(d.at)}</button>`).join("")}</div>`;
}

// ------------------------------------------------------------------ PROTOTYPE: "What AAVS decided" (agentic vs scripted)
function decisionsPanel(r) {
  const d = S.decisions;
  if (!d || d.run_id !== r.run_id) return "";
  if (!d.ai) return `<div class="card dec dec-none">${ic("info")}<div><b>No AI decisions in this read.</b><span>Fixed rules picked the same checks for every claim. Start a live read with Claude to watch AAVS plan, choose and decide.</span></div>
</div>`;
  const c = d.compare, ov = d.overruled;
  const tile = (n, t, sub) => `<div class="dec-t"><b>${n}</b><span>${t}</span>${sub ? `<em>${sub}</em>` : ""}</div>`;
  const statusChip = (st) => `<span class="badge s-${st}">${h(label(st))}</span>`;
  return `<details class="card dec" data-fold="decided" ${S.open.decided === false ? "" : "open"}>
    <summary><span class="dec-h"><b>${ic("bolt")} What AAVS decided on its own ${hlp("decided")}</b><span>The model planned, chose its tools and set their inputs. Code checked its work. People make the rulings.</span></span></summary>
    <div class="dec-tiles">
      ${tile(d.claims, "testable claims pulled out", c ? `a fixed script found ${c.rules_claims}` : "")}
      ${tile(`${d.chosen}<small> / ${d.possible}</small>`, "checks chosen", "only the ones that bear on each claim")}
      ${tile(d.skipped, "checks skipped", "each with a written reason")}
      ${tile(ov.dropped_citations + ov.downgraded_flags, "times the rules overruled it", `${ov.dropped_citations} citations · ${ov.downgraded_flags} flags`)}
    </div>
    ${ledgerBlock(d)}
    <div class="dec-cols">
      <div><div class="eyebrow">Inputs it set itself</div><ul class="dec-list">${d.params.slice(0, 6).map((x) => `<li><span class="mono">L${x.line ?? "?"}</span> ${h(x.text)}${x.cs ? `<div class="dec-cs">Czech query it wrote: “${h(x.cs)}”</div>` : ""}</li>`).join("")}</ul>
        ${d.params_total > 6 ? `<p class="hint">+ ${d.params_total - 6} more in the work log</p>` : ""}</div>
      <div><div class="eyebrow">Why it skipped checks (its own words)</div>${d.skip_reasons.slice(0, 2).map((x) => `<blockquote class="dec-q"><span class="mono">L${x.line ?? "?"}</span> “${h(x.why)}”</blockquote>`).join("") || `<p class="hint">No skip reasons recorded.</p>`}</div>
    </div>
    ${c ? `<div class="dec-vs"><div class="eyebrow">AAVS vs. a fixed script, same package</div>
      <table class="master dec-tbl"><thead><tr><th></th><th>Fixed script (rules only)</th><th>AAVS (Claude)</th></tr></thead><tbody>
        <tr><td>Claims</td><td>${c.rules_claims}, one per line</td><td><b>${d.claims}</b>, split into separately testable statements</td></tr>
        <tr><td>Checks</td><td>${c.rules_checks}, the same rule for every claim</td><td><b>${d.chosen}</b>, chosen claim by claim</td></tr>
        <tr><td>Flags</td><td>${c.rules_flags}</td><td><b>${c.ai_flags}</b></td></tr></tbody></table>
      ${c.splits.length ? `<div class="dec-sub">Where AAVS reasoned differently</div>${c.splits.slice(0, 3).map((x) => `<div class="dec-split"><span class="mono">${h(x.doc)} line ${x.line}</span> The script read it as one claim; AAVS split it into ${x.parts.length}:
          <ul>${x.parts.map((p) => `<li>${statusChip(p.status)} ${h(p.text)}</li>`).join("")}</ul></div>`).join("")}` : ""}
      ${c.diffs.map((x) => `<div class="dec-split"><span class="mono">${h(x.doc)} line ${x.line}</span> The script said ${x.rules.map(statusChip).join(" ")}; AAVS said ${x.ai.map(statusChip).join(" ")}
          ${x.ai_reason ? `<p class="dec-why">AAVS: “${h(x.ai_reason)}”</p>` : ""}</div>`).join("")}</div>` : ""}
  </details>`;
}

// ------------------------------------------------------------------ PROTOTYPE: provenance colour code (who wrote what)
const PROV = { filed: ["Filed", "written by the case officer or the asset"], record: ["Record", "data AAVS pulled from a source"],
  aavs: ["AAVS", "written by the AI"], rule: ["Rule", "checked by code"], you: ["You", "a person's ruling"] };
const pv = (k, txt) => `<span class="pv pv-${k}" title="${h(PROV[k][0] + ": " + PROV[k][1])}">${h(txt || PROV[k][0])}</span>`;
const REC_SHORT = { location_records: "phone", ci_surveillance: "CI log", prior_reporting: "earlier report", cross_source: "other source", open_source: "press", transit_records: "transit tap", imagery: "image" };
const CHECK_SHORT = { location_records: "Phone records", ci_surveillance: "CI logs", prior_reporting: "Earlier reports", cross_source: "Other sources", open_source: "Press", transit_records: "Transit card", imagery: "Imagery" };
function provLegend() {
  return `<div class="pv-legend" aria-label="Colour key: hover a tag for what it means"><span class="pv-l">Who wrote what ${hlp("legend")}</span>${["filed", "record", "aavs", "rule", "you"].map((k) => pv(k)).join("")}<span class="pv-hint">hover a tag</span></div>`;
}

// ------------------------------------------------------------------ PROTOTYPE: make the AI run a visible moment
const SRC_ORDER = ["location_records", "transit_records", "ci_surveillance", "imagery", "prior_reporting", "cross_source", "open_source"];
const SRC_NAME = { location_records: "Phone records", ci_surveillance: "Countersurveillance logs", prior_reporting: "Asset's earlier reports",
  cross_source: "Other sources' reports", open_source: "Press archive", transit_records: "Transit card taps", imagery: "Station imagery" };
const MS_STEPS = [["Read", "Pulls every testable claim out of the cable and FIRs"], ["Plan", "Decides which sources can test each claim, and why"],
  ["Query", "Searches up to seven sources with inputs it sets itself"], ["Weigh", "Compares what came back with what the asset said"],
  ["Report", "Flags conflicts with reasons and other explanations, for you to rule on"]];
function runPanel() {
  return `<div class="card mission"><div class="ms-h"><span class="pv pv-aavs">AAVS</span><div><b>Run AAVS on this package ${hlp("run")}</b>
      <span>The AI reads, plans, queries the Station's records and reports back. About 3 minutes with Claude. Every query is logged; nothing is called clean without a record.</span></div></div>
    <ol class="ms-steps">${MS_STEPS.map(([t, d], i) => `<li><span class="ms-n">${i + 1}</span><b>${t}</b><span>${d}</span></li>`).join("")}</ol>
    <div class="ms-srcs">${SRC_ORDER.map((k) => `<span class="ms-src">${ic(k)}${h(SRC_NAME[k])}</span>`).join("")}</div>
    <div class="ms-act"><label class="hint" for="modeSel">Engine</label>${modeSelect()}<button class="btn primary lg" data-act="run">${ic("play")} Run AAVS</button></div></div>`;
}
function missionLive(st, tr) {
  const phase = !st.claims ? 0 : !st.checks ? 1 : !st.findings ? 2 : 4;
  const steps = MS_STEPS.map(([t], i) => `<li class="${i < phase ? "done" : i === phase || (phase === 2 && i === 3) ? "now" : ""}"><span class="ms-n">${i < phase ? ic("check") : i + 1}</span><b>${t}</b></li>`).join("");
  const ev = tr?.events || [], checks = ev.filter((e) => e.kind === "check"), last = checks[checks.length - 1];
  const tiles = SRC_ORDER.map((k) => { const q = checks.filter((e) => e.check === k), n = q.reduce((a, e) => a + (e.n || 0), 0);
    return `<div class="ml-src ${q.length ? "on" : ""} ${last && last.check === k ? "hot" : ""}">${ic(k)}<b>${h(SRC_NAME[k])}</b><span>${q.length ? `${plural(q.length, "query", "queries")} · ${plural(n, "record")}` : "not queried yet"}</span></div>`; }).join("");
  const cl = ev.find((e) => e.kind === "claims");
  const claims = cl ? `<div class="ml-claims"><div class="eyebrow">${pv("aavs")} Claims AAVS pulled out · ${cl.items.length}</div><ul>${cl.items.slice(0, 8).map((x) => `<li><span class="mono">L${x.line}</span> ${h(x.text)}</li>`).join("")}${cl.items.length > 8 ? `<li class="faint">+ ${cl.items.length - 8} more</li>` : ""}</ul></div>` : "";
  return `<ol class="ms-steps live">${steps}</ol><div class="ml-grid">${tiles}</div>${claims}`;
}
function ledgerBlock(d) {
  const L = d.ledger; if (!L) return "";
  const used = SRC_ORDER.filter((k) => L.by_source[k]?.queries);
  return `<div class="ledger"><div class="eyebrow">${pv("record")} What AAVS pulled · ${plural(L.total_records, "record")} from ${plural(used.length, "source")} in ${plural(L.total_queries, "query", "queries")}</div>
    <div class="lg-src">${SRC_ORDER.map((k) => { const v = L.by_source[k] || { queries: 0, records: 0 };
      return `<div class="lg-t ${v.queries ? "" : "zero"}">${ic(k)}<b>${v.records}</b><span>${h(SRC_NAME[k])}</span><em>${v.queries ? plural(v.queries, "query", "queries") : "not needed"}</em></div>`; }).join("")}</div>
    <details class="lg-more"><summary>See every query AAVS made (${L.rows.length})</summary><div class="tblwrap"><table class="master"><thead><tr><th>Line</th><th>Source</th><th>Why AAVS ran it (its words)</th><th class="num">Returned</th></tr></thead>
      <tbody>${L.rows.map((r) => `<tr><td class="mono">L${r.line ?? "?"}</td><td>${h(SRC_NAME[r.check] || r.check)}</td><td>${h(r.why)}</td><td class="num">${r.n}${r.ids.length ? `<div class="mono faint">${h(r.ids.join(", "))}</div>` : ""}</td></tr>`).join("")}</tbody></table></div></details></div>`;
}

// ------------------------------------------------------------------ PROTOTYPE: Station operations (how the roles produce a result)
async function loadFlow() { try { S.flow = await api("/api/station-flow"); } catch (_) { S.flow = null; } }
const FLOW = [
  { k: "filed", t: "File", who: "Case Officer", d: "Meeting package filed: Ops Cable and intelligence reports", roles: ["case_officer"] },
  { k: "aavs", t: "AAVS reads", who: "AI", d: "Claims pulled out, sources queried, conflicts flagged", ai: true, roles: [] },
  { k: "read", t: "Rule", who: "Validation / CI Officer", d: "Every flag confirmed, dismissed or sent for more validation, with a reason", roles: ["validation_officer"] },
  { k: "ruled", t: "Release", who: "Validation / CI Officer", d: "Rulings released to the case officer and the CMO; the field answers", roles: ["validation_officer", "case_officer"] },
  { k: "second_review", t: "Second review", who: "Chief of Station", d: "Every dismissed flag checked by a second officer", roles: ["chief_of_station"] },
  { k: "settled", t: "Decide", who: "Chief of Station · CMO", d: "Next meeting authorized or held; reports disseminated or held", roles: ["chief_of_station", "cmo"] },
];
function flowRibbon() {
  const role = S.session.user.role;
  return `<div class="flow-rib nf">${FLOW.map((x) => `<span class="fr-s ${x.ai ? "ai" : ""} ${x.roles.includes(role) ? "me" : ""}">${h(x.t)}</span>`).join(`<i>${ic("right")}</i>`)}
    <button class="btn sm" data-view="flow">How the Station works ${ic("right")}</button></div>`;
}
function flowPage() {
  const F = S.flow, role = S.session.user.role;
  if (!F) return loading;
  const atStage = (k) => (F.packages || []).filter((p) => p.stage === k).length;
  const stageCount = (x) => F.view !== "station" ? "" : x.k === "aavs" ? `${(F.packages || []).filter((p) => p.stage !== "filed").length} read` : x.k === "filed" ? `${atStage("filed")} waiting on AAVS`
    : x.k === "read" ? `${atStage("read")} waiting on rulings` : x.k === "ruled" ? `${atStage("ruled")} waiting on release` : x.k === "second_review" ? `${atStage("second_review")} waiting` : `${atStage("settled")} settled`;
  const pipe = `<ol class="flow">${FLOW.map((x, i) => `<li class="fl-s ${x.ai ? "ai" : ""} ${x.roles.includes(role) ? "me" : ""}">
      <span class="fl-n">${i + 1}</span><b>${h(x.t)}</b><span class="fl-who">${x.ai ? pv("aavs", "AAVS · AI") : h(x.who)}</span><p>${h(x.d)}</p>
      ${stageCount(x) ? `<span class="fl-c">${h(stageCount(x))}</span>` : ""}${x.roles.includes(role) ? `<em class="fl-me">You</em>` : ""}</li>`).join("")}</ol>`;
  let outcomes = "", table = "";
  const card = (n, t, tone, sub) => `<div class="oc ${tone || ""}"><b>${n}</b><span>${h(t)}</span>${sub ? `<em>${sub}</em>` : ""}</div>`;
  if (F.view === "station") {
    const m = F.meetings || [], pk = F.packages || [];
    const sum = (k) => pk.reduce((a, p) => a + (p[k] || 0), 0);
    outcomes = card(m.filter((x) => !x.ready).length, "next meetings on HOLD", m.some((x) => !x.ready) ? "crit" : "", m.map((x) => `${h(assetShort(x.asset_id))} ${h(fmtDate(x.date))}: ${x.ready ? "ready" : "hold"}`).join(" · "))
      + card(F.reports.held, "intelligence reports held from dissemination", F.reports.held ? "warn" : "", `${F.reports.cleared} cleared`)
      + card(sum("flags"), "flags AAVS raised", "", `${sum("ruled")} ruled · ${sum("confirmed")} confirmed · ${sum("dismissed")} dismissed`)
      + card(sum("released"), "rulings released to the field", "", `${sum("awaiting_second_review")} awaiting second review`);
    const SN = { filed: "Waiting on AAVS", read: "Waiting on rulings", ruled: "Waiting on release", second_review: "Waiting on second review", settled: "Settled" };
    const order = ["filed", "read", "ruled", "second_review", "settled"];
    table = `<div class="card panel"><div class="panel-h"><b>Every meeting package, and where it stands</b><span class="hint">Click a package to open it</span></div><div class="tblwrap"><table class="master flow-t"><thead><tr><th>Package</th><th>Progress</th><th>Now</th><th class="num">Flags ruled</th></tr></thead><tbody>
      ${pk.slice().sort((a, b) => b.meeting_date.localeCompare(a.meeting_date)).map((p) => { const at = order.indexOf(p.stage);
        return `<tr ${can("view_packet") ? `data-pkg="${h(p.package_id)}" class="clickable"` : ""}><td>${assetBadge(p.asset_id, 20)} <b>${h(assetShort(p.asset_id))}</b> · ${h(fmtDate(p.meeting_date))}<div class="mono faint">${h(p.package_id)}</div></td>
          <td><span class="fl-dots">${order.map((o, i) => `<i class="${i < at || p.stage === "settled" ? "done" : i === at ? "now" : ""}"></i>`).join("")}</span></td>
          <td><span class="fl-now s-${p.stage}">${SN[p.stage]}</span></td><td class="num">${p.ruled} / ${p.flags}</td></tr>`; }).join("")}</tbody></table></div></div>`;
  } else if (F.view === "cmo") {
    const r = F.reports || [];
    outcomes = card(r.filter((x) => x.state !== "complete").length, "reports you are holding", "warn", "validation not finished") + card(r.filter((x) => x.state === "complete").length, "reports cleared to disseminate", "ok")
      + card(r.reduce((a, x) => a + x.released_to_you, 0), "rulings released to you");
    const SN = { not_read: "Waiting on AAVS", under_review: "Validation in progress", complete: "Cleared" };
    table = `<div class="card panel"><div class="panel-h"><b>Your reports, and where each stands</b></div><div class="tblwrap"><table class="master"><thead><tr><th>Report</th><th>Source</th><th>Status</th></tr></thead><tbody>
      ${r.map((x) => `<tr><td class="mono">${h(x.firs.join(", "))}</td><td>${h(assetShort(x.asset_id))} · ${h(fmtDate(x.meeting_date))}</td><td><span class="fl-now s-${x.state === "complete" ? "settled" : "read"}">${SN[x.state]}</span></td></tr>`).join("")}</tbody></table></div></div>`;
  } else {
    const ms = F.meetings || [], nx = ms.map((x) => x.next).filter((x) => x?.date).pop();
    outcomes = card(ms.length, "meetings you have filed") + card(ms.reduce((a, x) => a + x.released, 0), "rulings released to you", "", "the station's reasoning, not its records")
      + (nx ? card(fmtDate(nx.date), "your next meeting", "", h(nx.site || "")) : "");
    table = `<div class="card panel"><div class="panel-h"><b>Your meetings, and what came back</b></div><div class="tblwrap"><table class="master"><thead><tr><th>Meeting</th><th>Status</th></tr></thead><tbody>
      ${ms.slice().reverse().map((x) => `<tr><td>${h(assetShort(x.asset_id))} · ${h(fmtDate(x.meeting_date))}</td><td><span class="fl-now s-${x.released ? "settled" : "read"}">${x.released ? `${plural(x.released, "ruling")} released to you` : "With the station"}</span></td></tr>`).join("")}</tbody></table></div></div>`;
  }
  return `<div class="page"><div class="page-head"><div><span class="eyebrow">Station operations</span><h1>How the Station works ${hlp("flow")}</h1>
      <p>Six steps turn a meeting into a decision. People file, rule and decide; AAVS does the reading and checking in between. Your part is marked.</p></div></div>
    ${pipe}
    <div class="eyebrow sec">What this has produced</div><div class="ocs">${outcomes}</div>
    ${table}
    <p class="hint">Counts come from the Station's own records. ${F.view === "field" ? "You see your own meetings and the rulings released to you, never the station's records." : F.view === "cmo" ? "You see whether validation is finished, never what was flagged." : ""}</p></div>`;
}

// ------------------------------------------------------------------ PROTOTYPE: AAVS assessment (determinations + next steps)
// The sentence that says what the records show, skipping a restatement of the asset's own words.
const firstSentence = (t) => {
  const ss = String(t || "").replace(/\s+/g, " ").match(/[^.!?]+(?:[.!?](?=\s|$)|$)/g) || [];
  const restates = /^\s*((the )?(asset|source)( now)? (says|said|stated|reported|named|claims|attributes|describes)\b|(the )?(current |this )?(report|cable|fir|claim|document)s? (says|said|states|stated|reports|claims)\b)/i;
  return (ss.find((x) => !restates.test(x) && x.trim().length > 25) || ss[0] || "").trim();
};
function assessmentPanel(r) {
  const its = items(), byStatus = (st) => its.filter((i) => i.finding?.status === st);
  const disc = byStatus("DISCREPANCY"), match = byStatus("SIGNIFICANT_MATCH"), unc = its.filter((i) => ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(i.finding?.status)), corr = byStatus("CORROBORATED");
  const ai = isAI(r.mode), p = pkg() || {};
  const usedIn = (list, check) => list.filter((i) => (i.finding.evidence || []).some((e) => e.check === check) || (i.finding.checks_selected?.checks || []).some((c) => c.check === check));
  const bottom = `${ai ? "AAVS" : "The rules-only read"} found <b>${plural(disc.length, "conflict")}</b> between the asset's account and the Station's records${match.length ? `, <b>${plural(match.length, "match", "matches")} that raise${match.length === 1 ? "s" : ""} a concern</b>` : ""}, and could not verify <b>${plural(unc.length, "claim")}</b>${corr.length ? `; ${corr.length} ${corr.length === 1 ? "was" : "were"} supported by an outside record` : ""}. Nothing here rates the asset.`;
  const row = (it) => { const f = it.finding, d = lastRuling(it), imp = importance(it);
    return `<li><span class="badge s-${f.status}">${h(label(f.status))}</span><div><b>${h(shortClaim(it.claim.text))}</b><span>${h(firstSentence(f.summary) || "No record bears on this claim.")}</span>
        <span class="as-tags"><span class="imp imp-${imp.lvl}">${h(imp.why)}</span>${meter(strength(it))}</span></div>
      ${d ? `<span class="pill ${d.decision}">${h(rulingLabel(d.decision, f.status))}</span>` : ""}<button class="linkbtn as-open" data-claim="${h(it.claim.claim_id)}" data-goto="1">Review ${ic("right")}</button></li>`; };
  const byImp = (list) => list.slice().sort((a, b) => importance(b).lvl - importance(a).lvl);
  const group = (title, list, tone, open) => list.length ? `<details class="as-g t-${tone}" ${open ? "open" : ""}><summary><b>${h(title)}</b><span>${list.length}</span></summary><ul class="as-list">${byImp(list).map(row).join("")}</ul></details>` : "";
  // Next steps: fixed rules over AAVS's results, labelled as such.
  const steps = [], open = openFlags().length;
  const nm = (S.nextMeetings || []).find((m) => m.package_id === p.package_id);
  if (open) steps.push([`Rule on ${plural(open, "flag")} in Review, each with a written reason.`, `data-step="3"`, "Go to Review"]);
  if (nm && nm.date && (open || nm.awaiting_second_review || nm.returned_by_chief)) steps.push([`Hold the ${fmtDate(nm.date)} meeting until every flag is ruled and any dismissal is countersigned by the Chief of Station.`, `data-view="home"`, "See the checklist"]);
  if (usedIn(disc, "ci_surveillance").length) steps.push(["Treat the next meeting as possibly watched: countersurveillance logged a possible tail. Consider extra coverage or a new site.", null]);
  if (usedIn(disc, "location_records").length) steps.push(["Ask the case officer to re-debrief the asset on phone handling: the phone records do not match their account.", `data-view="followups"`, "Message the case officer"]);
  if (usedIn(disc, "prior_reporting").length) steps.push(["Re-debrief the asset on their access: their account has changed from earlier reporting.", null]);
  if (usedIn(disc, "open_source").length) steps.push(["Before relying on the reporting, check whether it was already public: the press carried it first.", null]);
  if (usedIn([...disc, ...match], "cross_source").length) steps.push(["Check whether the sources share a sub-source before counting them as independent confirmation.", `data-view="network"`, "Open the network view"]);
  if (unc.length) steps.push([`${plural(unc.length, "claim")} could not be checked: task another source or ask the case officer for corroboration before disseminating.`, null]);
  if (!open && its.some(isFlag) && !its.some((i) => (lastRuling(i)?.release_to || []).length)) steps.push(["Release your rulings to the case officer and the CMO.", `data-step="4"`, "Go to Release"]);
  const qs = [...disc, ...match].flatMap((i) => (i.finding.uncertainties || []).slice(0, 1)).slice(0, 4);
  return `<div class="card assess"><div class="as-h"><span class="pv pv-aavs">AAVS</span><div><b>AAVS assessment ${hlp("assess")}</b><p>${bottom}</p></div></div>
    ${behaviorPanel(p.asset_id)}
    <div class="as-cols one">
      <div class="as-next"><div><div class="eyebrow">${pv("rule")} Recommended next steps</div>
        <ol class="as-steps">${steps.map(([t, act, lbl]) => `<li><span>${h(t)}</span>${act ? `<button class="btn sm" ${act}>${h(lbl)} ${ic("right")}</button>` : can("dispose") ? `<button class="btn sm" data-act="task" data-t="${h(t)}">${ic("chat")} Send as tasking</button>` : ""}</li>`).join("") || "<li><span>Nothing outstanding.</span></li>"}</ol>
        <p class="hint">Suggested by fixed rules from AAVS's findings. The decisions are yours.</p>
        </div>${qs.length ? `<div><div class="eyebrow">${pv("aavs")} Open questions AAVS raised</div><ul class="as-qs">${qs.map((q) => `<li>${h(q)}</li>`).join("")}</ul></div>` : ""}</div></div></div>`;
}

const REL_WHY = {
  case_officer: "Runs the asset and acts on the ruling: re-debriefs, changes tradecraft, answers you in Follow-ups.",
  cmo: "Decides whether the intelligence reports go out to customers; needs to know what is confirmed or doubtful first.",
  chief_of_station: "Oversight, and authorizes the next meeting. Sees dismissed discrepancies for a second review regardless.",
};
// ------------------------------------------------------------------ PROTOTYPE: unchecked claims lead somewhere; documents link to claims
const SRC_PHRASE = { location_records: "the phone records", ci_surveillance: "the countersurveillance logs", prior_reporting: "the asset's earlier reports",
  cross_source: "other sources' reporting", open_source: "the press archive", transit_records: "the transit card taps", imagery: "the Station's imagery" };
function uncheckedSection(it) {
  const f = it.finding || {}, cs = f.checks_selected || {}, why = cs.why && /\s/.test(cs.why) ? cs.why : "";
  if (f.status === "NEEDS_CLARIFICATION") return `<div class="section pvs pvs-record" id="sec-records"><div class="eyebrow">${pv("record")} What the records show</div>
    <div class="callout">${ic("info")}<span>Held for human clarification: the claim is too ambiguous to check as written. Ask the case officer what the asset meant.</span></div>
    <div class="unc-act"><button class="btn sm" data-act="askco" data-cid="${h(it.claim.claim_id)}">${ic("chat")} Ask the case officer</button></div></div>`;
  const checks = cs.checks || [], seen = new Set(), ev = (f.evidence || []).filter((e) => !seen.has(e.record_id) && seen.add(e.record_id));
  const searched = checks.length ? `AAVS searched ${[...new Set(checks.map((c) => SRC_PHRASE[c.check] || c.check))].join(" and ")}${ev.length ? `, looked at ${plural(ev.length, "record")},` : ""} and found nothing that bears on this claim.`
    : "None of the Station's sources can test this kind of claim, so AAVS had nothing to search.";
  return `<div class="section pvs pvs-record" id="sec-records"><div class="eyebrow">${pv("record")} What the records show</div>
    <div class="card unc-card"><b>No Station record settles this claim.</b>
      <p>${h(searched)} It is kept as <b>unchecked</b>: an open question, never treated as true or false. That is deliberate; a validation tool that guesses is worse than one that says it cannot tell.</p>
      ${why ? `<p class="unc-why">${pv("aavs")} <span>${h(why)}</span></p>` : ""}
      <div class="unc-act"><span class="hint">To close the gap:</span>
        <button class="btn sm" data-act="askco" data-cid="${h(it.claim.claim_id)}">${ic("chat")} Ask the case officer to corroborate</button>
        ${can("dispose") ? `<button class="btn sm" data-act="morevalid">Rule: more validation</button>` : ""}</div>
      ${ev.length ? `<details class="unc-recs"><summary>Records AAVS looked at that did not bear on it (${ev.length})</summary>${ev.map(evCard).join("")}</details>` : ""}</div></div>`;
}
function lineClaims(doc, line) {
  if (!S.run) return "";
  const cs = items().filter((i) => i.claim.doc_id === doc.doc_id && i.claim.line_no === line);
  if (!cs.length) return "";
  return `<div class="lc">${cs.map((i) => { const st = i.finding?.status || "UNCHECKED";
    return `<button class="lc-chip s-${st}" data-claim="${h(i.claim.claim_id)}" data-goto="1" title="${h(i.claim.text)}"><span class="sdot"></span>${h(label(st))} · ${h(shortClaim(i.claim.text))}</button>`; }).join("")}</div>`;
}

// ------------------------------------------------------------------ PROTOTYPE: simple Review view + Ask AAVS
try { history.scrollRestoration = "manual"; } catch (_) {}
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target?.id === "askq") { e.preventDefault(); document.querySelector('#sec-ask [data-act="ask"].btn')?.click(); } });
function viewToggle() {
  return `<div class="vt"><button class="btn sm vt-back" data-step="2">${ic("back")} All findings</button><span class="hint">View</span><button class="vt-b ${S.fullView ? "" : "on"}" data-act="fullview" data-v="0">Simple</button><button class="vt-b ${S.fullView ? "on" : ""}" data-act="fullview" data-v="1">All evidence</button></div>`;
}
function simpleFocus(it, o) {
  const c = it.claim, f = it.finding || {}, cs = f.checks_selected || {}, checks = cs.checks || [];
  const unc = ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(f.status), flag = isFlag(it);
  const facts = factsOf(it), w = weigh(it);
  const pro = facts.filter((x) => x.tone === "for"), alts = f.alternatives || [], opens = f.uncertainties || [];
  const acc = (key, title, sub, body, openDefault) => body ? `<details class="acc" data-acc="${key}" ${(S.acc || {})[key] ?? openDefault ? "open" : ""}><summary><b>${title}</b>${sub ? `<span>${sub}</span>` : ""}${ic("down")}</summary><div class="acc-b">${body}</div></details>` : "";
  const li = (x) => `<li>${h(x.text)}${x.ids.length ? ` <span class="fact-ids">${ic(x.check)}${x.ids.map((i) => `<code>${h(i)}</code>`).join("")}</span>` : ""}</li>`;
  const vis = keyVisual(it);
  return `<div class="ins simple">
    ${viewToggle()}
    ${o.allDone ? `<div class="callout good">${ic("check")}<span>Every flag in this read has a ruling.</span><button class="btn primary sm" data-step="4">Go to release ${ic("right")}</button></div>` : ""}
    <div class="ins-head"><span class="pos">${o.fi >= 0 ? `Flag ${o.fi + 1} of ${o.flags.length}` : `Claim ${o.idx + 1} of ${o.its.length}`}</span>
      <span class="nav2"><button class="btn ghost icon sm" data-act="prev" title="Previous (k)" ${o.idx <= 0 ? "disabled" : ""}>${ic("up")}</button>
        <button class="btn ghost icon sm" data-act="next" title="Next (j)" ${o.idx >= o.its.length - 1 ? "disabled" : ""}>${ic("down")}</button></span></div>
    ${flagStage(it, o)}
    <div class="accs">
      ${acc("vis", pingsOf(it).length ? "Where the phone actually was" : "The evidence at a glance", "map and timeline", vis.replace(/^<div class="sv-c sv-vis"><div class="sv-k">[\s\S]*?<\/div>/, "<div>"), true)}
      ${!unc && flag ? acc("for", "The case for the claim", pro.length ? plural(new Set(pro.flatMap((x) => x.ids)).size, "record") : "no record supports it",
        pro.length ? `<ul class="acc-l">${pro.map(li).join("")}</ul>` : `<p class="hint">No Station record supports this claim. See "How this could be wrong" for innocent explanations.</p>`, false) : ""}
      ${acc("wrong", "How this could be wrong", [alts.length && plural(alts.length, "innocent explanation"), opens.length && plural(opens.length, "open question")].filter(Boolean).join(" · "),
        alts.length || opens.length ? `<div class="why2col">${alts.length ? `<div><b class="t-ok">Innocent explanations to rule out</b><ul class="acc-l">${alts.map((a) => `<li>${h(a)}</li>`).join("")}</ul></div>` : ""}${opens.length ? `<div><b class="t-match">What would settle it</b><ul class="acc-l">${opens.map((a) => `<li>${h(a)}</li>`).join("")}</ul></div>` : ""}</div>` : "", false)}
      ${f.summary ? `<details class="acc" id="sec-reason" data-acc="reason" ${(S.acc || {}).reason ? "open" : ""}><summary><b>AAVS's full reasoning</b><span>its own words</span>${ic("down")}</summary><div class="acc-b"><p class="acc-p">${h(f.summary)}</p></div></details>` : ""}
      ${acc("how", "How AAVS checked this", plural(checks.length, "query", "queries"), checks.length ? analysisList(it) : `<p class="hint">No Station source can test this kind of claim, so AAVS ran no query.</p>`, false)}
      ${acc("sources", "How far to rely on these sources", "", relyNote(it).replace(/<\/?details[^>]*>|<summary>[\s\S]*?<\/summary>/g, ""), false)}
    </div>
    ${askBox(it)}
    <p class="sv-more"><button class="linkbtn" data-act="fullview" data-v="1">Analyst view of this claim: every record, citation and step ${ic("right")}</button></p>
    ${composer(it)}
    ${reviewFollowup(it)}
  </div>`;
}
// The staged area: the verdict in one line, how strong it is, and the reasons as bullets you can open.
// What kind of flag: already public (press/other source first), a real contradiction, or a worrying match.
function flagKind(it) {
  const f = it.finding || {}, sig = (f.checks_selected?.checks || []).flatMap((c) => c.signals || []).filter((s) => s.severity !== "info").map((s) => s.type);
  if (f.status === "DISCREPANCY" && sig.includes("published_before_report") && !sig.some((t) => /device_away|surveillance_observed|card_used_elsewhere|imagery_shows_no/.test(t))) return "public";
  return f.status === "SIGNIFICANT_MATCH" ? "concern" : "contra";
}
function flagStage(it, o) {
  const c = it.claim, f = it.finding || {}, st = strength(it), facts = factsOf(it), unc = ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(f.status);
  const tier = unc ? "" : ["", "WEAK", "MODERATE", "STRONG"][st.lvl] || "";
  const head = {
    DISCREPANCY: flagKind(it) === "public" ? [`${tier} FLAG`, "This was already public before the asset reported it", "disc"]
      : [`${tier} FLAG`, st.lvl >= 3 ? "The records clearly contradict this claim" : st.lvl === 2 ? "The records contradict this claim" : "One record contradicts this claim; an innocent explanation is plausible", "disc"],
    SIGNIFICANT_MATCH: [`${tier} FLAG`, "The records match the claim, but the match itself is a concern", "match"],
    CORROBORATED: ["SUPPORTED", "An outside record supports this claim", "ok"],
    UNCHECKED: ["CAN'T VERIFY", "No Station record can settle this claim", "unc"],
    NEEDS_CLARIFICATION: ["NEEDS CLARIFYING", "Too ambiguous to check as written: ask the case officer", "unc"],
  }[f.status] || ["", "", "unc"];
  const reasons = facts.filter((x) => (f.status === "CORROBORATED" ? x.tone === "for" : x.tone === "against" || x.tone === "concern"));
  const evById = Object.fromEntries((f.evidence || []).map((e) => [e.record_id, e]));
  const bullet = (x, i) => `<details class="rs" ${i === 0 && (S.acc || {}).r0 ? "open" : ""}><summary><span class="rs-dot"></span><span class="rs-t">${h(_short(x.text, 150))}</span>${x.ids.length ? `<span class="fact-ids">${ic(x.check)}${x.ids.slice(0, 3).map((i) => `<code>${h(i)}</code>`).join("")}</span>` : ""}${ic("down")}</summary>
      <div class="rs-b"><p>${h(x.text)}</p>${x.ids.map((id) => evById[id] ? evCard(evById[id]) : "").join("")}
        <button class="linkbtn" data-act="toreason">Read AAVS's detailed reasoning ${ic("down")}</button></div></details>`;
  const why = unc ? `<p class="stg-none">${h(f.status === "NEEDS_CLARIFICATION" ? "AAVS held this claim back because it is ambiguous." : `AAVS searched ${[...new Set((f.checks_selected?.checks || []).map((x) => SRC_PHRASE[x.check] || x.check))].join(" and ") || "no source"} and found nothing that bears on it. It stays an open question, never treated as true.`)}</p>
      <div class="unc-act"><button class="btn sm" data-act="askco" data-cid="${h(c.claim_id)}">${ic("chat")} Ask the case officer</button>${can("dispose") ? `<button class="btn sm" data-act="morevalid">Rule: can't tell yet</button>` : ""}</div>`
    : reasons.length ? `<div class="stg-k">Why AAVS ${f.status === "CORROBORATED" ? "considers it supported" : "flagged it"} · click a reason for the record</div><div class="stg-rs">${reasons.slice(0, 4).map(bullet).join("")}</div>`
    : `<p class="stg-none">${h(firstSentence(f.summary) || "")}</p>`;
  return `<div class="stage-c t-${head[2]}">
    <div class="stg-claim"><span class="stg-said">${pv("filed")} The asset said</span><b>“${h(c.text)}”</b>
      <button class="linkbtn" data-act="doc" data-doc="${h(c.doc_id)}" data-line="${c.line_no}">${h(o.doc?.doc_type === "OPS_CABLE" ? "Ops cable" : "FIR")} line ${c.line_no}</button></div>
    <div class="stg-verdict"><span class="stg-tag">${h(head[0])}</span><h2>${h(head[1])}</h2>
      ${unc ? "" : `<div class="stg-meter">${meter(st, false)}<span>${h(st.why)}</span>${hlp("strength")}</div>`}
      <span class="imp imp-${importance(it).lvl}">${h(importance(it).why)}</span></div>
    ${why}</div>`;
}
function analysisList(it) {
  const checks = it.finding?.checks_selected?.checks || [], sevCls = { discrepancy: "disc", match: "match", support: "ok", info: "unc" };
  return `${it.finding?.checks_selected?.why ? `<div class="an-plan">${pv("aavs")} <span><b>AAVS's plan:</b> ${h(it.finding.checks_selected.why)}</span></div>` : ""}
    <ol class="an-steps">${checks.map((c, i) => `<li><span class="an-n">${i + 1}</span><div><div class="an-t">${ic(c.check)} <b>${h(SRC_NAME[c.check] || c.check)}</b> <span class="faint">· ${c.status === "ok" ? plural(c.records_returned || 0, "record") + " returned" : h(String(c.status).replace("_", " "))}</span></div>
      <div class="an-why">${pv("aavs")} <span>${h(c.reason || "")}</span></div>
      ${(c.signals || []).length ? `<div class="an-sig"><span>${pv("rule")} What the tool computed (code, not AI)</span>${c.signals.map((sg) => `<p class="t-${sevCls[sg.severity] || "unc"}">${h(sg.text)}</p>`).join("")}</div>` : ""}</div></li>`).join("")}</ol>`;
}
async function loadAsks(runId) {
  if (!can("view_packet")) return;
  try { const rows = await api(`/api/runs/${runId}/asks`); S.asks = {}; rows.forEach((r) => (S.asks[r.claim_id] ||= []).push(r)); } catch (_) { S.asks = {}; }
}
function askSuggestions(f, it, hist) {
  const asked = new Set((hist || []).map((a) => a.question.toLowerCase()));
  const last = hist && hist.length ? String(hist[hist.length - 1].answer || "") : "";
  const nx = last.match(/Next:\s*(.+)\s*$/i);
  if (nx) { const qs = nx[1].split("|").map((x) => x.trim().replace(/^["“]|["”]$/g, "")).filter((x) => x && !asked.has(x.toLowerCase())); if (qs.length) return qs.slice(0, 3); }
  const t = String(it?.claim?.text || "").toLowerCase(), out = [];
  if (/tram|metro|bus\b/.test(t)) out.push("Do the transit card records show this ride?");
  if (/phone|mobile/.test(t)) out.push("Where else was the phone that evening?");
  if (/surveillance|followed/.test(t)) out.push("What did countersurveillance see, and when?");
  if (/promot|deputy|sign for|access|cable|security meeting/.test(t)) out.push("What did the asset say earlier about their position?");
  if (/archive|consulate|reception|vehicle|photograph|loading/.test(t)) out.push("Does Station imagery show this happening?");
  if (/expel|diplomat|ambassador|staff|recall|closure|close/.test(t)) out.push("When did the press first report this?");
  if (/wife|family|son|flight|holiday|new year/.test(t)) out.push("What has the asset said before about their family's plans?");
  const base = askSuggestionsBase(f);
  return [...out, ...base].filter((q) => !asked.has(q.toLowerCase())).slice(0, 3);
}
function askSuggestionsBase(f) {
  if (["UNCHECKED", "NEEDS_CLARIFICATION"].includes(f.status)) return ["What record would settle this?", "Is there anything in the asset's earlier reporting about this?", "Is there any record of this in the press?"];
  if (f.status === "DISCREPANCY" || f.status === "SIGNIFICANT_MATCH") return ["What exactly conflicts, and how strong is it?", "Could the records have an innocent explanation?", "Where else was the phone that evening?"];
  return ["How solid is the support for this?", "Which record supports it?"];
}
function askBox(it) {
  if (!can("view_packet") || S.session.ai_reads === false) return "";
  const cid = it.claim.claim_id, hist = (S.asks || {})[cid] || [], busy = S.asking === cid;
  const ans = (a) => { const t = String(a.answer || "").replace(/\n?\s*Next:.*$/is, "").trim(), i = t.lastIndexOf("Records:"); const body = i >= 0 ? t.slice(0, i).trim() : t, rec = i >= 0 ? t.slice(i + 8).trim() : "";
    return `<div class="ask-x"><div class="ask-q"><span class="pv pv-you">You</span> ${h(a.question)}</div>
      <div class="ask-a"><span class="pv pv-aavs">AAVS</span><div><p>${h(body).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/^#+\s*/gm, "")}</p>
        ${a.checks.length ? `<p class="ask-c">${pv("record")} Ran ${a.checks.map((c) => `${h(SRC_NAME[c.check] || c.check)} (${plural(c.records, "record")})`).join(", ")}</p>` : ""}
        ${rec && rec.toLowerCase() !== "none" ? `<p class="ask-c mono">Records: ${h(rec)}</p>` : ""}</div></div></div>`; };
  return `<div class="section ask" id="sec-ask"><div class="eyebrow">${pv("aavs")} Ask AAVS about this claim ${hlp("ask")}</div>
    <div class="card ask-card">${hist.map(ans).join("")}
      ${busy ? `<div class="ask-busy"><span class="spin"></span> AAVS is checking the Station's records… this can take up to a minute.</div>` : `
      <div class="ask-sugg">${askSuggestions(it.finding || {}, it, hist).map((q) => `<button class="nf-chip" data-act="ask" data-cid="${h(cid)}" data-q="${h(q)}">${h(q)}</button>`).join("")}</div>
      <div class="ask-row"><input id="askq" class="ask-in" maxlength="500" placeholder="Ask anything about this claim, e.g. is there any record of the tram ride?">
        <button class="btn primary sm" data-act="ask" data-cid="${h(cid)}">Ask</button></div>`}
      <p class="hint">AAVS can only search the Station's seven sources, read-only. It says so when the Station does not hold a record. Every question and answer is logged.</p></div></div>`;
}

// ------------------------------------------------------------------ PROTOTYPE: weight of evidence, how far to rely on each source, behaviour over time
// Evidence strength is about the RECORDS behind one claim, never about the asset (Guardrail 1, ICD 203 confidence).
const OUTSIDE = ["location_records", "ci_surveillance", "cross_source", "open_source", "transit_records", "imagery"];
const SOURCE_RELY = {
  ci_surveillance: ["High", "The Station's own team saw it. Direct, but covers only the minutes they were watching."],
  location_records: ["High for the phone", "Shows where the phone was, not who carried it. A phone left at home proves nothing about the route."],
  cross_source: ["Depends on independence", "Another source agreeing counts only if it did not hear it from the same place. Near-identical wording is a warning."],
  open_source: ["Moderate", "Public and dated, so it shows who published first. Press can be planted, and absence of press proves nothing."],
  prior_reporting: ["Consistency only", "The asset's own earlier words. Tests whether the story changed, not whether it is true."],
  transit_records: ["High for the card", "Shows where and when the card was tapped, not who tapped it."],
  imagery: ["High for what is pictured", "Shows what was at a site at that moment. Says nothing about the times it was not imaged."],
};
function strength(it) {
  const f = it.finding || {}, seen = new Set(), all = (f.evidence || []).filter((e) => !seen.has(e.record_id) && seen.add(e.record_id));
  // Count only the records that back the verdict (contradicting ones for a flag, supporting ones for "supported").
  const want = f.status === "CORROBORATED" ? ["for"] : ["against", "concern"];
  const backing = new Set(factsOf(it).filter((x) => want.includes(x.tone)).flatMap((x) => x.ids));
  const ev = backing.size ? all.filter((e) => backing.has(e.record_id)) : all;
  if (f.status === "DISCREPANCY" && ev.length && ev.every((e) => e.check === "prior_reporting"))
    return { lvl: 2, t: "Moderate", why: `${plural(ev.length, "earlier statement")} by the asset contradict${ev.length === 1 ? "s" : ""} it: the account has changed.` };
  const types = [...new Set(ev.map((e) => e.check))], out = types.filter((t) => OUTSIDE.includes(t)), n = ev.length;
  if (["UNCHECKED", "NEEDS_CLARIFICATION"].includes(f.status) || !n) return { lvl: 0, t: "No evidence", why: "No record settles this claim." };
  const desc = `${plural(n, "record")} from ${plural(types.length, "source")}${out.length < types.length ? " (one is the asset's own earlier reporting)" : ""}`;
  if (out.length >= 2 && f.status === "CORROBORATED") return { lvl: 3, t: "Strong", verified: true, why: `${desc}; ${out.length} independent outside sources confirm it.` };
  if (out.length >= 2) return { lvl: 3, t: "Strong", why: `${desc}; ${out.length} independent outside sources point the same way.` };
  if (out.length === 1 && (out[0] === "ci_surveillance" || ev.filter((e) => e.check === out[0]).length >= 2)) return { lvl: 2, t: "Moderate", why: `${desc}; one outside source, with direct or repeated records.` };
  if (out.length === 1) return { lvl: 1, t: "Limited", why: `${desc}; a single outside record.` };
  return { lvl: 1, t: "Limited", why: `${desc}; only the asset's own earlier words, which test consistency, not truth.` };
}
function meter(st, wide) {
  return `<span class="meter m-${st.lvl} ${st.verified ? "mv" : ""}" title="${h(st.why)}"><span class="mb">${[1, 2, 3].map((i) => `<i class="${i <= st.lvl ? "on" : ""}"></i>`).join("")}</span><b>${h(st.verified ? "Fully verified" : st.t)}</b>${wide ? `<em>${h(st.why)}</em>` : ""}</span>`;
}
// Why a claim matters to the Station, so the important ones rise to the top.
function importance(it) {
  const c = it.claim, f = it.finding || {}, doc = S.run.documents[c.doc_id], cable = doc?.doc_type === "OPS_CABLE";
  const used = new Set([...(f.evidence || []).map((e) => e.check), ...((f.checks_selected?.checks) || []).map((x) => x.check)]);
  const t = c.text.toLowerCase();
  if (cable && (used.has("ci_surveillance") || /surveillance|phone|followed|tail/.test(t))) return { lvl: 3, why: "Meeting safety" };
  if (!cable && c.claim_type === "informational") return { lvl: 3, why: "Goes to customers" };
  if (/access|deputy|promot|sign for|cable log|ambassador's .*meeting|secure communications|registry files/.test(t)) return { lvl: 2, why: "Asset's access" };
  if (/wife|husband|family|son|daughter|flight|holiday|new year|parents/.test(t)) return { lvl: 1, why: "Personal or family" };
  if (cable && c.claim_type === "behavioral") return { lvl: 1, why: "Route detail" };
  return { lvl: 1, why: cable ? "Personal or opinion" : "Background" };
}
function relyNote(it) {
  const f = it.finding || {}, used = [...new Set([...(f.evidence || []).map((e) => e.check), ...((f.checks_selected?.checks) || []).map((x) => x.check)])].filter((k) => SOURCE_RELY[k]);
  if (!used.length) return "";
  return `<details class="rely"><summary>How far to rely on these sources</summary><ul>${used.map((k) => `<li><b>${h(SRC_NAME[k])}: ${h(SOURCE_RELY[k][0])}.</b> ${h(SOURCE_RELY[k][1])}</li>`).join("")}</ul></details>`;
}
// Unverifiable claims, sorted by what kind of gap they are.
function uncTriage(unc) {
  if (!unc.length) return "";
  const kind = (it) => { const cable = S.run.documents[it.claim.doc_id]?.doc_type === "OPS_CABLE";
    return !cable ? "intel" : it.claim.claim_type === "behavioral" ? "move" : "personal"; };
  const g = { intel: [], move: [], personal: [] }; unc.forEach((i) => g[kind(i)].push(i));
  const byLine = (list) => { const m = {}; list.forEach((i) => (m[i.claim.doc_id + ":" + i.claim.line_no] ||= []).push(i)); return Object.values(m); };
  const rowsOf = (list) => byLine(list).map((grp) => { const i = grp[0];
    return `<li class="ut-row"><span class="mono">L${i.claim.line_no}</span><div><b>${h(grp.length > 1 ? `${shortClaim(i.claim.text)} (+${grp.length - 1} more step${grp.length > 2 ? "s" : ""} on this line)` : shortClaim(i.claim.text))}</b></div>
      <button class="linkbtn as-open" data-claim="${h(i.claim.claim_id)}" data-goto="1">Review ${ic("right")}</button></li>`; }).join("");
  const sect = (k, title, why, act) => g[k].length ? `<details class="as-g t-unc ut-${k}" ${k === "intel" ? "open" : ""}><summary><b>${h(title)}</b><span>${g[k].length}</span></summary>
      <p class="ut-why">${why}</p><ul class="as-list">${rowsOf(g[k])}</ul>${act || ""}</details>` : "";
  return `<div class="ut"><div class="ut-h">Could not verify <span>${unc.length}</span> ${hlp("unverified")}</div>
    ${sect("intel", "Intelligence to corroborate before it goes out", "No other source or press report covers these yet. The CMO should hold them until something corroborates them.",
      `<div class="unc-act"><button class="btn sm" data-act="askco-bulk" data-cids="${h(g.intel.map((i) => i.claim.claim_id).join(","))}">${ic("chat")} Ask the case officer about all ${g.intel.length}</button></div>`)}
    ${sect("move", "Movement details with no coverage", "Expected: the asset leaves the phone at home by design and countersurveillance covered only part of the route, so these steps cannot be tracked. Worth noting as a coverage gap, not a red flag.", "")}
    ${sect("personal", "Personal details or the asset's own opinions", "Only the asset knows. Weigh them with judgement and ask the case officer if one matters.", "")}</div>`;
}
async function loadObs(assetId) {
  if (!assetId || !["validation_officer", "chief_of_station", "case_officer"].includes(S.session.user.role)) return;
  try { (S.obs ||= {})[assetId] = await api(`/api/assets/${assetId}/observations`); } catch (_) {}
}
const THEME_LABEL = { money: "Money", resettlement: "Resettlement", stress: "Stress", "unprompted interest": "Unprompted interest", settled: "Settled" };
function behaviorPanel(assetId) {
  const o = (S.obs || {})[assetId];
  if (!o || !o.notes.length) return "";
  const rec = Object.entries(o.recurring);
  return `<details class="behav" open><summary><b>${pv("filed")} Behavior over time ${hlp("behavior")}</b><span>The case officer's own notes across ${plural(new Set(o.notes.map((n) => n.meeting_date)).size, "meeting")}. A pattern to weigh, not a score.</span></summary>
    ${rec.length ? `<p class="bh-rec">${ic("alert")} <span>Recurring: ${rec.map(([k, d]) => `<b>${h(THEME_LABEL[k] || k)}</b> (${d.map((x) => fmtDate(x)).join(", ")})`).join(" · ")}</span></p>` : ""}
    <ol class="bh-list">${o.notes.map((n) => `<li><span class="mono">${h(fmtDate(n.meeting_date))}</span><span>${h(n.text)}</span><span class="bh-t">${n.themes.map((t) => `<em class="th th-${t.replace(/\s/g, "-")}">${h(THEME_LABEL[t] || t)}</em>`).join("")}</span></li>`).join("")}</ol></details>`;
}

// ------------------------------------------------------------------ PROTOTYPE: asset file on the source profile
function assetFileCard(b) {
  const f = b.file; if (!f) return "";
  const kv = [["Born", f.born], ["Family", f.family], ["Temperament", f.temperament], ["Recruitment", f.recruitment], ["Motivation", f.motivation], ["Payments", f.compensation],
    ["Access", f.access], ["Routine", f.routine], ["Devices", f.devices], ["Tradecraft", f.tradecraft], ["Meetings", f.meetings]].filter(([, v]) => v);
  return `<details class="card afile" open><summary><b>${ic("file")} Asset file</b><span>${h(f.summary || "")}</span></summary>
    <div class="af-grid"><dl class="af-kv">${kv.map(([k, v]) => `<dt>${h(k)}</dt><dd>${h(v)}</dd>`).join("")}</dl>
      <div class="af-side">
        ${f.career ? `<div class="eyebrow">Career</div><ol class="af-tl">${f.career.map(([d, t]) => `<li><span class="mono">${h(d)}</span><span>${h(t)}</span></li>`).join("")}</ol>` : ""}
        ${f.testing ? `<div class="eyebrow">Past testing</div><ol class="af-tl">${f.testing.map(([d, t]) => `<li><span class="mono">${h(d)}</span><span>${h(t)}</span></li>`).join("")}</ol>` : ""}
        ${f.contacts ? `<div class="eyebrow">Known contacts</div><ul class="af-ul">${f.contacts.map((x) => `<li>${h(x)}</li>`).join("")}</ul>` : ""}
        ${f.watch_points ? `<div class="eyebrow af-watch">${ic("alert")} Station watch points</div><ul class="af-ul af-w">${f.watch_points.map((x) => `<li>${h(x)}</li>`).join("")}</ul>` : ""}
      </div></div>
    <p class="hint">Background the Station holds on this asset. Ask AAVS can cite it; it is not evidence about any one meeting.</p></details>`;
}

// A released ruling asks for the case officer's attention while it is new (released in the last 7 days).
function isNewRuling(fid) { const r = (S.released || []).find((x) => x.finding_id === fid); return !!r && Date.now() - scenarioShiftMs() - utcMs(r.decided_at) < 7 * DAY_MS; }
const opsShort = (t) => (String(t).match(/flag|review|repl|waiting|released|hold|report/i) || [String(t).split(" ")[0]])[0].replace(/^repl$/i, "replies").replace(/^flag$/i, "flags").replace(/^hold$/i, "on hold").replace(/^report$/i, "reports");
// ------------------------------------------------------------------ v2: the decisions the system feeds (Chief of Station, CMO)
const MEET_LABEL = { go: "Go", go_conditions: "Go with conditions", postpone: "Postpone", stand_down: "Stand down" };
const REP_LABEL = { disseminate: "Disseminate", disseminate_caveat: "Disseminate with a caveat", hold: "Hold" };
function meetingDecisionPanel() {
  const today = scenarioToday();
  const ms = (S.nextMeetings || []).filter((m) => m.date && m.date >= today);
  if (!ms.length) return "";
  const rows = ms.map((m) => {
    const hold = !m.read || m.open_flags || m.awaiting_second_review || m.returned_by_chief || incOf(m), d = m.decision;
    const where = (m.packages_open || []).map((x) => fmtDate(x).replace(/ 2026$/, "")).join(" and ");
    const why = !m.read ? "AAVS has not read the last package" : [incOf(m) && incWhy(m), m.open_flags && `${plural(m.open_flags, "flag")} not yet ruled${where ? ` (meetings of ${where})` : ""}`, (m.awaiting_second_review || m.returned_by_chief) && `${plural((m.awaiting_second_review || 0) + (m.returned_by_chief || 0), "dismissal")} awaiting your second review`].filter(Boolean).join(" · ");
    const when = `${fmtDate(m.date)}${m.site ? " · " + h(m.site) : ""}${m.time ? " " + h(m.time.slice(0, 2) + ":" + m.time.slice(2)) : ""}`;
    const b = (k, cls, dis, tip) => `<button class="btn sm ${cls}" data-act="cmd" data-kind="meeting" data-cpkg="${h(m.package_id)}" data-cdec="${k}" ${dis ? "disabled" : ""} title="${h(tip)}">${MEET_LABEL[k]}</button>`;
    return `<div class="md-row ${hold ? "md-hold" : "md-ready"}">
      <div class="pm-who">${assetBadge(m.asset_id, 34)}<div><b>${h(srcName(m.asset_id))}</b><span>${when}</span></div>${countdown(meetingAt(m), hold ? null : "ok")}</div>
      <div class="md-state"><span class="md-tag ${hold ? "t-disc" : "t-ok"}">${hold ? "HOLD" : "Validation complete"}</span><span>${hold ? h(why) : "Every flag ruled and every dismissal reviewed. The decision is yours."}</span>
        ${d ? `<span class="md-last">${ic("check")} Your decision: <b>${h(d.label)}</b>${d.note ? ` · “${h(d.note)}”` : ""} <span class="faint">${h(fmtDate(d.decided_at))}</span></span>` : ""}</div>
      <div class="md-act"><input id="cmdnote-${h(m.package_id)}" class="md-note" placeholder="Conditions or reason (e.g. new site, extra countersurveillance)">
        <div class="md-btns">${b("go", "primary", hold, hold ? "Not while validation is open (PRD 3.1)" : "Authorize the meeting as planned")}${b("go_conditions", "", hold, hold ? "Not while validation is open (PRD 3.1)" : "Authorize with conditions you write")}${b("postpone", "", false, "Delay until validation is finished")}${b("stand_down", "danger", false, "Cancel the meeting")}</div>
        ${hold ? `<span class="md-lock">${ic("lock")} Go unlocks when every flag is ruled and every dismissal has its second review.</span>` : ""}</div>
      ${validationTrack(m, hold)}</div>`;
  }).join("");
  return `<div class="card panel mdec"><div class="panel-h"><b>${ic("shield")} Your decision: the next meetings ${hlp("meetdec")}</b><span class="hint">Everything AAVS and the validation officer did leads here</span></div>${rows}</div>`;
}
// The asset's meetings in order: which are validated (with the rulings), which still have open flags, then the meeting to decide.
function validationTrack(m, hold) {
  const r = m.ruled || {}, open = new Set(m.packages_open || []), dates = [...new Set([...Object.keys(r), ...open])].sort();
  if (!dates.length) return "";
  const d2 = (x) => fmtDate(x).replace(/ 2026$/, "");
  const node = (x) => { const c = r[x] || {}, isOpen = open.has(x);
    const parts = [c.confirmed && `${c.confirmed} doesn't hold up`, c.further_validation && `${c.further_validation} can't tell yet`, c.dismissed && `${c.dismissed} holds up`].filter(Boolean);
    return `<li class="vk-n ${isOpen ? "open" : "done"}"><i>${isOpen ? "" : ic("check")}</i><b>${h(d2(x))}</b><span>${isOpen ? `Flags still open${parts.length ? ` · ruled so far: ${h(parts.join(" · "))}` : ""}` : h(parts.join(" · ") || "Validated")}</span></li>`; };
  return `<div class="vk"><span class="vk-k">Validation of this asset's meetings</span><ol class="vk-l">${dates.map(node).join("")}
      <li class="vk-n vk-next ${hold ? "vk-hold" : "vk-ready"}"><i>${ic(hold ? "lock" : "right")}</i><b>${h(d2(m.date))}</b><span>Next meeting · ${hold ? "on hold" : "validation complete"}</span></li></ol></div>`;
}
// Chief of Station: the oversight that sits behind the decisions, each one click from its page.
function oversightStrip(title) {
  const pairs = (S.network?.pairs || []).filter((p) => p.count >= 2), audit = S.audit || [];
  const pulls = audit.filter((x) => x.action.startsWith("collection:")).length, denials = audit.filter((x) => x.outcome === "denied" || x.action.startsWith("denied")).length;
  const top = pairs.slice().sort((a, b) => b.count - a.count)[0];
  const t = (n, title, sub, attr, tone) => `<button class="ov-t ${tone || ""}" ${attr}><b>${n}</b><span class="ov-tt">${title}</span><span class="ov-s">${sub}</span><em>${ic("right")}</em></button>`;
  return `<div class="cos-over"><div class="eyebrow">${h(title || "Behind these decisions")}</div><div class="ov-g">
    ${t(top ? top.count : 0, top ? `stories reported by both ${top.sources.map((x) => h(srcName(x))).join(" and ")}` : "stories reported by two sources", "Shared stories, near-identical wording and the counterintelligence indicators", `data-view="network"`, top ? "warn" : "")}
    ${t(pulls, "location and transit pulls", "Each one logged as a collection act, with the claim and the reason", `data-view="audit"`)}
    ${t(denials, denials === 1 ? "refused request" : "refused requests", "Attempts outside a role or a compartment, all recorded", `data-view="audit"`, denials ? "warn" : "")}
    ${t(ic("lock"), "AAVS agent: read-only", "What it decides, what catches it, whose access it runs under", `data-ag="open"`, "ag")}</div></div>`;
}
// One line on what the validation officer ruled at the most recent meeting, so the decision visibly follows from it.
function rulingLine(m) {
  const r = m.ruled || {}, last = Object.keys(r).sort().pop(); if (!last) return "";
  const c = r[last], parts = [c.confirmed && `${c.confirmed} doesn't hold up`, c.further_validation && `${c.further_validation} can't tell yet`, c.dismissed && `${c.dismissed} holds up`].filter(Boolean);
  return parts.length ? `<span class="md-ruled">Validation officer's rulings on the ${h(fmtDate(last).replace(/ 2026$/, ""))} meeting: <b>${h(parts.join(" · "))}</b></span>` : "";
}
function reportDecision(d, tag, tone) {
  const dec = d.decision, done = d.state === "complete";
  const probs = (d.rulings?.confirmed || 0) + (d.rulings?.further_validation || 0);
  const b = (k, cls) => `<button class="btn sm ${probs ? (k === "disseminate_caveat" ? "primary" : "") : cls}" data-act="cmd" data-kind="report" data-cpkg="${h(d.package_id)}" data-cdec="${k}" ${k !== "hold" && !done ? "disabled title=\"Not until validation is complete\"" : ""}>${REP_LABEL[k]}</button>`;
  return `<div class="rd"><span class="hold t-${tone}">${tag}</span>
    ${dec ? `<span class="md-last">${ic("check")} <b>${h(dec.label)}</b>${dec.note ? `<em class="md-q">“${h(dec.note)}”</em>` : ""}</span>` : `<input id="cmdnote-${h(d.package_id)}" class="md-note sm" placeholder="Caveat for customers (optional)">
    <span class="md-btns">${b("disseminate", "primary")}${b("disseminate_caveat", "")}${b("hold", "")}</span>`}</div>`;
}
// ------------------------------------------------------------------ v12: decision desks (Chief of Station: the next meeting; CMO: the report)
// One asset or report at a time: what validation found on the left, the decision on the right, and what happens next once it is made.
const dkName = (a) => BRIEF_ASSETS[a]?.name || srcName(a);
const d2s = (x) => fmtDate(x).replace(/ 2026$/, "");
const firstSent = (t) => { const m = String(t || "").match(/^(.{20,260}?[.!?])(\s|$)/); return m ? m[1] : String(t || "").slice(0, 240); };
function deskRulings(rs, max = 4) {
  if (!rs.length) return "";
  const order = { confirmed: 0, further_validation: 1, dismissed: 2 }, sorted = rs.slice().sort((a, b) => (order[a.decision] ?? 9) - (order[b.decision] ?? 9));
  const li = (r) => `<li class="dk-r d-${r.decision}"><span class="pill ${r.decision}">${h(rulingLabel(r.decision, r.status))}</span><div><b>“${h(r.claim_text)}”</b><p><em class="pk-rl">Reason</em>${h(firstSent(r.rationale))}</p></div></li>`;
  return `<ul class="dk-rl">${sorted.slice(0, max).map(li).join("")}</ul>${sorted.length > max ? `<details class="dk-more"><summary>${plural(sorted.length - max, "more ruling")}</summary><ul class="dk-rl">${sorted.slice(max).map(li).join("")}</ul></details>` : ""}`;
}
function deskCounts(rs) {
  const c = {}; rs.forEach((r) => (c[r.decision] = (c[r.decision] || 0) + 1));
  return [["confirmed", "doesn't hold up"], ["further_validation", "can't tell yet"], ["dismissed", "holds up"]].filter(([k]) => c[k]).map(([k, t]) => `<span class="dk-c d-${k}"><b>${c[k]}</b>${t}</span>`).join("");
}
function deskStages(stages) {
  return `<ol class="dk-stg">${stages.map(([t, sub, st]) => `<li class="${st}"><i>${st === "done" ? ic("check") : st === "now" ? ic("right") : ""}</i><div><b>${t}</b><span>${sub}</span></div></li>`).join("")}</ol>`;
}
function deskOptions(opts, sel, act, attrs) {
  return `<div class="dk-opts" role="radiogroup">${opts.map((o) => `<button class="dk-o ${sel === o.k ? "on" : ""} ${o.lock ? "locked" : ""}" role="radio" aria-checked="${sel === o.k}" data-act="${act}" data-k="${o.k}" ${attrs} ${o.lock ? "disabled" : ""}>
      <span class="dk-radio"></span><span class="dk-ot"><b>${h(o.t)}${o.sug ? `<em class="dk-sug">Suggested</em>` : ""}</b><span>${o.lock ? `${ic("lock")} ${h(o.lock)}` : h(o.d)}</span></span></button>`).join("")}</div>`;
}
// --- Chief of Station
function cosSuggest(m, rs, hold, why) {
  const bad = rs.filter((r) => r.decision === "confirmed").length;
  if (hold) return ["postpone", `Postpone the ${d2s(m.date)} meeting: ${why}. Re-plan it once validation is complete${bad ? ` and the case officer has re-debriefed the asset on the ${bad} claims that don't hold up` : ""}.`];
  if (bad >= 2) return ["go_conditions", `Meet with extra countersurveillance on the route. Before any new tasking, the case officer re-debriefs the asset on the ${bad} claims that don't hold up.`];
  return ["go", "Validation is complete and the asset's account holds up against the Station's records."];
}
function chiefDesk() {
  const today = scenarioToday();
  const ms = (S.nextMeetings || []).filter((m) => m.date && m.date >= today).sort((a, b) => String(b.from_meeting).localeCompare(String(a.from_meeting)));
  if (!ms.length) return `<div class="card dk"><p class="hint">No meetings are scheduled.</p></div>`;
  const m = ms.find((x) => x.asset_id === S.cosAid) || ms[0];
  const tabs = ms.length > 1 ? `<div class="dk-tabs">${ms.map((x) => { const hx = !x.read || x.open_flags || x.awaiting_second_review || x.returned_by_chief || incOf(x);
      return `<button class="dk-tab ${x === m ? "on" : ""}" data-act="cosaid" data-aid="${h(x.asset_id)}">${portrait(x.asset_id, 30)}<span><b>${h(dkName(x.asset_id))}</b><em>${x.decision ? `Decided: ${h(x.decision.label)}` : hx ? "On hold" : "Ready to decide"} · meets ${h(d2s(x.date))}</em></span></button>`; }).join("")}</div>` : "";
  const hold = !m.read || m.open_flags || m.awaiting_second_review || m.returned_by_chief || incOf(m);
  const where = (m.packages_open || []).map(d2s).join(" and ");
  const why = !m.read ? "AAVS has not read the last meeting's packet yet" : [incOf(m) && incWhy(m), m.open_flags && `${plural(m.open_flags, "flag")} still to be ruled${where ? ` on the ${where} meeting${(m.packages_open || []).length > 1 ? "s" : ""}` : ""}`,
    (m.awaiting_second_review || m.returned_by_chief) && `${plural((m.awaiting_second_review || 0) + (m.returned_by_chief || 0), "dismissal")} awaiting your second review`].filter(Boolean).join(" and ");
  const rs = (S.released || []).filter((r) => r.package_id === m.package_id), lastOpen = (m.packages_open || []).includes(m.from_meeting);
  const [sk, stext] = cosSuggest(m, rs, hold, why), d = m.decision, changing = S.cosChange === m.package_id;
  const sel = (S.cosSel || {})[m.package_id];
  const when = `${fmtDate(m.date)}${m.site ? " · " + h(m.site) : ""}${m.time ? " · " + h(m.time.slice(0, 2) + ":" + m.time.slice(2)) : ""}`;
  const stages = deskStages([
    ["Validation", lastOpen ? `the ${d2s(m.from_meeting)} packet is being ruled on` : `${d2s(m.from_meeting)} rulings released${hold ? " · older flags open" : ""}`, lastOpen ? "now" : "done"],
    ["You: the next meeting", d ? `decided: ${d.label}` : `${d2s(m.date)} with ${dkName(m.asset_id)}`, d ? "done" : lastOpen ? "" : "now"],
    ["CMO: the report", `decides whether the ${d2s(m.from_meeting)} report goes out`, d ? "now" : ""]]);
  const left = `<section class="dk-l"><h4>What validation found <span>${h(d2s(m.from_meeting))} meeting · released to you</span></h4>
      ${rs.length ? `<div class="dk-cs">${deskCounts(rs)}</div>${deskRulings(rs)}` : `<p class="dk-empty">${ic("clock")} ${lastOpen ? "The validation officer is still ruling on this packet. Their rulings appear here when they send them." : "No rulings on this meeting were released to you."}</p>`}
</section>`;
  const gate = hold ? `<div class="dk-hold">${ic("lock")}<div><b>Why Go is locked</b><span>${h(why[0].toUpperCase() + why.slice(1))}. The Station's rule (PRD 3.1): no meeting goes ahead while any of the asset's reporting is unvalidated.</span></div></div>` : `<div class="dk-ok">${ic("check")}<div><b>Validation complete</b><span>Every flag on every meeting is ruled. The decision is yours.</span></div></div>`;
  let right;
  if (d && !changing) right = `<section class="dk-r-col"><h4>Your decision</h4>
      <div class="dk-done"><span class="dk-dl">${ic("check")} ${h(d.label)}</span>${d.note ? `<p>“${h(d.note)}”</p>` : ""}<span class="faint">${h(fmtDate(d.decided_at))} · logged in the audit trail</span></div>
      <div class="dk-next"><b>What happens next</b><span>The case officer sees your decision and plans the meeting accordingly. The report from the ${h(d2s(m.from_meeting))} meeting now goes to the CMO, who decides whether it reaches customers.</span>
        <button class="btn primary" data-act="switchto" data-u="u.cmo">Continue as the CMO ${ic("right")}</button></div>
      <button class="linkbtn" data-act="coschange" data-dpk="${h(m.package_id)}">Change this decision</button></section>`;
  else {
    const lk = hold ? "Locked until validation is complete" : "";
    const opts = [{ k: "go", t: "Go", d: `Meet as planned: ${d2s(m.date)}.`, lock: lk }, { k: "go_conditions", t: "Go with conditions", d: "Meet, with precautions you set: a new site, extra countersurveillance, a re-debrief.", lock: lk },
      { k: "postpone", t: "Postpone", d: "Delay the meeting until validation is finished or the concerns are answered." }, { k: "stand_down", t: "Stand down", d: "Stop meeting this asset for now." }].map((o) => ({ ...o, sug: o.k === sk }));
    right = `<section class="dk-r-col"><h4>Your decision <span>the ${h(d2s(m.date))} meeting</span></h4>
      ${gate}
      ${deskOptions(opts, sel, "cossel", `data-dpk="${h(m.package_id)}"`)}
      ${sel ? `<label class="dk-lbl" for="cmdnote-${h(m.package_id)}">${sel === "go" ? "Note (optional)" : "Your reason (the case officer sees it)"}</label>
        <textarea id="cmdnote-${h(m.package_id)}" class="dk-note" rows="4">${sel === sk ? h(stext) : ""}</textarea>
        <button class="btn primary lg" data-act="cmdask" data-kind="meeting" data-cpkg="${h(m.package_id)}" data-cdec="${sel}">Record decision: ${h(MEET_LABEL[sel])}</button>`
        : `<p class="dk-hint">Pick one. The suggestion follows the Station's rules and the rulings on the left; the decision is yours.</p>`}</section>`;
  }
  return `<div class="card dk"><div class="dk-h"><div><span class="dk-k">Your decision · the next meeting</span><h3>${h(dkName(m.asset_id))} · ${when}</h3></div>${countdown(meetingAt(m), hold ? null : "ok")}</div>
    ${tabs}${stages}<div class="dk-b">${left}${right}</div>${validationTrack(m, hold)}</div>`;
}
// --- CMO
function cmoSuggest(d, rs) {
  const bad = rs.filter((r) => r.decision === "confirmed").length, unsure = rs.filter((r) => r.decision === "further_validation").length;
  if (d.state !== "complete") return ["hold", "Hold until the validation officer has ruled on every flag in this meeting's reporting."];
  if (bad || unsure) return ["disseminate_caveat", `Source reliability under review: ${[bad && `${bad} claim${bad > 1 ? "s" : ""} from this meeting do${bad > 1 ? "" : "es"} not hold up against Station records`, unsure && `${unsure} could not yet be confirmed`].filter(Boolean).join(" and ")}. Treat this reporting as unconfirmed until it is corroborated.`];
  return ["disseminate", "Validated: the claims in this report hold up against the Station's records."];
}
function cmoDesk() {
  const ds = (S.dissem || []).slice().sort((a, b) => (!!a.decision - !!b.decision) || String(b.meeting_date).localeCompare(String(a.meeting_date)));
  if (!ds.length) return `<div class="card dk"><p class="hint">No reports yet.</p></div>`;
  const todo = ds.filter((x) => !x.decision), done = ds.filter((x) => x.decision);
  const d = ds.find((x) => x.package_id === S.cmoPkg) || todo.find((x) => x.state === "complete") || todo[0] || done[0];
  const lblS = { not_read: "not validated yet", under_review: "validation in progress", complete: "validated" };
  const tabs = `<div class="dk-tabs">${todo.map((x) => `<button class="dk-tab ${x === d ? "on" : ""}" data-act="cmopkg" data-dpk="${h(x.package_id)}">${assetBadge(x.asset_id, 28)}<span><b>${h(dkName(x.asset_id))} · ${h(d2s(x.meeting_date))}</b><em>${h(lblS[x.state])}</em></span></button>`).join("")}
    ${done.length ? `<button class="dk-tab ${done.includes(d) ? "on" : ""}" data-act="cmopkg" data-dpk="${h(done[0].package_id)}"><span><b>Decided · ${done.length}</b><em>earlier reports</em></span></button>` : ""}</div>`;
  const rs = (S.released || []).filter((r) => r.package_id === d.package_id), cos = (S.packages || []).find((p) => p.package_id === d.package_id)?.route?.meeting;
  const [sk, stext] = cmoSuggest(d, rs), dec = d.decision, changing = S.cmoChange === d.package_id, sel = (S.cmoSel || {})[d.package_id];
  const stages = deskStages([["Validation", d.state === "complete" ? "every flag ruled" : lblS[d.state], d.state === "complete" ? "done" : "now"],
    ["Chief of Station", cos ? `next meeting: ${cos.label}` : "decides the next meeting", cos ? "done" : ""],
    ["You: the report", dec ? `decided: ${dec.label}` : "disseminate, with a caveat, or hold", dec ? "done" : d.state === "complete" ? "now" : ""]]);
  const left = `<section class="dk-l"><h4>What the station ruled <span>${h(d.firs.join(", "))} · released to you</span></h4>
      ${rs.length ? `<div class="dk-cs">${deskCounts(rs)}</div>${deskRulings(rs)}` : `<p class="dk-empty">${ic("clock")} ${d.state === "complete" ? "No rulings on this report were released to you: nothing in it was flagged." : "The validation officer is still ruling. Nothing goes to customers before validation (PRD 3.1)."}</p>`}
      ${cos ? `<div class="dk-ok">${ic("shield")}<div><b>Chief of Station: ${h(cos.label)}</b><span>The decision on the next meeting with this asset.</span></div></div>` : ""}</section>`;
  let right;
  if (dec && !changing) right = `<section class="dk-r-col"><h4>Your decision</h4>
      <div class="dk-done"><span class="dk-dl">${ic("check")} ${h(dec.label)}</span>${dec.note ? `<p>“${h(dec.note)}”</p>` : ""}<span class="faint">${h(fmtDate(dec.decided_at))} · logged in the audit trail</span></div>
      <div class="dk-next fin"><b>The report's path is complete</b><span>Filed by the case officer, checked by AAVS, ruled on by the validation officer, the next meeting decided by the Chief, and the report decided by you. Every step is in the audit log.</span>
        <span class="dk-row"><button class="btn primary" data-act="finale" data-dpk="${h(d.package_id)}">${ic("play")} How it ended</button><button class="btn" data-act="switchto" data-u="u.cos" data-v="audit">${ic("checklist")} Audit trail (as the Chief)</button></span></div>
      <button class="linkbtn" data-act="cmochange" data-dpk="${h(d.package_id)}">Change this decision</button></section>`;
  else {
    const lk = d.state !== "complete" ? "Locked until validation is complete" : "";
    const opts = [{ k: "disseminate", t: "Disseminate", d: "Send the report to customers as written.", lock: lk }, { k: "disseminate_caveat", t: "Disseminate with a caveat", d: "Send it, with a note customers see about how far to trust it.", lock: lk },
      { k: "hold", t: "Hold", d: "Keep it back until the concerns are resolved." }].map((o) => ({ ...o, sug: o.k === sk }));
    right = `<section class="dk-r-col"><h4>Your decision <span>the ${h(d2s(d.meeting_date))} report</span></h4>
      ${deskOptions(opts, sel, "cmosel", `data-dpk="${h(d.package_id)}"`)}
      ${sel ? `<label class="dk-lbl" for="cmdnote-${h(d.package_id)}">${sel === "disseminate_caveat" ? "The caveat customers will see" : "Note (optional)"}</label>
        <textarea id="cmdnote-${h(d.package_id)}" class="dk-note" rows="4">${sel === sk ? h(stext) : ""}</textarea>
        <button class="btn primary lg" data-act="cmdask" data-kind="report" data-cpkg="${h(d.package_id)}" data-cdec="${sel}">${ic("file")} ${sel === "hold" ? "Review the report and hold it" : "Review the report and send"}</button>`
        : `<p class="dk-hint">Pick one. The suggestion follows the station's rulings on the left; the decision is yours.</p>`}</section>`;
  }
  return `<div class="card dk"><div class="dk-h"><div><span class="dk-k">Your decision · the intelligence report</span><h3>${h(dkName(d.asset_id))} · meeting ${h(fmtDate(d.meeting_date))}</h3></div></div>
    ${tabs}${stages}<div class="dk-b">${left}${right}</div></div>`;
}
// ------------------------------------------------------------------ v13: the close of the demo: the report goes out, then how the 17 Nov packet ended
function finaleModal(pkgId) {
  const d = (S.dissem || []).find((x) => x.package_id === pkgId); if (!d) return;
  const dec = d.decision?.decision || "hold", out = dec !== "hold", cos = (S.packages || []).find((p) => p.package_id === pkgId)?.route?.meeting;
  const rs = (S.released || []).filter((r) => r.package_id === pkgId), n = (k) => rs.filter((r) => r.decision === k).length;
  const name = dkName(d.asset_id), mdate = d2s(d.meeting_date);
  const ruled = [n("confirmed") && `${n("confirmed")} claim${n("confirmed") > 1 ? "s" : ""} didn't hold up`, n("further_validation") && `${n("further_validation")} couldn't be confirmed yet`, n("dismissed") && `${n("dismissed")} held up`].filter(Boolean).join(", ");
  const dest = [["Headquarters desk", "shield"], ["All-source analysts", "layers"], ["Policy customers", "flag"]];
  const steps = [["Case officer", `filed the ${mdate} ops cable and FIR`], ["AAVS", "checked every claim against the Station's records, read-only, in minutes"],
    ["Validation officer", ruled ? `ruled: ${ruled}` : "ruled on every flag"], ["Chief of Station", cos ? `next meeting: ${cos.label}` : "the next meeting is still to decide"], ["CMO", `the report: ${d.decision?.label || "Hold"}`]];
  const next = [cos && /postpone|stand/i.test(cos.decision) ? `The ${d2s(BRIEF_ASSETS[d.asset_id]?.at || "")} meeting with ${name} does not go ahead as planned. The case officer re-debriefs the asset on the claims that didn't hold up before any new tasking.`
      : cos ? `The next meeting goes ahead${cos.decision === "go_conditions" ? " with the Chief's conditions" : ""}, and the case officer raises the claims that didn't hold up.` : "",
    out ? `Customers receive the report${dec === "disseminate_caveat" ? " marked as unconfirmed, so no decision rests on it alone" : ""}.` : "The report stays at the Station until the concerns are resolved: nothing unvalidated reaches customers.",
    d.asset_id === "A-017" ? "Counterintelligence follows up the woman seen photographing the asset at Letná Park, and why TINDERBOX keeps repeating AMBERLINE's stories." : ""].filter(Boolean);
  overlay(`<div class="modal finale" role="dialog" aria-labelledby="fn-t"><button class="btn ghost icon fn-x" data-act="close">${ic("x")}</button>
    <div class="fn-anim ${out ? "out" : "held"}"><div class="fn-doc">${ic("file")}<b>${h(d.firs.join(", "))}</b><span>${h(name)} · meeting ${h(mdate)}</span><em class="fn-stamp">${out ? (dec === "disseminate_caveat" ? "Disseminated · with caveat" : "Disseminated") : "Held at Station"}</em></div>
      ${out ? `<div class="fn-dests">${dest.map(([t, icn], i) => `<div class="fn-d" style="--i:${i}"><i></i><span>${ic(icn)} ${t}</span></div>`).join("")}</div>` : ""}</div>
    <div class="fn-body"><span class="dk-k">How it ended · the ${h(mdate)} packet</span><h3 id="fn-t">${out ? "The report went out, flagged for what it is" : "The report was held back"}</h3>
      <ol class="fn-steps">${steps.map(([w, t], i) => `<li style="--i:${i}"><i>${ic("check")}</i><b>${w}</b><span>${h(t)}</span></li>`).join("")}</ol>
      <div class="fn-next"><b>What happens next <em>(scenario)</em></b><ul>${next.map((x) => `<li>${h(x)}</li>`).join("")}</ul></div>
      <p class="fn-why">${ic("info")} AAVS did the reading and the cross-checking; a named person made every decision, with a written reason, and every step is in the audit log.</p>
      <div class="fn-acts"><button class="btn primary" data-act="switchto" data-u="u.cos" data-v="audit">${ic("checklist")} Show the audit trail</button><button class="btn" data-act="restartdemo">${ic("refresh")} Restart the demo</button><button class="linkbtn" data-act="close">Close</button></div></div></div>`);
}
// ------------------------------------------------------------------ v14: confirm before anything leaves a desk, and a short "sent" animation after
function sentPop(title, sub) {
  document.querySelector(".sentpop")?.remove();
  document.body.insertAdjacentHTML("beforeend", `<div class="sentpop" role="status" aria-live="polite"><svg class="sp-c" viewBox="0 0 52 52"><circle cx="26" cy="26" r="23"/><path d="M15 27l7.5 7.5L37 19"/></svg><b>${h(title)}</b><span>${h(sub)}</span></div>`);
  setTimeout(() => document.querySelector(".sentpop")?.remove(), 2700);
}
function confirmBox(title, body, okAttrs, okLabel) {
  overlay(`<div class="modal small confirm" role="alertdialog" aria-labelledby="cf-t"><header><h3 id="cf-t">${title}</h3><button class="btn ghost icon" data-act="close">${ic("x")}</button></header>
    <div class="body cf-b">${body}<div class="cf-go"><button class="btn primary lg" ${okAttrs}>${okLabel}</button><button class="btn ghost" data-act="close">Cancel</button></div></div></div>`);
}
function relAskModal() {
  const its = items().filter(lastRuling).filter((it) => !lastRuling(it).release_to.length), n = (d) => its.filter((i) => lastRuling(i).decision === d).length;
  const settled = its.length - n("further_validation");
  confirmBox(`Send ${plural(its.length, "ruling")}?`, `<p>Once sent, the rulings leave your desk and the next people on the pathway act on them.</p>
    <ul class="cf-l">${settled ? `<li><b>${plural(settled, "ruling")}</b> to the case officer, the Chief of Station and the CMO${n("confirmed") ? ` (${n("confirmed")} doesn't hold up${n("dismissed") ? `, ${n("dismissed")} holds up` : ""})` : ""}</li>` : ""}
      ${n("further_validation") ? `<li><b>${n("further_validation")} can't tell yet</b> to the Chief and the CMO only: open questions don't go to the case officer</li>` : ""}</ul>
    <p class="hint">They see your ruling and your reason, never the Station's records. The release is written to the audit log.</p>`, `data-act="relgo"`, `${ic("send")} Yes, send them`);
}
function meetingConfirm(pkgId, dec) {
  const note = ($(`#cmdnote-${pkgId}`)?.value || "").trim();
  confirmBox(`Record “${h(MEET_LABEL[dec])}” for the next meeting?`, `<div class="cf-dec"><b>${h(MEET_LABEL[dec])}</b>${note ? `<p>“${h(note)}”</p>` : ""}</div>
    <ul class="cf-l"><li>The <b>case officer</b> sees it and plans, or cancels, the meeting.</li><li>The <b>CMO</b> sees it beside the report they decide next.</li></ul><p class="hint">Logged in the audit trail under your name. You can change it later; the change is logged too.</p>`,
    `data-act="cmd" data-kind="meeting" data-cpkg="${h(pkgId)}" data-cdec="${dec}"`, `${ic("send")} Yes, record and send`);
}
// The CMO reads the report as one page, with the station's rulings beside the lines they touch, before it goes anywhere.
async function reportPreview(pkgId, dec) {
  const note = ($(`#cmdnote-${pkgId}`)?.value || "").trim(), d = (S.dissem || []).find((x) => x.package_id === pkgId) || {};
  let docs; try { docs = await api(`/api/packages/${pkgId}/report`); } catch (e) { return toast(e.message, true); }
  const rs = (S.released || []).filter((r) => r.package_id === pkgId);
  const head = (t) => /^[A-Z][A-Z ]{2,}:\s/.test(t);
  const page = docs.map((doc) => { const L = doc.lines.filter((l) => l.text.trim());
    const meta = L.filter((l) => head(l.text)), body = L.filter((l) => !head(l.text));
    const at = (n) => rs.filter((r) => r.line_no === n && (!r.doc_ref || r.doc_ref === doc.doc_ref));
    return `<div class="rp-doc"><div class="rp-cls">SYNTHETIC // TRAINING USE ONLY</div>
      <dl class="rp-meta">${meta.filter((l) => !/^CLASSIFICATION/.test(l.text)).map((l) => { const [k, ...v] = l.text.split(":"); return `<dt>${h(k)}</dt><dd>${h(v.join(":").trim())}</dd>`; }).join("")}</dl>
      ${dec === "disseminate_caveat" && note ? `<div class="rp-cav"><b>CAVEAT</b> ${h(note)}</div>` : ""}
      <div class="rp-body">${body.map((l) => { const a = at(l.line_no);
        return `<p class="${a.length ? "marked " + a[0].decision : ""}"><span class="rp-ln">${l.line_no}</span><span>${h(l.text)}${a.map((r) => `<em class="rp-note"><span class="pill ${r.decision}">${h(rulingLabel(r.decision, r.status))}</span> ${h(firstSent(r.rationale))}</em>`).join("")}</span></p>`; }).join("")}</div></div>`; }).join("");
  const out = dec !== "hold";
  overlay(`<div class="modal report-pv" role="dialog" aria-labelledby="rp-t"><header><div><span class="dk-k">One-page review · before it goes ${out ? "to customers" : "anywhere"}</span><h3 id="rp-t">${h(docs.map((x) => x.doc_ref || x.filename).join(", "))}</h3></div><button class="btn ghost icon" data-act="close">${ic("x")}</button></header>
    <div class="body rp-b">${page}
      <p class="hint rp-key">${ic("info")} Marked lines carry the station's ruling and reason. ${out ? "Customers receive the report text" + (dec === "disseminate_caveat" ? " with your caveat on top" : "") + "; the rulings stay inside the Station." : "Held reports stay at the Station."}</p></div>
    <footer class="rp-f"><span><b>${h(REP_LABEL[dec])}</b>${out ? " · to Headquarters, analysts and policy customers" : " · nothing leaves the Station"}</span>
      <span class="rp-acts"><button class="btn ghost" data-act="close">Back</button><button class="btn primary lg" data-act="cmd" data-kind="report" data-cpkg="${h(pkgId)}" data-cdec="${dec}">${ic(out ? "send" : "lock")} ${out ? "Confirm and send to customers" : "Confirm: hold the report"}</button></span></footer></div>`);
}
function renderKeep() {
  const els = [document.scrollingElement, $("#stage"), $(".stage"), $("main")].filter(Boolean), tops = els.map((e) => e.scrollTop);
  renderMain(); els.forEach((e, i) => { e.scrollTop = tops[i]; });
}
// A button that sends something works once: a second (nervous) click while it is in flight does nothing.
const lockBtn = (t) => { if (!t || t.dataset.busy) return false; t.dataset.busy = "1"; t.disabled = true; return true; };
const unlockBtn = (t) => { if (t) { delete t.dataset.busy; t.disabled = false; } };
async function switchTo(uid, view) {
  try { await api("/api/session", { method: "DELETE" }).catch(() => {}); await api("/api/session", { method: "POST", json: { user_id: uid, passphrase: "" } }); } catch (e) { return toast(e.message, true); }
  await signIn(uid); window.scrollTo(0, 0); $(".stage")?.scrollTo?.(0, 0);
  if (view) { closeOverlays(); await go(view); }
}

// ------------------------------------------------------------------ v2: draft a ruling reason from the records (the officer edits it)
function draftReason(it, decision) {
  const f = it.finding || {}, seen = new Set();
  const ids = (f.evidence || []).map((e) => e.record_id).filter((x) => x && !seen.has(x) && seen.add(x)).slice(0, 3);
  const key = (firstSentence(f.summary) || "").replace(/\s+/g, " ").trim().slice(0, 220);
  const alt = (f.alternative_explanations || [])[0];
  const refs = ids.length ? ` (records ${ids.join(", ")})` : "";
  const match = f.status === "SIGNIFICANT_MATCH";
  if (decision === "dismissed") return match ? `Not a concern: ${alt ? alt.replace(/\.$/, "") : "the match has an ordinary explanation"}. AAVS found: ${key}${refs}. ` : `The claim holds up: ${alt ? alt.replace(/\.$/, "") : "there is a plausible innocent explanation"}. AAVS found: ${key}${refs}. `;
  if (decision === "further_validation") return `Can't tell yet from the records${refs}: ${key} Needs corroboration from another source before it is relied on. `;
  return match ? `A real concern: ${key}${refs} Raise this with the case officer before the next meeting. ` : `The claim doesn't hold up against the records: ${key}${refs} Ask the case officer to re-debrief the asset on it before the next meeting. `;
}
// ------------------------------------------------------------------ v2: the big picture (claims read together)
const sentBullets = (t, max) => { const ss = String(t).split(/(?<=[.!?])(?<!\b(?:e\.g|i\.e|approx|St|Mr|Ms|Dr)\.)\s+(?=[A-Z(])/).map((x) => x.trim()).filter(Boolean);
  const li = (x) => `<li>${h(x)}</li>`;
  return `<ul class="bp-b">${ss.slice(0, max).map(li).join("")}</ul>${ss.length > max ? `<details class="facts-more"><summary>${plural(ss.length - max, "more point")}</summary><ul class="bp-b">${ss.slice(max).map(li).join("")}</ul></details>` : ""}`; };
const wholeSentences = (t) => { t = String(t).trim(); if (/[.!?…]$/.test(t)) return t; const i = t.lastIndexOf(". "); if (i > 40) return t.slice(0, i + 1); const c = t.lastIndexOf(", "); return (c > 80 ? t.slice(0, c) : t) + " …"; };      // a stored headline cut mid-word ends at its last whole clause
function picturePanel() {
  const P = S.picture;
  if (!P || !(P.storylines || []).length) return "";
  const byId = Object.fromEntries(items().map((i) => [i.claim.claim_id, i]));
  const ai = P.mode !== "offline";
  const chip = (cid) => { const it = byId[cid]; if (!it) return ""; const st = it.finding?.status || "UNCHECKED";
    return `<button class="bp-c s-${st}" data-claim="${h(cid)}" data-goto="1" title="${h(it.claim.text)}"><span class="sdot"></span>${h(shortClaim(it.claim.text).slice(0, 60))}</button>`; };
  const mix = (ids) => { const c = {}; ids.forEach((x) => { const st = byId[x]?.finding?.status || "UNCHECKED"; c[st] = (c[st] || 0) + 1; });
    return ORDER.filter((st) => c[st]).map((st) => `<span class="bp-m s-${st}" title="${h(label(st))}"><span class="sdot"></span>${c[st]}</span>`).join(""); };
  const story = P.storylines.map((st, i) => `<details class="bp-s" ${i < 2 ? "open" : ""}><summary><b>${h(st.title)}</b><span class="bp-mix">${mix(st.claim_ids)}</span></summary>
      ${st.reading ? sentBullets(st.reading, 3) : ""}<div class="bp-chips">${st.claim_ids.map(chip).join("")}</div></details>`).join("");
  const links = (P.links || []).map((l) => `<li><span class="bp-ln">${l.claim_ids.map((x) => { const it = byId[x]; return it ? `<button class="linkbtn" data-claim="${h(x)}" data-goto="1">line ${it.claim.line_no}</button>` : ""; }).join(" ↔ ")}</span> ${h(l.why)}</li>`).join("");
  return `<div class="card bigpic"><div class="as-h"><span class="pv pv-aavs">AAVS</span><div><b>The big picture ${hlp("bigpic")}</b><p>${h(wholeSentences(P.headline || ""))}</p></div></div>
    <div class="bp-cols"><div class="bp-stories"><div class="eyebrow">${pv("aavs")} Storylines <span class="hint">claims read together, not one by one</span></div>${story}</div>
      <div class="bp-side">${links ? `<div><div class="eyebrow">${pv("aavs")} How claims bear on each other</div><ul class="bp-links">${links}</ul></div>` : ""}
        ${(P.questions || []).length ? `<div><div class="eyebrow">${pv("aavs")} Questions for the next meeting</div><ol class="bp-q">${P.questions.map((q) => `<li>${h(q)}</li>`).join("")}</ol>
          ${can("view_packet") && !isField() ? `<button class="btn sm" data-act="sendqs">${ic("chat")} Send these to the case officer</button>` : ""}</div>` : ""}
        <p class="hint">${ai ? "Written by Claude from all of this read's findings and the case officer's notes. It never changes a finding and never rates the asset." : "Rules-only grouping. Read with Claude to see how the claims bear on each other."}</p></div></div></div>`;
}
// ------------------------------------------------------------------ PROTOTYPE: help icons (one plain explanation per idea)
const HELP = {
  assess: ["AAVS assessment", "The AI's summary of this read: what conflicts with the Station's records, what it could not verify, and the most important items first. The next steps are suggested by fixed rules; you decide."],
  strength: ["Evidence strength", "How much the records behind this one claim support AAVS's verdict: how many records, from how many independent sources. It rates the evidence, never the asset."],
  legend: ["Who wrote what", "Every piece of text is tagged: Filed (from the documents), Record (data AAVS pulled), AAVS (written by the AI), Rule (checked by code), You (a person's ruling)."],
  ruling: ["Your ruling", "You answer one question about the claim: does it hold up against the Station's records? Each answer shows how many records point to it. You are not ruling on whether the asset is lying: the records cannot show intent, so why the asset said it goes back to the case officer for the next debrief."],
  ruling_old: ["Your ruling", "You decide whether the claim holds up against the records. AAVS raised the question; your ruling and written reason are what the case officer and CMO see."],
  ops: ["Ops bar", "Live counts of what needs your attention, and countdowns to each asset's next meeting in Prague time: amber within 7 days, red within 3. Click any item to go there."],
  flow: ["How the Station works", "Six steps turn a meeting into a decision. People file, rule and decide; AAVS does the reading and checking in between. Counts are live."],
  ask: ["Ask AAVS", "Ask a follow-up about this claim. AAVS may search the Station's seven sources again (read-only) and answers with the records it used. If the Station holds no such record, it says so."],
  run: ["Run AAVS", "Starts the AI read: it pulls out every claim, decides which sources can test each one, queries them, and reports back. About 3 minutes. Every query is logged."],
  behavior: ["Behavior over time", "The case officer's own observations across meetings, with recurring themes highlighted. A pattern for you to weigh, never a score."],
  unverified: ["Could not verify", "No Station record settles these. AAVS never treats them as true or false. They are sorted by what kind of gap they are, so the ones that matter come first."],
  decided: ["What AAVS decided", "The choices the AI made on its own: which claims to test, which sources to query and why, which it skipped, and where code overruled it. A fixed script could not do this."],
  checklist: ["Before the next meeting", "A high-risk meeting is held until every flag is ruled and any dismissal is countersigned by the Chief of Station (PRD 3.1, the Khost lesson)."],
  countersign: ["Second review", "Any flag the validation officer dismisses needs a second officer to agree before the next meeting can go ahead. This stops one person waving concerns away."],
  meetdec: ["Your decision", "The Chief of Station decides each next meeting: Go, Go with conditions, Postpone or Stand down. Go stays locked while any flag is unruled or a dismissal awaits second review (PRD 3.1, the Khost lesson)."],
  ci: ["What links the two sources", "Indicators that counterintelligence weighs when two sources' reporting moves together, counted from records and findings already in AAVS. Hover a count to see the claims behind it. AAVS never labels a source a double agent; that is a human judgment."],
  fboard: ["Findings", "Every claim AAVS tested, grouped by what the records show: conflicts, concerns, supported, could not verify. Open a row for the evidence, a picture of it, and the full analysis: every query AAVS chose and why, what the tool computed, and the rule check on its citations."],
  bigpic: ["The big picture", "After checking claims one by one, AAVS reads all its findings together: it groups them into storylines, shows where one claim's evidence bears on another, and drafts questions for the next meeting. It never changes a finding."],
  chain: ["How this claim was handled", "The path of one claim: where it was filed, which sources AAVS chose, what came back, AAVS's verdict, the rule check on its citations, and the human ruling. Click a step to jump to it."],
};
const hlp = (k) => `<button class="hlp" type="button" data-act="help" data-k="${k}" aria-label="What is this?" title="What is this?">?</button>`;
document.addEventListener("click", (e) => { if (!e.target.closest?.(".hlp, .hlp-pop")) document.querySelector(".hlp-pop")?.remove(); }, true);

// ------------------------------------------------------------------ v2: short facts instead of paragraphs, and what points to each ruling
const FACT_TAG = { against: ["Contradicts the claim", "disc"], concern: ["A concern", "match"], for: ["Supports the claim", "ok"], context: ["Context", "unc"] };
function factsOf(it) {
  const f = it.finding || {}, out = [], covered = new Set();
  const sev = { discrepancy: "against", match: "concern", support: "for", info: "context" };
  for (const c of f.checks_selected?.checks || []) for (const sg of c.signals || []) {
    if (sg.severity === "info" && !(sg.record_ids || []).length) continue;
    out.push({ tone: sev[sg.severity] || "context", text: sg.text, ids: (sg.record_ids || []).slice(0, 4), check: c.check });
    (sg.record_ids || []).forEach((x) => covered.add(x));
  }
  const tone = f.status === "DISCREPANCY" ? "against" : f.status === "SIGNIFICANT_MATCH" ? "concern" : f.status === "CORROBORATED" ? "for" : "context";
  const seen = new Set();
  for (const e of f.evidence || []) {
    if (covered.has(e.record_id) || seen.has(e.record_id)) continue; seen.add(e.record_id);
    const r = e.record || {}, when = r.published || r.date || (r.ts || "").slice(0, 10);
    out.push({ tone, text: `${SRC_NAME[e.check] || e.check}${when ? " (" + fmtDate(String(when).slice(0, 10)) + ")" : ""}: ${e.excerpt || r.text || r.observation || r.title || ""}`, ids: [e.record_id], check: e.check });
  }
  const rank = { against: 0, concern: 1, for: 2, context: 3 };
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
}
function weigh(it) {
  const f = it.finding || {}, facts = factsOf(it), nw = (S.sinceRead || {})[it.claim.claim_id] || { facts: [] };
  const set = (list, t) => new Set(list.filter((x) => t.includes(x.tone)).flatMap((x) => x.ids.length ? x.ids : [x.text]));
  const tones = (k) => k === "against" ? (f.status === "SIGNIFICANT_MATCH" ? ["concern", "against"] : ["against"]) : ["for"];
  const both = (k) => { const a = set(facts, tones(k)), b = set(nw.facts, tones(k)); const added = [...b].filter((x) => !a.has(x)).length; return [a.size + added, added]; };
  const [against, againstNew] = both("against"), [pro, forNew] = both("for");
  return { against, for: pro, againstNew, forNew, alts: (f.alternatives || []).length, open: (f.uncertainties || []).length, facts, newFacts: nw.facts };
}
function factList(it, max = 4) {
  const facts = factsOf(it); if (!facts.length) return "";
  const li = (x) => `<li class="fact t-${FACT_TAG[x.tone][1]}"><span class="fact-tag">${FACT_TAG[x.tone][0]}</span><span class="fact-t">${h(x.text)}</span>
      ${x.ids.length ? `<span class="fact-ids">${ic(x.check)}${x.ids.map((i) => `<code>${h(i)}</code>`).join("")}</span>` : ""}</li>`;
  return `<ul class="facts">${facts.slice(0, max).map(li).join("")}</ul>${facts.length > max ? `<details class="facts-more"><summary>${plural(facts.length - max, "more fact")}</summary><ul class="facts">${facts.slice(max).map(li).join("")}</ul></details>` : ""}`;
}

// New information since AAVS's read: it changes what the ruling weighs, never the read itself.
function sinceReadNote(it, w) {
  const t = threadFor("finding", it.finding?.finding_id), co = (t?.messages || []).filter((m) => m.kind === "message" && m.author_role === "case_officer");
  const lastCo = co[co.length - 1];
  if (!w.newFacts?.length && !lastCo) return "";
  const tag = { against: ["Contradicts the claim", "disc"], for: ["Supports the claim", "ok"], concern: ["A concern", "match"] };
  return `<div class="since"><div class="since-h">${ic("bolt")} New since AAVS's read <span>weighed in the counts below; the read itself is unchanged</span></div>
    ${(w.newFacts || []).slice(-3).map((x) => `<div class="since-f t-${tag[x.tone][1]}"><b>${tag[x.tone][0]}</b> · from your question to AAVS · ${h(_short(x.text, 160))} <span class="fact-ids">${x.ids.map((i) => `<code>${h(i)}</code>`).join("")}</span></div>`).join("")}
    ${lastCo ? `<div class="since-f t-unc"><b>From the case officer</b> · ${h(_short(lastCo.body, 220))} <span class="hint">(a person's account: weigh it yourself; not counted as a record)</span></div>` : ""}</div>`;
}
// ------------------------------------------------------------------ v2: Review as one triage list (AAVS recommends; a person confirms)
// The recommendation is a fixed rule over the evidence strength and direction, never the model's opinion of the asset:
// strong or moderate evidence against the claim -> it doesn't hold up; a single or weak record -> can't tell yet, corroborate first.
function recOf(it) {
  const f = it.finding || {}, st = strength(it);
  if (f.status === "DISCREPANCY") return st.lvl >= 2 ? { dec: "confirmed", why: `${st.t} evidence: ${st.why}` } : { dec: "further_validation", why: "Only one record, or only the asset's own earlier words: corroborate before relying on it." };
  if (f.status === "SIGNIFICANT_MATCH") return st.lvl >= 2 ? { dec: "confirmed", why: `${st.t} evidence of a pattern worth acting on.` } : { dec: "further_validation", why: "A single match: worth watching, not yet a conclusion." };
  return { dec: "further_validation", why: "No record settles it." };
}
function triageView() {
  const its = items(), flags = its.filter(isFlag), rest = its.filter((i) => !isFlag(i));
  const sorted = flags.slice().sort((a, b) => (!!lastRuling(a) - !!lastRuling(b)) || strength(b).lvl - strength(a).lvl || importance(b).lvl - importance(a).lvl);
  const recCount = {}; flags.filter((i) => !lastRuling(i)).forEach((i) => { const k = recOf(i).dec; recCount[k] = (recCount[k] || 0) + 1; });
  const open = openFlags().length;
  const row = (it) => {
    const f = it.finding, st = strength(it), rec = recOf(it), d = lastRuling(it), cid = it.claim.claim_id;
    const why = factsOf(it).find((x) => x.tone === "against" || x.tone === "concern");
    const o = S.trOpen?.cid === cid ? S.trOpen : null;
    const other = ["confirmed", "dismissed", "further_validation"].filter((k) => k !== rec.dec);
    return `<div class="tr-row ${d ? "done" : ""} t-${f.status === "DISCREPANCY" ? "disc" : "match"}">
      <div class="tr-main"><span class="badge s-${f.status}">${h(label(f.status))}</span>
        <div class="tr-claim"><b>${h(it.claim.text)}</b><span>${h(why ? why.text : firstSentence(f.summary))}</span></div>
        <div class="tr-conf">${meter(st, false)}</div></div>
      <div class="tr-rec">${d ? `<span class="pill ${d.decision}">${ic("check")} ${h(rulingLabel(d.decision, f.status))}</span><span class="tr-why">“${h(d.rationale)}”</span>${secondReviewChip(f)}`
        : `<span class="tr-k">AAVS recommends</span><b class="tr-dec r-${rec.dec}">${h(rulingLabel(rec.dec, f.status))}</b><span class="tr-why">${h(rec.why)}</span>`}
        <span class="tr-btns">${d ? `<button class="btn sm" data-act="trdetail" data-cid="${h(cid)}">Change</button>` : `<button class="btn primary sm" data-act="tropen" data-cid="${h(cid)}" data-tdec="${rec.dec}">${ic("check")} Accept</button>
          ${other.map((k) => `<button class="btn sm ghost" data-act="tropen" data-cid="${h(cid)}" data-tdec="${k}">${h(rulingLabel(k, f.status))}</button>`).join("")}`}
          <button class="btn sm ghost" data-act="trdetail" data-cid="${h(cid)}">Details ${ic("right")}</button></span></div>
      ${o && !d ? `<div class="tr-confirm"><label>Your ruling: <b>${h(rulingLabel(o.dec, f.status))}</b>${o.dec === "dismissed" && f.status === "DISCREPANCY" ? ` <span class="hint">(a dismissal goes to the Chief of Station for a second review)</span>` : ""}</label>
          <textarea id="trr-${h(cid)}" rows="2">${h(draftReason(it, o.dec).trim())}</textarea>
          <div class="tr-cact"><span class="hint">Drafted from the records. Edit it: the reason is yours.</span><button class="btn sm" data-act="tropen" data-cid="${h(cid)}" data-tdec="${o.dec}">Cancel</button><button class="btn primary sm" data-act="trrecord" data-cid="${h(cid)}">Record ruling</button></div></div>` : ""}</div>`;
  };
  const short = { confirmed: "doesn't hold up", dismissed: "holds up", further_validation: "can't tell yet" };
  const sum = Object.entries(recCount).map(([k, n]) => `<span class="r-${k}">${n} ${short[k]}</span>`).join(" · ");
  return `<section class="triage"><div class="tr-head"><div><span class="eyebrow">${pv("aavs")} Review · ${plural(flags.length, "flag")}</span>
      <h2>${open ? `${plural(open, "flag")} to rule on` : "Every flag has a ruling"}</h2>
      <p>${open ? `AAVS recommends: ${sum}. Recommendations follow fixed rules on how strong the evidence is. You confirm each one, or choose otherwise.` : "Release the rulings to the case officer and the CMO."}</p></div>
      <div class="tr-hact">${open ? "" : `<button class="btn primary" data-step="4">Go to release ${ic("right")}</button>`}<button class="btn sm ghost" data-step="2">${ic("back")} All findings</button></div></div>
    ${findingsWindow()}
    <div class="eyebrow tr-sec">${pv("you")} Rule on each flag</div>
    <div class="tr-list">${sorted.map(row).join("")}</div>
    ${rest.length ? `<p class="tr-rest">${plural(rest.length, "other claim")} need no ruling (supported, or no record can check them). <button class="linkbtn" data-act="trdetail" data-cid="${h(rest[0].claim.claim_id)}">Look through them ${ic("right")}</button></p>` : ""}</section>`;
}
// Every finding in one compact window: verdict, evidence strength and the key evidence, in full. Nothing is cut short.
function findingsWindow() {
  const its = items(), rank = { DISCREPANCY: 0, SIGNIFICANT_MATCH: 1, CORROBORATED: 2, NEEDS_CLARIFICATION: 3, UNCHECKED: 4 };
  const sorted = its.slice().sort((a, b) => (rank[a.finding?.status] ?? 9) - (rank[b.finding?.status] ?? 9) || strength(b).lvl - strength(a).lvl);
  const key = (it) => { const f = it.finding || {}, fx = factsOf(it);
    const x = f.status === "CORROBORATED" ? fx.find((y) => y.tone === "for") : fx.find((y) => y.tone === "against" || y.tone === "concern");
    return x ? { text: x.text, ids: x.ids } : { text: firstSentence(f.summary) || "No Station record bears on this claim.", ids: [] }; };
  const rows = sorted.map((it) => { const f = it.finding || {}, st = strength(it), k = key(it), d = lastRuling(it);
    return `<tr data-claim="${h(it.claim.claim_id)}" data-goto="1" title="Open the full evidence">
      <td class="fw-s"><span class="badge s-${f.status}">${h(label(f.status))}</span></td>
      <td class="fw-c">${h(it.claim.text)}<span class="fw-line">${S.run.documents[it.claim.doc_id]?.doc_type === "OPS_CABLE" ? "Cable" : "FIR"} line ${it.claim.line_no}</span></td>
      <td class="fw-m">${meter(st, false)}</td>
      <td class="fw-e">${h(k.text)}${k.ids.length ? ` <span class="fact-ids">${k.ids.map((i) => `<code>${h(i)}</code>`).join("")}</span>` : ""}</td>
      <td class="fw-r">${d ? `<span class="pill ${d.decision}">${h(rulingLabel(d.decision, f.status))}</span>` : isFlag(it) ? `<span class="fw-open">to rule</span>` : `<span class="faint">no ruling needed</span>`}</td></tr>`; }).join("");
  const n = (k) => its.filter((i) => (k === "U" ? ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(i.finding?.status) : i.finding?.status === k)).length;
  return `<div class="card fwin"><div class="fw-h"><b>${pv("aavs")} All ${its.length} findings</b>
      <span><i class="s-DISCREPANCY"></i>${n("DISCREPANCY")} conflict <i class="s-SIGNIFICANT_MATCH"></i>${n("SIGNIFICANT_MATCH")} concern <i class="s-CORROBORATED"></i>${n("CORROBORATED")} supported <i class="s-UNCHECKED"></i>${n("U")} can't verify</span>
      <span class="hint">Strength = how much evidence backs the verdict · click a row for the full evidence</span></div>
    <div class="fw-scroll"><table class="fw-t"><thead><tr><th>Verdict</th><th>The asset said</th><th>Strength</th><th>Key evidence</th><th>Ruling</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}
async function triageRecord(cid) {
  const it = items().find((i) => i.claim.claim_id === cid); if (!it || !S.trOpen) return;
  const rationale = ($(`#trr-${cid}`)?.value || "").trim();
  if (rationale.length < 20) return toast("Write at least 20 characters of reasoning.", true);
  try {
    const r = await api(`/api/findings/${it.finding.finding_id}/disposition`, { method: "POST", json: { decision: S.trOpen.dec, rationale, release_to: lastRuling(it)?.release_to || [] } });
    it.finding.dispositions = r.dispositions; S.trOpen = null; S.fOpen = null; if (S.step === 3 && S.triage !== false) S.rpSel = null;
    if (S.dw === cid) { S.chg = null; const nx = pkOrder().find((i) => isFlag(i) && !lastRuling(i)); S.dw = nx ? nx.claim.claim_id : null; }
    loadPackages();
    toast(openFlags().length ? "Ruling recorded." : "Ruling recorded. Every flag now has a ruling."); S._keepScroll = true; renderMain();
  } catch (e) { toast(e.message, true); }
}

// ------------------------------------------------------------------ v2: ONE findings page (what AAVS found, how sure, what it recommends; open a row for how it decided)
function findingsPage(p, r) {
  const its = items(), flags = its.filter(isFlag), open = openFlags().length;
  const rank = { DISCREPANCY: 0, SIGNIFICANT_MATCH: 1, CORROBORATED: 2, NEEDS_CLARIFICATION: 3, UNCHECKED: 4 };
  const sorted = its.slice().sort((a, b) => (isFlag(b) && !lastRuling(b)) - (isFlag(a) && !lastRuling(a)) || (rank[a.finding?.status] ?? 9) - (rank[b.finding?.status] ?? 9) || strength(b).lvl - strength(a).lvl);
  const n = (k) => its.filter((i) => (k === "U" ? ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(i.finding?.status) : i.finding?.status === k)).length;
  const recCount = {}; flags.filter((i) => !lastRuling(i)).forEach((i) => { const k = recOf(i).dec; recCount[k] = (recCount[k] || 0) + 1; });
  const short = { confirmed: "doesn't hold up", dismissed: "holds up", further_validation: "can't tell yet" };
  const runs = (p.runs || []).filter((x) => x.status === "complete");
  return `<div class="fp">
    <div class="fp-head"><div><span class="eyebrow">${pv("aavs")} AAVS findings · ${plural(its.length, "claim")} checked in ${dur(r.duration_s)}</span>
        <h2>${open ? `${plural(open, "flag")} to rule on` : flags.length ? "Every flag has a ruling" : "AAVS raised no flags"}</h2>
        ${fpVerdictBar(its, n, open)}
        ${open ? `<p>AAVS recommends: ${Object.entries(recCount).map(([k, v]) => `<b class="r-${k}">${v} ${short[k]}</b>`).join(" · ")}. Recommendations follow fixed rules on how strong the evidence is; you confirm each one or choose otherwise.</p>` : ""}</div>
      <div class="fp-hact">${!open && flags.length ? `<button class="btn primary" data-step="4">Go to release ${ic("right")}</button>` : ""}</div></div>
    ${scanReplayBar(r)}
    ${bigPictureStrip()}
    ${meetingClock()}
    ${!S.fFilter || S.fFilter === "all" ? fpSections(sorted, flags, recCount, short) : `<div class="fl-list">${sorted.filter(fpMatch).map(findingRow).join("") || `<p class="hint">No claim in this group.</p>`}</div>`}
    ${S.fFilter && S.fFilter !== "all" ? `<p class="fl-shown">Showing ${sorted.filter(fpMatch).length} of ${its.length} claims. <button class="linkbtn" data-ff="all">Show all</button></p>` : ""}
    <details class="more-fold"><summary>${ic("down")} How AAVS worked: its decisions, every query, the work log</summary>
      ${decisionsPanel(r)}${workLogCard(r)}${coverageGrid()}</details>
    <details class="more"><summary>Run again or open an earlier read</summary><div class="more-b">
      ${runs.length > 1 ? `<label>Earlier reads <select class="select" data-act="runsel">${runs.map((x) => `<option value="${x.run_id}" ${x.run_id === r.run_id ? "selected" : ""}>${h(fmtDate(x.started_at))} ${fmtTime(x.started_at)} · ${h(modeLabel(x.mode))}</option>`).join("")}</select></label>` : ""}
      ${can("run_validation") ? `<label>New read ${modeSelect()}</label><button class="btn" data-act="run">${ic("play")} Run again</button>` : ""}</div></details></div>`;
}
// Verdicts as one proportional bar; each segment and chip filters the list below. Nothing is hidden by default.
function fpMatch(it) {
  const k = S.fFilter || "all", st = it.finding?.status;
  return k === "all" || (k === "todo" ? isFlag(it) && !lastRuling(it) : k === "U" ? ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(st) : st === k);
}
function fpVerdictBar(its, n, open) {
  const k = S.fFilter || "all";
  const segs = [["DISCREPANCY", "conflict with records", n("DISCREPANCY")], ["SIGNIFICANT_MATCH", "match that is a concern", n("SIGNIFICANT_MATCH")], ["CORROBORATED", "supported by a record", n("CORROBORATED")], ["U", "can't be verified", n("U")]];
  const chip = (key, t, v, cls) => `<button class="fpv-chip ${cls || ""} ${k === key ? "on" : ""}" data-ff="${key}" aria-pressed="${k === key}">${cls ? `<i class="${cls}"></i>` : ""}<b>${v}</b> ${h(t)}</button>`;
  return `<div class="fpv"><div class="fpv-bar" role="img" aria-label="${h(segs.map((x) => `${x[2]} ${x[1]}`).join(", "))}">${segs.filter((x) => x[2]).map(([key, t, v]) => `<button class="fpv-seg s-${key} ${k !== "all" && k !== key ? "dim" : ""}" style="flex:${v}" data-ff="${key}" title="${v} ${h(t)}: click to show only these"><span>${v}</span></button>`).join("")}</div>
    <div class="fpv-chips">${chip("all", its.length === 1 ? "claim" : "claims, all", its.length)}${open ? chip("todo", "to rule on", open, "s-todo") : ""}${segs.filter((x) => x[2]).map(([key, t, v]) => chip(key, t, v, "s-" + key)).join("")}</div></div>`;
}
// What is behind a row, as small chips that open it at that section: the depth is one click away and says what it is.
function fpDepth(it) {
  const f = it.finding || {}, cid = h(it.claim.claim_id), pings = pingsOf(it).length;
  const recs = new Set((f.evidence || []).map((e) => e.record_id)).size, alts = (f.alternatives || []).length, checks = (f.checks_selected?.checks || []).length;
  const c = (key, icon, t) => `<button class="fpd" data-fd="${key}" data-cid="${cid}">${ic(icon)}${t}</button>`;
  return `<span class="fpd-row">${pings ? c("vis", "location_records", `Map · ${plural(pings, "phone ping")}`) : recs && evidenceViz(it) ? c("vis", "list", "Timeline of the records") : ""}${recs ? c("recs", "database", plural(recs, "record")) : ""}${alts ? c("wrong", "info", plural(alts, "innocent explanation")) : ""}${checks ? c("how", "bolt", `How AAVS checked · ${plural(checks, "query", "queries")}`) : ""}${can("run_validation") ? c("ask", "chat", "Ask AAVS") : ""}</span>`;
}
function bigPictureStrip() {
  const P = S.picture; if (!P || !(P.storylines || []).length) return "";
  const stories = P.storylines.filter((x) => x.title !== "Other claims");
  return `<div class="card fp-big"><div class="fpb-h">${pv("aavs")} <b>The big picture</b> ${hlp("bigpic")}</div><p class="fpb-hl">${h(wholeSentences(P.headline || ""))}</p>
    <div class="fpb-st">${stories.map((st) => `<span class="fpb-chip">${h(st.title)} <em>${plural(st.claim_ids.length, "claim")}</em></span>`).join("")}</div>
    <details class="fpb-more"><summary>Storylines in full, how claims bear on each other, and questions for the next meeting</summary>${picturePanel()}</details></div>`;
}
function findingRow(it) {
  const f = it.finding || {}, cid = it.claim.claim_id, st = strength(it), flag = isFlag(it), d = lastRuling(it), kind = flagKind(it);
  const unc = ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(f.status), isOpen = S.fOpen === cid;
  const fx = factsOf(it), key = f.status === "CORROBORATED" ? fx.find((x) => x.tone === "for") : fx.find((x) => x.tone === "against" || x.tone === "concern");
  const keyText = key ? key.text : firstSentence(f.summary) || "No Station record bears on this claim.";
  const rec = flag ? recOf(it) : null, o = S.trOpen?.cid === cid ? S.trOpen : null;
  const other = rec ? ["confirmed", "dismissed", "further_validation"].filter((k) => k !== rec.dec) : [];
  const verdictLine = kind === "public" ? "Already public before the asset reported it" : { DISCREPANCY: "The records contradict this claim", SIGNIFICANT_MATCH: "The records match, but the match is a concern", CORROBORATED: "An outside record supports this claim", UNCHECKED: "No Station record can settle this", NEEDS_CLARIFICATION: "Too ambiguous to check as written" }[f.status] || "";
  const right = !flag ? `<span class="fl-none">No ruling needed</span>`
    : d ? `<span class="pill ${d.decision}">${ic("check")} ${h(rulingLabel(d.decision, f.status, kind))}</span><button class="btn sm ghost" data-act="trdetail" data-cid="${h(cid)}">Change</button>`
    : `<span class="fl-rec"><span class="tr-k">AAVS recommends</span><b class="r-${rec.dec}">${h(rulingLabel(rec.dec, f.status, kind))}</b></span>
       <span class="fl-btns"><button class="btn primary sm" data-act="tropen" data-cid="${h(cid)}" data-tdec="${rec.dec}">${ic("check")} Accept</button></span>
       <span class="fl-alt"><em>or rule</em>${other.map((k) => `<button class="btn sm ghost" data-act="tropen" data-cid="${h(cid)}" data-tdec="${k}">${h(rulingLabel(k, f.status, kind))}</button>`).join("")}</span>`;
  return `<div class="fl-row s-${f.status} ${flag && !d ? "todo" : ""} ${isOpen ? "open" : ""}" id="fl-${h(cid)}">
    <div class="fl-top">
      <button class="fl-toggle" data-act="fopen" data-cid="${h(cid)}" aria-expanded="${isOpen}" title="${isOpen ? "Hide" : "Show"} the evidence and how AAVS decided">${ic(isOpen ? "up" : "down")}</button>
      <div class="fl-v"><span class="badge s-${f.status}">${h(label(f.status))}</span>${unc ? "" : meter(st, false)}</div>
      <div class="fl-c"><b>${h(it.claim.text)}</b><span class="fl-vl t-${f.status}">${h(verdictLine)}${rec && !d ? ` · ${h(rec.why)}` : ""}</span><span class="fl-key">${h(keyText)}${key?.ids?.length ? ` <span class="fact-ids">${key.ids.map((i) => `<code>${h(i)}</code>`).join("")}</span>` : ""}</span>${isOpen ? "" : fpDepth(it)}</div>
      <div class="fl-r ${flag ? `fl-decide ${d ? "ruled" : "need"}` : ""}">${flag ? `<span class="fd-k">${d ? `${ic("check")} Your ruling` : "Your ruling · decision required"}</span>` : ""}${right}</div></div>
    ${unc ? "" : `<div class="fl-score">${scoreLine(it)}</div>`}
    ${o && !d ? `<div class="tr-confirm"><label>Your ruling: <b>${h(rulingLabel(o.dec, f.status, kind))}</b>${o.dec === "dismissed" && f.status === "DISCREPANCY" ? ` <span class="hint">(a dismissal goes to the Chief of Station for a second review)</span>` : ""}</label>
        <textarea id="trr-${h(cid)}" rows="2">${h(draftReason(it, o.dec).trim())}</textarea>
        <div class="tr-cact"><span class="hint">Drafted from the records. Edit it: the reason is yours.</span><button class="btn sm" data-act="tropen" data-cid="${h(cid)}" data-tdec="${o.dec}">Cancel</button><button class="btn primary sm" data-act="trrecord" data-cid="${h(cid)}">Record ruling</button></div></div>` : ""}
    ${isOpen ? `<div class="fl-body">${findingDetail(it)}</div>` : ""}</div>`;
}
function findingDetail(it) {
  const f = it.finding || {}, checks = f.checks_selected?.checks || [], alts = f.alternatives || [], opens = f.uncertainties || [];
  const unc = ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(f.status), vis = keyVisual(it);
  const acc = (key, title, sub, body, openDefault) => body ? `<details class="acc" data-acc="${key}" ${(S.acc || {})[key] ?? openDefault ? "open" : ""}><summary><b>${title}</b>${sub ? `<span>${sub}</span>` : ""}${ic("down")}</summary><div class="acc-b">${body}</div></details>` : "";
  return `${!unc && isFlag(it) ? debateCard(it, { alts: false }) : factList(it, 6) || ""}
    <div class="accs">
      ${vis ? acc("vis", pingsOf(it).length ? "Where the phone actually was" : "The evidence at a glance", "map and timeline", vis.replace(/^<div class="sv-c sv-vis"><div class="sv-k">[\s\S]*?<\/div>/, "<div>"), true) : ""}
      ${acc("wrong", "How this could be wrong", [alts.length && plural(alts.length, "innocent explanation"), opens.length && plural(opens.length, "open question")].filter(Boolean).join(" · "),
        alts.length || opens.length ? `<div class="why2col">${alts.length ? `<div><b class="t-ok">Innocent explanations to rule out</b><ul class="acc-l">${alts.map((a) => `<li>${h(a)}</li>`).join("")}</ul></div>` : ""}${opens.length ? `<div><b class="t-match">What would settle it</b><ul class="acc-l">${opens.map((a) => `<li>${h(a)}</li>`).join("")}</ul></div>` : ""}</div>` : "", false)}
      ${f.summary ? acc("reason", "AAVS's full reasoning", "its own words", `<p class="acc-p">${h(f.summary)}</p>`, false) : ""}
      ${acc("how", "How AAVS checked this", plural(checks.length, "query", "queries"), checks.length ? analysisList(it) : `<p class="hint">No Station source can test this kind of claim, so AAVS ran no query.</p>`, false)}
      ${acc("ask", "Ask AAVS about this claim", "a follow-up question; it can run new checks", askBox(it), false)}
    </div>
    <p class="fl-full"><button class="linkbtn" data-act="trdetail" data-cid="${h(it.claim.claim_id)}">Open this claim on its own page: the source document, every record and citation ${ic("right")}</button></p>`;
}

// ------------------------------------------------------------------ v2: findings in three sections, with how each strength was scored
function fpSections(sorted, flags, recCount, short) {
  const fl = sorted.filter(isFlag), ok = sorted.filter((i) => i.finding?.status === "CORROBORATED"), un = sorted.filter((i) => ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(i.finding?.status));
  const ruled = fl.filter(lastRuling).length;
  return `${fl.length ? `<section class="fs fs-flags"><div class="fs-h"><span class="fs-n">1</span><div><b>Flags: your rulings</b><span>${ruled} of ${fl.length} ruled${fl.length - ruled ? ` · AAVS recommends ${Object.entries(recCount).map(([k, v]) => `${v} ${short[k]}`).join(", ")}` : ""}. Each flag's ruling is made in its <em>Your ruling</em> box.</span></div>
        <span class="fs-prog"><i style="width:${Math.round((100 * ruled) / fl.length)}%"></i></span></div>
      <div class="fl-list">${fl.map(findingRow).join("")}</div></section>` : ""}
    ${ok.length ? `<section class="fs fs-ok"><div class="fs-h"><span class="fs-n">2</span><div><b>Supported by the records</b><span>${plural(ok.length, "claim")} AAVS could confirm, with how strongly and which records counted. No ruling needed.</span></div></div>
      ${scoreLegend()}<div class="fl-list">${ok.map(findingRow).join("")}</div></section>` : ""}
    ${un.length ? `<details class="fs fs-un"><summary class="fs-h"><span class="fs-n">3</span><div><b>Could not be verified</b><span>${plural(un.length, "claim")} no Station record can settle. Kept as open questions, never treated as true.</span></div>${ic("down")}</summary>
      <div class="fl-list">${un.map(findingRow).join("")}</div></details>` : ""}`;
}
function scoreLegend() {
  return `<div class="sc-legend"><b>How strength is scored</b> (counts only the records behind the verdict)
    <span>${meter({ lvl: 3, t: "Strong", why: "" }, false)} two or more independent outside sources agree</span>
    <span>${meter({ lvl: 2, t: "Moderate", why: "" }, false)} one direct outside source (e.g. countersurveillance), repeated records, or the asset's own earlier statements contradicting the claim</span>
    <span>${meter({ lvl: 1, t: "Limited", why: "" }, false)} a single outside record</span></div>`;
}
// Which records counted toward the strength, from which source, and whether each is independent of the asset.
function scoreLine(it) {
  const f = it.finding || {}, st = strength(it), seen = new Set();
  const want = f.status === "CORROBORATED" ? ["for"] : ["against", "concern"];
  const backing = new Set(factsOf(it).filter((x) => want.includes(x.tone)).flatMap((x) => x.ids));
  const all = (f.evidence || []).filter((e) => !seen.has(e.record_id) && seen.add(e.record_id));
  const ev = backing.size ? all.filter((e) => backing.has(e.record_id)) : all;
  const chip = (e) => { const own = e.check === "prior_reporting";
    return `<span class="sc-rec ${own ? "own" : "out"}" title="${h(SRC_NAME[e.check] || e.check)}${own ? ": the asset's own earlier words" : ": a record independent of the asset"}">${ic(e.check)}<code>${h(e.record_id)}</code><em>${h(REC_SHORT[e.check] || e.check)}${own ? " · asset's own" : ""}</em></span>`; };
  return `<span class="sc-k">Scored</span>${meter(st, false)}<span class="sc-recs">${ev.map(chip).join("") || `<span class="faint">no record</span>`}</span><span class="sc-why">${h(st.why)}</span>`;
}

// ------------------------------------------------------------------ v3 (simpler): the route of a report, the checks in plain words, one ruling at a time
// Where one meeting's report is, from the case officer filing it to the CMO's decision. Every role sees the same five stops.
const ROUTE_ROLE = { case_officer: 0, validation_officer: 2, chief_of_station: 3, cmo: 4 };
function routeStages(p) {
  if (p.pending) return [
    { who: "Case officer", t: "Files the ops cable and FIR", st: "now", sub: "Not filed yet" },
    { who: "AAVS", t: "Checks every claim against the records", st: "next", sub: "After filing" },
    { who: "Validation officer", t: "Rules on each flag, then releases", st: "next", sub: "After AAVS" },
    { who: "Chief of Station", t: "Decides the next meeting", st: "next", sub: "After the rulings" },
    { who: "CMO", t: "Decides the intelligence report", st: "next", sub: "After the rulings" }];
  const L = p.latest, rt = p.route || {}, vrDone = !!rt.validated, docs = p.documents || [];
  const nCable = docs.filter((d) => d.doc_type === "OPS_CABLE").length, nFir = docs.length - nCable;
  const filed = [nCable && plural(nCable, "ops cable"), nFir && plural(nFir, "FIR")].filter(Boolean).join(" + ") || plural(docs.length, "document");
  const aavs = p.running ? ["now", "Reading now"] : L ? ["done", `${plural(L.findings, "claim")} checked · ${plural(L.flags, "flag")}`] : rt.read ? ["done", "Checked"] : ["now", "Waiting for a read"];
  const vo = L ? (L.open_flags ? ["now", `${L.flags - L.open_flags} of ${plural(L.flags, "flag")} ruled`] : vrDone ? ["done", L.flags ? `All ${L.flags} ruled · released` : "No flags"] : ["now", "All ruled · to release"])
    : vrDone ? ["done", "Rulings released"] : rt.read || p.running ? ["now", "Ruling on the flags"] : ["next", "After AAVS"];
  const dec = (d, who) => d ? ["done", d.label] : vrDone ? ["now", "Decision due"] : ["next", who === "cos" ? "Go is locked until every flag is ruled" : "Waits for the rulings"];
  return [
    { who: "Case officer", t: "Files the ops cable and FIR", st: "done", sub: `${filed} · ${fmtDate(p.uploaded_at || p.meeting_date)}` },
    { who: "AAVS", t: "Checks every claim against the records", st: aavs[0], sub: aavs[1], ai: true },
    { who: "Validation officer", t: "Rules on each flag, then releases", st: vo[0], sub: vo[1] },
    { who: "Chief of Station", t: "Decides the next meeting", st: dec(rt.meeting, "cos")[0], sub: dec(rt.meeting, "cos")[1] },
    { who: "CMO", t: "Decides the intelligence report", st: dec(rt.report)[0], sub: dec(rt.report)[1] },
  ];
}
function routeTracker(p, o = {}) {
  const me = ROUTE_ROLE[S.session.user.role], st = routeStages(p);
  const act = (i) => me !== 2 || (i !== 1 && i !== 2) ? "" : o.compact ? (i === 2 ? 'data-act="totriage" data-step="3"' : 'data-step="2"') : `data-pkg="${h(p.package_id)}" data-gostep="${i + 1}"`;
  return `<div class="route ${o.compact ? "compact" : ""}">${o.title ? `<div class="rt-h"><b>${o.title}</b></div>` : ""}<ol class="rt">${st.map((x, i) => {
    const a = act(i);
    return `<li class="rt-s ${x.st} ${i === me ? "me" : ""} ${x.ai ? "ai" : ""}"><${a ? "button" : "div"} class="rt-b" ${a}>
      <span class="rt-n">${x.st === "done" ? ic("check") : i + 1}</span><span class="rt-x"><b>${h(x.who)}${i === me ? ` <i class="rt-me">You</i>` : ""}</b>${o.compact ? "" : `<span class="rt-t">${h(x.t)}</span>`}<em>${h(x.sub)}</em></span></${a ? "button" : "div"}></li>`; }).join(`<li class="rt-a" aria-hidden="true">${ic("right")}</li>`)}</ol></div>`;
}
// On every home page: the latest report from each source the person covers, and where it is on its route.
function homeRoutes() {
  const pend = pendingFiling(), seen = new Set(pend.map((x) => x.asset_id));
  const pk = S.packages || [];
  const latest = [...pend, ...pk.slice().sort((a, b) => String(b.meeting_date).localeCompare(String(a.meeting_date))).filter((p) => !seen.has(p.asset_id) && seen.add(p.asset_id))].slice(0, 3);
  if (!latest.length) return "";
  return `<div class="card routes"><div class="rts-h"><div><b>Where each report is</b><span>Every meeting report goes through the same five steps, left to right. Your step is marked <i class="rt-me">You</i>.</span></div>
      <button class="linkbtn" data-view="flow">How the Station works ${ic("right")}</button></div>
    ${latest.map((p) => `<div class="rts-row"><div class="rts-name">${assetBadge(p.asset_id, 22)}<b>${h(p.cryptonym || p.asset_id)}</b><span>Meeting ${h(fmtDate(p.meeting_date))}${p.pending ? " · not filed yet" : ""}</span>${can("view_packet") && !p.pending ? `<button class="btn sm ${p.latest?.open_flags ? "primary" : ""}" data-pkg="${h(p.package_id)}">${p.latest?.open_flags ? `Open packet · ${plural(p.latest.open_flags, "flag")} to rule` : "Open packet"} ${ic("right")}</button>` : ""}</div>${routeTracker(p, { compact: true })}</div>`).join("")}</div>`;
}

// Step 2: what AAVS checked, written out. For each claim: what the asset said, which records AAVS looked at and what each one showed.
const CK_TONE = { discrepancy: "against", match: "concern", support: "for", info: "info" };
function checkLines(f) {
  const checks = f.checks_selected?.checks || [];
  if (!checks.length) return `<li class="ck t-none">${ic("info")}<span class="ck-r">No Station source can test this kind of claim, so AAVS ran no check.</span></li>`;
  return checks.map((ck) => {
    const sig = ck.signals || [], top = ["discrepancy", "match", "support", "info"].map((k) => sig.find((x) => x.severity === k)).find(Boolean);
    const tone = top ? CK_TONE[top.severity] || "info" : "none", pr = ck.params || {};
    const win = pr.start && pr.end ? `${fmtTime(pr.start)}–${fmtTime(pr.end)}` : "";
    const found = sig.length ? sig.map((x) => `${h(x.text)}${(x.record_ids || []).length ? ` <span class="fact-ids">${x.record_ids.map((i) => `<code>${h(i)}</code>`).join("")}</span>` : ""}`).join("<br>")
      : ck.status !== "ok" ? "The check was refused or failed; nothing was used." : ck.records_returned ? `${plural(ck.records_returned, "record")} returned; none bears on the claim.` : "Nothing found.";
    return `<li class="ck t-${tone}"><span class="ck-s">${catTag(ck.check)}${win ? `<span class="ck-w">${win}</span>` : ""}</span><span class="ck-r">${found}</span></li>`;
  }).join("");
}
const RESULT_LINE = { DISCREPANCY: "The records contradict this claim", SIGNIFICANT_MATCH: "The records match, but the match is a concern", CORROBORATED: "Supported by the records", UNCHECKED: "No Station record can settle this", NEEDS_CLARIFICATION: "Too ambiguous to check as written" };
// Step 2: what AAVS checked. Tabs sort the claims; pick one on the left, read exactly what AAVS checked on the right; the full report is one click further.
const CK_TABS = [["flag", "Flagged", "The records disagree with the claim or raise a concern. You rule on these."], ["ok", "Supported", "The records back the claim up. No ruling needed."],
  ["un", "Couldn't be checked", "No Station record can settle these. They stay open questions, never treated as true."], ["all", "All claims", "Every claim AAVS pulled from the cable and FIR."]];
function ckGroups() {
  const its = items(), by = (a, b) => strength(b).lvl - strength(a).lvl, unc = (i) => ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(i.finding?.status);
  const flag = its.filter(isFlag).sort((a, b) => (!!lastRuling(a) - !!lastRuling(b)) || (a.finding.status === "DISCREPANCY" ? 0 : 1) - (b.finding.status === "DISCREPANCY" ? 0 : 1) || by(a, b));
  const ok = its.filter((i) => !isFlag(i) && i.finding?.status === "CORROBORATED").sort(by), un = its.filter((i) => !isFlag(i) && unc(i));
  const rest = its.filter((i) => !flag.includes(i) && !ok.includes(i) && !un.includes(i));
  return { flag, ok, un, all: [...flag, ...ok, ...rest, ...un] };
}
function keyFinding(it) {
  const f = it.finding || {}, fx = factsOf(it);
  const x = f.status === "CORROBORATED" ? fx.find((y) => y.tone === "for") : fx.find((y) => y.tone === "against" || y.tone === "concern");
  return x ? x.text : firstSentence(f.summary) || "No Station record bears on this claim.";
}
function ckRow(it, on) {
  const f = it.finding || {}, cid = h(it.claim.claim_id), unc = ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(f.status), d = lastRuling(it);
  return `<button class="ckr s-${f.status} ${on ? "on" : ""}" data-act="cksel" data-cid="${cid}" aria-pressed="${on}">
    <span class="ckr-top"><span class="badge s-${f.status}">${h(label(f.status))}</span>${unc ? "" : meter(strength(it), false)}${isFlag(it) ? (d ? `<span class="ckr-st done">${ic("check")} Ruled</span>` : `<span class="ckr-st">To rule</span>`) : ""}</span>
    <span class="ckr-claim">${h(it.claim.text)}</span><span class="ckr-find">${h(keyFinding(it))}</span></button>`;
}
function ckDetail(it) {
  const f = it.finding || {}, cid = it.claim.claim_id, unc = ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(f.status), kind = flagKind(it), isOpen = S.fOpen === cid;
  const doc = S.run.documents[it.claim.doc_id], d = lastRuling(it), n = (f.checks_selected?.checks || []).length;
  return `<div class="ckd s-${f.status}" id="fl-${h(cid)}">
    <div class="ckd-h"><span class="badge s-${f.status}">${h(label(f.status))}</span>${unc ? "" : meter(strength(it), false)}
      <span class="ckc-res t-${f.status}">${h(kind === "public" ? "Already public before the asset reported it" : RESULT_LINE[f.status] || "")}</span></div>
    <div class="ckd-sec"><span class="ckc-k">The asset said <button class="linkbtn ckd-src" data-act="doc" data-doc="${h(it.claim.doc_id)}" data-line="${it.claim.line_no}">${doc?.doc_type === "OPS_CABLE" ? "Ops cable" : "FIR"} line ${it.claim.line_no} ${ic("right")}</button></span>
      <p class="ckd-claim">${h(it.claim.text)}</p></div>
    <div class="ckd-sec"><span class="ckc-k">What AAVS checked${n ? ` · ${plural(n, "check")}` : ""}, and what each record showed</span><ul class="cks">${checkLines(f)}</ul></div>
    ${!unc ? `<div class="ckd-sec"><span class="ckc-k">How strong the evidence is</span><div class="fl-score">${scoreLine(it)}</div></div>` : ""}
    ${isFlag(it) ? (d ? `<div class="ckd-ruled"><span class="pill ${d.decision}">${ic("check")} You ruled: ${h(rulingLabel(d.decision, f.status, kind))}</span><span>“${h(d.rationale)}”</span></div>`
      : `${recBlock(it)}<div class="ckd-go"><button class="btn primary" data-act="torule" data-cid="${h(cid)}">Rule on this flag ${ic("right")}</button></div>`) : ""}
    <div class="ckd-more"><button class="btn sm" data-act="fopen" data-cid="${h(cid)}" aria-expanded="${isOpen}">${ic(isOpen ? "up" : "down")} ${isOpen ? "Hide the full report" : "Full report: map, timeline, AAVS's reasoning, how it could be wrong, ask AAVS"}</button></div>
    ${isOpen ? `<div class="fl-body">${findingDetail(it)}</div>` : ""}</div>`;
}
function checksPage(p, r) {
  const its = items(), G = ckGroups(), open = openFlags().length;
  let k = S.ckTab || (G.flag.length ? "flag" : "all"); if (!G[k].length) k = "all";
  const list = G[k], sel = list.find((i) => i.claim.claim_id === S.ckSel) || list[0];
  const nChecks = its.reduce((a, i) => a + (i.finding?.checks_selected?.checks?.length || 0), 0);
  const runs = (p.runs || []).filter((x) => x.status === "complete");
  const next = open ? `<button class="btn primary lg" data-act="totriage" data-step="3">Next: rule on ${plural(open, "flag")} ${ic("right")}</button>`
    : `<button class="btn primary lg" data-step="4">${G.flag.length ? "Every flag is ruled" : "No flags"} · go to release ${ic("right")}</button>`;
  const tabs = CK_TABS.map(([key, t]) => `<button class="ck-tab k-${key} ${k === key ? "on" : ""}" role="tab" aria-selected="${k === key}" data-act="cktab" data-k="${key}" ${G[key].length ? "" : "disabled"}>${h(t)}<b>${G[key].length}</b></button>`).join("");
  return `<div class="fp ckp">
    <div class="fp-head"><div><span class="eyebrow">${pv("aavs")} Step 2 · What AAVS checked</span>
        <h2>${plural(its.length, "claim")} checked · ${G.flag.length ? `${plural(G.flag.length, "flag")} for your ruling` : "no flags"}</h2>
        <p class="ckp-lead">AAVS ${isAI(r.mode) ? "(Claude, read-only, under your access) " : ""}ran ${plural(nChecks, "check")} against the Station's records in ${dur(r.duration_s)}. Choose a tab, then a claim, to see what AAVS checked and what it found. AAVS recommends; <b>you rule in step 3.</b></p></div>
      <div class="fp-hact">${S.trace && isAI(r.mode) && !S.replay ? `<button class="btn" data-act="scan-replay" title="Play back AAVS's recorded read: every check it chose and why (about 15 seconds)">${ic("play")} Replay the scan</button>` : ""}${next}</div></div>
    ${S.replay ? scanReplayBar(r) : ""}
    <div class="ck-tabs" role="tablist">${tabs}</div>
    <p class="ck-tabnote">${h(CK_TABS.find((x) => x[0] === k)[2])}</p>
    <div class="ck-md"><div class="ck-list" role="tabpanel">${list.map((it) => ckRow(it, it === sel)).join("")}</div>
      <div class="ck-detail">${sel ? ckDetail(sel) : ""}</div></div>
    <details class="more-fold"><summary>${ic("down")} More: the big picture, the meeting on a timeline, and how AAVS worked</summary>
      ${bigPictureStrip()}${meetingClock()}${decisionsPanel(r)}${workLogCard(r)}${coverageGrid()}</details>
    <details class="more"><summary>Run again or open an earlier read</summary><div class="more-b">
      ${runs.length > 1 ? `<label>Earlier reads <select class="select" data-act="runsel">${runs.map((x) => `<option value="${x.run_id}" ${x.run_id === r.run_id ? "selected" : ""}>${h(fmtDate(x.started_at))} ${fmtTime(x.started_at)} · ${h(modeLabel(x.mode))}</option>`).join("")}</select></label>` : ""}
      ${can("run_validation") ? `<label>New read ${modeSelect()}</label><button class="btn" data-act="run">${ic("play")} Run again</button>` : ""}</div></details></div>`;
}

// What a ruling means, in plain words, so the choice is clear before it is made.
function rulingMeans(dec, it) {
  const s = it.finding?.status, pub = flagKind(it) === "public";
  if (dec === "confirmed") return pub ? "The report adds nothing new: it was public before the asset reported it. It stays on the asset's record." : s === "SIGNIFICANT_MATCH" ? "The concern stands and goes on the asset's record for the Chief and the CMO." : "The flag stands: the records contradict what the asset said. It goes on the asset's record for the Chief and the CMO.";
  if (dec === "dismissed") return pub ? "You judge the asset had it first-hand, not from the press, and say why. A second officer (the Chief) must agree before it counts." : "You judge the claim holds up despite the records, and say why. A second officer (the Chief) must agree before it counts.";
  return "Not settled yet: the Station checks further before relying on it. Held from the case officer until it is.";
}
function recBlock(it) {
  const f = it.finding || {}, rec = recOf(it), kind = flagKind(it);
  return `<div class="recb r-${rec.dec}"><div class="recb-h"><span class="recb-k">${pv("aavs")} AAVS recommends</span><b class="recb-dec r-${rec.dec}">${h(rulingLabel(rec.dec, f.status, kind))}</b></div>
    <dl class="recb-dl"><dt>Why</dt><dd>${h(rec.why)}</dd><dt>If you accept</dt><dd>${h(rulingMeans(rec.dec, it))}</dd></dl>
    <p class="recb-rule">${ic("info")} Set by a fixed rule on how strong the evidence is, never by the AI's opinion of the asset. The ruling is yours.</p></div>`;
}

// Step 3: your rulings. The flags on the left; the one you are on, with AAVS's recommendation and your decision, on the right.
function rulingCard(it, n, total) {
  const f = it.finding || {}, cid = it.claim.claim_id, d = lastRuling(it), kind = flagKind(it), rec = recOf(it), isOpen = S.fOpen === cid;
  const o = S.trOpen?.cid === cid ? S.trOpen : null, other = ["confirmed", "dismissed", "further_validation"].filter((k) => k !== rec.dec);
  const fx = factsOf(it), why = fx.filter((x) => x.tone === "against" || x.tone === "concern"), forx = fx.filter((x) => x.tone === "for");
  const li = (x) => `<li>${h(x.text)}${x.ids?.length ? ` <span class="fact-ids">${x.ids.map((i) => `<code>${h(i)}</code>`).join("")}</span>` : ""}</li>`;
  const decide = d
    ? `<div class="rc-done"><span class="pill ${d.decision}">${ic("check")} ${h(rulingLabel(d.decision, f.status, kind))}</span><span class="rc-why">“${h(d.rationale)}”</span>${secondReviewChip(f)}<button class="btn sm ghost" data-act="trdetail" data-cid="${h(cid)}">Change</button></div>`
    : o ? `<div class="tr-confirm"><label>Your ruling: <b>${h(rulingLabel(o.dec, f.status, kind))}</b> <span class="hint">${h(rulingMeans(o.dec, it))}</span></label>
        <textarea id="trr-${h(cid)}" rows="3" aria-label="Your reason">${h(draftReason(it, o.dec).trim())}</textarea>
        <div class="tr-cact"><span class="hint">Drafted from the records. Edit it: the reason is yours.</span><button class="btn sm" data-act="tropen" data-cid="${h(cid)}" data-tdec="${o.dec}">Cancel</button><button class="btn primary" data-act="trrecord" data-cid="${h(cid)}">${ic("check")} Record ruling</button></div></div>`
    : `${recBlock(it)}<div class="rc-btns"><button class="btn primary lg" data-act="tropen" data-cid="${h(cid)}" data-tdec="${rec.dec}">${ic("check")} Accept: ${h(rulingLabel(rec.dec, f.status, kind))}</button></div>
       <div class="rc-opts"><span class="rc-or">Or rule differently</span>${other.map((k) => `<button class="rc-opt" data-act="tropen" data-cid="${h(cid)}" data-tdec="${k}"><b>${h(rulingLabel(k, f.status, kind))}</b><span>${h(rulingMeans(k, it))}</span></button>`).join("")}</div>`;
  return `<div class="rc s-${f.status} ${d ? "ruled" : "todo"}" id="fl-${h(cid)}">
    <div class="rc-top"><span class="rc-n">Flag ${n} of ${total}</span><span class="badge s-${f.status}">${h(label(f.status))}</span>${meter(strength(it), false)}
      <span class="rc-res t-${f.status}">${h(kind === "public" ? "Already public before the asset reported it" : RESULT_LINE[f.status])}</span></div>
    <p class="ckd-claim">${h(it.claim.text)}</p>
    <div class="rc-r ${d ? "ruled" : "need"}"><span class="fd-k">${d ? `${ic("check")} Your ruling` : "Your ruling · decision required"}</span>${decide}</div>
    <div class="rc-ev"><div><span class="ckc-k">Why AAVS flagged it</span><ul class="rc-why-l">${why.map(li).join("") || `<li>${h(firstSentence(f.summary))}</li>`}</ul></div>
      ${forx.length ? `<div><span class="ckc-k">What supports the asset</span><ul class="rc-for-l">${forx.map(li).join("")}</ul></div>` : ""}
      <div><span class="ckc-k">How strong the evidence is</span><div class="fl-score">${scoreLine(it)}</div></div></div>
    <div class="ckd-more"><button class="btn sm" data-act="fopen" data-cid="${h(cid)}" aria-expanded="${isOpen}">${ic(isOpen ? "up" : "down")} ${isOpen ? "Hide the full report" : "Full report: every check, map, timeline, AAVS's reasoning, how it could be wrong"}</button></div>
    ${isOpen ? `<div class="fl-body">${findingDetail(it)}</div>` : ""}</div>`;
}
function rpSorted() {
  return items().filter(isFlag).sort((a, b) => (!!lastRuling(a) - !!lastRuling(b)) || strength(b).lvl - strength(a).lvl || importance(b).lvl - importance(a).lvl);
}
function rulingsPage() {
  const flags = items().filter(isFlag), open = openFlags().length, ruled = flags.length - open;
  if (!flags.length) return `<div class="col-wrap slim"><div class="card emptycard"><h3>AAVS raised no flags</h3><p>Nothing needs a ruling. Release the read to close it.</p><button class="btn primary" data-step="4">Go to release ${ic("right")}</button></div></div>`;
  const order = S.rpOrder && S.rpOrder.length === flags.length ? S.rpOrder.map((id) => flags.find((i) => i.claim.claim_id === id)).filter(Boolean) : rpSorted();
  S.rpOrder = order.map((i) => i.claim.claim_id);           // keep the order steady while you work through it
  const sel = order.find((i) => i.claim.claim_id === S.rpSel) || order.find((i) => !lastRuling(i)) || order[0], idx = order.indexOf(sel);
  const row = (it, i) => { const d = lastRuling(it), f = it.finding, kind = flagKind(it);
    return `<button class="rpr ${it === sel ? "on" : ""} ${d ? "done" : ""}" data-act="rpsel" data-cid="${h(it.claim.claim_id)}" aria-pressed="${it === sel}">
      <span class="rpr-n">${d ? ic("check") : i + 1}</span><span class="rpr-t"><b>${h(it.claim.text)}</b>
      <span>${d ? `Ruled: ${h(rulingLabel(d.decision, f.status, kind))}` : `AAVS recommends: ${h(rulingLabel(recOf(it).dec, f.status, kind))}`}</span></span></button>`; };
  return `<div class="fp rp">
    <div class="fp-head"><div><span class="eyebrow">${pv("you")} Step 3 · Your rulings</span>
        <h2>${open ? `${plural(open, "flag")} to rule on` : "Every flag has a ruling"}</h2>
        <p class="ckp-lead">${open ? "For each flag, read AAVS's recommendation and why, then <b>Accept</b> it or rule differently. AAVS drafts the reason from the records; you edit it and record it." : "Next, release your rulings to the case officer, the Chief of Station and the CMO."}</p>
        <div class="rp-prog"><span class="fs-prog"><i style="width:${Math.round((100 * ruled) / flags.length)}%"></i></span><b>${ruled} of ${flags.length} ruled</b></div></div>
      <div class="fp-hact">${open ? `<button class="btn ghost" data-step="2">${ic("back")} What AAVS checked</button>` : `<button class="btn primary lg" data-step="4">Go to release ${ic("right")}</button>`}</div></div>
    <div class="ck-md rp-md"><div class="ck-list rp-list">${order.map(row).join("")}</div>
      <div class="ck-detail">${rulingCard(sel, idx + 1, order.length)}
        <div class="rp-nav">${idx > 0 ? `<button class="btn sm ghost" data-act="rpsel" data-cid="${h(order[idx - 1].claim.claim_id)}">${ic("back")} Previous flag</button>` : "<span></span>"}
          ${idx < order.length - 1 ? `<button class="btn sm ghost" data-act="rpsel" data-cid="${h(order[idx + 1].claim.claim_id)}">Next flag ${ic("right")}</button>` : open ? "" : `<button class="btn primary" data-step="4">Go to release ${ic("right")}</button>`}</div></div></div>
  </div>`;
}

// ------------------------------------------------------------------ v4 (simplest): ONE packet page. Pathway, the meeting on a map, one list of findings
// (what AAVS found, where it came from, how far to trust it). Click a finding: a side panel with the evidence, AAVS's reasoning, Ask AAVS and your ruling.
const RESULT_SHORT = { DISCREPANCY: "Contradicted", SIGNIFICANT_MATCH: "Concern", CORROBORATED: "Supported", UNCHECKED: "Can't verify", NEEDS_CLARIFICATION: "Unclear" };
const resultShort = (it) => flagKind(it) === "public" ? "Already public" : RESULT_SHORT[it.finding?.status] || "";
const isUnc = (it) => ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(it.finding?.status);
function backing(it) {
  const f = it.finding || {}, seen = new Set(), want = f.status === "CORROBORATED" ? ["for"] : ["against", "concern"];
  const ids = new Set(factsOf(it).filter((x) => want.includes(x.tone)).flatMap((x) => x.ids));
  const all = (f.evidence || []).filter((e) => !seen.has(e.record_id) && seen.add(e.record_id));
  return ids.size ? all.filter((e) => ids.has(e.record_id)) : all;
}
function pkOrder() {
  const rank = { DISCREPANCY: 0, SIGNIFICANT_MATCH: 1, CORROBORATED: 2, NEEDS_CLARIFICATION: 3, UNCHECKED: 4 };
  return items().slice().sort((a, b) => (isFlag(b) - isFlag(a)) || (rank[a.finding?.status] ?? 9) - (rank[b.finding?.status] ?? 9) || strength(b).lvl - strength(a).lvl);
}
function srcList(it) {
  const ev = backing(it), by = {};
  ev.forEach((e) => (by[e.check] ||= []).push(e.record_id));
  const keys = Object.keys(by);
  if (!keys.length) return `<span class="pk-none">${isUnc(it) ? "No Station record covers this" : "—"}</span>`;
  return keys.map((k) => `<span class="pk-src ${k === "prior_reporting" ? "own" : ""}" title="${h(SRC_NAME[k] || k)}${k === "prior_reporting" ? ": the asset's own earlier words, not independent" : ""}">${ic(k)}<b>${h(SRC_NAME[k] || k)}</b><code>${by[k].map(h).join(", ")}</code></span>`).join("");
}
function trustCell(it) { return evBadge(it); }
function pkRow(it, n) {
  const f = it.finding || {}, cid = h(it.claim.claim_id), d = lastRuling(it), flag = isFlag(it), kind = flagKind(it);
  const rule = !flag ? "" : d ? `<span class="pill ${d.decision}">${ic("check")} ${h(rulingLabel(d.decision, f.status, kind))}</span>`
    : `<span class="pk-sug">AAVS suggests<br><b class="r-${recOf(it).dec}">${h(rulingLabel(recOf(it).dec, f.status, kind))}</b></span>`;
  return `<tr class="pk-row s-${f.status} ${flag && !d ? "todo" : ""} ${S.dw === it.claim.claim_id ? "on" : ""}" data-act="dwopen" data-cid="${cid}">
    <td class="pk-n">${n}</td>
    <td class="pk-f"><span class="badge s-${f.status}">${h(resultShort(it))}</span><b>${h(it.claim.text)}</b><span class="pk-found"><em class="pk-rl">Reason</em>${h(keyFinding(it))}</span></td>
    <td class="pk-s">${checkedTags(it)}</td>
    <td class="pk-t">${trustCell(it)}</td>
    ${flag ? `<td class="pk-r">${rule}<button class="btn sm ${d ? "ghost" : "primary"}" data-act="dwopen" data-cid="${cid}">${d ? "View" : "Review"}</button></td>` : `<td class="pk-r"><button class="btn sm ghost" data-act="dwopen" data-cid="${cid}">View</button></td>`}</tr>`;
}
function pkTable(title, sub, list, cls, start) {
  list = list.filter(catMatch);
  if (!list.length) return "";
  return `<section class="pk-sec ${cls}"><div class="pk-sh"><b>${title}</b><span>${sub}</span></div>
    <div class="tblwrap"><table class="pk-t"><thead><tr><th></th><th>Finding</th><th>What AAVS checked <span class="th-h">solid = records that count</span></th><th>Evidence strength</th><th>${cls === "flags" ? "Your ruling" : ""}</th></tr></thead>
    <tbody>${list.map((it, i) => pkRow(it, start + i + 1)).join("")}</tbody></table></div></section>`;
}
// The meeting on a map: every timed record with a place, numbered in time order, coloured by what it says about the asset's account.
function pkMap() {
  const evs = meetingEvents(), geo = evs.filter((e) => e.lat != null && e.lon != null);
  if (!geo.length) return "";
  const num = new Map(evs.map((e, i) => [e.id, i + 1])), hm = (t) => String(t).slice(11, 16), sel = evs.find((e) => e.id === S.mcSel);
  const row = (e) => `<button class="pkm-r t-${e.tone} ${sel?.id === e.id ? "on" : ""}" data-mc="${h(e.id)}"><i>${num.get(e.id)}</i><span class="pkm-t">${hm(e.t0)}${e.t1 ? `–${hm(e.t1)}` : ""}</span>
      <span class="pkm-w">${ic(e.check)}<b>${h(e.where || MC_LANE[e.check][0])}</b><em>${h(MC_LANE[e.check][0])}</em></span><span class="pkm-tone">${{ against: "Conflicts", concern: "Concern", for: "Supports", context: "Context" }[e.tone] || ""}</span></button>`;
  const counts = ["against", "concern", "for", "context"].map((t) => [t, evs.filter((e) => e.tone === t).length]).filter((x) => x[1]);
  return `<div class="card pk-map"><div class="pkm-h"><b>${ic("location_records")} The meeting on the map</b><span>${fmtDate(evs[0].t0)} · ${plural(evs.length, "record")} with a time, numbered in order</span>
      <span class="pkm-key">${counts.map(([t, n]) => `<span><i style="background:${MC_TONE[t][2]}"></i>${n} ${h(MC_TONE[t][0])}</span>`).join("")}</span></div>
    <div class="pkm-b"><div id="meet-map" data-pts="${h(JSON.stringify(geo.map((e) => ({ id: e.id, n: num.get(e.id), lat: e.lat, lon: e.lon, tone: e.tone, label: `${hm(e.t0)} · ${e.where}`, lane: MC_LANE[e.check][0] }))))}" data-sel="${h(sel?.id || "")}"></div>
      <div class="pkm-list">${evs.map(row).join("")}
        ${sel ? `<div class="pkm-sel t-${sel.tone}"><b>${hm(sel.t0)} · ${h(sel.where)}</b><p>${h(sel.what)}</p><p class="faint">Bears on: “${h(sel.claim)}”</p><button class="btn sm" data-act="dwopen" data-cid="${h(sel.cid)}">Open that finding ${ic("right")}</button></div>`
          : `<p class="pkm-hint">Click a pin or a row for the record. A record shows where a phone, a card or an observer was, not who carried it.</p>`}</div></div></div>`;
}
function pkRelease() {
  const its = items(), flags = its.filter(isFlag), open = openFlags().length, ruled = its.filter(lastRuling);
  const unsent = ruled.filter((it) => !lastRuling(it).release_to.length);
  if (!flags.length) return "";
  if (open) return `<div class="card pk-rel wait"><span class="pk-rn">3</span><div><b>Send your rulings</b><span>Rule on ${plural(open, "more flag")} first. ${ruled.length ? `${ruled.length} of ${flags.length} done.` : ""}</span></div></div>`;
  if (unsent.length) return `<div class="card pk-rel go"><span class="pk-rn">3</span><div><b>Every flag has a ruling. Send them on.</b>
      <span>Settled rulings go to the <b>case officer</b>, the <b>Chief</b> and the <b>CMO</b>; “can't tell yet” goes to the <b>CMO</b> and the <b>Chief</b> only. They see your ruling and reason, never the records.</span></div>
      <div class="pk-ra"><button class="btn primary lg" data-act="relask">${ic("check")} Send ${plural(unsent.length, "ruling")}</button><button class="linkbtn" data-act="relpick">Choose recipients for each</button></div></div>`;
  return `<div class="card pk-rel done"><span class="pk-rn">${ic("check")}</span><div><b>Rulings sent.</b><span>Next on the pathway: the Chief of Station decides the next meeting and the CMO decides the report.</span></div><div class="pk-ra"><button class="btn primary" data-act="switchto" data-u="u.cos">Continue as the Chief of Station ${ic("right")}</button><button class="linkbtn" data-act="relpick">Change recipients</button></div></div>`;
}
function packetPage(p, r) {
  const its = items(), order = pkOrder(), flags = order.filter(isFlag), ok = order.filter((i) => !isFlag(i) && i.finding?.status === "CORROBORATED"), un = order.filter((i) => !flags.includes(i) && !ok.includes(i));
  const open = openFlags().length, cable = (S.run.documents && Object.values(S.run.documents)) || [];
  const nChecks = its.reduce((a, i) => a + (i.finding?.checks_selected?.checks?.length || 0), 0);
  const dw = S.dw && its.find((i) => i.claim.claim_id === S.dw);
  const runs = (p.runs || []).filter((x) => x.status === "complete");
  if (S.replay) return `<div class="pk">${scanReplayBar(r)}</div>`;
  const unsent = its.filter(lastRuling).filter((it) => !lastRuling(it).release_to.length).length, ruled = flags.length - open;
  // v13: one call to action at the top, so the officer never hunts for the next step
  const cta = !flags.length ? "" : open ? `<button class="btn primary lg" data-act="pktab" data-k="rule">${ic("flag")} Rule on ${plural(open, "flag")} ${ic("right")}</button>`
    : unsent ? `<button class="btn primary lg" data-act="relask">${ic("send")} Send ${plural(unsent, "ruling")}</button>`
    : `<button class="btn primary lg" data-act="switchto" data-u="u.cos">Rulings sent · Continue as the Chief ${ic("right")}</button>`;
  const tab = S.pkTab || (open ? "overview" : "rule");
  const T = [["overview", "Overview", ""], ["rule", "Rule on flags", flags.length ? `${ruled}/${flags.length}` : ""], ["all", "All findings", its.length], ["how", "How AAVS worked", ""]];
  const tabs = `<div class="pk-tabs" role="tablist">${T.map(([k, t, n]) => `<button class="pk-tab ${tab === k ? "on" : ""}" role="tab" aria-selected="${tab === k}" data-act="pktab" data-k="${k}">${t}${n !== "" ? `<i>${n}</i>` : ""}</button>`).join("")}</div>`;
  const body = tab === "overview" ? `${pkBrief(flags, ok, un)}${pkMap()}`
    : tab === "rule" ? `${trustScale()}${open >= 2 && ruled >= 1 ? acceptRestCard(open) : ""}
      ${pkTable(`Flagged: rule on each`, "The records contradict these claims or raise a concern. Click one to see the evidence and rule.", flags, "flags", 0) || `<p class="hint">No flags in this packet.</p>`}${pkRelease()}`
    : tab === "all" ? `<div class="pk-bd">${catFilter(its)}
      ${S.catF && !its.some(catMatch) ? "" : S.catF ? `<p class="pk-shown">Showing ${its.filter(catMatch).length} of ${its.length} findings checked against <b>${h(CAT[S.catF][0])}</b>. <button class="linkbtn" data-act="catf" data-k="">Show all</button></p>` : ""}</div>
      ${pkTable(`<span class="pk-rn">1</span> Flagged`, "The records contradict these claims or raise a concern.", flags, "flags", 0)}
      ${pkTable(`<span class="pk-rn">2</span> Supported by the records`, "No ruling needed. Strength shows how much independent evidence backs each one.", ok, "ok", flags.length)}
      ${pkTable(`<span class="pk-rn">·</span> Couldn't be verified`, "No Station record covers these. They stay open questions, never treated as true.", un, "un", flags.length + ok.length)}`
    : `<div class="pk-how">${decisionsPanel(r)}${workLogCard(r)}${coverageGrid()}
      ${can("run_validation") ? `<div class="more-b">${runs.length > 1 ? `<label>Earlier reads <select class="select" data-act="runsel">${runs.map((x) => `<option value="${x.run_id}" ${x.run_id === r.run_id ? "selected" : ""}>${h(fmtDate(x.started_at))} ${fmtTime(x.started_at)} · ${h(modeLabel(x.mode))}</option>`).join("")}</select></label>` : ""}<label>New read ${modeSelect()}</label><button class="btn" data-act="run">${ic("play")} Run again</button></div>` : ""}</div>`;
  return `<div class="pk">
    <div class="pk-sum"><div class="pk-sum-t"><h2>${open ? `${plural(open, "flag")} need${open === 1 ? "s" : ""} your ruling` : flags.length ? (unsent ? "Every flag has a ruling: send them on" : "Rulings sent") : "No flags"}</h2>
        <p>AAVS ${isAI(r.mode) ? "(Claude, read-only) " : ""}checked ${plural(its.length, "claim")} from the case officer's cable and FIR with ${plural(nChecks, "query", "queries")} of the Station's records in ${dur(r.duration_s)}. It suggests; you rule.</p>
        <div class="pk-acts">${cta}${S.trace && isAI(r.mode) && !S.replay ? `<button class="btn" data-act="scan-replay">${ic("play")} Replay the scan</button>` : ""}
          ${cable.map((d) => `<button class="btn ghost" data-act="doc" data-doc="${h(d.doc_id)}" data-line="1">${ic("file")} ${d.doc_type === "OPS_CABLE" ? "Ops cable" : "FIR"}</button>`).join("")}</div></div>
      <div class="pk-stats"><div class="pk-st s-flag"><b>${flags.length}</b><span>flagged</span></div><div class="pk-st s-ok"><b>${ok.length}</b><span>supported</span></div><div class="pk-st s-un"><b>${un.length}</b><span>can't verify</span></div></div></div>
    ${tabs}${body}
    ${dw ? dwPanel(dw) : ""}</div>`;
}
// Demo pace: after ruling at least one flag by hand, accept AAVS's suggestion on the rest, each with its own drafted reason the officer can read and edit first.
function acceptRestCard(open) {
  return `<div class="card pk-accept"><div><b>${ic("bolt")} Rule on the other ${plural(open, "flag")} at once</b><span>Review AAVS's suggested ruling and a drafted reason for each, edit any of them, then record them together. Each is still your ruling, logged in your name.</span></div>
    <button class="btn" data-act="acceptrest">Review the suggestions</button></div>`;
}
function acceptRestModal() {
  const rest = items().filter((i) => isFlag(i) && !lastRuling(i));
  overlay(`<div class="modal accept-rest" role="dialog" aria-labelledby="ar-t"><header><h3 id="ar-t">Accept AAVS's suggestions on ${plural(rest.length, "flag")}</h3><button class="btn ghost icon" data-act="close">${ic("x")}</button></header>
    <div class="body"><p class="hint">Each ruling is yours: read the drafted reason and edit it if it doesn't say what you would. Every ruling is logged in your name; ruling quickly is also noted for the Chief.</p>
      ${rest.map((it) => { const rc = recOf(it), kind = flagKind(it);
        return `<div class="ar-i" data-fid="${h(it.finding.finding_id)}" data-dec="${rc.dec}"><div class="ar-h"><span class="pill ${rc.dec}">${h(rulingLabel(rc.dec, it.finding.status, kind))}</span><b>“${h(it.claim.text)}”</b></div>
          <textarea class="dk-note" rows="3">${h(draftReason(it, rc.dec).trim())}</textarea></div>`; }).join("")}
      <div class="ar-go"><button class="btn primary lg" data-act="acceptgo">${ic("check")} Record ${plural(rest.length, "ruling")}</button><button class="linkbtn" data-act="close">Cancel</button></div></div></div>`);
}
async function acceptRestGo() {
  const rows = [...document.querySelectorAll(".accept-rest .ar-i")];
  for (const row of rows) {
    if (row.classList.contains("ok")) continue;
    const it = items().find((i) => i.finding?.finding_id === row.dataset.fid), rationale = row.querySelector("textarea").value.trim();
    try { const r = await api(`/api/findings/${row.dataset.fid}/disposition`, { method: "POST", json: { decision: row.dataset.dec, rationale, release_to: [], batch: true } }); if (it) it.finding.dispositions = r.dispositions; row.classList.add("ok"); row.querySelector("textarea").disabled = true; }
    catch (e) { row.classList.add("err"); toast(e.message, true); return false; }
  }
  closeOverlays(); sentPop(`${plural(rows.length, "ruling")} recorded`, "Next: send them on with the button at the top"); await loadPackages(); S.pkTab = "rule"; renderMain(); return true;
}
// Your ruling for one flag: AAVS's suggestion with what it means, Accept, or another ruling; the reason is drafted from the records.
function decideBox(it) {
  const f = it.finding || {}, cid = it.claim.claim_id, d = lastRuling(it), kind = flagKind(it), rec = recOf(it);
  const o = S.trOpen?.cid === cid ? S.trOpen : null, other = ["confirmed", "dismissed", "further_validation"].filter((k) => k !== rec.dec);
  if (d && S.chg !== cid) return `<div class="rc-r ruled"><span class="fd-k">${ic("check")} Your ruling</span><div class="rc-done"><span class="pill ${d.decision}">${ic("check")} ${h(rulingLabel(d.decision, f.status, kind))}</span><span class="rc-why">“${h(d.rationale)}”</span>${secondReviewChip(f)}<button class="btn sm ghost" data-act="dwchange" data-cid="${h(cid)}">Change</button></div></div>`;
  const inner = o ? `<div class="tr-confirm"><label>Your ruling: <b>${h(rulingLabel(o.dec, f.status, kind))}</b> <span class="hint">${h(rulingMeans(o.dec, it))}</span></label>
        <textarea id="trr-${h(cid)}" rows="3" aria-label="Your reason">${h(draftReason(it, o.dec).trim())}</textarea>
        <div class="tr-cact"><span class="hint">Drafted from the records. Edit it: the reason is yours.</span><button class="btn sm" data-act="tropen" data-cid="${h(cid)}" data-tdec="${o.dec}">Cancel</button><button class="btn primary" data-act="trrecord" data-cid="${h(cid)}">${ic("check")} Record ruling</button></div></div>`
    : `${recBlock(it)}<div class="rc-btns"><button class="btn primary lg" data-act="tropen" data-cid="${h(cid)}" data-tdec="${rec.dec}">${ic("check")} Accept: ${h(rulingLabel(rec.dec, f.status, kind))}</button></div>
       <div class="rc-opts"><span class="rc-or">Or rule differently</span>${other.map((k) => `<button class="rc-opt" data-act="tropen" data-cid="${h(cid)}" data-tdec="${k}"><b>${h(rulingLabel(k, f.status, kind))}</b><span>${h(rulingMeans(k, it))}</span></button>`).join("")}</div>`;
  return `<div class="rc-r need"><span class="fd-k">Your ruling · decision required</span>${inner}</div>`;
}
function dwPanel(it) {
  const f = it.finding || {}, unc = isUnc(it), order = pkOrder(), i = order.indexOf(it), doc = S.run.documents[it.claim.doc_id];
  const vis = keyVisual(it), alts = f.alternatives || [], opens = f.uncertainties || [], n = (f.checks_selected?.checks || []).length;
  const nav = (j, t, icon) => j >= 0 && j < order.length ? `<button class="btn sm ghost" data-act="dwopen" data-cid="${h(order[j].claim.claim_id)}" title="${t}">${ic(icon)}</button>` : `<button class="btn sm ghost" disabled>${ic(icon)}</button>`;
  const fold = (key, title, sub, body, open) => body ? `<details class="dw-f" data-dwf="${key}" ${open ? "open" : ""} ${key === "why" ? 'id="dw-why"' : ""}><summary><b>${title}</b>${sub ? `<span>${sub}</span>` : ""}${ic("down")}</summary><div class="dw-fb">${body}</div></details>` : "";
  return `<div class="dw-scrim" data-act="dwclose"></div><aside class="dw" role="dialog" aria-label="Finding ${i + 1}">
    <div class="dw-h"><span class="badge s-${f.status}">${h(resultShort(it))}</span>
      <span class="dw-pos">${i + 1} of ${order.length}</span>${nav(i - 1, "Previous finding", "up")}${nav(i + 1, "Next finding", "down")}<button class="dw-x" data-act="dwclose" title="Close (Esc)">✕</button></div>
    <div class="dw-b">
      <div><span class="ckc-k">The asset said <button class="linkbtn ckd-src" data-act="doc" data-doc="${h(it.claim.doc_id)}" data-line="${it.claim.line_no}">${doc?.doc_type === "OPS_CABLE" ? "Ops cable" : "FIR"} line ${it.claim.line_no} ${ic("right")}</button></span><p class="ckd-claim">${h(it.claim.text)}</p></div>
      <div class="dw-found t-${f.status}"><div class="dw-fh"><span class="ckc-k">What AAVS found</span>${evBadge(it)}</div><p>${h(kind0(it))}</p></div>
      ${isFlag(it) ? decideBox(it) : ""}
      <section class="dw-s"><h4>Record types reviewed <span class="dw-sub">${plural(n, "check")} · click one for what it showed</span></h4>${typesReviewed(it)}</section>
      ${fold("why", unc ? "Why it can't be verified" : `Why “${strength(it).t} evidence”?`, "the records that counted and how reliable each type is", whyBox(it), S.dwWhy)}
      ${vis ? fold("vis", pingsOf(it).length ? "Where the phone was" : "The records on a timeline", "map and timeline", vis, false) : ""}
      ${fold("reason", "AAVS's reasoning", "its own words", f.summary ? `<p class="dw-p">${h(f.summary)}</p>` : "", false)}
      ${fold("wrong", "How this could be wrong", [alts.length && plural(alts.length, "innocent explanation"), opens.length && plural(opens.length, "open question")].filter(Boolean).join(" · "),
        alts.length || opens.length ? `${alts.length ? `<b class="t-ok">Innocent explanations to rule out</b><ul class="dw-ul">${alts.map((a) => `<li>${h(a)}</li>`).join("")}</ul>` : ""}${opens.length ? `<b class="t-match">What would settle it</b><ul class="dw-ul">${opens.map((a) => `<li>${h(a)}</li>`).join("")}</ul>` : ""}` : "", false)}
      ${askBox(it)}
    </div></aside>`;
}
const kind0 = (it) => (flagKind(it) === "public" ? "Already public before the asset reported it. " : "") + keyFinding(it);
async function releaseDefaults() {
  const rec = (d) => d.decision === "further_validation" ? ["cmo", "chief_of_station"] : ["case_officer", "cmo", "chief_of_station"];
  items().filter(lastRuling).forEach((it) => { const d = lastRuling(it); if (!d.release_to.length) S.relDraft[it.finding.finding_id] = rec(d).filter((r) => (S.session.releasable_roles || []).includes(r)); });
  return saveRelease();
}
document.addEventListener("toggle", (e) => { const t = e.target; if (t.classList?.contains("dw-f") && t.open && t.querySelector("#ping-map")) setTimeout(() => (S.leafletMap ? S.leafletMap.invalidateSize() : initLeafletMap()), 40); }, true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && S.dw) { S.dw = null; S.trOpen = null; S._keepScroll = true; renderMain(); } });

// ------------------------------------------------------------------ v5: a first-time viewer always sees what is happening and what to do next
// PROTOTYPE: the meeting the demo story turns on. Until its package is filed, every pathway shows it as "not filed yet".
const PENDING_MEETING = { "A-017": "2026-11-17" };
function pendingFiling() {
  return myComps().filter((a) => PENDING_MEETING[a] && !(S.packages || []).some((p) => p.asset_id === a && p.meeting_date === PENDING_MEETING[a]))
    .map((a) => ({ pending: true, package_id: null, asset_id: a, cryptonym: BRIEF_ASSETS[a]?.name || (S.myAssets || []).find((x) => x.asset_id === a)?.cryptonym || srcName(a), meeting_date: PENDING_MEETING[a], documents: [], route: {}, latest: null }));
}
function latestPkg(a) { return (S.packages || []).filter((p) => p.asset_id === a).sort((x, y) => String(y.meeting_date).localeCompare(String(x.meeting_date)))[0]; }
function nextStep() {
  const role = S.session.user.role, pk = S.packages || [], pend = pendingFiling();
  const nm = (p) => `${h(p.cryptonym || srcName(p.asset_id))} · ${h(fmtDate(p.meeting_date))}`;
  const card = (title, text, btn, tone) => `<div class="card next-step ${tone || ""}"><div class="ns-t"><span class="ns-k">Your next step</span><b>${title}</b><span>${text}</span></div>${btn || ""}</div>`;
  const open = (p, t) => `<button class="btn primary lg" data-pkg="${h(p.package_id)}">${t} ${ic("right")}</button>`;
  if (role === "case_officer") {
    if (pend.length) return card(`File your ${h(fmtDate(pend[0].meeting_date))} meeting`, "Upload the ops cable and the FIR you wrote after the meeting. AAVS and the station's validation officer check it next.", `<button class="btn primary lg" data-act="upload">${ic("upload")} Upload meeting package</button>`, "go");
    const fresh = (S.released || []).filter((r) => isNewRuling(r.finding_id) && !threadFor("finding", r.finding_id)).length;
    if (fresh) return card(`Read ${plural(fresh, "new ruling")} on your reporting`, "The station has ruled on claims from your meetings. Read each ruling and its reason, and reply if you have context.", `<button class="btn primary lg" data-act="jump" data-to="fb-need">Read the rulings ${ic("right")}</button>`, "go");
    const need = (S.released || []).filter((r) => coReplyState(r)[0] === "you").length;
    if (need) return card(`Reply to the station on ${plural(need, "ruling")}`, "The station ruled that these claims don't hold up. Re-debrief the asset, or reply with context the station may not have.", `<button class="btn primary lg" data-act="jump" data-to="fb-need">Go to replies ${ic("down")}</button>`, "go");
    return card("Nothing to do right now", "Your latest report is with the station. When the validation officer releases rulings to you, they appear below.");
  }
  if (role === "validation_officer") {
    // v13: follow the newest meeting (the one the demo is about); older packets only once it is done
    const by = pk.slice().sort((a, b) => String(b.meeting_date).localeCompare(String(a.meeting_date))), top = by[0];
    let p = by.find((x) => x.running); if (p) return card(`AAVS is reading ${nm(p)}`, "Watch it work: it pulls out each claim, picks which Station records can test it, and runs the checks.", open(p, "Watch the read"), "go");
    if (pend.length) return card("Waiting for the case officer", `The ${h(fmtDate(pend[0].meeting_date))} meeting with ${h(pend[0].cryptonym)} hasn't been filed yet. It appears here as soon as it is.`);
    p = by.find((x) => !x.latest); if (p) return card(`New packet: ${nm(p)}`, "The case officer filed it. Open it and run AAVS: it checks every claim against the Station's records (about 3 minutes).", open(p, "Open the packet"), "go");
    if (top?.latest?.open_flags) return card(`Rule on ${plural(top.latest.open_flags, "flag")}: ${nm(top)}`, "AAVS has checked the packet. Review each flag, then accept its suggested ruling or choose another.", open(top, "Open the packet"), "go");
    if (top?.latest && (top.latest.ruled || 0) > (top.latest.released || 0)) return card(`Send your rulings: ${nm(top)}`, "Every flag has a ruling. Send them to the case officer, the Chief and the CMO.", open(top, "Open the packet"), "go");
    if (top?.latest?.flags) { const older = by.slice(1).filter((x) => x.latest?.open_flags);
      return card(`Your rulings on ${nm(top)} are sent`, `Next on the pathway: the Chief of Station decides the next meeting.${older.length ? ` (${plural(older.reduce((a, x) => a + x.latest.open_flags, 0), "older flag")} from ${older.map((x) => h(fmtDate(x.meeting_date))).join(", ")} still wait${older.length === 1 ? "s" : ""} for you later.)` : ""}`,
        `<button class="btn primary lg" data-act="switchto" data-u="u.cos">Continue as the Chief ${ic("right")}</button>`, "go"); }
    p = by.find((x) => x.latest?.open_flags); if (p) return card(`Rule on ${plural(p.latest.open_flags, "flag")}: ${nm(p)}`, "AAVS has checked the packet. Review each flag, then accept its suggested ruling or choose another.", open(p, "Open the packet"), "go");
    return card("Nothing waiting on you", "New packets, flags to rule on and replies from the field appear here.");
  }
  const kind = role === "chief_of_station" ? "meeting" : "report";
  const what = kind === "meeting" ? "the next meeting" : "the intelligence report";
  for (const a of myComps()) {
    const pnd = pend.find((x) => x.asset_id === a); if (pnd) return card(`Waiting for the case officer: ${h(pnd.cryptonym)}`, `The ${h(fmtDate(pnd.meeting_date))} meeting hasn't been filed yet. After it is checked and ruled on, you decide ${what}.`);
    const p = latestPkg(a); if (!p) continue;
    if (p.route?.validated && !p.route?.[kind]) return card(`Decide ${what}: ${nm(p)}`, kind === "meeting" ? "Validation is finished. Choose Go, Go with conditions, Postpone or Stand down below, with a reason." : "Validation is finished. Choose Disseminate, Disseminate with a caveat, or Hold below.",
      `<button class="btn primary lg" data-act="scrollto" data-sel=".card.dk">Decide ${ic("down")}</button>`, "go");
    if (!p.route?.validated) return card(`Waiting on validation: ${nm(p)}`, `The validation officer is still ruling on this packet. You decide ${what} once the rulings are in${kind === "meeting" ? "; until then Go stays locked" : ""}.`);
  }
  return card("Nothing waiting on you", `Your ${kind === "meeting" ? "meeting" : "report"} decisions are up to date.`);
}
// The signed-in person, in one line.
function whoBar(extra = "") {
  const u = S.session.user, p = persona(u);
  return `<div class="who-bar">${avatarFor(u)}<div><b>${h(p.title)}</b><span>${h(p.job)}</span></div>${extra}</div>`;
}

// ------------------------------------------------------------------ v6: the case officer's feedback, grouped by meeting, with what each ruling means for them
const CO_DO = {
  confirmed: { DISCREPANCY: "Re-debrief the asset on this at your next meeting, or reply with context the station may not have.", SIGNIFICANT_MATCH: "The concern stands. Raise it carefully at the next meeting and reply with anything you know." },
  dismissed: "No action needed: the station checked it and it holds up.",
  further_validation: "The station is still checking. You will hear when it is settled.",
};
const coDo = (r) => typeof CO_DO[r.decision] === "string" ? CO_DO[r.decision] : (CO_DO[r.decision] || {})[r.status] || CO_DO.confirmed.DISCREPANCY;
function coReplyState(r) {
  const t = threadFor("finding", r.finding_id);
  if (!t) return r.decision === "dismissed" ? ["none", "No reply needed"] : ["you", "Not answered yet"];
  if (t.status !== "open") return ["done", "Resolved"];
  return t.waiting_on === "field" ? ["you", "The station is waiting for your reply"] : ["sent", "You replied · waiting for the station"];
}
function coNotesBoard() {
  const ns = notifications(), unread = ns.filter((n) => n.unread).length;
  return `<div class="card co-notes"><div class="co-notes-h"><b>${ic("bell")} Notifications</b>${unread ? `<span class="co-badge">${unread} new</span>` : `<span class="faint">all read</span>`}</div>
    ${ns.length ? `<div class="co-notes-l">${ns.slice(0, 7).map((n) => `<button class="co-note-i ${n.unread ? "unread" : ""} ${n.tone || ""}" ${n.fid ? `data-act="cofocus" data-fid="${h(n.fid)}"` : n.go}><span class="co-note-ic">${ic(n.icon || "info")}</span>
      <span class="co-note-t"><b>${h(n.title)}</b><span>${h(n.text || "")}</span></span><span class="co-note-d">${h(fmtDate(n.at))}</span></button>`).join("")}</div>` : `<p class="hint">Nothing yet. Rulings and messages from the station appear here.</p>`}
    <button class="linkbtn" data-view="followups">All conversations ${ic("right")}</button></div>`;
}
function coOverview() {
  const rel = S.released || [], st = rel.map((r) => coReplyState(r)[0]);
  const need = st.filter((x) => x === "you").length, sent = st.filter((x) => x === "sent").length, done = rel.length - need - sent, B = BRIEF_ASSETS[myComps()[0]] || {};
  const tile = (n, t, sub, cls, to) => `<button class="co-ov ${cls}" data-act="jump" data-to="${to}"><b>${n}</b><span>${t}</span><em>${sub}</em></button>`;
  return `<div class="co-ov-row">${tile(need, "Need your reply", need ? "the station is waiting on you" : "nothing waiting on you", need ? "hot" : "", "fb-need")}
    ${tile(sent, "With the station", "you replied: awaiting their answer", "", "fb-need")}
    ${tile(done, "Resolved", "settled, or no action needed", "ok", "fb-done")}
    ${B.nextShort ? tile(h(B.nextShort), "Next meeting", h(B.next.split(" · ").slice(1).join(" · ")), "", "as-co") : ""}</div>`;
}
// v11: the rulings that need the case officer (full cards) sit apart from the settled ones (one line each, open for detail).
function coFeedbackParts() {
  const rel = S.released || [], pk = S.packages || [];
  const meet = (r) => pk.find((p) => p.package_id === r.package_id)?.meeting_date || "";
  const MEAN = { confirmed: { DISCREPANCY: "The station's records contradict this.", SIGNIFICANT_MATCH: "The station's concern stands." }, dismissed: "Checked: it holds up.", further_validation: "Still being checked." };
  const mean = (r) => typeof MEAN[r.decision] === "string" ? MEAN[r.decision] : (MEAN[r.decision] || {})[r.status] || MEAN.confirmed.DISCREPANCY;
  const src = (r) => /fir/i.test(r.filename || r.doc_ref || "") ? "FIR" : "Ops cable";
  const btn = (r, st) => st === "none" ? "" : `<button class="btn sm ${st === "you" ? "primary" : ""}" data-act="fuopen" data-st="finding" data-sid="${h(r.finding_id)}" data-label="${h(r.claim_text)}" data-asset="${h(r.asset_id)}">${ic("chat")} ${st === "you" ? "Reply to the station" : "Open the conversation"}</button>`;
  const full = (r) => { const [st, stt] = coReplyState(r);
    return `<div class="cfb-r d-${r.decision}" id="fb-${h(r.finding_id)}">
      <div class="cfb-said"><span class="cfb-k">Meeting ${h(fmtDate(meet(r)))} · your asset said · ${h(src(r))} ${h(r.doc_ref || "")}${r.line_no ? `, line ${r.line_no}` : ""}</span><p class="cfb-q">“${h(r.claim_text)}”</p></div>
      <div class="cfb-stat"><span class="pill ${r.decision}">${h(rulingLabel(r.decision, r.status))}</span><span class="cfb-mean">${h(mean(r))}</span><span class="cfb-st s-${st}">${h(stt)}</span></div>
      <div class="cfb-why"><span>Station's reason</span><p>${h(r.rationale)}</p></div>
      <div class="cfb-do"><span>What to do</span><p>${h(coDo(r))}</p></div>
      <div class="cfb-reply">${btn(r, st)}</div></div>`; };
  const line = (r) => { const [st, stt] = coReplyState(r);
    return `<details class="cfd-r d-${r.decision}" id="fb-${h(r.finding_id)}"><summary><span class="pill ${r.decision}">${h(rulingLabel(r.decision, r.status))}</span><span class="cfd-q">“${h(r.claim_text)}”</span><span class="cfd-m">${h(fmtDate(meet(r)))}</span><span class="cfb-st s-${st}">${h(stt)}</span>${ic("down")}</summary>
      <div class="cfd-b"><div class="cfb-why"><span>Station's reason</span><p>${h(r.rationale)}</p></div><div class="cfb-do"><span>What to do</span><p>${h(coDo(r))}</p></div><div class="cfb-reply">${btn(r, st)}</div></div></details>`; };
  const byDate = (a, b) => String(meet(b)).localeCompare(String(meet(a))) || String(b.decided_at).localeCompare(String(a.decided_at));
  const open = rel.filter((r) => ["you", "sent"].includes(coReplyState(r)[0])).sort((a, b) => (coReplyState(a)[0] === "you" ? 0 : 1) - (coReplyState(b)[0] === "you" ? 0 : 1) || byDate(a, b));
  const settled = rel.filter((r) => !open.includes(r)).sort(byDate);
  const nYou = open.filter((r) => coReplyState(r)[0] === "you").length;
  const need = `<section class="co-sec need" id="fb-need"><div class="co-sec-h"><span class="co-sec-ic">${ic("chat")}</span><div><b>Needs your reply${open.length ? ` · ${open.length}` : ""}</b>
      <span>${rel.length ? "Station rulings on your asset's claims that are still open. You see the ruling and its reason, never the station's records." : "When the validation officer rules on a claim from your cables, it appears here."}</span></div>${nYou ? `<span class="co-badge">${nYou} waiting on you</span>` : ""}</div>
    ${open.length ? `<div class="cfb-list">${open.map(full).join("")}</div>` : `<p class="co-empty">${ic("check")} Nothing waiting on you.${settled.length ? " Settled rulings are listed further down." : ""}</p>`}</section>`;
  const done = settled.length ? `<section class="co-sec done" id="fb-done"><div class="co-sec-h"><span class="co-sec-ic ok">${ic("check")}</span><div><b>Resolved · ${settled.length}</b><span>Settled rulings, and claims that held up. Click one to see the station's reason and the conversation.</span></div></div>
    <div class="cfd-list">${settled.map(line).join("")}</div></section>` : "";
  return { need, done };
}
function coFeedback() {
  const rel = S.released || [], pk = S.packages || [];
  if (!rel.length) return `<div class="card cfb" id="feedback"><div class="cfb-h"><div><b>What the station said about your reporting</b><span>When the validation officer rules on a claim from your cables, the ruling and their reason appear here. Nothing has been released to you yet.</span></div></div></div>`;
  const groups = {};
  rel.forEach((r) => (groups[r.package_id] ||= []).push(r));
  const meet = (pid) => pk.find((p) => p.package_id === pid)?.meeting_date || "";
  const order = Object.keys(groups).sort((a, b) => String(meet(b)).localeCompare(String(meet(a))));
  const need = rel.filter((r) => coReplyState(r)[0] === "you").length;
  const MEAN = { confirmed: { DISCREPANCY: "The station's records contradict this.", SIGNIFICANT_MATCH: "The station's concern stands." }, dismissed: "Checked: it holds up.", further_validation: "Still being checked." };
  const mean = (r) => typeof MEAN[r.decision] === "string" ? MEAN[r.decision] : (MEAN[r.decision] || {})[r.status] || MEAN.confirmed.DISCREPANCY;
  const row = (r) => { const [st, stt] = coReplyState(r), src = /fir/i.test(r.filename || r.doc_ref || "") ? "FIR" : "Ops cable";
    return `<div class="cfb-r d-${r.decision}">
      <div class="cfb-said"><span class="cfb-k">Your asset said · ${h(src)} ${h(r.doc_ref || "")}${r.line_no ? `, line ${r.line_no}` : ""}</span><p class="cfb-q">“${h(r.claim_text)}”</p></div>
      <div class="cfb-stat"><span class="pill ${r.decision}">${h(rulingLabel(r.decision, r.status))}</span><span class="cfb-mean">${h(mean(r))}</span><span class="cfb-st s-${st}">${h(stt)}</span></div>
      <div class="cfb-why"><span>Station's reason</span><p>${h(r.rationale)}</p></div>
      <div class="cfb-do"><span>What to do</span><p>${h(coDo(r))}</p></div>
      ${st === "none" ? "" : `<div class="cfb-reply"><button class="btn sm ${st === "you" ? "primary" : ""}" data-act="fuopen" data-st="finding" data-sid="${h(r.finding_id)}" data-label="${h(r.claim_text)}" data-asset="${h(r.asset_id)}">${ic("chat")} ${st === "you" ? "Reply to the station" : "Open the conversation"}</button></div>`}</div>`; };
  return `<div class="card cfb" id="feedback">
    <div class="cfb-h"><div><b>What the station said about your reporting</b><span>When the validation officer rules on a claim from your cables, the ruling and their reason come here. You see the ruling, never the station's records.</span></div>
      ${need ? `<div class="cfb-n"><b>${need}</b><span>need${need === 1 ? "s" : ""} your reply</span></div>` : ""}</div>
    <div class="cfb-key"><span><i class="pill confirmed">Claim doesn't hold up</i> the records contradict what the asset told you: re-debrief them</span><span><i class="pill dismissed">Claim holds up</i> checked and fine: no action</span></div>
    ${order.map((pid, i) => { const g = groups[pid], n = g.filter((r) => coReplyState(r)[0] === "you").length, d = meet(pid);
      return `<details class="cfb-g" ${i === 0 ? "open" : ""}><summary><b>Meeting ${h(d ? fmtDate(d) : pid)}</b><span>${plural(g.length, "ruling")}${n ? ` · <em>${n} need${n === 1 ? "s" : ""} your reply</em>` : ""}</span><span class="cfb-ref">${h(g[0].doc_ref || "")}</span>${ic("down")}</summary>
        <div class="cfb-list">${g.map(row).join("")}</div></details>`; }).join("")}</div>`;
}

// ------------------------------------------------------------------ v7: record types with one name, colour and icon; a trust scale; "In brief"
const CAT = { location_records: ["Phone location", "#38bdf8", "Where the asset's phone was"], transit_records: ["Transit card", "#2dd4bf", "Where the asset's transit card was tapped"],
  ci_surveillance: ["Countersurveillance", "#f472b6", "What the Station's own team saw"], imagery: ["Station imagery", "#facc15", "Photos of named sites"],
  open_source: ["Press", "#4ade80", "What was public, and when"], cross_source: ["Other sources", "#fb923c", "What the Station's other sources reported"],
  prior_reporting: ["Asset's earlier reports", "#a78bfa", "What the asset said before (not independent)"] };
const CAT_ORDER = Object.keys(CAT);
function catTag(k, o = {}) {
  const c = CAT[k] || [SRC_NAME[k] || k, "#94a3b8", ""];
  return `<span class="cat ${o.off ? "off" : ""}" style="--c:${c[1]}" title="${h(c[2])}${o.off ? " · checked, nothing that bears on the claim" : ""}">${ic(k)}<b>${h(c[0])}</b>${o.ids?.length ? `<code>${o.ids.map(h).join(", ")}</code>` : ""}</span>`;
}
const checkedTypes = (it) => [...new Set((it.finding?.checks_selected?.checks || []).map((c) => c.check))];
function checkedTags(it) {
  const by = {}; backing(it).forEach((e) => (by[e.check] ||= []).push(e.record_id));
  const types = [...new Set([...Object.keys(by), ...checkedTypes(it)])];
  if (!types.length) return `<span class="pk-none">No Station source can test this</span>`;
  return types.sort((a, b) => !!by[b] - !!by[a]).map((k) => catTag(k, { ids: by[k], off: !by[k] })).join("");
}
function trustScale() {
  const bar = (l, d) => `<span class="evb ${d} l${l}"><span class="evb-bars">${[1, 2, 3].map((i) => `<i class="${i <= l ? "on" : ""}"></i>`).join("")}</span></span>`;
  return `<div class="pk-scale"><b>Evidence strength</b><span class="ps-note">how much evidence backs AAVS's finding, whichever way it points. The verdict badge says which way.</span>
    <span class="lv">${bar(3, "for")}<b>Fully verified</b><em>supported by two or more independent outside sources</em></span>
    <span class="l3">${bar(3, "for")}<b>Strong</b><em>two or more independent sources agree</em></span><span class="l2">${bar(2, "for")}<b>Moderate</b><em>one direct source, repeated records, or the asset's own earlier words</em></span>
    <span class="l1">${bar(1, "for")}<b>Limited</b><em>a single outside record: AAVS suggests "can't tell yet"</em></span><span>${bar(0, "none")}<b>Not verifiable yet</b><em>no record either way, never evidence against the claim</em></span></div>`;
}
function catFilter(its) {
  const k = S.catF || "", n = (c) => its.filter((i) => checkedTypes(i).includes(c)).length;
  return `<div class="pk-cats"><b>Record types</b><button class="cat-f ${!k ? "on" : ""}" data-act="catf" data-k="">All <i>${its.length}</i></button>
    ${CAT_ORDER.filter((c) => n(c)).map((c) => `<button class="cat-f ${k === c ? "on" : ""}" style="--c:${CAT[c][1]}" data-act="catf" data-k="${c}" title="${h(CAT[c][2])}">${ic(c)} ${h(CAT[c][0])} <i>${n(c)}</i></button>`).join("")}</div>`;
}
const catMatch = (it) => !S.catF || checkedTypes(it).includes(S.catF);

// ------------------------------------------------------------------ v8: evidence strength that never reads "unverified" as "false"
// Strength = how much backs AAVS's finding, in whichever direction. The bars take the finding's colour (green supports
// the claim, red contradicts it); a claim no record covers is "Not verifiable yet", in grey, never a weak verdict.
const dirOf = (it) => isUnc(it) ? "none" : it.finding?.status === "CORROBORATED" ? "for" : "against";
function evBadge(it, o = {}) {
  const st = strength(it), d = dirOf(it), cid = h(it.claim.claim_id);
  const why = o.why === false ? "" : `<button class="why-btn" data-act="whyopen" data-cid="${cid}" title="Why this rating: which records counted and how reliable each type is">Why?</button>`;
  if (d === "none") return `<span class="evb none"><span class="evb-bars"><i></i><i></i><i></i></span><span class="evb-t"><b>Not verifiable yet</b>${o.short ? "" : "<em>No record either way. Not evidence against the claim.</em>"}</span></span>`;
  return `<span class="evb ${d} l${st.lvl} ${st.verified ? "lv" : ""}"><span class="evb-bars">${[1, 2, 3].map((i) => `<i class="${i <= st.lvl ? "on" : ""}"></i>`).join("")}</span><span class="evb-t"><b>${st.verified ? `${ic("check")} Fully verified` : `${h(st.t)} evidence`}</b>${o.short ? "" : `<em>${d === "for" ? "supports the claim" : flagKind(it) === "public" ? "it was already public" : "against the claim"}</em>`}</span>${why}</span>`;
}
// Why a rating: the records that counted, how far each type can be relied on, and the rule that set it.
function whyBox(it) {
  const st = strength(it), ev = backing(it), by = {};
  ev.forEach((e) => (by[e.check] ||= []).push(e.record_id));
  if (isUnc(it)) return `<p class="dw-p">No Station record covers this claim, so AAVS cannot test it either way. It stays an open question: it is <b>not</b> evidence that the claim is false. Ask the case officer to clarify, or ask AAVS what record would settle it.</p>`;
  return `<p class="dw-p"><b>${h(st.t)} evidence ${dirOf(it) === "for" ? "for the claim" : flagKind(it) === "public" ? "that it was already public" : "against the claim"}.</b> ${h(st.why)}</p>
    <ul class="why-l">${Object.entries(by).map(([k, ids]) => `<li>${catTag(k, { ids })}<span class="rely">${h((SOURCE_RELY[k] || ["", ""])[0])}</span><span class="why-e">${h((SOURCE_RELY[k] || ["", ""])[1])}</span></li>`).join("")}</ul>
    <p class="why-rule">${ic("info")} The rule: <b>Strong</b> when two or more independent outside sources agree; <b>Moderate</b> for one direct source (the Station's own countersurveillance), repeated records, or the asset's own earlier words contradicting the claim; <b>Limited</b> for a single outside record. The asset's own earlier reports test consistency, not truth.</p>`;
}
// Each record type AAVS reviewed for a claim: how far that type can be relied on, and whether its records count.
function typesReviewed(it) {
  const f = it.finding || {}, checks = f.checks_selected?.checks || [], by = {};
  backing(it).forEach((e) => (by[e.check] ||= []).push(e.record_id));
  if (!checks.length) return `<p class="dw-p">No Station source can test this kind of claim, so AAVS ran no check.</p>`;
  return `<div class="tr-list">${checks.map((ck) => {
    const sig = ck.signals || [], ids = by[ck.check], found = sig.map((x) => x.text).join(" ") || (ck.records_returned ? `${plural(ck.records_returned, "record")} returned; none bears on the claim.` : "Nothing found.");
    const pr = ck.params || {}, win = pr.start && pr.end ? `${fmtTime(pr.start)}–${fmtTime(pr.end)}` : "";
    return `<details class="trv ${ids ? "counts" : "none"}"><summary>${catTag(ck.check, { off: !ids })}<span class="rely" title="${h((SOURCE_RELY[ck.check] || ["", ""])[1])}">${h((SOURCE_RELY[ck.check] || ["", ""])[0])}</span>
        <span class="trv-r">${ids ? `${plural(ids.length, "record")} count${ids.length === 1 ? "s" : ""}` : "nothing relevant"}</span>${ic("down")}</summary>
      <div class="trv-b">${win ? `<span class="ck-w">Searched ${win}</span>` : ""}<p>${h(found)}</p>${ids ? `<span class="fact-ids">${ids.map((i) => `<code>${h(i)}</code>`).join("")}</span>` : ""}${ck.reason ? `<p class="trv-why">${pv("aavs")} Why AAVS checked it: ${h(ck.reason)}</p>` : ""}</div></details>`; }).join("")}</div>`;
}
// "In brief" as separate cards, grouped; each opens the finding.
function briefCard(it) {
  const types = [...new Set(backing(it).map((e) => e.check))];
  return `<button class="bc s-${it.finding.status}" data-act="dwopen" data-cid="${h(it.claim.claim_id)}">
    <span class="bc-top"><span class="badge s-${it.finding.status}">${h(resultShort(it))}</span>${evBadge(it, { short: true, why: false })}</span>
    <span class="bc-claim">${h(it.claim.text)}</span>
    <span class="bc-types">${types.map((k) => catTag(k)).join("") || (isUnc(it) ? `<span class="pk-none">No Station record covers this</span>` : "")}</span></button>`;
}
function pkBrief(flags, ok, un) {
  const P = S.picture, lead = P?.headline ? wholeSentences(P.headline) : "";
  const grp = (cls, t, sub, list) => list.length ? `<div class="bg ${cls}"><div class="bg-h"><b>${t}</b><span>${sub}</span></div><div class="bg-cards">${list.map(briefCard).join("")}</div></div>` : "";
  return `<div class="card pk-brief"><div class="pkb-h"><b>In brief</b><span>Each card is one claim. Click it for everything behind it.</span></div>
    ${lead ? `<p class="pkb-lead">${pv("aavs")} ${h(lead)}</p>` : ""}
    ${grp("g-flag", `Flagged · ${flags.length}`, "the records disagree with the claim or raise a concern: you rule on these", flags)}
    ${grp("g-ok", `Supported · ${ok.length}`, "the records back the claim up", ok)}
    ${grp("g-un", `Not verifiable yet · ${un.length}`, "no Station record covers these: open questions, not evidence against the asset", un)}</div>`;
}

// ------------------------------------------------------------------ v9: the asset at a glance on every home, and the full profile one click away
// Portraits are AI-generated faces of people who do not exist (StyleGAN, thispersondoesnotexist.com), labelled as such wherever they appear.
// The drawn SVG below is the fallback for any asset without one.
const PHOTO = { "A-017": "/static/img/portraits/A-017.jpg", "A-022": "/static/img/portraits/A-022.jpg" };
const PORTRAIT = {
  "A-017": { bg: ["#c9cfd6", "#8e98a3"], skin: ["#f0c9a8", "#d9a27c", "#b97f5c"], lip: "#b9756a", hair: ["#4b3424", "#2c1d13"], iris: "#5b6b4a",
    suit: ["#3b4552", "#1f262f"], shirt: "#eef1f4", tie: ["#7b2f35", "#5a2027"], age: 42,
    hair_d: "M32.4 46.5 C30.4 36 31.6 26 38 21.4 C42.6 17.6 49 16.8 54.6 17.6 C62.4 18.8 68.6 24.6 69 33.4 C69.2 38 68.6 42.4 67.8 46.5 C67.2 40.6 66.2 36.4 64.2 33.6 C61.6 30.4 57.4 29.6 53.4 29.2 C48.4 28.6 43.6 27.6 40.4 26.2 C38.4 29.6 36.4 32 35.2 35.6 C34 38.8 33 42.4 32.4 46.5 Z",
    part: "M40.4 26.2 C44 22.2 50 20.6 56 21" },
  "A-022": { bg: ["#cfd3cb", "#8f978d"], skin: ["#e6b896", "#c98f6a", "#a46c4b"], lip: "#a8685c", hair: ["#9a958f", "#5e5a55"], iris: "#3f4a57",
    suit: ["#4a4f45", "#272a24"], shirt: "#dfe3e6", tie: null, age: 54, glasses: true, stubble: true, heavy: true,
    hair_d: "M32.4 46 C31 33 35 24 42 21.6 C46 22.6 49 25.2 50.4 24.6 C52 25.2 55 22.6 58.6 21.8 C65.6 24.4 69.4 33 67.8 46 C67 40 65.6 35.4 63.4 32.6 C62.4 30 60 28.6 57 28.4 C53 30.2 47 30.2 43.4 28.4 C40.2 28.6 38 30.2 36.8 32.6 C34.6 35.6 33.2 40 32.4 46 Z" },
};
let _pn = 0;
function portrait(aid, size = 64) {
  if (PHOTO[aid]) return `<img class="portrait photo" src="${PHOTO[aid]}" width="${size}" height="${size}" alt="AI-generated face of a fictional person (this person does not exist)" loading="lazy">`;
  const p = PORTRAIT[aid] || PORTRAIT["A-017"], u = `p${++_pn}`, [s0, s1, s2] = p.skin, w = p.heavy ? 1.06 : 1;
  const face = `M${50 - 17 * w} 44 C${50 - 17 * w} 28 41 20.5 50 20.5 C59 20.5 ${50 + 17 * w} 28 ${50 + 17 * w} 44 C${50 + 17.2 * w} 52 ${50 + 15.6 * w} 60 ${50 + 10.6 * w} 65.4 C${50 + 7 * w} 68.8 54 69.6 50 69.6 C46 69.6 ${50 - 7 * w} 68.8 ${50 - 10.6 * w} 65.4 C${50 - 15.6 * w} 60 ${50 - 17.2 * w} 52 ${50 - 17 * w} 44 Z`;
  const eye = (x, d) => `<path d="M${x - 3.6} 45.3 C${x - 2} 43.5 ${x + 2} 43.5 ${x + 3.6} 45.3 C${x + 2} 46.6 ${x - 2} 46.6 ${x - 3.6} 45.3 Z" fill="#f3ede6"/>
    <circle cx="${x + d}" cy="45.1" r="1.55" fill="${p.iris}"/><circle cx="${x + d}" cy="45.1" r=".7" fill="#141414"/><circle cx="${x + d + .5}" cy="44.6" r=".35" fill="#fff" opacity=".85"/>
    <path d="M${x - 3.8} 45.2 C${x - 2} 43.1 ${x + 2} 43.1 ${x + 3.8} 45.2" stroke="#3a2a22" stroke-width=".6" fill="none" stroke-linecap="round"/>
    <path d="M${x - 3.4} 43.6 C${x - 1.6} 42.4 ${x + 1.6} 42.4 ${x + 3.4} 43.6" stroke="${s2}" stroke-width=".5" fill="none" opacity=".7"/>
    <path d="M${x - 3} 46.6 C${x - 1} 47.6 ${x + 1.4} 47.6 ${x + 3} 46.7" stroke="${s2}" stroke-width=".5" fill="none" opacity="${p.age > 50 ? .9 : .55}"/>`;
  const brow = (x, m) => `<path d="M${x - 4.2 * m} ${41.4} C${x - 2 * m} 39.6 ${x + 1.5 * m} 39.5 ${x + 4.4 * m} 40.6" stroke="${p.hair[1]}" stroke-width="${p.heavy ? 1.9 : 1.5}" fill="none" stroke-linecap="round" opacity=".9"/>`;
  return `<svg class="portrait" viewBox="13 12 74 76" width="${size}" height="${size}" role="img" aria-label="Portrait of a fictional person (illustration)">
  <defs>
    <radialGradient id="${u}bg" cx="50%" cy="35%" r="75%"><stop offset="0" stop-color="${p.bg[0]}"/><stop offset="1" stop-color="${p.bg[1]}"/></radialGradient>
    <radialGradient id="${u}sk" cx="44%" cy="40%" r="62%"><stop offset="0" stop-color="${s0}"/><stop offset=".62" stop-color="${s1}"/><stop offset="1" stop-color="${s2}"/></radialGradient>
    <linearGradient id="${u}nk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${s2}"/><stop offset=".5" stop-color="${s1}"/></linearGradient>
    <linearGradient id="${u}hr" x1="0" y1="0" x2=".3" y2="1"><stop offset="0" stop-color="${p.hair[0]}"/><stop offset="1" stop-color="${p.hair[1]}"/></linearGradient>
    <linearGradient id="${u}su" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p.suit[0]}"/><stop offset="1" stop-color="${p.suit[1]}"/></linearGradient>
    <filter id="${u}soft" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation=".35"/></filter>
    <filter id="${u}blur"><feGaussianBlur stdDeviation="1.6"/></filter>
    <filter id="${u}grain"><feTurbulence type="fractalNoise" baseFrequency="1.4" numOctaves="2" seed="${aid === "A-022" ? 7 : 3}"/><feColorMatrix values="0 0 0 0 .5  0 0 0 0 .5  0 0 0 0 .5  0 0 0 .55 0"/></filter>
    <filter id="${u}stub"><feTurbulence type="fractalNoise" baseFrequency="2.6" numOctaves="1" seed="4"/><feColorMatrix values="0 0 0 0 .25  0 0 0 0 .22  0 0 0 0 .2  0 0 0 -1.4 1.05"/><feComposite in2="SourceGraphic" operator="in"/></filter>
    <clipPath id="${u}fc"><path d="${face}"/></clipPath><clipPath id="${u}hc"><path d="${p.hair_d}"/></clipPath>
  </defs>
  <rect x="0" y="0" width="100" height="100" fill="url(#${u}bg)"/><ellipse cx="${p.light ? 30 : 30}" cy="30" rx="34" ry="30" fill="#fff" opacity=".18" filter="url(#${u}blur)"/>
  <ellipse cx="50" cy="96" rx="48" ry="16" fill="#000" opacity=".18" filter="url(#${u}blur)"/>
  <g filter="url(#${u}soft)" style="filter:url(#${u}soft) saturate(.82) contrast(1.04)">
    <path d="M42 62 L42 74 C45 77 55 77 58 74 L58 62 Z" fill="url(#${u}nk)"/>
    <path d="M10 100 C12 88 20 81 34 77.4 C39 76 41.6 74.2 42.6 71.6 L50 86 L57.4 71.6 C58.4 74.2 61 76 66 77.4 C80 81 88 88 90 100 Z" fill="url(#${u}su)"/>
    <path d="M42 70.4 C44.6 73.2 55.4 73.2 58 70.4 L57.4 71.8 L50 90 L42.6 71.8 Z" fill="${p.shirt}"/>
    ${p.tie ? `<path d="M47.6 73.4 L52.4 73.4 L51.6 77.6 L48.4 77.6 Z" fill="${p.tie[0]}"/><path d="M48.4 77.4 L51.6 77.4 L53.4 93 L50 96.6 L46.6 93 Z" fill="url(#${u}su)" opacity="0"/><path d="M48.4 77.4 L51.6 77.4 L53.4 93 L50 96.6 L46.6 93 Z" fill="${p.tie[1]}"/>` : `<path d="M45.6 73 L50 78 L54.4 73" stroke="#b7bcc1" stroke-width=".6" fill="none"/>`}
    <path d="M42.6 71.6 L47.4 89 L39.4 100 M57.4 71.6 L52.6 89 L60.6 100" stroke="#11151a" stroke-width=".8" fill="none" opacity=".55"/>
    <path d="M42.6 71.6 L36 78 L44.6 83 L39 100 M57.4 71.6 L64 78 L55.4 83 L61 100" stroke="#fff" stroke-width=".35" fill="none" opacity=".12"/>
    <ellipse cx="${50 - 17.4 * w}" cy="47" rx="2.8" ry="5.6" fill="${s1}"/><ellipse cx="${50 + 17.4 * w}" cy="47" rx="2.8" ry="5.6" fill="${s1}"/>
    <path d="M${50 - 17.6 * w} 44.5 C${50 - 18.6 * w} 46 ${50 - 18.4 * w} 49 ${50 - 17 * w} 50" stroke="${s2}" stroke-width=".6" fill="none"/><path d="M${50 + 17.6 * w} 44.5 C${50 + 18.6 * w} 46 ${50 + 18.4 * w} 49 ${50 + 17 * w} 50" stroke="${s2}" stroke-width=".6" fill="none"/>
    <path d="${face}" fill="url(#${u}sk)"/>
    <g clip-path="url(#${u}fc)">
      <ellipse cx="${50 + 15 * w}" cy="50" rx="7" ry="16" fill="${s2}" opacity=".35" filter="url(#${u}blur)"/>
      <ellipse cx="50" cy="73" rx="12" ry="4" fill="${s2}" opacity=".5" filter="url(#${u}blur)"/>
      <ellipse cx="41" cy="53" rx="4.5" ry="3" fill="#d98a7a" opacity=".16" filter="url(#${u}blur)"/><ellipse cx="59" cy="53" rx="4.5" ry="3" fill="#d98a7a" opacity=".12" filter="url(#${u}blur)"/>
      <ellipse cx="47" cy="34" rx="7" ry="4" fill="#fff" opacity=".14" filter="url(#${u}blur)"/>
      ${p.stubble ? `<path d="M30 54 C34 62 40 70 50 71 C60 70 66 62 70 54 L70 76 L30 76 Z M44 60 C47 58.6 53 58.6 56 60 L56 58 C53 57 47 57 44 58 Z" fill="#2a2420" opacity=".55" filter="url(#${u}stub)"/>` : ""}
      ${p.age > 50 ? `<path d="M41 37.4 C46 36.4 54 36.4 59 37.4 M42.6 35.2 C47 34.4 53 34.4 57.4 35.2" stroke="${s2}" stroke-width=".45" fill="none" opacity=".7"/>` : `<path d="M43 37 C47 36.4 53 36.4 57 37" stroke="${s2}" stroke-width=".35" fill="none" opacity=".45"/>`}
    </g>
    ${brow(43, 1)}${brow(57, -1)}
    ${eye(43, .2)}${eye(57, -.2)}
    <path d="M49.4 46 C49 50.4 47.6 53.2 46.6 55" stroke="${s2}" stroke-width=".7" fill="none" opacity=".7" stroke-linecap="round"/>
    <path d="M46.2 55 C47.4 57 52.6 57 53.8 55 C53 56.2 51.6 56.4 50 56.2 C48.4 56.4 47 56.2 46.2 55 Z" fill="${s2}" opacity=".65"/>
    <ellipse cx="48" cy="55.7" rx=".9" ry=".5" fill="#3a2520" opacity=".6"/><ellipse cx="52" cy="55.7" rx=".9" ry=".5" fill="#3a2520" opacity=".6"/>
    <path d="M51 47 C51.6 50 52.2 52 52.6 53.4" stroke="#fff" stroke-width=".6" opacity=".22" fill="none"/>
    <path d="M${p.age > 50 ? 44.6 : 45.4} 57.6 C${p.age > 50 ? 43.4 : 44.4} 59 ${p.age > 50 ? 43.4 : 44.2} 60.6 ${p.age > 50 ? 44 : 44.8} 61.6" stroke="${s2}" stroke-width=".5" fill="none" opacity=".55"/>
    <path d="M${p.age > 50 ? 55.4 : 54.6} 57.6 C${p.age > 50 ? 56.6 : 55.6} 59 ${p.age > 50 ? 56.6 : 55.8} 60.6 ${p.age > 50 ? 56 : 55.2} 61.6" stroke="${s2}" stroke-width=".5" fill="none" opacity=".55"/>
    <path d="M45.4 60.6 C47.4 59.6 49 59.9 50 60.3 C51 59.9 52.6 59.6 54.6 60.6 C52.6 61.3 47.4 61.3 45.4 60.6 Z" fill="${p.lip}"/>
    <path d="M45.6 60.8 C47.6 63.2 52.4 63.2 54.4 60.8 C52.4 61.6 47.6 61.6 45.6 60.8 Z" fill="${p.lip}" opacity=".75"/>
    <path d="M45.4 60.7 C48 61.2 52 61.2 54.6 60.7" stroke="#5a3530" stroke-width=".45" fill="none"/>
    <path d="M47.5 64.6 C49 65.2 51 65.2 52.5 64.6" stroke="${s2}" stroke-width=".4" fill="none" opacity=".6"/>
    <path d="${p.hair_d}" fill="url(#${u}hr)"/>
    ${p.part ? `<path d="${p.part}" stroke="${p.hair[1]}" stroke-width=".5" fill="none" opacity=".8"/>` : ""}
    <path d="${p.hair_d}" fill="none" stroke="${p.hair[1]}" stroke-width="1.2" opacity=".35" filter="url(#${u}blur)"/>
    <g clip-path="url(#${u}hc)" stroke="${p.hair[0]}" stroke-width=".3" fill="none" opacity=".5">${Array.from({ length: 14 }, (_, i) => `<path d="M${32 + i * 2.6} ${40 - Math.abs(7 - i) * 1.2} C${34 + i * 2.6} 30 ${42 + i * 1.4} 23 ${50 + i * .6} 21"/>`).join("")}</g>
    ${p.glasses ? `<g fill="none" stroke="#2a2a2a" stroke-width=".9"><rect x="37.4" y="41.6" width="11" height="8" rx="2.6"/><rect x="51.6" y="41.6" width="11" height="8" rx="2.6"/><path d="M48.4 44.6 C49.4 43.6 50.6 43.6 51.6 44.6 M37.4 44 L33.2 43.2 M62.6 44 L66.8 43.2"/></g>
      <g fill="#fff" opacity=".12"><rect x="38" y="42.2" width="4" height="7" rx="2"/><rect x="52.2" y="42.2" width="4" height="7" rx="2"/></g>` : ""}
  </g>
  <rect width="100" height="100" filter="url(#${u}grain)" opacity=".16" style="mix-blend-mode:multiply"/>
  <rect width="100" height="100" fill="none" stroke="#000" stroke-opacity=".08"/>
</svg>`;
}

function assetStatus(aid) {
  const pk = (S.packages || []).filter((p) => p.asset_id === aid), open = pk.reduce((a, p) => a + (p.latest?.open_flags || 0), 0);
  const seesFlags = can("view_packet") || S.session.user.role === "chief_of_station";
  return { open, hold: seesFlags && (open > 0 || pk.some((p) => p.route && !p.route.validated)), seesFlags };
}
const canWatch = () => ["validation_officer", "chief_of_station"].includes(S.session?.user?.role);
const MV_KIND = { phone: ["Phone", "#38bdf8", "Personal phone"], work: ["Work phone", "#94a3b8", "Embassy-issued phone"], transit: ["Transit card", "#f59e0b", "Transit card tap"], ci: ["Countersurveillance", "#f87171", "Station countersurveillance"] };
const hm = (ts) => String(ts).slice(11, 16);
// The asset's movements are fetched once per sign-in (each fetch is a logged collection act), then shared by the banner and Live watch.
async function loadMoves(aid, watch = false) {
  if (!canWatch()) return null;
  (S.moves ||= {});
  // The home banner's fetch is logged once a day under its own name; opening Live watch is a collection act, logged every time.
  if (watch || !(aid in S.moves)) { if (!(aid in S.moves)) S.moves[aid] = null;
    try { S.moves[aid] = await api(`/api/assets/${aid}/movements${watch ? "" : "?purpose=banner"}`); } catch (_) { S.moves[aid] ||= { events: [], days: [] }; } }
  return S.moves[aid];
}
// What has happened to this asset lately, newest first. Location items appear only for the validation officer and Chief.
function assetUpdates(aid) {
  const out = [], B = BRIEF_ASSETS[aid] || {}, dd = (d) => fmtDate(d);
  for (const p of (S.packages || []).filter((x) => x.asset_id === aid)) {
    const r = p.route || {}, at = p.uploaded_at || p.meeting_date;
    out.push({ at, k: "file", t: `Case officer filed the ${dd(p.meeting_date)} meeting: ops cable and FIR` });
    if (r.read) out.push({ at, k: "aavs", t: `AAVS checked the ${dd(p.meeting_date)} meeting against the Station's records` });
    if (r.validated && (can("view_packet") || S.session.user.role === "chief_of_station")) out.push({ at, k: "ok", t: `Validation finished for the ${dd(p.meeting_date)} meeting` });
    if (r.meeting) out.push({ at: r.meeting.at, k: "cos", t: `Chief of Station: ${r.meeting.label || r.meeting.decision} for the next meeting` });
    if (r.report) out.push({ at: r.report.at, k: "cmo", t: `CMO: ${r.report.label || r.report.decision} (${dd(p.meeting_date)} report)` });
  }
  const mv = S.moves?.[aid];
  if (mv?.events?.length) {
    const lastDay = mv.days[mv.days.length - 1];
    mv.events.filter((e) => e.ts.startsWith(lastDay)).forEach((e) => out.push({ at: e.ts, k: e.kind, loc: true,
      t: e.kind === "ci" ? `Countersurveillance at ${e.near}: ${wholeSentences(e.detail).split(". ")[0]}.` : e.kind === "transit" ? `Transit card tapped at ${e.near} (${e.detail.split("· ")[1] || "transit"})` : `${MV_KIND[e.kind][2]} at ${e.near || "an unnamed spot"}` }));
  }
  out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  if (B.nextShort) out.splice(0, 0, { at: B.at, k: "next", t: `Next meeting ${B.next}`, next: true });
  return out.slice(0, 8);
}
const UP_IC = { file: "upload", aavs: "scan", ok: "check", cos: "shield", cmo: "send", phone: "pin", work: "pin", transit: "pin", ci: "alert", next: "clock" };
function upTicker(aid) {
  const items = assetUpdates(aid); if (!items.length) return "";
  return `<div class="up-tk" data-aid="${h(aid)}" data-i="0"><span class="up-live"><i></i>Latest</span>
    <div class="up-list">${items.map((u, i) => `<span class="up-i k-${u.k} ${i ? "" : "on"}">${ic(UP_IC[u.k] || "info")}<span class="up-when">${u.next ? "Upcoming" : `${h(fmtDate(u.at))}${String(u.at).length > 10 ? " " + h(hm(u.at)) : ""}`}</span><span class="up-t">${h(u.t)}</span>${u.loc ? `<em>location</em>` : ""}</span>`).join("")}</div>
    <span class="up-n">${items.length > 1 ? `<button class="linkbtn" data-act="upstep" data-d="-1" aria-label="Previous update">‹</button><b>1</b>/${items.length}<button class="linkbtn" data-act="upstep" data-d="1" aria-label="Next update">›</button>` : ""}</span></div>`;
}
function upStep(tk, d) {
  const its = tk.querySelectorAll(".up-i"); if (its.length < 2) return;
  const i = ((+tk.dataset.i || 0) + d + its.length) % its.length; tk.dataset.i = i;
  its.forEach((e, j) => e.classList.toggle("on", j === i)); const b = tk.querySelector(".up-n b"); if (b) b.textContent = i + 1;
}
setInterval(() => document.querySelectorAll(".up-tk").forEach((tk) => { if (!tk.matches(":hover")) upStep(tk, 1); }), 4500);
function assetFacts(aid) {
  const r = (S.myAssets || []).find((x) => x.asset_id === aid) || {}, f = r.file || {};
  const first = (s) => s ? String(s).split(/[.;:]|, (?=[a-z])/)[0] : "";
  const lives = /Lives at ([^.,]+(?:, [A-Z][a-z]+)?)/.exec(f.routine || "")?.[1];
  return [["Born", f.born], ["Lives", lives ? lives.replace("Na Hutich", "Na Hutích") : (aid === "A-022" ? "Žižkov, Prague" : "")], ["Family", first(f.family)],
    ["Motivation", first(f.motivation)], ["Paid", f.compensation ? first(f.compensation) : ""], ["Meetings", first(f.meetings)]].filter(([, v]) => v);
}
function assetStrip() {
  const mine = myComps(); if (!mine.length) return "";
  if (canWatch() && mine.some((a) => !(a in (S.moves || {})))) Promise.all(mine.map((a) => loadMoves(a))).then(() => { if (S.view === "home") renderMain(); });
  return `<div class="as-strip">${mine.map((a) => {
    const B = BRIEF_ASSETS[a] || {}, r = (S.myAssets || []).find((x) => x.asset_id === a) || {}, st = assetStatus(a), f = r.file || {};
    return `<div class="card as-card" style="--ac:${(ASSET_STYLE[a] || {}).color || "var(--accent)"}">
      <div class="as-top"><button class="as-pic" data-act="profile" data-aid="${h(a)}" title="Open full profile">${portrait(a, 104)}<em>AI-generated · not a real person</em></button>
      <div class="as-t"><span class="as-k">Your ${mine.length > 1 ? "source" : "asset"}</span><b>${h(B.name || r.cryptonym || a)} <span class="mono faint">${h(a)}</span></b>
        <span class="as-job">${h(B.job || r.cover_position || "")}</span>
        <span class="as-chips"><span class="chip ok">Active source</span>${B.recruited ? `<span class="chip">since ${h(B.recruited)}</span>` : ""}
          ${B.nextShort ? `<span class="chip ${st.hold ? "hold" : ""}">Next meeting ${h(B.nextShort)}${st.hold ? " · HOLD" : ""}</span>` : ""}${st.seesFlags && st.open ? `<span class="chip disc">${plural(st.open, "flag")} open</span>` : ""}</span></div></div>
      ${f.summary ? `<p class="as-sum">${h(f.summary)}</p>` : ""}
      ${assetFacts(a).length > 1 ? `<dl class="as-facts">${assetFacts(a).map(([k, v]) => `<div><dt>${h(k)}</dt><dd>${h(v)}</dd></div>`).join("")}</dl>` : ""}
      ${upTicker(a)}
      <div class="as-acts"><button class="btn sm" data-act="profile" data-aid="${h(a)}">${ic("user")} Full profile</button>
        ${canWatch() ? `<button class="btn sm" data-act="watch" data-aid="${h(a)}">${ic("pin")} Live watch</button>` : `<span class="as-lock">${ic("lock")} Location records stay with validation</span>`}</div></div>`; }).join("")}</div>`;
}
Object.assign(ICON, {
  pin: '<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0113 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  send: '<path d="M4 12l16-8-6 16-2.5-6.5L4 12z"/>',
  scan: '<path d="M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3"/><path d="M7 12h10"/>',
});

// ------------------------------------------------------------------ Live watch: where the Station's records place the asset, played back as a live feed
// Validation officer and Chief only (Guardrail 5). Records are synthetic and real; the "live" ticks after the last record are SIMULATED in the
// browser, labelled as such, and never stored or used by AAVS.
const W = { aid: null, day: null, t: 0, timer: null, map: null, layer: null, me: null, sim: [], speed: 1, playing: false };
const tsMin = (ts) => { const d = new Date(ts.replace(" ", "T") + "Z"); return d.getTime() / 60000; };
const minTs = (m) => new Date(m * 60000).toISOString().slice(0, 16).replace("T", " ");
function watchEvents() { const mv = S.moves?.[W.aid]; return (mv?.events || []).filter((e) => e.ts.startsWith(W.day)); }
function watchBounds() { const ev = watchEvents(); if (!ev.length) return [0, 0]; return [tsMin(ev[0].ts) - 20, tsMin(ev[ev.length - 1].ts) + 5]; }
const watchIsTonight = () => { const mv = S.moves?.[W.aid]; return mv && W.day === mv.days[mv.days.length - 1]; };
async function openWatch(aid) {
  const mine = myComps().filter(() => canWatch()); if (!mine.length) return go("home");
  W.aid = aid && mine.includes(aid) ? aid : W.aid && mine.includes(W.aid) ? W.aid : mine[0];
  await loadMoves(W.aid, true);
  const mv = S.moves[W.aid]; W.day = mv.days[mv.days.length - 1] || null; W.sim = [];
  S.view = "watch"; render(); watchPlay(true);
}
function watchPage() {
  if (!canWatch()) return `<div class="page narrow"><div class="card emptycard"><span class="glyph">${ic("lock")}</span><h3>Location records are not shown to this role</h3></div></div>`;
  const mv = S.moves?.[W.aid], B = BRIEF_ASSETS[W.aid] || {}, mine = myComps();
  if (!mv) return loading;
  const days = [...mv.days].reverse();
  return `<div class="page watch">
    <div class="page-head"><div><h1>${ic("pin")} Live watch <span class="sim-badge"><i></i>SIMULATED · synthetic records</span></h1>
      <p>Where the Station's records place <b>${h(B.name || W.aid)}</b> during an evening: their own phones, transit card and the countersurveillance team. Played back as a live feed. Only the validation officer and the Chief see this, and each view is logged.</p></div>
      ${mine.length > 1 ? `<div class="wt-assets">${mine.map((a) => `<button class="seg ${a === W.aid ? "on" : ""}" data-act="watch" data-aid="${h(a)}">${portrait(a, 28)}${h((BRIEF_ASSETS[a] || {}).name || a)}</button>`).join("")}</div>` : ""}</div>
    <div class="wt-days"><span>Evening</span>${days.map((d, i) => `<button class="seg ${d === W.day ? "on" : ""}" data-act="wtday" data-d="${d}">${i === 0 ? "Latest · " : ""}${h(fmtDate(d))}</button>`).join("")}</div>
    <div class="wt-grid">
      <div class="card wt-mapc"><div id="wt-map"></div>
        <div class="wt-legend">${Object.entries(MV_KIND).map(([k, [t, c]]) => `<span><i style="background:${c}"></i>${t}</span>`).join("")}<span><i class="sim"></i>Simulated tick</span></div></div>
      <div class="wt-side">
        <div class="card wt-clock"><div class="wt-now"><span class="wt-state" id="wt-state"></span><b id="wt-time">--:--</b><span id="wt-date">${h(fmtDate(W.day || ""))}</span></div>
          <div class="wt-where" id="wt-where"></div>
          <div class="wt-bar"><i id="wt-prog"></i></div>
          <div class="wt-ctl"><button class="btn sm" data-act="wtplay" id="wt-pp">${ic("pause")} Pause</button><button class="btn sm ghost" data-act="wtrestart">${ic("refresh")} Replay evening</button>
            <button class="btn sm ghost" data-act="wtspeed" id="wt-sp">Speed 1×</button></div></div>
        <div class="card wt-feedc"><div class="panel-h"><b>Feed</b><span class="faint">newest first · click to find on the map</span></div><ol class="wt-feed" id="wt-feed"></ol></div>
      </div></div>
    <p class="hint wt-note">${ic("info")} A phone record shows where the <b>phone</b> was, not who carried it. ${W.aid === "A-017" ? "AMBERLINE says they leave their phone at home before meetings, so a phone at home while their transit card is used across town is what their account predicts." : "TINDERBOX says they leave their phone in the parked mission vehicle before meetings."} Ticks marked <b>simulated</b> are generated in your browser for the demo and are not Station records.</p>
  </div>`;
}
function initWatch() {
  if (W.map) { try { W.map.remove(); } catch (_) {} W.map = null; }
  const el = $("#wt-map"); if (!el || typeof L === "undefined") return;
  const esri = "https://server.arcgisonline.com/ArcGIS/rest/services/";
  W.map = L.map(el, { scrollWheelZoom: false, keyboard: false });
  L.tileLayer(esri + "Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", { attribution: "Tiles &copy; Esri", maxZoom: 18, maxNativeZoom: 16 }).addTo(W.map);
  L.tileLayer(esri + "Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", { maxZoom: 18, maxNativeZoom: 16 }).addTo(W.map);
  el.classList.add("map-dark");
  const pts = watchEvents().filter((e) => e.lat).map((e) => [e.lat, e.lon]);
  if (pts.length) W.map.fitBounds(pts, { padding: [50, 50], maxZoom: 15 }); else W.map.setView([50.085, 14.42], 13);
  W.layer = L.layerGroup().addTo(W.map); W.me = null;
  watchDraw();
}
function watchDraw() {
  const ev = watchEvents(), seen = ev.filter((e) => tsMin(e.ts) <= W.t), [a, b] = watchBounds();
  const timeEl = $("#wt-time"); if (!timeEl) return watchStop();
  timeEl.textContent = minTs(W.t).slice(11);
  const live = W.t >= b && watchIsTonight();
  $("#wt-state").innerHTML = live ? `<i class="live"></i>LIVE · simulated` : W.t >= b ? "End of records" : W.playing ? `<i class="rp"></i>Replaying` : "Paused";
  $("#wt-prog").style.width = `${Math.min(100, ((W.t - a) / Math.max(1, b - a)) * 100)}%`;
  const ph = [...seen].reverse().find((e) => e.kind === "phone"), lastAny = seen[seen.length - 1];
  $("#wt-where").innerHTML = ph ? `<span class="wt-k" style="--c:${MV_KIND.phone[1]}">Phone</span> ${h(ph.near || "unnamed spot")} <span class="faint">since ${h(hm(ph.ts))}</span>`
    + (lastAny && lastAny !== ph ? `<br><span class="wt-k" style="--c:${MV_KIND[lastAny.kind][1]}">${h(MV_KIND[lastAny.kind][0])}</span> ${h(lastAny.near || "")} <span class="faint">at ${h(hm(lastAny.ts))}</span>` : "") : `<span class="faint">No record yet this evening</span>`;
  const sims = W.sim.filter((s) => s.m <= W.t);
  const feed = [...seen.map((e) => ({ ...e, m: tsMin(e.ts) })), ...sims].sort((x, y) => y.m - x.m);
  const grew = feed.length > (W.shown || 0); W.shown = feed.length;      // animate an item only when it first arrives, not on every tick
  $("#wt-feed").innerHTML = feed.map((e, i) => e.sim
    ? `<li class="wf sim ${!i && grew ? "new" : ""}"><span class="wf-t">${h(minTs(e.m).slice(11))}</span><span class="wf-k" style="--c:#64748b">Simulated</span><span class="wf-x">Phone still at ${h(e.near || "the same spot")}. <em>Generated for the demo, not a Station record.</em></span></li>`
    : `<li class="wf k-${e.kind} ${!i && grew ? "new" : ""}" data-act="wtfly" data-lat="${e.lat || ""}" data-lon="${e.lon || ""}"><span class="wf-t">${h(hm(e.ts))}</span><span class="wf-k" style="--c:${MV_KIND[e.kind][1]}">${h(MV_KIND[e.kind][0])}</span>
      <span class="wf-x"><b>${h(e.near || "Unnamed spot")}</b>${e.kind === "ci" ? `<span>${h(e.detail)}</span>` : e.kind === "transit" ? `<span>${h(e.detail)}</span>` : ""}<code>${h(e.ref)}</code></span></li>`).join("") || `<li class="wf empty">Waiting for the first record…</li>`;
  if (!W.map) return;
  W.layer.clearLayers();
  const trail = seen.filter((e) => e.kind === "phone").map((e) => [e.lat, e.lon]);
  if (trail.length > 1) L.polyline(trail, { color: MV_KIND.phone[1], weight: 3, opacity: .55, dashArray: "6 6" }).addTo(W.layer);
  seen.filter((e) => e.lat).forEach((e) => {
    const [t, c] = MV_KIND[e.kind];
    const mk = e.kind === "ci" ? L.marker([e.lat, e.lon], { keyboard: false, icon: L.divIcon({ className: "", iconSize: [26, 26], iconAnchor: [13, 13], html: `<div class="wt-ci">${ic("ci_surveillance")}</div>` }) })
      : L.circleMarker([e.lat, e.lon], { radius: e.kind === "phone" ? 6 : 7, color: "#0b1220", weight: 2, fillColor: c, fillOpacity: 1 });
    mk.bindTooltip(`${hm(e.ts)} · ${t} · ${e.near || ""}`).addTo(W.layer);
  });
  if (ph) {
    const sim = sims[sims.length - 1], pos = sim ? [sim.lat, sim.lon] : [ph.lat, ph.lon];
    L.marker(pos, { keyboard: false, icon: L.divIcon({ className: "", iconSize: [26, 26], iconAnchor: [13, 13], html: `<div class="wt-me ${live ? "live" : ""}"></div>` }) })
      .bindTooltip(`Phone · ${ph.near || ""}`, { direction: "top" }).addTo(W.layer);
  }
}
function watchTick() {
  const [, b] = watchBounds();
  if (W.t < b) { W.t = Math.min(b, W.t + 1); watchDraw(); if (W.t >= b && watchIsTonight()) watchPlay(false); return; }
  if (!watchIsTonight()) { W.playing = false; watchStop(); return watchDraw(); }
  // After the last real record: a simulated "live" tick every few minutes, jittered around the last phone position.
  W.t += 1;
  const ph = [...watchEvents()].reverse().find((e) => e.kind === "phone");
  if (ph && (W.t - b) % 6 === 0) W.sim.push({ sim: true, m: W.t, lat: ph.lat + (Math.random() - .5) * 0.0003, lon: ph.lon + (Math.random() - .5) * 0.0004, near: ph.near });
  watchDraw();
}
function watchStop() { clearInterval(W.timer); W.timer = null; }
function watchPlay(fromStart) {
  watchStop();
  if (fromStart) { W.t = watchBounds()[0]; W.sim = []; W.shown = 0; }
  W.playing = true;
  const [, b] = watchBounds();
  W.timer = setInterval(() => { if (S.view !== "watch" || !$("#wt-time")) return watchStop(); watchTick(); }, W.t >= b ? 1000 : 110 / W.speed);
  const pp = $("#wt-pp"); if (pp) pp.innerHTML = `${ic("pause")} Pause`;
}
function watchAct(act, t) {
  if (act === "watch") { closeOverlays(); return openWatch(t.dataset.aid); }
  if (act === "wtday") { W.day = t.dataset.d; W.sim = []; render(); return watchPlay(true); }
  if (act === "wtrestart") { return watchPlay(true); }
  if (act === "wtplay") { if (W.timer) { watchStop(); W.playing = false; t.innerHTML = `${ic("play")} Play`; watchDraw(); } else watchPlay(false); return; }
  if (act === "wtspeed") { W.speed = W.speed === 1 ? 3 : W.speed === 3 ? 0.5 : 1; t.textContent = `Speed ${W.speed}×`; if (W.timer) watchPlay(false); return; }
  if (act === "wtfly" && t.dataset.lat && W.map) W.map.flyTo([+t.dataset.lat, +t.dataset.lon], 16, { duration: .6 });
  if (act === "upstep") upStep(t.closest(".up-tk"), +t.dataset.d);
}

// Places the case officer already knows from their own file and cables (not Station location records).
const CO_PLACES = {
  "A-017": [{ n: "Home · Na Hutích (Dejvice)", lat: 50.1003, lon: 14.3968, c: "#a78bfa", d: "left" }, { n: "Work · Russian embassy", lat: 50.0997, lon: 14.4045, c: "#94a3b8", d: "right" }, { n: "Meetings · safe house SH-VINOHRADY", lat: 50.0772, lon: 14.4425, c: "#f59e0b", d: "left" }],
  "A-022": [{ n: "Home · Žižkov", lat: 50.083, lon: 14.453, c: "#a78bfa", d: "bottom" }, { n: "Parks at · Holešovice Market", lat: 50.099, lon: 14.444, c: "#94a3b8" }, { n: "Meetings · Karlín", lat: 50.0925, lon: 14.45, c: "#f59e0b" }],
};
async function profileModal(aid) {
  if (!S.myAssets) await loadMyAssets();
  const B = BRIEF_ASSETS[aid] || {}, r = (S.myAssets || []).find((x) => x.asset_id === aid) || {}, f = r.file || {}, st = assetStatus(aid);
  const canLoc = ["validation_officer", "chief_of_station"].includes(S.session.user.role);
  let seen = null; if (canLoc) { try { seen = await api(`/api/assets/${aid}/last-seen`); } catch (_) { seen = null; } }
  const kv = (rows) => `<dl class="pf-kv">${rows.filter(([, v]) => v).map(([k, v]) => `<dt>${h(k)}</dt><dd>${h(v)}</dd>`).join("")}</dl>`;
  const tl = (rows) => rows?.length ? `<ol class="af-tl">${rows.map(([d, t]) => `<li><span class="mono">${h(d)}</span><span>${h(t)}</span></li>`).join("")}</ol>` : "";
  const sec = (t, body) => body ? `<section class="pf-s"><h4>${t}</h4>${body}</section>` : "";
  overlay(`<div class="modal profile" role="dialog" aria-labelledby="pf-t"><header><div class="pf-h">${portrait(aid, 88)}<div><span class="as-k">Asset profile · ${h(aid)}</span><h3 id="pf-t">${h(B.name || r.cryptonym || aid)}</h3>
        <span class="as-job">${h(B.job || r.cover_position || "")}</span>
        <span class="as-chips"><span class="chip ok">Active source</span>${B.recruited ? `<span class="chip">recruited ${h(B.recruited)}</span>` : ""}${B.next ? `<span class="chip ${st.hold ? "hold" : ""}">Next meeting: ${h(B.next)}${st.hold ? " · HOLD" : ""}</span>` : ""}</span></div></div>
      <button class="btn ghost icon" data-act="close">${ic("x")}</button></header>
    <div class="body pf-b">
      ${f.summary ? `<p class="pf-sum">${h(f.summary)}</p>` : ""}
      <div class="pf-grid"><div>
        ${sec("Personal", kv([["Born", f.born], ["Family", f.family], ["Temperament", f.temperament]]))}
        ${sec("How they were recruited, and why they report", kv([["Recruitment", f.recruitment], ["Motivation", f.motivation], ["Payments", f.compensation]]))}
        ${sec("Access, as the Station understands it", kv([["Access", f.access || B.access], ["What they report", B.reports]]))}
        ${sec("Routine and tradecraft", kv([["Routine", f.routine], ["Devices", f.devices], ["Tradecraft", f.tradecraft || B.tradecraft], ["How you meet", B.meets], ["Meetings", f.meetings]]))}
      </div><div>
        ${canLoc ? sec("Last known location", seen ? `<div id="prof-loc" data-lat="${seen.lat}" data-lon="${seen.lon}" data-label="${h(seen.near || "")}"></div>
            <p class="pf-loc"><b>${h(seen.near || `${(+seen.lat).toFixed(4)}, ${(+seen.lon).toFixed(4)}`)}</b> · ${h(fmtDate(seen.ts))} ${h(String(seen.ts).slice(11, 16))}<br><span>From phone record <code>${h(seen.ping_id)}</code> (${h(seen.description)}). It shows where the phone was, not who carried it. This view was logged as a collection act.</span></p><button class="btn sm" data-act="watch" data-aid="${h(aid)}">${ic("pin")} Open Live watch</button>` : `<p class="hint">No location record held.</p>`)
          : isField() && CO_PLACES[aid] ? sec("Where you meet", `<div id="prof-loc" data-pts='${h(JSON.stringify(CO_PLACES[aid]))}'></div>
            <p class="pf-loc"><span>From your own asset file and meeting cables: where the asset lives, works and meets you. The Station's location records (phone, transit, countersurveillance) stay with validation and are never shown to case officers.</span></p>`)
          : `<section class="pf-s"><h4>Location</h4><p class="hint">${ic("lock")} Location records are not shown to this role.</p></section>`}
        ${sec("Career", tl(f.career))}
        ${sec("Known contacts", f.contacts?.length ? `<ul class="af-ul">${f.contacts.map((x) => `<li>${h(x)}</li>`).join("")}</ul>` : "")}
        ${sec("Past testing", tl(f.testing))}
        ${f.watch_points ? sec(`${ic("alert")} Station watch points`, `<ul class="af-ul af-w">${f.watch_points.map((x) => `<li>${h(x)}</li>`).join("")}</ul>`) : ""}
      </div></div>
      ${isField() ? `<section class="pf-s"><h4>Your recent meetings</h4>${coIntro().replace(/<div class="card co-intro">/g, '<div class="co-intro">')}</section>` : ""}
      <p class="hint pf-note">${ic("info")} Fictional training scenario: every person, record and report is invented. The photo is an AI-generated face: this person does not exist.</p></div></div>`);
  let tries = 0;
  const initLoc = () => { const el = $("#prof-loc"); if (!el || typeof L === "undefined") return;
    if (el._leaflet_id) return;
    if (!el.offsetWidth || !el.offsetHeight) { if (++tries < 40) setTimeout(initLoc, 100); return; }     // wait until the pop-up has its size
    const m = L.map(el, { scrollWheelZoom: false, keyboard: false, zoomControl: true }), esri = "https://server.arcgisonline.com/ArcGIS/rest/services/";
    L.tileLayer(esri + "Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", { attribution: "Tiles &copy; Esri", maxZoom: 18, maxNativeZoom: 16 }).addTo(m);
    L.tileLayer(esri + "Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", { maxZoom: 18, maxNativeZoom: 16 }).addTo(m);
    if (el.dataset.pts) {      // case officer: their own known places, labelled
      const pts = JSON.parse(el.dataset.pts);
      pts.forEach((q) => L.circleMarker([q.lat, q.lon], { radius: 8, color: "#fff", weight: 2, fillColor: q.c, fillOpacity: 1 }).addTo(m).bindTooltip(q.n, { permanent: true, direction: q.d || "top", offset: q.d === "left" ? [-8, 0] : q.d === "right" ? [8, 0] : q.d === "bottom" ? [0, 8] : [0, -8], className: "pf-tip" }));
      m.fitBounds(pts.map((q) => [q.lat, q.lon]), { paddingTopLeft: [190, 40], paddingBottomRight: [60, 30] });
    } else {
      L.circleMarker([+el.dataset.lat, +el.dataset.lon], { radius: 9, color: "#fff", weight: 2, fillColor: "#38bdf8", fillOpacity: 1 }).addTo(m).bindTooltip(el.dataset.label || "Last phone record");
      m.setView([+el.dataset.lat, +el.dataset.lon], 15);
    } el.classList.add("map-dark"); [250, 700, 1500].forEach((t) => setTimeout(() => m.invalidateSize(), t)); };
  setTimeout(initLoc, 80);
}

// ------------------------------------------------------------------ v2: briefing view (one answer, one visual, details folded)
document.addEventListener("click", (e) => { if (!e.target.closest?.(".tab-more")) document.querySelectorAll(".more-menu").forEach((m) => (m.hidden = true)); }, true);
document.addEventListener("toggle", (e) => {
  const t = e.target;
  if (t.classList?.contains("more-fold")) { S.openDetails = t.open; if (t.open) setTimeout(() => initLeafletMap(), 30); }
  if (t.classList?.contains("acc")) { (S.acc ||= {})[t.dataset.acc] = t.open; if (t.open && t.querySelector("#ping-map")) setTimeout(() => { if (S.leafletMap) S.leafletMap.invalidateSize(); else initLeafletMap(); }, 40); }
}, true);
document.addEventListener("click", (e) => {
  const t = e.target.closest?.('[data-act="toreason"]'); if (!t) return;
  e.preventDefault(); e.stopPropagation();
  const r = document.getElementById("sec-reason"); if (!r) return; r.open = true; (S.acc ||= {}).reason = true;
  r.scrollIntoView({ behavior: "smooth", block: "start" }); r.classList.add("flash"); setTimeout(() => r.classList.remove("flash"), 1600);
}, true);
function topMapItem() {
  const its = items().filter((i) => (i.finding?.evidence || []).some((e) => e.check === "location_records"));
  return its.sort((a, b) => (isFlag(b) - isFlag(a)) || importance(b).lvl - importance(a).lvl)[0];
}
function pingsOf(it) { const seen = new Set(); return (it?.finding?.evidence || []).filter((e) => e.check === "location_records" && e.record?.lat != null && !seen.has(e.record_id) && seen.add(e.record_id)); }
function glanceCard(r) {
  const its = items(), n = its.length || 1, c = (k) => its.filter((i) => (k === "UNCHECKED" ? ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(i.finding?.status) : i.finding?.status === k)).length;
  const segs = [["DISCREPANCY", "conflict with records"], ["SIGNIFICANT_MATCH", "match, but a concern"], ["CORROBORATED", "supported"], ["UNCHECKED", "can't be verified"]].map(([k, t]) => [k, t, c(k)]).filter((x) => x[2]);
  const top = its.filter(isFlag).sort((a, b) => importance(b).lvl - importance(a).lvl).slice(0, 3);
  const open = openFlags().length, mi = topMapItem(), pings = pingsOf(mi);
  const point = (it) => { const fx = factsOf(it).find((x) => x.tone === "against" || x.tone === "concern"); return `<li data-claim="${h(it.claim.claim_id)}" data-goto="1" title="Open in Review"><span class="badge s-${it.finding.status}">${h(label(it.finding.status))}</span><div><b>${h(_short(shortClaim(it.claim.text), 80))}</b><span>${h(_short(fx ? fx.text : firstSentence(it.finding.summary), 110))}</span></div></li>`; };
  return `<div class="card glance-c"><div class="gc-main">
      <div class="eyebrow">${pv("aavs")} At a glance</div>
      <div class="gc-bar">${segs.map(([k, , v]) => `<span class="s-${k}" style="flex:${v}" title="${v}"></span>`).join("")}</div>
      <div class="gc-key">${segs.map(([k, t, v]) => `<span><i class="s-${k}"></i><b>${v}</b> ${h(t)}</span>`).join("")}</div>
      ${top.length ? `<div class="eyebrow" style="margin-top:12px">The ${top.length === 1 ? "thing" : plural(top.length, "thing").replace(/^\d+ /, top.length + " ")} to know</div><ol class="gc-top">${top.map(point).join("")}</ol>` : `<p>No claim conflicts with the Station's records.</p>`}
      <div class="gc-act">${open ? `<button class="btn primary" data-step="3">Review the ${plural(open, "flag")} ${ic("right")}</button>` : `<button class="btn primary" data-step="4">Go to release ${ic("right")}</button>`}<span class="hint">Every ruling is a person's call.</span></div></div>
    ${pings.length ? `<div class="gc-vis"><div class="eyebrow">${pv("record")} Where the phone actually was</div><div class="map">${pingMap(pings, mi)}</div></div>` : ""}</div>`;
}
// The two sides of a flag, kept visibly apart: what argues the claim fails vs what argues it holds.
function debateCard(it, opt = {}) {
  const f = it.finding || {}, facts = factsOf(it), match = f.status === "SIGNIFICANT_MATCH";
  const against = facts.filter((x) => x.tone === "against" || x.tone === "concern"), pro = facts.filter((x) => x.tone === "for"), ctx = facts.filter((x) => x.tone === "context");
  const alts = opt.alts === false ? [] : f.alternatives || [], opens = opt.alts === false ? [] : f.uncertainties || [];
  const li = (x) => `<li><span>${h(x.text)}</span>${x.ids.length ? `<span class="fact-ids">${ic(x.check)}${x.ids.map((i) => `<code>${h(i)}</code>`).join("")}</span>` : ""}</li>`;
  return `<div class="debate"><div class="db-side db-against"><div class="db-h"><b>${match ? "Why it's a concern" : "The case against the claim"}</b><span>${plural(new Set(against.flatMap((x) => x.ids)).size || against.length, "record")}</span></div>
      <ul>${against.map(li).join("") || "<li><span>No record contradicts it.</span></li>"}</ul></div>
    <div class="db-side db-for"><div class="db-h"><b>${match ? "Why it may be fine" : "The case for the claim"}</b><span>${opt.alts === false ? (pro.length ? plural(new Set(pro.flatMap((x) => x.ids)).size, "record") : "") : (pro.length ? plural(new Set(pro.flatMap((x) => x.ids)).size, "record") + " · " : "") + plural(alts.length, "explanation")}</span></div>
      <ul>${pro.map(li).join("")}${alts.slice(0, 3).map((a) => `<li class="db-alt"><span><em>Possible innocent explanation:</em> ${h(a)}</span></li>`).join("") || (pro.length ? "" : `<li><span>No record supports it.${opt.alts === false && (f.alternatives || []).length ? ` Innocent explanations are weighed below, under <button class="linkbtn" data-act="jump" data-to="sec-alts">How this could be wrong</button>.` : ""}</span></li>`)}</ul></div>
    ${opens.length || ctx.length ? `<div class="db-open"><b>Still open</b> ${[...opens.slice(0, 2), ...ctx.slice(0, 1).map((x) => x.text)].map((x) => `<span>· ${h(x)}</span>`).join(" ")}</div>` : ""}</div>`;
}
function keyVisual(it) {
  const pings = pingsOf(it);
  if (pings.length) return `<div class="sv-c sv-vis"><div class="sv-k">${pv("record")} Where the phone actually was</div><div class="map">${pingMap(pings, it)}</div></div>`;
  const v = evidenceViz(it);
  return v ? `<div class="sv-c sv-vis"><div class="sv-k">${pv("record")} The evidence, at a glance</div>${v}</div>` : "";
}

// ------------------------------------------------------------------ v2: the AAVS scan console (live, or replayed from the saved work log)
const SCAN_PHASES = ["INGEST", "EXTRACT", "PLAN", "QUERY", "WEIGH", "RULE CHECK", "REPORT"];
function scanConsole(p, st, tr, replay) {
  const ev = (tr?.events || []).filter((e) => !replay || e._shown);
  const checks = ev.filter((e) => e.kind === "check"), cl = ev.find((e) => e.kind === "claims"), dec = ev.find((e) => e.kind === "decide"), rule = ev.find((e) => e.kind === "rule");
  const phase = dec ? 6 : rule ? 5 : checks.length ? 3 + (checks.length > 3 ? 1 : 0) : cl ? 2 : ev.length ? 1 : 0;
  const pct = Math.min(100, Math.round(dec ? 100 : rule ? 92 : checks.length ? 30 + Math.min(55, checks.length * 4) : cl ? 22 : ev.length ? 8 : 3));
  const recs = checks.reduce((a, e) => a + (e.n || 0), 0), last = checks[checks.length - 1];
  const srcs = SRC_ORDER.map((k) => { const q = checks.filter((e) => e.check === k), n = q.reduce((a, e) => a + (e.n || 0), 0);
    return `<div class="sc-src ${q.length ? "on" : ""} ${last && last.check === k ? "hot" : ""}">${ic(k)}<b>${h(SRC_NAME[k])}</b><span>${q.length ? `${q.length} Q · ${n} REC` : "STANDBY"}</span><i style="width:${Math.min(100, n * 18)}%"></i></div>`; }).join("");
  const stamp = (e) => e.t == null ? "--:--" : mmss(e.t);
  const lines = ev.map((e) => {
    if (e.kind === "check") return `<div class="sc-l q"><span>${stamp(e)}</span><b>QUERY</b> ${h((SRC_NAME[e.check] || e.check).toUpperCase())} · L${h(e.claim?.line ?? "?")} → ${plural(e.n || 0, "record")}<em>${h(_short(e.why || "", 120))}</em></div>`;
    if (e.kind === "claims") return `<div class="sc-l"><span>${stamp(e)}</span><b>EXTRACT</b> ${plural(e.items?.length || 0, "claim")} pulled out and tied to their lines</div>`;
    if (e.kind === "rule") return `<div class="sc-l r"><span>${stamp(e)}</span><b>RULE CHECK</b> ${h(e.text)}</div>`;
    if (e.kind === "decide") return `<div class="sc-l d"><span>${stamp(e)}</span><b>WEIGH</b> ${h(e.title)}</div>`;
    if (e.kind === "end") return `<div class="sc-l e"><span>${stamp(e)}</span><b>HANDOFF</b> ${h(e.text)}</div>`;
    return `<div class="sc-l"><span>${stamp(e)}</span><b>${h((e.title || e.kind).toUpperCase())}</b> ${h(_short(e.text || "", 140))}</div>`; }).join("");
  const cnt = dec?.counts || {};
  return `<div class="scan ${replay ? "replay" : ""}"><div class="sc-top"><span class="sc-badge">AAVS</span><b>VALIDATION SCAN</b><span class="mono">${h(p?.package_id || "")} · ${h(srcName(p?.asset_id || ""))}</span>
      <span class="sc-mode">${replay ? "REPLAY OF SAVED READ" : h(modeLabel(p?.running?.mode || "claude_code")).toUpperCase()}</span>${replay ? `<button class="btn sm" data-act="scan-stop">Skip to findings</button>` : ""}</div>
    <div class="sc-body"><div class="sc-left"><div class="sc-ring" style="--p:${pct}"><b>${pct}%</b><span>${SCAN_PHASES[phase]}</span></div>
        <ol class="sc-ph">${SCAN_PHASES.map((x, i) => `<li class="${i < phase ? "done" : i === phase ? "now" : ""}">${x}</li>`).join("")}</ol>
        <div class="sc-k"><div><b>${cl?.items?.length || st?.claims || 0}</b><span>claims</span></div><div><b>${checks.length || st?.checks || 0}</b><span>queries</span></div><div><b>${recs}</b><span>records</span></div></div></div>
      <div class="sc-mid"><div class="sc-grid">${srcs}</div><div class="sc-feed" id="scFeed">${lines || `<div class="sc-l"><span>00:00</span><b>INIT</b> Opening the filed documents…</div>`}<div class="sc-cur">▌</div></div></div></div>
    ${dec ? `<div class="sc-out">${ORDER.filter((x) => cnt[x]).map((x) => `<span class="badge s-${x}">${cnt[x]} ${h(label(x))}</span>`).join("")}<span class="hint">Every flag now waits for a person's ruling.</span></div>` : ""}
    <div class="sc-scanline"></div></div>`;
}
function _short(t, n) { t = String(t || ""); return t.length > n ? t.slice(0, n - 1) + "…" : t; }
function scanReplayBar(r) {
  if (!S.trace || !isAI(r.mode)) return "";
  if (S.replay) return scanConsole(pkg(), null, { events: S.trace.events.map((e, i) => ({ ...e, _shown: i < S.replay.k })) }, true);
  return `<div class="scan-bar"><span>${ic("bolt")} This read was done by AAVS with Claude in ${dur(r.duration_s)}. Every step it took is saved and can be replayed. It ran read-only, under the access of the officer who started it. <button class="linkbtn" data-ag="open">Agent controls ${ic("right")}</button></span>
    <button class="btn sm" data-act="scan-replay">${ic("play")} Replay the scan</button></div>`;
}
function scanReplayStart() {
  const n = (S.trace?.events || []).length; if (!n) return;
  S.replay = { k: 0 }; clearInterval(S.replayT); S._keepScroll = true; renderMain();
  S.replayT = setInterval(() => {
    if (!S.replay) return clearInterval(S.replayT);
    S.replay.k++; S._keepScroll = true; renderMain();
    const f = document.getElementById("scFeed"); if (f) f.scrollTop = f.scrollHeight;
    if (S.replay.k > n) { clearInterval(S.replayT); setTimeout(() => { S.replay = null; S._keepScroll = true; renderMain(); }, 2200); }
  }, Math.max(450, Math.min(1400, 16000 / n)));
}
document.addEventListener("click", (e) => {
  const t = e.target.closest?.('[data-act="scan-replay"],[data-act="scan-stop"]'); if (!t) return;
  e.preventDefault(); e.stopPropagation();
  if (t.dataset.act === "scan-replay") scanReplayStart(); else { clearInterval(S.replayT); S.replay = null; S._keepScroll = true; renderMain(); }
}, true);

// ------------------------------------------------------------------ v2: findings board (tight categories, expandable, with the evidence)
const FB_CATS = [["DISCREPANCY", "Conflicts with records"], ["SIGNIFICANT_MATCH", "Matches that are a concern"], ["CORROBORATED", "Supported"], ["UNCHECKED", "Could not verify"], ["NEEDS_CLARIFICATION", "Needs clarifying"]];
function findingsBoard() {
  const its = items(); if (!its.length) return "";
  const cat = S.fbCat || "all", story = S.fbStory || "";
  const P = S.picture, storyOf = {};
  (P?.storylines || []).forEach((st) => st.claim_ids.forEach((c) => (storyOf[c] = st.title)));
  const cnt = (k) => its.filter((i) => (i.finding?.status || "UNCHECKED") === k).length;
  const shown = its.filter((i) => (cat === "all" || (i.finding?.status || "UNCHECKED") === cat) && (!story || storyOf[i.claim.claim_id] === story))
    .sort((a, b) => FB_CATS.findIndex(([k]) => k === a.finding?.status) - FB_CATS.findIndex(([k]) => k === b.finding?.status) || importance(b).lvl - importance(a).lvl);
  const tabs = [["all", "All", its.length], ...FB_CATS.map(([k, t]) => [k, t, cnt(k)]).filter((x) => x[2])]
    .map(([k, t, n]) => `<button class="fb-tab ${cat === k ? "on" : ""} ${k !== "all" ? "s-" + k : ""}" data-act="fb-cat" data-k="${k}">${k !== "all" ? `<span class="sdot"></span>` : ""}${h(t)}<b>${n}</b></button>`).join("");
  const stories = (P?.storylines || []).filter((st) => st.title !== "Other claims");
  const sChips = stories.length ? `<div class="fb-stories"><span class="hint">Storyline</span><button class="nf-chip ${!story ? "on" : ""}" data-act="fb-story" data-k="">All</button>${stories.map((st) => `<button class="nf-chip ${story === st.title ? "on" : ""}" data-act="fb-story" data-k="${h(st.title)}">${h(st.title)}</button>`).join("")}</div>` : "";
  return `<div class="card fboard"><div class="as-h"><span class="pv pv-aavs">AAVS</span><div><b>Findings ${hlp("fboard")}</b><p>Every claim AAVS tested, grouped by what the records show. Click a row to see the evidence and exactly how AAVS reached it.</p></div></div>
    <div class="fb-tabs">${tabs}</div>${sChips}
    <div class="fb-list">${shown.map(fbRow).join("") || `<p class="hint">Nothing in this group.</p>`}</div></div>`;
}
function fbRow(it) {
  const f = it.finding || {}, st = f.status || "UNCHECKED", cid = it.claim.claim_id, open = S.fbOpen === cid, d = lastRuling(it), imp = importance(it);
  const used = [...new Set((f.checks_selected?.checks || []).map((c) => c.check))];
  return `<div class="fb-row s-${st} ${open ? "open" : ""}"><button class="fb-head" data-act="fb-open" data-cid="${h(cid)}" aria-expanded="${open}">
      <span class="badge s-${st}">${h(label(st))}</span><span class="fb-claim"><b>${h(shortClaim(it.claim.text))}</b><span>${h(firstSentence(f.summary) || "No record bears on this claim.")}</span></span>
      <span class="fb-meta"><span class="fb-src">${used.map((k) => `<i title="${h(SRC_NAME[k] || k)}">${ic(k)}</i>`).join("")}</span>${meter(strength(it))}<span class="imp imp-${imp.lvl}">${h(imp.why)}</span>
        ${d ? `<span class="pill ${d.decision}">${h(rulingLabel(d.decision, st))}</span>` : ""}<span class="fb-line mono">L${it.claim.line_no}</span><span class="fb-car">${ic(open ? "up" : "down")}</span></span></button>
    ${open ? fbDetail(it) : ""}</div>`;
}
function fbDetail(it) {
  const f = it.finding || {}, seen = new Set(), ev = (f.evidence || []).filter((e) => !seen.has(e.record_id) && seen.add(e.record_id));
  const checks = f.checks_selected?.checks || [];
  const sevCls = { discrepancy: "disc", match: "match", support: "ok", info: "unc" };
  const steps = checks.map((c, i) => `<li><span class="an-n">${i + 1}</span><div><div class="an-t">${ic(c.check)} <b>${h(SRC_NAME[c.check] || c.check)}</b> <span class="faint">· ${c.status === "ok" ? plural(c.records_returned || 0, "record") + " returned" : h(String(c.status).replace("_", " "))}</span></div>
      <div class="an-why">${pv("aavs")} <span>${h(c.reason || "")}</span></div>
      ${c.params && Object.keys(c.params).length ? `<div class="an-in"><span>Inputs AAVS set</span>${Object.entries(c.params).filter(([, v]) => v !== "" && v != null && !(Array.isArray(v) && !v.length)).map(([k, v]) => `<code>${h(k)}: ${h(typeof v === "object" ? JSON.stringify(v) : String(v))}</code>`).join("")}</div>` : ""}
      ${(c.signals || []).length ? `<div class="an-sig"><span>${pv("rule")} What the tool computed (code, not AI)</span>${c.signals.map((sg) => `<p class="t-${sevCls[sg.severity] || "unc"}">${h(sg.text)}</p>`).join("")}</div>` : ""}</div></li>`).join("");
  const notes = f.guardrail_notes || [];
  return `<div class="fb-body">
    <div class="fb-cols"><div><div class="eyebrow">${pv("aavs")} What the records show</div>${factList(it) || `<p class="fb-sum">${h(firstSentence(f.summary) || "No record bears on this claim.")}</p>`}
        ${f.summary ? `<details class="full-r"><summary>Read AAVS's full reasoning</summary><p>${h(f.summary)}</p></details>` : ""}
        <div class="fb-src-line">${pv("filed")} <span class="mono">${h(it.claim.doc_ref || it.claim.filename || "")} · line ${it.claim.line_no}</span> “${h(it.claim.source_passage || it.claim.text)}”</div></div>
      <div><div class="eyebrow">${pv("record")} The evidence, at a glance</div>${evidenceViz(it) || `<p class="hint">No dated records to plot.</p>`}</div></div>
    ${ev.length ? `<div class="eyebrow">${pv("record")} Records cited · click to open</div><div class="fb-recs">${ev.map((e) => `<details class="fb-rec"><summary>${ic(e.check)}<b class="mono">${h(e.record_id)}</b><span>${h(_short(e.excerpt || e.record?.text || e.record?.observation || "", 110))}</span></summary>${evCard(e)}</details>`).join("")}</div>` : ""}
    <details class="fb-an"><summary>${ic("search")} Show the analysis: how AAVS reached this (${plural(checks.length, "query", "queries")})</summary>
      ${f.checks_selected?.why ? `<div class="an-plan">${pv("aavs")} <span><b>AAVS's plan for this claim:</b> ${h(f.checks_selected.why)}</span></div>` : ""}
      <ol class="an-steps">${steps || `<li><span class="an-n">–</span><div>No source can test this kind of claim, so AAVS ran no query.</div></li>`}</ol>
      <div class="an-rule">${pv("rule")} <span><b>Rule check:</b> ${notes.length ? notes.map(h).join(" ") : "every record AAVS cites was really returned by a query in this read, so the finding stands as written."}</span></div>
      ${(f.alternatives || []).length ? `<div class="an-alt"><b>Other explanations to weigh (ICD 203)</b><ul>${f.alternatives.map((a) => `<li>${h(a)}</li>`).join("")}</ul></div>` : ""}
      ${(f.uncertainties || []).length ? `<div class="an-alt"><b>What remains open</b><ul>${f.uncertainties.map((a) => `<li>${h(a)}</li>`).join("")}</ul></div>` : ""}
    </details>
    <div class="fb-act">${can("dispose") ? `<button class="btn primary sm" data-claim="${h(it.claim.claim_id)}" data-goto="1">Rule on it in Review ${ic("right")}</button>` : ""}
      <button class="btn sm" data-claim="${h(it.claim.claim_id)}" data-goto="1">${ic("chat")} Ask AAVS about it</button></div></div>`;
}
// A small picture of the evidence: a time strip for same-evening records, a "who said it first" date line otherwise.
function evidenceViz(it) {
  const f = it.finding || {}, c = it.claim, seen = new Set();
  const ev = (f.evidence || []).filter((e) => !seen.has(e.record_id) && seen.add(e.record_id));
  const COL = { location_records: "#38bdf8", transit_records: "#22d3ee", ci_surveillance: "#f472b6", imagery: "#facc15", prior_reporting: "#a78bfa", cross_source: "#fb923c", open_source: "#4ade80" };
  const tsOf = (e) => e.record?.ts || e.record?.start || null;
  const dateOf = (e) => (e.record?.published || e.record?.date || tsOf(e) || "").slice(0, 10);
  const timed = ev.filter((e) => tsOf(e) && c.window_start && tsOf(e).slice(0, 10) === c.window_start.slice(0, 10));
  if (timed.length) {
    const T = (x) => Date.parse(String(x).replace(" ", "T"));
    const ws = T(c.window_start), we = T(c.window_end || c.window_start);
    let lo = Math.min(ws, ...timed.map((e) => T(tsOf(e)))), hi = Math.max(we, ...timed.map((e) => T(tsOf(e))));
    const pad = Math.max(15 * 60000, (hi - lo) * 0.08); lo -= pad; hi += pad;
    const X = (t) => ((t - lo) / (hi - lo)) * 100, hm = (t) => { const d = new Date(t); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
    return `<div class="ev-strip"><div class="evs-track"><div class="evs-win" style="left:${X(ws)}%;width:${X(we) - X(ws)}%"><span>claim window ${hm(ws)}–${hm(we)}</span></div>
      ${timed.map((e) => `<span class="evs-dot" style="left:${X(T(tsOf(e)))}%;background:${COL[e.check] || "#94a3b8"}" title="${h(e.record_id)} · ${h(SRC_NAME[e.check] || e.check)} · ${hm(T(tsOf(e)))}${e.record?.nearest_place ? " · " + h(e.record.nearest_place) : e.record?.stop ? " · " + h(e.record.stop) : e.record?.location ? " · " + h(e.record.location) : ""}"></span>`).join("")}</div>
      <div class="evs-ax"><span>${hm(lo)}</span><span>${hm(hi)}</span></div>
      <div class="evs-key">${[...new Set(timed.map((e) => e.check))].map((k) => `<span><i style="background:${COL[k]}"></i>${h(SRC_NAME[k] || k)}</span>`).join("")}</div></div>`;
  }
  const dated = ev.filter((e) => dateOf(e)); if (!dated.length) return "";
  const rep = (c.claim_date || "").slice(0, 10), D = (x) => Date.parse(x + "T12:00:00");
  const all = [...dated.map((e) => D(dateOf(e))), rep ? D(rep) : null].filter(Boolean);
  let lo = Math.min(...all), hi = Math.max(...all); const pad = Math.max(2 * DAY_MS, (hi - lo) * 0.1); lo -= pad; hi += pad;
  const X = (t) => ((t - lo) / (hi - lo)) * 100;
  const before = rep ? dated.filter((e) => dateOf(e) < rep && ["open_source", "cross_source"].includes(e.check)) : [];
  return `<div class="ev-line"><div class="evl-track">${rep ? `<span class="evl-rep" style="left:${X(D(rep))}%"><b>Asset reported</b><em>${h(fmtDate(rep))}</em></span>` : ""}
      ${dated.map((e) => `<span class="evl-dot" style="left:${X(D(dateOf(e)))}%;background:${COL[e.check] || "#94a3b8"}" title="${h(e.record_id)} · ${h(SRC_NAME[e.check] || e.check)} · ${h(fmtDate(dateOf(e)))}"></span>`).join("")}</div>
    <div class="evs-ax"><span>${h(fmtDate(new Date(lo).toISOString().slice(0, 10)))}</span><span>${h(fmtDate(new Date(hi).toISOString().slice(0, 10)))}</span></div>
    <div class="evs-key">${[...new Set(dated.map((e) => e.check))].map((k) => `<span><i style="background:${COL[k]}"></i>${h(SRC_NAME[k] || k)}</span>`).join("")}</div>
    ${before.length ? `<p class="evl-note t-disc">${plural(before.length, "outside record")} predate${before.length === 1 ? "s" : ""} the asset's report: the information was already out there.</p>` : ""}</div>`;
}
document.addEventListener("click", (e) => {
  const t = e.target.closest?.('[data-act="fb-cat"],[data-act="fb-story"],[data-act="fb-open"]'); if (!t) return;
  e.preventDefault(); e.stopPropagation();
  if (t.dataset.act === "fb-cat") S.fbCat = t.dataset.k;
  else if (t.dataset.act === "fb-story") S.fbStory = t.dataset.k;
  else S.fbOpen = S.fbOpen === t.dataset.cid ? null : t.dataset.cid;
  S._keepScroll = true; renderMain();
}, true);

// ------------------------------------------------------------------ v2: the story in one page (what the class needs to follow the demo)
const STORY_BEATS = [
  { d: "Jan – Sep", a: ["A-017", "A-022"], tone: "ok", t: "Steady, modest reporting from both sources. AMBERLINE says again and again: no access to classified cables, the secure communications room or the ambassador's meetings." },
  { d: "13 Oct", a: ["A-017"], tone: "match", t: "AMBERLINE suddenly says they were promoted to deputy head of the registry and now sign the classified cable log, and asks for more money." },
  { d: "Oct – Nov", a: ["A-017", "A-022"], tone: "match", t: "Both sources start reporting the same stories: staff cuts, the archive move, expulsions. Some were already in the Czech press." },
  { d: "23 Oct · 6 Nov", a: ["A-022"], tone: "match", t: "TINDERBOX volunteers a list of mission vehicle plates nobody asked for, then asks whether the Station has other sources inside the embassy." },
  { d: "10 Nov", a: ["A-017"], tone: "disc", t: "AMBERLINE is tense and asks twice about resettlement." },
  { d: "16 – 17 Nov", a: ["A-017"], tone: "disc", t: "AMBERLINE uses the emergency signal. At the urgent meeting on 17 November they are visibly anxious and want resettlement within a month. The case officer filed the report on 18 November." },
];
function storyPage(all) {
  const mine = all ? Object.keys(BRIEF_ASSETS) : myComps(), see = (a) => a.every((x) => mine.includes(x));      // need-to-know: a beat about another asset never shows
  const assets = Object.entries(BRIEF_ASSETS).filter(([id]) => mine.includes(id));
  const meets = assets.map(([, a]) => `<b>${h(a.name)}</b> on <b>${h(a.nextShort)}</b>`).join(" and ");
  return `<div class="page story">
    <div class="st-hero"><span class="eyebrow">Fictional training scenario · Station Prague · ${h(BRIEF_DATE)}</span>
      <h1>Two sources. One question.</h1><p>${assets.length === 2 ? "Two of the Station's sources work" : "One of the Station's sources works"} inside the Russian presence in Prague. This autumn, something changed.</p></div>
    <div class="st-assets">${assets.map(([id, a]) => `<div class="st-a">${assetBadge(id, 44)}<div><b>${h(a.name)}</b><span>${h(a.job)}</span><em>Source since ${h(a.recruited)} · next meeting ${h(a.nextShort)}</em>
        <p>${h(a.access)}</p></div></div>`).join("")}</div>
    <div class="eyebrow sec">What changed</div>
    <ol class="st-beats">${STORY_BEATS.filter((b) => see(b.a)).map((b, i) => `<li class="t-${b.tone}"><span class="st-n">${i + 1}</span><div><span class="st-d">${h(b.d)}</span><p>${h(b.t)}</p>
      <span class="st-who">${b.a.filter((x) => mine.includes(x)).map((x) => assetBadge(x, 18) + " " + h(BRIEF_ASSETS[x].name)).join(" · ")}</span></div></li>`).join("")}</ol>
    <div class="st-q"><span class="eyebrow">The question for the Station</span><h2>Is this reporting real, and is it safe to meet ${assets.length === 2 ? "them" : "this source"} again?</h2>
      <p>Next meetings: ${meets}. A wrong call either way is costly: believing planted reporting, or walking into a meeting the other side is watching. The lesson of Khost (2009) is built into the Station's rules: no high-risk meeting on unresolved doubts.</p></div>
    <div class="st-how"><div><b>1</b><span>The case officer files each meeting.</span></div><div><b>2</b><span>AAVS checks every claim against seven Station sources and flags what conflicts.</span></div>
      <div><b>3</b><span>A validation officer rules on each flag.</span></div><div><b>4</b><span>The Chief of Station decides the meeting; the CMO decides the reports.</span></div></div>
    <p class="st-foot">${all ? `<button class="btn primary" data-act="prestory-close">Start: sign in ${ic("right")}</button>` : `<button class="btn" data-view="brief">Full briefing ${ic("right")}</button>`} <span class="hint">All people, reports and records are invented.</span></p></div>`;
}

// ------------------------------------------------------------------ v2: counterintelligence indicators across the two sources
const CI_ROWS = [
  ["after_press", "Reported after the press already had it", "Repeating public stories can mean copying, or a service seeding both press and source."],
  ["common_wording", "Near-identical wording with another source", "Two sources using the same words suggests one origin: a shared sub-source, or someone feeding both."],
  ["access_change", "Sudden change in claimed access", "New access that the asset's own earlier statements rule out."],
  ["unprompted", "Unprompted interest or volunteered material", "Asking about the Station's other sources, or bringing material nobody asked for."],
  ["money", "Requests for money", "From the case officer's own notes."],
  ["resettlement", "Asks about resettlement", "From the case officer's own notes."],
  ["phone_lapse", "Phone tradecraft lapses", "Phone records place the asset's phone on the route or at the meeting site, against their account."],
];
function ciPanel() {
  const d = S.ciInd; if (!d || d.assets.length < 2) return "";
  const [a, b] = d.assets;
  const meetings = (xs) => [...new Set(xs.map((x) => x.date))].sort();
  const cell = (xs) => { const m = meetings(xs); return m.length ? `<td class="ci-y" title="${h(xs.map((x) => `${fmtDate(x.date)}: ${x.claim}`).join("\n"))}"><b>${m.length}</b><span>${m.map((x) => h(fmtDate(x).replace(/ 2026$/, ""))).join(", ")}</span></td>` : `<td class="ci-n">–</td>`; };
  const rows = CI_ROWS.map(([k, t, why]) => `<tr><th><b>${h(t)}</b><span>${h(why)}</span></th>${cell(d.per_asset[a][k] || [])}${cell(d.per_asset[b][k] || [])}</tr>`).join("");
  const first = (x) => d.first_reported[x] || 0;
  return `<div class="card ci"><div class="as-h"><span class="pv pv-rule">CI</span><div><b>What links the two sources ${hlp("ci")}</b>
      <p><b>${d.shared_stories}</b> separate stories reported by both. ${h(srcName(b))} reported first on <b>${first(b)}</b>, ${h(srcName(a))} on <b>${first(a)}</b>${d.shared_stories - first(a) - first(b) > 0 ? `, another source on <b>${d.shared_stories - first(a) - first(b)}</b>` : ""}. Below: the counterintelligence indicators AAVS's records show for each, counted by meeting.</p></div></div>
    <div class="tblwrap"><table class="ci-t"><thead><tr><th>Indicator</th><th>${assetBadge(a, 18)} ${h(srcName(a))}</th><th>${assetBadge(b, 18)} ${h(srcName(b))}</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="eyebrow" style="margin-top:12px">Possible readings: weigh them, AAVS does not pick one</div>
    <div class="ci-r">${d.readings.map((r, i) => `<div class="ci-ri r${i}"><b>${h(r.title)}</b><span>${h(r.text)}</span></div>`).join("")}</div>
    <p class="hint">${h(d.caveat)}</p></div>`;
}

// ------------------------------------------------------------------ v2: the case officer's intro (their asset, their meetings, their part)
const CO_NOW = { "A-017": ["17 Nov", "Urgent meeting at the asset's request, after the emergency signal on 16 Nov. File the package so the station can read it before the 24 Nov meeting."] };
function coIntro() {
  const mine = myComps(), R = BRIEF_ROLE.case_officer;
  return mine.filter((a) => BRIEF_ASSETS[a]).map((id) => { const a = BRIEF_ASSETS[id], tl = [...(BRIEF_CO_TIMELINE[id] || []), ...(CO_NOW[id] ? [CO_NOW[id]] : [])];
    return `<div class="card co-intro"><div class="ci-h">${assetBadge(id, 40)}<div><span class="eyebrow">Your asset · background</span><h2>${h(a.name)}</h2><span>${h(a.job)} · source since ${h(a.recruited)}</span></div>
        <button class="btn sm" data-view="brief">Full briefing ${ic("right")}</button></div>
      <div class="ci-cols">
        <dl class="ci-kv"><dt>How you meet</dt><dd>${h(a.meets)}</dd><dt>Their tradecraft</dt><dd>${h(a.tradecraft)}</dd><dt>Access, as they describe it</dt><dd>${h(a.access)}</dd><dt>What they report</dt><dd>${h(a.reports)}</dd></dl>
        <div><div class="eyebrow">Your recent meetings, as your cables recorded them</div>
          <ol class="ci-tl">${tl.map(([d, t], i) => { const now = i === tl.length - 1 && CO_NOW[id], filed = now && (S.packages || []).find((p) => p.asset_id === id && p.meeting_date === "2026-11-17");
              return `<li class="${now ? "now" : ""}"><span class="mono">${h(d)}</span><span>${h(filed ? "Urgent meeting at the asset's request, after the emergency signal on 16 Nov. Filed with the station." : t)}${filed ? `<button class="btn sm ci-open" data-act="docpreview" data-pid="${h(filed.package_id)}">${ic("file")} Open the filed cable and FIR</button>` : ""}</span></li>`; }).join("")}
            <li class="next"><span class="mono">${h(a.nextShort)}</span><span><b>Next meeting:</b> ${h(a.next)}</span></li></ol></div>
        <div><div class="eyebrow">Your part</div><p class="ci-p">${h(R.part)}</p><p class="ci-stake">${ic("lock")} <span>${h(R.stake)}</span></p></div></div></div>`; }).join("");
}

// ------------------------------------------------------------------ v2: show a filed package's documents (read-only)
async function docPreview(pid) {
  let docs; try { docs = await api(`/api/packages/${pid}/documents`); } catch (e) { return toast(e.message, true); }
  const p = (S.packages || []).find((x) => x.package_id === pid) || {};
  const col = (d) => `<div class="dp-doc"><div class="dp-h">${pv("filed")} <b>${d.doc_type === "OPS_CABLE" ? "Ops cable" : "Foreign Intelligence Report (FIR)"}</b><span class="mono">${h(d.doc_ref || d.filename)}</span></div>
      <pre class="dp-body">${d.lines.map((l) => `<span class="dp-n">${String(l.line_no).padStart(2, " ")}</span>${h(l.text)}`).join("\n")}</pre></div>`;
  overlay(`<div class="modal dp-modal" role="dialog" aria-label="Filed documents"><div class="body">
    <div class="dp-top"><div><span class="eyebrow">${h(srcName(p.asset_id || ""))} · meeting ${h(fmtDate(p.meeting_date || ""))} · ${h(pid)}</span><h2>The meeting package, as filed</h2>
      <p class="hint">${ic("check")} Filed with the station${p.uploaded_at ? ` on ${h(fmtDate(p.uploaded_at.slice(0, 10)))}` : ""}. Read-only: filed records cannot be changed. Next, AAVS reads every line.</p></div>
      <button class="btn primary" data-act="dpclose">${ic("check")} Done</button></div>
    <div class="dp-cols">${docs.map(col).join("")}</div></div></div>`);
}
// ------------------------------------------------------------------ v2: Demo guide as small tips that point at the next thing to click
// Each scene: who to be, which page, and short steps that each point at one thing on screen. Talking points ("say") never
// show on the shared screen: they live in the separate presenter-notes window.
const GUIDE = [
  { who: null, go: "story", title: "The story", steps: [
      [".st-assets", "Two sources inside the Russian presence in Prague."],
      [".st-beats", "What changed this autumn, from routine to alarming."],
      [".st-q", "The question AAVS helps the Station answer."]],
    say: "Two of Station Prague's sources work inside the Russian presence. Until October their reporting was steady. Then AMBERLINE claimed a promotion and new access they had always denied, both sources began reporting the same stories, some already in the press, and on 16 November AMBERLINE used the emergency signal to ask for an urgent meeting, where they asked about resettlement. Two meetings are coming up. Is this reporting real, and is it safe to meet them again? AAVS is how we answer that." },
  { who: "u.co", go: "home", title: "The case officer files the meeting", steps: [
      [".co-intro", "The case officer's asset: background, and their meetings so far. 17 Nov is the urgent one."],
      ['[data-act="upload"]', "Upload the 17 Nov package: both files from Desktop › AAVS-sample-packet, then submit."]],
    say: "The case officer met AMBERLINE on 17 November at the asset's urgent request. They file the cable and the intelligence report. They never see the phone or surveillance records: validation is independent of the person running the asset." },
  { who: "u.vo", go: "pkg-latest:1", title: "AAVS reads it", steps: [
      ['[data-act="run"], .scan', "Run AAVS (live, with Claude). It takes about 3 minutes: start it, then go to the next tip while it reads."]],
    say: "Now the AI works. Claude pulls out every claim, decides which of seven read-only sources can test each one, writes its reasons, and runs the queries. Every query is logged." },
  { who: "u.vo", go: "network", title: "What links the two sources", steps: [
      [".card.ci", "While AAVS reads (it keeps going in the background): shared stories and counterintelligence indicators. AAVS does not pick an explanation."]],
    say: "Checking one source at a time misses the biggest risk. These two reported the same story six separate times, some after the press and in near-identical words. That could be a shared sub-source, copying the press, or a hostile service feeding both. AAVS lays out the indicators; the judgment stays human." },
  { who: "u.vo", go: "pkg-latest:2", title: "What AAVS found", steps: [
      [".card.bigpic", "The big picture: claims read together, how they connect, questions for the next meeting."],
      [".card.fboard", "Findings, grouped. Open one row to show the evidence and how AAVS reached it."]],
    say: "After checking claim by claim, AAVS reads its findings together. The phone, route and surveillance claims are one story; the promotion and access claims another. It never rates the asset; it shows what the records say, and you can open any finding to see exactly how it got there." },
  { who: "u.vo", go: "pkg-latest:3", title: "Rule on a flag", steps: [
      [".tr-list", "Every flag in one list: AAVS's verdict, how strong the evidence is, and what it recommends."],
      ['.tr-row:not(.done) [data-act="tropen"]', "Accept a recommendation: the reason is drafted from the records. Read it, edit a word, record. Details › opens the full evidence."]],
    say: "AAVS lists every flag with how strong the evidence is and what it recommends, by fixed rules: strong evidence against a claim means it doesn't hold up; a single record means can't tell yet, corroborate first. A person confirms each one with a written reason, or chooses otherwise, and can open the full evidence behind any flag. Dismissing a flag needs a second officer's agreement." },
  { who: "u.vo", go: "pkg-latest:4", title: "Release", steps: [
      ['[data-act="saverelease"]', "Release the rulings. The recommended recipients are already ticked."]],
    say: "The rulings go to the case officer, who acts on them, and to the collection management officer, who decides whether the intelligence goes to customers." },
  { who: "u.cos", go: "home", title: "The Chief of Station decides", steps: [
      [".card.dk", "The decision desk: what validation found on the left, the decision on the right. Go stays locked while flags are open, so AAVS suggests Postpone. Pick it, read the drafted reason, record it, then Continue as the CMO."]],
    say: "This is what the whole system feeds: should we meet this asset again, and how? The rule from the Khost attack is built in: no high-risk meeting on unresolved validation flags." },
  { who: "u.cmo", go: "home", title: "The CMO decides the reports", steps: [
      [".card.dk", "The report desk: the station's rulings on the left; Disseminate, with a caveat, or Hold on the right. With rulings that don't hold up, the caveat is suggested and drafted."]],
    say: "And the intelligence itself: nothing goes to customers until validation is done. One meeting in; a safer meeting decision and a cleaner report out." },
];
// v2: seven beats after the story. The class demo runs on the backup state (17 Nov already filed and read, replayed in
// about 15 seconds). In live mode (no backup loaded) the case officer uploads the files and AAVS runs a real read.
const GUIDE_V2 = [
  GUIDE[0],
  { who: "u.co", go: "home", title: "The case officer files the meeting", steps: [
      [".next-step", "Every person's home starts with their next step. The case officer has to file the 17 Nov meeting: upload the ops cable and the FIR, confirm, and when it is filed, Continue as the validation officer hands straight on."],
      [".routes", "Where each report is: the case officer files, AAVS checks, the validation officer rules, then the Chief and the CMO decide. Everyone sees the same route."],
      ['.as-card', "The asset at a glance: click for the full profile (background, recruitment, access, routine and the case officer's recent meetings)."]],
    say: "The case officer met AMBERLINE on 17 November at the asset's urgent request and filed the cable and the intelligence report. They never see the phone or surveillance records: validation is independent of the person running the asset." },
  { who: "u.vo", go: "pkg-latest:2", title: "AAVS reads it", steps: [
      ['[data-act="scan-replay"], .scan', "Replay the scan: AAVS's recorded read of the 17 Nov package plays back in about 15 seconds."]],
    say: "This is the AI at work. Claude pulls out every claim, decides which of seven read-only sources can test each one, writes its reason, and runs the queries. Every query is logged, and code checks every record it cites." },
  { who: "u.vo", go: "pkg-latest:2", title: "What AAVS found", steps: [
      [".pkgview .route", "The packet's pathway: the case officer filed it, AAVS checked it, now the validation officer rules; then the Chief and the CMO decide."],
      [".pk-brief", "In brief: one card per claim, grouped: flagged, supported, not verifiable yet. Each shows its evidence strength and the record types behind it."],
      [".pk-map", "The meeting on the map: every timed record, numbered in order. Red conflicts with the asset's account, green supports it. Click a pin."],
      [".pk-tabs", "Four tabs keep the packet calm: Overview (this), Rule on flags (where the work is), All findings, and How AAVS worked (the audit of its own reasoning)."],
      [".pk-tab[data-k=rule], .pk-sec.flags .why-btn", "Why? explains any rating: which records counted, how reliable each record type is, and the rule."],
      [".pk-tab[data-k=rule], .pk-sec.flags", "Rule on flags: each finding shows what AAVS found, which record types it checked (solid ones count, with record IDs) and how far to trust it."]],
    say: "AAVS pulled every claim out of the cable and the intelligence report and checked each one against the Station's records. Each row says what it found, which source it came from, and how far to trust it. AAVS suggests a ruling; it never makes one." },
  { who: "u.vo", go: "pkg-latest:2", title: "The validation officer rules", steps: [
      [".dw .rc-r, .pk-row.todo", "Click a flag. The panel shows AAVS's suggestion, why, and what accepting it means; then where it came from, the evidence, AAVS's reasoning and Ask AAVS."],
      [".dw .rc-r, .pk-row.todo", "Accept, or rule differently: each option says what it means. The reason is drafted from the records; edit it and record. The panel moves to the next flag."]],
    say: "AAVS suggests a ruling by fixed rules: strong evidence against a claim means it doesn't hold up; a single record means can't tell yet. A person confirms every ruling with a reason, and dismissing a flag needs a second officer." },
  { who: "u.vo", go: "pkg-latest:2", title: "Release", steps: [
      [".pk-acts .btn.primary, .pk-rel", "Rule on one flag by hand, then 'Review the suggestions' rules the rest, each with its own drafted reason. When every flag has a ruling, the button at the top sends them to the case officer, the Chief and the CMO; then Continue as the Chief."]],
    say: "The rulings go to the case officer, who acts on them, to the Chief, who decides the next meeting, and to the collection management officer, who decides whether the intelligence goes to customers. A confirmation shows exactly who receives what. Nobody downstream sees the raw records." },
  { who: "u.vo", go: "network", title: "What links the two sources", steps: [
      [".card.ci", "One package is not the whole picture: stories both sources reported, and the counterintelligence indicators for each."]],
    say: "Checking one source at a time misses the biggest risk. These two reported the same story six separate times, some after the press and in near-identical words. That could be a shared sub-source, copying the press, or a hostile service feeding both. AAVS lays out the indicators; the judgment stays human." },
  { who: "u.vo", go: "agent", title: "Three questions about the agent", steps: [
      ["#ag-q1", "What the agent decides: how to test a claim. Every decision about a person, a meeting or a report stays with an officer."],
      ["#ag-q2", "What catches it when it is confidently wrong: two layers of code, three of people, with this Station's counts. And what they do not catch."],
      ["#ag-q3", "Whose credentials: the officer who starts the read. The model identity is declared, and its reach is seven read-only sources."]],
    say: "Three questions every agent on a sensitive system has to answer. One: what does it decide? Only how to test a claim: which sources, which window, a proposed verdict. Two: what catches it when it is confidently wrong? Code refused every citation the checks did not return, and no flag stands without a person's written ruling. We also say what this does not catch: a wrong 'supported'. Three: whose credentials? It has none. A read borrows the access of the officer who starts it, read-only, and every query is in the audit log under that officer's name. Our demo runs through a personal Claude login, the same pattern as the WIRED story, so the screen says so, and it reaches only synthetic data." },
  { who: "u.cos", go: "home", title: "The Chief of Station decides", steps: [
      [".card.dk", "The decision desk: what validation found on the left, the decision on the right. Go stays locked while any of the asset's flags are open, so AAVS suggests Postpone. Record it (a confirmation shows who sees it), then Continue as the CMO."]],
    say: "This is what the whole system feeds: should we meet this asset again? The rule from the Khost attack is built in: no high-risk meeting on unresolved validation flags. AMBERLINE's earlier package still has open flags, so that meeting stays on hold." },
  { who: "u.cmo", go: "home", title: "The CMO decides the reports", steps: [
      [".card.dk", "The report desk: the station's rulings on the left; Disseminate, with a caveat, or Hold on the right. With rulings that don't hold up, the caveat is suggested and drafted. Review the report and send opens the FIR as one page with the caveat on top; confirm, and the demo closes with how it ended and the audit trail."]],
    say: "And the intelligence itself: nothing goes to customers until validation is done, and the CMO sees what the station ruled. One meeting in; a safer meeting decision and a cleaner report out." },
];
const GUIDE_LIVE = {
  "The case officer files the meeting": { steps: [[".next-step", "Every person's home starts with their next step. The case officer has to file the 17 Nov meeting; the pathway below shows it not filed yet."],
    ['[data-act="upload"]', "Upload the 17 Nov package: both files from Desktop › AAVS-sample-packet, then submit."]] },
  "AAVS reads it": { go: "pkg-latest:1", steps: [['.run-choice, [data-act="run"], .scan', "Press Run AAVS, then choose: live with Claude (about 3–4 minutes; talk over the scan) or the recorded read (instant; then press Replay the scan)."]] },
};
const guideScenes = () => GUIDE_V2.map((sc) => (!S.session?.demo_state && GUIDE_LIVE[sc.title] ? { ...sc, ...GUIDE_LIVE[sc.title] } : sc));
const gSteps = () => guideScenes().flatMap((sc, si) => sc.steps.map(([sel, text], k) => ({ si, k, n: sc.steps.length, sel, text })));
function guideState() { try { return JSON.parse(localStorage.getItem("aavsGuide2") || "null"); } catch (_) { return null; } }
function guideSave(g) { try { localStorage.setItem("aavsGuide2", JSON.stringify(g)); } catch (_) {} S.guide = g; }
S.guide = guideState();
const gNow = () => { const st = gSteps(); return st[Math.max(0, Math.min(st.length - 1, S.guide?.i || 0))]; };
function guideTarget(st) { return st && [...document.querySelectorAll(st.sel)].find((e) => !e.closest("#guide") && e.offsetParent); }
function guideRender() {
  document.querySelectorAll("#guide").forEach((x) => x.remove());
  document.querySelectorAll(".guide-hl").forEach((e) => e.classList.remove("guide-hl"));
  if (!S.session) return guideRenderPre();
  const g = S.guide;
  if (!g || !g.open) { document.body.insertAdjacentHTML("beforeend", `<button id="guide" class="guide-fab" data-act="guide-open" title="Show the demo tips">${ic("play")} Demo tips</button>`); return; }
  const st = gNow(), sc = guideScenes()[st.si], me = S.session.user.user_id, el = guideTarget(st);
  const who = sc.who ? S.users?.find((u) => u.user_id === sc.who) : null, wrongUser = sc.who && sc.who !== me;
  const nav = `<div class="gt-nav"><button class="gt-b" data-act="guide-to" data-i="${g.i - 1}" ${g.i ? "" : "disabled"} title="Back">${ic("back")}</button>
      <span class="gt-c">${g.i + 1}/${gSteps().length}</span><button class="gt-b pri" data-act="guide-to" data-i="${g.i + 1}" ${g.i < gSteps().length - 1 ? "" : "disabled"} title="Next">${ic("right")}</button>
      <button class="gt-b" data-act="guide-notes" title="Talking points in a separate window (keep it off the shared screen)">${ic("book")}</button><button class="gt-b" data-act="guide-close" title="Hide tips">✕</button></div>`;
  const body = wrongUser || !el
    ? `<div class="gt-t"><b>${h(sc.title)}</b><span>${wrongUser ? `Sign in as <b>${h(who ? ROLE_LABEL[who.role] || who.name : sc.who)}</b> and open the page.` : "Open the page for this step."}</span></div>
       <button class="btn primary sm" data-act="guide-go">Go ${ic("right")}</button>`
    : `<div class="gt-t"><b>${h(sc.title)}${st.n > 1 ? ` · ${st.k + 1}/${st.n}` : ""}</b><span>${h(st.text)}</span></div>`;
  document.body.insertAdjacentHTML("beforeend", `<div id="guide" class="gtip ${el && !wrongUser ? "anchored" : "floating"}" role="status">${body}${nav}<i class="gt-arrow"></i></div>`);
  if (el && !wrongUser) { el.classList.add("guide-hl"); guidePlace(el); }
}
// On the sign-in screen: point at "the story" first, then at the person to sign in as.
function guideRenderPre() {
  document.querySelectorAll("#guide").forEach((x) => x.remove());
  document.querySelectorAll(".guide-hl").forEach((x) => x.classList.remove("guide-hl"));
  if (!document.querySelector(".t-list")) return;
  const g = S.guide || { open: true, i: 0 };
  if (!S.guide) guideSave(g);
  if (!g.open) { document.body.insertAdjacentHTML("beforeend", `<button id="guide" class="guide-fab" data-act="guide-open" title="Show the demo tips">${ic("play")} Demo tips</button>`); return; }
  const st = gNow(), sc = guideScenes()[st.si], story = document.getElementById("prestory");
  let el, text;
  if (!sc.who) { el = story ? guideTarget(st) : document.querySelector('[data-act="prestory"]'); text = story ? st.text : "Start here: open the story for the audience."; }
  else { el = document.querySelector(`.t-opt[data-user="${sc.who}"]`); const u = S.users?.find((x) => x.user_id === sc.who); text = `Next: sign in as ${u ? ROLE_LABEL[u.role] || u.name : sc.who}. Pick this card (any passphrase), or press Go.`; }
  const nav = `<div class="gt-nav"><button class="gt-b" data-act="guide-to" data-i="${g.i - 1}" ${g.i ? "" : "disabled"} title="Back">${ic("back")}</button>
      <span class="gt-c">${g.i + 1}/${gSteps().length}</span><button class="gt-b pri" data-act="guide-to" data-i="${g.i + 1}" ${g.i < gSteps().length - 1 ? "" : "disabled"} title="Next">${ic("right")}</button>
      <button class="gt-b" data-act="guide-notes" title="Talking points in a separate window">${ic("book")}</button><button class="gt-b" data-act="guide-close" title="Hide tips">✕</button></div>`;
  document.body.insertAdjacentHTML("beforeend", `<div id="guide" class="gtip ${el ? "anchored" : "floating"} pre" role="status"><div class="gt-t"><b>${h(sc.title)}${st.n > 1 && story ? ` · ${st.k + 1}/${st.n}` : ""}</b><span>${h(text)}</span></div>
    ${sc.who ? `<button class="btn primary sm" data-act="guide-go">Go ${ic("right")}</button>` : ""}${nav}<i class="gt-arrow"></i></div>`);
  if (el) { el.classList.add("guide-hl"); guidePlace(el); }
}
function guidePlace(el) {
  const tip = document.getElementById("guide"); if (!tip || !el) return;
  const r = el.getBoundingClientRect(), t = tip.getBoundingClientRect(), pad = 12;
  let top = r.bottom + pad, below = true;
  if (top + t.height > innerHeight - 8 || (el.matches?.('[data-act="prestory"]') && r.top - t.height - pad >= 28)) { top = r.top - t.height - pad; below = false; }      // on the sign-in screen, never cover the first person's card
  const inside = top < (el.matches?.('[data-act="prestory"]') ? 28 : 96);      // no room above or below: sit inside the target's top-right corner, clear of the bars
  if (inside) { top = Math.min(innerHeight - t.height - 8, Math.max(130, r.top + 10)); }
  const left = inside ? Math.max(8, Math.min(innerWidth - t.width - 8, r.right - t.width - 12)) : Math.max(8, Math.min(innerWidth - t.width - 8, r.left + Math.min(r.width, 360) / 2 - 40));
  tip.classList.toggle("inside", inside);
  tip.style.top = `${top}px`; tip.style.left = `${left}px`; tip.classList.toggle("above", !below);
  const ar = tip.querySelector(".gt-arrow"); if (ar) ar.style.left = `${Math.max(14, Math.min(t.width - 24, r.left + Math.min(r.width, 360) / 2 - left))}px`;
}
function guideHighlight() {
  const g = S.guide; if (!g || !g.open) return;
  if (!S.session) { const tip = document.getElementById("guide"), hl = document.querySelector(".guide-hl"); if (tip && hl) guidePlace(hl); else if (document.querySelector(".t-list")) guideRenderPre(); return; }
  const st = gNow(), sc = guideScenes()[st.si], el = guideTarget(st), tip = document.getElementById("guide");
  const wrongUser = sc.who && sc.who !== S.session.user.user_id, want = el && !wrongUser ? "anchored" : "floating";
  if (!tip || !tip.classList.contains(want) || (el && !el.classList.contains("guide-hl") && !wrongUser)) return guideRender();
  if (want === "anchored") guidePlace(el);
}
setInterval(guideHighlight, 700);
addEventListener("scroll", () => { const st = S.guide?.open && gNow(); const el = st && guideTarget(st); if (el && document.querySelector("#guide.anchored")) guidePlace(el); }, true);
addEventListener("resize", () => guideHighlight());
async function guideGo() {
  const sc = guideScenes()[gNow().si];
  if (!S.session && !sc.who) return preStory();
  if (sc.who && sc.who !== S.session?.user.user_id) {
    document.querySelector("#prestory")?.remove();
    try { await api("/api/session", { method: "POST", json: { user_id: sc.who, passphrase: "" } }); } catch (e) { return toast(e.message, true); }
    await signIn(sc.who);
  }
  const [dest, step] = String(sc.go).split(":");
  if (dest === "pkg-latest") {
    const ps = (S.packages || []).filter((p) => p.asset_id === "A-017").sort((a, b) => String(b.meeting_date).localeCompare(String(a.meeting_date)));
    if (ps[0]) await openPackage(ps[0].package_id, +step || 1); else await go("packages");
  } else if (dest === "home") { S.view = "home"; render(); } else await go(dest);
  guideFocus();
}
// Bring a tip's target into view by scrolling only the workspace pane. (scrollIntoView also scrolled the page frame itself,
// which pushed the top bar off screen and left the workspace blank.) A target taller than the pane is shown from its top.
function guideScrollTo(el) {
  let sc = el.parentElement;
  while (sc && sc !== document.body && !(/(auto|scroll)/.test(getComputedStyle(sc).overflowY) && sc.scrollHeight > sc.clientHeight + 2)) sc = sc.parentElement;
  if (!sc || sc === document.body) return;
  const r = el.getBoundingClientRect(), c = sc.getBoundingClientRect();
  const top = r.height > c.height * 0.7 ? r.top - c.top - 14 : r.top - c.top - (c.height - r.height) / 2;
  sc.scrollTo({ top: Math.max(0, sc.scrollTop + top), behavior: "smooth" });
}
function guideFocus() {
  setTimeout(() => { const el = guideTarget(gNow()); if (el) guideScrollTo(el); guideRender(); }, 350);
}
// The page frame itself never scrolls: only the workspace pane does.
addEventListener("scroll", () => { if (document.body.scrollTop) document.body.scrollTop = 0; if (document.documentElement.scrollTop) document.documentElement.scrollTop = 0; }, true);
document.addEventListener("click", (e) => {
  const t = e.target.closest?.('[data-act="prestory"],[data-act="prestory-close"]'); if (!t) return;
  e.preventDefault(); e.stopPropagation();
  if (t.dataset.act === "prestory") return preStory();
  document.querySelector("#prestory")?.remove();
  if (S.guide?.open && !guideScenes()[gNow().si].who) { const i = gSteps().findIndex((x) => guideScenes()[x.si].who); guideSave({ ...S.guide, i }); }
  guideRender();
}, true);
document.addEventListener("click", async (e) => {
  const t = e.target.closest?.("[data-act^='guide-']"); if (!t) return;
  e.preventDefault(); e.stopPropagation();
  const a = t.dataset.act;
  if (a === "guide-open") guideSave({ ...S.guide, open: true, i: S.guide?.i || 0 });
  else if (a === "guide-close") guideSave({ ...S.guide, open: false });
  else if (a === "guide-to") {
    // Before sign-in, the first "next" opens the story rather than skipping its first step.
    if (!S.session && !document.getElementById("prestory") && !guideScenes()[gNow().si].who && +t.dataset.i > (S.guide?.i || 0)) return preStory();
    const i = Math.max(0, Math.min(gSteps().length - 1, +t.dataset.i)), prev = gNow();
    guideSave({ ...S.guide, open: true, i });
    const st = gNow(), sc = guideScenes()[st.si];
    guideNotesRender();
    if (!S.session) {
      if (!sc.who && !document.getElementById("prestory")) return preStory();
      if (sc.who) document.querySelector("#prestory")?.remove();
      guideRenderPre(); const el = document.querySelector(".guide-hl");
      if (el) { el.scrollIntoView({ block: "center" }); setTimeout(guideRenderPre, 80); }
      return;
    }
    // Moving into a new scene as the same person: go straight to its page.
    if (st.si !== prev.si && (!sc.who || sc.who === S.session.user.user_id)) return guideGo();
    return guideFocus();
  }
  else if (a === "guide-go") return guideGo();
  else if (a === "guide-notes") guideNotesOpen();
  guideNotesRender(); guideRender();
}, true);
// Presenter notes: a separate window with the scene, the steps and the talking points.
function guideNotesOpen() {
  if (!S.notesWin || S.notesWin.closed) S.notesWin = window.open("", "aavsPresenterNotes", "width=520,height=720");
  if (!S.notesWin) { toast("The browser blocked the notes window. Allow pop-ups for this page.", true); return; }
  guideNotesRender(); S.notesWin.focus();
}
function guideNotesRender() {
  const w = S.notesWin; if (!w || w.closed) return;
  const st = gNow(), sc = guideScenes()[st.si], nx = guideScenes()[st.si + 1];
  const who = sc.who ? S.users?.find((u) => u.user_id === sc.who) : null;
  w.document.title = `AAVS presenter notes · ${sc.title}`;
  w.document.body.innerHTML = `<style>body{font:15px/1.55 -apple-system,Segoe UI,sans-serif;background:#0b1220;color:#e6edf6;margin:0;padding:18px 20px}
    .k{font:700 11px/1 ui-monospace,monospace;letter-spacing:.14em;text-transform:uppercase;color:#38bdf8}h1{font-size:22px;margin:6px 0 10px}
    .who{background:#132036;border-radius:8px;padding:8px 10px;margin:8px 0;color:#9fb3c8}.say{border-left:4px solid #a78bfa;background:#1a1733;padding:12px 14px;border-radius:0 10px 10px 0;font-size:18px;line-height:1.6}
    ol{padding-left:20px;color:#c9d6e4}li.on{color:#fff;font-weight:600}.nav{display:flex;gap:8px;margin-top:16px}button{font:600 14px sans-serif;padding:9px 14px;border-radius:8px;border:1px solid #2b3d55;background:#132036;color:#e6edf6;cursor:pointer}
    button.p{background:#38bdf8;color:#001018;border:0}.nx{margin-top:18px;color:#6b8199;font-size:13px}</style>
    <div class="k">AAVS demo · presenter notes · scene ${st.si + 1} of ${GUIDE_V2.length}</div>
    <h1>${h(sc.title)}</h1>${who ? `<div class="who">Signed in as: <b>${h(ROLE_LABEL[who.role] || who.name)}</b></div>` : ""}
    <div class="k" style="margin-top:12px">Steps</div><ol>${sc.steps.map(([, t], i) => `<li class="${i === st.k ? "on" : ""}">${h(t)}</li>`).join("")}</ol>
    <div class="k" style="margin:12px 0 6px">Say</div><div class="say">${h(sc.say)}</div>
    <div class="nav"><button onclick="opener.postMessage({aavsGuide:'prev'},'*')">◀ Back</button><button onclick="opener.postMessage({aavsGuide:'go'},'*')">Go</button><button class="p" onclick="opener.postMessage({aavsGuide:'next'},'*')">Next ▶</button></div>
    ${nx ? `<div class="nx">Next scene: ${h(nx.title)}</div>` : `<div class="nx">Last scene.</div>`}`;
}
addEventListener("message", (e) => {
  const m = e.data && e.data.aavsGuide; if (!m || !S.guide) return;
  if (m === "go") return guideGo();
  const btn = document.querySelector(`#guide [data-act="guide-to"][data-i="${(S.guide.i || 0) + (m === "next" ? 1 : -1)}"]`);
  if (btn && !btn.disabled) btn.click();
});

// ------------------------------------------------------------------ v3: agent authority and controls (three questions, answered from the code and the records)
// The fixed text describes the agent as built (server: aavs/agent_card.py). Every number is counted from this deployment's own rows.
const AG_SRC_ICON = { location_records: "location_records", transit_records: "transit_records", ci_surveillance: "ci_surveillance", imagery: "imagery", prior_reporting: "prior_reporting", cross_source: "cross_source", open_source: "open_source" };
const agNum = (n) => Number(n || 0).toLocaleString("en-US");
function agentPage() {
  const A = S.agentCard; if (!A) return loading;
  const M = A.measured, role = S.session.user.role, vo = can("view_packet");
  const built = `<span class="ag-tag">As built</span>`, counted = `<span class="ag-tag m">Counted from the Station's records</span>`;
  const node = (prov, t, n, sub) => `<li class="ag-n pvn-${prov}">${pv(prov)}<b>${h(t)}</b>${n != null ? `<strong>${n}</strong>` : ""}<span>${sub}</span></li>`;
  const empty = M ? Object.values(M.by_source).reduce((a, b) => a + b.empty, 0) : 0;
  const chain = `<ol class="ag-chain">
    ${node("filed", "Cable and report", M ? agNum(M.reads.ai || M.reads.rules_only) : null, M ? (M.basis === "ai" ? "reads of meeting packages by AAVS with Claude" : "reads of meeting packages (rules only, no AI)") : "the case officer files each meeting")}
    ${node("aavs", "Claims pulled out", M ? agNum(M.claims) : null, "separate, testable statements, each tied to its line")}
    ${node("aavs", "Checks chosen", M ? agNum(M.checks_chosen) : null, M ? `of ${agNum(M.possible_checks)} possible; ${agNum(M.checks_skipped)} skipped with a written reason` : "only the sources that can test each claim")}
    ${node("record", "Records returned", M ? agNum(M.checks_chosen - empty) : null, M ? `queries that found records; ${agNum(empty)} found none and say so` : "read-only queries, each one logged")}
    ${node("rule", "Citations refused", M ? agNum(M.caught.dropped_citations) : null, M ? `by code, plus ${agNum(M.caught.downgraded_flags)} proposed ${M.caught.downgraded_flags === 1 ? "flag" : "flags"} with no record behind ${M.caught.downgraded_flags === 1 ? "it" : "them"} turned to Unchecked` : "code drops any citation the check did not return")}
    ${node("you", "Flags to a person", M ? agNum(M.flags.raised) : null, M ? `${agNum(M.flags.ruled)} ruled with a written reason · ${agNum(M.flags.open)} open` : "a person rules on every flag, with a written reason")}</ol>`;
  // 1. What the agent decides
  const q1 = `<section class="card ag-q" id="ag-q1"><header><span class="ag-no">1</span><div><h2>What does the agent actually decide?</h2>
      <p>Four things, all about how to test a claim. Every decision about a person, a meeting or a report stays with a named officer.</p></div>${built}</header>
    <div class="ag-two"><div class="ag-col c-aavs"><h3>${pv("aavs")} AAVS decides</h3><ul class="ag-l">${A.decides.map((x) => `<li>${ic("check")}<span>${h(x)}</span></li>`).join("")}</ul>
        ${M ? `<div class="ag-stats"><div><b>${agNum(M.claims)}</b><span>claims pulled out</span></div><div><b>${agNum(M.checks_chosen)}<i>/${agNum(M.possible_checks)}</i></b><span>checks chosen of those possible</span></div><div><b>${agNum(M.checks_skipped)}</b><span>skipped, each with a reason</span></div></div>` : ""}</div>
      <div class="ag-col c-you"><h3>${pv("you", "People")} People decide</h3><table class="ag-t"><tbody>${A.never_decides.map((x) => `<tr><td>${h(x.what)}</td><td>${h(x.who)}</td></tr>`).join("")}</tbody></table></div></div>
    ${vo ? `<footer>See it on one package: <button class="linkbtn" data-ag="worked">every choice AAVS made on the latest read, and why ${ic("right")}</button></footer>` : ""}</section>`;
  // 2. What catches it
  const F = M?.flags, sr = M?.second_review || {};
  const layer = (prov, t, body, stat) => `<li class="ag-layer pvn-${prov}"><div class="ag-lh">${pv(prov, prov === "you" ? "Person" : undefined)}<b>${h(t)}</b></div><p>${body}</p>${stat ? `<div class="ag-ls">${stat}</div>` : ""}</li>`;
  const q2 = `<section class="card ag-q" id="ag-q2"><header><span class="ag-no">2</span><div><h2>What catches it when it is confidently wrong?</h2>
      <p>Five layers, in order. The first two are code and run on every read; the rest are people, and the system will not move without them.</p></div>${M ? counted : built}</header>
    <ol class="ag-layers ${M ? "" : "nom"}">
      ${layer("rule", "Code checks every citation", "A record counts only if a check AAVS ran for that claim returned it. Anything else is dropped, and a flag left with no record behind it becomes Unchecked, never a flag.",
        M ? `<b>${agNum(M.caught.dropped_citations)}</b> citations refused · <b>${agNum(M.caught.downgraded_flags)}</b> flags turned to Unchecked` : "")}
      ${layer("rule", "Code checks every claim against its line", "Each claim must match the line of the cable or report it came from. If AAVS's quote is not word for word, the original line is used instead.",
        M ? `<b>${agNum(M.caught.extraction_notes)}</b> ${M.caught.extraction_notes === 1 ? "quote" : "quotes"} corrected to the original line` : "")}
      ${layer("you", "A person rules on every flag", "The validation officer reads the evidence, the innocent explanations and what would settle it, then rules with a written reason. AAVS's recommendation is a fixed rule on evidence strength, shown as a recommendation.",
        M ? `<b>${agNum(F.ruled)}</b> of ${agNum(F.raised)} flags ruled · in <b>${agNum(F.not_upheld)}</b> the officer did not uphold the flag (${agNum(F.by_decision.dismissed || 0)} holds up, ${agNum(F.by_decision.further_validation || 0)} can't tell yet)` : "")}
      ${layer("you", "A second officer on every dismissal", "When the validation officer rules that a flagged claim holds up after all, the Chief of Station must agree before the next meeting can go ahead.",
        M ? `<b>${agNum(sr.agree || 0)}</b> agreed · <b>${agNum(sr.return || 0)}</b> returned` : "")}
      ${layer("you", "The hold rule", "No next meeting gets a Go while any flag on the asset is open or a dismissal awaits its second review. No report is disseminated until every flag on its package is ruled.",
        M ? `<b>${agNum(F.open)}</b> ${F.open === 1 ? "flag" : "flags"} open now${F.open ? ": those meetings and reports are on hold" : ""}` : "")}</ol>
    <div class="ag-limit">${ic("alert")}<div><b>What these layers do not catch</b>
      <p>A claim wrongly marked <em>supported</em>. Supported claims need no ruling, and “supported” means consistent with the Station's records, not true: a well-staged deception that matches the records passes (red team finding RT-8, open by design). The press check matches on few words and can raise a false “already public” flag (RT-11). Both are stated limits, not solved problems.</p></div></div>
    ${vo ? `<footer>See it happen on one read: <button class="linkbtn" data-ag="worked">the latest package, where “times the rules overruled it” counts what code refused ${ic("right")}</button></footer>` : ""}</section>`;
  // 3. Whose credentials, what reach
  const I = A.identity, R = A.runs_as, L = M?.logged;
  const srcs = A.sources.map((s) => { const b = M?.by_source?.[s.key];
    return `<div class="ag-src k-${s.kind}"><div class="ag-sh">${ic(AG_SRC_ICON[s.key] || "database")}<b>${h(s.label)}</b><span class="ag-ro">${ic("lock")} read-only</span></div>
      <p>${h(s.scope)}</p>${b ? `<div class="ag-sn"><b>${agNum(b.queries)}</b> ${b.queries === 1 ? "query" : "queries"}${b.empty ? ` · ${agNum(b.empty)} found nothing` : ""}${b.refused ? ` · <em>${agNum(b.refused)} refused or failed</em>` : ""}${s.kind === "collection" ? ` <span class="ag-col-tag">logged as collection</span>` : ""}</div>` : (s.kind === "collection" ? `<div class="ag-sn"><span class="ag-col-tag">logged as collection</span></div>` : "")}</div>`; }).join("");
  const q3 = `<section class="card ag-q" id="ag-q3"><header><span class="ag-no">3</span><div><h2>Whose credentials does it run under, and what can it reach?</h2>
      <p>AAVS has no access of its own. A read borrows the access of the officer who starts it, for the length of that read.</p></div>${built}</header>
    <div class="ag-id"><div class="ag-idc"><span class="ag-k">Reads run as</span><b>The officer who starts the read</b>
        <p>${R.can_start ? `If you start a read now it runs as <strong>${h(R.name)}</strong>, limited to ${h(R.compartments.join(", "))}. Every query is written to the audit log under your name.` : `Your role cannot start a read. Only a validation officer can, and it then runs inside that officer's compartments, under that officer's name in the audit log.`}</p>
        ${L ? `<div class="ag-sn"><b>${agNum(L.queries)}</b> queries in the audit log across every read, AI and rules-only (${agNum(L.collection)} as collection acts) · ${L.actors.map((a) => `${agNum(a.n)} as ${h(a.name)}`).join(", ") || "none yet"} · <b>${agNum(L.denied)}</b> refused ${L.denied === 1 ? "request" : "requests"}${can("view_audit") ? ` · <button class="linkbtn" data-view="audit">Open the audit log ${ic("right")}</button>` : ""}</div>` : ""}</div>
      <div class="ag-idc ${I.personal_login ? "warn" : ""}"><span class="ag-k">The model</span><b>${h(I.now)}</b>
        <p>${I.personal_login ? `A personal login on a work system is the pattern WIRED reported on 29 October 2026. Here it is declared on screen, reaches synthetic data only, and is locked down: no shell, no files, no web, no personal settings, nothing but the seven checks. Fielding would use the organisation's own account.`
          : I.mode === "offline" ? `No AI is configured on this instance: reads follow fixed rules. Reads already stored keep the identity that made them.` : `The organisation's own account. The model is called with the seven checks and nothing else.`}</p>
        ${M ? `<div class="ag-sn">Stored reads: ${Object.entries(M.reads.by_mode).map(([m, n]) => `<b>${agNum(n)}</b> ${h(m === "offline" ? "rules only" : m === "claude_code" ? "Claude, personal login" : "Claude, organisation key")}`).join(" · ")}</div>` : ""}</div></div>
    <div class="ag-two reach"><div><h3 class="t-ok">${ic("check")} Can reach: seven sources, read-only</h3><div class="ag-srcs">${srcs}</div>
        <p class="ag-note">Location and transit queries run only inside the claim's own time window, and a location query wider than ${h(String(I.max_location_window_h))} hours is refused. A read stops after ${h(String(I.max_turns))} model turns.</p></div>
      <div><h3 class="t-disc">${ic("lock")} Cannot reach</h3><ul class="ag-l no">${A.cannot_reach.map((x) => `<li>${ic("lock")}<span>${h(x)}</span></li>`).join("")}</ul></div></div></section>`;
  return `<div class="page ag">
    <div class="ag-head"><span class="eyebrow">AAVS agent · authority and controls</span><h1>What the agent may do, and what stops it</h1>
      <p>Three questions any AI agent on a sensitive system has to answer. The descriptions state what the code does; the numbers are counted from this Station's stored reads, rulings and audit log${M ? "" : " and are shown to validation officers and the Chief of Station"}.</p>
      <nav class="ag-jump"><button data-ag="jump" data-to="ag-q1"><i>1</i>What it decides</button><button data-ag="jump" data-to="ag-q2"><i>2</i>What catches it</button><button data-ag="jump" data-to="ag-q3"><i>3</i>Whose access, what reach</button></nav></div>
    <div class="card ag-flow"><div class="ag-fh"><b>One read, start to finish</b><span>who acts at each step${M ? ` · totals across ${agNum(M.reads.ai || M.reads.rules_only)} ${M.basis === "ai" ? "reads by AAVS with Claude" : "rules-only reads"}` : ""}</span></div>${chain}
      ${M && M.basis !== "ai" ? `<p class="ag-note">No AI read is stored on this instance, so these totals come from rules-only reads.</p>` : ""}</div>
    ${q1}${q2}${q3}
    <p class="ag-foot">All assets, records and reports are synthetic. AAVS gives no score or label to any asset: it tests claims against records and hands every flag to a person.</p></div>`;
}
document.addEventListener("click", (e) => {
  const t = e.target.closest?.("[data-ag]"); if (!t) return;
  if (t.dataset.ag === "jump") return document.getElementById(t.dataset.to)?.scrollIntoView({ behavior: "smooth", block: "start" });
  if (t.dataset.ag === "open") return go("agent");
  if (t.dataset.ag === "worked") {
    const p = (S.packages || []).filter((x) => x.latest).sort((a, b) => String(b.meeting_date).localeCompare(String(a.meeting_date)))[0];
    if (!p) return toast("No package has been read yet.", true);
    return openPackage(p.package_id, 2).then(() => { const d = $(".more-fold"); if (d) { d.open = true; d.scrollIntoView({ behavior: "smooth", block: "start" }); } });
  }
});

document.addEventListener("click", (e) => {
  const f = e.target.closest?.("[data-ff]");
  if (f) { S.fFilter = S.fFilter === f.dataset.ff ? "all" : f.dataset.ff; S._keepScroll = true; return renderMain(); }
  const d = e.target.closest?.("[data-fd]"); if (!d) return;
  const cid = d.dataset.cid, key = d.dataset.fd;
  S.fOpen = cid; S.trOpen = null; if (key !== "recs") S.acc = { ...(S.acc || {}), [key]: true };
  S._keepScroll = true; renderMain();
  setTimeout(() => { const row = document.getElementById(`fl-${cid}`); (row?.querySelector(`.acc[data-acc="${key}"]`) || row?.querySelector(".fl-body") || row)?.scrollIntoView({ block: key === "recs" ? "nearest" : "center", behavior: "smooth" }); }, 60);
});

// ------------------------------------------------------------------ v3: the meeting on the clock and the map
// Every timed record AAVS pulled for this meeting (phone pings, transit taps, countersurveillance sightings, imagery), on one
// clock against the window the asset's account covers, and on a map. Built only from the read's own evidence records.
const MC_LANE = { location_records: ["Phone", "where the asset's phone was"], transit_records: ["Transit card", "where the asset's card was tapped"], ci_surveillance: ["Countersurveillance", "what the Station's team saw"], imagery: ["Imagery", "what a camera or image showed"] };
const MC_TONE = { against: ["conflicts with the account", "var(--disc)", "#ff5a5f"], concern: ["matches, but is a concern", "var(--match)", "#ffb547"], for: ["supports the account", "var(--ok)", "#3ee39a"], context: ["context", "#7c8aa5", "#9fb0d4"] };
function meetingEvents() {
  const tone = {}, rank = { against: 0, concern: 1, for: 2, context: 3 }, out = [], seen = new Set(), places = S.run?.places || [];
  const fold = (x) => String(x || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  for (const it of items()) for (const fx of factsOf(it)) for (const id of fx.ids) if (!tone[id] || rank[fx.tone] < rank[tone[id].tone]) tone[id] = { tone: fx.tone, cid: it.claim.claim_id, claim: it.claim.text };
  for (const it of items()) for (const e of it.finding?.evidence || []) {
    const r = e.record || {}; if (!MC_LANE[e.check] || seen.has(e.record_id)) continue;
    const t0 = r.ts || r.start; if (!t0 || String(t0).length < 16) continue;
    seen.add(e.record_id);
    const where = r.nearest_place || r.stop || r.location || r.site || "";
    let lat = r.lat, lon = r.lon;
    if (lat == null && where) { const w = fold(where), pl = places.find((p) => fold(p.name).includes(w) || w.includes(fold(p.name))); if (pl) { lat = pl.lat; lon = pl.lon; } }
    const what = e.check === "location_records" ? `Phone ping${r.device ? ` · ${r.device}` : ""}` : e.check === "transit_records" ? `Card tapped${r.line ? ` · ${r.line}` : ""}` : (r.observation || e.excerpt || "");
    const tn = tone[e.record_id] || { tone: "context", cid: it.claim.claim_id, claim: it.claim.text };
    out.push({ id: e.record_id, check: e.check, t0: String(t0), t1: r.end && e.check === "ci_surveillance" ? String(r.end) : null, where, what, lat: lat == null ? null : +lat, lon: lon == null ? null : +lon, ...tn });
  }
  return out.sort((a, b) => a.t0.localeCompare(b.t0));
}
function meetingClock() {
  const evs = meetingEvents(); if (!evs.length) return "";
  const wins = items().filter((i) => i.claim.window_start && i.claim.window_end).map((i) => [i.claim.window_start, i.claim.window_end]);
  const ms = (t) => Date.parse(String(t).slice(0, 19) + "Z"), hm = (t) => String(t).slice(11, 16);
  const w0 = wins.length ? Math.min(...wins.map((w) => ms(w[0]))) : null, w1 = wins.length ? Math.max(...wins.map((w) => ms(w[1]))) : null;
  const q = 15 * 60000;
  const lo = Math.floor((Math.min(w0 ?? Infinity, ...evs.map((e) => ms(e.t0))) - q) / q / 2) * q * 2, hi = Math.ceil((Math.max(w1 ?? -Infinity, ...evs.map((e) => ms(e.t1 || e.t0))) + q) / q / 2) * q * 2;
  const X = (t) => ((t - lo) / (hi - lo)) * 100, ticks = [];
  for (let t = lo; t <= hi; t += 2 * q) ticks.push(t);
  const sel = evs.find((e) => e.id === S.mcSel) || null;
  const lanes = Object.keys(MC_LANE).filter((k) => evs.some((e) => e.check === k));
  const mark = (e, n) => { const a = X(ms(e.t0)), b = e.t1 ? X(ms(e.t1)) : null;
    return `<button class="mc-m t-${e.tone} ${b != null ? "span" : ""} ${sel?.id === e.id ? "on" : ""}" style="left:${a.toFixed(2)}%;${b != null ? `width:${Math.max(1.5, b - a).toFixed(2)}%` : ""}" data-mc="${h(e.id)}" title="${h(`${hm(e.t0)}${e.t1 ? "–" + hm(e.t1) : ""} · ${e.where} · ${MC_TONE[e.tone][0]}`)}"><i>${n}</i></button>`; };
  const num = new Map(evs.map((e, i) => [e.id, i + 1]));
  const laneHtml = lanes.map((k) => `<div class="mc-lane"><div class="mc-ll">${ic(k)}<b>${h(MC_LANE[k][0])}</b><span>${h(MC_LANE[k][1])}</span></div>
      <div class="mc-track">${evs.filter((e) => e.check === k).map((e) => mark(e, num.get(e.id))).join("")}</div></div>`).join("");
  const row = (e) => `<button class="mc-row t-${e.tone} ${sel?.id === e.id ? "on" : ""}" data-mc="${h(e.id)}"><i class="mc-n">${num.get(e.id)}</i><span class="mc-t">${hm(e.t0)}${e.t1 ? `–${hm(e.t1)}` : ""}</span>
      <span class="mc-w">${ic(e.check)}<b>${h(e.where || MC_LANE[e.check][0])}</b><em>${h(e.what)}</em></span><span class="mc-tone">${h(MC_TONE[e.tone][0])}</span><code>${h(e.id)}</code></button>`;
  const geo = evs.filter((e) => e.lat != null && e.lon != null);
  const date = fmtDate(evs[0].t0), counts = ["against", "concern", "for", "context"].map((t) => [t, evs.filter((e) => e.tone === t).length]).filter((x) => x[1]);
  return `<div class="card mc"><div class="mc-h"><div>${pv("record")} <b>The meeting on the clock</b><span>${h(date)} · ${plural(evs.length, "timed record")} from ${plural(lanes.length, "source")}, against the window the asset's account covers</span></div>
      <div class="mc-key">${counts.map(([t, n]) => `<span><i style="background:${MC_TONE[t][1]}"></i>${n} ${h(MC_TONE[t][0])}</span>`).join("")}</div></div>
    <div class="mc-clock"><div class="mc-lane mc-axis"><div class="mc-ll"></div><div class="mc-track">${w0 != null ? `<div class="mc-win" style="left:${X(w0).toFixed(2)}%;width:${(X(w1) - X(w0)).toFixed(2)}%"><span>the asset's account: ${hm(new Date(w0).toISOString())}–${hm(new Date(w1).toISOString())}</span></div>` : ""}
        ${ticks.map((t) => `<span class="mc-tick" style="left:${X(t).toFixed(2)}%">${hm(new Date(t).toISOString())}</span>`).join("")}</div></div>${laneHtml}</div>
    ${sel ? `<div class="mc-sel t-${sel.tone}"><div><b>${hm(sel.t0)}${sel.t1 ? `–${hm(sel.t1)}` : ""} · ${h(sel.where)}</b> <span class="mc-tone">${h(MC_TONE[sel.tone][0])}</span><p>${h(sel.what)}</p>
        <p class="mc-cl">Bears on the claim: “${h(sel.claim)}”</p></div><button class="btn sm" data-fd="recs" data-cid="${h(sel.cid)}">Open that finding ${ic("right")}</button></div>` : `<p class="mc-hint">Click a marker for the record behind it. A record shows where a phone, a card or an observer was: it does not show who carried the phone or why.</p>`}
    <details class="mc-more" ${S.mcOpen ? "open" : ""}><summary>${ic("location_records")} <b>Map and the ${plural(evs.length, "record")} in order</b><span>${geo.length ? `${geo.length} with a location` : "none with a location"}</span>${ic("down")}</summary>
      <div class="mc-body ${geo.length ? "" : "nomap"}">${geo.length ? `<div class="mc-mapw"><div id="meet-map" data-pts="${h(JSON.stringify(geo.map((e) => ({ id: e.id, n: num.get(e.id), lat: e.lat, lon: e.lon, tone: e.tone, label: `${hm(e.t0)} · ${e.where}`, lane: MC_LANE[e.check][0] }))))}" data-sel="${h(sel?.id || "")}"></div><p class="mc-cap">Basemap is real public geography · all plotted records are synthetic</p></div>` : ""}
        <div class="mc-list">${evs.map(row).join("")}</div></div></details></div>`;
}
let meetMap = null;
function initMeetMap() {
  if (meetMap) { meetMap.remove(); meetMap = null; }
  const el = $("#meet-map"); if (!el || typeof L === "undefined" || !el.offsetParent) return;
  let pts; try { pts = JSON.parse(el.dataset.pts); } catch (_) { return; }
  const esri = "https://server.arcgisonline.com/ArcGIS/rest/services/";
  meetMap = L.map(el, { scrollWheelZoom: false, keyboard: false });      // keyboard:false: a click focused the map, the page scrolled it into view, and the click missed its pin
  meetMap.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  L.tileLayer(esri + "Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", { attribution: "Tiles &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors", maxZoom: 19, maxNativeZoom: 16 }).addTo(meetMap);
  L.tileLayer(esri + "Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, maxNativeZoom: 16 }).addTo(meetMap);
  el.classList.add("map-dark");
  // Records at the same spot fan out slightly so each number stays clickable.
  const at = {};
  pts.forEach((p) => { const k = `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`, i = (at[k] = (at[k] || 0) + 1) - 1; p._lat = p.lat + i * 0.00045; p._lon = p.lon + i * 0.0007; });
  pts.forEach((p) => {
    const m = L.marker([p._lat, p._lon], { title: p.label, keyboard: false, icon: L.divIcon({ className: "", iconSize: [28, 28], iconAnchor: [14, 14],
      html: `<div class="ping-dot mc-pin ${p.id === el.dataset.sel ? "on" : ""}" style="background:${MC_TONE[p.tone][2]}">${p.n}</div>` }) }).addTo(meetMap);
    m.bindTooltip(`${h(p.lane)} · ${h(p.label)} · ${h(MC_TONE[p.tone][0])}`, { direction: "top", offset: [0, -12] });
    m.on("click", () => { S.mcSel = p.id; S.mcOpen = true; S._keepScroll = true; renderMain(); });
  });
  meetMap.fitBounds(pts.map((p) => [p._lat, p._lon]), { padding: [40, 40], maxZoom: 15 });
}
document.addEventListener("click", (e) => {
  const t = e.target.closest?.("[data-mc]"); if (!t) return;
  S.mcSel = S.mcSel === t.dataset.mc ? null : t.dataset.mc; S._keepScroll = true; renderMain();
});
document.addEventListener("toggle", (e) => { if (e.target.classList?.contains("mc-more")) { S.mcOpen = e.target.open; if (e.target.open) setTimeout(initMeetMap, 30); } }, true);

// ------------------------------------------------------------------ v3: network view: the shared stories on one time axis (who reported each first)
function storyLanes(n) {
  const cs = (S.netFilter ? n.clusters.filter((c) => S.netFilter.every((x) => c.sources.includes(x))) : n.clusters).slice().sort((a, b) => String(a.first_reported).localeCompare(String(b.first_reported)));
  if (cs.length < 2) return "";
  const day = (d) => Date.parse(String(d).slice(0, 10) + "T00:00:00Z") / 864e5, all = cs.flatMap((c) => c.members.map((m) => day(m.date)));
  const lo = Math.min(...all) - 3, hi = Math.max(...all) + 3, X = (d) => ((day(d) - lo) / (hi - lo)) * 100;
  const months = []; { const d = new Date(lo * 864e5); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1); while (d.getTime() / 864e5 < hi) { months.push(d.toISOString().slice(0, 10)); d.setUTCMonth(d.getUTCMonth() + 1); } }
  const srcs = [...new Set(cs.flatMap((c) => c.members.map((m) => m.source)))];
  const first = {}; cs.forEach((c) => { first[c.first_source] = (first[c.first_source] || 0) + 1; });
  const row = (c) => { const ms = c.members.slice().sort((a, b) => String(a.date).localeCompare(String(b.date))), a = X(ms[0].date), b = X(ms[ms.length - 1].date), at = {};
    return `<button class="sl-row" data-act="jump" data-to="story-${h(c.cluster_id)}" title="Open ${h(c.cluster_id)}"><span class="sl-l"><code>${h(c.cluster_id)}</code><b>${h(c.headline || "")}</b></span>
      <span class="sl-track"><i class="sl-span" style="left:${a.toFixed(2)}%;width:${Math.max(0.4, b - a).toFixed(2)}%"></i>${ms.map((m, i) => { const k = m.date, off = (at[k] = (at[k] || 0) + 1) - 1;
        return `<i class="sl-dot ${i === 0 ? "first" : ""}" style="left:calc(${X(m.date).toFixed(2)}% + ${off * 9}px);background:${srcColor(m.source)}" title="${h(`${fmtDate(m.date)} · ${srcName(m.source)}${i === 0 ? " · first to report" : ""}`)}"></i>`; }).join("")}</span>
      <span class="sl-gap">${c.span_days === 0 ? "same day" : plural(c.span_days, "day")}</span></button>`; };
  return `<div class="card sl"><div class="sl-h"><div><b>The same stories, in time</b><span>Each row is one story reported by more than one source. A ring marks who reported it first; the bar is the gap to the last.</span></div>
      <div class="sl-key">${srcs.map((x) => `<span><i style="background:${srcColor(x)}"></i>${h(srcName(x))}${first[x] ? ` <em>first on ${first[x]}</em>` : ""}</span>`).join("")}</div></div>
    <div class="sl-axis"><span class="sl-l"></span><span class="sl-track">${months.map((m) => `<em style="left:${X(m).toFixed(2)}%">${h(MON[+m.slice(5, 7) - 1])}</em>`).join("")}</span><span class="sl-gap">gap</span></div>
    ${cs.map(row).join("")}
    <p class="hint">Reporting dates only. Order in time does not show who told whom: a shared sub-source, the press and a hostile service all produce this picture.</p></div>`;
}

$("#stage").innerHTML = loading;
boot().catch((e) => toast(e.message, true));
})();
