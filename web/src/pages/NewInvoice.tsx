import { type FormEvent, type KeyboardEvent, useRef, useState } from "react";
import { PlusIcon, XIcon } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { formatPaise } from "@/money.ts";
import { calculateTotals, effectiveTaxRate, LIMITS } from "@/totals.ts";
import type { InvoiceItemInput } from "@/types.ts";
import { api, RequestError } from "@/api.ts";
import { Screen } from "@/components/screen";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useLoad } from "@/useLoad.ts";

interface Line {
  key: number;
  name: string;
  qty: string;
  price: string;
  /** Price came from a past invoice, so a new item name may replace it. */
  priceFilled: boolean;
}
const emptyLine = (key: number): Line => ({ key, name: "", qty: "1", price: "", priceFilled: false });
const toItem = (l: Line): InvoiceItemInput => ({
  name: l.name.trim(),
  qty: Number(l.qty) || 0,
  pricePaise: Math.round((Number(l.price) || 0) * 100),
});

// Desktop columns: item, qty, price, amount, remove.
const DESKTOP_ROW = "md:grid-cols-[1fr_6rem_8rem_8rem_2.75rem] md:gap-x-3";

// "any" makes the arrows move by 1 while still allowing 1.5 kg or ₹44.50.
const numberInput = {
  step: "any",
  onKeyDown: (e: KeyboardEvent) => {
    if (["-", "+", "e", "E"].includes(e.key)) e.preventDefault();
  },
};

export function NewInvoice() {
  const navigate = useNavigate();
  // Made once per form, so a double tap or a retry after a lost reply returns the same invoice.
  const [idempotencyKey] = useState(() => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join(""));
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneFilled, setPhoneFilled] = useState(false);
  const [lines, setLines] = useState<Line[]>([emptyLine(0)]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // The form works without these; they only add autocomplete, the GST preview and the limit notice.
  const { data: suggestions } = useLoad(() => api.suggestions(), []);
  const { data: me } = useLoad(() => api.me(), []);

  const totals = calculateTotals(lines.map(toItem), me ? effectiveTaxRate(me.business) : 0);
  const limitReached = !!me?.usage.monthlyLimit && me.usage.invoicesThisMonth >= me.usage.monthlyLimit;

  const addedKey = useRef<number | null>(null);
  function addLine() {
    const key = lines.at(-1)!.key + 1;
    addedKey.current = key;
    setLines((all) => [...all, emptyLine(key)]);
  }
  /** Brings a row the user just added into view, clear of the pinned total, ready to type in. */
  function showAddedRow(row: HTMLDivElement | null, key: number) {
    if (!row || addedKey.current !== key) return;
    addedKey.current = null;
    row.querySelector("input")?.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest" });
  }

  const update = (key: number, change: Partial<Line>) =>
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...change } : l)));

  function changeItemName(line: Line, value: string) {
    const known = suggestions?.items.find((i) => i.name === value);
    const canFill = !line.price || line.priceFilled;
    update(line.key, {
      name: value,
      ...(canFill && { price: known ? String(known.pricePaise / 100) : "", priceFilled: !!known }),
    });
  }
  function changeCustomer(value: string) {
    setName(value);
    const known = suggestions?.customers.find((c) => c.name === value);
    if (!phone || phoneFilled) {
      setPhone(known?.phone ?? "");
      setPhoneFilled(!!known);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const noQty = lines.findIndex((l) => toItem(l).qty <= 0);
    if (noQty >= 0) {
      setError(`Enter a quantity for item ${noQty + 1}`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const invoice = await api.createInvoice({
        idempotencyKey,
        customer: { name: name.trim(), phone },
        items: lines.map(toItem),
      });
      navigate(`/invoices/${invoice.id}`, { replace: true });
    } catch (err) {
      setError(err instanceof RequestError ? err.message : "Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <Screen
        wide
        title="New invoice"
        back="/invoices"
        // A shop with no invoices always lands here, so this is its only way to Settings.
        action={
          me?.usage.invoicesThisMonth === 0 && (
            <Button asChild variant="ghost"><Link to="/settings">Settings</Link></Button>
          )
        }
        footer={
          <>
            {error && <FieldError>{error}</FieldError>}
            <div className="grid gap-2 md:flex md:items-center md:justify-end md:gap-6">
              <div className="flex items-baseline justify-between md:gap-3">
                <span className="text-muted-foreground">
                  {totals.taxPaise > 0 ? `Total with ${formatPaise(totals.taxPaise)} GST` : "Total"}
                </span>
                <strong className="text-xl tabular-nums">{formatPaise(totals.totalPaise)}</strong>
              </div>
              <Button type="submit" className="md:min-w-44" disabled={busy || limitReached}>{busy ? "Creating…" : "Create"}</Button>
            </div>
          </>
        }
      >
        {limitReached && (
          <Alert variant="warning">
            <AlertDescription>
              You have used all {me.usage.monthlyLimit} free invoices this month. Your existing invoices are still available.
            </AlertDescription>
          </Alert>
        )}
        <Card>
          <CardContent>
            <FieldGroup className="gap-4 md:grid md:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="customer">Customer name</FieldLabel>
                <Input id="customer" list="customers" autoFocus required maxLength={100} autoComplete="off" value={name}
                  onChange={(e) => changeCustomer(e.target.value)} />
              </Field>
              <Field>
                <FieldLabel htmlFor="phone">Mobile number</FieldLabel>
                <Input id="phone" type="tel" inputMode="numeric" required maxLength={10} pattern="[6-9][0-9]{9}" title="10-digit mobile number"
                  autoComplete="off" value={phone}
                  onChange={(e) => { setPhone(e.target.value.replace(/\D/g, "")); setPhoneFilled(false); }} />
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="grid gap-4 md:gap-2">
            <div className={`hidden text-sm font-medium md:grid ${DESKTOP_ROW}`} aria-hidden>
              <span>Item</span>
              <span>Qty</span>
              <span>Price (₹)</span>
              <span className="text-right">Amount</span>
            </div>
            {lines.map((line, i) => (
              <div
                key={line.key}
                ref={(row) => showAddedRow(row, line.key)}
                // The bottom margin leaves room for the add button and the pinned total.
                className={`grid scroll-mb-56 grid-cols-[1fr_1.6fr_2.75rem] items-end gap-x-2 gap-y-3 md:scroll-mb-40 md:items-center ${DESKTOP_ROW} ${i > 0 ? "border-t pt-4 md:border-0 md:pt-0" : ""}`}
              >
                <Field className="col-span-full md:col-span-1">
                  <FieldLabel className="md:sr-only" htmlFor={`item-${line.key}`}>Item {i + 1}</FieldLabel>
                  <Input id={`item-${line.key}`} list="items" required maxLength={200} autoComplete="off" value={line.name}
                    onChange={(e) => changeItemName(line, e.target.value)} />
                </Field>
                <Field>
                  <FieldLabel className="md:sr-only" htmlFor={`qty-${line.key}`}>Qty</FieldLabel>
                  <Input id={`qty-${line.key}`} type="number" inputMode="decimal" required min="0" max={LIMITS.maxQty} {...numberInput}
                    value={line.qty} onChange={(e) => update(line.key, { qty: e.target.value.replace("-", "") })} />
                </Field>
                <Field>
                  <FieldLabel className="md:sr-only" htmlFor={`price-${line.key}`}>Price (₹)</FieldLabel>
                  <Input id={`price-${line.key}`} type="number" inputMode="decimal" required min="0" max={LIMITS.maxPricePaise / 100} {...numberInput}
                    value={line.price} onChange={(e) => update(line.key, { price: e.target.value.replace("-", ""), priceFilled: false })} />
                </Field>
                <div className="hidden text-right text-base tabular-nums md:block">{formatPaise(totals.items[i]!.amountPaise)}</div>
                {lines.length > 1 && (
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove item ${i + 1}`}
                    onClick={() => setLines((all) => all.filter((l) => l.key !== line.key))}>
                    <XIcon />
                  </Button>
                )}
              </div>
            ))}
            {lines.length < LIMITS.maxItems && (
              <Button type="button" variant="outline" className="md:mt-1 md:justify-self-start" onClick={addLine}>
                <PlusIcon />Add item
              </Button>
            )}
          </CardContent>
        </Card>
        <datalist id="customers">{suggestions?.customers.map((c) => <option key={c.name + c.phone} value={c.name}>{c.phone}</option>)}</datalist>
        <datalist id="items">{suggestions?.items.map((i) => <option key={i.name} value={i.name}>{formatPaise(i.pricePaise)}</option>)}</datalist>
      </Screen>
    </form>
  );
}
