import type {
  ApiError,
  Business,
  ChangePlanRequest,
  CreateInvoiceRequest,
  ErrorCode,
  FakeOrder,
  FakePayRequest,
  Invoice,
  ListInvoicesResponse,
  LoginRequest,
  LoginResponse,
  MeResponse,
  PublicInvoice,
  SuggestionsResponse,
  UpdateBusinessRequest,
} from "./types.ts";

const TOKEN_KEY = "token";
export const session = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token: string) => localStorage.setItem(TOKEN_KEY, token),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

export class RequestError extends Error {
  constructor(
    readonly code: ErrorCode | "network",
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = session.get();
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: {
        ...(body !== undefined && { "content-type": "application/json" }),
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new RequestError("network", "No connection. Check your internet and try again.");
  }
  if (res.ok) return res.status === 204 ? (undefined as T) : res.json();
  const error = ((await res.json().catch(() => null)) as ApiError | null)?.error;
  if (error?.code === "unauthorized") {
    session.clear();
    location.assign("/login");
  }
  throw new RequestError(error?.code ?? "network", error?.message ?? "Can't reach the server. Please try again.");
}

const id = encodeURIComponent;

export const api = {
  requestOtp: (phone: string) => request<void>("POST", "/auth/otp", { phone }),
  login: (body: LoginRequest) => request<LoginResponse>("POST", "/auth/login", body),
  logout: () => request<void>("POST", "/auth/logout"),
  me: () => request<MeResponse>("GET", "/me"),
  changePlan: (body: ChangePlanRequest) => request<MeResponse>("POST", "/me/plan", body),
  updateMe: (body: UpdateBusinessRequest) => request<Business>("PATCH", "/me", body),
  createInvoice: (body: CreateInvoiceRequest) => request<Invoice>("POST", "/invoices", body),
  listInvoices: (cursor?: string) => request<ListInvoicesResponse>("GET", `/invoices${cursor ? `?cursor=${id(cursor)}` : ""}`),
  getInvoice: (invoiceId: string) => request<Invoice>("GET", `/invoices/${id(invoiceId)}`),
  markCash: (invoiceId: string) => request<Invoice>("POST", `/invoices/${id(invoiceId)}/cash`),
  suggestions: () => request<SuggestionsResponse>("GET", "/suggestions"),
  publicInvoice: (token: string) => request<PublicInvoice>("GET", `/public/${id(token)}`),
  pdfUrl: (token: string) => `/api/public/${id(token)}/pdf`,
  fakeOrder: (orderId: string) => request<FakeOrder>("GET", `/fake-gateway/orders/${id(orderId)}`),
  fakePay: (orderId: string, body: FakePayRequest) =>
    request<FakeOrder>("POST", `/fake-gateway/orders/${id(orderId)}/pay`, body),
};
