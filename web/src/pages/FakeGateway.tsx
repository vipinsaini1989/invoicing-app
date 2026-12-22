import { useState } from "react";
import { useParams } from "react-router";
import { formatPaise } from "@/money.ts";
import { api } from "@/api.ts";
import { LoadState } from "@/components/load-state";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { useLoad } from "@/useLoad.ts";

/** Stands in for the payment provider's checkout page. */
export function FakeGateway() {
  const { orderId = "" } = useParams();
  const { data: order, setData, error, retry } = useLoad(() => api.fakeOrder(orderId), [orderId]);
  const [dropWebhook, setDropWebhook] = useState(false);
  const [payError, setPayError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!order) return <Screen title="Demo payment"><LoadState error={error} retry={retry} /></Screen>;

  async function pay() {
    setBusy(true);
    setPayError("");
    try {
      const paid = await api.fakePay(orderId, { dropWebhook });
      const returnTo = sessionStorage.getItem("returnTo");
      sessionStorage.removeItem("returnTo");
      if (returnTo) location.replace(returnTo);
      else setData(paid);
    } catch (err) {
      setPayError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Screen title="Demo payment">
      <Card>
        <CardContent className="grid gap-4 text-base">
          <p className="text-muted-foreground">No real money moves on this page.</p>
          <div className="text-3xl font-bold tabular-nums">{formatPaise(order.amountPaise)}</div>
          {order.status === "PAID" ? (
            <p>Payment sent. The shop's screen updates once it is confirmed.</p>
          ) : (
            <>
              <Field orientation="horizontal">
                <Checkbox id="drop" checked={dropWebhook} onCheckedChange={(checked) => setDropWebhook(checked === true)} />
                <FieldLabel htmlFor="drop" className="font-normal">
                  Lose the webhook (the recheck job confirms it in 1–2 minutes)
                </FieldLabel>
              </Field>
              {payError && <FieldError>{payError}</FieldError>}
              <Button disabled={busy} onClick={pay}>{busy ? "Paying…" : "Pay"}</Button>
            </>
          )}
        </CardContent>
      </Card>
    </Screen>
  );
}
