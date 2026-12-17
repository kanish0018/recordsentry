"""Recognise DNS records that point at S3 website endpoints.

S3 website endpoints come in two shapes:

- path style:  ``<bucket>.s3-website-<region>.amazonaws.com``
- dash style:  ``<bucket>.s3-website.<region>.amazonaws.com``

A record pointing at one of these is only dangerous when the bucket behind
it no longer exists, because a deleted bucket name can be re-created by
anyone. This module only answers "does this record point at an S3 website
bucket, and which one?" — existence is checked by the prober.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

_S3_WEBSITE_RE = re.compile(
    r"^(?P<bucket>[a-z0-9][a-z0-9.\-]*[a-z0-9])"
    r"\.s3-website[.\-](?P<region>[a-z]{2}(?:-[a-z]+)+-\d)"
    r"\.amazonaws\.com\.?$"
)


@dataclass(frozen=True)
class S3WebsiteTarget:
    bucket: str
    region: str
    endpoint_host: str

    @property
    def website_url(self) -> str:
        return f"http://{self.endpoint_host}/"


def parse_s3_website_target(value: str) -> S3WebsiteTarget | None:
    """Return the bucket/region if ``value`` is an S3 website endpoint."""
    host = value.strip().rstrip(".").lower()
    match = _S3_WEBSITE_RE.match(host)
    if not match:
        return None
    return S3WebsiteTarget(
        bucket=match.group("bucket"),
        region=match.group("region"),
        endpoint_host=host,
    )


def record_targets(record: dict) -> list[str]:
    """All target values of a Route 53 record (CNAME values or alias DNS)."""
    values = [entry.get("Value", "") for entry in record.get("ResourceRecords", [])]
    alias = record.get("AliasTarget", {}).get("DNSName", "")
    if alias:
        values.append(alias)
    return [value for value in values if value]


def candidate_targets(record: dict) -> list[S3WebsiteTarget]:
    """S3 website targets among a record's values (usually zero or one)."""
    found = []
    for value in record_targets(record):
        target = parse_s3_website_target(value)
        if target:
            found.append(target)
    return found
