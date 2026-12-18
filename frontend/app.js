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
    el.setPointerCapture(e.pointerId); kick();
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
$("marqueeTrack").innerHTML += $("marqueeTrack").innerHTML;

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
