import { useParams, useSearchParams } from "react-router";
import { formatPaise } from "@/money.ts";
import { api } from "@/api.ts";
import { ItemsTable } from "@/components/items-table";
import { LoadState } from "@/components/load-state";
import { PaidNotice } from "@/components/paid-notice";
import { Screen } from "@/components/screen";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate } from "@/date.ts";
import { useLoad } from "@/useLoad.ts";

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
            <Button disabled={!invoice.payUrl} onClick={goPay}>
              {invoice.payUrl ? `Pay ${formatPaise(invoice.totalPaise)}` : "Preparing payment…"}
            </Button>
          )}
          {invoice.pdfStatus === "READY" && (
            <Button asChild variant="outline">
              <a href={api.pdfUrl(token)} target="_blank" rel="noreferrer">Download PDF</a>
            </Button>
          )}
        </>
      }
    >
      <div className="empty:hidden" aria-live="polite">
        {paid ? (
          <PaidNotice totalPaise={invoice.totalPaise} paidAt={invoice.paidAt!} via={invoice.paidVia} />
        ) : returnedFromPayment ? (
          <Alert variant="warning" role="status">
            <AlertTitle>Confirming payment…</AlertTitle>
            <AlertDescription>
              This can take a few minutes. You don't need to pay again if money has left your account.
            </AlertDescription>
          </Alert>
        ) : null}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Invoice {invoice.number}</CardTitle>
          <CardDescription className="wrap-anywhere">For {invoice.customerName} · {formatDate(invoice.createdAt)}</CardDescription>
        </CardHeader>
        <CardContent>
          <ItemsTable {...invoice} />
        </CardContent>
      </Card>
      <p className="text-sm wrap-anywhere text-muted-foreground">
        {invoice.shop.address && <>{invoice.shop.address}<br /></>}
        Phone: <a className="text-primary underline" href={`tel:+91${invoice.shop.phone}`}>{invoice.shop.phone}</a>
        {invoice.shop.gstin && <><br />GSTIN: {invoice.shop.gstin}</>}
      </p>
      {returnedFromPayment && !paid && (
        <Button asChild variant="link"><a href={`/i/${token}`}>I haven't paid yet</a></Button>
      )}
    </Screen>
  );
}
