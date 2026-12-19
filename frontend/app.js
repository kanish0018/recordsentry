"use strict";
// Same-origin API: locally the demo server answers /api/*, and on AWS the
// CloudFront distribution routes /api/* to the HTTP API. No edits at deploy.
const API_BASE = "";
const $ = (id) => document.getElementById(id);
let state = null;

async function api(method, path, body) {
  const res = await fetch(API_BASE + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `request failed (${res.status})`);
  return data;
}

const esc = (value) => String(value ?? "").replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function countTo(el, target, ms = 800) {
  const from = Number(el.dataset.value || 0);
  el.dataset.value = target;
  const start = performance.now();
  const tick = (now) => {
    const t = Math.min(1, (now - start) / ms);
    const eased = 1 - Math.pow(1 - t, 4);
    el.textContent = Math.round(from + (target - from) * eased);
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function openFinding() {
  return (state.findings || []).find((f) => ["open", "drill_proven"].includes(f.status));
}

/* Hero sentinel: one morphing state, synced with the real console state.
   Red DANGLING -> amber WAITING (gate) -> green ZERO. */
function renderSentinel(scan, finding, dangling) {
  const dismissed = (state.findings || []).find((f) => f.status === "dismissed");
  let mode = "dangling", word = "DANGLING", chip, caption;
  if (finding && finding.drill && finding.drill.proven) {
    mode = "waiting"; word = "WAITING";
    chip = `${finding.record.Name.replace(/\.$/, "")} — takeover proven`;
    caption = "Claim drill proven. Waiting for a person at the human gate.";
  } else if (finding) {
    chip = `${finding.record.Name.replace(/\.$/, "")} — claimable now`;
    caption = "A record points at a deleted bucket. Anyone could claim this address.";
  } else if (dismissed) {
    mode = "waiting"; word = "WAITING";
    chip = `${dismissed.record.Name.replace(/\.$/, "")} — dismissed with reason`;
    caption = "A person decided, with the reason on record. Reset starts a fresh run.";
  } else if (scan) {
    mode = "zero"; word = "ZERO";
    chip = `${scan.zone_name} — 0 dangling records`;
    caption = "Every address points at something you own. Re-scan certified.";
  } else {
    chip = "waiting for first scan…";
    caption = "The sentinel mirrors the console state below, live.";
  }
  if (document.body.dataset.state !== mode) {
    document.body.dataset.state = mode;
    const giant = $("giantWord");
    giant.textContent = word; giant.dataset.word = word;
    giant.classList.remove("pop"); void giant.offsetWidth;
    giant.classList.add("pop");
  }
  $("stageChip").textContent = chip;
  $("stageCaption").textContent = caption;
  const pullName = $("pullName");
  if (finding) pullName.textContent = finding.record.Name.replace(/\.$/, "");
}

function evidenceRows(f) {
  if (!f) return "";
  const ev = f.evidence;
  const rows = [
    ["pass", "Confirmation 1 — HTTP fingerprint",
     `GET ${f.endpoint} → ${ev.http_detail} (status ${ev.http_status})`],
    ["pass", "Confirmation 2 — HeadBucket",
     `${ev.head_detail} · bucket ${f.bucket} (${f.region})`],
  ];
  if (f.drill && f.drill.proven) {
    rows.push(["fail", "Claim drill — takeover proven",
      `Bucket name re-created and marker page served in ${f.drill.seconds}s. If we can, anyone can.`]);
  } else if (f.drill && f.drill.message) {
    rows.push(["wait", "Claim drill — name still releasing", f.drill.message]);
  } else {
    rows.push(["wait", "Claim drill — not run yet",
      "Re-create the bucket name in our own account and serve a marker page to prove claimability."]);
  }
  rows.push(["pass", "Nothing to lose",
    "The bucket is already gone; quarantining removes a pointer to nothing, and the exact original is saved for restore."]);
  return rows.map(([kind, title, detail], i) => `
    <div class="ev ${kind}" style="animation-delay:${i * 0.12}s">
      <span class="disc">${kind === "pass" ? "✓" : kind === "fail" ? "!" : "…"}</span>
      <div><strong>${esc(title)}</strong><small class="mono">${esc(detail)}</small></div>
    </div>`).join("");
}

function render() {
  const scan = state.scan;
  const finding = openFinding();
  const dangling = scan ? scan.dangling : 0;
  $("zoneLabel").textContent = state.zone_name
    ? `Guarding zone ${state.zone_name}` : "Route 53 zone";
  $("modePill").textContent = state.mode === "aws" ? "LIVE AWS" : "LOCAL DEMO DATA";
  $("modePill").className = "pill " + (state.mode === "aws" ? "pill-green" : "pill-amber");
  renderSentinel(scan, finding, dangling);

  const verdict = $("verdictCard");
  verdict.className = "verdict card " + (dangling > 0 ? "danger" : "safe");
  $("verdictText").textContent = !scan
    ? "Scanning your addresses…"
    : dangling > 0
      ? "One of your addresses can be claimed by a stranger."
      : "Every address points at something you own.";
  $("scanMeta").textContent = scan
    ? `Zone ${scan.zone_name} · last scan ${new Date(scan.at).toLocaleString()} · ${scan.duration_ms} ms · Route 53 + S3`
    : "Route 53 records pointing at S3 website buckets, proven with two independent checks.";
  if (scan) {
    countTo($("statChecked"), scan.records_checked);
    countTo($("statCandidates"), scan.s3_candidates);
    countTo($("statHealthy"), scan.s3_candidates - dangling);
    countTo($("heroChecked"), scan.records_checked);
    countTo($("heroCandidates"), scan.s3_candidates);
    countTo($("heroDangling"), dangling, 1000);
    const hero = $("heroNumber");
    hero.classList.toggle("zero", dangling === 0);
    countTo(hero, dangling, 1000);
  }

  const steps = { scan: !!scan, prove: !!finding || dangling === 0 && !!scan,
    drill: !!(finding && finding.drill && finding.drill.proven) || state.quarantine.length > 0,
    gate: state.quarantine.length > 0, quarantine: state.quarantine.length > 0,
    rescan: !!scan && dangling === 0 && state.quarantine.length > 0 };
  document.querySelectorAll("#pipeline li").forEach((li) => {
    const done = steps[li.dataset.step];
    li.classList.toggle("done", !!done);
    li.classList.toggle("active", !done && li.dataset.step ===
      (!scan ? "scan" : finding && !(finding.drill && finding.drill.proven) ? "drill" : finding ? "gate" : "rescan"));
  });

  if (finding) {
    const r = finding.record;
    const target = (r.ResourceRecords || [{}])[0].Value || r.AliasTarget?.DNSName || "";
    $("findingBody").innerHTML = `
      <div class="record-line"><span class="record-name mono">${esc(r.Name)}</span>
        <span class="pill pill-red">Claimable now</span>
        <span class="pill">${esc(r.Type)}</span><span class="pill">TTL ${esc(r.TTL ?? "alias")}</span></div>
      <div class="kv">
        <span>Points at</span><b class="mono">${esc(target)}</b>
        <span>Deleted bucket</span><b class="mono">${esc(finding.bucket)}</b>
        <span>First seen</span><b>${new Date(finding.first_seen).toLocaleString()}</b>
      </div>`;
    $("evidence").innerHTML = evidenceRows(finding);
    const proven = finding.drill && finding.drill.proven;
    $("stranger").hidden = !proven;
    if (proven) $("strangerUrl").textContent = `http://${r.Name.replace(/\.$/, "")}/`;
  } else {
    const dismissed = (state.findings || []).find((f) => f.status === "dismissed");
    $("findingBody").innerHTML = `<p class="sub">${dismissed
      ? `Dismissed with reason: “${esc(dismissed.dismissal.reason)}” — still audit-logged. Reset demo starts a fresh run.`
      : "No open dangling records. The next scan is one click away, and the scheduled scan keeps watch."}</p>`;
    $("evidence").innerHTML = "";
    $("stranger").hidden = true;
  }

  const gate = $("gateCard");
  const quarantined = state.quarantine.find((q) => q.status === "quarantined");
  gate.classList.toggle("done", !finding && !!quarantined);
  $("gateTitle").textContent = finding
    ? "Waiting for approval"
    : quarantined ? "Quarantined ✓" : "Nothing waiting";
  $("gateText").textContent = finding
    ? `Quarantine ${finding.record.Name}? The exact original (${finding.record.Type}, TTL ${finding.record.TTL ?? "alias"}) is saved first; restore is one click. Your role is written to the audit log.`
    : quarantined
      ? `${quarantined.original_record.Name} is switched off. The original is saved below — restore any time.`
      : "Nothing changes in DNS until a person approves.";
  $("drillBtn").disabled = !finding;
  $("approveBtn").disabled = !finding;
  $("dismissBtn").disabled = !finding;

  $("quarantineBody").innerHTML = state.quarantine.length
    ? state.quarantine.map((q) => `
      <div class="record-line"><span class="record-name mono">${esc(q.original_record.Name)}</span>
        <span class="pill ${q.status === "quarantined" ? "pill-amber" : "pill-green"}">${esc(q.status)}</span></div>
      <div class="kv">
        <span>Exact original</span><b class="mono">${esc(q.original_record.Type)} · TTL ${esc(q.original_record.TTL ?? "alias")} · ${esc((q.original_record.ResourceRecords || [{}])[0].Value || "")}</b>
        <span>Approved by</span><b>${esc(q.approved_by_role)} · ${new Date(q.approved_at).toLocaleString()}</b>
      </div>
      ${q.status === "quarantined"
        ? `<button class="btn btn-ghost" data-restore="${esc(q.id)}">Restore exact original</button>` : ""}`)
      .join("")
    : `<p class="sub">Nothing quarantined yet.</p>`;
  document.querySelectorAll("[data-restore]").forEach((btn) =>
    btn.addEventListener("click", () => act(async () => {
      await api("POST", `/api/quarantine/${btn.dataset.restore}/restore`,
        { approver_role: $("approverRole").value });
      await api("POST", "/api/scan");
    })));

  const certNum = $("certNumber");
  certNum.textContent = scan ? dangling : "–";
  certNum.classList.toggle("bad", dangling > 0);
  $("certMeta").textContent = scan
    ? `${scan.records_checked} records checked in ${scan.zone_name} · last scan ${new Date(scan.at).toLocaleString()} · ${state.mode === "aws" ? "live AWS" : "local demo data"}`
    : "Run a scan to issue the numbers.";

  $("audit").innerHTML = [...state.audit].reverse().map((e) => `
    <li><time>${new Date(e.at).toLocaleTimeString()}</time>
      <span class="event">${esc(e.event.replaceAll("_", " "))}</span>
      <span class="detail">${esc(e.detail)}</span></li>`).join("")
    || `<li><span class="detail">No events yet.</span></li>`;
}

async function refresh() {
  state = await api("GET", "/api/state");
  render();
}

async function act(fn) {
  $("gateError").textContent = "";
  try { await fn(); await refresh(); }
  catch (err) { $("gateError").textContent = err.message; }
}

async function runScan(btn) {
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Scanning…";
  try { await api("POST", "/api/scan"); await refresh(); }
  catch (err) { $("gateError").textContent = err.message; }
  finally { btn.disabled = false; btn.textContent = label; }
}
$("scanBtn").addEventListener("click", () => runScan($("scanBtn")));
$("navScanBtn").addEventListener("click", () => runScan($("navScanBtn")));
$("heroScanBtn").addEventListener("click", async () => {
  await runScan($("heroScanBtn"));
  $("console").scrollIntoView({ behavior: "smooth" });
});
$("resetBtn").addEventListener("click", () => act(async () => {
  await api("POST", "/api/reset", { approver_role: $("approverRole").value });
  $("dismissReason").value = "";
}));
$("drillBtn").addEventListener("click", () => act(async () => {
  const f = openFinding();
  if (f) await api("POST", `/api/findings/${f.id}/drill`, {});
}));
$("approveBtn").addEventListener("click", () => act(async () => {
  const f = openFinding();
  if (f) await api("POST", `/api/findings/${f.id}/approve`,
    { approver_role: $("approverRole").value });
  $("certCard").scrollIntoView({ behavior: "smooth", block: "center" });
}));
$("dismissBtn").addEventListener("click", () => act(async () => {
  const f = openFinding();
  if (f) await api("POST", `/api/findings/${f.id}/dismiss`,
    { approver_role: $("approverRole").value, reason: $("dismissReason").value });
}));
$("certBtn").addEventListener("click", () => act(async () => {
  const cert = await api("GET", "/api/certificate");
  const blob = new Blob([JSON.stringify(cert, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "recordsentry-certificate.json";
  a.click();
  URL.revokeObjectURL(a.href);
}));

/* ---- site interactions (own implementations of the chosen effects) ---- */
// Hero headline is authored markup (mixed serif/outline/gradient words with
// staggered rise delays in the HTML) — nothing to split at runtime.

// Interactive tabs: the visual morphs per tab.
const TABS = {
  finds: {
    word: "SCAN", title: "Records pointing at buckets that no longer exist",
    body: "Every record in the zone is checked. The ones pointing at S3 website endpoints get probed; everything else is left alone.",
    list: ["Route 53 records read from the guarded zone",
           "S3-website targets parsed, both endpoint styles",
           "Healthy records counted, never touched"],
  },
  proves: {
    word: "PROVE", title: "Two confirmations, then a claim drill",
    body: "A finding needs the HTTP NoSuchBucket fingerprint and a HeadBucket 404 to agree. Then the drill re-creates the bucket name and serves a marker page — proof, not a guess.",
    list: ["Both confirmations required before flagging",
           "Marker page served on the trusted address",
           "Evidence and timings shown on the finding"],
  },
  fixes: {
    word: "FIX", title: "Quarantine with approval, restore exactly",
    body: "A person approves at the gate. The exact original is saved before anything changes, the record leaves live DNS, and a re-scan certifies zero. Dismissal needs a written reason.",
    list: ["Exact original saved first — restore is one click",
           "Approver role and decision in the audit log",
           "Re-scan to 0 with a downloadable certificate"],
  },
};
function showTab(name) {
  const tab = TABS[name];
  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.setAttribute("aria-selected", String(btn.dataset.tab === name));
    if (btn.dataset.tab === name) {
      const thumb = $("tabThumb");
      thumb.style.left = btn.offsetLeft + "px";
      thumb.style.width = btn.offsetWidth + "px";
    }
  });
  const panel = $("tabPanel");
  panel.dataset.tab = name;
  $("tabWord").textContent = tab.word;
  $("tabTitle").textContent = tab.title;
  $("tabBody").textContent = tab.body;
  $("tabList").innerHTML = tab.list.map((item) => `<li>${esc(item)}</li>`).join("");
  panel.querySelectorAll("h3, .sub, .tick-list, .tab-word").forEach((el) => {
    el.classList.remove("swap"); void el.offsetWidth; el.classList.add("swap");
  });
}
document.querySelectorAll("[data-tab]").forEach((btn) =>
  btn.addEventListener("click", () => showTab(btn.dataset.tab)));
showTab("finds");

// Pull-apart: record splits into saved original + live DNS; merge = restore.
$("pullBtn").addEventListener("click", () => {
  $("pullStage").classList.add("split");
  $("pullLive").textContent = "removed from live DNS";
  $("pullLiveSub").textContent = "address no longer claimable";
  $("pullBtn").disabled = true;
  $("mergeBtn").disabled = false;
});
$("mergeBtn").addEventListener("click", () => {
  $("pullStage").classList.remove("split");
  $("pullLive").textContent = "pointing at a deleted bucket";
  $("pullLiveSub").textContent = "claimable by anyone";
  $("pullBtn").disabled = false;
  $("mergeBtn").disabled = true;
});

// Evidence carousel handled below (transform-based, neighbours peeking).

// Scroll reveal + pill-nav active section.
const revealObserver = new IntersectionObserver((entries) =>
  entries.forEach((entry) => {
    if (entry.isIntersecting) entry.target.classList.add("in");
  }), { threshold: 0.12 });
document.querySelectorAll(".reveal").forEach((el) => revealObserver.observe(el));
const navObserver = new IntersectionObserver((entries) =>
  entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    document.querySelectorAll("[data-nav]").forEach((link) =>
      link.classList.toggle("active", link.dataset.nav === entry.target.id));
  }), { rootMargin: "-40% 0px -55% 0px" });
["overview", "how", "proof", "architecture", "console"].forEach((id) =>
  navObserver.observe($(id)));

(async () => {
  await refresh();
  if (!state.scan) { await api("POST", "/api/scan"); await refresh(); }
})().catch((err) => { $("gateError").textContent = err.message; });

/* ---- premium interactions: theme, swap preview, drag physics, magnetic,
   carousel, marquee, count-ups, scroll progress (own implementations) ---- */
// Theme toggle (light primary, per product direction).
$("themeToggle").addEventListener("click", () => {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
});

// CTA scan mirrors hero scan.
$("ctaScanBtn").addEventListener("click", async () => {
  await runScan($("ctaScanBtn"));
  $("console").scrollIntoView({ behavior: "smooth" });
});

// Swap preview: cycles the sentinel through its three states as a labelled
// preview, then hands control back to the live console state.
const PREVIEW = [
  ["dangling", "DANGLING", "Preview — a record points at a deleted bucket."],
  ["waiting", "WAITING", "Preview — takeover proven, waiting at the human gate."],
  ["zero", "ZERO", "Preview — quarantined, re-scanned, certified zero."],
];
let previewTimer = null, previewIdx = 0;
$("swapBtn").addEventListener("click", () => {
  clearTimeout(previewTimer);
  const [mode, word, caption] = PREVIEW[previewIdx++ % PREVIEW.length];
  document.body.dataset.state = mode;
  const giant = $("giantWord");
  giant.textContent = word; giant.dataset.word = word;
  giant.classList.remove("pop"); void giant.offsetWidth; giant.classList.add("pop");
  $("stageCaption").textContent = caption;
  $("swapLabel").textContent = "Previewing — live state returns in 4s";
  previewTimer = setTimeout(() => {
    $("swapLabel").textContent = "Preview the states";
    if (state) render();
  }, 4000);
});

// Drag/pull the sentinel: soft-body jelly physics. The body has mass:
// it trails the hand on a spring, dents where fingers grab, stretches
// toward the hand with a thinning goo neck, sags under gravity when
// lifted, and on release flies with real momentum under gravity,
// squashes on floor/wall impact with energy loss, and settles through
// decaying surface-ripple modes (quadrupole + triangular wobble).
// A hard pull tears off the quarantine clone (neck thins, then snaps
// with recoil); clicking merges it back. Touch uses the same pointer
// path (touch-action:none on the sentinel, so no scroll fight).
window.__pose = { x: 0, y: 0, sx: 1, stretch: 0, angle: 0, visible: true,
  hover: 0, energy: 0, dentX: 0, dentY: 0, dent: 0, w2: 0, w2ang: 0,
  w3: 0, w3ph: 0, sag: 0, neck: 0, neckAng: 0, strand: 0, clone: 0,
  dropX: 0, dropY: 0 };
(() => {
  const el = $("sentinel"), clone = $("clone");
  const floorEl = document.querySelector(".stage-floor");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // body state (px, px/s, deg)
  let x = 0, y = 0, vx = 0, vy = 0, rot = 0, rotV = 0;
  // deformation modes: w2 quadrupole stretch, w3 triangular ripple,
  // dent local indentation, sag gravity elongation
  let w2 = 0, w2v = 0, w2ang = 0, w3 = 0, w3v = 0, w3ph = 0;
  let dent = 0, dentV = 0, dentAng = 0, sag = 0, sagV = 0;
  let faceX = 0, faceY = 0, faceVX = 0, faceVY = 0;   // interior lag
  let dropX = 0, dropY = 0, dropVX = 0, dropVY = 0;   // droplet lag
  let cloneAmt = 0, cloneV = 0, strand = 0;           // clone + goo strand
  let dragging = false, raf = null, torn = false, lastT = 0, airborne = false;
  let hover = 0, hoverTarget = 0;
  let grabDX = 0, grabDY = 0;            // grab offset from centre (px)
  let handDX = 0, handDY = 0;            // hand travel from grab point
  let handVX = 0, handVY = 0, lastPX = 0, lastPY = 0, lastPT = 0;
  let startX = 0, startY = 0, moved = 0, restT = 0, downT = 0;
  const TEAR = 212;
  const WALL_X = 168, CEIL = -128, FLOOR = 104;
  const GRAV = 1450;                     // px/s^2, jelly-scale gravity
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  window.__jellyKick = (amount) => {
    if (!reduced) { w2v += amount * 9; w3v += amount * 14; kick(); }
  };
  window.__jellyState = () => ({ x, y, vx, vy, rot, w2, w3, dent, sag,
    dragging, torn, cloneAmt, strand });
  const excite = (impact, ang) => {      // impact -> ripple modes
    const a = clamp(impact / 900, 0, 1);
    w2ang = ang; w2v -= a * 34; w3v += a * 58; w3ph = ang * 3;
  };
  const render = () => {
    const speed = Math.hypot(vx, vy);
    const pullD = Math.hypot(handDX, handDY);
    // axis stretch: velocity elongation + pull elongation + w2 mode.
    // Perpendicular scale is 1/sqrt(1+s): volume is preserved.
    let s = .16 * Math.tanh(speed / 620) + w2 * .16;
    if (dragging) s += .20 * Math.tanh(Math.max(0, pullD - 46) / 190);
    s = clamp(s, -.34, .46);
    const ang = dragging && pullD > 24 ? Math.atan2(handDY, handDX)
      : speed > 60 ? Math.atan2(vy, vx) : w2ang;
    const deg = ang * 180 / Math.PI;
    const hs = 1 + hover * 0.025;
    const sy = 1 / Math.sqrt(1 + s);
    el.style.transform =
      `translate(${x}px,${y - hover * 4}px) rotate(${rot}deg) ` +
      `rotate(${deg}deg) scale(${(1 + s) * hs},${sy * hs}) rotate(${-deg}deg)`;
    // face is soft interior: lags the shell, deforms less
    el.style.setProperty("--face-x", faceX.toFixed(2));
    el.style.setProperty("--face-y", faceY.toFixed(2));
    el.style.setProperty("--face-sy", (1 - (1 - sy) * .45).toFixed(3));
    // floor shadow lives on the stage, not on the body: it stays on
    // the floor, tracks x, shrinks/fades as the jelly lifts
    if (floorEl) {
      const lift = clamp(-y / 150, -.55, 1);
      const spread = 1 + Math.max(0, s) * .5 + clamp(y / FLOOR, 0, 1) * .18;
      floorEl.style.transform =
        `translateX(calc(-50% + ${(x * .9).toFixed(1)}px)) ` +
        `scale(${(spread * (1 - lift * .22)).toFixed(3)},${(1 - lift * .3).toFixed(3)})`;
      floorEl.style.opacity = (1 - lift * .55).toFixed(3);
    }
    const P = window.__pose;
    P.x = x; P.y = y; P.stretch = s; P.angle = ang; P.sx = 1 + s;
    P.hover = hover;
    P.energy = clamp(Math.abs(w2) * 1.6 + Math.abs(w3) * 1.8 +
      hover * .4 + speed / 950, 0, 1);
    P.dent = dent;
    P.dentX = Math.cos(dentAng) * .52; P.dentY = -Math.sin(dentAng) * .52;
    P.w2 = w2; P.w2ang = w2ang; P.w3 = w3; P.w3ph = w3ph; P.sag = sag;
    P.neck = dragging && !torn ? clamp((pullD - 70) / (TEAR - 70), 0, 1) : 0;
    P.neckAng = Math.atan2(handDY, handDX);
    P.strand = strand; P.clone = cloneAmt;
    P.dropX = dropX; P.dropY = dropY;
  };
  const substep = (dt) => {
    if (dragging) {
      // elastic hand: body follows most of the travel up close, less
      // at full stretch (the rest becomes neck elongation, not slide)
      const d = Math.hypot(handDX, handDY);
      const follow = .86 - .38 * Math.tanh(d / 210);
      const txp = handDX * follow, typ = handDY * follow;
      const k = 300, c = 21;             // firm spring, visible lag
      vx += ((txp - x) * k - vx * c) * dt;
      vy += ((typ - y) * k - vy * c + GRAV * .30) * dt;  // held weight
      // grab torque twists the body; upright spring resists
      const torque = (grabDX * vy - grabDY * vx) * 0.00042;
      rotV += (torque * 60 - rot * 15 - rotV * 6.5) * dt;
      // dent deepens with pull force at the grab point
      const dentT = clamp(.25 + d / 300, 0, .95);
      dentV += ((dentT - dent) * 160 - dentV * 13) * dt;
      // gravity sag grows the higher/faster it is lifted
      const sagT = clamp(-y / 340 + Math.max(0, -vy) / 3200, 0, .115);
      sagV += ((sagT - sag) * 90 - sagV * 11) * dt;
    } else {
      // free flight: gravity + soft home tether + quadratic air drag.
      // Tether anchor sits above home so gravity settles it at centre.
      // gravity pulls down, tether anchor sits above home; the two
      // balance near centre, gravity wins the arc, floor catches drops
      const kx = 34, ky = 24, c = 5.0, anchorY = -60;
      const dragK = .00042 * Math.hypot(vx, vy);
      vx += (-x * kx - vx * (c + dragK)) * dt;
      vy += (GRAV - (y - anchorY) * ky - vy * (c + dragK)) * dt;
      rotV += (-rot * 28 - rotV * 4.6) * dt;
      dentV += (-dent * 210 - dentV * 9) * dt;   // dent rebounds out
      const sagT = airborne ? clamp(Math.abs(vy) / 5200, 0, .10) : 0;
      sagV += ((sagT - sag) * 80 - sagV * 10) * dt;
    }
    x += vx * dt; y += vy * dt;
    rot = clamp(rot + rotV * dt, -26, 26);
    dent += dentV * dt; sag += sagV * dt;
    // surface ripple modes: w2 ~7Hz, w3 ~11Hz, both decaying
    w2v += (-w2 * 1900 - w2v * 2.7) * dt; w2 += w2v * dt;
    w3v += (-w3 * 4700 - w3v * 3.8) * dt; w3 += w3v * dt;
    w3ph += dt * 2.2;                    // ripple travels around body
    // interior + droplets trail the shell (secondary motion)
    faceVX += ((-clamp(vx * .014, -8, 8) - faceX) * 120 - faceVX * 11) * dt;
    faceVY += ((-clamp(vy * .014, -8, 8) - faceY) * 120 - faceVY * 11) * dt;
    faceX += faceVX * dt; faceY += faceVY * dt;
    dropVX += ((-clamp(vx * .00022, -.16, .16) - dropX) * 60 - dropVX * 7) * dt;
    dropVY += ((-clamp(vy * .00022, -.16, .16) - dropY) * 60 - dropVY * 7) * dt;
    dropX += dropVX * dt; dropY += dropVY * dt;
    // clone spring (overshoot on tear) + strand snap decay
    const cloneT = torn ? 1 : 0;
    cloneV += ((cloneT - cloneAmt) * 130 - cloneV * 9.5) * dt;
    cloneAmt += cloneV * dt;
    if (strand > 0) strand = Math.max(0, strand - dt * 2.6);
    // walls / ceiling / floor: impact squash, energy loss, friction
    if (x < -WALL_X || x > WALL_X) {
      const hit = Math.abs(vx);
      x = clamp(x, -WALL_X, WALL_X);
      if (hit > 70) { excite(hit, x > 0 ? 0 : Math.PI); rotV += (x > 0 ? -1 : 1) * hit * .02; }
      vx = -vx * (hit > 420 ? .5 : .38);
      vy *= .94;                          // wall friction
    }
    if (y < CEIL) {
      const hit = Math.abs(vy);
      y = CEIL;
      if (hit > 70) excite(hit, -Math.PI / 2);
      vy = -vy * .42; vx *= .95;
    }
    if (y > FLOOR) {
      const hit = vy;
      y = FLOOR;
      if (hit > 90) {
        excite(hit, Math.PI / 2);         // floor squash + ripple
        vy = -hit * clamp(.44 - hit / 3000, .26, .44);
        rotV += vx * .015;
        airborne = true;
      } else {
        vy = Math.min(vy, 0);
        vx *= Math.exp(-7 * dt);          // floor friction while resting
        rotV *= Math.exp(-6 * dt);
        airborne = false;
      }
    } else if (!dragging && y < FLOOR - 26) airborne = true;
  };
  const step = (now) => {
    let dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000 || 0.016));
    lastT = now;
    const n = Math.max(1, Math.round(dt / (1 / 240)));
    for (let i = 0; i < n; i++) substep(dt / n);
    hover += (hoverTarget - hover) * Math.min(1, dt * 9);
    render();
    const settled = !dragging && Math.hypot(vx, vy) < 5 &&
      Math.hypot(x, y) < .6 && Math.abs(w2) < .004 && Math.abs(w3) < .004 &&
      Math.abs(dent) < .01 && Math.abs(rot) < .08 &&
      Math.abs(cloneAmt - (torn ? 1 : 0)) < .01 && strand === 0 &&
      Math.abs(hoverTarget - hover) < .01;
    restT = settled ? restT + dt : 0;
    raf = restT < .12 ? requestAnimationFrame(step) : null;
    if (!raf) {
      x = y = rot = w2 = w3 = dent = sag = 0;
      vx = vy = rotV = w2v = w3v = dentV = sagV = 0;
      faceX = faceY = dropX = dropY = 0; airborne = false;
      render();
    }
  };
  const kick = () => { if (!raf) { lastT = performance.now(); restT = 0; raf = requestAnimationFrame(step); } };
  el.addEventListener("pointerenter", () => {
    hoverTarget = 1;
    if (!reduced && !dragging) { w2v += 5; w3v += 8; }
    kick();
  });
  el.addEventListener("pointerleave", () => { hoverTarget = 0; kick(); });
  el.addEventListener("pointerdown", (e) => {
    dragging = true; moved = 0; handDX = 0; handDY = 0;
    startX = e.clientX; startY = e.clientY;
    const r = el.getBoundingClientRect();
    grabDX = e.clientX - (r.left + r.width / 2);
    grabDY = e.clientY - (r.top + r.height / 2);
    dentAng = Math.atan2(grabDY, grabDX);
    lastPX = e.clientX; lastPY = e.clientY; lastPT = performance.now();
    handVX = 0; handVY = 0;
    vx *= .45; vy *= .45; rotV *= .5;    // catch: hand absorbs momentum
    dentV += 3.4;                        // fingers press in, dent deepens
    downT = performance.now();
    el.classList.add("touched");         // surprised face while held
    el.classList.remove("poked");
    // press squash: body yields away from the touch point
    const press = clamp(Math.hypot(grabDX, grabDY) / 130, .25, 1);
    vx -= Math.cos(dentAng) * 55 * press;
    vy -= Math.sin(dentAng) * 55 * press;
    w2ang = dentAng; w2v -= 7 * press; w3v += 9 * press;
    try { el.setPointerCapture(e.pointerId); } catch (_) {}
    e.preventDefault(); kick();
  });
  el.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    let dx = e.clientX - startX, dy = e.clientY - startY;
    const d = Math.hypot(dx, dy), cap = 280;
    if (d > cap) { dx *= cap / d; dy *= cap / d; }
    handDX = dx; handDY = dy;
    moved = Math.max(moved, Math.min(d, cap));
    el.classList.toggle("strained", d > 118);   // eyes squeeze under strain
    const nowP = performance.now(), dtP = Math.max(8, nowP - lastPT);
    // hand velocity, lightly smoothed so throws keep their snap
    handVX = handVX * .35 + ((e.clientX - lastPX) / dtP * 1000) * .65;
    handVY = handVY * .35 + ((e.clientY - lastPY) / dtP * 1000) * .65;
    lastPX = e.clientX; lastPY = e.clientY; lastPT = nowP;
    if (d > TEAR && !torn && Math.hypot(handVX, handVY) < 680) {
      torn = true; clone.hidden = false; clone.classList.remove("leaving");
      strand = 1;                        // goo strand, thins then snaps
      $("stageCaption").textContent =
        "Pulled apart \u2014 that piece is the quarantine copy. Click the sentinel to merge it back.";
      // recoil: body snaps back away from the tear, ripple bursts
      vx -= Math.cos(Math.atan2(dy, dx)) * 210;
      vy -= Math.sin(Math.atan2(dy, dx)) * 210;
      excite(760, Math.atan2(dy, dx));
      dentV -= 3;
    }
    kick();
  });
  const release = () => {
    if (!dragging) return;
    dragging = false;
    el.classList.remove("touched", "strained");
    dentV -= 4.2;                        // dent springs back out
    // tap poke: quick press, no drag -> hop + wobble + o-face
    if (moved < 7 && performance.now() - downT < 280 && !torn && !reduced) {
      el.classList.add("poked");
      setTimeout(() => el.classList.remove("poked"), 520);
      vy -= 155; vx -= Math.cos(dentAng) * 70;
      excite(680, dentAng); airborne = true;
      handDX = 0; handDY = 0; kick(); return;
    }
    if (moved < 6 && torn) {
      torn = false; clone.classList.add("leaving");
      setTimeout(() => { clone.hidden = true; }, 540);
      excite(520, 0);
      if (state) render();
    } else if (!reduced) {
      // throw: blend body momentum with hand velocity, no discontinuity;
      // a still hand just lets go and gravity/tether take over
      const still = Math.hypot(handVX, handVY) < 90;
      vx = clamp(vx * .55 + (still ? 0 : handVX * .78), -980, 980);
      vy = clamp(vy * .55 + (still ? 0 : handVY * .78), -980, 980);
      rotV += clamp((grabDX * handVY - grabDY * handVX) * .0022, -190, 190);
      airborne = true;
      excite(clamp(Math.hypot(handDX, handDY) * 2.2, 0, 620),
             Math.atan2(handDY, handDX));
    }
    handDX = 0; handDY = 0; kick();
  };
  el.addEventListener("pointerup", release);
  el.addEventListener("pointercancel", release);
  // Idle: gentle breathing + micro-sway only (no floating sine bob).
  let t0 = performance.now(), lastIdle = 0;
  const idle = (now) => {
    if (now - lastIdle >= 16 && window.__pose.visible && !document.hidden && !dragging && !raf) {
      lastIdle = now;
      const t = (now - t0) / 1000;
      hover += (hoverTarget - hover) * 0.08;
      const sagPx = window.__sag || 0;
      // layered breathing: slow swell + faster micro-breath, phase-
      // offset sway/bob/tilt so idle never reads as a robotic loop
      const breath = reduced ? 0 :
        Math.sin(t * 1.35 + hover * .5) * (0.011 + hover * .007) +
        Math.sin(t * 2.9 + 1.3) * 0.0035;
      const hs = 1 + hover * 0.025;
      const fy = (Math.sin(t * 1.05) * 2.6 + Math.sin(t * 2.3 + .7) * .8) * (1 - hover * .4)
        + sagPx - hover * 4;
      const fx = reduced ? 0 : Math.sin(t * .62 + .4) * 2.2 * (1 - hover * .5);
      el.style.transform = `translate(${fx}px,${fy}px) rotate(${Math.sin(t * 0.78 + .9) * .9}deg) scale(${(1 + breath + Math.abs(sagPx) * 0.0016) * hs},${(1 - breath * .8 - Math.abs(sagPx) * 0.0022) * hs})`;
      if (floorEl) {
        floorEl.style.transform = `translateX(-50%) scale(${1 + breath * .6},1)`;
        floorEl.style.opacity = 1;
      }
      window.__pose.y = fy; window.__pose.x = fx;
      window.__pose.stretch = breath; window.__pose.sx = 1 + breath;
      window.__pose.hover = hover; window.__pose.energy = hover * .4;
      window.__pose.dent = 0; window.__pose.neck = 0; window.__pose.sag = 0;
      window.__pose.w2 = breath * .4; window.__pose.w3 = 0;
    }
    requestAnimationFrame(idle);
  };
  requestAnimationFrame(idle);
  new IntersectionObserver((es) => es.forEach((e) => {
    window.__pose.visible = e.isIntersecting;
  }), { rootMargin: "120px" }).observe(el);
  if (!reduced) {
    const blink = () => {
      if (window.__pose.visible && !document.hidden) {
        el.classList.add("blinking");
        setTimeout(() => el.classList.remove("blinking"), 135);
        if (Math.random() < .22) setTimeout(() => {
          el.classList.add("blinking");
          setTimeout(() => el.classList.remove("blinking"), 120);
        }, 260);
      }
      setTimeout(blink, 2300 + Math.random() * 2800);
    };
    setTimeout(blink, 1600);
  }
  let lastState = document.body.dataset.state;
  new MutationObserver(() => {
    const s = document.body.dataset.state;
    if (s !== lastState) { lastState = s; window.__jellyKick(1.5); }
  }).observe(document.body, { attributes: true, attributeFilter: ["data-state"] });
})();

// Eyes follow the cursor anywhere on the page: iris+pupils spring
// toward it (clamped inside the sclera, elliptical), face leans a
// little for parallax. Blink stays on the eye group, untouched.
(() => {
  const host = $("sentinel");
  const pupils = host.querySelectorAll(".pupil");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let gx = 0, gy = 0, gvx = 0, gvy = 0, tgx = 0, tgy = 0, raf = null, lastT = 0;
  let rect = null;
  const measure = () => { rect = host.getBoundingClientRect(); };
  addEventListener("scroll", () => { rect = null; }, { passive: true });
  addEventListener("resize", () => { rect = null; });
  const apply = () => {
    const t = `translate(${gx.toFixed(2)}px,${gy.toFixed(2)}px)`;
    pupils.forEach((p) => { p.style.transform = t; });
    host.style.setProperty("--look-x", (gx * .55).toFixed(2));
    host.style.setProperty("--look-y", (gy * .55).toFixed(2));
  };
  const step = (now) => {
    const dt = Math.min(0.04, Math.max(0.001, (now - lastT) / 1000 || 0.016));
    lastT = now;
    if (reduced) { gx = tgx; gy = tgy; }
    else {
      // critically-damped-ish spring: quick saccade, soft landing
      gvx += ((tgx - gx) * 210 - gvx * 24) * dt;
      gvy += ((tgy - gy) * 210 - gvy * 24) * dt;
      gx += gvx * dt; gy += gvy * dt;
    }
    apply();
    const busy = Math.hypot(tgx - gx, tgy - gy) > 0.03 || Math.hypot(gvx, gvy) > 0.4;
    raf = busy ? requestAnimationFrame(step) : null;
  };
  const kick = () => { if (!raf) { lastT = performance.now(); raf = requestAnimationFrame(step); } };
  document.addEventListener("pointermove", (e) => {
    if (!window.__pose.visible) return;
    if (!rect) measure();
    const cx = rect.left + rect.width / 2 + window.__pose.x;
    const cy = rect.top + rect.height / 2 + window.__pose.y;
    const dx = e.clientX - cx, dy = e.clientY - cy;
    const d = Math.hypot(dx, dy) || 1;
    // response grows with distance, saturates at the sclera edge
    const reach = Math.tanh(d / 340);
    tgx = (dx / d) * reach * 6.4;
    tgy = (dy / d) * reach * 5.2;
    kick();
  }, { passive: true });
  document.documentElement.addEventListener("pointerleave", () => {
    tgx = 0; tgy = 0; kick();   // gaze drifts back to centre
  });
})();

// Custom cursor (dot + spring-trailing ring, grows on hoverables, "drag"
// label on the sentinel), subtle trail particles, hero spotlight glow.
// Fine pointers only; fully off for touch and reduced-motion.
(() => {
  const fine = matchMedia("(hover:hover) and (pointer:fine)").matches;
  const reduced = matchMedia("(prefers-reduced-motion:reduce)").matches;
  if (!fine || reduced) return;
  const dot = $("cursorDot"), ring = $("cursorRing"), label = $("cursorLabel");
  let mx = innerWidth / 2, my = innerHeight / 2, rx = mx, ry = my, raf = null;
  const loop = () => {
    rx += (mx - rx) * 0.16; ry += (my - ry) * 0.16;
    ring.style.transform = `translate(${rx}px,${ry}px)`;
    if (Math.hypot(mx - rx, my - ry) > 0.4) raf = requestAnimationFrame(loop);
    else raf = null;
  };
  document.addEventListener("pointermove", (e) => {
    mx = e.clientX; my = e.clientY;
    document.body.classList.add("cursor-on");
    dot.style.transform = `translate(${mx}px,${my}px)`;
    if (!raf) raf = requestAnimationFrame(loop);
  }, { passive: true });
  document.addEventListener("pointerdown", () => document.body.classList.add("cursor-down"));
  document.addEventListener("pointerup", () => document.body.classList.remove("cursor-down"));
  document.documentElement.addEventListener("pointerleave", () =>
    document.body.classList.remove("cursor-on"));
  const hoverables = "a, button, [role='tab'], .car-card, .scenario, .step, .stat-card";
  document.addEventListener("pointerover", (e) => {
    document.body.classList.toggle("cursor-hover", !!e.target.closest(hoverables));
    const onSentinel = !!e.target.closest("#sentinel");
    document.body.classList.toggle("cursor-label-on", onSentinel);
    if (onSentinel) label.textContent = "drag";
  }, { passive: true });
})();

// Transform carousel: centre card full size, neighbours peek.
(() => {
  const track = $("carousel"), cards = [...track.children], dots = $("carDots");
  let idx = 2;
  cards.forEach((_, i) => {
    const d = document.createElement("span");
    d.addEventListener("click", () => { idx = i; layout(); });
    dots.appendChild(d);
  });
  function layout() {
    const card = cards[0], gap = 20;
    const w = card.offsetWidth + gap;
    const view = track.parentElement.clientWidth;
    track.style.transform = `translateX(${view / 2 - w * idx - card.offsetWidth / 2}px)`;
    cards.forEach((c, i) => c.classList.toggle("active", i === idx));
    [...dots.children].forEach((d, i) => d.classList.toggle("on", i === idx));
  }
  $("carPrev").addEventListener("click", () => { idx = (idx - 1 + cards.length) % cards.length; layout(); });
  $("carNext").addEventListener("click", () => { idx = (idx + 1) % cards.length; layout(); });
  window.addEventListener("resize", layout);
  layout();
  let carVisible = false;
  new IntersectionObserver((es) => es.forEach((e) => { carVisible = e.isIntersecting; }))
    .observe(track.parentElement);
  setInterval(() => { if (!document.hidden && carVisible) { idx = (idx + 1) % cards.length; layout(); } }, 5200);
})();

// Marquee: duplicate track content for a seamless loop.

// Bento count-ups on reveal.
const countObserver = new IntersectionObserver((entries) =>
  entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    const el = entry.target;
    countTo(el, Number(el.dataset.count), 1100);
    countObserver.unobserve(el);
  }), { threshold: 0.5 });
document.querySelectorAll("[data-count]").forEach((el) => countObserver.observe(el));

// Scroll progress bar.
document.addEventListener("scroll", () => {
  const max = document.documentElement.scrollHeight - innerHeight;
  $("scrollProgress").style.width = (max > 0 ? (scrollY / max) * 100 : 0) + "%";
}, { passive: true });

/* ---- reel elements: clone assign/merge, tab badge, carousel word+drag,
   CTA pullable blob, card tilt ---- */
(() => {
  const clone = $("clone"), bar = $("cloneBar"), role = $("cloneRole");
  const roles = ["Quarantine copy", "Saved original", "Audit proof", "Restore point"];
  let ri = 0;
  new MutationObserver(() => { bar.hidden = clone.hidden; })
    .observe(clone, { attributes: true, attributeFilter: ["hidden"] });
  $("cloneSwapBtn").addEventListener("click", () => {
    ri = (ri + 1) % roles.length;
    role.textContent = roles[ri];
    document.querySelector(".clone-tag").textContent = roles[ri].toLowerCase();
    clone.animate([{ transform: "scale(.88) rotate(-3deg)" }, { transform: "scale(1)" }],
      { duration: 480, easing: "cubic-bezier(.34,1.56,.64,1)" });
  });
  $("cloneMergeBtn").addEventListener("click", () => $("sentinel").dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true })));
  // merge via sentinel click path: simulate release after down
  $("cloneMergeBtn").addEventListener("click", () => $("sentinel").dispatchEvent(
    new PointerEvent("pointerup", { bubbles: true })));
})();

// Tab orb badge swaps with the tab (accessory morph).
const TAB_BADGES = { finds: "◎", proves: "⚑", fixes: "✓" };
document.querySelectorAll("[data-tab]").forEach((btn) =>
  btn.addEventListener("click", () => { $("orbBadge").textContent = TAB_BADGES[btn.dataset.tab]; }));

// Carousel giant word syncs with active card; drag/swipe + arrow keys.
(() => {
  const words = ["FINGERPRINT", "404", "CLAIM", "GATE", "ZERO"];
  const word = $("carouselWord"), dots = $("carDots");
  const sync = () => {
    const i = [...dots.children].findIndex((d) => d.classList.contains("on"));
    if (i >= 0 && word.textContent !== words[i]) {
      word.textContent = words[i];
      word.animate([{ opacity: 0, transform: "translate(-50%,-50%) scale(.94)" },
                    { opacity: 1, transform: "translate(-50%,-50%) scale(1)" }],
                   { duration: 550, easing: "cubic-bezier(.22,1,.36,1)" });
    }
  };
  new MutationObserver(sync).observe(dots, { subtree: true, attributes: true, attributeFilter: ["class"] });
  sync();
  let startX = null;
  const view = document.querySelector(".carousel-viewport");
  view.addEventListener("pointerdown", (e) => { startX = e.clientX; });
  view.addEventListener("pointerup", (e) => {
    if (startX === null) return;
    const dx = e.clientX - startX; startX = null;
    if (dx < -42) $("carNext").click(); else if (dx > 42) $("carPrev").click();
  });
  document.addEventListener("keydown", (e) => {
    const r = view.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) return;
    if (e.key === "ArrowRight") $("carNext").click();
    if (e.key === "ArrowLeft") $("carPrev").click();
  });
})();

// Closing CTA blob: pull it, it springs back with squash-and-stretch.
(() => {
  const el = $("ctaBlob"); if (!el) return;
  let x = 0, y = 0, vx = 0, vy = 0, tx = 0, ty = 0, drag = false, raf = null, sx = 0, sy = 0;
  const spring = () => {
    const k = drag ? 0.34 : 0.06, damp = drag ? 0.72 : 0.84;
    vx = (vx + (tx - x) * k) * damp; vy = (vy + (ty - y) * k) * damp;
    x += vx; y += vy;
    const st = Math.min(0.36, Math.hypot(x, y) / 420);
    el.style.transform = `translate(${x}px,${y}px) rotate(${x * 0.05}deg) scale(${1 + st},${1 - st * 0.45})`;
    if (drag || Math.hypot(vx, vy) > 0.08 || Math.hypot(x - tx, y - ty) > 0.4)
      raf = requestAnimationFrame(spring);
    else { raf = null; el.style.transform = ""; }
  };
  const kick = () => { if (!raf) raf = requestAnimationFrame(spring); };
  el.addEventListener("pointerdown", (e) => {
    drag = true; sx = e.clientX - tx; sy = e.clientY - ty;
    try { el.setPointerCapture(e.pointerId); } catch (_) {} kick();
  });
  el.addEventListener("pointermove", (e) => {
    if (!drag) return;
    tx = Math.max(-170, Math.min(170, e.clientX - sx));
    ty = Math.max(-110, Math.min(110, e.clientY - sy)); kick();
  });
  const release = () => { drag = false; tx = 0; ty = 0; kick(); };
  el.addEventListener("pointerup", release);
  el.addEventListener("pointercancel", release);
})();

/* ---- FAQ, toasts, confetti on zero, shortcuts, arch explorer, footer ---- */
document.querySelectorAll(".faq-item").forEach((item) => {
  const q = item.querySelector(".faq-q"), a = item.querySelector(".faq-a");
  q.addEventListener("click", () => {
    const open = item.classList.toggle("open");
    q.setAttribute("aria-expanded", String(open));
    a.style.maxHeight = open ? a.scrollHeight + "px" : "0";
    document.querySelectorAll(".faq-item.open").forEach((other) => {
      if (other !== item) { other.classList.remove("open");
        other.querySelector(".faq-a").style.maxHeight = "0";
        other.querySelector(".faq-q").setAttribute("aria-expanded", "false"); }
    });
  });
});

function toast(message, icon = "✓") {
  const el = document.createElement("div");
  el.className = "toast";
  el.innerHTML = `<i>${icon}</i><span></span>`;
  el.querySelector("span").textContent = message;
  $("toasts").appendChild(el);
  setTimeout(() => { el.classList.add("leaving"); setTimeout(() => el.remove(), 420); }, 3600);
}

// Confetti burst when the count reaches zero (canvas, own implementation).
let confettiRunning = false;
function confetti() {
  if (confettiRunning || matchMedia("(prefers-reduced-motion:reduce)").matches) return;
  confettiRunning = true;
  const cv = $("confetti"), ctx = cv.getContext("2d");
  cv.width = innerWidth; cv.height = innerHeight;
  const colors = ["#0b9b6c", "#7fd8ae", "#e88f1f", "#d63a4a", "#0e2422"];
  const parts = Array.from({ length: 130 }, () => ({
    x: innerWidth / 2 + (Math.random() - 0.5) * innerWidth * 0.5,
    y: innerHeight * 0.32, vx: (Math.random() - 0.5) * 11,
    vy: -Math.random() * 10 - 4, s: 5 + Math.random() * 7,
    r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3,
    c: colors[Math.floor(Math.random() * colors.length)],
  }));
  const start = performance.now();
  const tick = (now) => {
    ctx.clearRect(0, 0, cv.width, cv.height);
    parts.forEach((p) => {
      p.x += p.vx; p.y += p.vy; p.vy += 0.34; p.vx *= 0.99; p.r += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r);
      ctx.fillStyle = p.c; ctx.fillRect(-p.s / 2, -p.s / 2, p.s, p.s * 0.62); ctx.restore();
    });
    if (now - start < 2400) requestAnimationFrame(tick);
    else { ctx.clearRect(0, 0, cv.width, cv.height); confettiRunning = false; }
  };
  requestAnimationFrame(tick);
}

// Watch live state: toast on transitions, confetti + toast on reaching zero,
// toasts on state changes.
let lastMode = document.body.dataset.state;
new MutationObserver(() => {
  const mode = document.body.dataset.state;
  if (mode === lastMode) return;
  if (mode === "zero" && lastMode !== "zero") { confetti(); toast("Zero dangling records — certified.", "0"); }
  else if (mode === "waiting") toast("Takeover proven — waiting at the human gate.", "!");
  else if (mode === "dangling" && lastMode === "zero") toast("Fresh demo planted — one claimable address.", "↺");
  lastMode = mode;
}).observe(document.body, { attributes: true, attributeFilter: ["data-state"] });
$("toTopBtn").addEventListener("click", () => scrollTo({ top: 0, behavior: "smooth" }));
$("resetBtn").addEventListener("click", () => toast("Demo reset — fresh name planted.", "↺"));
$("certBtn").addEventListener("click", () => toast("Certificate downloaded.", "↓"));

// Architecture explorer: hover/tap a box, it explains itself.
const ARCH_NOTES = [
  "EventBridge wakes the scanner every day — forgotten subdomains get remembered.",
  "Lambda does the work: scan, prove, claim drill, gate, quarantine. One function, least-privilege IAM.",
  "Route 53 + S3 are the real records and buckets acted on — not a mock of them.",
  "The human gate: a named role approves, or dismisses only with a written reason.",
  "DynamoDB keeps the exact saved originals and the full audit log.",
  "Re-scan to 0 and a certificate is issued — the number that has to be zero.",
];
document.querySelectorAll(".arch-box").forEach((box, i) => {
  const show = () => {
    document.querySelectorAll(".arch-box").forEach((b) => b.classList.toggle("lit", b === box));
    $("archDetail").textContent = ARCH_NOTES[i];
  };
  box.addEventListener("pointerenter", show);
  box.addEventListener("click", show);
});

// Keyboard shortcuts (ignored while typing).
document.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  const k = e.key.toLowerCase();
  if (k === "s") $("scanBtn").click();
  else if (k === "d" && !$("drillBtn").disabled) $("drillBtn").click();
  else if (k === "g") $("gateCard").scrollIntoView({ behavior: "smooth", block: "center" });
  else if (k === "t") $("themeToggle").click();
});

/* WebGL jelly sentinel: own SDF metaball shader (smooth-min union of the
   main blob, orbiting droplets and a pulled clone), glossy specular and
   fresnel rim, colour lerping with the live state. Falls back to the SVG
   body when WebGL is unavailable. Technique inspired by Jellico by
   Aryan Rana (7frames_aryan): https://github.com/7framesaryan/jellico */
(function jellyGL() {
  const canvas = $("jellyCanvas"), host = $("sentinel");
  if (!canvas || !host) return;
  const gl = canvas.getContext("webgl", { alpha: true, antialias: false, premultipliedAlpha: false, powerPreference: "high-performance", depth: false, stencil: false });
  if (!gl) return;
  const vs = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
  const fs = `
precision mediump float;
uniform vec2 uRes; uniform float uTime; uniform vec3 uCol; uniform vec3 uDeep;
uniform vec2 uDrag; uniform float uClone; uniform float uSquash;
uniform float uHover; uniform float uEnergy; uniform vec3 uRipple;
uniform vec4 uWob; uniform vec3 uDent; uniform vec3 uNeck;
uniform float uSag; uniform vec2 uDrop; uniform float uStrand;
float smin(float a,float b,float k){float h=clamp(.5+.5*(b-a)/k,0.,1.);return mix(b,a,h)-k*h*(1.-h);}
float blob(vec2 p,vec2 c,float r){return length(p-c)-r;}
void main(){
  vec2 uv=(gl_FragCoord.xy*2.-uRes)/min(uRes.x,uRes.y);
  float t=uTime;
  float pull=length(uDrag);
  vec2 dir=pull>.001?uDrag/pull:vec2(1.,0.);
  vec2 c=vec2(uDrag.x*.16,.01+sin(t*1.5)*.014+uHover*.03+uDrag.y*.16);
  vec2 q=uv-c;
  float along=dot(q,dir), across=dot(q,vec2(-dir.y,dir.x));
  along/=1.+uSquash; across/=1.-uSquash*.5;
  q=dir*along+vec2(-dir.y,dir.x)*across;
  q.y/=0.94+uSag;                              // dome; sag elongates it downward
  float ang=atan(q.y,q.x);
  float breathe=sin(t*1.6)*.006*(1.+uHover*.6);
  // surface ripple modes from physics: quadrupole + travelling triangle
  float wob=uWob.x*.09*cos(2.*(ang-uWob.y))
           +uWob.z*.07*sin(3.*ang+uWob.w)
           +sin(ang*3.+t*2.)*(.003+uEnergy*.004);
  float bodyR=.555+breathe+wob;
  bodyR+=uSag*.55*smoothstep(.1,-.6,q.y);   // gravity: bottom-heavy sag
  float d=blob(q,vec2(0.),bodyR);
  // grab dent: local indentation where fingers press
  float dentD=length(q-uDent.xy);
  d+=uDent.z*.17*exp(-dentD*dentD*4.2);
  float dBody=d;
  // goo neck toward the hand: stretches and thins as pull grows,
  // so the tear reads as material failure, not a pop
  if(uNeck.x>.01){
    vec2 nd=vec2(cos(uNeck.y),-sin(uNeck.y));
    vec2 tip=c+nd*(.46+uNeck.x*.62);
    float thin=1.-uNeck.x*.78;
    d=smin(d,blob(uv,tip,.185-.045*uNeck.x),.30);
    d=smin(d,blob(uv,mix(c,tip,.62),.115*thin),.16+.10*thin);
    d=smin(d,blob(uv,mix(c,tip,.34),.085*thin),.14+.08*thin);
  }
  // three small clean satellite droplets, slow orbit
  float dropShade=0.;
  for(int i=0;i<3;i++){
    float fi=float(i);
    float a=t*(.22+fi*.05)+fi*2.25;
    vec2 dc=c+uDrop*(.6+fi*.35)+vec2(cos(a)*.80,sin(a)*.62+.05);
    float dr=.030+.012*sin(fi*2.7+t*1.6);
    float dd=blob(uv,dc,dr);
    d=smin(d,dd,.05);
    dropShade=max(dropShade,smoothstep(.02,-.02,dd));
  }
  // pulled clone with goo strand
  if(uClone>.01){
    vec2 cc=c+vec2(.95*uClone,-.62*uClone);
    d=smin(d,blob(uv,cc,.33*uClone),.42);
    // strand thins to a thread, then snaps (uStrand decays in physics)
    float sr=uStrand*uStrand;
    if(sr>.01){
      d=smin(d,blob(uv,mix(c,cc,.58),.085*sr),.20*sr+.02);
      d=smin(d,blob(uv,mix(c,cc,.34),.055*sr),.16*sr+.02);
    }
  }
  float aa=2.4/min(uRes.x,uRes.y);
  float alpha=smoothstep(aa,-aa,d);
  if(alpha<=0.){gl_FragColor=vec4(vec3(.015,.04,.045),0.);return;}
  // ---- clean glossy material ----
  float rr=clamp(length(q)/bodyR,0.,1.);
  vec3 n=normalize(vec3(q*1.15,sqrt(max(1.-rr*rr,.015))+.30));
  vec3 light=normalize(vec3(-.48,.72,.72));
  float wrap=pow(clamp((dot(n,light)+.7)/1.7,0.,1.),1.5);
  // vertical colour ramp: pale crown -> saturated body -> deep base
  float vert=smoothstep(-.62,.68,uv.y-c.y);
  vec3 col=mix(uDeep,uCol,.25+.55*vert);
  col=mix(col,vec3(1.),pow(vert,2.4)*.42*wrap);          // luminous top
  col=mix(col,uCol,.30*wrap);                             // saturated lit side
  // gentle subsurface glow low in the body
  float core=smoothstep(.58,.05,length((uv-c-vec2(0.,-.20))*vec2(1.,1.25)));
  col+=uCol*core*.16;
  // one clean specular + broad sheen (no smears, no sparkles)
  vec3 hv=normalize(light+vec3(0.,0.,1.));
  float ndh=max(dot(n,hv),0.);
  col+=pow(ndh,52.)*.62+pow(ndh,9.)*.13;
  // subtle fresnel rim, tinted by state colour
  float fres=pow(1.-max(n.z,0.),3.);
  col+=mix(vec3(1.),uCol,.55)*fres*.20;
  // cursor ripple: faint expanding sheen only
  float ripD=length(uv-uRipple.xy);
  float ripRing=exp(-pow((ripD-(1.-uRipple.z)*.85)*10.,2.))*uRipple.z;
  col+=vec3(1.)*ripRing*.14;
  col+=dropShade*.06;
  col*= .88+.12*smoothstep(-.62,.3,uv.y-c.y);             // soft base AO
  float halo=smoothstep(.14,.0,d)*(1.-alpha)*.13;
  vec3 outCol=mix(vec3(.015,.04,.045),col,alpha)+uCol*halo;
  gl_FragColor=vec4(outCol,max(alpha,halo));
}
`;
  function sh(type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  }
  const prog = gl.createProgram();
  const v = sh(gl.VERTEX_SHADER, vs), f = sh(gl.FRAGMENT_SHADER, fs);
  if (!v || !f) return;
  gl.attachShader(prog, v); gl.attachShader(prog, f); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "p");
  gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = {};
  ["uRes","uTime","uCol","uDeep","uDrag","uClone","uSquash","uHover","uEnergy","uRipple","uWob","uDent","uNeck","uSag","uDrop","uStrand"].forEach(
    (n) => { U[n] = gl.getUniformLocation(prog, n); });
  const PAL = {
    dangling: [[.94,.27,.32],[.50,.06,.13]],
    waiting:  [[.97,.63,.14],[.55,.30,.01]],
    zero:     [[.13,.76,.50],[.01,.36,.24]],
  };
  let col = PAL.dangling[0].slice(), deep = PAL.dangling[1].slice(), cloneAmt = 0;
  let ripple = [0, 0, 0], lastRipple = 0;
  host.addEventListener("pointermove", (e) => {
    const now = performance.now();
    if (now - lastRipple < 420) return;      // one clean ripple at a time
    lastRipple = now;
    const r = canvas.getBoundingClientRect();
    ripple = [((e.clientX - r.left) / r.width) * 2 - 1,
              -(((e.clientY - r.top) / r.height) * 2 - 1), 1];
  }, { passive: true });
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let quality = 1;
  function resize() {
    const r = canvas.getBoundingClientRect(),
      dpr = Math.min(devicePixelRatio || 1, 1) * quality;
    canvas.width = Math.max(2, r.width * dpr); canvas.height = Math.max(2, r.height * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
  }
  resize(); addEventListener("resize", resize);
  host.classList.add("webgl-on");
  const t0 = performance.now();
  let lastFrame = 0;
  (function frame(now) {
    requestAnimationFrame(frame);
    if (!window.__pose.visible || document.hidden) return;
    // ~30fps idle (breathing reads fine), full rate while interacting
    const gapCap = (window.__pose.energy > .22 || window.__pose.hover > 0) ? 15 : 25;
    if (now - lastFrame < gapCap) return;
    // adaptive quality: sustained slow frames shrink the render target
    const gap = now - lastFrame; lastFrame = now;
    if (gap > 26 && quality > .45) { quality = Math.max(.45, quality * .8); resize(); }
    else if (gap < 17.5 && quality < 1) { quality = Math.min(1, quality * 1.06); resize(); }
    const target = PAL[document.body.dataset.state] || PAL.dangling;
    const ease = 1 - Math.exp(-gap / 260);   // smooth morph, frame-rate independent
    for (let i = 0; i < 3; i++) {
      col[i] += (target[0][i] - col[i]) * ease;
      deep[i] += (target[1][i] - deep[i]) * ease;
    }
    const pose = window.__pose, w = 330;
    cloneAmt = pose.clone || 0;   // spring-driven in physics, overshoots
    gl.uniform2f(U.uRes, canvas.width, canvas.height);
    gl.uniform1f(U.uTime, reduced ? 0 : (now - t0) / 1000);
    gl.uniform3fv(U.uCol, col); gl.uniform3fv(U.uDeep, deep);
    const st = Math.max(-.3, Math.min(.42, pose.stretch || 0));
    gl.uniform2f(U.uDrag, Math.cos(pose.angle || 0) * st,
                 -Math.sin(pose.angle || 0) * st);
    gl.uniform1f(U.uClone, cloneAmt);
    gl.uniform1f(U.uSquash, st * .85);
    gl.uniform1f(U.uHover, pose.hover || 0);
    gl.uniform1f(U.uEnergy, pose.energy || 0);
    gl.uniform4f(U.uWob, pose.w2 || 0, -(pose.w2ang || 0), pose.w3 || 0, pose.w3ph || 0);
    gl.uniform3f(U.uDent, pose.dentX || 0, pose.dentY || 0, pose.dent || 0);
    gl.uniform3f(U.uNeck, pose.neck || 0, pose.neckAng || 0, 0);
    gl.uniform1f(U.uSag, pose.sag || 0);
    gl.uniform2f(U.uDrop, pose.dropX || 0, -(pose.dropY || 0));
    gl.uniform1f(U.uStrand, pose.strand || 0);
    ripple[2] = Math.max(0, ripple[2] - .016);
    gl.uniform3fv(U.uRipple, ripple);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  })(t0);
})();

/* ---- Jellico-style scroll experience (own implementation, credited in
   README): the page is a sequence of scenes; scrolling travels the
   sentinel companion through them, scene colour washes the background,
   giant words parallax, velocity squashes the jelly and sags the nav,
   cards stagger in on springs. No page-transition wipes. ---- */
(() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const SCENES = {
    overview: ["DANGLING", [.84,.23,.29]], how: ["SCAN", [.28,.36,.78]],
    proof: ["PROVE", [.78,.45,.08]], architecture: ["BUILD", [.05,.48,.44]],
    console: ["RUN", null], faq: ["ASK", [.48,.30,.72]], cta: ["ZERO", [.03,.55,.38]],
  };
  const comp = $("companion"), compWord = $("compWord");
  let sq = 0, sqV = 0, hop = 0, hopV = 0;
  window.__sceneCol = SCENES.overview[1];
  window.__sag = 0;

  // stagger index for reveal children inside grids
  document.querySelectorAll(".steps,.scenario-grid,.bento,.arch,.faq").forEach((grid) =>
    [...grid.children].forEach((el, i) => {
      el.classList.add("reveal"); el.style.setProperty("--i", i % 6);
      revealObserver.observe(el);
    }));

  // scene tracking: section crossing the middle of the viewport wins
  const sceneEls = [...document.querySelectorAll("[data-scene]")];
  const setScene = (name) => {
    if (document.body.dataset.scene === name) return;
    document.body.dataset.scene = name;
    const [word, col] = SCENES[name] || SCENES.overview;
    compWord.textContent = name === "console" || name === "overview"
      ? (document.body.dataset.state || "dangling").toUpperCase() : word;
    if (col) window.__sceneCol = col;
    comp.classList.toggle("on", name !== "overview");
    if (!reduced && window.__compKick) { hopV -= 150; sqV -= 2.6; window.__compKick(); }
    compWord.animate([{ opacity: 0, transform: "translateY(4px)" },
      { opacity: 1, transform: "none" }],
      { duration: reduced ? 1 : 420, easing: "cubic-bezier(.22,1,.36,1)" });
  };
  const sceneObs = new IntersectionObserver((entries) =>
    entries.forEach((e) => { if (e.isIntersecting) setScene(e.target.dataset.scene); }),
    { rootMargin: "-42% 0px -50% 0px" });
  sceneEls.forEach((el) => sceneObs.observe(el));
  comp.addEventListener("click", () => scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" }));

  // steps + scenarios light/flip as they pass the centre (scroll story)
  const centreObs = new IntersectionObserver((entries) =>
    entries.forEach((e) => {
      e.target.classList.toggle("lit", e.isIntersecting);
      e.target.classList.toggle("centred", e.isIntersecting);
    }), { rootMargin: "-38% 0px -38% 0px" });
  document.querySelectorAll(".step,.scenario").forEach((el) => centreObs.observe(el));

  // architecture boxes light sequentially while the section scrolls by
  const archBoxes = [...document.querySelectorAll(".arch-box")];
  let archTimer = null;
  new IntersectionObserver((entries) => entries.forEach((e) => {
    clearInterval(archTimer);
    if (!e.isIntersecting || reduced) return;
    let i = 0;
    archTimer = setInterval(() => {
      archBoxes.forEach((b, j) => b.classList.toggle("lit", j === i % archBoxes.length));
      i++;
    }, 900);
  }), { threshold: .35 }).observe(document.querySelector(".arch"));

  // scroll velocity: squash jelly, sag nav, parallax scene words,
  // progress. Companion rides a spring: squash oscillator + hop +
  // idle bob, all frame-rate independent, no interval stepping.
  const blob = comp.querySelector(".comp-blob");
  let lastY = scrollY, vel = 0, ticking = false;
  let compRaf = null, compLast = 0;
  const compStep = (now) => {
    const dt = Math.min(.05, Math.max(.001, (now - compLast) / 1000 || .016));
    compLast = now;
    vel *= Math.exp(-5.2 * dt);                       // smooth decay
    if (Math.abs(vel) < .25) vel = 0;
    window.__sag = reduced ? 0 : clampSag(vel);
    document.documentElement.style.setProperty("--vel",
      reduced ? 0 : Math.max(-14, Math.min(14, vel * .3)).toFixed(1));
    const sqT = clampSag(vel) * .0038;                // scroll squash target
    sqV += ((sqT - sq) * 210 - sqV * 8.5) * dt; sq += sqV * dt;
    hopV += (-hop * 190 - hopV * 9) * dt; hop += hopV * dt;
    const t = now / 1000;
    const bob = reduced ? 0 : Math.sin(t * 2.1) * 1.6 + Math.sin(t * 3.7 + 1) * .5;
    const breath = reduced ? 0 : Math.sin(t * 1.8) * .018;
    blob.style.transform =
      `translateY(${(hop + bob + vel * .1).toFixed(2)}px) ` +
      `rotate(${(Math.sin(t * 1.4) * 2.4 + vel * .05).toFixed(2)}deg) ` +
      `scale(${(1 + sq + breath).toFixed(3)},${(1 - sq * .82 - breath).toFixed(3)})`;
    const busy = vel !== 0 || Math.abs(sq) > .001 || Math.abs(hop) > .1 ||
      comp.classList.contains("on");
    compRaf = busy && !document.hidden ? requestAnimationFrame(compStep) : null;
  };
  const clampSag = (v) => Math.max(-26, Math.min(26, v * .55));
  const compKick = () => {
    if (!compRaf) { compLast = performance.now(); compRaf = requestAnimationFrame(compStep); }
  };
  window.__compKick = compKick;
  const onScroll = () => {
    if (ticking) return; ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const y = scrollY, d = y - lastY; lastY = y;
      vel = vel * .68 + Math.max(-90, Math.min(90, d)) * .32;
      const max = document.documentElement.scrollHeight - innerHeight;
      $("scrollProgress").style.width = (max > 0 ? (y / max) * 100 : 0) + "%";
      compKick();
    });
  };
  addEventListener("scroll", onScroll, { passive: true });
})();

/* ---- premium background: low-res shader gradient mesh + droplet field.
   Renders at ~30fps into a tiny canvas, colour follows scene/state,
   drifts with scroll. Pauses when the tab is hidden. ---- */
(() => {
  const canvas = $("bgCanvas"); if (!canvas) return;
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false,
    depth: false, stencil: false, powerPreference: "low-power" });
  if (!gl) { canvas.remove(); return; }
  const vs = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
  const fs = `
precision mediump float;
uniform vec2 uRes; uniform float uTime; uniform vec3 uCol; uniform float uScroll; uniform float uDark; uniform vec2 uPtr;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
void main(){
  vec2 uv=gl_FragCoord.xy/uRes;
  float t=uTime*.05;
  vec3 base=mix(vec3(.957,.937,.902),vec3(.043,.090,.082),uDark);
  float m=0.;
  m+=.55*exp(-3.2*length(uv-vec2(.82+ .08*sin(t),.92-uScroll*.15)));
  m+=.40*exp(-3.8*length(uv-vec2(.08,.18+.06*cos(t*1.3)+uScroll*.10)));
  m+=.30*exp(-4.5*length(uv-vec2(.55+.10*sin(t*.7+2.),.45)));
  vec3 col=mix(base,mix(uCol,vec3(.99,.96,.90),.42),clamp(m,0.,1.)*.88*(1.-uDark*.35));
  // flowing aurora ribbons, pointer pulls the light
  float rib=sin((uv.x*2.6+uv.y*3.4)+t*2.2+sin(uv.x*5.-t)*.7);
  float band=smoothstep(.55,.98,rib)*smoothstep(1.05,.25,uv.y);
  col=mix(col,mix(uCol,vec3(1.,.97,.92),.35),band*.30*(1.-uDark*.3));
  float rib2=sin((uv.x*-2.1+uv.y*4.2)-t*1.7+2.4);
  col=mix(col,mix(uCol,vec3(.98,.94,.88),.55),smoothstep(.62,.99,rib2)*.13);
  float glow=exp(-4.2*length(uv-uPtr));
  col=mix(col,mix(uCol,vec3(1.,.98,.94),.45),glow*.20);
  // droplet field: soft dots drifting up with scroll
  vec2 g=uv*vec2(26.,16.)+vec2(0.,uScroll*2.2+t*1.4);
  vec2 id=floor(g), f=fract(g)-.5;
  float h=hash(id);
  float dot1=smoothstep(.14,.03,length(f-vec2(h-.5,fract(h*7.)-.5)*.5))*step(.66,h);
  col=mix(col,uCol,dot1*.24);
  // gentle vignette
  col*=1.-.10*length(uv-.5);
  gl_FragColor=vec4(col,1.);
}`;
  function sh(type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  }
  const prog = gl.createProgram();
  const v = sh(gl.VERTEX_SHADER, vs), f = sh(gl.FRAGMENT_SHADER, fs);
  if (!v || !f) { canvas.remove(); return; }
  gl.attachShader(prog, v); gl.attachShader(prog, f); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { canvas.remove(); return; }
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "p");
  gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = {};
  ["uRes","uTime","uCol","uScroll","uDark","uPtr"].forEach((n) => { U[n] = gl.getUniformLocation(prog, n); });
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  function resize() {
    // tiny render target, CSS stretches it — soft mesh needs no pixels
    canvas.width = Math.min(320, Math.max(140, innerWidth / 5 | 0));
    canvas.height = Math.min(220, Math.max(100, innerHeight / 5 | 0));
    gl.viewport(0, 0, canvas.width, canvas.height);
  }
  resize(); addEventListener("resize", resize);
  const STATE_COL = { dangling: [.84,.23,.29], waiting: [.93,.55,.12], zero: [.10,.72,.48] };
  let col = [.84,.23,.29], last = 0;
  let ptr=[.78,.82], ptrT=[.78,.82];
  addEventListener("pointermove",(e)=>{ptrT=[e.clientX/innerWidth,1-e.clientY/innerHeight];},{passive:true});
  const t0 = performance.now();
  (function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden || now - last < 50) return;  // ~20fps: slow mesh
    last = now;
    const scene = document.body.dataset.scene;
    const target = (scene === "overview" || scene === "console")
      ? STATE_COL[document.body.dataset.state] || col
      : window.__sceneCol || col;
    for (let i = 0; i < 3; i++) col[i] += (target[i] - col[i]) * .05;
    const max = document.documentElement.scrollHeight - innerHeight;
    gl.uniform2f(U.uRes, canvas.width, canvas.height);
    gl.uniform1f(U.uTime, reduced ? 0 : (now - t0) / 1000);
    gl.uniform3fv(U.uCol, col);
    gl.uniform1f(U.uScroll, max > 0 ? scrollY / max : 0);
    gl.uniform1f(U.uDark, document.documentElement.dataset.theme === "dark" ? 1 : 0);
    ptr[0]+=(ptrT[0]-ptr[0])*.06; ptr[1]+=(ptrT[1]-ptr[1])*.06;
    gl.uniform2f(U.uPtr, ptr[0], ptr[1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  })(t0);
})();
