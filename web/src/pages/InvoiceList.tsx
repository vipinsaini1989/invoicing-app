import { useState } from "react";
import { PlusIcon } from "lucide-react";
import { Link, Navigate } from "react-router";
import { formatPaise } from "@/money.ts";
import { api } from "@/api.ts";
import { LoadState } from "@/components/load-state";
import { Screen } from "@/components/screen";
import { PaymentBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FieldError } from "@/components/ui/field";
import { formatDate } from "@/date.ts";
import { useLoad } from "@/useLoad.ts";

// Desktop columns: number, customer, date, amount, status.
const DESKTOP_ROW = "md:grid md:grid-cols-[8rem_1fr_8rem_9rem_6rem] md:items-center md:gap-4";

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
      wide
      title="Invoices"
      action={<Button asChild variant="ghost"><Link to="/settings">Settings</Link></Button>}
      footer={<Button asChild className="md:min-w-44 md:justify-self-end"><Link to="/invoices/new"><PlusIcon />New invoice</Link></Button>}
    >
      {!data ? (
        <LoadState error={error} retry={retry} />
      ) : (
        <>
          <div>
            <div className="text-3xl font-bold tabular-nums">{formatPaise(data.unpaidTotalPaise)}</div>
            <div className="text-muted-foreground">unpaid</div>
          </div>
          <Card className="gap-0 py-0">
            <div className={`hidden border-b px-4 py-3 text-sm font-medium text-muted-foreground ${DESKTOP_ROW}`} aria-hidden>
              <span>Invoice</span>
              <span>Customer</span>
              <span>Date</span>
              <span className="text-right">Amount</span>
              <span className="text-right">Status</span>
            </div>
            <ul className="divide-y text-base">
              {data.invoices.map((i) => (
                <li key={i.id}>
                  <Link to={`/invoices/${i.id}`} className={`flex gap-3 px-4 py-3 outline-none hover:bg-accent/50 focus-visible:bg-accent ${DESKTOP_ROW}`}>
                    {/* md:contents drops the phone's two-line grouping so each value becomes a column. */}
                    <div className="min-w-0 flex-1 md:contents">
                      <div className="min-w-0 wrap-anywhere md:order-2">{i.customerName}</div>
                      <div className="text-sm text-muted-foreground md:contents">
                        <span className="tabular-nums md:order-1">{i.number}</span>
                        <span className="md:hidden"> · </span>
                        <span className="md:order-3">{formatDate(i.createdAt)}</span>
                      </div>
                    </div>
                    <div className="grid justify-items-end gap-1 md:contents">
                      <span className="tabular-nums md:order-4 md:text-right">{formatPaise(i.totalPaise)}</span>
                      <span className="md:order-5 md:text-right"><PaymentBadge status={i.paymentStatus} via={i.paidVia} /></span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
          {moreError && <FieldError>{moreError}</FieldError>}
          {data.nextCursor && <Button variant="outline" disabled={busy} onClick={loadMore}>Show older invoices</Button>}
        </>
      )}
    </Screen>
  );
}
