"""API handler: one router for Lambda (API Gateway) and the local server.

Routes (all JSON):
  GET  /api/state                 dashboard state
  POST /api/scan                  run a scan
  POST /api/findings/{id}/drill   claim drill
  POST /api/findings/{id}/approve approve + quarantine (body: approver_role)
  POST /api/findings/{id}/dismiss dismiss (body: approver_role, reason)
  POST /api/quarantine/{id}/restore  restore exact original
  POST /api/reset                 demo reset: fresh demo name, full flow
  GET  /api/certificate           re-scan certificate numbers

Mode is chosen by environment: ``RECORDSENTRY_MODE=aws`` uses real Route 53 /
S3 / DynamoDB (zone and table from env); anything else runs the seeded local
demo. The EventBridge scheduled scan invokes the same handler with
``{"action": "scan"}``.
"""

from __future__ import annotations

import json
import os
import re

_service = None


def build_service():
    global _service
    if _service is not None:
        return _service
    if os.environ.get("RECORDSENTRY_MODE") == "aws":
        from .adapters import AwsBuckets, AwsZone
        from .prober import S3Prober
        from .service import RecordSentryService
        from .store import DynamoStore

        zone = AwsZone(os.environ["HOSTED_ZONE_ID"])
        zone.zone_name = os.environ.get("ZONE_NAME", "")
        topic = os.environ.get("SNS_TOPIC_ARN", "")

        def notify(subject, message):
            if not topic:
                return
            import boto3

            boto3.client("sns").publish(
                TopicArn=topic, Subject=subject[:100], Message=message
            )

        _service = RecordSentryService(
            zone, AwsBuckets(), S3Prober(),
            DynamoStore(os.environ["TABLE_NAME"]), mode="aws", notify=notify,
        )
    else:
        from .adapters import LocalBuckets, LocalProber, LocalZone
        from .service import RecordSentryService
        from .store import LocalStore

        buckets = LocalBuckets()
        _service = RecordSentryService(
            LocalZone(), buckets, LocalProber(buckets),
            LocalStore(os.environ.get("RECORDSENTRY_STATE_FILE") or None),
            mode="local-demo",
        )
    return _service


def route(method: str, path: str, body: dict) -> tuple[int, dict]:
    service = build_service()
    role = (body or {}).get("approver_role", "Approver (role)")
    try:
        if method == "GET" and path == "/api/state":
            return 200, service.state()
        if method == "POST" and path == "/api/scan":
            return 200, service.scan()
        if method == "POST" and path == "/api/reset":
            return 200, service.reset_demo(role)
        if method == "GET" and path == "/api/certificate":
            return 200, service.certificate()
        match = re.fullmatch(r"/api/findings/([\w-]+)/(drill|approve|dismiss)", path)
        if method == "POST" and match:
            finding_id, action = match.groups()
            if action == "drill":
                return 200, {"drill": service.claim_drill(finding_id)}
            if action == "approve":
                return 200, service.approve_and_quarantine(finding_id, role)
            return 200, service.dismiss(finding_id, role, (body or {}).get("reason", ""))
        match = re.fullmatch(r"/api/quarantine/([\w-]+)/restore", path)
        if method == "POST" and match:
            return 200, service.restore(match.group(1), role)
        return 404, {"error": f"no route for {method} {path}"}
    except ValueError as error:
        return 400, {"error": str(error)}
    except Exception as error:  # honest error state, no silent fallback
        return 500, {"error": f"{error.__class__.__name__}: {error}"}


def lambda_handler(event, context=None):
    if event.get("action") == "scan":  # EventBridge schedule / bucket-delete hook
        result = build_service().scan()
        return {"dangling": result["summary"]["dangling"]}
    method = event.get("requestContext", {}).get("http", {}).get("method", "GET")
    path = event.get("rawPath", "/api/state")
    body = {}
    if event.get("body"):
        try:
            body = json.loads(event["body"])
        except json.JSONDecodeError:
            body = {}
    status, payload = route(method, path, body)
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(payload),
    }
