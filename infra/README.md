# Deploying RecordSentry on AWS

Everything below is Free Tier at demo scale. The only standing cost is the
Route 53 hosted zone ($0.50/month, covered by account credits).

## Before you deploy

1. Set a budget alarm on the account.
2. Create the Route 53 public hosted zone for your domain and note its zone
   ID. Delegate the domain's nameservers to the zone if you want the demo
   address to resolve in a browser.
3. Plant the demo without ever creating the demo bucket. Create and keep
   the healthy website buckets (`www`, `blog`) and point their records at
   them. For the dangling finding, add a `demo` CNAME record pointing at
   `demo.<domain>.s3-website.<region>.amazonaws.com` and do **not** create
   that bucket. A record pointing at a bucket name that has never existed
   is already dangling (`NoSuchBucket` + HeadBucket 404), and the first
   claim drill creates it with no deletion lag. Never plant by creating
   and deleting the bucket: after deletion a bucket name can stay
   un-recreatable for hours (AWS guidance: often a few hours, up to
   48-72 hours), which would break the claim drill in front of a viewer.
   For the same reason a used demo name is never reused — the demo reset
   retires it and activates the next fresh name (`demo2`, `demo3`, ...),
   each pointing at a bucket name that has never existed.

## Deploy

```bash
sam build -t infra/template.yaml
sam deploy --guided   # HostedZoneId, ZoneName, optional AlertEmail
```

Then publish the console:

```bash
aws s3 sync frontend/ "s3://<FrontendBucketName>/" --delete
aws cloudfront create-invalidation --distribution-id <DistributionId> --paths "/*"
```

No frontend edits after deploy. The console calls `/api/...` on its own
origin, and the CloudFront distribution in the template already routes
`/api/*` to the HTTP API origin (no caching, query strings forwarded), so
the site works same-origin exactly as it does locally. The `ApiUrl` output
is only for calling the API directly while debugging.

## Verify on live AWS

Run the full loop **twice in a row**, not once: scan → claim drill →
approve/quarantine → re-scan 0 → reset → scan → claim drill again →
approve/quarantine → re-scan 0 → reset. The second drill is the one
deleted-bucket-name release would break; it must land on the fresh
rotated name (`demo2`) and prove cleanly. If a drill ever reports
"bucket name still releasing", reset the demo to move to a fresh name
instead of retrying the same one.

## What gets created

- Lambda (scan / drill / gate / quarantine / restore) behind an HTTP API
- DynamoDB table (findings, quarantined originals, audit log)
- EventBridge daily scan
- SNS topic for quarantine alerts
- S3 + CloudFront for the console

IAM is scoped to the one hosted zone for Route 53. S3 permissions cover
probing and the claim drill, which by nature act on bucket names taken from
DNS records.

## Clean up

```bash
sam delete
aws route53 delete-hosted-zone --id <zone-id>   # after removing its records
```

Deleting the stack removes the function, API, table, topic, bucket, and
distribution. Verify in Billing that nothing keeps charging.
