// Shapes the API sends and accepts. Contract: ../../doc/API.md
/** All money is an integer number of paise. All timestamps are ISO 8601 UTC. */

export type PaymentStatus = "UNPAID" | "PAID";
/** How a PAID invoice was paid: confirmed by the gateway, or cash marked by the shop owner. */
export type PaidVia = "ONLINE" | "CASH";
export type PdfStatus = "PREPARING" | "RETRYING" | "READY";
export type QrStatus = "PREPARING" | "READY";
export type Plan = "FREE" | "PAID";

export interface ApiError {
  error: { code: ErrorCode; message: string };
}
export type ErrorCode =
  | "invalid_request"
  | "unauthorized"
  | "not_found"
  | "wrong_otp"
  | "shop_name_required"
  | "free_limit_reached"
  | "bad_signature"
  | "not_ready"
  | "rate_limited"
  | "internal";

// ---- Auth and shop ----
export interface RequestOtpRequest {
  phone: string;
}
export interface LoginRequest {
  phone: string;
  otp: string;
  /** Required the first time a phone number logs in. */
  shopName?: string;
}
export interface Business {
  id: string;
  name: string;
  phone: string;
  gstin: string | null;
  address: string | null;
  /** Applied to every item once a GSTIN is set. */
  taxRatePercent: number;
  plan: Plan;
}
export interface LoginResponse {
  token: string;
  business: Business;
}
export interface MeResponse {
  business: Business;
  usage: { invoicesThisMonth: number; monthlyLimit: number | null };
}
export interface ChangePlanRequest {
  plan: Business["plan"];
}
export interface UpdateBusinessRequest {
  name?: string;
  gstin?: string | null;
  address?: string | null;
  taxRatePercent?: number;
}

// ---- Invoices ----
export interface InvoiceItemInput {
  name: string;
  /** Up to 3 decimals, e.g. 1.5 kg. */
  qty: number;
  pricePaise: number;
}
export interface CreateInvoiceRequest {
  /** Generated once when the form opens; retries reuse it. */
  idempotencyKey: string;
  customer: { name: string; phone: string };
  items: InvoiceItemInput[];
}
export interface InvoiceItem extends InvoiceItemInput {
  taxRatePercent: number;
  /** qty x price, before tax. */
  amountPaise: number;
  taxPaise: number;
}
export interface InvoiceSummary {
  id: string;
  number: string;
  createdAt: string;
  customerName: string;
  totalPaise: number;
  paymentStatus: PaymentStatus;
  /** Null while unpaid. */
  paidVia: PaidVia | null;
  pdfStatus: PdfStatus;
}
export interface Invoice extends InvoiceSummary {
  customerPhone: string;
  items: InvoiceItem[];
  subtotalPaise: number;
  taxPaise: number;
  paidAt: string | null;
  qrStatus: QrStatus;
  /** SVG markup, null until qrStatus is READY. */
  qrSvg: string | null;
  /** Used in the customer link /i/:publicToken. */
  publicToken: string;
}
export interface ListInvoicesResponse {
  invoices: InvoiceSummary[];
  /** Pass as ?cursor= for the next page; null on the last page. */
  nextCursor: string | null;
  unpaidTotalPaise: number;
}
export interface SuggestionsResponse {
  customers: { name: string; phone: string }[];
  items: { name: string; pricePaise: number }[];
}

// ---- Customer page ----
export interface PublicInvoice {
  shop: { name: string; phone: string; gstin: string | null; address: string | null };
  number: string;
  createdAt: string;
  customerName: string;
  items: InvoiceItem[];
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  paymentStatus: PaymentStatus;
  /** Null while unpaid. */
  paidVia: PaidVia | null;
  paidAt: string | null;
  pdfStatus: PdfStatus;
  /** Gateway checkout page; null while the order is being prepared. */
  payUrl: string | null;
}

// ---- Payment webhook ----
export interface PaymentWebhook {
  event: "payment.captured";
  orderId: string;
  paymentId: string;
  amountPaise: number;
  method: string;
}
export interface WebhookResponse {
  /** needs_review: the money is saved, but the invoice was not marked paid by it. */
  status: "recorded" | "duplicate" | "needs_review" | "ignored";
}

// ---- Fake gateway (demo only) ----
export interface FakeOrder {
  orderId: string;
  amountPaise: number;
  status: "CREATED" | "PAID";
}
export interface FakePayRequest {
  /** Simulates a lost webhook; the recheck job must then recover the payment. */
  dropWebhook?: boolean;
}
