# Invoicing app

Mobile-first billing for Indian shop owners. Design: [FRONTEND.md](FRONTEND.md), [BACKEND.md](BACKEND.md). API: [API.md](API.md).

```
web/      React (Vite)
api/      Node API + pg-boss worker
shared/   API types and invoice totals
```

## Run

Needs Node 22.12+.

```sh
npm install
docker compose up -d --wait   # or, without Docker: npm run db   (keep it open)
npm run dev            # web, api and worker
```

| | |
|---|---|
| Web | http://localhost:5173 |
| API | http://localhost:4000 |
| Postgres | localhost:5433 |

Log in with any 10-digit mobile number and OTP `123456`. Override defaults by copying `.env.example` to `.env`.

## Check

```sh
npm run typecheck
npm test         # needs Postgres; uses its own database, invoicing_test
npm run load     # needs the app running: 500 creates at once, every webhook sent twice
LOAD_SHOPS=500 npm run load   # same, spread over 500 shops
```

## Faked for the demo

OTP, payment gateway, WhatsApp receipts (logged by the worker), and S3 (files go to `.data/files`).
The API refuses to start with `NODE_ENV=production` while these are in place.

## Not built

- Rate limits, worker autoscaling, and a fair PDF queue between shops
- Cash and partial payments (open questions in FRONTEND.md)
- Changing plan in the app: `UPDATE businesses SET plan = 'PAID' WHERE phone = '...'`
- PDF fonts beyond Latin and Devanagari
