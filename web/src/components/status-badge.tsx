import { Badge } from "@/components/ui/badge";
import type { PaymentStatus, PdfStatus } from "@/types.ts";

export function PaymentBadge({ status }: { status: PaymentStatus }) {
  return status === "PAID" ? <Badge variant="success">Paid</Badge> : <Badge variant="warning">Unpaid</Badge>;
}

const PDF_LABEL: Record<PdfStatus, string> = { PREPARING: "PDF: Preparing", RETRYING: "PDF: Retrying", READY: "PDF: Ready" };

export function PdfBadge({ status }: { status: PdfStatus }) {
  return <Badge variant={status === "READY" ? "success" : "secondary"}>{PDF_LABEL[status]}</Badge>;
}
