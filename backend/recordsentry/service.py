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
- Bucket names are never reused by the demo. A deleted S3 bucket name can
  take hours (AWS guidance: up to 48-72h) before it can be re-created, so
  the demo plants a record pointing at a bucket name that has never
  existed, and every reset after a drill/quarantine retires the used name
  and activates the next fresh one (demo, demo2, demo3, ...). If a drill
  still hits a releasing name, it retries briefly and then reports a plain
  retry message instead of a raw error.
"""

from __future__ import annotations

import copy
import hashlib
import re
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


# CreateBucket failures that mean "this name was deleted recently and is
# still being released" rather than a real error in the drill.
NAME_RELEASING_CODES = {"OperationAborted", "BucketAlreadyExists"}
NAME_RELEASING_MESSAGE = (
    "Bucket name still releasing — retry in a few minutes, "
    "or reset the demo to use a fresh name."
)


def _error_code(error: Exception) -> str:
    response = getattr(error, "response", None) or {}
    code = (response.get("Error") or {}).get("Code")
    return code or getattr(error, "code", "") or error.__class__.__name__


class RecordSentryService:
    # Brief backoff between drill attempts on a releasing bucket name;
    # total wait stays well inside the API timeout.
    drill_retry_delays = (1, 3)

    def __init__(self, zone, buckets, prober, store, mode: str = "aws",
                 notify=None, sleep=None):
        self.zone = zone
        self.buckets = buckets
        self.prober = prober
        self.store = store
        self.mode = mode
        self.notify = notify or (lambda subject, message: None)
        self._sleep = sleep or time.sleep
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
        for attempt in range(len(self.drill_retry_delays) + 1):
            try:
                try:
                    self.buckets.create_with_marker(
                        bucket, MARKER_HTML, region=finding["region"])
                except TypeError:
                    self.buckets.create_with_marker(bucket, MARKER_HTML)
                break
            except Exception as error:
                if _error_code(error) not in NAME_RELEASING_CODES:
                    raise
                if attempt < len(self.drill_retry_delays):
                    self._sleep(self.drill_retry_delays[attempt])
                    continue
                # Deleted-name release can take hours; never surface the
                # raw AWS error. The finding stays open for a later retry
                # or a demo reset onto a fresh name.
                drill = {
                    "at": _now(),
                    "bucket": bucket,
                    "proven": False,
                    "marker_served": False,
                    "status": "name_releasing",
                    "message": NAME_RELEASING_MESSAGE,
                    "seconds": round(time.monotonic() - started, 2),
                }
                finding["drill"] = drill
                finding["status"] = "open"
                self.store.put_finding(finding)
                self._audit(
                    "claim_drill",
                    f"Bucket name {bucket} is still releasing after a "
                    f"recent deletion; drill not proven yet. "
                    f"{NAME_RELEASING_MESSAGE}",
                )
                return drill
        marker = self.buckets.fetch_marker(bucket)
        proven = bool(marker and "claimable" in marker)
        drill = {
            "at": _now(),
            "bucket": bucket,
            "proven": proven,
            "status": "proven" if proven else "not_proven",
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
    def _next_demo_record(self, finding: dict) -> dict | None:
        """Next never-used demo record (demo -> demo2 -> demo3 ...), or None
        when the finding is not a demo record we may rotate."""
        name = finding["record"]["Name"].rstrip(".")
        label, _, suffix = name.partition(".")
        match = re.fullmatch(r"demo(\d*)", label)
        if not match or not suffix:
            return None
        used = {int(match.group(1) or 1)}
        names = [r["Name"] for r in self.zone.list_records()]
        names += [f["record"]["Name"] for f in self.store.list_findings()]
        for other in names:
            other_label = other.rstrip(".").partition(".")[0]
            other_match = re.fullmatch(r"demo(\d*)", other_label)
            if other_match:
                used.add(int(other_match.group(1) or 1))
        fresh_label = f"demo{max(used) + 1}"
        record = copy.deepcopy(finding["record"])
        record["Name"] = f"{fresh_label}.{suffix}."
        old_bucket = finding["bucket"]
        new_bucket = f"{fresh_label}.{suffix}"
        for entry in record.get("ResourceRecords", []):
            entry["Value"] = entry["Value"].replace(old_bucket, new_bucket, 1)
        return record

    def reset_demo(self, approver_role: str) -> dict:
        """Give the next person the full flow on a fresh bucket name.

        A bucket name that a drill created and quarantine/reset deleted can
        stay un-recreatable for hours, so a used demo name is never reused:
        the used record is retired (its finding, quarantine entry, and audit
        rows stay as the trail) and the next unused demo record — pointing
        at a bucket name that has never existed — is activated instead.
        A finding that was only dismissed (bucket never created) simply
        reopens on the same name. Only a bucket this service created in a
        drill is ever deleted here.
        """
        reset_names, retired_names = [], []
        fresh_planted = False
        for finding in self.store.list_findings():
            if finding["status"] == "retired":
                continue
            quarantine = self.store.get_quarantine(finding["id"])
            quarantined = bool(quarantine
                               and quarantine["status"] == "quarantined")
            drill = finding.get("drill") or {}
            name_used = quarantined or drill.get("proven") \
                or drill.get("status") == "name_releasing"
            fresh_record = self._next_demo_record(finding) if name_used else None
            if fresh_record is None:
                # Same-name reopen: safe only because this bucket name was
                # never created (or this is not a rotatable demo record).
                if quarantined:
                    self.zone.upsert_record(quarantine["original_record"])
                    quarantine["status"] = "restored"
                    quarantine["restored_at"] = _now()
                    quarantine["restored_by_role"] = approver_role
                    self.store.put_quarantine(quarantine)
                if drill.get("proven") and self.buckets.exists(finding["bucket"]):
                    self.buckets.delete(finding["bucket"])
                finding["status"] = "open"
                finding["drill"] = None
                finding.pop("dismissal", None)
                self.store.put_finding(finding)
                reset_names.append(finding["record"]["Name"])
                continue
            # Retire the used name; activate the fresh one. One reset
            # plants at most one fresh demo record, however many used
            # findings are on file, so the next person always sees
            # exactly one dangling demo address.
            if drill.get("proven") and self.buckets.exists(finding["bucket"]):
                self.buckets.delete(finding["bucket"])
            # Quarantine already removed this record from the zone, and
            # Route 53 rejects deleting a record that is not there
            # (InvalidChangeBatch) — only delete what is still present.
            present = {(r["Name"], r["Type"])
                       for r in self.zone.list_records()}
            if (finding["record"]["Name"],
                    finding["record"]["Type"]) in present:
                self.zone.delete_record(finding["record"])
            if quarantined:
                quarantine["status"] = "superseded"
                quarantine["superseded_at"] = _now()
                quarantine["superseded_by_role"] = approver_role
                quarantine["replaced_by"] = fresh_record["Name"]
                self.store.put_quarantine(quarantine)
            finding["status"] = "retired"
            finding["retired_at"] = _now()
            finding["replaced_by"] = fresh_record["Name"]
            self.store.put_finding(finding)
            retired_names.append(finding["record"]["Name"])
            if not fresh_planted:
                self.zone.upsert_record(fresh_record)
                reset_names.append(fresh_record["Name"])
                fresh_planted = True
        self._audit(
            "reset",
            f"Demo reset by {approver_role}: "
            + (f"retired used name(s) {', '.join(retired_names)} and "
               f"activated fresh name(s) {', '.join(reset_names)}"
               if retired_names else
               f"{len(reset_names)} finding(s) returned to open "
               f"({', '.join(reset_names) or 'none'})")
            + ".",
        )
        result = self.scan()
        return {"reset": reset_names, "retired": retired_names,
                "summary": result["summary"], "findings": result["findings"]}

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
