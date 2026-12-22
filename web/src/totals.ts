import type { Business, InvoiceItem, InvoiceItemInput } from "./types.ts";

// Preview only: the API computes the total that is saved. Keep in step with api/src/totals.ts.
export interface InvoiceTotals {
  items: InvoiceItem[];
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
}
export const LIMITS = { maxItems: 100, maxQty: 10_000, maxPricePaise: 100_000_000 } as const;

export function calculateTotals(inputs: InvoiceItemInput[], taxRatePercent: number): InvoiceTotals {
  const items = inputs.map(({ name, qty, pricePaise }) => {
    // Integer thousandths and hundredths keep every step inside safe integers.
    const amountPaise = Math.round((Math.round(qty * 1000) * pricePaise) / 1000);
    const taxPaise = Math.round((amountPaise * Math.round(taxRatePercent * 100)) / 10_000);
    return { name, qty, pricePaise, taxRatePercent, amountPaise, taxPaise };
  });
  const subtotalPaise = items.reduce((sum, i) => sum + i.amountPaise, 0);
  const taxPaise = items.reduce((sum, i) => sum + i.taxPaise, 0);
  return { items, subtotalPaise, taxPaise, totalPaise: subtotalPaise + taxPaise };
}

/** The tax rate that applies to a shop: GST is only charged once a GSTIN is set. */
export function effectiveTaxRate(b: Pick<Business, "gstin" | "taxRatePercent">): number {
  return b.gstin ? b.taxRatePercent : 0;
}
