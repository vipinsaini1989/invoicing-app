import { type FormEvent, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api, session } from "../api.ts";
import { ErrorText, LoadState, Screen } from "../ui.tsx";
import { useLoad } from "../useLoad.ts";

export function Settings() {
  const navigate = useNavigate();
  const { data, error, retry } = useLoad(() => api.me(), []);
  const [form, setForm] = useState({ name: "", gstin: "", address: "", tax: "" });
  const [message, setMessage] = useState("");
  const [saveError, setSaveError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!data) return;
    const b = data.business;
    setForm({ name: b.name, gstin: b.gstin ?? "", address: b.address ?? "", tax: String(b.taxRatePercent) });
  }, [data]);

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
  async function logout() {
    await api.logout().catch(() => {});
    session.clear();
    navigate("/login", { replace: true });
  }

  return (
    <Screen title="Settings" back="/invoices">
      <form className="card" onSubmit={save}>
        <label>Shop name<input required maxLength={100} value={form.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label>Address (optional)<textarea rows={2} maxLength={300} value={form.address} onChange={(e) => set({ address: e.target.value })} /></label>
        <label>GSTIN (optional)<input maxLength={15} autoCapitalize="characters" value={form.gstin} onChange={(e) => set({ gstin: e.target.value.toUpperCase() })} /></label>
        <label>
          GST rate (%)
          <input type="number" inputMode="decimal" required min="0" max="40" step="0.01" value={form.tax} onChange={(e) => set({ tax: e.target.value })} />
        </label>
        <p className="muted small">GST is added to new invoices only when a GSTIN is saved.</p>
        <ErrorText>{saveError}</ErrorText>
        {message && <p role="status">{message}</p>}
        <button disabled={busy}>Save</button>
      </form>
      <section className="card">
        <h2>{business.plan === "FREE" ? "Free plan" : "Paid plan"}</h2>
        <p>
          {usage.invoicesThisMonth} {usage.monthlyLimit ? `of ${usage.monthlyLimit} ` : ""}invoices used this month
        </p>
      </section>
      <section className="card">
        <h2>Payments</h2>
        <p className="muted">Demo gateway connected. No setup needed.</p>
      </section>
      <button className="plain" onClick={logout}>Log out</button>
    </Screen>
  );
}
