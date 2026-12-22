import { useState } from "react";
import { useParams } from "react-router";
import { formatPaise } from "@invoicing/shared";
import { api } from "../api.ts";
import { ErrorText, LoadState, Screen } from "../ui.tsx";
import { useLoad } from "../useLoad.ts";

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
      <section className="card">
        <p className="muted">No real money moves on this page.</p>
        <div className="big num">{formatPaise(order.amountPaise)}</div>
        {order.status === "PAID" ? (
          <p>Payment sent. The shop's screen updates once it is confirmed.</p>
        ) : (
          <>
            <label className="check">
              <input type="checkbox" checked={dropWebhook} onChange={(e) => setDropWebhook(e.target.checked)} />
              Lose the webhook (the recheck job confirms it in 1–2 minutes)
            </label>
            <ErrorText>{payError}</ErrorText>
            <button disabled={busy} onClick={pay}>{busy ? "Paying…" : "Pay"}</button>
          </>
        )}
      </section>
    </Screen>
  );
}
