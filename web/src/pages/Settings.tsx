import { type FormEvent, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api, session } from "@/api.ts";
import { LoadState } from "@/components/load-state";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useLoad } from "@/useLoad.ts";

export function Settings() {
  const navigate = useNavigate();
  const { data, setData, error, retry } = useLoad(() => api.me(), []);
  const [form, setForm] = useState({ name: "", gstin: "", address: "", tax: "" });
  const [message, setMessage] = useState("");
  const [saveError, setSaveError] = useState("");
  const [busy, setBusy] = useState(false);
  const [planBusy, setPlanBusy] = useState(false);
  const [planError, setPlanError] = useState("");

  useEffect(() => {
    if (!data) return;
    const b = data.business;
    setForm({ name: b.name, gstin: b.gstin ?? "", address: b.address ?? "", tax: String(b.taxRatePercent) });
  }, [data?.business.id]); // Only on load, so changing plan keeps unsaved edits.

  if (!data) return <Screen title="Settings" back="/invoices"><LoadState error={error} retry={retry} /></Screen>;
  const { business, usage } = data;
  const set = (change: Partial<typeof form>) => {
    setForm({ ...form, ...change });
    setMessage("");
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setSaveError("");
    setMessage("");
    try {
      await api.updateMe({
        name: form.name,
        gstin: form.gstin.trim() || null,
        address: form.address.trim() || null,
        taxRatePercent: Number(form.tax),
      });
      setMessage("Saved");
    } catch (err) {
      setSaveError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function changePlan() {
    setPlanBusy(true);
    setPlanError("");
    try {
      setData(await api.changePlan({ plan: business.plan === "FREE" ? "PAID" : "FREE" }));
    } catch (err) {
      setPlanError((err as Error).message);
    } finally {
      setPlanBusy(false);
    }
  }
  async function logout() {
    await api.logout().catch(() => {});
    session.clear();
    navigate("/login", { replace: true });
  }

  return (
    <Screen title="Settings" back="/invoices">
      <Card>
        <CardContent>
          <form onSubmit={save}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="name">Shop name</FieldLabel>
                <Input id="name" required maxLength={100} value={form.name} onChange={(e) => set({ name: e.target.value })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="address">Address (optional)</FieldLabel>
                <Textarea id="address" rows={2} maxLength={300} value={form.address} onChange={(e) => set({ address: e.target.value })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="gstin">GSTIN (optional)</FieldLabel>
                <Input id="gstin" maxLength={15} autoCapitalize="characters" value={form.gstin}
                  onChange={(e) => set({ gstin: e.target.value.toUpperCase() })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="tax">GST rate (%)</FieldLabel>
                <Input id="tax" type="number" inputMode="decimal" required min="0" max="40" step="0.01" value={form.tax}
                  onChange={(e) => set({ tax: e.target.value })} />
                <FieldDescription>GST is added to new invoices only when a GSTIN is saved.</FieldDescription>
              </Field>
              {saveError && <FieldError>{saveError}</FieldError>}
              {message && <p role="status" className="text-success-foreground">{message}</p>}
              <Button type="submit" disabled={busy}>Save</Button>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{business.plan === "FREE" ? "Free plan" : "Paid plan"}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 text-base">
          <p>
            {usage.monthlyLimit
              ? `${usage.invoicesThisMonth} of ${usage.monthlyLimit} free invoices used this month`
              : `${usage.invoicesThisMonth} invoices this month, no limit`}
          </p>
          {planError && <FieldError>{planError}</FieldError>}
          <Button variant={business.plan === "FREE" ? "default" : "outline"} disabled={planBusy} onClick={changePlan}>
            {business.plan === "FREE" ? "Upgrade to Paid" : "Switch to Free"}
          </Button>
          <p className="text-sm text-muted-foreground">
            {business.plan === "FREE"
              ? "Paid: no invoice limit, and receipts are sent on WhatsApp. Demo: no money is charged."
              : "On Free, you can still see all your invoices. The monthly limit applies only to new ones."}
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Payments</CardTitle>
        </CardHeader>
        <CardContent className="text-base text-muted-foreground">Demo gateway connected. No setup needed.</CardContent>
      </Card>
      <Button variant="ghost" onClick={logout}>Log out</Button>
    </Screen>
  );
}
