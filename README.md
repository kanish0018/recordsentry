# RecordSentry

Some website addresses still point at storage buckets that were already
deleted. A stranger can re-create a deleted bucket name and serve their own
page at your trusted address. RecordSentry finds those dangling DNS records,
proves the bucket name is claimable, and — only after a named human approves —
switches the record off, keeps the exact original for one-click restore, and
re-scans to prove the count is zero.

## How it works

1. **Scan** — list Route 53 records and pick out the ones pointing at S3
   website endpoints.
2. **Prove** — two independent confirmations per candidate: the website
   endpoint answers `NoSuchBucket`, and `HeadBucket` returns 404.
3. **Claim drill** — re-create the bucket name in your own account and serve a
   marker page. If we can claim it, anyone can.
4. **Human gate** — nothing changes until an approver confirms. Dismissing a
   finding requires a written reason.
5. **Quarantine** — the exact original record is saved to DynamoDB, then the
   record is removed from the zone. One click restores it byte-for-byte.
6. **Re-scan** — a fresh scan proves the dangling count is 0 and issues a
   certificate with the numbers and timestamp.

## Layout

- `backend/` — scanner, prober, claim drill, quarantine/restore, audit log,
  and the API handler (runs on Lambda; also runs locally for development).
- `frontend/` — the product site and live console in one page: a hero whose
  sentinel mirrors the real state (dangling → waiting at the gate → zero),
  how-it-works and proof sections, the architecture, then the working
  console — verdict number, evidence checklist, approval gate, pipeline,
  quarantine/restore, certificate, and audit log. A demo reset starts the
  next run on a fresh demo name (`demo2`, `demo3`, ...), including after a
  dismissal — a used bucket name is never reused, because a deleted S3
  bucket name can take hours before it can be re-created.
- `infra/` — the AWS template (Lambda, API Gateway, DynamoDB, S3 + CloudFront,
  EventBridge schedule, SNS alerts).

## Run it locally

```bash
python3 backend/local_server.py
# open http://127.0.0.1:8765
```

Local mode uses a seeded demo zone (`dangleguard.cc.cd`) with one dangling
record, so the full flow — scan, prove, drill, approve, quarantine, re-scan
to zero, restore — can be exercised end to end without touching AWS. The UI
labels this mode clearly.

## Tests

```bash
python3 -m unittest discover -s backend/tests -v
```

## Deploy

See `infra/README.md`. Everything runs on AWS Free Tier at demo scale; the
only standing cost is the Route 53 hosted zone ($0.50/month). The console
calls `/api/*` on its own origin; CloudFront routes it to the HTTP API, so
nothing in the frontend changes at deploy time.

## Credits

Jelly sentinel and scroll-scene interaction inspired by Jellico by Aryan Rana (7frames_aryan):
https://github.com/7framesaryan/jellico — shader and code here are our own.
