import { CircleCheckIcon } from "lucide-react";
import { formatDate } from "@/date.ts";
import { formatPaise } from "@/money.ts";

export function PaidNotice({ totalPaise, paidAt }: { totalPaise: number; paidAt: string }) {
  return (
    <div className="grid justify-items-center gap-1 rounded-xl bg-success p-5 text-success-foreground">
      <CircleCheckIcon className="size-7" />
      <div className="text-3xl font-bold tabular-nums">{formatPaise(totalPaise)}</div>
      <div>Paid on {formatDate(paidAt)}</div>
    </div>
  );
}
