import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from recordsentry.adapters import LocalBuckets, LocalProber, LocalZone
from recordsentry.prober import Evidence, probe_http
from recordsentry.service import RecordSentryService
from recordsentry.store import LocalStore
from recordsentry.targets import parse_s3_website_target


class StrictZone(LocalZone):
    """Route 53 behaviour: deleting an absent record is an error."""

    def delete_record(self, record):
        if not any(r["Name"] == record["Name"] and r["Type"] == record["Type"]
                   for r in self.list_records()):
            raise RuntimeError("InvalidChangeBatch: record not found")
        super().delete_record(record)

    def upsert_record(self, record):
        # UPSERT creates-or-replaces; it never requires the record to exist.
        LocalZone.delete_record(self, record)
        self._records.append(dict(record))


def make_service():
    zone = StrictZone()
    buckets = LocalBuckets()
    return RecordSentryService(zone, buckets, LocalProber(buckets),
                               LocalStore(), mode="local-demo"), zone, buckets


class TargetParsing(unittest.TestCase):
    def test_dash_and_dot_styles(self):
        a = parse_s3_website_target("demo.example.com.s3-website.ap-south-1.amazonaws.com")
        b = parse_s3_website_target("demo.example.com.s3-website-ap-south-1.amazonaws.com.")
        self.assertEqual(a.bucket, "demo.example.com")
        self.assertEqual(b.bucket, "demo.example.com")
        self.assertEqual(a.region, "ap-south-1")

    def test_non_s3_targets_ignored(self):
        self.assertIsNone(parse_s3_website_target("example.com"))
        self.assertIsNone(parse_s3_website_target("bucket.s3.amazonaws.com"))
        self.assertIsNone(parse_s3_website_target("d123.cloudfront.net"))


class EvidenceRules(unittest.TestCase):
    def test_both_confirmations_required(self):
        self.assertTrue(Evidence(True, 404, "", 404, "").bucket_missing)
        self.assertFalse(Evidence(True, 404, "", 403, "").bucket_missing)
        self.assertFalse(Evidence(None, None, "", 404, "").bucket_missing)
        self.assertFalse(Evidence(False, 200, "", 404, "").bucket_missing)


class ProbeHttp(unittest.TestCase):
    def test_no_such_bucket_body(self):
        class Resp:
            status = 404
            def read(self, n=-1):
                return b"<Error><Code>NoSuchBucket</Code></Error>"
            def __enter__(self):
                return self
            def __exit__(self, *a):
                return False

        no_such, status, _ = probe_http("http://x/", opener=lambda req, timeout=8: Resp())
        self.assertTrue(no_such)
        self.assertEqual(status, 404)

    def test_no_such_bucket_website_html_body(self):
        # The S3 website endpoint answers a deleted bucket with an HTML
        # error page naming the code in plain text, not XML <Code> tags.
        class Resp:
            status = 404
            def read(self, n=-1):
                return (b"<html><head><title>404 Not Found</title></head>"
                        b"<body><h1>404 Not Found</h1>"
                        b"<li>Code: NoSuchBucket</li>"
                        b"<li>Message: The specified bucket does not exist</li>"
                        b"</body></html>")
            def __enter__(self):
                return self
            def __exit__(self, *a):
                return False

        no_such, status, _ = probe_http("http://x/", opener=lambda req, timeout=8: Resp())
        self.assertTrue(no_such)
        self.assertEqual(status, 404)


class FullFlow(unittest.TestCase):
    def test_scan_drill_quarantine_rescan_restore(self):
        service, zone, buckets = make_service()
        result = service.scan()
        self.assertEqual(result["summary"]["records_checked"], 6)
        self.assertEqual(result["summary"]["s3_candidates"], 3)
        self.assertEqual(result["summary"]["dangling"], 1)
        finding = result["findings"][0]
        self.assertEqual(finding["record"]["Name"], "demo.dangleguard.cc.cd.")
        self.assertEqual(finding["record"]["Type"], "CNAME")
        self.assertTrue(finding["evidence"]["bucket_missing"])

        drill = service.claim_drill(finding["id"])
        self.assertTrue(drill["proven"])
        self.assertTrue(buckets.exists("demo.dangleguard.cc.cd"))

        outcome = service.approve_and_quarantine(finding["id"], "Security Lead (role)")
        self.assertEqual(outcome["rescan"]["dangling"], 0)
        names = [r["Name"] for r in zone.list_records()]
        self.assertNotIn("demo.dangleguard.cc.cd.", names)
        self.assertFalse(buckets.exists("demo.dangleguard.cc.cd"))

        cert = service.certificate()
        self.assertEqual(cert["dangling_after_fix"], 0)

        restored = service.restore(finding["id"], "Security Lead (role)")
        self.assertEqual(restored["original_record"], finding["record"])
        names = [r["Name"] for r in zone.list_records()]
        self.assertIn("demo.dangleguard.cc.cd.", names)
        # Restoring brings the danger back, and a fresh scan must say so.
        self.assertEqual(service.scan()["summary"]["dangling"], 1)

    def test_dismiss_requires_reason(self):
        service, _, _ = make_service()
        finding = service.scan()["findings"][0]
        with self.assertRaises(ValueError):
            service.dismiss(finding["id"], "Security Lead (role)", "  ")
        dismissed = service.dismiss(finding["id"], "Security Lead (role)",
                                    "Bucket is being rebuilt this week")
        self.assertEqual(dismissed["status"], "dismissed")

    def test_demo_reset_loop_twice(self):
        # Judge 1 drills then dismisses; judge 2 must still get the full
        # flow, and the reset after quarantine must reopen it for judge 3.
        # A used bucket name is never reused (deleted-name release can take
        # hours), so each reset activates the next fresh demo name.
        service, zone, buckets = make_service()
        finding = service.scan()["findings"][0]
        self.assertTrue(service.claim_drill(finding["id"])["proven"])
        service.dismiss(finding["id"], "Security Lead (role)",
                        "Bucket is being rebuilt this week")
        # Dismissal survives a plain scan, and the drill bucket is serving.
        self.assertEqual(service.scan()["summary"]["dangling"], 0)

        reset = service.reset_demo("Security Lead (role)")
        self.assertEqual(reset["summary"]["dangling"], 1)
        self.assertEqual(reset["retired"], ["demo.dangleguard.cc.cd."])
        self.assertEqual(reset["reset"], ["demo2.dangleguard.cc.cd."])
        self.assertFalse(buckets.exists("demo.dangleguard.cc.cd"))
        names = [r["Name"] for r in zone.list_records()]
        self.assertNotIn("demo.dangleguard.cc.cd.", names)
        self.assertIn("demo2.dangleguard.cc.cd.", names)
        reopened = reset["findings"][0]
        self.assertEqual(reopened["record"]["Name"], "demo2.dangleguard.cc.cd.")
        self.assertEqual(reopened["bucket"], "demo2.dangleguard.cc.cd")
        self.assertEqual(reopened["status"], "open")
        self.assertIsNone(reopened["drill"])

        self.assertTrue(service.claim_drill(reopened["id"])["proven"])
        outcome = service.approve_and_quarantine(reopened["id"],
                                                 "Security Lead (role)")
        self.assertEqual(outcome["rescan"]["dangling"], 0)
        restored = service.restore(reopened["id"], "Security Lead (role)")
        self.assertEqual(restored["original_record"], reopened["record"])
        self.assertEqual(service.scan()["summary"]["dangling"], 1)

        # Quarantine again, then reset (not restore) rotates to demo3 and
        # keeps the used record's quarantine/audit trail as superseded.
        service.approve_and_quarantine(reopened["id"], "Security Lead (role)")
        self.assertNotIn("demo2.dangleguard.cc.cd.",
                         [r["Name"] for r in zone.list_records()])
        reset = service.reset_demo("Security Lead (role)")
        self.assertEqual(reset["summary"]["dangling"], 1)
        self.assertEqual(reset["reset"], ["demo3.dangleguard.cc.cd."])
        self.assertIn("demo3.dangleguard.cc.cd.",
                      [r["Name"] for r in zone.list_records()])
        quarantine = service.store.get_quarantine(reopened["id"])
        self.assertEqual(quarantine["status"], "superseded")
        self.assertEqual(quarantine["replaced_by"], "demo3.dangleguard.cc.cd.")
        retired = [f for f in service.state()["findings"]
                   if f["status"] == "retired"]
        self.assertEqual(len(retired), 2)
        events = [e["event"] for e in service.state()["audit"]]
        self.assertEqual(events.count("reset"), 2)

    def test_reset_after_dismissal_without_drill_keeps_name(self):
        # The bucket was never created, so the same name is safe to reopen.
        service, zone, _ = make_service()
        finding = service.scan()["findings"][0]
        service.dismiss(finding["id"], "Security Lead (role)",
                        "Bucket is being rebuilt this week")
        reset = service.reset_demo("Security Lead (role)")
        self.assertEqual(reset["reset"], ["demo.dangleguard.cc.cd."])
        self.assertEqual(reset["retired"], [])
        self.assertEqual(reset["findings"][0]["status"], "open")
        self.assertTrue(service.claim_drill(finding["id"])["proven"])

    def test_drill_retries_releasing_name_then_proves(self):
        zone, buckets = LocalZone(), LocalBuckets()
        real_create = buckets.create_with_marker
        attempts = []

        def flaky_create(bucket, marker_html):
            attempts.append(bucket)
            if len(attempts) < 3:
                error = Exception("conflicting conditional operation")
                error.response = {"Error": {"Code": "OperationAborted"}}
                raise error
            real_create(bucket, marker_html)

        buckets.create_with_marker = flaky_create
        sleeps = []
        service = RecordSentryService(zone, buckets, LocalProber(buckets),
                                      LocalStore(), mode="local-demo",
                                      sleep=sleeps.append)
        finding = service.scan()["findings"][0]
        drill = service.claim_drill(finding["id"])
        self.assertTrue(drill["proven"])
        self.assertEqual(len(attempts), 3)
        self.assertEqual(sleeps, list(service.drill_retry_delays))

    def test_drill_name_releasing_is_plain_state_not_raw_error(self):
        zone, buckets = LocalZone(), LocalBuckets()

        def releasing_create(bucket, marker_html):
            if bucket == "demo.dangleguard.cc.cd":
                error = Exception("raw aws detail that must not surface")
                error.response = {"Error": {"Code": "BucketAlreadyExists"}}
                raise error
            LocalBuckets.create_with_marker(buckets, bucket, marker_html)

        buckets.create_with_marker = releasing_create
        service = RecordSentryService(zone, buckets, LocalProber(buckets),
                                      LocalStore(), mode="local-demo",
                                      sleep=lambda seconds: None)
        finding = service.scan()["findings"][0]
        drill = service.claim_drill(finding["id"])  # must not raise
        self.assertFalse(drill["proven"])
        self.assertEqual(drill["status"], "name_releasing")
        self.assertIn("still releasing", drill["message"])
        self.assertIn("retry in a few minutes", drill["message"])
        self.assertNotIn("raw aws detail", drill["message"])
        self.assertEqual(service.store.get_finding(finding["id"])["status"],
                         "open")
        # Reset recovers immediately onto a fresh, never-created name.
        reset = service.reset_demo("Security Lead (role)")
        self.assertEqual(reset["reset"], ["demo2.dangleguard.cc.cd."])
        fresh = reset["findings"][0]
        self.assertTrue(service.claim_drill(fresh["id"])["proven"])

    def test_reset_plants_only_one_fresh_demo_record(self):
        # Even with two used demo findings on file, one reset must leave
        # exactly one dangling demo address for the next person.
        service, zone, _ = make_service()
        finding = service.scan()["findings"][0]
        service.claim_drill(finding["id"])
        extra = {
            "Name": "demo9.dangleguard.cc.cd.", "Type": "CNAME", "TTL": 300,
            "ResourceRecords": [{
                "Value": "demo9.dangleguard.cc.cd."
                         "s3-website.ap-south-1.amazonaws.com"}],
        }
        zone.upsert_record(extra)
        # The first demo bucket exists (drill), so only demo9 is dangling
        # in this scan; both findings are used names on file.
        findings = service.scan()["findings"]
        self.assertEqual(len(findings), 1)
        service.claim_drill(findings[0]["id"])
        reset = service.reset_demo("Security Lead (role)")
        self.assertEqual(len(reset["reset"]), 1)
        self.assertEqual(reset["summary"]["dangling"], 1)

    def test_audit_trail_covers_every_step(self):
        service, _, _ = make_service()
        finding = service.scan()["findings"][0]
        service.claim_drill(finding["id"])
        service.approve_and_quarantine(finding["id"], "Security Lead (role)")
        events = [e["event"] for e in service.state()["audit"]]
        self.assertEqual(events, ["scan", "claim_drill", "quarantine", "scan"])


if __name__ == "__main__":
    unittest.main()
