import { useState } from "react";
import { Link, Navigate } from "react-router";
import { formatPaise } from "@invoicing/shared";
import { api } from "../api.ts";
import { ErrorText, formatDate, LoadState, PaymentBadge, Screen } from "../ui.tsx";
import { useLoad } from "../useLoad.ts";

export function InvoiceList() {
  const { data, setData, error, retry } = useLoad(() => api.listInvoices(), []);
  const [moreError, setMoreError] = useState("");
  const [busy, setBusy] = useState(false);

  if (data?.invoices.length === 0) return <Navigate to="/invoices/new" replace />;

  async function loadMore() {
    if (!data?.nextCursor) return;
    setBusy(true);
    setMoreError("");
    try {
      const next = await api.listInvoices(data.nextCursor);
      setData({ ...next, invoices: [...data.invoices, ...next.invoices] });
    } catch (err) {
      setMoreError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      title="Invoices"
      action={<Link className="button plain" to="/settings">Settings</Link>}
      footer={<Link className="button" to="/invoices/new">New invoice</Link>}
    >
      {!data ? (
        <LoadState error={error} retry={retry} />
      ) : (
        <>
          <div>
            <div className="big num">{formatPaise(data.unpaidTotalPaise)}</div>
            <div className="muted">unpaid</div>
          </div>
          <ul className="list">
            {data.invoices.map((i) => (
              <li key={i.id}>
                <Link to={`/invoices/${i.id}`}>
                  <div className="grow">
                    <div className="wrap">{i.customerName}</div>
                    <div className="muted small">{i.number} · {formatDate(i.createdAt)}</div>
                  </div>
                  <div className="end">
                    <span className="num">{formatPaise(i.totalPaise)}</span>
                    <PaymentBadge status={i.paymentStatus} />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          <ErrorText>{moreError}</ErrorText>
          {data.nextCursor && <button className="secondary" disabled={busy} onClick={loadMore}>Show older invoices</button>}
        </>
      )}
    </Screen>
  );
}
