"""Two independent confirmations that an S3 website bucket is gone.

1. HTTP: GET the website endpoint. A deleted bucket answers with an
   error naming ``NoSuchBucket`` — XML (``<Code>NoSuchBucket</Code>``)
   from the REST endpoint, plain text inside the HTML error page from
   the website endpoint.
2. API: ``HeadBucket`` returns 404 when the bucket does not exist. (403
   means it exists but belongs to someone else — that is a live bucket,
   not a dangling one, and must never be flagged.)

Both must agree before a record is called dangling. Either check failing
to run yields "unknown", never a guess.
"""

from __future__ import annotations

import urllib.error
import urllib.request
from dataclasses import dataclass


@dataclass
class Evidence:
    http_no_such_bucket: bool | None = None
    http_status: int | None = None
    http_detail: str = ""
    head_bucket_status: int | None = None
    head_detail: str = ""

    @property
    def bucket_missing(self) -> bool:
        return self.http_no_such_bucket is True and self.head_bucket_status == 404

    @property
    def bucket_exists(self) -> bool:
        return self.head_bucket_status in (200, 403) or self.http_no_such_bucket is False

    def to_dict(self) -> dict:
        return {
            "http_no_such_bucket": self.http_no_such_bucket,
            "http_status": self.http_status,
            "http_detail": self.http_detail,
            "head_bucket_status": self.head_bucket_status,
            "head_detail": self.head_detail,
            "bucket_missing": self.bucket_missing,
        }


def probe_http(url: str, timeout: float = 8.0, opener=None) -> tuple[bool | None, int | None, str]:
    """GET a website endpoint; report whether it says NoSuchBucket."""
    request = urllib.request.Request(url, headers={"User-Agent": "RecordSentry/0.1"})
    open_fn = opener or urllib.request.urlopen
    try:
        with open_fn(request, timeout=timeout) as response:
            body = response.read(4096).decode("utf-8", "replace")
            status = response.status
    except urllib.error.HTTPError as error:
        body = error.read(4096).decode("utf-8", "replace")
        status = error.code
    except Exception as error:  # DNS, TLS, timeout: unknown, not "missing"
        return None, None, f"request failed: {error.__class__.__name__}"
    if "NoSuchBucket" in body:
        return True, status, "website endpoint returned NoSuchBucket"
    return False, status, "website endpoint answered without NoSuchBucket"


class S3Prober:
    """Real prober backed by boto3 (present in the Lambda runtime)."""

    def __init__(self, s3_client=None):
        self._s3 = s3_client

    @property
    def s3(self):
        if self._s3 is None:
            import boto3

            self._s3 = boto3.client("s3")
        return self._s3

    def head_bucket_status(self, bucket: str) -> tuple[int | None, str]:
        try:
            self.s3.head_bucket(Bucket=bucket)
            return 200, "HeadBucket 200: bucket exists and is reachable"
        except Exception as error:
            code = getattr(error, "response", {}).get("Error", {}).get("Code", "")
            status = getattr(error, "response", {}).get("ResponseMetadata", {}).get(
                "HTTPStatusCode"
            )
            if status == 404 or code in ("404", "NoSuchBucket"):
                return 404, "HeadBucket 404: bucket does not exist"
            if status == 403 or code in ("403", "AccessDenied"):
                return 403, "HeadBucket 403: bucket exists, owned by another account"
            return status, f"HeadBucket error: {code or error.__class__.__name__}"

    def probe(self, target) -> Evidence:
        no_such, status, detail = probe_http(target.website_url)
        head_status, head_detail = self.head_bucket_status(target.bucket)
        return Evidence(
            http_no_such_bucket=no_such,
            http_status=status,
            http_detail=detail,
            head_bucket_status=head_status,
            head_detail=head_detail,
        )
