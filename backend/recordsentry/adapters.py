"""Adapters for the two systems RecordSentry acts on: Route 53 and S3.

``AwsZone``/``AwsBuckets`` talk to the real services through boto3.
``LocalZone``/``LocalBuckets`` simulate them with seeded demo data so the
whole flow can run on a laptop; the UI labels that mode as local demo data.
The service layer only sees the small interface below, so the scan, drill,
quarantine, and restore logic is identical in both worlds.
"""

from __future__ import annotations

import copy


# --------------------------------------------------------------------------
# Local simulation (seeded demo zone)
# --------------------------------------------------------------------------

DEMO_ZONE_NAME = "dangleguard.cc.cd"
DEMO_REGION = "ap-south-1"


def demo_records() -> list[dict]:
    """Seed records for the local demo. One of them dangles on purpose."""
    return [
        {"Name": "dangleguard.cc.cd.", "Type": "NS", "TTL": 172800,
         "ResourceRecords": [{"Value": "ns-demo.awsdns-00.example"}]},
        {"Name": "dangleguard.cc.cd.", "Type": "SOA", "TTL": 900,
         "ResourceRecords": [{"Value": "ns-demo.awsdns-00.example. hostmaster.example. 1 7200 900 1209600 86400"}]},
        {"Name": "www.dangleguard.cc.cd.", "Type": "CNAME", "TTL": 300,
         "ResourceRecords": [{"Value": "www.dangleguard.cc.cd.s3-website.ap-south-1.amazonaws.com"}]},
        {"Name": "demo.dangleguard.cc.cd.", "Type": "CNAME", "TTL": 300,
         "ResourceRecords": [{"Value": "demo.dangleguard.cc.cd.s3-website.ap-south-1.amazonaws.com"}]},
        {"Name": "blog.dangleguard.cc.cd.", "Type": "CNAME", "TTL": 300,
         "ResourceRecords": [{"Value": "blog.dangleguard.cc.cd.s3-website.ap-south-1.amazonaws.com"}]},
        {"Name": "dangleguard.cc.cd.", "Type": "MX", "TTL": 3600,
         "ResourceRecords": [{"Value": "10 mail.example"}]},
    ]


class LocalZone:
    """In-memory Route 53 stand-in."""

    def __init__(self, records: list[dict] | None = None, zone_name: str = DEMO_ZONE_NAME):
        self.zone_name = zone_name
        self.zone_id = "LOCAL-DEMO-ZONE"
        self._records = copy.deepcopy(records if records is not None else demo_records())

    def list_records(self) -> list[dict]:
        return copy.deepcopy(self._records)

    def delete_record(self, record: dict) -> None:
        self._records = [
            r for r in self._records
            if not (r["Name"] == record["Name"] and r["Type"] == record["Type"])
        ]

    def upsert_record(self, record: dict) -> None:
        self.delete_record(record)
        self._records.append(copy.deepcopy(record))


class LocalBuckets:
    """In-memory S3 stand-in. ``www`` and ``blog`` exist; the ``demo``
    bucket name has never been created, so it dangles with no
    deleted-name release lag (same planting rule as the AWS demo)."""

    def __init__(self, existing: dict[str, str] | None = None):
        self._buckets = dict(existing if existing is not None else {
            "www.dangleguard.cc.cd": "<h1>www</h1>",
            "blog.dangleguard.cc.cd": "<h1>blog</h1>",
        })

    def exists(self, bucket: str) -> bool:
        return bucket in self._buckets

    def create_with_marker(self, bucket: str, marker_html: str) -> None:
        self._buckets[bucket] = marker_html

    def fetch_marker(self, bucket: str) -> str | None:
        return self._buckets.get(bucket)

    def delete(self, bucket: str) -> None:
        self._buckets.pop(bucket, None)


class LocalProber:
    """Evidence from the simulated buckets, same shape as the real prober."""

    def __init__(self, buckets: LocalBuckets):
        self.buckets = buckets

    def probe(self, target):
        from .prober import Evidence

        if self.buckets.exists(target.bucket):
            return Evidence(
                http_no_such_bucket=False, http_status=200,
                http_detail="website endpoint answered without NoSuchBucket",
                head_bucket_status=200,
                head_detail="HeadBucket 200: bucket exists and is reachable",
            )
        return Evidence(
            http_no_such_bucket=True, http_status=404,
            http_detail="website endpoint returned NoSuchBucket",
            head_bucket_status=404,
            head_detail="HeadBucket 404: bucket does not exist",
        )


# --------------------------------------------------------------------------
# Real AWS
# --------------------------------------------------------------------------

class AwsZone:
    def __init__(self, zone_id: str, route53_client=None):
        self.zone_id = zone_id
        self._client = route53_client
        self.zone_name = ""

    @property
    def client(self):
        if self._client is None:
            import boto3

            self._client = boto3.client("route53")
        return self._client

    def list_records(self) -> list[dict]:
        records, token = [], {}
        while True:
            page = self.client.list_resource_record_sets(
                HostedZoneId=self.zone_id, **token
            )
            records.extend(page.get("ResourceRecordSets", []))
            if not page.get("IsTruncated"):
                break
            token = {
                "StartRecordName": page["NextRecordName"],
                "StartRecordType": page["NextRecordType"],
            }
        return records

    def _change(self, action: str, record: dict) -> None:
        self.client.change_resource_record_sets(
            HostedZoneId=self.zone_id,
            ChangeBatch={"Changes": [{"Action": action, "ResourceRecordSet": record}]},
        )

    def delete_record(self, record: dict) -> None:
        self._change("DELETE", record)

    def upsert_record(self, record: dict) -> None:
        self._change("UPSERT", record)


class AwsBuckets:
    """Claim-drill bucket operations against real S3."""

    def __init__(self, s3_client=None):
        self._client = s3_client

    @property
    def client(self):
        if self._client is None:
            import boto3

            self._client = boto3.client("s3")
        return self._client

    def exists(self, bucket: str) -> bool:
        try:
            self.client.head_bucket(Bucket=bucket)
            return True
        except Exception:
            return False

    def create_with_marker(self, bucket: str, marker_html: str, region: str = DEMO_REGION) -> None:
        kwargs = {"Bucket": bucket}
        if region != "us-east-1":
            kwargs["CreateBucketConfiguration"] = {"LocationConstraint": region}
        try:
            self.client.create_bucket(**kwargs)
        except Exception as error:
            # Re-running a drill on our own marker bucket: the name is
            # already ours, so just re-serve the marker below. A name
            # still releasing after deletion (OperationAborted /
            # BucketAlreadyExists) propagates to the service, which
            # retries briefly and then reports it plainly.
            response = getattr(error, "response", None) or {}
            code = (response.get("Error") or {}).get("Code", "")
            if code != "BucketAlreadyOwnedByYou":
                raise
        self.client.put_bucket_website(
            Bucket=bucket,
            WebsiteConfiguration={"IndexDocument": {"Suffix": "index.html"}},
        )
        # Public read for the marker page only; removed with the bucket.
        self.client.put_public_access_block(
            Bucket=bucket,
            PublicAccessBlockConfiguration={
                "BlockPublicAcls": False, "IgnorePublicAcls": False,
                "BlockPublicPolicy": False, "RestrictPublicBuckets": False,
            },
        )
        import json

        self.client.put_bucket_policy(
            Bucket=bucket,
            Policy=json.dumps({
                "Version": "2012-10-17",
                "Statement": [{
                    "Sid": "ClaimDrillMarker", "Effect": "Allow",
                    "Principal": "*", "Action": "s3:GetObject",
                    "Resource": f"arn:aws:s3:::{bucket}/*",
                }],
            }),
        )
        self.client.put_object(
            Bucket=bucket, Key="index.html",
            Body=marker_html.encode("utf-8"), ContentType="text/html",
        )

    def fetch_marker(self, bucket: str) -> str | None:
        try:
            body = self.client.get_object(Bucket=bucket, Key="index.html")["Body"]
            return body.read().decode("utf-8", "replace")
        except Exception:
            return None

    def delete(self, bucket: str) -> None:
        try:
            self.client.delete_object(Bucket=bucket, Key="index.html")
        except Exception:
            pass
        self.client.delete_bucket(Bucket=bucket)
