import { createColumnHelper } from "@tanstack/react-table";
import { Link, useLoaderData, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import type { InferResponseType } from "hono/client";
import { CircleAlert, RotateCcw, Search } from "lucide-react";
import { type RefObject, Suspense, use, useDeferredValue, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ConfirmButton } from "@/components/confirm-button";
import { DataTable, type DataTableFeatures } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { adminBatchStatuses } from "@/lib/admin-filters";
import { api } from "@/lib/api";
import { batchStatus, batchStatuses, itemStatus, itemStatuses, targetLabels } from "@/lib/batch-status";
import { useDocumentTitle } from "@/lib/document-title";
import { actionErrors, errorToast } from "@/lib/error-texts";
import { formatDateTime, formatNumber } from "@/lib/format";

type Batch = InferResponseType<typeof api.api.v1.admin.batches.$get, 200>[number] & { title: string };
type Detail = InferResponseType<(typeof api.api.v1.admin.batches)[":batchId"]["$get"], 200>;
type DetailResult = { batch: Detail } | { status: number | undefined };

const helper = createColumnHelper<DataTableFeatures, Batch>();
const columns = helper.columns([
  helper.accessor("title", {
    header: "Auftrag",
    cell: ({ row }) => (
      <span className="flex flex-col gap-1">
        <Link
          to="/verwaltung/auftraege"
          search={(previous) => ({ ...previous, auftrag: row.original.batchId })}
          resetScroll={false}
          title={row.original.title}
          className="line-clamp-2 font-semibold wrap-anywhere underline underline-offset-2 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid pointer-coarse:min-h-11 pointer-coarse:min-w-11"
        >
          {row.original.title}
        </Link>
        <span className="font-mono text-xs break-all text-muted-foreground">{row.original.batchId}</span>
      </span>
    ),
  }),
  helper.accessor((batch) => targetLabels[batch.target], { id: "ziel", header: "Ziel" }),
  helper.accessor("createdAt", {
    header: "Erstellt",
    cell: ({ getValue }) => <time dateTime={getValue()}>{formatDateTime(getValue())}</time>,
  }),
  helper.accessor((batch) => (batch.total - batch.pending) / batch.total, {
    id: "fortschritt",
    header: "Bearbeitet",
    sortDescFirst: false,
    cell: ({ row: { original: batch } }) => (
      <span className="font-mono text-sm">
        {formatNumber(batch.total - batch.pending)} von {formatNumber(batch.total)}
        {batch.failed > 0 ? (
          <span className="text-destructive"> · {formatNumber(batch.failed)} fehlgeschlagen</span>
        ) : null}
      </span>
    ),
  }),
  helper.accessor((batch) => adminBatchStatuses.indexOf(batchStatus(batch)), {
    id: "status",
    header: "Status",
    sortDescFirst: false,
    cell: ({ row }) => {
      const { label, variant } = batchStatuses[batchStatus(row.original)];
      return <Badge variant={variant}>{label}</Badge>;
    },
  }),
]);

const itemHelper = createColumnHelper<DataTableFeatures, Detail["items"][number]>();
const itemColumns = itemHelper.columns([
  itemHelper.accessor("id", {
    header: "Vorgang",
    enableSorting: false,
    cell: ({ getValue }) => <span className="font-mono text-xs break-all">{getValue()}</span>,
  }),
  itemHelper.accessor((item) => Object.values(itemStatuses).indexOf(itemStatus(item)), {
    id: "status",
    header: "Status",
    sortDescFirst: false,
    cell: ({ row }) => {
      const { label, variant } = itemStatus(row.original);
      return <Badge variant={variant}>{label}</Badge>;
    },
  }),
  itemHelper.accessor("updatedAt", {
    header: "Letzte Änderung",
    cell: ({ getValue }) => (
      <time dateTime={getValue()} className="whitespace-nowrap">
        {formatDateTime(getValue())}
      </time>
    ),
  }),
]);

const statusOptions = [
  { value: "", label: "Alle Status" },
  ...adminBatchStatuses.map((value) => ({ value, label: batchStatuses[value].label })),
];

function count(value: number, singular: string, plural: string) {
  return `${formatNumber(value)} ${value === 1 ? singular : plural}`;
}

function BatchDetail({ batch }: { batch: Detail }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"cancel" | "retry">();
  const canCancel = batch.pending > 0;
  const canRetry = batch.failed + batch.cancelled > 0;
  const { label, variant } = batchStatuses[batchStatus(batch)];

  async function change(action: "cancel" | "retry") {
    setBusy(action);
    const args = { param: { batchId: batch.batchId } };
    try {
      if (action === "cancel") {
        const response = await api.api.v1.admin.batches[":batchId"].cancel.$post(args);
        if (response.status !== 202) {
          toast.add(errorToast("batchAdmin", response.status));
          return;
        }
        const { cancelled } = await response.json();
        toast.add({
          type: cancelled ? "success" : "info",
          title: cancelled ? "Wartende Vorgänge abgebrochen" : "Keine wartenden Vorgänge zum Abbrechen",
          description: cancelled ? `${count(cancelled, "Vorgang wurde", "Vorgänge wurden")} abgebrochen.` : undefined,
        });
      } else {
        const response = await api.api.v1.admin.batches[":batchId"].retry.$post(args);
        if (response.status !== 202) {
          toast.add(errorToast("batchAdmin", response.status));
          return;
        }
        const { retried } = await response.json();
        toast.add({
          type: retried ? "success" : "info",
          title: retried ? "Vorgänge erneut eingereiht" : "Keine Vorgänge mehr in der Queue",
          description: retried ? `${count(retried, "Vorgang wurde", "Vorgänge wurden")} erneut eingereiht.` : undefined,
        });
      }
      await router.invalidate();
    } catch {
      toast.add(errorToast("batchAdmin"));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={variant}>{label}</Badge>
        <p className="text-sm text-muted-foreground">
          {batch.succeeded} fertig · {batch.pending} ausstehend · {batch.failed} fehlgeschlagen · {batch.cancelled}{" "}
          abgebrochen
        </p>
      </div>
      {canCancel || canRetry ? (
        <div className="flex flex-wrap gap-2">
          {canCancel ? (
            <ConfirmButton
              label="Auftrag abbrechen"
              title="Wartende Vorgänge abbrechen?"
              description="Nur wartende Vorgänge werden abgebrochen. Bereits übernommene Vorgänge können noch abgeschlossen werden."
              disabled={busy === "retry"}
              pending={busy === "cancel" ? "Wird abgebrochen…" : undefined}
              onConfirm={() => void change("cancel")}
            />
          ) : null}
          {canRetry ? (
            <Button
              size="sm"
              variant="outline"
              disabled={Boolean(busy)}
              focusableWhenDisabled={busy === "retry"}
              onClick={() => void change("retry")}
            >
              {busy === "retry" ? <Spinner data-icon="inline-start" /> : null}
              {busy === "retry" ? "Wird eingereiht…" : "Jetzt erneut versuchen"}
            </Button>
          ) : null}
        </div>
      ) : null}
      <DataTable
        label="Auftragsvorgänge"
        columns={itemColumns}
        data={batch.items}
        getRowId={(item) => item.id}
        unit={["Vorgang", "Vorgängen"]}
        emptyText="Keine Vorgänge."
        search={{
          placeholder: "Vorgangs-ID suchen",
          emptyText: "Kein Vorgang passt zur Suche.",
          text: (item) => item.id,
        }}
        initialSorting={{ id: "updatedAt", desc: true }}
      />
    </>
  );
}

function DetailState({
  detail,
  titleRef,
}: {
  detail: Promise<DetailResult>;
  titleRef: RefObject<HTMLHeadingElement | null>;
}) {
  const router = useRouter();
  // WHY: polling hands over a new promise every tick; keep showing the last result instead of the skeleton
  const deferred = useDeferredValue(detail);
  const result = use(deferred);
  // WHY: an action button can disappear after a refresh, leaving focus on the body or popup
  useLayoutEffect(() => {
    if ("batch" in result && document.activeElement?.matches("body, [data-slot=sheet-content]")) {
      titleRef.current?.focus();
    }
  }, [result, titleRef]);
  if ("batch" in result) return <BatchDetail batch={result.batch} />;
  const reloading = deferred !== detail;

  return (
    <Empty className="flex-none">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          {result.status === 404 ? <Search aria-hidden="true" /> : <CircleAlert aria-hidden="true" />}
        </EmptyMedia>
        <EmptyTitle>{result.status === 404 ? "Auftrag nicht gefunden" : "Das hat nicht geklappt"}</EmptyTitle>
        <EmptyDescription>
          {result.status === 404
            ? actionErrors.batchAdmin[404]
            : "Der Auftrag konnte nicht geladen werden. Prüfe deine Verbindung und versuch es noch einmal."}
        </EmptyDescription>
      </EmptyHeader>
      {result.status === 404 ? null : (
        <EmptyContent>
          <Button
            variant="outline"
            disabled={reloading}
            focusableWhenDisabled={reloading}
            onClick={() => void router.invalidate()}
          >
            {reloading ? <Spinner data-icon="inline-start" /> : <RotateCcw data-icon="inline-start" />}
            Erneut versuchen
          </Button>
        </EmptyContent>
      )}
    </Empty>
  );
}

function DetailPending() {
  return (
    <div aria-busy="true" className="flex flex-col gap-4">
      <p role="status" className="sr-only">
        Auftrag wird geladen…
      </p>
      <Skeleton className="h-5 w-80" />
      <Skeleton className="h-8 w-60" />
      <Skeleton className="h-75 rounded-lg" />
    </div>
  );
}

export function VerwaltungAuftraegePage() {
  const { status, auftrag } = useSearch({ from: "/app/verwaltung/auftraege-list/auftraege" });
  const navigate = useNavigate({ from: "/verwaltung/auftraege" });
  const batches = useLoaderData({ from: "/app/verwaltung/auftraege-list" });
  const { detail } = useLoaderData({ from: "/app/verwaltung/auftraege-list/auftraege" });
  const router = useRouter();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  useDocumentTitle("Aufträge");
  useEffect(() => headingRef.current?.focus({ preventScroll: true }), []);
  const pending = batches.some((job) => job.pending > 0);
  const selected = batches.find((job) => job.batchId === auftrag);

  useEffect(() => {
    if (!pending) return;
    const interval = window.setInterval(() => void router.invalidate(), 2000);
    return () => window.clearInterval(interval);
  }, [pending, router]);

  return (
    <>
      <header className="flex max-w-2xl flex-col gap-1.5">
        <h1 ref={headingRef} tabIndex={-1} className="text-3xl font-bold tracking-[-0.03em] outline-none">
          Aufträge
        </h1>
        <p className="text-muted-foreground">
          Serienbriefe aller Konten. Der Abbruch stoppt wartende Vorgänge, bereits übernommene laufen zu Ende.
        </p>
      </header>
      <Card>
        <CardContent>
          <DataTable
            label="Aufträge"
            columns={columns}
            data={status ? batches.filter((job) => batchStatus(job) === status) : batches}
            getRowId={(job) => job.batchId}
            selectedRowId={auftrag}
            unit={["Auftrag", "Aufträgen"]}
            emptyText="Keine Aufträge für diesen Status."
            search={{
              placeholder: "Vorlage oder Auftrags-ID",
              emptyText: "Kein Auftrag passt zur Suche.",
              text: (job) => `${job.title} ${job.templateId} ${job.batchId}`,
            }}
            filter={{
              label: "Nach Status filtern",
              value: status ?? "",
              options: statusOptions,
              onChange: (value) =>
                void navigate({
                  search: (previous) => ({ ...previous, status: adminBatchStatuses.find((entry) => entry === value) }),
                  replace: true,
                  resetScroll: false,
                }),
            }}
            initialSorting={{ id: "createdAt", desc: true }}
          />
        </CardContent>
      </Card>
      <Sheet
        open={Boolean(auftrag)}
        onOpenChange={(open) => {
          if (!open) void navigate({ search: (previous) => ({ ...previous, auftrag: undefined }), resetScroll: false });
        }}
      >
        <SheetContent initialFocus={titleRef} className="overscroll-contain">
          <SheetHeader className="pointer-coarse:pr-12">
            <SheetTitle ref={titleRef} tabIndex={-1} className="wrap-anywhere outline-none">
              {selected ? `Auftrag ${selected.title}` : "Auftrag"}
            </SheetTitle>
            <SheetDescription className="font-mono text-xs break-all">{auftrag}</SheetDescription>
          </SheetHeader>
          {detail ? (
            <Suspense key={auftrag} fallback={<DetailPending />}>
              <DetailState detail={detail} titleRef={titleRef} />
            </Suspense>
          ) : null}
        </SheetContent>
      </Sheet>
    </>
  );
}
