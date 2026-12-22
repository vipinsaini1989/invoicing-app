# Invoicing app: guide for coding agents

Mobile-first billing for Indian shop owners. `api/` and `web/` are independent apps in one repo: no root package, no shared code. Run npm inside each folder. `dev/` only starts them together; keep app code and shared code out of it.

## Read first

| File | For |
|---|---|
| [doc/API.md](doc/API.md) | Contract between web and api |
| [doc/APPROACH.md](doc/APPROACH.md) | Design decisions and why |
| [doc/PROOF.md](doc/PROOF.md) | Measured results. Update when a load test's behaviour changes |
| [README.md](README.md) | Setup, ports, what is faked or not built |

## Commands

| Folder | Command | |
|---|---|---|
| `dev/` | `npm run dev` | Everything: Postgres, Valkey, API, worker, web |
| `dev/` | `npm run demo` | The same with two API servers, scaled workers and monitoring |
| `api/` | `npm run db` | Postgres without Docker, port 5433 |
| `api/` | `npm run workers` | Use instead of `worker`: 1 to 4 workers, by how long jobs wait |
| `api/` | `npm run valkey` | Rate limit counts, port 6379 |
| `api/` | `npm run dev` | API, port 4000 |
| `api/` | `npm run apis` | Use instead of `dev`: two API servers behind Caddy |
| `api/` | `npm run worker` | PDFs, QR codes, payment recheck. Without it both stay "Preparing" |
| `api/` | `npm run monitoring` | Prometheus (9090) and Grafana (3000). Optional |
| `api/` | `npm test` | Needs Postgres and Valkey |
| `api/` | `npm run load` | Needs API and worker running. Also run with `LOAD_SHOPS=500` |
| `api/` | `npm run load:fair` | Queue fairness between shops. Needs only Postgres |
| `api/` | `npm run load:failover` | A release and a crash with two API servers. Needs Postgres, Valkey, Caddy |
| `api/` | `npm run load:scale` | Autoscaler. Needs only Postgres |
| `web/` | `npm run dev` | Web, port 5173 |
| both | `npm run typecheck` | |

Before finishing: typecheck the app you changed. For `api/`, run the tests; for create, queue or payment changes, run both load tests; for queue changes, also `load:fair`. For `web/`, check the page at phone and desktop widths.

## Rules that must hold

- **Money is integer paise.** Never store or send decimals.
- **Only `markPaid` (`api/src/payments.ts`) marks an invoice PAID:** after the gateway confirms, or when the owner records cash. The browser never decides it.
- **Cash and gateway payments stay distinguishable** (`paidVia`). Always show cash as cash.
- **An issued invoice never changes.** The seller's details are copied onto it (`shopOf` in `api/src/invoices.ts`); never read them from `businesses`.
- **Creating an invoice never waits for the PDF, QR or WhatsApp.** They are queued in the same DB transaction as the invoice.
- **Shops take turns in the queue.** Job priority drops with each invoice the shop has waiting (`createInvoice`). Don't swap this for `groupConcurrency`: part-full batches make the worker pause.
- **The API keeps nothing in memory that another server needs.** Shared state goes in Postgres or Valkey.
- **Workers × their DB connections, plus each API server's, must stay under Postgres's limit (100).** Check before raising `WORKERS_MAX` or a pool size.
- **Jobs must be safe to run twice.** The queue retries them.
- **Creates queue per shop and are capped below the DB pool** (`api/src/invoices.ts`), including their login check. Without this, a burst stalls every shop.
- **The free limit blocks only new invoices,** never viewing old ones.
- **Never rate limit the payment webhook.** Limits are in `api/src/rate-limit.ts`; if Valkey is down, requests are counted in memory, never refused for that reason.
- **Metric labels never hold a shop, invoice or phone.** Use route patterns and queue names. `/metrics` stays off the public port.
- **Verify webhook signatures on the raw body.**
- **Never drop a confirmed payment.** If it can't settle the invoice, save it with a `review_reason`.
- **Public endpoints return no internal ids and no customer phone.**

## Changing things

- **Endpoint:** update `doc/API.md`, `api/src/types.ts` and `web/src/types.ts` together. Nothing checks this automatically.
- **Totals or GST:** `api/src/totals.ts` decides the saved total; `web/src/totals.ts` is the form preview. Keep them the same.
- **Database:** add a new numbered file in `api/migrations/`. Never edit one that has already run.
- **Real gateway:** replace the functions in `api/src/gateway.ts`.

## Web conventions

- React, `react-router`, Tailwind v4, shadcn/ui. Add components with `npx shadcn@latest add <name>` in `web/`.
- `src/components/ui/` is shadcn code adjusted for touch: 48 px buttons and inputs. Keep that when adding more.
- Colours are variables in `src/index.css`. Use tokens such as `bg-primary`, not hex values.
- Design for phones first; use `md:` for desktop. `<Screen wide>` gives the wider desktop layout.
