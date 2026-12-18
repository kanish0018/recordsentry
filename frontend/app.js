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
  const flip = () => { root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark"; };
  // Fade and sweep: a dark gradient crosses while the theme flips midway.
  const sweep = $("themeSweep");
  if (!sweep || matchMedia("(prefers-reduced-motion:reduce)").matches) { flip(); return; }
  sweep.classList.remove("on"); void sweep.offsetWidth;
  sweep.classList.add("on");
  setTimeout(flip, 240);
  setTimeout(() => sweep.classList.remove("on"), 640);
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

// Drag/pull the sentinel: spring physics (mass/tension/friction model),
// squash-and-stretch while pulling; a hard pull tears off the quarantine
// clone, clicking the sentinel merges it back.
(() => {
  const el = $("sentinel"), clone = $("clone");
  let x = 0, y = 0, vx = 0, vy = 0, tx = 0, ty = 0, dragging = false, raf = null, torn = false;
  const spring = () => {
    const k = dragging ? 0.32 : 0.055, damp = dragging ? 0.72 : 0.86;
    vx = (vx + (tx - x) * k) * damp; vy = (vy + (ty - y) * k) * damp;
    x += vx; y += vy;
    const stretch = Math.min(0.34, Math.hypot(x, y) / 520);
    const ang = Math.atan2(y, x);
    el.style.transform =
      `translate(${x}px,${y}px) rotate(${x * 0.045}deg) ` +
      `scale(${1 + stretch * Math.abs(Math.cos(ang))},${1 + stretch * Math.abs(Math.sin(ang))})`;
    if (!dragging && Math.hypot(x, y) > 118 && !torn) {
      torn = true; clone.hidden = false; clone.classList.remove("leaving");
      $("stageCaption").textContent =
        "Pulled apart — that piece is the quarantine copy. Click the sentinel to merge it back.";
    }
    if (dragging || Math.hypot(vx, vy) > 0.08 || Math.hypot(x - tx, y - ty) > 0.4) {
      raf = requestAnimationFrame(spring);
    } else { raf = null; }
  };
  const kick = () => { if (!raf) raf = requestAnimationFrame(spring); };
  let startX = 0, startY = 0, moved = 0;
  el.addEventListener("pointerdown", (e) => {
    dragging = true; moved = 0; startX = e.clientX - tx; startY = e.clientY - ty;
    try { el.setPointerCapture(e.pointerId); } catch (_) {} kick();
  });
  el.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    tx = Math.max(-190, Math.min(190, e.clientX - startX));
    ty = Math.max(-130, Math.min(130, e.clientY - startY));
    moved = Math.max(moved, Math.hypot(tx, ty)); kick();
  });
  const release = () => {
    if (!dragging) return;
    dragging = false;
    if (moved < 6 && torn) {           // click = merge back
      torn = false; clone.classList.add("leaving");
      setTimeout(() => { clone.hidden = true; }, 540);
      if (state) render();
    }
    tx = 0; ty = 0; kick();
  };
  el.addEventListener("pointerup", release);
  el.addEventListener("pointercancel", release);
  // Idle float via the same spring when untouched.
  let t0 = performance.now();
  const idle = (now) => {
    if (!dragging && Math.hypot(x, y) < 2) {
      const t = (now - t0) / 1000;
      el.style.transform = `translateY(${Math.sin(t * 1.25) * 11}px) rotate(${Math.sin(t * 0.9) * 1.4}deg)`;
    }
    requestAnimationFrame(idle);
  };
  requestAnimationFrame(idle);
})();

// Pupil + glint follow the pointer; the eye leans toward it.
document.addEventListener("pointermove", (e) => {
  const pupil = $("eyePupil"); if (!pupil) return;
  const r = $("sentinel").getBoundingClientRect();
  const dx = (e.clientX - (r.left + r.width / 2)) / window.innerWidth;
  const dy = (e.clientY - (r.top + r.height / 2)) / window.innerHeight;
  const px = Math.max(-12, Math.min(12, dx * 30));
  const py = Math.max(-10, Math.min(10, dy * 26));
  pupil.style.transform = `translate(${px}px,${py}px)`;
  const glint = $("eyeGlint");
  if (glint) glint.style.transform = `translate(${px * 0.85}px,${py * 0.85}px)`;
});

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
  let lastTrail = 0;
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
    if (e.timeStamp - lastTrail > 90) {
      lastTrail = e.timeStamp;
      const p = document.createElement("span");
      p.className = "cursor-trail";
      const size = 4 + Math.random() * 5;
      p.style.cssText = `left:${mx}px;top:${my}px;width:${size}px;height:${size}px`;
      document.body.appendChild(p);
      setTimeout(() => p.remove(), 780);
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
  setInterval(() => { if (!document.hidden) { idx = (idx + 1) % cards.length; layout(); } }, 5200);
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
  const colors = ["#10b981", "#6ee7b7", "#f59e0b", "#f43f5e", "#16130f"];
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

/* ---- page-transition choreographies (own implementations) ----
   Logo cover intro, colour-stack/clip wipe on section navigation,
   diagonal clip + blur titles, bending staggered entrances, console
   panels choreographed on state change. All under ~700ms, reduced-
   motion safe, and never blocking the console flow. */
(() => {
  const reduced = matchMedia("(prefers-reduced-motion:reduce)").matches;

  // Diagonal clip + blur titles; stagger reveal pieces per section.
  document.querySelectorAll(".section-title").forEach((t) => t.classList.add("choreo-title"));
  // Observe the parent section: a fully clipped title never intersects.
  const titleObserver = new IntersectionObserver((entries) =>
    entries.forEach((e) => {
      if (e.isIntersecting)
        e.target.querySelectorAll(".choreo-title").forEach((t) => t.classList.add("in"));
    }), { rootMargin: "0px 0px -18% 0px" });
  document.querySelectorAll("section").forEach((s) => titleObserver.observe(s));
  document.querySelectorAll("section, .hero, footer").forEach((sec) => {
    sec.querySelectorAll(".reveal").forEach((el, i) =>
      el.style.setProperty("--d", `${Math.min(i, 7) * 0.07}s`));
  });

  // Logo cover intro: logo/blob animate, cover clip-rises to reveal the
  // hero bending in. Click, tap or any key skips it.
  const cover = $("logoCover");
  const finishIntro = () => {
    if (!cover || cover.dataset.done) return;
    cover.dataset.done = "1";
    cover.classList.add("leaving");
    document.body.classList.remove("cover-lock");
    document.body.classList.add("hero-in");
    setTimeout(() => cover.remove(), 700);
  };
  if (!cover || reduced) {
    if (cover) cover.remove();
    document.body.classList.add("hero-in");
  } else {
    document.body.classList.add("cover-lock");
    const introTimer = setTimeout(finishIntro, 1150);
    const skip = () => { clearTimeout(introTimer); finishIntro(); };
    cover.addEventListener("click", skip);
    cover.addEventListener("keydown", skip);
    document.addEventListener("keydown", function onKey() {
      document.removeEventListener("keydown", onKey); skip();
    });
  }

  // Section navigation: colour stack sweeps up (state colour, navy, pale),
  // the page jumps under cover, then the stack clips away while the new
  // section's title un-blurs diagonally and its cards bend in staggered.
  const wipe = $("pageWipe"), wipeLabel = $("wipeLabel");
  let wiping = false;
  const LABELS = { overview: "Overview", how: "How it works", proof: "Proof",
    architecture: "Architecture", console: "Live console", faq: "Questions" };
  document.querySelectorAll('a[href^="#"]').forEach((link) => {
    link.addEventListener("click", (event) => {
      const id = link.getAttribute("href").slice(1);
      const target = $(id);
      if (!target || reduced || wiping) return;   // native smooth scroll
      const rect = target.getBoundingClientRect();
      if (rect.top > -80 && rect.top < innerHeight * 0.5) return; // already there
      event.preventDefault();
      wiping = true;
      wipeLabel.textContent = LABELS[id] || id;
      wipe.classList.remove("out"); wipe.classList.add("on");
      requestAnimationFrame(() => requestAnimationFrame(() => wipe.classList.add("in")));
      setTimeout(() => {
        target.scrollIntoView({ behavior: "instant", block: "start" });
        history.replaceState(null, "", `#${id}`);
        target.classList.add("section-enter");
        target.querySelectorAll(".reveal").forEach((el) => el.classList.add("in"));
        if (id === "overview") {
          document.body.classList.remove("hero-in"); void document.body.offsetWidth;
          document.body.classList.add("hero-in");
        }
        wipe.classList.remove("in"); wipe.classList.add("out");
        setTimeout(() => {
          wipe.classList.remove("on", "out");
          target.classList.remove("section-enter");
          wiping = false;
        }, 560);
      }, 470);
    });
  });

  // Console choreography: on every live state change (scan, drill, gate,
  // zero) the panels bend in one after another.
  if (!reduced) {
    const panels = ["verdictCard", "findingCard", "gateCard", "quarantineCard", "certCard"]
      .map((id) => $(id)).filter(Boolean);
    let first = true;
    new MutationObserver(() => {
      if (first) { first = false; return; }
      panels.forEach((panel, i) => {
        panel.classList.remove("choreo-pop"); void panel.offsetWidth;
        panel.style.animationDelay = `${i * 0.07}s`;
        panel.classList.add("choreo-pop");
      });
    }).observe(document.body, { attributes: true, attributeFilter: ["data-state"] });
  }
})();
