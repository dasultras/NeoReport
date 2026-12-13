import type { adminBatchStatuses } from "@/lib/admin-filters";

export const batchStatuses = {
  laufend: { label: "Läuft", variant: "secondary" },
  fehlgeschlagen: { label: "Fehlgeschlagen", variant: "destructive" },
  abgebrochen: { label: "Abgebrochen", variant: "secondary" },
  abgeschlossen: { label: "Abgeschlossen", variant: "success" },
} as const satisfies Record<(typeof adminBatchStatuses)[number], { label: string; variant: string }>;

export function batchStatus(batch: { pending: number; failed: number; cancelled: number }) {
  if (batch.pending > 0) return "laufend";
  if (batch.failed > 0) return "fehlgeschlagen";
  if (batch.cancelled > 0) return "abgebrochen";
  return "abgeschlossen";
}

export const targetLabels = { download: "PDF-Dateien", create: "DMS" } as const;

export const itemStatuses = {
  pending: { label: "Ausstehend", variant: "secondary" },
  retrying: { label: "Wird wiederholt", variant: "warning" },
  succeeded: { label: "Fertig", variant: "success" },
  failed: { label: "Fehlgeschlagen", variant: "destructive" },
  cancelled: { label: "Abgebrochen", variant: "secondary" },
} as const;

export function itemStatus(item: { status: "pending" | "succeeded" | "failed" | "cancelled"; error?: string | null }) {
  return item.status === "pending" && item.error ? itemStatuses.retrying : itemStatuses[item.status];
}
