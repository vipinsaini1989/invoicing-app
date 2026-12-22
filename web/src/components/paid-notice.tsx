import { CircleCheckIcon } from "lucide-react";
import { formatDate } from "@/date.ts";
import { formatPaise } from "@/money.ts";
import type { PaidVia } from "@/types.ts";

export function PaidNotice({ totalPaise, paidAt, via }: { totalPaise: number; paidAt: string; via: PaidVia | null }) {
  return (
    <div className="grid justify-items-center gap-1 rounded-xl bg-success p-5 text-success-foreground">
      <CircleCheckIcon className="size-7" />
      <div className="text-3xl font-bold tabular-nums">{formatPaise(totalPaise)}</div>
      <div>{via === "CASH" ? "Paid in cash" : "Paid"} on {formatDate(paidAt)}</div>
      {via === "CASH" && <div className="text-sm">Marked by the shop owner</div>}
    </div>
  );
}
