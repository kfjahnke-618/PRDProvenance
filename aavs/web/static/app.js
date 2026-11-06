/* AAVS workspace — single pane of glass. Plain JS, no build step.
   The server enforces every permission; this file only decides layout. */
(() => {
"use strict";

// ------------------------------------------------------------------ state
const S = {
  session: null, users: [], packages: [], view: "workspace",
  pkgId: null, runId: null, run: null, claimId: null, filter: "ALL", q: "",
  drafts: {}, poll: null, startedRun: null, released: null, network: null, audit: null, auditQ: "",
  inspecting: false,
};
const ORDER = ["DISCREPANCY", "SIGNIFICANT_MATCH", "NEEDS_CLARIFICATION", "UNCHECKED", "CORROBORATED"];
const FLAGS = new Set(["DISCREPANCY", "SIGNIFICANT_MATCH"]);
const DECISION_SHORT = { confirmed: "Confirmed", dismissed: "Dismissed", further_validation: "More validation" };
const CHECK_LABEL = { location_records: "Location records", open_source: "Open-source press", prior_reporting: "Asset's prior reporting",
  cross_source: "Other sources", ci_surveillance: "CI surveillance" };
const ROLE_LABEL = { validation_officer: "Validation officer", case_officer: "Case officer", cmo: "Collection management", chief_of_station: "Chief of Station" };

// ------------------------------------------------------------------ helpers
const $ = (s, el = document) => el.querySelector(s);
const h = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDate = (d) => { if (!d) return "—"; const [y, m, dd] = String(d).slice(0, 10).split("-"); return `${+dd} ${MON[+m - 1]} ${y}`; };
const fmtTime = (ts) => String(ts || "").slice(11, 16);
const dur = (s) => { s = Math.round(s || 0); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`; };
const initials = (n) => (n || "?").replace(/\(.*?\)/g, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const can = (p) => S.session?.permissions?.includes(p);
const label = (s) => S.session?.status_labels?.[s] || s;

const ICON = {
  upload: '<path d="M12 16V4m0 0l-4 4m4-4l4 4"/><path d="M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3"/>',
  play: '<path d="M7 5l12 7-12 7V5z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  location_records: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0112 2.5a7 7 0 017 7C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  open_source: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h10M7 16h6"/>',
  prior_reporting: '<path d="M3 12a9 9 0 109-9 9 9 0 00-6.4 2.6L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
  cross_source: '<circle cx="8" cy="9" r="3"/><circle cx="17" cy="9" r="3"/><path d="M2.5 20c.8-3 3-4.5 5.5-4.5S12.7 17 13.5 20M12 17c.9-1 2.6-1.5 5-1.5 2.5 0 4.6 1.5 5 4.5"/>',
  ci_surveillance: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  up: '<path d="M6 15l6-6 6 6"/>', down: '<path d="M6 9l6 6 6-6"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
  file: '<path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8l-5-5z"/><path d="M14 3v5h5"/>',
  inbox: '<path d="M3 13l3-8h12l3 8v6a1 1 0 01-1 1H4a1 1 0 01-1-1v-6z"/><path d="M3 13h5l1.5 3h5L16 13h5"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>',
  network: '<circle cx="5" cy="6" r="2.5"/><circle cx="19" cy="6" r="2.5"/><circle cx="12" cy="18" r="2.5"/><path d="M7 7.5l3.5 8.5M17 7.5l-3.5 8.5M7.5 6h9"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  alert: '<path d="M12 3l9.5 17h-19L12 3z"/><path d="M12 10v4M12 17h.01"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>', back: '<path d="M15 6l-6 6 6 6"/>',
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

// ------------------------------------------------------------------ boot
async function boot() {
  S.users = await api("/api/users");
  const s = await api("/api/session");
  if (!s.user) return renderPicker();
  S.session = s;
  S.view = can("view_packet") ? "workspace" : "released";
  await loadPackages();
  if (S.view === "workspace" && !S.pkgId) {
    const first = bestPackage();
    if (first) return selectPackage(first.package_id);
  }
  render();
  if (S.view !== "workspace") loadView(S.view);
}

const bestPackage = () => S.packages.find((p) => p.running || (p.latest && p.latest.open_flags)) || S.packages[0];

async function loadPackages() {
  try { S.packages = await api("/api/packages"); } catch (e) { S.packages = []; if (e.status !== 403) toast(e.message, true); }
}

// ------------------------------------------------------------------ identity
function renderPicker() {
  S.session = null;
  $("#context").innerHTML = "";
  $("#topActions").innerHTML = "";
  $("#rail").innerHTML = "";
  $("#shell").style.gridTemplateColumns = "1fr";
  $("#rail").hidden = true;
  const rank = { validation_officer: 0, chief_of_station: 1, cmo: 2, case_officer: 3 };
  const opts = [...S.users].sort((a, b) => rank[a.role] - rank[b.role] || a.name.localeCompare(b.name)).map((u) => `
    <button class="opt" data-user="${h(u.user_id)}">
      <span class="avatar" style="background:${roleColor(u.role)}">${h(initials(u.name))}</span>
      <span><b>${h(u.name)}</b><span>${h(ROLE_LABEL[u.role] || u.role)} · compartments ${h(u.compartments.join(", "))}</span></span>
      ${ic("back", "chev")}
    </button>`).join("");
  $("#stage").className = "stage";
  $("#stage").innerHTML = `<div class="picker"><div class="card">
      <h1>Who's signing in?</h1>
      <p>Demo identities. A deployment binds to Station PKI. Each role sees only what its compartments and permissions allow.</p>
      ${opts}</div></div>`;
  $("#stage").querySelectorAll(".opt svg").forEach((s) => (s.style.transform = "rotate(180deg)", s.style.width = "16px", s.style.color = "var(--faint)"));
}
function roleColor(role) {
  return { validation_officer: "#2f54eb", case_officer: "#0e7c66", cmo: "#7a5af8", chief_of_station: "#b54708" }[role] || "#475467";
}
async function signIn(userId) {
  S.session = await api("/api/session", { method: "POST", json: { user_id: userId } });
  Object.assign(S, { pkgId: null, runId: null, run: null, claimId: null, released: null, network: null, audit: null, drafts: {} });
  $("#shell").style.gridTemplateColumns = "";
  $("#rail").hidden = false;
  closeMenus();
  S.view = can("view_packet") ? "workspace" : "released";
  await loadPackages();
  const first = bestPackage();
  if (S.view === "workspace" && first) return selectPackage(first.package_id);
  render();
  loadView(S.view);
}

// ------------------------------------------------------------------ navigation
async function selectPackage(id) {
  if (!can("view_packet")) { S.relPkg = S.relPkg === id ? null : id; return loadView("released"); }
  S.view = "workspace"; S.pkgId = id; S.claimId = null; S.filter = "ALL"; S.q = ""; S.inspecting = false;
  $("#shell").classList.remove("rail-open");
  const p = pkg();
  S.run = null;
  if (p?.running) { S.runId = p.running.run_id; startPolling(S.runId); }
  else if (p?.latest) await openRun(p.latest.run_id, false);
  else S.runId = null;
  render();
}
const pkg = () => S.packages.find((p) => p.package_id === S.pkgId);

async function openRun(runId, rerender = true) {
  S.runId = runId;
  try {
    S.run = await api(`/api/runs/${runId}`);
    const items = filtered();
    const firstOpen = items.find((i) => FLAGS.has(i.finding?.status) && !lastRuling(i));
    S.claimId = (firstOpen || items[0])?.claim.claim_id || null;
  } catch (e) { S.run = null; toast(e.message, true); }
  if (rerender) render();
}

async function loadView(view) {
  S.view = view; S.inspecting = false;
  $("#shell").classList.remove("rail-open");
  render();
  try {
    if (view === "released") { S.released = await api("/api/released"); renderRail(); }
    if (view === "network") S.network = await api("/api/network");
    if (view === "audit") S.audit = await api("/api/audit");
  } catch (e) { toast(e.message, true); }
  render();
}

// ------------------------------------------------------------------ runs
async function startRun() {
  const mode = $("#modeSel")?.value || null;
  try {
    const r = await api(`/api/packages/${S.pkgId}/runs`, { method: "POST", json: { mode } });
    S.runId = r.run_id; S.run = null; S.startedRun = { stage: "Starting the validation read", elapsed_s: 0, claims: 0, checks: 0 };
    const p = pkg(); if (p) p.running = { run_id: r.run_id, mode };
    render();
    startPolling(r.run_id);
  } catch (e) { toast(e.message, true); }
}
function startPolling(runId) {
  clearInterval(S.poll);
  const tick = async () => {
    try {
      const st = await api(`/api/runs/${runId}/status`);
      S.startedRun = st;
      if (st.status === "complete" || st.status === "failed") {
        clearInterval(S.poll); S.poll = null; S.startedRun = null;
        await loadPackages();
        if (st.status === "complete") {
          await openRun(runId, false);
          const flags = (S.run?.items || []).filter((i) => FLAGS.has(i.finding?.status)).length;
          toast(`Validation read complete · ${flags} flag${flags === 1 ? "" : "s"} for your review`);
        } else {
          toast(`Validation read failed: ${st.error || "unknown error"}. Claims without findings stay unchecked.`, true);
          const p = pkg(); if (p?.latest) await openRun(p.latest.run_id, false);
        }
        render();
      } else if (S.view === "workspace" && S.runId === runId) {
        renderStage(); renderRail();
      }
    } catch (e) { clearInterval(S.poll); toast(e.message, true); }
  };
  tick();
  S.poll = setInterval(tick, 1500);
}

// ------------------------------------------------------------------ derived data
function lastRuling(item) { const d = item.finding?.dispositions || []; return d[d.length - 1] || null; }
function filtered() {
  const items = S.run?.items || [];
  const q = S.q.trim().toLowerCase();
  return items.filter((i) => (S.filter === "ALL" || i.finding?.status === S.filter || (S.filter === "OPEN" && FLAGS.has(i.finding?.status) && !lastRuling(i)))
    && (!q || `${i.claim.text} ${i.claim.source_passage} ${i.claim.topic} ${i.finding?.summary || ""}`.toLowerCase().includes(q)));
}
const current = () => (S.run?.items || []).find((i) => i.claim.claim_id === S.claimId) || null;

// ------------------------------------------------------------------ render: chrome
function render() {
  if (!S.session) return renderPicker();
  renderTop(); renderRail(); renderStage();
}

function renderTop() {
  const p = pkg();
  const ctx = $("#context");
  if (S.view === "workspace" && p) {
    ctx.innerHTML = `<button class="btn ghost icon show-sm" data-act="rail">${ic("menu")}</button>
      <b>${h(p.cryptonym || p.asset_id)}</b><span class="sep">/</span><span>Meeting ${h(fmtDate(p.meeting_date))}</span>
      <span class="sep">/</span><span class="mono">${h(p.package_id)}</span>`;
  } else {
    const t = { released: "Released findings", network: "Station network view", audit: "Audit log", workspace: "Workspace" }[S.view];
    ctx.innerHTML = `<button class="btn ghost icon show-sm" data-act="rail">${ic("menu")}</button><b>${h(t)}</b>`;
  }
  const u = S.session.user;
  const running = p?.running;
  let actions = "";
  if (S.view === "workspace" && p && can("run_validation")) {
    const m = S.session.agent_mode, labels = S.session.mode_labels;
    actions += `<select class="select hide-sm" id="modeSel" title="Agent mode">
        ${Object.entries(labels).map(([k, v]) => `<option value="${k}" ${k === m ? "selected" : ""}>${h(v)}</option>`).join("")}
      </select>
      <button class="btn primary" data-act="run" ${running ? "disabled" : ""}>${running ? '<span class="spin"></span> Reading…' : `${ic("play")} Run validation read`}</button>`;
  }
  actions += `<button class="btn ghost icon hide-sm" data-act="keys" title="Keyboard shortcuts">${ic("keyboard")}</button>
    <button class="who" data-act="who"><span class="avatar" style="background:${roleColor(u.role)}">${h(initials(u.name))}</span>
      <span class="meta"><b>${h(u.name.replace(/\s*\(.*\)/, ""))}</b><span>${h(ROLE_LABEL[u.role] || u.role)}</span></span></button>`;
  $("#topActions").innerHTML = actions;
}

function renderRail() {
  const groups = {};
  for (const p of S.packages) (groups[p.asset_id] ||= { name: p.cryptonym, items: [] }).items.push(p);
  const pkgs = Object.entries(groups).map(([aid, g]) => `
    <div class="asset-group">
      <div class="asset-title"><b>${h(g.name || aid)}</b><span>${h(aid)}</span></div>
      ${g.items.map(pkgButton).join("")}
    </div>`).join("") || `<div class="asset-title"><span>No packages in your compartments.</span></div>`;
  const nav = [
    can("view_packet") && ["workspace", "layers", "Workspace"],
    can("view_released") && ["released", "inbox", "Released findings"],
    can("view_network") && ["network", "network", "Network view"],
    can("view_audit") && ["audit", "list", "Audit log"],
  ].filter(Boolean).map(([v, icon, t]) => `<button class="nav-item ${S.view === v ? "active" : ""}" data-view="${v}">${ic(icon)}${t}</button>`).join("");
  $("#rail").innerHTML = `
    <div class="rail-head"><span class="eyebrow">Meeting packages</span>
      ${can("upload") ? `<button class="btn sm" data-act="upload">${ic("upload")} Upload</button>` : ""}</div>
    <div class="rail-scroll">${pkgs}</div>
    <nav class="rail-nav">${nav}</nav>
    <div class="rail-foot"><span class="dot"></span>Agent: ${h(S.session.mode_labels[S.session.agent_mode])}<br>
      <span style="margin-left:13px">Press search: ${h({ offline: "synthetic corpus", tavily: "Tavily", brave: "Brave", gdelt: "GDELT" }[S.session.osint_backend] || S.session.osint_backend)}</span></div>`;
}

function pkgButton(p) {
  const active = (S.view === "workspace" && p.package_id === S.pkgId) || (!can("view_packet") && S.relPkg === p.package_id);
  let row2;
  if (!can("view_packet")) {
    const n = (S.released || []).filter((r) => r.package_id === p.package_id).length;
    row2 = `<span>${n ? `${n} finding${n === 1 ? "" : "s"} released to you` : "Nothing released yet"}</span>`;
  } else if (p.running) {
    const st = p.package_id === S.pkgId && S.startedRun;
    row2 = `<span class="spin"></span><span>Agent reading${st ? ` · ${dur(st.elapsed_s)}` : "…"}</span>`;
  } else if (p.latest) {
    const c = p.latest.counts, total = p.latest.findings || 1;
    const seg = ORDER.filter((s) => c[s]).map((s) => `<i class="s-${s}" style="width:${(c[s] / total) * 100}%;background:var(--s)"></i>`).join("");
    const flags = (c.DISCREPANCY || 0) + (c.SIGNIFICANT_MATCH || 0);
    const note = p.latest.open_flags ? `<span class="flagnote">${p.latest.open_flags} open</span>`
      : flags ? `<span class="flagnote done">✓ all ruled</span>` : `<span class="flagnote" style="color:var(--muted)">No flags</span>`;
    row2 = `<span class="statusbar">${seg}</span>${note}`;
  } else row2 = `<span>Not yet read</span>`;
  return `<button class="pkg ${active ? "active" : ""}" data-pkg="${h(p.package_id)}">
      <div class="row1"><span class="date">${h(fmtDate(p.meeting_date))}</span><span class="pid">${h(p.package_id.replace("PKG-", ""))}</span></div>
      <div class="row2">${row2}</div></button>`;
}

// ------------------------------------------------------------------ render: stage
function renderStage() {
  const st = $("#stage");
  st.classList.toggle("inspecting", !!S.inspecting);
  if (S.view !== "workspace") { st.className = "stage"; st.innerHTML = renderPage(); return; }
  const p = pkg();
  if (!p) { st.className = "stage"; st.innerHTML = emptyWelcome(); return; }
  if (p.running && (!S.run || S.runId === p.running.run_id)) { st.className = "stage"; st.innerHTML = runner(p); return; }
  if (!S.run) { st.className = "stage"; st.innerHTML = notRead(p); return; }
  st.className = "stage split" + (S.inspecting ? " inspecting" : "");
  const qScroll = $(".queue")?.scrollTop || 0, iScroll = $(".inspector")?.scrollTop || 0;
  st.innerHTML = `<section class="col queue">${queue()}</section><section class="col inspector" id="inspector">${inspector()}</section>`;
  $(".queue").scrollTop = qScroll;
  if (S._keepInspectorScroll) $(".inspector").scrollTop = iScroll;
  S._keepInspectorScroll = false;
  const act = $(".claim.active");
  if (act && S._scrollIntoView) { act.scrollIntoView({ block: "nearest" }); S._scrollIntoView = false; }
}

function emptyWelcome() {
  return `<div class="empty"><div class="inner"><span class="glyph">${ic("shield")}</span>
    <h3>Independent validation, one screen</h3>
    <p>Pick a meeting package on the left, or upload a new Ops Cable and FIRs.</p>
    <div class="flow"><div><b>1</b><span>The agent extracts each claim and picks only the checks that bear on it.</span></div>
    <div><b>2</b><span>You review the evidence, line by line, in a single queue.</span></div>
    <div><b>3</b><span>You rule on every flag with a written reason. Nothing is released until you do.</span></div></div>
    ${can("upload") ? `<p style="margin-top:22px"><button class="btn primary" data-act="upload">${ic("upload")} Upload a package</button></p>` : ""}</div></div>`;
}

function notRead(p) {
  return `<div class="empty"><div class="inner"><span class="glyph">${ic("file")}</span>
    <h3>No validation read yet</h3>
    <p>${h(p.documents.length)} document${p.documents.length === 1 ? "" : "s"} ingested: ${p.documents.map((d) => h(d.filename)).join(", ")}.
       The originals are now read-only.</p>
    ${can("run_validation") ? `<button class="btn primary" data-act="run">${ic("play")} Run validation read</button>` : `<p>A validation officer runs the read.</p>`}
  </div></div>`;
}

function runner(p) {
  const st = S.startedRun || { stage: "Starting", elapsed_s: 0, claims: 0, checks: 0, findings: 0 };
  const phase = !st.claims ? 0 : !st.findings ? 1 : 2;
  const rows = [
    ["Reading the cables and extracting claims", st.claims ? `${st.claims} claims` : ""],
    ["Agent selecting and running checks", st.checks ? `${st.checks} checks` : ""],
    ["Assembling the evidence packet", st.findings ? `${st.findings} findings` : ""],
  ].map(([t, n], i) => `<div class="stage-row ${i < phase ? "done" : i === phase ? "now" : ""}"><span class="ring"></span><span>${t}</span><span class="mono">${n}</span></div>`).join("");
  const mode = S.session.mode_labels[p.running?.mode] || "";
  return `<div class="empty"><div class="runner card" style="padding:22px 24px">
      <div class="eyebrow">Validation read in progress ${mode ? "· " + h(mode) : ""}</div>
      <h3 style="margin:6px 0 2px;font-size:17px">${h(p.cryptonym || p.asset_id)} · ${h(fmtDate(p.meeting_date))}</h3>
      <p style="color:var(--muted);margin:0 0 12px;font-size:13px">Elapsed ${dur(st.elapsed_s)}. Claude-backed reads usually take 3–5 minutes.</p>
      ${rows}
      <p style="color:var(--muted);font-size:12px;margin:14px 0 0">Every query is logged. Location pulls are limited to the asset's own devices and each claim's time window.</p>
    </div></div>`;
}

// ------------------------------------------------------------------ queue
function queue() {
  const r = S.run.run, p = { ...S.run.package, ...(pkg() || {}) }, items = S.run.items;
  const flags = items.filter((i) => FLAGS.has(i.finding?.status));
  const ruled = items.filter(lastRuling).length;
  const openFlags = flags.filter((i) => !lastRuling(i)).length;
  const counts = {}; items.forEach((i) => (counts[i.finding?.status] = (counts[i.finding?.status] || 0) + 1));
  const runs = (pkg()?.runs || []).filter((x) => x.status === "complete");
  const chips = [["ALL", "All", items.length], ["OPEN", "Open flags", openFlags],
    ...ORDER.filter((s) => counts[s]).map((s) => [s, label(s), counts[s]])]
    .map(([k, t, n]) => `<button class="chip ${S.filter === k ? "on" : ""} ${ORDER.includes(k) ? "s-" + k : ""}" data-filter="${k}">
      ${ORDER.includes(k) ? '<span class="sdot"></span>' : ""}${h(t)} <span class="n">${n}</span></button>`).join("");
  const list = filtered();
  let html = "", lastGroup = null;
  for (const it of list) {
    const s = it.finding?.status || "UNCHECKED";
    if (s !== lastGroup) { const n = list.filter((x) => x.finding?.status === s).length; html += `<div class="q-group s-${s}"><span class="sdot"></span>${h(label(s))} <span class="n">${n}</span></div>`; lastGroup = s; }
    html += claimRow(it);
  }
  if (!list.length) html = `<div class="empty" style="height:auto;padding:40px 10px"><div class="inner"><p>No claims match this filter.</p><button class="btn sm" data-filter="ALL">Show all</button></div></div>`;
  return `<div class="q-head">
      <div class="q-title"><div><h1>${h(p.cryptonym || p.asset_id)} · ${h(fmtDate(p.meeting_date))}</h1>
        <div class="sub">${h(S.session.mode_labels[r.mode] || r.mode)} · ${dur(r.duration_s)} · <span class="mono">${h(r.run_id)}</span></div></div>
        ${runs.length > 1 ? `<select class="select" data-act="runsel" title="Earlier reads">${runs.map((x) => `<option value="${x.run_id}" ${x.run_id === r.run_id ? "selected" : ""}>Read ${h(fmtDate(x.started_at))} ${fmtTime(x.started_at)} · ${h(S.session.mode_labels[x.mode] || x.mode)}</option>`).join("")}</select>` : ""}
      </div>
      <div class="progress"><div class="lbl"><span><b>${ruled}</b> of ${items.length} ruled · <b>${openFlags}</b> open flag${openFlags === 1 ? "" : "s"}</span><span>No asset score — rulings are yours</span></div>
        <div class="bar"><i style="width:${items.length ? (ruled / items.length) * 100 : 0}%"></i></div></div>
      <div class="filters">${chips}</div>
      <div class="search">${ic("search")}<input id="q" placeholder="Search claims, places, topics" value="${h(S.q)}"><span class="kbd">/</span></div>
    </div>
    <div class="q-list">${html}</div>`;
}

function claimRow(it) {
  const c = it.claim, f = it.finding, s = f?.status || "UNCHECKED", d = lastRuling(it);
  const doc = c.doc_type === "OPS_CABLE" ? "Ops cable" : "FIR";
  const ev = f?.evidence?.length || 0;
  const pill = d ? `<span class="pill ${d.decision === "confirmed" ? "ruled" : d.decision === "dismissed" ? "dismissed" : "further"}">${h(DECISION_SHORT[d.decision])}</span>`
    : FLAGS.has(s) ? `<span class="pill open">Needs ruling</span>` : "";
  return `<button class="claim s-${s} ${c.claim_id === S.claimId ? "active" : ""}" data-claim="${h(c.claim_id)}">
      <span class="stripe"></span>
      <span><span class="txt">${h(c.text)}</span>
        <span class="meta"><span>${doc} · line ${c.line_no}</span><span>·</span><span>${h(c.topic || c.claim_type)}</span>${ev ? `<span>·</span><span>${ev} record${ev === 1 ? "" : "s"}</span>` : ""}</span></span>
      <span class="side">${pill}</span></button>`;
}

// ------------------------------------------------------------------ inspector
function inspector() {
  const it = current();
  if (!it) return `<div class="empty"><div class="inner"><p>Select a claim to see its evidence.</p></div></div>`;
  const c = it.claim, f = it.finding || {}, s = f.status || "UNCHECKED";
  const list = filtered(), idx = list.findIndex((x) => x.claim.claim_id === c.claim_id);
  const doc = S.run.documents[c.doc_id];
  const facts = [
    c.window_start && `<span class="fact"><span>Window</span> ${fmtTime(c.window_start)}–${fmtTime(c.window_end)} · ${fmtDate(c.window_start)}</span>`,
    ...(c.places || []).map((pl) => `<span class="fact"><span>Place</span> ${h(pl)}</span>`),
    `<span class="fact"><span>Type</span> ${h(c.claim_type)}</span>`,
    c.claim_date && `<span class="fact"><span>Reported</span> ${fmtDate(c.claim_date)}</span>`,
  ].filter(Boolean).join("");
  return `<div class="ins">
    <div class="ins-head">
      <button class="btn ghost icon show-sm" data-act="back">${ic("back")}</button>
      <span class="badge s-${s}">${h(label(s))}</span>
      <span class="where"><b>${h(doc?.doc_type === "OPS_CABLE" ? "Ops cable" : "FIR")} ${h(doc?.doc_ref || doc?.filename || "")}</b> · line ${c.line_no}</span>
      <span class="nav"><button class="btn ghost icon sm" data-act="prev" title="Previous (k)" ${idx <= 0 ? "disabled" : ""}>${ic("up")}</button>
        <button class="btn ghost icon sm" data-act="next" title="Next (j)" ${idx >= list.length - 1 ? "disabled" : ""}>${ic("down")}</button></span>
    </div>
    <h2>${h(c.text)}</h2>
    <div class="facts">${facts}</div>

    <div class="section"><div class="eyebrow">Source <span class="line"></span></div>
      <div class="card">${sourceExcerpt(doc, c.line_no)}
        <div class="source-foot"><span>Original record · read-only</span><button class="linkbtn" data-act="doc" data-doc="${h(c.doc_id)}" data-line="${c.line_no}">Open full document</button></div></div></div>

    ${evidenceSection(it)}
    ${f.summary ? `<div class="section"><div class="eyebrow">Agent's reading of the records <span class="line"></span></div>
      <div class="card"><div class="prose">${h(f.summary)}</div></div></div>` : ""}
    ${(f.uncertainties || []).length ? `<div class="section"><div class="eyebrow">Open questions <span class="line"></span></div>
      <div class="card"><ul class="qs">${f.uncertainties.map((u) => `<li>${h(u)}</li>`).join("")}</ul></div></div>` : ""}
    ${checksSection(f)}
    ${(f.guardrail_notes || []).length ? `<div class="section"><div class="card notes"><details><summary>System notes (${f.guardrail_notes.length})</summary>
      <ul>${f.guardrail_notes.map((n) => `<li>${h(n)}</li>`).join("")}</ul></details></div></div>` : ""}
    ${composer(it)}
  </div>`;
}

function sourceExcerpt(doc, line) {
  if (!doc) return "";
  const lines = doc.lines.filter((l) => l.line_no >= line - 2 && l.line_no <= line + 2 && (l.text.trim() || l.line_no === line));
  return `<div class="source">${lines.map((l) => `<div class="ln ${l.line_no === line ? "hit" : ""}"><span class="n">${l.line_no}</span><span class="t">${h(l.text)}</span></div>`).join("")}</div>`;
}

function evidenceSection(it) {
  const ev = it.finding?.evidence || [];
  if (!ev.length) {
    const s = it.finding?.status;
    const msg = s === "NEEDS_CLARIFICATION" ? "Held for human clarification before any check runs."
      : "No record outside the asset bears on this claim. It stays unchecked — never clean.";
    return `<div class="section"><div class="eyebrow">Evidence <span class="line"></span></div>
      <div class="callout">${ic("info")}<span>${h(msg)}</span></div></div>`;
  }
  const seen = new Set();
  const uniq = ev.filter((e) => !seen.has(e.record_id) && seen.add(e.record_id));
  const pings = uniq.filter((e) => e.check === "location_records" && e.record && e.record.lat != null);
  return `<div class="section"><div class="eyebrow">Evidence · ${uniq.length} record${uniq.length === 1 ? "" : "s"} <span class="line"></span></div>
    <div class="card">${pings.length ? `<div class="map">${pingMap(pings, it)}</div>` : ""}${uniq.map(evCard).join("")}</div></div>`;
}

function evCard(e) {
  const r = e.record || {};
  const title = { location_records: r.ts ? `${fmtTime(r.ts)} · ${r.nearest_place || ""}` : "",
    open_source: `${r.outlet || ""} · ${fmtDate(r.published)}`, prior_reporting: `${fmtDate(r.date)} · ${r.doc_ref || ""}`,
    cross_source: `${r.source_id || ""} · ${fmtDate(r.date)}`, ci_surveillance: `${fmtDate(r.date)} · ${r.location || ""}` }[e.check] || "";
  const body = r.text || r.observation || r.title || e.excerpt;
  const skip = new Set(["record_id", "text", "observation", "title", "lat", "lon"]);
  const kv = Object.entries(r).filter(([k, v]) => !skip.has(k) && v !== null && v !== "" && typeof v !== "object")
    .map(([k, v]) => `<dt>${h(k.replace(/_/g, " "))}</dt><dd>${k === "url" ? `<a href="${h(v)}" target="_blank" rel="noopener">${h(v)}</a>` : h(v)}</dd>`).join("");
  return `<div class="ev"><span class="ico">${ic(e.check)}</span><div>
      <div class="top"><b>${h(CHECK_LABEL[e.check] || e.check)}</b><span class="mono">${h(e.record_id)}</span><span>${h(title)}</span></div>
      <div class="what">${h(body)}</div>
      ${e.excerpt && e.excerpt !== body && !String(body).toLowerCase().includes(String(e.excerpt).toLowerCase().slice(0, 40)) && !String(e.excerpt).toLowerCase().includes(String(body).toLowerCase().slice(0, 40)) ? `<div class="what" style="color:var(--muted);font-size:12.5px;margin-top:4px">${h(e.excerpt)}</div>` : ""}
      <details><summary>Record detail</summary><dl class="kv">${kv}</dl></details></div></div>`;
}

// A small, honest map: named places as reference points, the cited pings in time order.
function pingMap(pings, it) {
  const places = S.run.places || [];
  const claimed = (it.claim.places || []).map((x) => x.toLowerCase());
  const named = new Set(pings.map((p) => p.record.nearest_place));
  const isClaimed = (pl) => claimed.some((c) => pl.name.toLowerCase().includes(c) || c.includes(pl.name.toLowerCase().split(" (")[0]));
  const show = places.filter((pl) => named.has(pl.name) || isClaimed(pl));
  const pts = [...show.map((p) => [p.lat, p.lon]), ...pings.map((p) => [p.record.lat, p.record.lon])];
  const lat0 = pts.reduce((a, p) => a + p[0], 0) / pts.length, k = Math.cos((lat0 * Math.PI) / 180);
  const xs = pts.map((p) => p[1] * k), ys = pts.map((p) => p[0]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const W = 640, H = 230, pad = 46, span = Math.max(maxX - minX, (maxY - minY) * (W / H), 0.004);
  const sx = (lon) => pad + ((lon * k - minX) / span) * (W - 2 * pad) + ((W - 2 * pad) - ((maxX - minX) / span) * (W - 2 * pad)) / 2;
  const sy = (lat) => H / 2 + ((minY + maxY) / 2 - lat) / span * (W - 2 * pad);
  const ordered = [...pings].sort((a, b) => String(a.record.ts).localeCompare(String(b.record.ts)));
  const disc = it.finding.status === "DISCREPANCY" ? "var(--disc)" : "var(--match)";
  const path = ordered.map((p, i) => `${i ? "L" : "M"}${sx(p.record.lon).toFixed(1)},${sy(p.record.lat).toFixed(1)}`).join(" ");
  const placeSvg = show.map((pl) => {
    const x = sx(pl.lon), y = sy(pl.lat), c = isClaimed(pl);
    return `<g><circle cx="${x}" cy="${y}" r="${c ? 9 : 4}" fill="${c ? "none" : "var(--faint)"}" stroke="${c ? "var(--accent)" : "none"}" stroke-width="2" ${c ? 'stroke-dasharray="3 2"' : ""}/>
      <text x="${x + (c ? 13 : 8)}" y="${y + 4}" font-size="11" fill="var(--muted)">${h(pl.name.replace(/\s*\(.*\)/, ""))}</text></g>`;
  }).join("");
  const pingSvg = ordered.map((p, i) => `<g><circle cx="${sx(p.record.lon)}" cy="${sy(p.record.lat)}" r="10" fill="${disc}" opacity=".95"/>
      <text x="${sx(p.record.lon)}" y="${sy(p.record.lat) + 4}" font-size="10.5" font-weight="700" text-anchor="middle" fill="#fff">${i + 1}</text></g>`).join("");
  const legend = ordered.map((p, i) => `<span><b>${i + 1}</b> ${fmtTime(p.record.ts)} · ${h(p.record.record_id)}</span>`).join("");
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Device pings relative to named places">
      <rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="8" fill="var(--panel-2)" stroke="var(--line)"/>
      <path d="${path}" fill="none" stroke="${disc}" stroke-width="1.6" stroke-dasharray="5 4" opacity=".7"/>
      ${placeSvg}${pingSvg}</svg>
    <div class="legend"><span><i style="background:${disc}"></i>Device ping, numbered in time order</span><span><i style="border:2px dashed var(--accent)"></i>Place the asset named</span>${legend}</div>`;
}

function checksSection(f) {
  const cs = f.checks_selected || {};
  const steps = (cs.checks || []).map((ch) => `<li><span class="st ${h(ch.status)}"></span>
      <span><span class="nm">${h(CHECK_LABEL[ch.check] || ch.check)}</span><div class="why">${h(ch.reason)}</div></span>
      <span class="rc">${ch.status === "ok" ? `${ch.records_returned} rec` : h(ch.status.replace("_", " "))}</span></li>`).join("");
  const notRun = (cs.not_selected || []).map((k) => CHECK_LABEL[k] || k).join(", ");
  const nc = (f.checks_not_completed || []);
  return `<div class="section"><div class="eyebrow">How the agent checked <span class="line"></span></div>
    <div class="card">${steps ? `<ul class="steps">${steps}</ul>` : `<div class="notrun" style="padding-top:12px">No checks ran for this claim.</div>`}
      ${notRun ? `<div class="notrun">Not selected: ${h(notRun)}. Choosing checks is the agent's judgment — request more validation if you want them run.</div>` : ""}
      ${nc.length ? `<div class="notrun" style="color:var(--disc)">Not completed: ${nc.map(h).join(" · ")}</div>` : ""}</div></div>`;
}

function composer(it) {
  const f = it.finding;
  if (!f || !can("dispose")) return "";
  const d = (S.drafts[f.finding_id] ||= { decision: FLAGS.has(f.status) ? "confirmed" : "dismissed", rationale: "", release: [] });
  const hist = (f.dispositions || []).map((x) => `<div class="ruling"><span class="pill ${x.decision === "confirmed" ? "ruled" : x.decision === "dismissed" ? "dismissed" : "further"}">${h(DECISION_SHORT[x.decision])}</span>
      <span>“${h(x.rationale)}”</span><span class="who2">${h(x.decided_by)} · ${fmtTime(x.decided_at)}${x.release_to.length ? " · to " + x.release_to.map((r) => ROLE_LABEL[r] || r).join(", ") : ""}</span></div>`).join("");
  const segs = Object.entries({ confirmed: "Confirm", dismissed: "Dismiss", further_validation: "More validation" })
    .map(([k, t], i) => `<button class="${d.decision === k ? "on" : ""}" data-dec="${k}">${t} <span class="kbd">${i + 1}</span></button>`).join("");
  const rel = S.session.releasable_roles.map((r) => `<button class="toggle ${d.release.includes(r) ? "on" : ""}" data-rel="${r}">${h(ROLE_LABEL[r] || r)}</button>`).join("");
  const n = d.rationale.trim().length;
  if (!FLAGS.has(f.status) && !d.open && !(f.dispositions || []).length) {
    return `<div class="composer" style="display:flex;align-items:center;gap:10px"><span style="font-size:13px;color:var(--muted);flex:1">
      ${f.status === "CORROBORATED" ? "Externally corroborated." : "Not a flag."} A ruling is optional for this claim.</span>
      <button class="btn sm" data-act="opencomposer">Add a ruling</button></div>`;
  }
  return `<div class="composer">
    ${hist ? `<div class="history">${hist}</div>` : ""}
    <div class="comp-top"><div class="seg" role="group" aria-label="Ruling">${segs}</div>
      <span class="rel-wrap"><span class="lbl">Release to</span>${rel}</span></div>
    <div class="comp-main"><textarea id="rationale" rows="1" placeholder="Why? Your reasoning is required (20+ characters)">${h(d.rationale)}</textarea>
      <div class="comp-send"><span class="counter ${n >= 20 ? "ok" : ""}" id="counter">${n >= 20 ? "✓" : `${n}/20`}</span>
        <button class="btn primary" data-act="rule" ${n >= 20 ? "" : "disabled"}>Record <span class="kbd">⌘↵</span></button></div></div>
  </div>`;
}

// ------------------------------------------------------------------ full-width pages
function renderPage() {
  if (S.view === "released") return releasedPage();
  if (S.view === "network") return networkPage();
  if (S.view === "audit") return auditPage();
  return "";
}
const loading = `<div class="empty"><div class="inner"><span class="spin"></span></div></div>`;

function releasedPage() {
  if (!S.released) return loading;
  const rel = S.relPkg ? S.released.filter((r) => r.package_id === S.relPkg) : S.released;
  const rows = rel.map((r) => `<div class="card rel s-${r.status}">
      <div><div class="claimtxt">${h(r.claim_text)}</div><div class="src">${h(r.asset_id)} · ${h(r.doc_ref || r.filename)} line ${r.line_no}</div></div>
      <div style="display:flex;gap:6px;align-items:flex-start"><span class="badge s-${r.status}">${h(label(r.status))}</span>
        <span class="pill ${r.decision === "confirmed" ? "ruled" : r.decision === "dismissed" ? "dismissed" : "further"}">${h(DECISION_SHORT[r.decision])}</span></div>
      <div class="rat">${h(r.rationale)}<div class="src" style="margin-top:4px">${h(r.decided_by)} · ${h(fmtDate(r.decided_at))} ${fmtTime(r.decided_at)}</div></div></div>`).join("");
  return `<div class="page"><div class="page-head"><div><h1>Released findings</h1>
      <p>Findings a validation officer has ruled on and released to your role. You see the officer's ruling and reasoning, never the raw location or CI records.</p></div>
      ${S.relPkg ? `<button class="btn sm" data-act="allrel">Showing ${h(S.relPkg)} · show all</button>` : ""}</div>
    <div class="page-body">${rows || `<div class="callout">${ic("inbox")}<span>Nothing has been released to you yet.</span></div>`}</div></div>`;
}

function networkPage() {
  const n = S.network;
  if (!n) return loading;
  const rep = n.pairs.filter((p) => p.count >= 2).map((p) => `<div class="callout warn">${ic("alert")}<span><b>${h(p.sources.join(" ↔ "))}</b> aligned on ${p.count} separate stories (${h(p.clusters.join(", "))}). ${h(p.note)}</span></div>`).join("");
  const cl = n.clusters.map((c) => `<div class="card cluster">
      <div class="hd"><b>${h(c.cluster_id)}</b>${c.sources.map((s) => `<span class="srcchip">${h(s)}</span>`).join("")}
        <span style="color:var(--muted);font-size:12.5px">First reported ${h(fmtDate(c.first_reported))} by ${h(c.first_source)} · span ${c.span_days} day${c.span_days === 1 ? "" : "s"}</span></div>
      ${c.indicators.length ? `<ul class="ind">${c.indicators.map((i) => `<li>${h(i)}</li>`).join("")}</ul>` : ""}
      <div class="timeline">${c.members.map((m) => `<div class="tl"><span class="d">${h(fmtDate(m.date))}</span>
          <span class="s">${h(m.source)}<span>${h(m.kind)}</span></span><span class="x">${h(m.text)} <span class="mono" style="color:var(--faint)">${h(m.item_id)}</span></span></div>`).join("")}</div></div>`).join("");
  return `<div class="page"><div class="page-head"><div><h1>Station network view</h1>
      <p>Stories reported by more than one source, across every asset and source you are cleared for. ${h(n.items_considered)} reporting items considered.</p></div></div>
    <div class="page-body"><div class="callout">${ic("info")}<span>${h(n.caveat)}</span></div>${rep}${cl || `<div class="callout">No story is reported by more than one source.</div>`}</div></div>`;
}

function auditPage() {
  if (!S.audit) return loading;
  const q = S.auditQ.toLowerCase();
  const rows = S.audit.filter((r) => !q || `${r.actor} ${r.action} ${r.asset_id} ${r.detail} ${r.outcome}`.toLowerCase().includes(q)).slice(0, 600);
  return `<div class="page"><div class="page-head"><div><h1>Audit log</h1>
      <p>Append-only. Every agent query, every location pull (logged as a collection act), every view, denial and ruling.</p></div>
      <div class="search" style="margin:0;width:300px">${ic("search")}<input id="auditQ" placeholder="Filter by actor, action, asset…" value="${h(S.auditQ)}"></div></div>
    <div class="page-body"><div class="card audit" style="overflow:auto"><table>
      <thead><tr><th>#</th><th>Time (UTC)</th><th>Actor</th><th>Action</th><th>Asset</th><th>Outcome</th><th>Detail</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td class="mono">${r.seq}</td><td class="mono">${h(String(r.ts).slice(5, 16))}</td><td>${h(r.actor)}</td>
        <td class="mono">${h(r.action)}</td><td>${h(r.asset_id || "")}</td><td><span class="outcome ${h(r.outcome)}">${h(r.outcome)}</span></td><td class="det">${h(r.detail)}</td></tr>`).join("")}</tbody>
    </table></div></div></div>`;
}

// ------------------------------------------------------------------ overlays
function closeMenus() { document.querySelectorAll(".menu,.drawer,.modal").forEach((m) => m.remove()); $("#scrim").hidden = true; }
function overlay(html) {
  closeMenus();
  $("#scrim").hidden = false;
  document.body.insertAdjacentHTML("beforeend", html);
}

function whoMenu(anchor) {
  closeMenus();
  const r = anchor.getBoundingClientRect();
  const items = S.users.map((u) => `<button class="${u.user_id === S.session.user.user_id ? "on" : ""}" data-user="${h(u.user_id)}">
      <span class="avatar" style="background:${roleColor(u.role)}">${h(initials(u.name))}</span>
      <span class="u"><b>${h(u.name)}</b><span>${h(ROLE_LABEL[u.role])} · ${h(u.compartments.join(", "))}</span></span></button>`).join("");
  document.body.insertAdjacentHTML("beforeend", `<div class="menu" style="top:${r.bottom + 6}px;right:${innerWidth - r.right}px">
      <div class="mh">Switch identity</div>${items}</div>`);
}

function docModal(docId, line) {
  const d = S.run.documents[docId];
  overlay(`<div class="modal" role="dialog" aria-label="Document">
    <header><h3>${h(d.doc_type === "OPS_CABLE" ? "Ops cable" : "FIR")} · ${h(d.doc_ref || d.filename)}</h3>
      <span style="flex:1;color:var(--muted);font-size:12.5px">Read-only original</span><button class="btn ghost icon" data-act="close">${ic("x")}</button></header>
    <div class="body"><div class="source" style="padding:10px 0">${d.lines.map((l) => `<div class="ln ${l.line_no === line ? "hit" : ""}" id="L${l.line_no}"><span class="n">${l.line_no}</span><span class="t">${h(l.text) || " "}</span></div>`).join("")}</div></div></div>`);
  $(`#L${line}`)?.scrollIntoView({ block: "center" });
}

function keysModal() {
  overlay(`<div class="modal" style="width:min(460px,94vw)"><header><h3>Keyboard shortcuts</h3><button class="btn ghost icon" data-act="close">${ic("x")}</button></header>
    <div class="shortcuts">
      <span class="kbd">j</span><span>Next claim</span><span class="kbd">k</span><span>Previous claim</span>
      <span class="kbd">/</span><span>Search claims</span><span class="kbd">1 2 3</span><span>Confirm · Dismiss · More validation</span>
      <span class="kbd">r</span><span>Write the rationale</span><span class="kbd">⌘ ↵</span><span>Record ruling</span>
      <span class="kbd">o</span><span>Open the source document</span><span class="kbd">Esc</span><span>Close</span></div></div>`);
}

function uploadDrawer() {
  const assets = S.session.user.compartments;
  overlay(`<form class="drawer" id="uploadForm">
    <header><h3>Upload a meeting package</h3><button type="button" class="btn ghost icon" data-act="close">${ic("x")}</button></header>
    <div class="body">
      <div class="row2col">
        <div class="field"><label>Asset</label><select name="asset_id">${assets.map((a) => `<option>${h(a)}</option>`).join("")}</select>
          <div class="hint">Only formally recruited assets in your compartments.</div></div>
        <div class="field"><label>Meeting date</label><input type="date" name="meeting_date"></div>
      </div>
      <div class="field"><label>Package ID <span style="color:var(--faint);font-weight:400">optional</span></label><input name="package_id" placeholder="PKG-2026-1110"></div>
      <div class="field"><label>Operational cable</label>
        <label class="drop" data-drop="ops_file"><b>Drop the Ops Cable here</b>or click to choose a .txt file<div class="files" id="ops_file_names"></div>
          <input type="file" name="ops_file" accept=".txt" hidden></label>
        <button type="button" class="linkbtn" data-act="pastetoggle" data-target="ops_text" style="margin-top:6px">Paste text instead</button>
        <textarea name="ops_text" id="ops_text" hidden placeholder="CABLE: …"></textarea></div>
      <div class="field"><label>Foreign Intelligence Reports</label>
        <label class="drop" data-drop="fir_files"><b>Drop one or more FIRs here</b>or click to choose files<div class="files" id="fir_files_names"></div>
          <input type="file" name="fir_files" accept=".txt" multiple hidden></label>
        <button type="button" class="linkbtn" data-act="pastetoggle" data-target="fir_text" style="margin-top:6px">Paste an FIR instead</button>
        <textarea name="fir_text" id="fir_text" hidden placeholder="REPORT: …"></textarea></div>
      <div class="callout">${ic("shield")}<span>Originals become read-only once ingested. Every line is numbered so any later flag traces to the exact sentence.</span></div>
    </div>
    <footer><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary" type="submit">${ic("upload")} Ingest package</button></footer>
  </form>`);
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
function selectClaim(id, scroll = true) {
  S.claimId = id; S.inspecting = true; S._scrollIntoView = scroll;
  renderStage();
  $("#inspector")?.scrollTo({ top: 0 });
}
function step(delta) {
  const list = filtered(); if (!list.length) return;
  const i = list.findIndex((x) => x.claim.claim_id === S.claimId);
  const n = list[Math.max(0, Math.min(list.length - 1, (i < 0 ? 0 : i + delta)))];
  if (n) selectClaim(n.claim.claim_id);
}

async function submitRuling() {
  const it = current(); if (!it?.finding) return;
  const f = it.finding, d = S.drafts[f.finding_id];
  if (!d || d.rationale.trim().length < 20) return toast("Write at least 20 characters of reasoning.", true);
  try {
    const r = await api(`/api/findings/${f.finding_id}/disposition`, { method: "POST", json: { decision: d.decision, rationale: d.rationale, release_to: d.release } });
    f.dispositions = r.dispositions;
    delete S.drafts[f.finding_id];
    toast(`Ruling recorded${d.release.length ? " and released" : ""}.`);
    loadPackages().then(renderRail);
    const next = filtered().find((x) => FLAGS.has(x.finding?.status) && !lastRuling(x));
    if (next) selectClaim(next.claim.claim_id); else { renderStage(); toast("All flags in this read have a ruling."); }
  } catch (e) { toast(e.message, true); }
}

document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-user],[data-pkg],[data-view],[data-filter],[data-claim],[data-dec],[data-rel],[data-act]");
  if (!t) { if (!e.target.closest(".menu")) document.querySelectorAll(".menu").forEach((m) => m.remove()); return; }
  if (t.dataset.user) return signIn(t.dataset.user);
  if (t.dataset.pkg) return selectPackage(t.dataset.pkg);
  if (t.dataset.view) return t.dataset.view === "workspace" ? (S.view = "workspace", S.pkgId ? selectPackage(S.pkgId) : render()) : loadView(t.dataset.view);
  if (t.dataset.filter) { S.filter = t.dataset.filter; const l = filtered(); if (!l.find((x) => x.claim.claim_id === S.claimId)) S.claimId = l[0]?.claim.claim_id || null; return renderStage(); }
  if (t.dataset.claim) return selectClaim(t.dataset.claim, false);
  if (t.dataset.dec) { const f = current()?.finding; S.drafts[f.finding_id].decision = t.dataset.dec; S._keepInspectorScroll = true; return renderStage(); }
  if (t.dataset.rel) { const d = S.drafts[current().finding.finding_id]; d.release = d.release.includes(t.dataset.rel) ? d.release.filter((x) => x !== t.dataset.rel) : [...d.release, t.dataset.rel]; S._keepInspectorScroll = true; return renderStage(); }
  switch (t.dataset.act) {
    case "run": return startRun();
    case "who": e.stopPropagation(); return whoMenu(t);
    case "upload": return uploadDrawer();
    case "keys": return keysModal();
    case "close": return closeMenus();
    case "doc": return docModal(t.dataset.doc, +t.dataset.line);
    case "prev": return step(-1);
    case "next": return step(1);
    case "rule": return submitRuling();
    case "back": S.inspecting = false; return renderStage();
    case "allrel": S.relPkg = null; return render();
    case "opencomposer": { const f = current().finding; S.drafts[f.finding_id].open = true; S._keepInspectorScroll = true; renderStage(); return $("#rationale")?.focus(); }
    case "rail": return $("#shell").classList.toggle("rail-open");
    case "pastetoggle": { const ta = $("#" + t.dataset.target); ta.hidden = !ta.hidden; if (!ta.hidden) ta.focus(); return; }
  }
});
document.addEventListener("change", (e) => { if (e.target.dataset.act === "runsel") openRun(e.target.value); });
document.addEventListener("input", (e) => {
  if (e.target.id === "q") { S.q = e.target.value; const pos = e.target.selectionStart; renderStage(); const q = $("#q"); q.focus(); q.setSelectionRange(pos, pos); }
  if (e.target.id === "auditQ") { S.auditQ = e.target.value; const pos = e.target.selectionStart; renderStage(); const q = $("#auditQ"); q.focus(); q.setSelectionRange(pos, pos); }
  if (e.target.id === "rationale") {
    const d = S.drafts[current().finding.finding_id]; d.rationale = e.target.value;
    const n = d.rationale.trim().length, c = $("#counter"), b = $('[data-act="rule"]');
    c.textContent = n >= 20 ? "✓" : `${n}/20`; c.classList.toggle("ok", n >= 20); b.disabled = n < 20;
  }
});
document.addEventListener("submit", async (e) => {
  if (e.target.id !== "uploadForm") return;
  e.preventDefault();
  const btn = e.target.querySelector('[type="submit"]'); btn.disabled = true;
  try {
    const r = await api("/api/packages", { method: "POST", body: new FormData(e.target) });
    closeMenus(); toast(`Package ${r.package_id} ingested.`);
    await loadPackages(); selectPackage(r.package_id);
  } catch (err) { toast(err.message, true); btn.disabled = false; }
});
$("#scrim").addEventListener("click", closeMenus);

document.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if (e.key === "Escape") { if (typing) document.activeElement.blur(); return closeMenus(); }
  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); return submitRuling(); }
  if (typing || S.view !== "workspace" || !S.run || e.metaKey || e.ctrlKey || e.altKey) return;
  const map = { j: () => step(1), ArrowDown: () => step(1), k: () => step(-1), ArrowUp: () => step(-1),
    "/": () => $("#q")?.focus(), r: () => $("#rationale")?.focus(),
    o: () => { const c = current(); if (c) docModal(c.claim.doc_id, c.claim.line_no); }, "?": keysModal };
  if (["1", "2", "3"].includes(e.key) && current()?.finding && can("dispose")) {
    S.drafts[current().finding.finding_id].decision = ["confirmed", "dismissed", "further_validation"][+e.key - 1];
    S._keepInspectorScroll = true; e.preventDefault(); return renderStage();
  }
  if (map[e.key]) { e.preventDefault(); map[e.key](); }
});

$("#stage").innerHTML = loading;
boot().catch((e) => toast(e.message, true));
})();
