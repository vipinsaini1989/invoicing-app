import { useState } from "react";
import { api } from "@/api.ts";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { formatPaise } from "@/money.ts";
import type { Invoice } from "@/types.ts";

/** Marks the invoice paid in cash. Asks first, because it cannot be undone. */
export function CashButton({ invoice, onPaid }: { invoice: Invoice; onPaid: (invoice: Invoice) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      onPaid(await api.markCash(invoice.id));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => { setOpen(next); setError(""); }}>
      <AlertDialogTrigger asChild>
        <Button variant="outline" className="w-full">Paid in cash</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Received {formatPaise(invoice.totalPaise)} in cash?</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            This marks {invoice.customerName}'s invoice as paid. You can't undo it.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <FieldError>{error}</FieldError>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          {/* A plain button, so the dialog stays open while saving and can show an error. */}
          <Button disabled={busy} onClick={confirm}>{busy ? "Saving…" : "Yes, received"}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
