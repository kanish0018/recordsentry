"use strict";
// Locally and behind CloudFront the API is same-origin. The current live
// console is served directly from S3, so that host calls the HTTP API.
const API_BASE = location.hostname.endsWith(".s3.ap-south-1.amazonaws.com")
  ? "https://q5xstjpixg.execute-api.ap-south-1.amazonaws.com" : "";
const $ = (id) => document.getElementById(id);
let state = null;

async function api(method, path, body) {
  const res = await fetch(API_BASE + path, {
    method,
    headers: { "Content-Type": "text/plain" },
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

/* Hero liquid-metal sentinel stage + evidence terminal: synced with the
   real console state. Coral DANGLING -> amber WAITING -> emerald ZERO. */
let previewing = false;
function syncSwitch(mode) {
  const btns = document.querySelectorAll("#stateSwitch button");
  btns.forEach((btn, i) => {
    const on = btn.dataset.preview === mode;
    btn.setAttribute("aria-checked", on ? "true" : "false");
    btn.tabIndex = on ? 0 : -1;
    if (on) $("switchThumb").style.transform = `translateX(calc(${i * 100}% + ${i * 4}px))`;
  });
}
function setGiant(word) {
  const giant = $("giantWord");
  if (giant.textContent === word) return;
  giant.textContent = word; giant.dataset.word = word;
  giant.classList.remove("pop"); void giant.offsetWidth;
  giant.classList.add("pop");
}

function renderGraph(scan, finding, dangling) {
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
    caption = "The stage mirrors the console state below, live.";
  }
  if (!previewing) {
    document.body.dataset.state = mode;
    setGiant(word);
    syncSwitch(mode);
  }
  $("stageChip").textContent = chip;
  $("stageCaption").textContent = caption;
  $("termState").textContent = word;
  const pullName = $("pullName");
  if (finding) pullName.textContent = finding.record.Name.replace(/\.$/, "");
  const addr = finding ? finding.record.Name.replace(/\.$/, "").split(".")[0]
    : dismissed ? dismissed.record.Name.replace(/\.$/, "").split(".")[0] : "demo";
  $("graphAddress").textContent = addr;
  $("graphBucket").textContent = mode === "zero" ? "quarantined" : "deleted bucket";
  $("termState").textContent = word;
  $("termScan").textContent = scan
    ? `scan ${scan.zone_name} · ${scan.records_checked} records · ${scan.duration_ms} ms`
    : "scan zone · waiting…";
  $("termProof").textContent = finding
    ? (finding.drill && finding.drill.proven
        ? `NoSuchBucket + HeadBucket 404 · claim drill proven in ${finding.drill.seconds}s`
        : "NoSuchBucket + HeadBucket 404 · claim drill pending")
    : mode === "zero" ? "original saved · record removed from live DNS" : "NoSuchBucket + HeadBucket 404";
  $("termCert").textContent = mode === "zero"
    ? "re-scan complete · certificate: 0 dangling"
    : mode === "waiting" ? "waiting at the human gate · nothing changed yet"
    : "certificate pending · address claimable now";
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
  renderGraph(scan, finding, dangling);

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

// State preview: premium segmented control. Picking a state previews the
// orb/chips/evidence in that state, then hands back to the live console.
const PREVIEW = {
  dangling: ["DANGLING", "Preview — a record points at a deleted bucket."],
  waiting: ["WAITING", "Preview — takeover proven, waiting at the human gate."],
  zero: ["ZERO", "Preview — quarantined, re-scanned, certified zero."],
};
let previewTimer = null;
function previewState(mode) {
  const [word, caption] = PREVIEW[mode];
  previewing = true;
  clearTimeout(previewTimer);
  document.body.dataset.state = mode;
  syncSwitch(mode);
  setGiant(word);
  $("stageCaption").textContent = caption;
  $("termState").textContent = word;
  $("graphBucket").textContent = mode === "zero" ? "quarantined" : "deleted bucket";
  $("termProof").textContent = mode === "dangling"
    ? "NoSuchBucket + HeadBucket 404 · claim drill pending"
    : "NoSuchBucket + HeadBucket 404 · claim drill proven";
  $("termCert").textContent = mode === "zero"
    ? "re-scan complete · certificate: 0 dangling"
    : mode === "waiting" ? "waiting at the human gate · nothing changed yet"
    : "certificate pending · address claimable now";
  const label = $("swapLabel");
  label.textContent = "◐ previewing — live returns in 8s";
  label.classList.add("previewing");
  if (navigator.vibrate) navigator.vibrate(8);
  const bar = $("previewProgress");
  if (bar) {
    bar.parentElement.classList.add("on");
    bar.animate([{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }],
      { duration: 8000, easing: "linear", fill: "forwards" });
  }
  previewTimer = setTimeout(() => {
    previewing = false;
    label.textContent = "● live";
    label.classList.remove("previewing");
    if (bar) bar.parentElement.classList.remove("on");
    if (state) render();
  }, 8000);
}
(() => {
  const btns = [...document.querySelectorAll("#stateSwitch button")];
  btns.forEach((btn, i) => {
    btn.addEventListener("click", () => previewState(btn.dataset.preview));
    btn.addEventListener("keydown", (e) => {
      let j = null;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") j = (i + 1) % btns.length;
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") j = (i + btns.length - 1) % btns.length;
      else if (e.key === "Home") j = 0;
      else if (e.key === "End") j = btns.length - 1;
      if (j === null) return;
      e.preventDefault();
      btns[j].focus();
      previewState(btns[j].dataset.preview);
    });
  });
})();

// Custom cursor (dot + spring-trailing ring, grows on hoverables).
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

// Tab badge swaps with the tab.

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
  if (previewing) { lastMode = mode; return; }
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

/* ---- Scroll experience: sections are scenes; scene colour washes the
   background gradient, cards stagger in, centre-lit steps/scenarios,
   architecture boxes light in sequence. No travelling character. ---- */
(() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const SCENES = {
    overview: [.84,.23,.29], how: [.28,.36,.78], proof: [.78,.45,.08],
    architecture: [.05,.48,.44], console: null, faq: [.48,.30,.72], cta: [.03,.55,.38],
  };
  window.__sceneCol = SCENES.overview;
  document.querySelectorAll(".steps,.scenario-grid,.bento,.arch,.faq").forEach((grid) =>
    [...grid.children].forEach((el, i) => {
      el.classList.add("reveal"); el.style.setProperty("--i", i % 6);
      revealObserver.observe(el);
    }));
  const sceneObs = new IntersectionObserver((entries) =>
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      document.body.dataset.scene = e.target.dataset.scene;
      const col = SCENES[e.target.dataset.scene];
      if (col) window.__sceneCol = col;
    }), { rootMargin: "-42% 0px -50% 0px" });
  document.querySelectorAll("[data-scene]").forEach((el) => sceneObs.observe(el));
  const centreObs = new IntersectionObserver((entries) =>
    entries.forEach((e) => {
      e.target.classList.toggle("lit", e.isIntersecting);
      e.target.classList.toggle("centred", e.isIntersecting);
    }), { rootMargin: "-38% 0px -38% 0px" });
  document.querySelectorAll(".step,.scenario").forEach((el) => centreObs.observe(el));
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
    canvas.width = Math.min(240, Math.max(120, innerWidth / 7 | 0));
    canvas.height = Math.min(170, Math.max(90, innerHeight / 7 | 0));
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
    if (document.hidden || now - last < 66) return;  // ~15fps: slow mesh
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

/* ---- liquid-metal sentinel orb: WebGL chrome sphere, cursor ripple,
   state-colour morph. Cheap fragment shader, DPR-capped, pauses offscreen.
   CSS radial fallback stays if WebGL is unavailable. ---- */
(() => {
  const canvas = $("orbCanvas"); if (!canvas) return;
  const gl = canvas.getContext("webgl", { alpha: true, antialias: true,
    depth: false, stencil: false, powerPreference: "low-power" });
  if (!gl) {
    canvas.style.background =
      "radial-gradient(circle at 32% 24%,#fff,#cfe8e8 34%,#7fb7ba 62%,#31565a 88%,transparent 72%)";
    canvas.style.borderRadius = "50%";
    return;
  }
  const vs = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
  const fs = `
precision mediump float;
uniform vec2 uRes; uniform float uTime; uniform vec3 uCol;
uniform vec2 uPtr; uniform float uRipple;
void main(){
  vec2 uv=(gl_FragCoord.xy*2.-uRes)/min(uRes.x,uRes.y);
  float t=uTime;
  float ang=atan(uv.y,uv.x);
  // morphing liquid silhouette: slow multi-lobe wobble, never a plain circle
  float morph=1.+.014*sin(ang*3.+t*.9)+.010*sin(ang*5.-t*1.25)+.006*sin(ang*8.+t*1.7);
  // cursor ripple dents the surface near the pointer
  float pd=length(uv-uPtr);
  float ripple=sin(pd*22.-t*7.)*exp(-pd*3.2)*uRipple;
  float r=length(uv)*morph+ripple*.035;
  float R=.63;
  float alpha=smoothstep(R,R-.012,r);
  if(alpha<=0.){ gl_FragColor=vec4(0.); return; }
  float z=sqrt(max(0.,1.-pow(r/R,2.)));
  vec3 n=normalize(vec3(uv/(R*morph),z));
  // ripple tilts the normal so light dances across the metal
  n=normalize(n+vec3(normalize(uv-uPtr+1e-4)*ripple*.55,0.));
  vec3 view=vec3(0.,0.,1.);
  vec3 light=normalize(vec3(-.55,.75,.85));
  float diff=max(dot(n,light),0.);
  vec3 hv=normalize(light+view);
  float spec=pow(max(dot(n,hv),0.),90.);
  float spec2=pow(max(dot(n,normalize(vec3(.65,-.35,.7))),0.),36.);
  float fres=pow(1.-max(dot(n,view),0.),2.6);
  // chrome environment: layered horizon bands reflected in the metal,
  // a teal window reflection, and fine anisotropic brushing
  vec3 refl=reflect(-view,n);
  float band=.5+.5*sin(refl.y*7.+refl.x*2.2+t*.35);
  float band2=.5+.5*sin(refl.y*17.-1.4+refl.x*3.);
  float band3=.5+.5*sin(refl.y*34.+refl.x*9.-t*.22);
  vec3 chrome=mix(vec3(.035,.07,.08),vec3(.97,.995,.995),pow(band,1.9));
  chrome=mix(chrome,vec3(.50,.78,.80),band2*.30);
  chrome+=vec3(.10,.16,.16)*pow(band3,6.)*.55;
  float window=exp(-pow((refl.x+.42)*3.4,2.))*exp(-pow((refl.y-.30)*2.6,2.));
  chrome=mix(chrome,vec3(.62,.96,.95),window*.42);
  float brush=sin(ang*90.+r*46.)*.012*(1.-fres);
  // state colour lives in the depths and the rim, chrome stays on top
  vec3 col=mix(chrome,uCol,.12+.22*(1.-z));
  col+=brush;
  // iridescent rim: state colour shifting toward teal at grazing angles
  vec3 rim=mix(uCol*1.14,vec3(.35,.92,.88),pow(fres,1.6)*.45);
  col=mix(col,rim,fres*.52);
  col+=diff*.16+spec*1.2+spec2*.32*vec3(.75,.95,.95);
  col+=vec3(1.)*pow(max(dot(n,normalize(vec3(-.25,.9,.6))),0.),180.)*1.0;
  col+=vec3(.85,1.,1.)*pow(max(dot(n,normalize(vec3(.72,.48,.62))),0.),220.)*.55;
  // inner glow core with a slow rotating depth ring, breathing
  float core=exp(-r*r*5.5)*(.17+.05*sin(t*1.6));
  float depthRing=exp(-pow((r-.34-.03*sin(ang*2.+t*.8))*14.,2.))*.10;
  col+=uCol*(core+depthRing);
  // caustic shimmer low on the sphere, like light through liquid
  float caustic=pow(.5+.5*sin(uv.x*16.+sin(uv.y*13.+t*1.3)*2.2-t*1.1),7.)
    *smoothstep(.15,-.55,uv.y)*.16;
  col+=mix(uCol,vec3(.75,1.,.98),.5)*caustic;
  gl_FragColor=vec4(col,alpha);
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
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "p");
  gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = {};
  ["uRes","uTime","uCol","uPtr","uRipple"].forEach((n) => { U[n] = gl.getUniformLocation(prog, n); });
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  function resize() {
    const size = Math.min(300, Math.max(240, canvas.clientWidth * Math.min(devicePixelRatio || 1, 1.5)));
    canvas.width = size; canvas.height = size;
    gl.viewport(0, 0, size, size);
  }
  resize(); addEventListener("resize", resize);
  const STATE_COL = { dangling: [.90,.25,.32], waiting: [.95,.62,.14], zero: [.12,.78,.52] };
  let col = [...STATE_COL[document.body.dataset.state] || STATE_COL.dangling];
  let ptr = [0, 0], ptrT = [0, 0], ripple = 0, rippleT = 0, visible = true;
  const scene = $("orbScene");
  scene.addEventListener("pointermove", (e) => {
    const rect = canvas.getBoundingClientRect();
    ptrT = [((e.clientX - rect.left) / rect.width) * 2 - 1,
            1 - ((e.clientY - rect.top) / rect.height) * 2];
    rippleT = 1;
  }, { passive: true });
  scene.addEventListener("pointerleave", () => { rippleT = 0; });
  new IntersectionObserver((es) => es.forEach((e) => { visible = e.isIntersecting; }),
    { threshold: .05 }).observe(scene);
  const t0 = performance.now();
  let lastFrame = 0;
  (function frame(now) {
    if (!reduced) requestAnimationFrame(frame);
    if (document.hidden || !visible || now - lastFrame < 40) return; // ~30fps cap
    lastFrame = now;
    const target = STATE_COL[document.body.dataset.state] || col;
    for (let i = 0; i < 3; i++) col[i] += (target[i] - col[i]) * .055;
    ptr[0] += (ptrT[0] - ptr[0]) * .12; ptr[1] += (ptrT[1] - ptr[1]) * .12;
    ripple += (rippleT - ripple) * .06;
    gl.uniform2f(U.uRes, canvas.width, canvas.height);
    gl.uniform1f(U.uTime, reduced ? 2.2 : (now - t0) / 1000);
    gl.uniform3fv(U.uCol, col);
    gl.uniform2f(U.uPtr, ptr[0], ptr[1]);
    gl.uniform1f(U.uRipple, reduced ? 0 : ripple);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  })(t0);
})();
