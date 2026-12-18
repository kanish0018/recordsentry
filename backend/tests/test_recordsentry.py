import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from recordsentry.adapters import LocalBuckets, LocalProber, LocalZone
from recordsentry.prober import Evidence, probe_http
from recordsentry.service import RecordSentryService
from recordsentry.store import LocalStore
from recordsentry.targets import parse_s3_website_target


def make_service():
    zone = LocalZone()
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
        # Judge 1 dismisses; judge 2 must still get the full flow, and the
        # reset after quarantine must reopen it again for judge 3.
        service, zone, buckets = make_service()
        finding = service.scan()["findings"][0]
        self.assertTrue(service.claim_drill(finding["id"])["proven"])
        service.dismiss(finding["id"], "Security Lead (role)",
                        "Bucket is being rebuilt this week")
        # Dismissal survives a plain scan, and the drill bucket is serving.
        self.assertEqual(service.scan()["summary"]["dangling"], 0)

        reset = service.reset_demo("Security Lead (role)")
        self.assertEqual(reset["summary"]["dangling"], 1)
        self.assertFalse(buckets.exists("demo.dangleguard.cc.cd"))
        reopened = reset["findings"][0]
        self.assertEqual(reopened["status"], "open")
        self.assertIsNone(reopened["drill"])

        self.assertTrue(service.claim_drill(finding["id"])["proven"])
        outcome = service.approve_and_quarantine(finding["id"],
                                                 "Security Lead (role)")
        self.assertEqual(outcome["rescan"]["dangling"], 0)
        restored = service.restore(finding["id"], "Security Lead (role)")
        self.assertEqual(restored["original_record"], finding["record"])
        self.assertEqual(service.scan()["summary"]["dangling"], 1)

        # Quarantine again, then reset (not restore) reopens the demo.
        service.approve_and_quarantine(finding["id"], "Security Lead (role)")
        self.assertNotIn("demo.dangleguard.cc.cd.",
                         [r["Name"] for r in zone.list_records()])
        reset = service.reset_demo("Security Lead (role)")
        self.assertEqual(reset["summary"]["dangling"], 1)
        self.assertIn("demo.dangleguard.cc.cd.",
                      [r["Name"] for r in zone.list_records()])
        events = [e["event"] for e in service.state()["audit"]]
        self.assertEqual(events.count("reset"), 2)

    def test_audit_trail_covers_every_step(self):
        service, _, _ = make_service()
        finding = service.scan()["findings"][0]
        service.claim_drill(finding["id"])
        service.approve_and_quarantine(finding["id"], "Security Lead (role)")
        events = [e["event"] for e in service.state()["audit"]]
        self.assertEqual(events, ["scan", "claim_drill", "quarantine", "scan"])


if __name__ == "__main__":
    unittest.main()
