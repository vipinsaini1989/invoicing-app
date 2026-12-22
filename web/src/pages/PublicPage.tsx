import { useParams, useSearchParams } from "react-router";
import { formatPaise } from "@invoicing/shared";
import { api } from "../api.ts";
import { formatDate, ItemsTable, LoadState, Screen } from "../ui.tsx";
import { useLoad } from "../useLoad.ts";

export function PublicPage() {
  const { token = "" } = useParams();
  const [search] = useSearchParams();
  // Only changes the wording. Paid always comes from the server.
  const returnedFromPayment = search.has("confirming");
  const { data: invoice, error, retry } = useLoad(() => api.publicInvoice(token), [token], (i) =>
    i.paymentStatus === "PAID" && i.pdfStatus === "READY" ? null : returnedFromPayment || !i.payUrl ? 1500 : 5000,
  );
  if (!invoice) return <Screen><LoadState error={error} retry={retry} /></Screen>;

  const paid = invoice.paymentStatus === "PAID";
  const goPay = () => {
    // Lets the checkout page send the customer back here.
    sessionStorage.setItem("returnTo", `/i/${token}?confirming`);
    location.assign(invoice.payUrl!);
  };
  return (
    <Screen
      title={invoice.shop.name}
      footer={
        <>
          {!paid && !returnedFromPayment && (
            <button disabled={!invoice.payUrl} onClick={goPay}>
              {invoice.payUrl ? `Pay ${formatPaise(invoice.totalPaise)}` : "Preparing payment…"}
            </button>
          )}
          {invoice.pdfStatus === "READY" && (
            <a className="button secondary" href={api.pdfUrl(token)} target="_blank" rel="noreferrer">Download PDF</a>
          )}
        </>
      }
    >
      <div aria-live="polite">
        {paid ? (
          <div className="paid-mark">
            <div className="big num">{formatPaise(invoice.totalPaise)}</div>
            <div>Paid on {formatDate(invoice.paidAt!)}</div>
          </div>
        ) : returnedFromPayment ? (
          <div className="notice">
            <strong>Confirming payment…</strong>
            <p className="small">This can take a few minutes. You don't need to pay again if money has left your account.</p>
          </div>
        ) : null}
      </div>
      <section className="card">
        <div>
          <h2>Invoice {invoice.number}</h2>
          <p className="muted small wrap">For {invoice.customerName} · {formatDate(invoice.createdAt)}</p>
        </div>
        <ItemsTable {...invoice} />
      </section>
      <p className="muted small wrap">
        {invoice.shop.address && <>{invoice.shop.address}<br /></>}
        Phone: <a href={`tel:+91${invoice.shop.phone}`}>{invoice.shop.phone}</a>
        {invoice.shop.gstin && <><br />GSTIN: {invoice.shop.gstin}</>}
      </p>
      {returnedFromPayment && !paid && <a href={`/i/${token}`}>I haven't paid yet</a>}
    </Screen>
  );
}
