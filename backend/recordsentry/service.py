"""The RecordSentry workflow: scan, prove, drill, gate, quarantine, re-scan.

Safety rules enforced here, not in the UI:

- A record is only "dangling" when both confirmations agree the bucket is
  missing (HTTP NoSuchBucket *and* HeadBucket 404).
- The claim drill only runs on a finding already proven dangling, and only
  creates the bucket in our own account with a clearly labelled marker page.
- Quarantine requires an explicit approval (approver role + decision). The
  exact original record is saved *before* anything is deleted, and restore
  replays that saved copy unchanged.
- Dismissing a finding requires a written reason and is audit-logged.
"""

from __future__ import annotations

import hashlib
import time
from datetime import datetime, timezone

from .targets import candidate_targets

MARKER_HTML = """<!doctype html>
<html><head><title>Claim drill</title></head>
<body style="font-family:system-ui;background:#160b0e;color:#ffd7dc;
display:grid;place-items:center;height:100vh;margin:0">
<main style="text-align:center;max-width:34rem;padding:2rem">
<h1>This address was claimable.</h1>
<p>The bucket behind this trusted address was deleted, so this page was
served from a bucket re-created during a RecordSentry claim drill.
If we can claim it, anyone can.</p>
</main></body></html>
"""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _finding_id(zone_id: str, record: dict) -> str:
    raw = f"{zone_id}|{record['Name']}|{record['Type']}"
    return hashlib.sha256(raw.encode()).hexdigest()[:12]


class RecordSentryService:
    def __init__(self, zone, buckets, prober, store, mode: str = "aws", notify=None):
        self.zone = zone
        self.buckets = buckets
        self.prober = prober
        self.store = store
        self.mode = mode
        self.notify = notify or (lambda subject, message: None)
        self._seq = len(store.list_audit())

    # -- audit -------------------------------------------------------------
    def _audit(self, event: str, detail: str) -> dict:
        self._seq += 1
        entry = {"seq": self._seq, "at": _now(), "event": event, "detail": detail}
        self.store.append_audit(entry)
        return entry

    # -- scan --------------------------------------------------------------
    def scan(self) -> dict:
        started = time.monotonic()
        records = self.zone.list_records()
        findings = []
        candidates = 0
        for record in records:
            for target in candidate_targets(record):
                candidates += 1
                evidence = self.prober.probe(target)
                if not evidence.bucket_missing:
                    continue
                finding_id = _finding_id(self.zone.zone_id, record)
                previous = self.store.get_finding(finding_id) or {}
                finding = {
                    "id": finding_id,
                    "zone_id": self.zone.zone_id,
                    "zone_name": getattr(self.zone, "zone_name", ""),
                    "record": record,
                    "bucket": target.bucket,
                    "region": target.region,
                    "endpoint": target.endpoint_host,
                    "evidence": evidence.to_dict(),
                    "status": previous.get("status", "open")
                    if previous.get("status") in ("dismissed", "drill_proven")
                    else "open",
                    "drill": previous.get("drill"),
                    "first_seen": previous.get("first_seen", _now()),
                    "last_seen": _now(),
                }
                self.store.put_finding(finding)
                findings.append(finding)
        # Findings whose record is gone (quarantined) stop being open.
        live_ids = {f["id"] for f in findings}
        for stored in self.store.list_findings():
            if stored["id"] not in live_ids and stored["status"] in ("open", "drill_proven"):
                stored["status"] = "resolved"
                self.store.put_finding(stored)
        summary = {
            "at": _now(),
            "mode": self.mode,
            "zone_id": self.zone.zone_id,
            "zone_name": getattr(self.zone, "zone_name", ""),
            "records_checked": len(records),
            "s3_candidates": candidates,
            "dangling": len([f for f in findings if f["status"] != "dismissed"]),
            "duration_ms": round((time.monotonic() - started) * 1000),
        }
        self.store.put_scan(summary)
        self._audit(
            "scan",
            f"Checked {summary['records_checked']} records, "
            f"{candidates} point at S3 websites, {summary['dangling']} dangling.",
        )
        return {"summary": summary, "findings": findings}

    # -- claim drill ---------------------------------------------------------
    def claim_drill(self, finding_id: str) -> dict:
        finding = self._require_finding(finding_id)
        if finding["status"] not in ("open", "drill_proven"):
            raise ValueError(f"finding is {finding['status']}, drill not allowed")
        started = time.monotonic()
        bucket = finding["bucket"]
        try:
            self.buckets.create_with_marker(bucket, MARKER_HTML, region=finding["region"])
        except TypeError:
            self.buckets.create_with_marker(bucket, MARKER_HTML)
        marker = self.buckets.fetch_marker(bucket)
        proven = bool(marker and "claimable" in marker)
        drill = {
            "at": _now(),
            "bucket": bucket,
            "proven": proven,
            "seconds": round(time.monotonic() - started, 2),
            "marker_served": proven,
        }
        finding["drill"] = drill
        if proven:
            finding["status"] = "drill_proven"
        self.store.put_finding(finding)
        self._audit(
            "claim_drill",
            f"Re-created bucket {bucket} and served the marker page in "
            f"{drill['seconds']}s. Takeover proven: {proven}.",
        )
        return drill

    # -- human gate ----------------------------------------------------------
    def dismiss(self, finding_id: str, approver_role: str, reason: str) -> dict:
        if not reason.strip():
            raise ValueError("dismissing a finding requires a written reason")
        finding = self._require_finding(finding_id)
        finding["status"] = "dismissed"
        finding["dismissal"] = {
            "by_role": approver_role, "reason": reason.strip(), "at": _now(),
        }
        self.store.put_finding(finding)
        self._audit("dismissed", f"{finding['record']['Name']} dismissed by "
                                 f"{approver_role}: {reason.strip()}")
        return finding

    def approve_and_quarantine(self, finding_id: str, approver_role: str) -> dict:
        finding = self._require_finding(finding_id)
        if finding["status"] not in ("open", "drill_proven"):
            raise ValueError(f"finding is {finding['status']}, cannot quarantine")
        record = finding["record"]
        quarantine = {
            "id": finding_id,
            "zone_id": self.zone.zone_id,
            "original_record": record,
            "bucket": finding["bucket"],
            "approved_by_role": approver_role,
            "approved_at": _now(),
            "status": "quarantined",
        }
        # Save the exact original first; only then touch DNS.
        self.store.put_quarantine(quarantine)
        self.zone.delete_record(record)
        # Remove the drill bucket too, so the name is released again and the
        # re-scan measures DNS, not our own marker bucket.
        if self.buckets.exists(finding["bucket"]):
            self.buckets.delete(finding["bucket"])
        finding["status"] = "quarantined"
        self.store.put_finding(finding)
        self._audit(
            "quarantine",
            f"Approved by {approver_role}. Removed {record['Name']} "
            f"({record['Type']}); exact original saved for one-click restore.",
        )
        self.notify(
            "RecordSentry: dangling record quarantined",
            f"{record['Name']} pointed at deleted bucket {finding['bucket']} "
            f"and was quarantined after approval by {approver_role}.",
        )
        rescan = self.scan()
        return {"quarantine": quarantine, "rescan": rescan["summary"]}

    def restore(self, quarantine_id: str, approver_role: str) -> dict:
        quarantine = self.store.get_quarantine(quarantine_id)
        if not quarantine:
            raise ValueError("unknown quarantine id")
        if quarantine["status"] != "quarantined":
            raise ValueError(f"quarantine is {quarantine['status']}, cannot restore")
        self.zone.upsert_record(quarantine["original_record"])
        quarantine["status"] = "restored"
        quarantine["restored_at"] = _now()
        quarantine["restored_by_role"] = approver_role
        self.store.put_quarantine(quarantine)
        finding = self.store.get_finding(quarantine_id)
        if finding:
            finding["status"] = "open"
            self.store.put_finding(finding)
        self._audit(
            "restore",
            f"Restored {quarantine['original_record']['Name']} exactly as saved, "
            f"requested by {approver_role}.",
        )
        return quarantine

    # -- demo reset ------------------------------------------------------------
    def reset_demo(self, approver_role: str) -> dict:
        """Return every finding to open so the next person gets the full flow.

        Covers all three ways a run can end: quarantined (the exact original
        record is restored), dismissed (the dismissal is cleared, the audit
        row stays), and drill-proven (our marker bucket is deleted so the
        name dangles again). Only a bucket this service created in a drill
        is ever deleted here.
        """
        reset_names = []
        for finding in self.store.list_findings():
            quarantine = self.store.get_quarantine(finding["id"])
            if quarantine and quarantine["status"] == "quarantined":
                self.zone.upsert_record(quarantine["original_record"])
                quarantine["status"] = "restored"
                quarantine["restored_at"] = _now()
                quarantine["restored_by_role"] = approver_role
                self.store.put_quarantine(quarantine)
            if finding.get("drill") and finding["drill"].get("proven") \
                    and self.buckets.exists(finding["bucket"]):
                self.buckets.delete(finding["bucket"])
            finding["status"] = "open"
            finding["drill"] = None
            finding.pop("dismissal", None)
            self.store.put_finding(finding)
            reset_names.append(finding["record"]["Name"])
        self._audit(
            "reset",
            f"Demo reset by {approver_role}: {len(reset_names)} finding(s) "
            f"returned to open ({', '.join(reset_names) or 'none'}).",
        )
        result = self.scan()
        return {"reset": reset_names, "summary": result["summary"],
                "findings": result["findings"]}

    # -- views ---------------------------------------------------------------
    def state(self) -> dict:
        return {
            "mode": self.mode,
            "zone_name": getattr(self.zone, "zone_name", ""),
            "scan": self.store.get_scan(),
            "findings": sorted(
                self.store.list_findings(), key=lambda f: f["record"]["Name"]
            ),
            "quarantine": self.store.list_quarantine(),
            "audit": self.store.list_audit(),
        }

    def certificate(self) -> dict:
        scan = self.store.get_scan() or self.scan()["summary"]
        return {
            "issued_at": _now(),
            "zone_name": scan.get("zone_name", ""),
            "records_checked": scan.get("records_checked"),
            "s3_candidates": scan.get("s3_candidates"),
            "dangling_after_fix": scan.get("dangling"),
            "last_scan_at": scan.get("at"),
            "mode": self.mode,
        }

    def _require_finding(self, finding_id: str) -> dict:
        finding = self.store.get_finding(finding_id)
        if not finding:
            raise ValueError("unknown finding id; run a scan first")
        return finding
