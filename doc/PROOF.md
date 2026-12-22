# Proof

Evidence for the claims in [APPROACH.md](APPROACH.md). Every result can be reproduced with the command shown.

Measured on 23 Dec 2026 on one laptop (Apple M1, 8 cores, 16 GB) that also ran the database, both API servers and the test itself. The numbers compare designs; they are not a production capacity claim. All shops, people and phone numbers are made up.

## The app

### Create, share, get paid

| 1. Fill in the invoice | 2. QR and PDF are ready | 3. What the customer sees |
|---|---|---|
| <img src="screenshots/02-new-invoice.png" width="240" alt="New invoice form with three items and a total"> | <img src="screenshots/03-invoice-qr.png" width="240" alt="Unpaid invoice with a payment QR code"> | <img src="screenshots/04-customer-page.png" width="240" alt="Customer page with a Pay button"> |

| 4. Demo payment page | 5. Customer sees Paid | 6. Shop sees Paid |
|---|---|---|
| <img src="screenshots/05-demo-payment.png" width="240" alt="Demo payment page"> | <img src="screenshots/06-customer-paid.png" width="240" alt="Customer page showing the invoice as paid"> | <img src="screenshots/07-invoice-paid.png" width="240" alt="Shop's invoice page showing the invoice as paid"> |

The PDF of the same invoice:

<img src="screenshots/17-invoice-pdf.png" width="480" alt="PDF tax invoice">

### A lost webhook never shows a false "Paid", and still gets confirmed

The payment was made with "Lose the webhook" ticked. The page waits; the recheck job then asks the gateway and confirms it.

| Before the recheck | After the recheck |
|---|---|
| <img src="screenshots/10-lost-webhook-confirming.png" width="240" alt="Customer page saying Confirming payment"> | <img src="screenshots/11-lost-webhook-recovered.png" width="240" alt="The same invoice, now paid"> |

### Cash is always shown as cash

| Owner confirms | Result |
|---|---|
| <img src="screenshots/08-cash-confirm.png" width="240" alt="Dialog asking whether the cash was received"> | <img src="screenshots/09-invoice-cash.png" width="240" alt="Invoice marked Paid (cash)"> |

### Plans, login and list

| Login | List | Free plan | Paid plan |
|---|---|---|---|
| <img src="screenshots/01-login.png" width="180" alt="Login page"> | <img src="screenshots/12-invoice-list.png" width="180" alt="Invoice list on a phone"> | <img src="screenshots/15-plan-free.png" width="180" alt="Settings on the free plan"> | <img src="screenshots/16-plan-paid.png" width="180" alt="Settings on the paid plan"> |

### Desktop

<img src="screenshots/13-desktop-list.png" width="640" alt="Invoice list on desktop">

<img src="screenshots/14-desktop-new-invoice.png" width="640" alt="New invoice on desktop">

## Correctness: 29 of 29 tests pass

Run `npm test` in `api/`. The tests use a real Postgres and Valkey. The main ones:

| Claim | Test |
|---|---|
| A double tap makes one invoice | `20 simultaneous creates with one key make one invoice` |
| Numbers have no gaps | `numbers have no gaps after a failed create` |
| A repeated webhook counts once | `the same webhook sent 10 times at once records one payment and one receipt` |
| A forged webhook does nothing | `bad signature and unknown order never mark an invoice paid` |
| A wrong amount does not settle an invoice | `a wrong amount is saved for review, and the invoice stays unpaid` |
| A lost webhook is recovered | `a lost webhook is recovered by the recheck job` |
| Cash and online payments cannot both count | `cash and online payments on one invoice keep whichever came first` |
| Issued invoices never change | `editing the shop changes new invoices, never old ones` |
| A shop sees only its own invoices | `a shop cannot read another shop's invoice` |
| The free limit cannot be raced, and hides nothing | `free limit holds under concurrency and blocks only new invoices` |
| OTPs cannot be guessed at speed | `OTP guesses are limited per phone, even all at once from different IPs and servers` |
| Losing Valkey does not stop billing | `with Valkey down, billing works and logins are still limited` |

## Load: 500 invoices at once, every webhook sent twice

`npm run load` creates them all from one shop, while a second shop keeps using the app:

```
Create:         p50 2322 ms, p95 3916 ms, max 4181 ms
PDF ready:      p50 1872 ms, p95 2170 ms, max 2258 ms
Small shop PDF: 487 ms
Webhook:        p50 441 ms, p95 549 ms, max 623 ms
List (probe):   p50 4 ms, p95 17 ms, max 540 ms
PASS  500 invoices created
PASS  500 unique numbers
PASS  500 payments from 1000 webhooks
PASS  every PDF under 30 sec
PASS  list stayed under 1 sec
```

One shop's creates run one after another to keep its numbers exact, so the last of its 500 waits about 4 seconds. That is by design.

With `LOAD_SHOPS=500`, 500 shops create one invoice each at the same instant. Over 7 runs:

| Check | Result |
|---|---|
| 500 invoices, unique numbers, 500 payments from 1000 webhooks | passed 7 of 7 |
| Every PDF under 30 seconds | passed 7 of 7 |
| Every list request under 1 second | **passed 3 of 7** |

**Known limit.** In the failed runs, the slowest list request took 1.06 to 1.16 seconds (one run's figure was not recorded). Only the slowest requests miss: in every run recorded, 95% took under 0.14 seconds.

The dashboard during these runs. The queue rises with each burst and drains within seconds:

<img src="screenshots/18-grafana-load.png" width="720" alt="Grafana dashboard with the job queue rising and draining">

## Fairness: `npm run load:fair`

One shop creates 500 invoices, then ten small shops create one each, all before the worker starts.

```
Small shops, last PDF ready:      0.0 sec
Bulk shop, all 500 PDFs ready:    2.7 sec
Bulk shop alone, all PDFs ready:  2.8 sec
PASS  small shops don't wait behind the bulk shop
```

Small shops go first, and the bulk shop loses no time.

## Failover: `npm run load:failover`

20 shops keep creating invoices while the API servers are replaced one by one, and again while one is killed.

```
Servers replaced one by one:  1531 invoices, 0 failed tries, slowest 73 ms
One server killed:            2383 invoices, 10 failed tries, slowest 157 ms
PASS  a release fails no requests
PASS  no invoice lost or doubled
PASS  no missing or repeated numbers
PASS  every invoice has its PDF and QR job
```

The 10 failed tries were on the killed server at that moment. Each succeeded when retried with the same key.

## Autoscaling: `npm run load:scale`

1200 invoices, first with one worker, then with the autoscaler.

```
Workers 1 -> 2 (oldest job waited 2.3 sec)
Workers 2 -> 3 (oldest job waited 8.3 sec)
Workers 3 -> 2 (oldest job waited 0.0 sec)
Workers 2 -> 1 (oldest job waited 0.0 sec)
One worker:   all PDFs in 23.7 sec
Autoscaled:   all PDFs in 12.3 sec, up to 3 workers and 60 DB connections
PASS  workers were added, then removed again
PASS  faster than one worker
PASS  no job was interrupted when workers stopped
```

This test adds a 300 ms delay to file and gateway calls, as a real network would, and scales after 2 seconds instead of 10 to stay short. Without the delay the work is pure CPU, and extra workers on one laptop do not help.
