# Invoicing app

Mobile-first billing for Indian shop owners.

| Create an invoice | Customer scans to pay | Paid once confirmed |
|---|---|---|
| <img src="doc/screenshots/02-new-invoice.png" width="220" alt="New invoice form"> | <img src="doc/screenshots/03-invoice-qr.png" width="220" alt="Invoice with a payment QR code"> | <img src="doc/screenshots/07-invoice-paid.png" width="220" alt="Paid invoice"> |

| Document | |
|---|---|
| [Approach](doc/APPROACH.md) | Architecture, and why it is built this way |
| [Proof](doc/PROOF.md) | Screenshots, test results and load tests |
| [API](doc/API.md) | Endpoints |

Two independent apps. Each has its own `package.json`, dependencies and types; run npm inside each folder.

```
api/      Node API, background worker, Postgres setup
web/      React (Vite), Tailwind, shadcn/ui
dev/      starts both together; no app code
```

## Run

Needs Node 22.12+. Without Docker, also `brew install valkey`.

**Everything at once**, in `dev/`:

```sh
npm run setup      # once: installs dev, api and web
npm run dev        # Postgres, Valkey, API, worker, web. Ctrl+C stops all
```

| Also in `dev/` | |
|---|---|
| `npm run dev:api` | The same without web |
| `npm run demo` | Two API servers, 1 to 4 workers and monitoring. Needs `brew install caddy prometheus grafana` |

**Or each on its own**, one terminal per process, in any order. Backend, in `api/`:

```sh
npm install
docker compose up -d --wait   # Postgres and Valkey. Without Docker: npm run db and npm run valkey (keep both open)
npm run dev                   # API
npm run worker                # makes PDFs and QR codes, confirms missed payments
                              # or npm run workers: 1 to 4 workers, added when jobs wait over 10 seconds
```

Frontend, in `web/`:

```sh
npm install
npm run dev
```

| | |
|---|---|
| Web | http://localhost:5173 |
| API | http://localhost:4000 |
| Postgres | localhost:5433 |
| Valkey | localhost:6379; holds only rate limit counts |

If Valkey isn't running, the app still works and each API server counts in its own memory.

Log in with any 10-digit mobile number and OTP `123456`. To override backend defaults, copy `api/.env.example` to `api/.env`.

## Monitoring (optional)

```sh
brew install prometheus grafana
npm run monitoring   # in api/; the first start downloads a Grafana plugin
```

| | |
|---|---|
| Dashboard (Grafana) | http://localhost:3000 |
| Alerts (Prometheus) | http://localhost:9090/alerts |

The API and worker show their numbers at `/metrics` on ports 9101 and 9111 (API) and 9102 to 9105 (workers), on this machine only. Settings, alerts and the dashboard are in `api/monitoring/`. To see the queue rise and drain, run `npm run load` with the dashboard open.

## Two API servers (optional)

```sh
brew install caddy
npm run apis   # in api/, instead of npm run dev
```

Caddy listens on port 4000 and shares requests between two API servers on 4001 and 4002. If one stops, the other takes over and it is started again. To replace them one by one, as in a release, run the `kill -HUP` command it prints.

## Types

`api/src/types.ts` and `web/src/types.ts` are separate. When an endpoint changes, update [doc/API.md](doc/API.md) and both files.
`web/src/totals.ts` only previews the total on the form; the API computes the saved one in `api/src/totals.ts`.

## Check

```sh
npm run typecheck   # in api/ and in web/

# in api/
npm test            # needs Postgres and Valkey; uses its own database, invoicing_test
npm run load        # needs API and worker running: 500 creates at once, every webhook sent twice
LOAD_SHOPS=500 npm run load   # same, spread over 500 shops
npm run load:fair   # one shop creates 500, ten others one each; needs only Postgres
npm run load:failover   # two API servers: replaced one by one, then one killed; needs Postgres, Valkey and Caddy
npm run load:scale  # one worker against the autoscaler, with a simulated network delay; needs only Postgres
```

## Faked for the demo

OTP, plan upgrades (switch freely in Settings, no payment), payment gateway, WhatsApp receipts (logged by the worker), and S3 (files go to `api/.data/files`).
The API refuses to start with `NODE_ENV=production` while these are in place.

## Not built

- Sending alerts by phone or email; they only show in Prometheus
- Partial payments, and undoing a cash payment
- A screen for payments that need review; they are in `payments.review_reason`
- PDF fonts beyond Latin and Devanagari
