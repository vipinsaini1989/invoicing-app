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
      action={<Button asChild variant="ghost"><Link to="/settings">Settings</Link></Button>}
      footer={<Button asChild><Link to="/invoices/new"><PlusIcon />New invoice</Link></Button>}
    >
      {!data ? (
        <LoadState error={error} retry={retry} />
      ) : (
        <>
          <div>
            <div className="text-3xl font-bold tabular-nums">{formatPaise(data.unpaidTotalPaise)}</div>
            <div className="text-muted-foreground">unpaid</div>
          </div>
          <Card className="py-0">
            <ul className="divide-y text-base">
              {data.invoices.map((i) => (
                <li key={i.id}>
                  <Link to={`/invoices/${i.id}`} className="flex gap-3 px-4 py-3 outline-none hover:bg-accent/50 focus-visible:bg-accent">
                    <div className="min-w-0 flex-1">
                      <div className="wrap-anywhere">{i.customerName}</div>
                      <div className="text-sm text-muted-foreground">{i.number} · {formatDate(i.createdAt)}</div>
                    </div>
                    <div className="grid justify-items-end gap-1">
                      <span className="tabular-nums">{formatPaise(i.totalPaise)}</span>
                      <PaymentBadge status={i.paymentStatus} />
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
