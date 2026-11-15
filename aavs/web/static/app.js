/* AAVS — guided validation workflow. Plain JS, no build step.
   Each package moves through four steps: Intake -> Agent read -> Review -> Release.
   The server enforces every permission; this file only decides layout. */
(() => {
"use strict";

// ------------------------------------------------------------------ state
const S = {
  session: null, users: [], packages: [], view: "home",
  pkgId: null, step: 1, runId: null, run: null, docs: null, docTab: 0,
  claimId: null, drafts: {}, relDraft: {}, open: { reading: false, checks: false },
  poll: null, progress: null, released: null, relPkg: null, network: null, audit: null, auditQ: "", leafletMap: null, mapTimer: null,
};
const ORDER = ["DISCREPANCY", "SIGNIFICANT_MATCH", "NEEDS_CLARIFICATION", "UNCHECKED", "CORROBORATED"];
const FLAGS = new Set(["DISCREPANCY", "SIGNIFICANT_MATCH"]);
const STEPS = ["Intake", "Agent read", "Review", "Release"];
const DECISION_SHORT = { confirmed: "Confirmed", dismissed: "Dismissed", further_validation: "More validation" };
const CHECK_LABEL = { location_records: "Location records", open_source: "Open-source press", prior_reporting: "Asset's prior reporting",
  cross_source: "Other sources", ci_surveillance: "CI surveillance" };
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
const dur = (s) => { s = Math.round(s || 0); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`; };
const initials = (n) => (n || "?").replace(/\(.*?\)/g, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const can = (p) => S.session?.permissions?.includes(p);
const label = (s) => S.session?.status_labels?.[s] || s;
const modeLabel = (m) => S.session?.mode_labels?.[m] || m || "";
const roleColor = (role) => ({ validation_officer: "#2f54eb", case_officer: "#0e7c66", cmo: "#7a5af8", chief_of_station: "#b54708" }[role] || "#475467");

const ICON = {
  upload: '<path d="M12 16V4m0 0l-4 4m4-4l4 4"/><path d="M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3"/>',
  play: '<path d="M7 5l12 7-12 7V5z"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  right: '<path d="M9 6l6 6-6 6"/>', back: '<path d="M15 6l-6 6 6 6"/>',
  up: '<path d="M6 15l6-6 6 6"/>', down: '<path d="M6 9l6 6 6-6"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  location_records: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0112 2.5a7 7 0 017 7C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  open_source: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h10M7 16h6"/>',
  prior_reporting: '<path d="M3 12a9 9 0 109-9 9 9 0 00-6.4 2.6L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
  cross_source: '<circle cx="8" cy="9" r="3"/><circle cx="17" cy="9" r="3"/><path d="M2.5 20c.8-3 3-4.5 5.5-4.5S12.7 17 13.5 20M12 17c.9-1 2.6-1.5 5-1.5 2.5 0 4.6 1.5 5 4.5"/>',
  ci_surveillance: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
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
  if (p.running) return { step: 2, text: "Agent is reading", tone: "busy" };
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
  if (!s.user) return renderPicker();
  S.session = s;
  await loadPackages();
  if (!can("view_packet")) S.released = await api("/api/released").catch(() => []);
  restoreFromHash();
}
function renderPicker() {
  S.session = null;
  $("#nav").innerHTML = ""; $("#topActions").innerHTML = "";
  const rank = { validation_officer: 0, chief_of_station: 1, cmo: 2, case_officer: 3 };
  const opts = [...S.users].sort((a, b) => rank[a.role] - rank[b.role] || a.name.localeCompare(b.name)).map((u) => `
    <button class="opt" data-user="${h(u.user_id)}"><span class="avatar" style="background:${roleColor(u.role)}">${h(initials(u.name))}</span>
      <span><b>${h(u.name)}</b><span>${h(ROLE_LABEL[u.role] || u.role)} · compartments ${h(u.compartments.join(", "))}</span></span>${ic("right")}</button>`).join("");
  $("#stage").className = "stage";
  $("#stage").innerHTML = `<div class="center"><div class="card picker"><h1>Who's signing in?</h1>
    <p>Demo identities. A deployment binds to Station PKI. Each role sees only what its compartments and permissions allow.</p>${opts}</div></div>`;
}
async function signIn(userId) {
  closeOverlays(); clearInterval(S.poll);
  S.session = await api("/api/session", { method: "POST", json: { user_id: userId } });
  Object.assign(S, { view: "home", pkgId: null, run: null, runId: null, docs: null, claimId: null, drafts: {}, relDraft: {},
    released: null, relPkg: null, network: null, audit: null, progress: null });
  await loadPackages();
  if (!can("view_packet")) S.released = await api("/api/released").catch(() => []);
  render();
}

// ------------------------------------------------------------------ navigation
async function go(view) {
  S.view = view;
  if (view === "home") { S.pkgId = null; clearInterval(S.poll); await loadPackages(); }
  render();
  try {
    if (view === "released") S.released = await api("/api/released");
    if (view === "network") S.network = await api("/api/network");
    if (view === "audit") S.audit = await api("/api/audit");
  } catch (e) { toast(e.message, true); }
  render();
}

async function openPackage(id, step) {
  if (!can("view_packet")) { S.relPkg = id; return go("released"); }
  clearInterval(S.poll);
  Object.assign(S, { view: "pkg", pkgId: id, run: null, runId: null, docs: null, docTab: 0, claimId: null, relDraft: {}, progress: null });
  const p = pkg();
  S.step = step || stageOf(p).step;
  $("#stage").innerHTML = loading; renderTop();
  if (p.running) { S.runId = p.running.run_id; startPolling(S.runId); }
  else if (p.latest) await openRun(p.latest.run_id);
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
}

// ------------------------------------------------------------------ runs
async function startRun() {
  const mode = $("#modeSel")?.value || null;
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
      } else if (S.view === "pkg" && S.step === 2) renderMain();
    } catch (e) { clearInterval(S.poll); toast(e.message, true); }
  };
  tick(); S.poll = setInterval(tick, 1500);
}

// ------------------------------------------------------------------ render: chrome
function render() {
  if (!S.session) return renderPicker();
  // Keep the place in the address bar so a reload returns to the same package and step.
  const hash = S.view === "pkg" ? `#/pkg/${S.pkgId}/${S.step}` : S.view === "home" ? "#/" : `#/${S.view}`;
  if (location.hash !== hash) history.replaceState(null, "", hash);
  renderTop(); renderMain();
}
function restoreFromHash() {
  const [, view, id, step] = location.hash.split("/");
  if (view === "pkg" && can("view_packet") && S.packages.some((p) => p.package_id === id)) return openPackage(id, +step || undefined);
  if (["released", "network", "audit"].includes(view) && can(`view_${view}`)) return go(view);
  render();
}

function renderTop() {
  const tabs = [
    ["home", "Packages"], !can("view_packet") && can("view_released") && ["released", "Released to you"],
    can("view_network") && ["network", "Network view"], can("view_audit") && ["audit", "Audit log"],
  ].filter(Boolean);
  const active = S.view === "pkg" ? "home" : S.view;
  $("#nav").innerHTML = tabs.map(([v, t]) => `<button class="tab ${active === v ? "on" : ""}" data-view="${v}">${t}</button>`).join("");
  const u = S.session.user;
  $("#topActions").innerHTML = `
    ${can("upload") ? `<button class="btn" data-act="upload">${ic("upload")}<span class="hide-sm">Upload package</span></button>` : ""}
    <button class="who" data-act="who"><span class="avatar" style="background:${roleColor(u.role)}">${h(initials(u.name))}</span>
      <span class="meta"><b>${h(u.name.replace(/\s*\(.*\)/, ""))}</b><span>${h(ROLE_LABEL[u.role] || u.role)}</span></span></button>`;
}

function renderMain() {
  const st = $("#stage");
  const fixed = S.view === "pkg" && S.step === 3 && S.run;
  st.className = "stage" + (fixed ? " fixed" : "");
  if (S.view === "home") st.innerHTML = home();
  else if (S.view === "pkg") {
    const keep = $(".focus")?.scrollTop || 0, keepNav = $(".navlist")?.scrollTop || 0;
    st.innerHTML = packageView();
    if (S._keepScroll && $(".focus")) $(".focus").scrollTop = keep;
    if ($(".navlist")) $(".navlist").scrollTop = keepNav;
    S._keepScroll = false;
    $(".nrow.on")?.scrollIntoView({ block: "nearest" });
  } else st.innerHTML = { released: releasedPage, network: networkPage, audit: auditPage }[S.view]();
  initLeafletMap();
}

// ------------------------------------------------------------------ home
function home() {
  const packetRole = can("view_packet");
  const groups = {};
  for (const p of S.packages) (groups[p.asset_id] ||= { name: p.cryptonym, items: [] }).items.push(p);
  const body = Object.entries(groups).map(([aid, g]) => `
    <section class="asset"><div class="asset-h"><b>${h(g.name || aid)}</b><span>${h(aid)}</span></div>
      ${g.items.map((p) => packetRole ? pkgCard(p) : pkgCardLimited(p)).join("")}</section>`).join("");
  const empty = `<div class="card emptycard"><span class="glyph">${ic("inbox")}</span><h3>No packages in your compartments</h3>
    <p>${can("upload") ? "Upload an Ops Cable and its FIRs to begin." : "Nothing to show yet."}</p>
    ${can("upload") ? `<button class="btn primary" data-act="upload">${ic("upload")} Upload package</button>` : ""}</div>`;
  return `<div class="page narrow">
    <div class="page-head"><div><h1>Meeting packages</h1>
      <p>${packetRole ? "Each package moves through four steps: intake, the agent's read, your review, and release. Pick one to continue where it stands."
        : "Packages for your assets. You see findings only after a validation officer has ruled on them and released them to you."}</p></div></div>
    ${body || empty}
    <div class="foot-note"><span class="dot"></span>Agent: ${h(modeLabel(S.session.agent_mode))} · Press search: ${h({ offline: "synthetic corpus", tavily: "Tavily", brave: "Brave", gdelt: "GDELT" }[S.session.osint_backend] || S.session.osint_backend)}</div>
  </div>`;
}
function miniSteps(step, done) {
  return `<span class="mini">${STEPS.map((t, i) => `<i class="${i + 1 < step || done ? "d" : i + 1 === step ? "c" : ""}" title="${t}"></i>`).join("")}</span>`;
}
function statusBar(l) {
  const total = l.findings || 1;
  return `<span class="statusbar">${ORDER.filter((s) => l.counts[s]).map((s) => `<i class="s-${s}" style="width:${(l.counts[s] / total) * 100}%"></i>`).join("")}</span>`;
}
function pkgCard(p) {
  const st = stageOf(p);
  const cta = { 1: "Start", 2: "View progress", 3: "Review", 4: st.tone === "done" || !p.latest?.flags ? "Open" : "Release" }[st.step];
  return `<div class="pcard" data-pkg="${h(p.package_id)}" role="button" tabindex="0">
    <div class="pc-a"><div class="pc-date">${h(fmtDate(p.meeting_date))}</div>
      <div class="pc-sub"><span class="mono">${h(p.package_id)}</span> · ${plural(p.documents.length, "document")}</div></div>
    <div class="pc-b">${miniSteps(st.step, st.tone === "done")}
      <div class="pc-stage ${st.tone}">${st.tone === "busy" ? '<span class="spin"></span> ' : ""}Step ${st.step} of 4 · ${h(st.text)}</div>
      ${p.latest ? statusBar(p.latest) : ""}</div>
    <span class="btn ${st.tone === "done" ? "" : "primary"} sm">${cta} ${ic("right")}</span></div>`;
}
function pkgCardLimited(p) {
  const n = (S.released || []).filter((r) => r.package_id === p.package_id).length;
  return `<div class="pcard" data-pkg="${h(p.package_id)}" role="button" tabindex="0">
    <div class="pc-a"><div class="pc-date">${h(fmtDate(p.meeting_date))}</div>
      <div class="pc-sub"><span class="mono">${h(p.package_id)}</span> · ${plural(p.documents.length, "document")}</div></div>
    <div class="pc-b"><div class="pc-stage ${n ? "attn" : ""}">${n ? `${plural(n, "finding")} released to you` : "Nothing released to you yet"}</div></div>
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
  const stepper = STEPS.map((t, i) => `
    <button class="step ${S.step === i + 1 ? "on" : ""} ${done[i] ? "done" : ""}" data-step="${i + 1}" ${avail[i] ? "" : "disabled"}>
      <span class="num">${done[i] ? ic("check") : i + 1}</span><span class="st-t"><b>${t}</b><span>${h(subs[i])}</span></span></button>`).join('<span class="conn"></span>');
  const body = S.step === 1 ? stepIntake(p) : S.step === 2 ? stepRead(p) : S.step === 3 ? stepReview() : stepRelease();
  return `<div class="pkgview">
    <div class="pkg-head"><div class="ph-row"><button class="crumb" data-view="home">${ic("back")} Packages</button>
        <h1>${h(p.cryptonym || p.asset_id)} · ${h(fmtDate(p.meeting_date))}</h1><span class="mono ph-id hide-sm">${h(p.package_id)}</span></div>
      <div class="stepper">${stepper}</div></div>
    <div class="pkg-body ${S.step === 3 && run ? "review" : ""}">${body}</div></div>`;
}
function modeSelect() {
  return `<select class="select" id="modeSel" title="Which agent runs the read">${Object.entries(S.session.mode_labels)
    .map(([k, v]) => `<option value="${k}" ${k === S.session.agent_mode ? "selected" : ""}>${h(v)}</option>`).join("")}</select>`;
}

// ------------------------------------------------------------------ step 1: intake
function stepIntake(p) {
  if (!S.docs) return loading;
  const d = S.docs[S.docTab] || S.docs[0];
  const tabs = S.docs.map((x, i) => `<button class="doctab ${i === S.docTab ? "on" : ""}" data-doc-tab="${i}">${ic("file")}
      <span><b>${x.doc_type === "OPS_CABLE" ? "Ops cable" : "FIR"}</b><span>${h(x.doc_ref || x.filename)}</span></span></button>`).join("");
  const next = S.run || p.running
    ? `<button class="btn primary" data-step="2">${p.running ? "View progress" : "See the agent's read"} ${ic("right")}</button>`
    : can("run_validation") ? `${modeSelect()}<button class="btn primary" data-act="run">${ic("play")} Start validation read</button>` : "";
  return `<div class="col-wrap">
    <div class="lead"><h2>What was filed</h2><p>These are the original records for this meeting. They are read-only from the moment they are ingested, and every line is numbered so any later flag traces to the exact sentence.</p></div>
    <div class="doctabs">${tabs}</div>
    <div class="card">${d ? `<div class="source full">${d.lines.map((l) => `<div class="ln"><span class="n">${l.line_no}</span><span class="t">${h(l.text) || " "}</span></div>`).join("")}</div>
      <div class="source-foot"><span>${ic("lock")} Original record · read-only</span><span>${d.lines.length} lines</span></div>` : ""}</div>
    <div class="actions"><span class="hint">${S.run || p.running ? "" : "The agent will extract each claim and pick only the checks that bear on it. Claude-backed reads take 3–5 minutes."}</span>${next}</div>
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
    return `<div class="col-wrap slim"><div class="card runner"><div class="eyebrow">Validation read in progress · ${h(modeLabel(p.running.mode))}</div>
      <div class="elapsed">${dur(st.elapsed_s)}</div>${rows}
      <p class="fine">Every query is logged. Location pulls are limited to the asset's own devices and each claim's time window. You can leave this page; the read keeps going.</p></div></div>`;
  }
  if (!S.run) return `<div class="col-wrap slim"><div class="card emptycard"><h3>No validation read yet</h3><p>Start one from Intake.</p><button class="btn" data-step="1">Go to Intake</button></div></div>`;
  const r = S.run.run, its = items();
  const counts = {}; its.forEach((i) => (counts[i.finding?.status] = (counts[i.finding?.status] || 0) + 1));
  const checks = its.reduce((a, i) => a + (i.finding?.checks_selected?.checks?.length || 0), 0);
  const flags = its.filter(isFlag).length, open = openFlags().length;
  const tiles = ORDER.map((s) => `<div class="tile s-${s} ${counts[s] ? "" : "zero"}"><div class="n">${counts[s] || 0}</div>
      <div class="t"><span class="sdot"></span>${h(label(s))}</div><div class="d">${STATUS_HELP[s]}</div></div>`).join("");
  const runs = (p.runs || []).filter((x) => x.status === "complete");
  return `<div class="col-wrap">
    <div class="lead"><h2>${flags ? `The agent raised ${plural(flags, "flag")} for your review` : "The agent raised no flags"}</h2>
      <p>It extracted ${plural(its.length, "claim")} and ran ${plural(checks, "check")} in ${dur(r.duration_s)} (${h(modeLabel(r.mode))}). It compiles evidence and does not rate the asset. Every ruling is yours.</p></div>
    <div class="tiles">${tiles}</div>
    <div class="actions"><span class="hint">${open ? "Flags come first in review. Unchecked and corroborated claims follow for awareness; ruling on those is optional." : "Every flag has a ruling."}</span>
      <button class="btn primary" data-step="${open || !flags ? 3 : 4}">${open ? "Begin review" : flags ? "Go to release" : "Look through the claims"} ${ic("right")}</button></div>
    <details class="more"><summary>Run again or open an earlier read</summary><div class="more-b">
      ${runs.length > 1 ? `<label>Earlier reads <select class="select" data-act="runsel">${runs.map((x) => `<option value="${x.run_id}" ${x.run_id === r.run_id ? "selected" : ""}>${h(fmtDate(x.started_at))} ${fmtTime(x.started_at)} · ${h(modeLabel(x.mode))}</option>`).join("")}</select></label>` : ""}
      ${can("run_validation") ? `<label>New read ${modeSelect()}</label><button class="btn" data-act="run">${ic("play")} Run again</button>` : ""}
      <span class="hint">A new read starts with no rulings. Earlier reads and their rulings are kept.</span></div></details>
  </div>`;
}

// ------------------------------------------------------------------ step 3: review
function stepReview() {
  const its = items();
  const flags = its.filter(isFlag), rest = its.filter((i) => !isFlag(i));
  const row = (it) => { const d = lastRuling(it), s = it.finding?.status || "UNCHECKED";
    return `<button class="nrow s-${s} ${it.claim.claim_id === S.claimId ? "on" : ""}" data-claim="${h(it.claim.claim_id)}">
      <span class="sdot"></span><span class="nt">${h(it.claim.text)}</span>${d ? `<span class="ok">${ic("check")}</span>` : ""}</button>`; };
  const nav = `<aside class="navlist">
    <div class="ng">Flags <span>${flags.length - openFlags().length}/${flags.length} ruled</span></div>${flags.map(row).join("") || '<div class="nnone">None</div>'}
    <div class="ng">For awareness <span>${rest.length}</span></div>${rest.map(row).join("")}</aside>`;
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
      <summary><b>The agent's reading</b><span>${(f.uncertainties || []).length ? plural(f.uncertainties.length, "open question") : "its description of the records"}</span></summary>
      <div class="fold-b">${f.summary ? `<p>${h(f.summary)}</p>` : ""}
        ${(f.uncertainties || []).length ? `<div class="eyebrow">Open questions</div><ul class="qs">${f.uncertainties.map((u) => `<li>${h(u)}</li>`).join("")}</ul>` : ""}</div></details>` : "";
  return `<div class="ins">
    ${allDone ? `<div class="callout good">${ic("check")}<span>Every flag in this read has a ruling.</span><button class="btn primary sm" data-step="4">Go to release ${ic("right")}</button></div>` : ""}
    <div class="ins-head"><span class="pos">${fi >= 0 ? `Flag ${fi + 1} of ${flags.length}` : `Claim ${idx + 1} of ${its.length}`}</span>
      <span class="badge s-${s}">${h(label(s))}</span>
      <span class="where">${h(doc?.doc_type === "OPS_CABLE" ? "Ops cable" : "FIR")} ${h(doc?.doc_ref || "")} · line ${c.line_no}</span>
      <span class="nav2"><button class="btn ghost icon sm" data-act="prev" title="Previous (k)" ${idx <= 0 ? "disabled" : ""}>${ic("up")}</button>
        <button class="btn ghost icon sm" data-act="next" title="Next (j)" ${idx >= its.length - 1 ? "disabled" : ""}>${ic("down")}</button></span></div>
    <h2>${h(c.text)}</h2>
    ${facts ? `<div class="facts">${facts}</div>` : ""}
    <div class="section"><div class="eyebrow">What the asset said</div>
      <div class="card">${sourceExcerpt(doc, c.line_no)}
        <div class="source-foot"><span>${ic("lock")} Original record</span><button class="linkbtn" data-act="doc" data-doc="${h(c.doc_id)}" data-line="${c.line_no}">Open full document</button></div></div></div>
    ${evidenceSection(it)}
    ${reading}
    ${checksFold(f)}
    ${composer(it)}
  </div>`;
}

function sourceExcerpt(doc, line) {
  if (!doc) return "";
  const lines = doc.lines.filter((l) => l.line_no >= line - 1 && l.line_no <= line + 1 && (l.text.trim() || l.line_no === line));
  return `<div class="source">${lines.map((l) => `<div class="ln ${l.line_no === line ? "hit" : ""}"><span class="n">${l.line_no}</span><span class="t">${h(l.text)}</span></div>`).join("")}</div>`;
}

function evidenceSection(it) {
  const ev = it.finding?.evidence || [];
  if (!ev.length) {
    const msg = it.finding?.status === "NEEDS_CLARIFICATION" ? "Held for human clarification before any check runs."
      : "No record outside the asset bears on this claim. It stays unchecked, never clean.";
    return `<div class="section"><div class="eyebrow">What the records show</div><div class="callout">${ic("info")}<span>${h(msg)}</span></div></div>`;
  }
  const seen = new Set();
  const uniq = ev.filter((e) => !seen.has(e.record_id) && seen.add(e.record_id));
  const pings = uniq.filter((e) => e.check === "location_records" && e.record && e.record.lat != null);
  return `<div class="section"><div class="eyebrow">What the records show · ${plural(uniq.length, "record")}</div>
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
  const B = String(body).toLowerCase(), X = String(e.excerpt || "").toLowerCase();
  const extra = e.excerpt && e.excerpt !== body && !B.includes(X.slice(0, 40)) && !X.includes(B.slice(0, 40));
  return `<div class="ev"><span class="ico">${ic(e.check)}</span><div>
      <div class="top"><b>${h(CHECK_LABEL[e.check] || e.check)}</b><span>${h(title)}</span><span class="mono">${h(e.record_id)}</span></div>
      <div class="what">${h(body)}</div>${extra ? `<div class="why2">${h(e.excerpt)}</div>` : ""}
      <details><summary>Record detail</summary><dl class="kv">${kv}</dl></details></div></div>`;
}

// Interactive ping map: street or satellite basemap, named places, and a time slider over the cited pings.
function pingMap(pings, it) {
  const places = S.run.places || [];
  const claimed = (it.claim.places || []).map((x) => x.toLowerCase());
  const named = new Set(pings.map((p) => p.record.nearest_place));
  const isClaimed = (pl) => claimed.some((c) => pl.name.toLowerCase().includes(c) || c.includes(pl.name.toLowerCase().split(" (")[0]));
  const show = places.filter((pl) => named.has(pl.name) || isClaimed(pl));
  const col = it.finding.status === "DISCREPANCY" ? "var(--disc)" : it.finding.status === "CORROBORATED" ? "var(--ok)" : "var(--match)";
  const mapData = JSON.stringify({
    pings: pings.map((p) => ({ lat: p.record.lat, lon: p.record.lon, ts: p.record.ts, place: p.record.nearest_place, id: p.record_id })),
    places: show.map((pl) => ({ name: pl.name.replace(/\s*\(.*\)/, ""), lat: pl.lat, lon: pl.lon, claimed: isClaimed(pl) })),
    status: it.finding.status,
  });
  const n = pings.length;
  const slider = n > 1 ? `<div class="map-time">
      <button type="button" class="btn ghost icon sm" id="mapPlay" title="Play the pings in time order" aria-label="Play">▶</button>
      <input type="range" id="mapSlider" min="1" max="${n}" step="1" value="${n}" aria-label="Show pings up to">
      <span class="map-time-label" id="mapTimeLabel" aria-live="polite"></span></div>` : "";
  return `<div class="map-leaflet" id="ping-map" data-map="${h(mapData)}"></div>${slider}
    <div class="legend"><span><i style="background:${col}"></i>Phone ping, numbered in time order</span><span><i style="border:2px dashed var(--accent);background:transparent"></i>Place the asset named</span><span class="legend-note">Basemap is real public geography · all plotted data is synthetic</span></div>`;
}

function initLeafletMap() {
  if (S.mapTimer) { clearInterval(S.mapTimer); S.mapTimer = null; }
  if (S.leafletMap) { S.leafletMap.remove(); S.leafletMap = null; }
  const container = $("#ping-map");
  if (!container) return;
  if (typeof L === "undefined") {
    container.innerHTML = `<div class="map-fallback">Map library didn't load (offline, or the page is stale — try a hard refresh).</div>`;
    $(".map-time")?.remove();
    return;
  }
  let data;
  try { data = JSON.parse(container.dataset.map); } catch (_) { return; }
  const { pings, places, status } = data;
  if (!pings.length) return;

  // Basemaps: Esri street map and Esri satellite with labels; both work keyless.
  // (OSM's own tile servers serve "Access blocked" tiles to apps like this, and CARTO now needs an API key.)
  const esri = "https://server.arcgisonline.com/ArcGIS/rest/services/";
  const street = L.tileLayer(esri + "World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    { attribution: "Tiles &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors", maxZoom: 19, maxNativeZoom: 19 });
  const satellite = L.layerGroup([
    L.tileLayer(esri + "World_Imagery/MapServer/tile/{z}/{y}/{x}", { attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics", maxZoom: 19, maxNativeZoom: 18 }),
    L.tileLayer(esri + "Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, maxNativeZoom: 18 }),
  ]);
  const map = L.map(container, { layers: [street], scrollWheelZoom: true });
  S.leafletMap = map;
  map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  L.control.layers({ Street: street, Satellite: satellite }, null, { position: "topright" }).addTo(map);
  L.control.scale({ imperial: false }).addTo(map);

  const col = ({ DISCREPANCY: "#d92d20", CORROBORATED: "#067647" })[status] || "#c4590b";
  const ordered = [...pings].sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  const n = ordered.length;
  const fmt = (ts) => (ts ? String(ts).replace("T", " ").slice(0, 16) : "time unknown");
  map.fitBounds([...ordered.map((p) => [p.lat, p.lon]), ...places.map((p) => [p.lat, p.lon])], { padding: [36, 36], maxZoom: 17 });

  for (const pl of places) {
    const opts = pl.claimed
      ? { radius: 10, color: "#2f54eb", fillColor: "#2f54eb", fillOpacity: 0.08, weight: 2, dashArray: "4 3" }
      : { radius: 5, color: "#6b7686", fillColor: "#6b7686", fillOpacity: 0.6, weight: 1 };
    L.circleMarker([pl.lat, pl.lon], opts).addTo(map).bindTooltip(h(pl.name) + (pl.claimed ? " · named in the asset" : ""), { direction: "top" });
  }

  const trail = L.polyline([], { color: col, weight: 2.5, dashArray: "5 5", opacity: 0.8 }).addTo(map);
  const markers = ordered.map((p, i) => {
    const icon = L.divIcon({ className: "", iconSize: [24, 24], iconAnchor: [12, 12], popupAnchor: [0, -14],
      html: `<div style="width:24px;height:24px;border-radius:50%;background:${col};display:flex;align-items:center;justify-content:center;color:#fff;font-size:11px;font-weight:700;box-shadow:0 2px 6px rgba(0,0,0,.35);border:2px solid rgba(255,255,255,.8)">${i + 1}</div>` });
    return L.marker([p.lat, p.lon], { icon, title: `Ping ${i + 1} · ${fmt(p.ts)}` })
      .bindPopup(`<b>Ping ${i + 1} of ${n}</b> · ${h(fmt(p.ts))}${p.place ? "<br>Near " + h(p.place) : ""}<br><small>${h(p.id)}</small>`);
  });

  // Time slider: show pings 1..k, the latest one at full strength and the trail up to it.
  const sl = $("#mapSlider"), label = $("#mapTimeLabel"), play = $("#mapPlay");
  const showUpTo = (k) => {
    markers.forEach((m, i) => {
      if (i < k) { if (!map.hasLayer(m)) m.addTo(map); m.setOpacity(i === k - 1 ? 1 : 0.55); m.setZIndexOffset(i === k - 1 ? 1000 : 0); }
      else if (map.hasLayer(m)) m.remove();
    });
    trail.setLatLngs(ordered.slice(0, k).map((p) => [p.lat, p.lon]));
    if (label) label.textContent = `Ping ${k} of ${n} · ${fmt(ordered[k - 1].ts)}`;
  };
  const stop = () => {
    if (S.mapTimer) { clearInterval(S.mapTimer); S.mapTimer = null; }
    if (play) { play.textContent = "▶"; play.setAttribute("aria-label", "Play"); }
  };
  if (sl) {
    sl.addEventListener("input", () => { stop(); showUpTo(+sl.value); });
    play.addEventListener("click", () => {
      if (S.mapTimer) return stop();
      if (+sl.value >= n) sl.value = 1;
      showUpTo(+sl.value);
      play.textContent = "❚❚"; play.setAttribute("aria-label", "Pause");
      S.mapTimer = setInterval(() => {
        if (!document.body.contains(sl)) return stop();
        const k = +sl.value + 1;
        if (k > n) return stop();
        sl.value = k; showUpTo(k);
      }, 1000);
    });
  }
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
  return `<details class="fold" data-fold="checks" ${S.open.checks ? "open" : ""}>
    <summary><b>How the agent checked</b><span>${plural(checks.length, "check")} run${notRun.length ? ` · ${notRun.length} not selected` : ""}${nc.length ? ` · ${nc.length} not completed` : ""}</span></summary>
    <div class="fold-b">${steps ? `<ul class="steps">${steps}</ul>` : `<p>No checks ran for this claim.</p>`}
      ${notRun.length ? `<p class="fine">Not selected: ${h(notRun.join(", "))}. Choosing checks is the agent's judgment. Rule "More validation" if you want them run.</p>` : ""}
      ${nc.length ? `<p class="fine bad">Not completed: ${nc.map(h).join(" · ")}</p>` : ""}
      ${notes.length ? `<div class="eyebrow">System notes</div><ul class="qs">${notes.map((n) => `<li>${h(n)}</li>`).join("")}</ul>` : ""}</div></details>`;
}

function composer(it) {
  const f = it.finding;
  if (!f || !can("dispose")) return "";
  const d = (S.drafts[f.finding_id] ||= { decision: isFlag(it) ? "confirmed" : "dismissed", rationale: "", open: false });
  const last = lastRuling(it);
  if (last && !d.open) {
    return `<div class="dock ruled"><span class="pill ${last.decision}">${ic("check")} ${h(DECISION_SHORT[last.decision])}</span>
      <span class="quote">“${h(last.rationale)}”</span><button class="btn sm" data-act="opencomposer">Change ruling</button>
      <button class="btn primary sm" data-act="nextopen">${openFlags().length ? "Next open flag" : "Go to release"} ${ic("right")}</button></div>`;
  }
  if (!isFlag(it) && !d.open) {
    return `<div class="dock ruled"><span class="hint" style="flex:1">${f.status === "CORROBORATED" ? "Externally corroborated." : "Not a flag."} A ruling is optional here.</span>
      <button class="btn sm" data-act="opencomposer">Add a ruling</button><button class="btn sm" data-act="next">Next ${ic("right")}</button></div>`;
  }
  const segs = Object.entries({ confirmed: "Confirm finding", dismissed: "Dismiss", further_validation: "More validation" })
    .map(([k, t], i) => `<button class="${d.decision === k ? "on" : ""}" data-dec="${k}">${t} <span class="kbd">${i + 1}</span></button>`).join("");
  const n = d.rationale.trim().length;
  return `<div class="dock"><div class="dock-q">Your ruling</div>
    <div class="seg" role="group" aria-label="Ruling">${segs}</div>
    <div class="dock-main"><textarea id="rationale" rows="1" placeholder="Why? Your reasoning is recorded with the ruling (20+ characters)">${h(d.rationale)}</textarea>
      <div class="dock-send"><span class="counter ${n >= 20 ? "ok" : ""}" id="counter">${n >= 20 ? "✓" : `${n}/20`}</span>
        <button class="btn primary" data-act="rule" ${n >= 20 ? "" : "disabled"}>Record &amp; next <span class="kbd">⌘↵</span></button></div></div></div>`;
}

// ------------------------------------------------------------------ step 4: release
function stepRelease() {
  const its = items(), ruled = its.filter(lastRuling), open = openFlags();
  const unchecked = its.filter((i) => ["UNCHECKED", "NEEDS_CLARIFICATION"].includes(i.finding?.status));
  const roles = S.session.releasable_roles;
  const draft = (it) => (S.relDraft[it.finding.finding_id] ||= [...lastRuling(it).release_to]);
  const dirty = ruled.filter((it) => draft(it).slice().sort().join() !== lastRuling(it).release_to.slice().sort().join());
  const rows = ruled.map((it) => { const d = lastRuling(it), dr = draft(it), s = it.finding.status;
    return `<div class="rrow"><div class="r-main"><div class="r-claim">${h(it.claim.text)}</div>
        <div class="r-meta"><span class="badge s-${s}">${h(label(s))}</span><span class="pill ${d.decision}">${h(DECISION_SHORT[d.decision])}</span>
          <button class="linkbtn" data-claim="${h(it.claim.claim_id)}" data-goto="3">Open in review</button></div>
        <div class="r-rat">“${h(d.rationale)}”</div></div>
      <div class="r-to">${roles.map((r) => { const blocked = r === "case_officer" && d.decision === "further_validation";
        return `<button class="toggle ${dr.includes(r) ? "on" : ""}" data-rel="${r}" data-fid="${h(it.finding.finding_id)}" ${blocked ? 'disabled title="Open questions are not passed to the handler"' : ""}>${h(ROLE_LABEL[r])}</button>`; }).join("")}</div></div>`; }).join("");
  return `<div class="col-wrap">
    <div class="lead"><h2>Decide who sees your rulings</h2><p>Nothing leaves this screen until you release it. Recipients see the claim, your ruling and your reasoning. They never see location or CI records.</p></div>
    ${open.length ? `<div class="callout warn">${ic("alert")}<span>${plural(open.length, "flag")} still ${open.length === 1 ? "has" : "have"} no ruling.</span><button class="btn sm" data-step="3">Back to review</button></div>` : ""}
    ${ruled.length ? `<div class="card"><div class="rhead"><span>${plural(ruled.length, "ruling")}</span>
        <span class="r-all"><span class="hint">Release all to</span>${roles.map((r) => `<button class="toggle" data-relall="${r}">${h(ROLE_LABEL[r])}</button>`).join("")}</span></div>${rows}</div>
      <div class="actions"><span class="hint">${dirty.length ? `${plural(dirty.length, "change")} not saved yet.` : "Release settings are saved."}</span>
        <button class="btn primary" data-act="saverelease" ${dirty.length ? "" : "disabled"}>${ic("check")} Save release</button></div>`
      : `<div class="card emptycard"><h3>No rulings yet</h3><p>Rule on the flags in Review, then come back to release them.</p><button class="btn primary" data-step="3">Go to review</button></div>`}
    ${unchecked.length ? `<details class="more"><summary>${plural(unchecked.length, "claim")} could not be verified</summary><div class="more-b col">
        <span class="hint">These stay marked unchecked in the record. They are never presented as clean.</span>
        <ul class="qs">${unchecked.map((i) => `<li>${h(i.claim.text)} <button class="linkbtn" data-claim="${h(i.claim.claim_id)}" data-goto="3">open</button></li>`).join("")}</ul></div></details>` : ""}
    <div class="foot-note"><a href="/run/${h(S.run.run.run_id)}.json" target="_blank" rel="noopener">Export the full evidence packet (JSON)</a></div>
  </div>`;
}

// ------------------------------------------------------------------ role pages
function releasedPage() {
  if (!S.released) return loading;
  const rel = S.relPkg ? S.released.filter((r) => r.package_id === S.relPkg) : S.released;
  const rows = rel.map((r) => `<div class="card rel"><div><div class="r-claim">${h(r.claim_text)}</div>
      <div class="src">${h(r.asset_id)} · ${h(r.doc_ref || r.filename)} line ${r.line_no}</div></div>
      <div class="r-meta"><span class="badge s-${r.status}">${h(label(r.status))}</span><span class="pill ${r.decision}">${h(DECISION_SHORT[r.decision])}</span></div>
      <div class="r-rat">“${h(r.rationale)}”<div class="src">${h(r.decided_by)} · ${h(fmtDate(r.decided_at))} ${fmtTime(r.decided_at)}</div></div></div>`).join("");
  return `<div class="page narrow"><div class="page-head"><div><h1>Released to you</h1>
      <p>Findings a validation officer has ruled on and released to your role. You see the ruling and the reasoning, never the raw location or CI records.</p></div>
      ${S.relPkg ? `<button class="btn sm" data-act="allrel">Showing ${h(S.relPkg)} · show all</button>` : ""}</div>
    ${rows || `<div class="callout">${ic("inbox")}<span>Nothing has been released to you${S.relPkg ? " for this package" : ""} yet.</span></div>`}</div>`;
}
function networkPage() {
  const n = S.network;
  if (!n) return loading;
  const rep = n.pairs.filter((p) => p.count >= 2).map((p) => `<div class="callout warn">${ic("alert")}<span><b>${h(p.sources.join(" ↔ "))}</b> aligned on ${p.count} separate stories (${h(p.clusters.join(", "))}). ${h(p.note)}</span></div>`).join("");
  const cl = n.clusters.map((c) => `<div class="card cluster"><div class="hd"><b>${h(c.cluster_id)}</b>${c.sources.map((s) => `<span class="srcchip">${h(s)}</span>`).join("")}
        <span class="hint">First reported ${h(fmtDate(c.first_reported))} by ${h(c.first_source)} · span ${plural(c.span_days, "day")}</span></div>
      ${c.indicators.length ? `<ul class="ind">${c.indicators.map((i) => `<li>${h(i)}</li>`).join("")}</ul>` : ""}
      <div class="timeline">${c.members.map((m) => `<div class="tl"><span class="d">${h(fmtDate(m.date))}</span>
          <span class="s">${h(m.source)}<span>${h(m.kind)}</span></span><span class="x">${h(m.text)} <span class="mono faint">${h(m.item_id)}</span></span></div>`).join("")}</div></div>`).join("");
  return `<div class="page"><div class="page-head"><div><h1>Station network view</h1>
      <p>Stories reported by more than one source, across every asset and source you are cleared for. ${h(n.items_considered)} reporting items considered.</p></div></div>
    <div class="callout">${ic("info")}<span>${h(n.caveat)}</span></div>${rep}${cl || `<div class="callout">No story is reported by more than one source.</div>`}</div>`;
}
function auditPage() {
  if (!S.audit) return loading;
  const q = S.auditQ.toLowerCase();
  const rows = S.audit.filter((r) => !q || `${r.actor} ${r.action} ${r.asset_id} ${r.detail} ${r.outcome}`.toLowerCase().includes(q)).slice(0, 600);
  return `<div class="page"><div class="page-head"><div><h1>Audit log</h1>
      <p>Append-only. Every agent query, every location pull (logged as a collection act), every view, denial, ruling and release.</p></div>
      <div class="search">${ic("search")}<input id="auditQ" placeholder="Filter by actor, action, asset…" value="${h(S.auditQ)}"></div></div>
    <div class="card audit"><table><thead><tr><th>#</th><th>Time (UTC)</th><th>Actor</th><th>Action</th><th>Asset</th><th>Outcome</th><th>Detail</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td class="mono">${r.seq}</td><td class="mono">${h(String(r.ts).slice(5, 16))}</td><td>${h(r.actor)}</td>
        <td class="mono">${h(r.action)}</td><td>${h(r.asset_id || "")}</td><td><span class="outcome ${h(r.outcome)}">${h(r.outcome)}</span></td><td class="det">${h(r.detail)}</td></tr>`).join("")}</tbody></table></div></div>`;
}

// ------------------------------------------------------------------ overlays
function closeOverlays() { document.querySelectorAll(".menu,.drawer,.modal").forEach((m) => m.remove()); $("#scrim").hidden = true; }
function overlay(html) { closeOverlays(); $("#scrim").hidden = false; document.body.insertAdjacentHTML("beforeend", html); }
function whoMenu(anchor) {
  closeOverlays();
  const r = anchor.getBoundingClientRect();
  const list = S.users.map((u) => `<button class="${u.user_id === S.session.user.user_id ? "on" : ""}" data-user="${h(u.user_id)}">
      <span class="avatar" style="background:${roleColor(u.role)}">${h(initials(u.name))}</span>
      <span class="u"><b>${h(u.name)}</b><span>${h(ROLE_LABEL[u.role])} · ${h(u.compartments.join(", "))}</span></span></button>`).join("");
  document.body.insertAdjacentHTML("beforeend", `<div class="menu" style="top:${r.bottom + 6}px;right:${innerWidth - r.right}px">
      <div class="mh">Switch identity</div>${list}<div class="msep"></div><button data-act="keys">${ic("keyboard")}<span class="u"><b>Keyboard shortcuts</b></span></button></div>`);
}
function docModal(docId, line) {
  const d = S.run.documents[docId];
  overlay(`<div class="modal" role="dialog" aria-label="Document"><header><h3>${h(d.doc_type === "OPS_CABLE" ? "Ops cable" : "FIR")} · ${h(d.doc_ref || d.filename)}</h3>
      <span class="hint" style="flex:1">Read-only original</span><button class="btn ghost icon" data-act="close">${ic("x")}</button></header>
    <div class="body"><div class="source full">${d.lines.map((l) => `<div class="ln ${l.line_no === line ? "hit" : ""}" id="L${l.line_no}"><span class="n">${l.line_no}</span><span class="t">${h(l.text) || " "}</span></div>`).join("")}</div></div></div>`);
  $(`#L${line}`)?.scrollIntoView({ block: "center" });
}
function keysModal() {
  overlay(`<div class="modal small"><header><h3>Keyboard shortcuts (in Review)</h3><button class="btn ghost icon" data-act="close">${ic("x")}</button></header>
    <div class="shortcuts"><span class="kbd">j</span><span>Next claim</span><span class="kbd">k</span><span>Previous claim</span>
      <span class="kbd">1 2 3</span><span>Confirm · Dismiss · More validation</span><span class="kbd">r</span><span>Write your reasoning</span>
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
      <div class="field"><label>Foreign Intelligence Reports</label>
        <label class="drop"><b>Drop one or more FIRs here</b>or click to choose files<div class="files" id="fir_files_names"></div><input type="file" name="fir_files" accept=".txt" multiple hidden></label>
        <button type="button" class="linkbtn" data-act="pastetoggle" data-target="fir_text">Paste an FIR instead</button>
        <textarea name="fir_text" id="fir_text" hidden placeholder="REPORT: …"></textarea></div>
      <div class="callout">${ic("shield")}<span>Originals become read-only once ingested. Every line is numbered so any later flag traces to the exact sentence.</span></div></div>
    <footer><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary" type="submit">${ic("upload")} Ingest package</button></footer></form>`);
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
  if (t.dataset.user) return signIn(t.dataset.user);
  if (t.dataset.pkg) return openPackage(t.dataset.pkg);
  if (t.dataset.view) return go(t.dataset.view);
  if (t.dataset.claim) { S.claimId = t.dataset.claim; return t.dataset.goto ? setStep(3) : selectClaim(t.dataset.claim); }
  if (t.dataset.step) return setStep(+t.dataset.step);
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
    case "run": return startRun();
    case "who": e.stopPropagation(); return whoMenu(t);
    case "upload": return uploadDrawer();
    case "keys": return keysModal();
    case "close": return closeOverlays();
    case "doc": return docModal(t.dataset.doc, +t.dataset.line);
    case "prev": return move(-1);
    case "next": return move(1);
    case "nextopen": return nextOpen();
    case "rule": return submitRuling();
    case "saverelease": return saveRelease();
    case "allrel": S.relPkg = null; return render();
    case "opencomposer": S.drafts[current().finding.finding_id].open = true; S._keepScroll = true; renderMain(); return $("#rationale")?.focus();
    case "pastetoggle": { const ta = $("#" + t.dataset.target); ta.hidden = !ta.hidden; if (!ta.hidden) ta.focus(); return; }
  }
});
document.addEventListener("toggle", (e) => { const k = e.target.dataset?.fold; if (k) S.open[k] = e.target.open; }, true);
document.addEventListener("change", async (e) => { if (e.target.dataset.act === "runsel") { await openRun(e.target.value); render(); } });
document.addEventListener("input", (e) => {
  if (e.target.id === "auditQ") { S.auditQ = e.target.value; const pos = e.target.selectionStart; renderMain(); const q = $("#auditQ"); q.focus(); q.setSelectionRange(pos, pos); }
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
    closeOverlays(); toast(`Package ${r.package_id} ingested.`);
    await loadPackages();
    if (can("view_packet")) openPackage(r.package_id, 1); else go("home");
  } catch (err) { toast(err.message, true); btn.disabled = false; }
});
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

$("#stage").innerHTML = loading;
boot().catch((e) => toast(e.message, true));
})();
