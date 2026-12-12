import { createColumnHelper } from "@tanstack/react-table";
import { Link, useLoaderData, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import type { InferResponseType } from "hono/client";
import { useEffect, useState } from "react";
import { ConfirmButton } from "@/components/confirm-button";
import { DataTable, type DataTableFeatures } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { toast } from "@/components/ui/toast";
import { adminBatchStatuses } from "@/lib/admin-filters";
import { api } from "@/lib/api";
import { formatDateTime, formatNumber } from "@/lib/format";

type Batch = InferResponseType<typeof api.api.v1.admin.batches.$get, 200>[number];
type Detail = InferResponseType<(typeof api.api.v1.admin.batches)[":batchId"]["$get"], 200>;
type BatchStatus = (typeof adminBatchStatuses)[number];

const statusLabels = {
  laufend: "Läuft",
  fehlgeschlagen: "Fehlgeschlagen",
  abgebrochen: "Abgebrochen",
  abgeschlossen: "Abgeschlossen",
} satisfies Record<BatchStatus, string>;

function statusOf(batch: Batch): BatchStatus {
  if (batch.pending > 0) return "laufend";
  if (batch.failed > 0) return "fehlgeschlagen";
  if (batch.cancelled > 0) return "abgebrochen";
  return "abgeschlossen";
}

const helper = createColumnHelper<DataTableFeatures, Batch>();
const columns = helper.columns([
  helper.accessor("templateId", {
    header: "Auftrag",
    cell: ({ row }) => (
      <Link
        to="/verwaltung/auftraege"
        search={(previous) => ({ ...previous, auftrag: row.original.batchId })}
        resetScroll={false}
        className="flex flex-col gap-0.5 font-semibold hover:underline"
      >
        {row.original.templateId}
        <span className="font-mono text-xs font-normal text-muted-foreground">{row.original.batchId}</span>
      </Link>
    ),
  }),
  helper.accessor("createdAt", {
    header: "Erstellt",
    cell: ({ getValue }) => <time dateTime={getValue()}>{formatDateTime(getValue())}</time>,
  }),
  helper.display({
    id: "fortschritt",
    header: "Bearbeitet",
    cell: ({ row }) =>
      formatNumber(row.original.total - row.original.pending) + " von " + formatNumber(row.original.total),
  }),
  helper.accessor(statusOf, {
    id: "status",
    header: "Status",
    cell: ({ getValue }) => (
      <Badge variant={getValue() === "fehlgeschlagen" ? "destructive" : "secondary"}>{statusLabels[getValue()]}</Badge>
    ),
  }),
]);

const itemLabels = { pending: "Offen", succeeded: "Fertig", failed: "Fehlgeschlagen", cancelled: "Abgebrochen" };
const itemHelper = createColumnHelper<DataTableFeatures, Detail["items"][number]>();
const itemColumns = itemHelper.columns([
  itemHelper.accessor("id", {
    header: "Vorgang",
    cell: ({ getValue }) => <span className="font-mono text-xs">{getValue()}</span>,
  }),
  itemHelper.accessor("status", {
    header: "Status",
    cell: ({ getValue }) => itemLabels[getValue()],
  }),
  itemHelper.accessor("updatedAt", {
    header: "Letzte Änderung",
    cell: ({ getValue }) => <time dateTime={getValue()}>{formatDateTime(getValue())}</time>,
  }),
]);

function JobDetail({ batch }: { batch: Detail }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function change(action: "cancel" | "retry") {
    setBusy(true);
    try {
      const job = api.api.v1.admin.batches[":batchId"];
      const args = { param: { batchId: batch.batchId } };
      if (action === "cancel") {
        const response = await job.cancel.$post(args);
        if (!response.ok) throw new Error("Batch cancellation failed");
        const { cancelled } = await response.json();
        toast.add({
          type: cancelled ? "success" : "info",
          title: cancelled ? "Wartende Vorgänge abgebrochen" : "Keine wartenden Vorgänge zum Abbrechen",
          description: cancelled ? formatNumber(cancelled) + " Vorgänge" : undefined,
        });
      } else {
        const response = await job.retry.$post(args);
        if (!response.ok) throw new Error("Batch retry failed");
        const { retried } = await response.json();
        toast.add({
          type: retried ? "success" : "info",
          title: retried ? "Vorgänge erneut eingereiht" : "Keine Vorgänge mehr in der Queue",
          description: retried ? formatNumber(retried) + " Vorgänge" : undefined,
        });
      }
      await router.invalidate();
    } catch {
      toast.add({ type: "error", title: "Der Auftrag konnte nicht geändert werden" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="text-lg font-bold tracking-tight">Auftrag {batch.templateId}</h2>
        </CardTitle>
        <p className="font-mono text-xs text-muted-foreground">{batch.batchId}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          {batch.succeeded} fertig · {batch.pending} offen · {batch.failed} fehlgeschlagen · {batch.cancelled}{" "}
          abgebrochen
        </p>
        <div className="flex flex-wrap gap-2">
          {batch.pending > 0 && !busy ? (
            <ConfirmButton
              label="Auftrag abbrechen"
              title="Wartende Vorgänge abbrechen?"
              description="Nur wartende Vorgänge werden abgebrochen. Bereits übernommene Vorgänge können noch abgeschlossen werden."
              onConfirm={() => void change("cancel")}
            />
          ) : null}
          {batch.failed + batch.cancelled > 0 ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void change("retry")}>
              Jetzt erneut versuchen
            </Button>
          ) : null}
        </div>
        <DataTable
          label="Auftragsvorgänge"
          columns={itemColumns}
          data={batch.items}
          getRowId={(item) => item.id}
          emptyText="Keine Vorgänge."
        />
      </CardContent>
    </Card>
  );
}

export function VerwaltungAuftraegePage() {
  const { status, auftrag } = useSearch({ from: "/app/verwaltung/auftraege" });
  const navigate = useNavigate({ from: "/verwaltung/auftraege" });
  const { batches, batch } = useLoaderData({ from: "/app/verwaltung/auftraege" });
  const router = useRouter();
  const pending = batches.some((job) => job.pending > 0);

  useEffect(() => {
    if (!pending) return;
    const interval = window.setInterval(() => void router.invalidate(), 2000);
    return () => window.clearInterval(interval);
  }, [pending, router]);

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight">Aufträge</h1>
        <NativeSelect
          aria-label="Nach Status filtern"
          value={status ?? ""}
          onChange={(event) => {
            const next = adminBatchStatuses.find((value) => value === event.target.value);
            void navigate({ search: (previous) => ({ ...previous, status: next }), replace: true });
          }}
        >
          <NativeSelectOption value="">Alle Status</NativeSelectOption>
          {adminBatchStatuses.map((value) => (
            <NativeSelectOption key={value} value={value}>
              {statusLabels[value]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </header>
      <Card>
        <CardContent>
          <DataTable
            label="Aufträge"
            columns={columns}
            data={status ? batches.filter((job) => statusOf(job) === status) : batches}
            getRowId={(job) => job.batchId}
            emptyText="Keine Aufträge für diesen Status."
          />
        </CardContent>
      </Card>
      {batch ? <JobDetail key={batch.batchId} batch={batch} /> : null}
      {auftrag && !batch ? <p role="status">Dieser Auftrag wurde nicht gefunden.</p> : null}
    </>
  );
}
