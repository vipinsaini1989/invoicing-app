import type { ReactNode } from "react";
import { Link } from "react-router";
import { formatPaise } from "./money.ts";
import type { InvoiceItem, PaymentStatus, PdfStatus } from "./types.ts";

export function Screen(props: { title?: ReactNode; back?: string; action?: ReactNode; footer?: ReactNode; children: ReactNode }) {
  return (
    <div className="screen">
      {props.title && (
        <header className="topbar">
          {props.back && (
            <Link to={props.back} className="back" aria-label="Back">
              ←
            </Link>
          )}
          <h1>{props.title}</h1>
          {props.action}
        </header>
      )}
      <main>{props.children}</main>
      {props.footer && <footer className="bottombar">{props.footer}</footer>}
    </div>
  );
}

export function PaymentBadge({ status }: { status: PaymentStatus }) {
  return <span className={`badge ${status === "PAID" ? "good" : "due"}`}>{status === "PAID" ? "Paid" : "Unpaid"}</span>;
}

const PDF_LABEL: Record<PdfStatus, string> = { PREPARING: "PDF: Preparing", RETRYING: "PDF: Retrying", READY: "PDF: Ready" };
export function PdfBadge({ status }: { status: PdfStatus }) {
  return <span className={`badge ${status === "READY" ? "good" : ""}`}>{PDF_LABEL[status]}</span>;
}

export function LoadState({ error, retry }: { error: Error | null; retry: () => void }) {
  if (!error) return <p className="muted center" role="status">Loading…</p>;
  return (
    <div className="center" role="alert">
      <p>{error.message}</p>
      <button className="secondary" onClick={retry}>Try again</button>
    </div>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  return children ? <p className="error" role="alert">{children}</p> : null;
}

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export function ItemsTable(props: { items: InvoiceItem[]; subtotalPaise: number; taxPaise: number; totalPaise: number }) {
  return (
    <div className="items">
      {props.items.map((item, i) => (
        <div className="row" key={i}>
          <div className="grow">
            <div className="wrap">{item.name}</div>
            <div className="muted small">{item.qty} × {formatPaise(item.pricePaise)}</div>
          </div>
          <div className="num">{formatPaise(item.amountPaise)}</div>
        </div>
      ))}
      {props.taxPaise > 0 && (
        <>
          <div className="row muted"><span className="grow">Subtotal</span><span className="num">{formatPaise(props.subtotalPaise)}</span></div>
          <div className="row muted"><span className="grow">GST ({props.items[0]?.taxRatePercent}%)</span><span className="num">{formatPaise(props.taxPaise)}</span></div>
        </>
      )}
      <div className="row total"><span className="grow">Total</span><span className="num">{formatPaise(props.totalPaise)}</span></div>
    </div>
  );
}
