import { useParams } from "react-router";
import { formatPaise } from "@/money.ts";
import type { Invoice } from "@/types.ts";
import { api } from "@/api.ts";
import { CashButton } from "@/components/cash-button";
import { ItemsTable } from "@/components/items-table";
import { LoadState } from "@/components/load-state";
import { PaidNotice } from "@/components/paid-notice";
import { Screen } from "@/components/screen";
import { PaymentBadge, PdfBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate } from "@/date.ts";
import { useLoad } from "@/useLoad.ts";

// Quick while files are being made, slower while waiting for the customer to pay.
const pollMs = (i: Invoice) => (i.pdfStatus !== "READY" || i.qrStatus !== "READY" ? 1000 : i.paymentStatus === "UNPAID" ? 3000 : null);

function whatsappUrl(i: Invoice) {
  const link = `${location.origin}/i/${i.publicToken}`;
  const text = `Hi ${i.customerName}, here is your invoice ${i.number} for ${formatPaise(i.totalPaise)}: ${link}`;
  return `https://wa.me/91${i.customerPhone}?text=${encodeURIComponent(text)}`;
}

export function InvoicePage() {
  const { id = "" } = useParams();
  const { data: invoice, setData, error, retry } = useLoad(() => api.getInvoice(id), [id], pollMs);
  if (!invoice) return <Screen wide title="Invoice" back="/invoices"><LoadState error={error} retry={retry} /></Screen>;

  const paid = invoice.paymentStatus === "PAID";
  return (
    <Screen
      wide
      title={invoice.number}
      back="/invoices"
      footer={
        <div className="grid gap-2 md:flex md:flex-row-reverse">
          <Button asChild>
            <a href={whatsappUrl(invoice)} target="_blank" rel="noreferrer">Share on WhatsApp</a>
          </Button>
          {invoice.pdfStatus === "READY" ? (
            <Button asChild variant="outline">
              <a href={api.pdfUrl(invoice.publicToken)} target="_blank" rel="noreferrer">Download PDF</a>
            </Button>
          ) : (
            <Button variant="outline" disabled>PDF is being prepared</Button>
          )}
        </div>
      }
    >
      <div className="flex flex-wrap gap-2" aria-live="polite">
        <PaymentBadge status={invoice.paymentStatus} via={invoice.paidVia} />
        <PdfBadge status={invoice.pdfStatus} />
      </div>
      <div className="grid gap-4 md:grid-cols-[20rem_1fr] md:items-start">
        {paid ? (
          <PaidNotice totalPaise={invoice.totalPaise} paidAt={invoice.paidAt!} via={invoice.paidVia} />
        ) : (
          <Card>
            <CardContent className="grid justify-items-center gap-3 text-base">
              {invoice.qrSvg ? (
                // Markup made by our own worker from the payment link, never from user text.
                <div className="size-50 [&_svg]:size-full" role="img" aria-label="Payment QR code" dangerouslySetInnerHTML={{ __html: invoice.qrSvg }} />
              ) : (
                <div className="grid size-50 place-items-center rounded-lg bg-muted text-muted-foreground">Preparing QR…</div>
              )}
              <p>Customer scans to pay <strong className="tabular-nums">{formatPaise(invoice.totalPaise)}</strong></p>
              <CashButton invoice={invoice} onPaid={setData} />
            </CardContent>
          </Card>
        )}
        <Card>
          <CardHeader>
            <CardTitle className="wrap-anywhere">{invoice.customerName}</CardTitle>
            <CardDescription>{invoice.customerPhone} · {formatDate(invoice.createdAt)}</CardDescription>
          </CardHeader>
          <CardContent>
            <ItemsTable {...invoice} />
          </CardContent>
        </Card>
      </div>
    </Screen>
  );
}
