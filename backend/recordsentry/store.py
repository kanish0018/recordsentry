"""Persistence for findings, quarantined originals, and the audit log.

Two implementations share one interface:

- ``LocalStore``: a JSON file, used by the local demo server and tests.
- ``DynamoStore``: one DynamoDB table, items keyed by ``pk``/``sk``:
  findings (``FINDING#<id>``), quarantine originals (``QUARANTINE#<id>``),
  audit rows (``AUDIT#<timestamp>#<seq>``), and the latest scan summary.
"""

from __future__ import annotations

import json
import os
import threading
from copy import deepcopy


class LocalStore:
    def __init__(self, path: str | None = None):
        self.path = path
        self._lock = threading.Lock()
        self._data = {"findings": {}, "quarantine": {}, "audit": [], "scan": None}
        if path and os.path.exists(path):
            with open(path, encoding="utf-8") as handle:
                self._data.update(json.load(handle))

    def _save(self) -> None:
        if self.path:
            with open(self.path, "w", encoding="utf-8") as handle:
                json.dump(self._data, handle, indent=2)

    def put_finding(self, finding: dict) -> None:
        with self._lock:
            self._data["findings"][finding["id"]] = deepcopy(finding)
            self._save()

    def get_finding(self, finding_id: str) -> dict | None:
        finding = self._data["findings"].get(finding_id)
        return deepcopy(finding) if finding else None

    def list_findings(self) -> list[dict]:
        return [deepcopy(f) for f in self._data["findings"].values()]

    def put_quarantine(self, record: dict) -> None:
        with self._lock:
            self._data["quarantine"][record["id"]] = deepcopy(record)
            self._save()

    def get_quarantine(self, quarantine_id: str) -> dict | None:
        record = self._data["quarantine"].get(quarantine_id)
        return deepcopy(record) if record else None

    def list_quarantine(self) -> list[dict]:
        return [deepcopy(q) for q in self._data["quarantine"].values()]

    def append_audit(self, entry: dict) -> None:
        with self._lock:
            self._data["audit"].append(deepcopy(entry))
            self._save()

    def list_audit(self) -> list[dict]:
        return deepcopy(self._data["audit"])

    def put_scan(self, scan: dict) -> None:
        with self._lock:
            self._data["scan"] = deepcopy(scan)
            self._save()

    def get_scan(self) -> dict | None:
        return deepcopy(self._data["scan"])


class DynamoStore:
    def __init__(self, table_name: str, table=None):
        self.table_name = table_name
        self._table = table

    @property
    def table(self):
        if self._table is None:
            import boto3

            self._table = boto3.resource("dynamodb").Table(self.table_name)
        return self._table

    def _put(self, pk: str, payload: dict) -> None:
        self.table.put_item(Item={"pk": pk, "sk": "ITEM", "payload": json.dumps(payload)})

    def _get(self, pk: str) -> dict | None:
        item = self.table.get_item(Key={"pk": pk, "sk": "ITEM"}).get("Item")
        return json.loads(item["payload"]) if item else None

    def _list(self, prefix: str) -> list[dict]:
        from boto3.dynamodb.conditions import Attr

        items = self.table.scan(FilterExpression=Attr("pk").begins_with(prefix)).get(
            "Items", []
        )
        return [json.loads(item["payload"]) for item in items]

    def put_finding(self, finding: dict) -> None:
        self._put(f"FINDING#{finding['id']}", finding)

    def get_finding(self, finding_id: str) -> dict | None:
        return self._get(f"FINDING#{finding_id}")

    def list_findings(self) -> list[dict]:
        return self._list("FINDING#")

    def put_quarantine(self, record: dict) -> None:
        self._put(f"QUARANTINE#{record['id']}", record)

    def get_quarantine(self, quarantine_id: str) -> dict | None:
        return self._get(f"QUARANTINE#{quarantine_id}")

    def list_quarantine(self) -> list[dict]:
        return self._list("QUARANTINE#")

    def append_audit(self, entry: dict) -> None:
        self._put(f"AUDIT#{entry['at']}#{entry['seq']:06d}", entry)

    def list_audit(self) -> list[dict]:
        return sorted(self._list("AUDIT#"), key=lambda e: (e["at"], e["seq"]))

    def put_scan(self, scan: dict) -> None:
        self._put("SCAN#LATEST", scan)

    def get_scan(self) -> dict | None:
        return self._get("SCAN#LATEST")
