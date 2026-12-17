# Deploying RecordSentry on AWS

Everything below is Free Tier at demo scale. The only standing cost is the
Route 53 hosted zone ($0.50/month, covered by account credits).

## Before you deploy

1. Set a budget alarm on the account.
2. Create the Route 53 public hosted zone for your domain and note its zone
   ID. Delegate the domain's nameservers to the zone if you want the demo
   address to resolve in a browser.
3. Plant the demo: create the website bucket, point a record at it, confirm
   it serves, then delete the bucket. The record now dangles — that is the
   finding RecordSentry will prove and quarantine. Bucket-name release after
   deletion can take minutes to about an hour, so delete it well before you
   need the claim drill.

## Deploy

```bash
sam build -t infra/template.yaml
sam deploy --guided   # HostedZoneId, ZoneName, optional AlertEmail
```

Then publish the console and point it at the API:

```bash
aws s3 sync frontend/ "s3://<FrontendBucketName>/" --delete
aws cloudfront create-invalidation --distribution-id <DistributionId> --paths "/*"
```

The console calls `/api/...` on its own origin locally; when hosted on
CloudFront, set the API base in `frontend/app.js` (`API_BASE`) to the
`ApiUrl` output, or add an `/api/*` CloudFront behaviour to the API origin.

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
