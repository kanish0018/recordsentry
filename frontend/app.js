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
    giant.textContent = word;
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
    $("heroProvenance").textContent =
      `${state.mode === "aws" ? "Live AWS" : "Local demo data"} · zone ${scan.zone_name} · ` +
      `last scan ${new Date(scan.at).toLocaleString()} · ${scan.duration_ms} ms. ` +
      "Numbers come from the scan below — nothing here is placeholder data.";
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

// Spotlight cards follow the pointer.
document.querySelectorAll(".spot").forEach((card) =>
  card.addEventListener("pointermove", (event) => {
    const rect = card.getBoundingClientRect();
    card.style.setProperty("--mx", `${event.clientX - rect.left}px`);
    card.style.setProperty("--my", `${event.clientY - rect.top}px`);
  }));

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
  giant.textContent = word;
  giant.classList.remove("pop"); void giant.offsetWidth; giant.classList.add("pop");
  $("stageCaption").textContent = caption;
  $("swapLabel").textContent = "Previewing — live state returns in 4s";
  previewTimer = setTimeout(() => {
    $("swapLabel").textContent = "Preview the states";
    if (state) render();
  }, 4000);
});

// Drag/pull the sentinel: anchored jelly physics. The body stays near
// home and stretches ALONG the drag axis (volume-preserving squash
// across it), the shader grows a goo bulge toward the pointer, and on
// release an underdamped spring snaps it back with elastic overshoot
// and a decaying wobble. A hard pull past the threshold tears off the
// quarantine clone; clicking merges it back with a spring.
window.__pose = { x: 0, y: 0, sx: 1, stretch: 0, angle: 0, visible: true };
(() => {
  const el = $("sentinel"), clone = $("clone");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // spring state: centre offset (x,y), velocity, wobble oscillator
  let x = 0, y = 0, vx = 0, vy = 0, tx = 0, ty = 0;
  let dragging = false, raf = null, torn = false, lastT = 0;
  let wob = 0, wobV = 0;              // squash wobble after release
  let dragDist = 0, dragAng = 0;      // pointer pull, for stretch axis
  const TEAR = 165;                   // px pull that tears the clone off
  const render = () => {
    // stretch: soft-capped so it never looks distorted, axis-aligned
    const pull = dragging ? dragDist : Math.hypot(x, y) * 1.9;
    const s = 0.21 * Math.tanh(pull / 210) + wob;
    const ang = dragging ? dragAng : Math.atan2(y, x);
    const deg = ang * 180 / Math.PI;
    el.style.transform =
      `translate(${x}px,${y}px) rotate(${deg}deg) ` +
      `scale(${1 + s},${1 - s * 0.52}) rotate(${-deg}deg)`;
    window.__pose.x = x; window.__pose.y = y;
    window.__pose.stretch = s; window.__pose.angle = ang;
    window.__pose.sx = 1 + s;
  };
  const step = (now) => {
    const dt = Math.min(0.032, Math.max(0.001, (now - lastT) / 1000 || 0.016));
    lastT = now;
    // underdamped spring: stiff snap-back, visible overshoot, settles ~1s
    const k = dragging ? 260 : 150, c = dragging ? 26 : 10.5;
    vx += ((tx - x) * k - vx * c) * dt;
    vy += ((ty - y) * k - vy * c) * dt;
    x += vx * dt; y += vy * dt;
    // wobble oscillator kicked on release, decays like jelly
    wobV += (-wob * 320 - wobV * 7.5) * dt;
    wob += wobV * dt;
    render();
    const busy = dragging || Math.hypot(vx, vy) > 3 ||
      Math.hypot(x - tx, y - ty) > 0.35 || Math.abs(wob) > 0.002;
    raf = busy ? requestAnimationFrame(step) : null;
    if (!raf) { x = tx; y = ty; wob = 0; render(); }
  };
  const kick = () => { if (!raf) { lastT = performance.now(); raf = requestAnimationFrame(step); } };
  let startX = 0, startY = 0, moved = 0;
  el.addEventListener("pointerdown", (e) => {
    dragging = true; moved = 0; dragDist = 0;
    startX = e.clientX; startY = e.clientY;
    try { el.setPointerCapture(e.pointerId); } catch (_) {} kick();
  });
  el.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    let dx = e.clientX - startX, dy = e.clientY - startY;
    const d = Math.hypot(dx, dy), cap = 240;
    if (d > cap) { dx *= cap / d; dy *= cap / d; }
    dragDist = Math.min(d, cap);
    dragAng = Math.atan2(dy, dx);
    moved = Math.max(moved, dragDist);
    // anchored: centre follows only part of the pull, body stretches rest
    tx = dx * 0.30; ty = dy * 0.30;
    if (dragDist > TEAR && !torn) {
      torn = true; clone.hidden = false; clone.classList.remove("leaving");
      $("stageCaption").textContent =
        "Pulled apart \u2014 that piece is the quarantine copy. Click the sentinel to merge it back.";
      wobV += 2.6;  // recoil snap when the piece tears off
    }
    kick();
  });
  const release = () => {
    if (!dragging) return;
    dragging = false;
    if (moved < 6 && torn) {           // click = merge back
      torn = false; clone.classList.add("leaving");
      setTimeout(() => { clone.hidden = true; }, 540);
      wobV -= 2.2;
      if (state) render();
    } else if (!reduced) {
      // elastic snap-back: wobble amplitude from how far it was stretched
      wobV -= Math.min(5.2, dragDist / 34);
    }
    tx = 0; ty = 0; dragDist = 0; kick();
  };
  el.addEventListener("pointerup", release);
  el.addEventListener("pointercancel", release);
  // Idle float when untouched and settled.
  let t0 = performance.now();
  const idle = (now) => {
    if (window.__pose.visible && !document.hidden && !dragging && !raf) {
      const t = (now - t0) / 1000;
      const fy = Math.sin(t * 1.25) * 10 + (window.__sag || 0);
      el.style.transform = `translateY(${fy}px) rotate(${Math.sin(t * 0.9) * 1.3}deg) scale(${1 + Math.abs(window.__sag || 0) * 0.0016},${1 - Math.abs(window.__sag || 0) * 0.0022})`;
      window.__pose.y = fy; window.__pose.x = 0;
      window.__pose.stretch = 0; window.__pose.sx = 1;
    }
    requestAnimationFrame(idle);
  };
  requestAnimationFrame(idle);
  new IntersectionObserver((es) => es.forEach((e) => {
    window.__pose.visible = e.isIntersecting;
  }), { rootMargin: "120px" }).observe(el);
})();

// Pupil + glint follow the pointer; the eye leans toward it.
let pupilRect = null, pupilQueued = false, pupilEvent = null;
addEventListener("scroll", () => { pupilRect = null; }, { passive: true });
addEventListener("resize", () => { pupilRect = null; });
document.addEventListener("pointermove", (e) => {
  pupilEvent = e;
  if (pupilQueued || !window.__pose.visible) return;
  pupilQueued = true;
  requestAnimationFrame(() => { pupilQueued = false; movePupil(pupilEvent); });
}, { passive: true });
function movePupil(e) {
  const pupil = $("eyePupil"); if (!pupil || !e) return;
  if (!pupilRect) pupilRect = $("sentinel").getBoundingClientRect();
  const r = pupilRect;
  const dx = (e.clientX - (r.left + r.width / 2)) / window.innerWidth;
  const dy = (e.clientY - (r.top + r.height / 2)) / window.innerHeight;
  const px = Math.max(-12, Math.min(12, dx * 30));
  const py = Math.max(-10, Math.min(10, dy * 26));
  pupil.style.transform = `translate(${px}px,${py}px)`;
  const glint = $("eyeGlint");
  if (glint) glint.style.transform = `translate(${px * 0.85}px,${py * 0.85}px)`;
}

// Custom cursor (dot + spring-trailing ring, grows on hoverables, "drag"
// label on the sentinel), subtle trail particles, hero spotlight glow.
// Fine pointers only; fully off for touch and reduced-motion.
(() => {
  const fine = matchMedia("(hover:hover) and (pointer:fine)").matches;
  const reduced = matchMedia("(prefers-reduced-motion:reduce)").matches;
  if (!fine || reduced) return;
  const dot = $("cursorDot"), ring = $("cursorRing"), label = $("cursorLabel");
  const hero = $("overview");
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
    const hr = hero.getBoundingClientRect();
    const inHero = my >= hr.top && my <= hr.bottom;
    hero.classList.toggle("pointer-in", inHero);
    if (inHero) {
      hero.style.setProperty("--hx", `${((mx - hr.left) / hr.width) * 100}%`);
      hero.style.setProperty("--hy", `${((my - hr.top) / hr.height) * 100}%`);
    }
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

// Magnetic buttons.
document.querySelectorAll(".magnetic").forEach((btn) => {
  btn.addEventListener("pointermove", (e) => {
    const r = btn.getBoundingClientRect();
    btn.style.transform =
      `translate(${(e.clientX - r.left - r.width / 2) * 0.22}px,` +
      `${(e.clientY - r.top - r.height / 2) * 0.34 - 2}px)`;
  });
  btn.addEventListener("pointerleave", () => { btn.style.transform = ""; });
});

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

// Gentle 3D tilt on spotlight cards (fine pointers only).
if (matchMedia("(hover:hover) and (pointer:fine)").matches &&
    !matchMedia("(prefers-reduced-motion:reduce)").matches) {
  document.querySelectorAll(".spot").forEach((card) => {
    card.addEventListener("pointermove", (e) => {
      const r = card.getBoundingClientRect();
      const rx = ((e.clientY - r.top) / r.height - 0.5) * -4;
      const ry = ((e.clientX - r.left) / r.width - 0.5) * 5;
      card.style.transform = `perspective(900px) rotateX(${rx}deg) rotateY(${ry}deg) translateY(-3px)`;
    });
    card.addEventListener("pointerleave", () => { card.style.transform = ""; });
  });
}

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
// footer state pill stays in sync.
let lastMode = document.body.dataset.state;
new MutationObserver(() => {
  const mode = document.body.dataset.state;
  $("footerState").textContent = "state: " + mode.toUpperCase();
  if (mode === lastMode) return;
  if (mode === "zero" && lastMode !== "zero") { confetti(); toast("Zero dangling records — certified.", "0"); }
  else if (mode === "waiting") toast("Takeover proven — waiting at the human gate.", "!");
  else if (mode === "dangling" && lastMode === "zero") toast("Fresh demo planted — one claimable address.", "↺");
  lastMode = mode;
}).observe(document.body, { attributes: true, attributeFilter: ["data-state"] });
$("footerState").textContent = "state: " + lastMode.toUpperCase();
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
  else if (k === "?") {
    const el = document.querySelector(".shortcuts");
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
  }
});

/* WebGL jelly sentinel: own SDF metaball shader (smooth-min union of the
   main blob, orbiting droplets and a pulled clone), glossy specular and
   fresnel rim, colour lerping with the live state. Falls back to the SVG
   body when WebGL is unavailable. Technique inspired by Jellico by
   Aryan Rana (7frames_aryan): https://github.com/7framesaryan/jellico */
(function jellyGL() {
  const canvas = $("jellyCanvas"), host = $("sentinel");
  if (!canvas || !host) return;
  const gl = canvas.getContext("webgl", { alpha: true, antialias: false, powerPreference: "high-performance", depth: false, stencil: false });
  if (!gl) return;
  const vs = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
  const fs = `
precision mediump float;
uniform vec2 uRes; uniform float uTime; uniform vec3 uCol; uniform vec3 uDeep;
uniform vec2 uDrag; uniform float uClone; uniform float uSquash;
float smin(float a,float b,float k){float h=clamp(.5+.5*(b-a)/k,0.,1.);return mix(b,a,h)-k*h*(1.-h);}
float blob(vec2 p,vec2 c,float r){return length(p-c)-r;}
void main(){
  vec2 uv=(gl_FragCoord.xy*2.-uRes)/min(uRes.x,uRes.y);
  float t=uTime;
  // uDrag = stretch vector (direction * amount): body stays anchored,
  // elongates along the pull axis, goo bulge reaches toward pointer
  float pull=length(uDrag);
  vec2 dir=pull>.001?uDrag/pull:vec2(1.,0.);
  vec2 c=vec2(uDrag.x*.16,.02+sin(t*1.6)*.018+uDrag.y*.16);
  vec2 q=uv-c;
  float along=dot(q,dir), across=dot(q,vec2(-dir.y,dir.x));
  along/=1.+uSquash; across/=1.-uSquash*.52;
  q=dir*along+vec2(-dir.y,dir.x)*across;
  float wob=sin(atan(q.y,q.x)*3.+t*2.2)*.012+sin(atan(q.y,q.x)*5.-t*3.1)*.007;
  float d=blob(q,vec2(0.),.54+wob);
  if(pull>.02){
    vec2 tip=c+dir*(.40+pull*.55);
    d=smin(d,blob(uv,tip,.20+pull*.10),.34);
    d=smin(d,blob(uv,mix(c,tip,.55),.13+pull*.05),.30);
  }
  // orbiting droplets merge into the body like metaballs
  for(int i=0;i<3;i++){
    float fi=float(i);
    float a=t*(.35+fi*.09)+fi*2.7;
    vec2 dc=c+vec2(cos(a)*(.72+.05*sin(t+fi)),sin(a)*.58+.04*cos(t*1.3+fi));
    d=smin(d,blob(uv,dc,.035+.015*sin(fi*3.+t*2.)),.07);
  }
  // pulled clone: goo strand stretches, then a second blob separates
  if(uClone>.01){
    vec2 cc=c+vec2(.95*uClone,-.62*uClone);
    d=smin(d,blob(uv,cc,.34*uClone),.42);
    d=smin(d,blob(uv,mix(c,cc,.55),.10*uClone),.30);
  }
  float aa=2.2/min(uRes.x,uRes.y);
  float alpha=smoothstep(aa,-aa,d);
  if(alpha<=0.){gl_FragColor=vec4(0.);return;}
  // fake normal from SDF gradient for glossy shading
  float e=.012;
  vec2 g=vec2(blob(q,vec2(e,0.),.62)-blob(q,vec2(-e,0.),.62),
              blob(q,vec2(0.,e),.62)-blob(q,vec2(0.,-e),.62));
  vec3 n=normalize(vec3(-q*1.15,.85));
  vec3 light=normalize(vec3(-.55,.75,.65));
  float diff=max(dot(n,light),0.);
  float spec=pow(max(dot(reflect(-light,n),vec3(0.,0.,1.)),0.),46.);
  float fres=pow(1.-max(n.z,0.),2.4);
  float belly=smoothstep(.55,-.45,uv.y-c.y);
  vec3 col=mix(uDeep,uCol,.35+.55*diff);
  col=mix(col,vec3(1.),belly*.28);
  col+=spec*.45+fres*.30;
  // soft ground shadow
  float sh=smoothstep(.75,.1,length((uv-vec2(c.x,-.78))*vec2(1.,3.2)))*.20*(1.-alpha);
  col=mix(vec3(.03,.09,.17),col,alpha);
  gl_FragColor=vec4(col,max(alpha,sh));
}`;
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
  ["uRes","uTime","uCol","uDeep","uDrag","uClone","uSquash"].forEach(
    (n) => { U[n] = gl.getUniformLocation(prog, n); });
  const PAL = {
    dangling: [[.84,.23,.29],[.55,.08,.16]],
    waiting:  [[.93,.55,.12],[.60,.34,.03]],
    zero:     [[.10,.72,.48],[.02,.40,.29]],
  };
  let col = PAL.dangling[0].slice(), deep = PAL.dangling[1].slice(), cloneAmt = 0;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let quality = 1;
  function resize() {
    const r = canvas.getBoundingClientRect(),
      dpr = Math.min(devicePixelRatio || 1, innerWidth < 760 ? 1 : 1.25) * quality;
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
    if (now - lastFrame < 15) return;   // cap ~60fps, skip duplicate ticks
    // adaptive quality: sustained slow frames shrink the render target
    const gap = now - lastFrame; lastFrame = now;
    if (gap > 34 && quality > .7) { quality = Math.max(.7, quality * .82); resize(); }
    else if (gap < 17.5 && quality < 1) { quality = Math.min(1, quality * 1.06); resize(); }
    const target = PAL[document.body.dataset.state] || PAL.dangling;
    for (let i = 0; i < 3; i++) {
      col[i] += (target[0][i] - col[i]) * .045;
      deep[i] += (target[1][i] - deep[i]) * .045;
    }
    const cloneEl = $("clone");
    cloneAmt += (((cloneEl && !cloneEl.hidden) ? 1 : 0) - cloneAmt) * .06;
    const pose = window.__pose, w = 330;
    gl.uniform2f(U.uRes, canvas.width, canvas.height);
    gl.uniform1f(U.uTime, reduced ? 0 : (now - t0) / 1000);
    gl.uniform3fv(U.uCol, col); gl.uniform3fv(U.uDeep, deep);
    const st = Math.max(-.3, Math.min(.42, pose.stretch || 0));
    gl.uniform2f(U.uDrag, Math.cos(pose.angle || 0) * st,
                 -Math.sin(pose.angle || 0) * st);
    gl.uniform1f(U.uClone, cloneAmt);
    gl.uniform1f(U.uSquash, st * .85);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  })(t0);
  // GSAP elastic morph on swap, when the library loaded.
  const swap = $("swapBtn");
  if (swap && window.gsap && !reduced) {
    swap.addEventListener("click", () => {
      gsap.fromTo(host, { scale: .92 }, { scale: 1, duration: .9, ease: "elastic.out(1,.45)", clearProps: "scale" });
      gsap.fromTo("#giantWord", { y: 14, opacity: .2 }, { y: 0, opacity: 1, duration: .55, ease: "power3.out", clearProps: "all" });
    });
  }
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
    comp.animate(
      [{ transform: "translateY(10px) scale(.82)" }, { transform: "translateY(0) scale(1)" }],
      { duration: reduced ? 1 : 620, easing: "cubic-bezier(.34,1.56,.64,1)" });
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

  // scroll velocity: squash jelly, sag nav, parallax scene words, progress
  const words = [...document.querySelectorAll(".scene-word")];
  let lastY = scrollY, vel = 0, ticking = false;
  const onScroll = () => {
    if (ticking) return; ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const y = scrollY, d = y - lastY; lastY = y;
      vel = vel * .72 + Math.max(-90, Math.min(90, d)) * .28;
      window.__sag = reduced ? 0 : Math.max(-26, Math.min(26, vel * .55));
      document.documentElement.style.setProperty("--vel", reduced ? 0 : Math.max(-14, Math.min(14, vel * .3)).toFixed(1));
      const max = document.documentElement.scrollHeight - innerHeight;
      $("scrollProgress").style.width = (max > 0 ? (y / max) * 100 : 0) + "%";
      if (!reduced) words.forEach((w) => {
        const r = w.parentElement.getBoundingClientRect();
        if (r.bottom < 0 || r.top > innerHeight) return;
        w.style.setProperty("--py", ((r.top - innerHeight / 2) * -.08).toFixed(1));
      });
      // companion squash follows velocity, springs back via CSS var decay
      comp.querySelector(".comp-blob").style.transform =
        `scale(${1 + Math.abs(vel) * .0016},${1 - Math.abs(vel) * .0022}) translateY(${vel * .12}px)`;
    });
  };
  addEventListener("scroll", onScroll, { passive: true });
  setInterval(() => { // velocity decay so squash/sag settle
    if (Math.abs(vel) < .4) { vel = 0; window.__sag = 0; return; }
    vel *= .82; window.__sag = Math.max(-26, Math.min(26, vel * .55));
    document.documentElement.style.setProperty("--vel", Math.max(-14, Math.min(14, vel * .3)).toFixed(1));
    comp.querySelector(".comp-blob").style.transform =
      `scale(${1 + Math.abs(vel) * .0016},${1 - Math.abs(vel) * .0022}) translateY(${vel * .12}px)`;
  }, 50);

  // smooth wheel (desktop fine pointers): lerp target, synced with rAF so
  // background/character move in the same beat as the page. Keys, touch,
  // scrollbar and anchors stay native.
  if (!reduced && matchMedia("(hover:hover) and (pointer:fine)").matches) {
    let target = null, current = 0, raf = null;
    const step = () => {
      current += (target - current) * .14;
      if (Math.abs(target - current) < .6) { current = target; }
      scrollTo({ top: current, behavior: "instant" });
      if (current !== target) raf = requestAnimationFrame(step);
      else { raf = null; target = null; }
    };
    addEventListener("wheel", (e) => {
      if (e.ctrlKey || e.shiftKey || e.defaultPrevented ||
          Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      const max = document.documentElement.scrollHeight - innerHeight;
      if (target === null) { target = current = scrollY; }
      const by = e.deltaY * (e.deltaMode === 1 ? 34 : e.deltaMode === 2 ? innerHeight * .9 : 1);
      target = Math.max(0, Math.min(max, target + by));
      if (!raf) raf = requestAnimationFrame(step);
    }, { passive: false });
    // native jumps (anchors/keys) cancel the lerp
    addEventListener("keydown", () => { target = null; });
    document.addEventListener("click", (e) => {
      if (e.target.closest('a[href^="#"]')) target = null;
    });
  }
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
    canvas.width = Math.min(420, Math.max(160, innerWidth >> 2));
    canvas.height = Math.min(300, Math.max(120, innerHeight >> 2));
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
    if (document.hidden || now - last < 33) return;  // ~30fps is plenty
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
