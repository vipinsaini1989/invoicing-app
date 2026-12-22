import { useParams } from "react-router";
import { formatPaise } from "../money.ts";
import type { Invoice } from "../types.ts";
import { api } from "../api.ts";
import { formatDate, ItemsTable, LoadState, PaymentBadge, PdfBadge, Screen } from "../ui.tsx";
import { useLoad } from "../useLoad.ts";

// Quick while files are being made, slower while waiting for the customer to pay.
const pollMs = (i: Invoice) => (i.pdfStatus !== "READY" || i.qrStatus !== "READY" ? 1000 : i.paymentStatus === "UNPAID" ? 3000 : null);

function whatsappUrl(i: Invoice) {
  const link = `${location.origin}/i/${i.publicToken}`;
  const text = `Hi ${i.customerName}, here is your invoice ${i.number} for ${formatPaise(i.totalPaise)}: ${link}`;
  return `https://wa.me/91${i.customerPhone}?text=${encodeURIComponent(text)}`;
}

export function InvoicePage() {
  const { id = "" } = useParams();
  const { data: invoice, error, retry } = useLoad(() => api.getInvoice(id), [id], pollMs);
  if (!invoice) return <Screen title="Invoice" back="/invoices"><LoadState error={error} retry={retry} /></Screen>;

  const paid = invoice.paymentStatus === "PAID";
  return (
    <Screen
      title={invoice.number}
      back="/invoices"
      footer={
        <>
          <a className="button" href={whatsappUrl(invoice)} target="_blank" rel="noreferrer">Share on WhatsApp</a>
          {invoice.pdfStatus === "READY" ? (
            <a className="button secondary" href={api.pdfUrl(invoice.publicToken)} target="_blank" rel="noreferrer">Download PDF</a>
          ) : (
            <button className="secondary" disabled>PDF is being prepared</button>
          )}
        </>
      }
    >
      <div className="badges" aria-live="polite">
        <PaymentBadge status={invoice.paymentStatus} />
        <PdfBadge status={invoice.pdfStatus} />
      </div>
      {paid ? (
        <div className="paid-mark">
          <div className="big num">{formatPaise(invoice.totalPaise)}</div>
          <div>Paid on {formatDate(invoice.paidAt!)}</div>
        </div>
      ) : (
        <section className="card">
          {invoice.qrSvg ? (
            // Markup made by our own worker from the payment link, never from user text.
            <div className="qr" role="img" aria-label="Payment QR code" dangerouslySetInnerHTML={{ __html: invoice.qrSvg }} />
          ) : (
            <div className="qr waiting">Preparing QR…</div>
          )}
          <p style={{ textAlign: "center" }}>Customer scans to pay <strong className="num">{formatPaise(invoice.totalPaise)}</strong></p>
        </section>
      )}
      <section className="card">
        <div>
          <h2 className="wrap">{invoice.customerName}</h2>
          <p className="muted small">{invoice.customerPhone} · {formatDate(invoice.createdAt)}</p>
        </div>
        <ItemsTable {...invoice} />
      </section>
    </Screen>
  );
}
