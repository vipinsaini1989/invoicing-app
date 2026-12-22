# API contract

This file is the contract. Each app keeps its own types: [`api/src/types.ts`](../api/src/types.ts) and [`web/src/types.ts`](../web/src/types.ts).

- Money: integer **paise**. Time: ISO 8601 UTC.
- Seller endpoints need `Authorization: Bearer <token>`.
- Errors: `{ "error": { "code": "free_limit_reached", "message": "..." } }`
- `429 rate_limited` with a `Retry-After` header (seconds) when over a limit:

| Limit | Counted by | Endpoints |
|---|---|---|
| 5 per 10 min each | phone | `POST /auth/otp`, `POST /auth/login`; a correct OTP clears the count |
| 100 per 10 min | IP | both of the above, together |
| 600 per min | IP | `GET /public/:token` and its PDF |
| 600 per min | shop | `POST /invoices` |

- In dev the web app calls these under `/api` (Vite strips the prefix).

## Core endpoints

### POST /invoices
Request `CreateInvoiceRequest`:
```json
{
  "idempotencyKey": "0b8f6a52-6f0e-4a53-9f0a-2f1f7f6f4c11",
  "customer": { "name": "Ravi", "phone": "9876543210" },
  "items": [{ "name": "Rice 1kg", "qty": 2, "pricePaise": 6000 }]
}
```
Response `Invoice`: `201` when created, `200` when the key was already used (same invoice returned).
Errors: `400 invalid_request`, `403 free_limit_reached`.
The PDF and QR are made in the background; the response has `pdfStatus` and `qrStatus` = `PREPARING`.

### GET /invoices/:id
Response `Invoice`. Poll it for PDF, QR and payment changes. `404 not_found` for another shop's invoice.

### POST /invoices/:id/cash
No body. Records the full amount as cash, on the owner's word, and responds with the `Invoice` (`paidVia` = `CASH`).
Safe to repeat. An invoice that is already paid stays as it was, so check `paidVia`. `404 not_found` for another shop's invoice.

### GET /public/:token
No auth. Response `PublicInvoice` (no internal ids, no customer phone).

### POST /webhooks/payment
Header `x-gateway-signature`: hex HMAC-SHA256 of the raw body. Request `PaymentWebhook`:
```json
{ "event": "payment.captured", "orderId": "order_x", "paymentId": "pay_x", "amountPaise": 12000, "method": "upi" }
```
Response `200 { "status": ... }`:

| Status | Meaning |
|---|---|
| `recorded` | Saved, invoice marked paid |
| `duplicate` | Already saved, nothing changed |
| `needs_review` | Saved with a `review_reason`: `WRONG_AMOUNT` (invoice stays unpaid) or `ALREADY_PAID` |
| `ignored` | Any other signed event, such as `payment.failed` |

Errors: `400 invalid_request`, `401 bad_signature`, `404 not_found` (unknown order).

## Supporting endpoints

| Endpoint | Request → Response |
|---|---|
| `POST /auth/otp` | `RequestOtpRequest` → `204` |
| `POST /auth/login` | `LoginRequest` → `LoginResponse`; `401 wrong_otp`, `422 shop_name_required` |
| `POST /auth/logout` | → `204` |
| `GET /me` | → `MeResponse` |
| `POST /me/plan` | `ChangePlanRequest` → `MeResponse`. Demo only: no payment is taken |
| `PATCH /me` | `UpdateBusinessRequest` → `Business` |
| `GET /invoices?cursor=&limit=` | → `ListInvoicesResponse`, newest first |
| `GET /suggestions` | → `SuggestionsResponse` (recent customers and items) |
| `GET /public/:token/pdf` | → PDF file; `409 not_ready` |
| `GET /health` | → `{ "ok": true }`; `503 { "ok": false }` when the database is unreachable or the server is about to stop |

## Fake gateway (demo only)

| Endpoint | Request → Response |
|---|---|
| `GET /fake-gateway/orders/:orderId` | → `FakeOrder` |
| `POST /fake-gateway/orders/:orderId/pay` | `FakePayRequest` → `FakeOrder`; signs and sends the webhook |
