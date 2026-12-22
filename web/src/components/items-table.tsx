import { formatPaise } from "@/money.ts";
import type { InvoiceItem } from "@/types.ts";

export function ItemsTable(props: { items: InvoiceItem[]; subtotalPaise: number; taxPaise: number; totalPaise: number }) {
  return (
    <div className="divide-y text-base">
      {props.items.map((item, i) => (
        <div className="flex gap-3 py-2" key={i}>
          <div className="min-w-0 flex-1">
            <div className="wrap-anywhere">{item.name}</div>
            <div className="text-sm text-muted-foreground tabular-nums">{item.qty} × {formatPaise(item.pricePaise)}</div>
          </div>
          <div className="whitespace-nowrap tabular-nums">{formatPaise(item.amountPaise)}</div>
        </div>
      ))}
      {props.taxPaise > 0 && (
        <>
          <Row label="Subtotal" paise={props.subtotalPaise} className="text-muted-foreground" />
          <Row label={`GST (${props.items[0]?.taxRatePercent}%)`} paise={props.taxPaise} className="text-muted-foreground" />
        </>
      )}
      <Row label="Total" paise={props.totalPaise} className="pb-0 text-lg font-semibold" />
    </div>
  );
}

function Row({ label, paise, className }: { label: string; paise: number; className: string }) {
  return (
    <div className={`flex justify-between gap-3 py-2 ${className}`}>
      <span>{label}</span>
      <span className="tabular-nums">{formatPaise(paise)}</span>
    </div>
  );
}
