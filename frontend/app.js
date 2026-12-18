"use strict";
// Same-origin API: locally the demo server answers /api/*, and on AWS the
// CloudFront distribution routes /api/* to the HTTP API. No edits at deploy.
const API_BASE = "";
const $ = (id) => document.getElementById(id);
let state = null;
let displayedHero = null;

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
  } else {
    rows.push(["wait", "Claim drill — not run yet",
      "Re-create the bucket name in our own account and serve a marker page to prove claimability."]);
  }
  rows.push(["pass", "Nothing to lose",
    "The bucket is already gone; quarantining removes a pointer to nothing, and the exact original is saved for restore."]);
  return rows.map(([kind, title, detail], i) => `
    <div class="ev ${kind}" style="animation-delay:${i * 0.12}s">
      <span class="disc">${kind === "pass" ? "✓" : kind === "fail" ? "!" : "…"}</span>
      <div><strong>${title}</strong><small class="mono">${detail}</small></div>
    </div>`).join("");
}

function render() {
  const scan = state.scan;
  const finding = openFinding();
  const dangling = scan ? scan.dangling : 0;
  $("zoneLabel").textContent = state.zone_name || "Route 53 zone";
  $("modePill").textContent = state.mode === "aws" ? "LIVE AWS" : "LOCAL DEMO DATA";
  $("modePill").className = "pill " + (state.mode === "aws" ? "pill-green" : "pill-amber");

  const verdict = $("verdictCard");
  verdict.className = "verdict card rise " + (dangling > 0 ? "danger" : "safe");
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
    const hero = $("heroNumber");
    hero.classList.toggle("zero", dangling === 0);
    countTo(hero, dangling, 1000);
    displayedHero = dangling;
  }

  // pipeline
  const steps = { scan: !!scan, prove: !!finding || dangling === 0 && !!scan,
    drill: !!(finding && finding.drill) || state.quarantine.length > 0,
    gate: state.quarantine.length > 0, quarantine: state.quarantine.length > 0,
    rescan: !!scan && dangling === 0 && state.quarantine.length > 0 };
  document.querySelectorAll("#pipeline li").forEach((li) => {
    const done = steps[li.dataset.step];
    li.classList.toggle("done", !!done);
    li.classList.toggle("active", !done && li.dataset.step ===
      (!scan ? "scan" : finding && !finding.drill ? "drill" : finding ? "gate" : "rescan"));
  });

  // finding
  if (finding) {
    const r = finding.record;
    const target = (r.ResourceRecords || [{}])[0].Value || r.AliasTarget?.DNSName || "";
    $("findingBody").innerHTML = `
      <div class="record-line"><span class="record-name mono">${r.Name}</span>
        <span class="pill pill-red">Claimable now</span>
        <span class="pill">${r.Type}</span><span class="pill">TTL ${r.TTL ?? "alias"}</span></div>
      <div class="kv">
        <span>Points at</span><b class="mono">${target}</b>
        <span>Deleted bucket</span><b class="mono">${finding.bucket}</b>
        <span>First seen</span><b>${new Date(finding.first_seen).toLocaleString()}</b>
      </div>`;
    $("evidence").innerHTML = evidenceRows(finding);
    const proven = finding.drill && finding.drill.proven;
    $("stranger").hidden = !proven;
    if (proven) $("strangerUrl").textContent = `http://${r.Name.replace(/\.$/, "")}/`;
  } else {
    const dismissed = (state.findings || []).find((f) => f.status === "dismissed");
    $("findingBody").innerHTML = `<p class="sub">${dismissed
      ? `Dismissed with reason: “${dismissed.dismissal.reason}” — still audit-logged.`
      : "No open dangling records. The next scan is one click away, and the scheduled scan keeps watch."}</p>`;
    $("evidence").innerHTML = "";
    $("stranger").hidden = true;
  }

  // gate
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

  // quarantine
  $("quarantineBody").innerHTML = state.quarantine.length
    ? state.quarantine.map((q) => `
      <div class="record-line"><span class="record-name mono">${q.original_record.Name}</span>
        <span class="pill ${q.status === "quarantined" ? "pill-amber" : "pill-green"}">${q.status}</span></div>
      <div class="kv">
        <span>Exact original</span><b class="mono">${q.original_record.Type} · TTL ${q.original_record.TTL ?? "alias"} · ${(q.original_record.ResourceRecords || [{}])[0].Value || ""}</b>
        <span>Approved by</span><b>${q.approved_by_role} · ${new Date(q.approved_at).toLocaleString()}</b>
      </div>
      ${q.status === "quarantined"
        ? `<button class="btn btn-ghost" data-restore="${q.id}">Restore exact original</button>` : ""}`)
      .join("")
    : `<p class="sub">Nothing quarantined yet.</p>`;
  document.querySelectorAll("[data-restore]").forEach((btn) =>
    btn.addEventListener("click", () => act(async () => {
      await api("POST", `/api/quarantine/${btn.dataset.restore}/restore`,
        { approver_role: $("approverRole").value });
      await api("POST", "/api/scan");
    })));

  // certificate
  const certNum = $("certNumber");
  certNum.textContent = scan ? dangling : "–";
  certNum.classList.toggle("bad", dangling > 0);
  $("certMeta").textContent = scan
    ? `${scan.records_checked} records checked in ${scan.zone_name} · last scan ${new Date(scan.at).toLocaleString()} · ${state.mode === "aws" ? "live AWS" : "local demo data"}`
    : "Run a scan to issue the numbers.";

  // audit
  $("audit").innerHTML = [...state.audit].reverse().map((e) => `
    <li><time>${new Date(e.at).toLocaleTimeString()}</time>
      <span class="event">${e.event.replaceAll("_", " ")}</span>
      <span class="detail">${e.detail}</span></li>`).join("")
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

$("scanBtn").addEventListener("click", () => act(async () => {
  $("scanBtn").disabled = true;
  $("scanBtn").textContent = "Scanning…";
  try { await api("POST", "/api/scan"); }
  finally { $("scanBtn").disabled = false; $("scanBtn").textContent = "Run scan"; }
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

(async () => {
  await refresh();
  if (!state.scan) { await api("POST", "/api/scan"); await refresh(); }
})().catch((err) => { $("gateError").textContent = err.message; });
