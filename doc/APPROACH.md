# Approach

How the app is built, and why. Evidence for each claim is in [PROOF.md](PROOF.md); endpoints are in [API.md](API.md).

## What it must get right

1. A shop owner can create and share an invoice quickly, from a phone.
2. Creating an invoice never waits for slow work such as the PDF.
3. "Paid" is shown only when the payment is confirmed, and each payment counts once.
4. The app stays usable when many invoices arrive at the same moment.
5. A free shop at its limit can still see every invoice it made.

## Architecture

```mermaid
flowchart LR
  Web["Web app<br/>React"] --> LB["Load balancer<br/>Caddy"]
  LB --> API1["API 1"]
  LB --> API2["API 2"]
  API1 & API2 --> PG[("Postgres<br/>data + job queue")]
  API1 & API2 --> VK[("Valkey<br/>rate limit counts")]
  PG --> W["Workers, 1 to 4"]
  W --> F["PDF files"]
  W --> GW["Payment gateway"]
  GW -- webhook --> LB
  W -. "recheck lost payments" .-> GW
```

One codebase runs as two kinds of process: the API answers requests, and workers do slow jobs. They meet only in Postgres, so either can be restarted or multiplied without the other.

**Why not microservices?** Invoices, payments and numbering must change together. In one database that is a single transaction; across services it becomes a distributed one.

## Decisions

### 1. Creating an invoice: save first, do slow work later

**Problem.** Making a PDF and a payment QR depends on files and on the gateway. If the request waited for them, a slow gateway would stop billing.

**Solution.** One transaction saves the invoice, its items, a PDF job and a QR job. The API then answers at once, and the page shows "Preparing" until a worker finishes. Failed jobs are retried with growing delays, up to 10 times, then requeued hourly.

**Why the queue is in Postgres (pg-boss), not Redis.** Invoice and jobs commit together or not at all. With a separate queue, a crash between the two writes leaves an invoice that never gets a PDF.

**Trade-off.** Queue traffic adds load to the main database. If that becomes the bottleneck, the queue can move out, using an outbox table to keep the same guarantee.

### 2. No duplicate invoices, no gaps in numbers

- **Double tap or retry:** the form sends one idempotency key per invoice. The same key returns the same invoice.
- **Numbers:** a counter per shop and financial year (`26-27/0001`), increased in the same transaction. A failed create rolls the counter back, so it leaves no gap. A database sequence would leave one.
- **Money** is stored as whole paise, so there are no decimal rounding errors.

Unique constraints in the database back these up.

### 3. "Paid" is never a guess

**Problem.** The customer's browser returning from the payment page proves nothing. Gateways also send the same webhook more than once, or lose it.

| Case | What happens |
|---|---|
| Customer returns before confirmation | Page says "Confirming payment…", not "Paid" |
| Webhook arrives | Signature checked on the raw body, amount compared with the invoice, then marked paid |
| Same webhook again | The payment ID is unique, so nothing changes |
| Webhook lost | A job asks the gateway about unpaid invoices: every minute at first, less often as they age |
| Wrong amount, or invoice already paid | The payment is saved for review. Money received is never dropped |
| Cash | The owner confirms it. It is always shown as "Paid (cash)" |

One function, `markPaid`, is the only code that sets an invoice to paid.

### 4. An issued invoice never changes

The shop's name, address, phone and GSTIN are copied onto the invoice when it is created. Editing them in Settings affects new invoices only. An invoice is a legal document, so reading live shop details would silently rewrite old ones.

### 5. One busy shop does not hold up the others

**Problem.** First-come-first-served means a shop uploading 500 invoices makes everyone else wait behind all 500.

**Solution.** Job priority drops by one for each invoice the shop already has waiting. Another shop's first invoice therefore goes ahead of the big shop's second.

**Rejected:** a limit on jobs running per shop. In testing it left the worker idle while jobs were waiting.

The API is protected the same way: a shop's creates run one at a time, and all creates together use at most half of each server's database connections. Lists, customer pages and webhooks always have room.

### 6. Workers scale on waiting time

The autoscaler adds a worker when the oldest job has waited over 10 seconds, up to 4, and removes them one at a time after a quiet period.

**Why waiting time, not CPU?** A worker waiting on a slow gateway uses little CPU while its queue grows. Waiting time is also what the shop owner notices.

**Limit.** This version runs all workers on one machine. In production, KEDA on Kubernetes or ECS would apply the same rule across machines.

### 7. Two API servers, replaced one at a time

Before stopping, a server fails its health check, finishes the requests it has, and only then exits. The load balancer sends new requests to the other one, so a release fails no requests. In a crash, the requests on that server fail. Tapping Create again sends the same idempotency key, so nothing is lost or doubled.

### 8. Rate limits where abuse costs something

| Limit | Per | Why |
|---|---|---|
| 5 in 10 min | phone, for OTP and login | An OTP costs an SMS and is short enough to guess |
| 100 in 10 min | IP, for login | Loose, because many phones share one IP on mobile networks |
| 600 a minute | IP, for customer pages | Stops guessing of invoice links |
| 600 a minute | shop, for creating | High enough for a real bulk upload |

Counts are in Valkey so both API servers share them. If Valkey is down, each server counts in its own memory and billing carries on. Payment webhooks are never limited.

### 9. Free plan

The limit is 50 invoices a month and is checked inside the create transaction, so simultaneous requests cannot pass it. It blocks only new invoices.

### 10. Monitoring

Prometheus collects the numbers and Grafana draws them. Alerts are about what users feel: PDFs waiting, requests failing, a rejected webhook, a payment to review. Shop, customer and invoice details are kept out of the metrics.

## What is simulated

- **Faked:** OTP, payment gateway, WhatsApp receipts and plan upgrades. PDF files are stored on local disk instead of S3. The API refuses to start in production mode while these are in place.
- **Not built:** see the [README](../README.md#not-built).
