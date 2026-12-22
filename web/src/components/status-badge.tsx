import { Badge } from "@/components/ui/badge";
import type { PaidVia, PaymentStatus, PdfStatus } from "@/types.ts";

export function PaymentBadge({ status, via }: { status: PaymentStatus; via: PaidVia | null }) {
  if (status === "UNPAID") return <Badge variant="warning">Unpaid</Badge>;
  return <Badge variant="success">{via === "CASH" ? "Paid (cash)" : "Paid"}</Badge>;
}

const PDF_LABEL: Record<PdfStatus, string> = { PREPARING: "PDF: Preparing", RETRYING: "PDF: Retrying", READY: "PDF: Ready" };

export function PdfBadge({ status }: { status: PdfStatus }) {
  return <Badge variant={status === "READY" ? "success" : "secondary"}>{PDF_LABEL[status]}</Badge>;
}
