import { createColumnHelper } from "@tanstack/react-table";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import { ConfirmButton } from "@/components/confirm-button";
import { DataTable, type DataTableFeatures } from "@/components/data-table";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatDateTime, formatNumber, formatRelative } from "@/lib/format";
import { cancelJob, jobGroups, jobStatuses, retryJob, useJobs, type Job } from "@/mock/verwaltung";

function StatusBadge({ job }: { job: Job }) {
  const { label, variant } = jobStatuses[job.status];
  return <Badge variant={variant}>{label}</Badge>;
}

function attemptsLabel(job: Job): string {
  if (!job.attempts) return "–";
  return job.attempts.max ? `${job.attempts.count} von ${job.attempts.max}` : String(job.attempts.count);
}

const helper = createColumnHelper<DataTableFeatures, Job>();
const columns = helper.columns([
  helper.accessor("title", {
    header: "Auftrag",
    cell: ({ row }) => (
      <Link
        to="/mock/verwaltung/auftraege"
        search={(previous) => ({ ...previous, auftrag: row.original.id })}
        resetScroll={false}
        className="flex flex-col gap-0.5 rounded-md hover:text-primary"
      >
        <span className="font-semibold underline-offset-4 hover:underline">{row.original.title}</span>
        <span className="font-mono text-xs text-muted-foreground">{row.original.id}</span>
      </Link>
    ),
  }),
  helper.accessor("kind", { header: "Art" }),
  helper.display({
    id: "fortschritt",
    header: "Fortschritt",
    cell: ({ row }) => {
      const { progress } = row.original;
      if (!progress) return <span className="text-muted-foreground">einzeln</span>;
      return (
        <Progress
          value={progress.done}
          max={progress.total}
          aria-label={`Fortschritt ${row.original.id}`}
          className="min-w-32 gap-1.5"
        >
          <span className="font-mono text-xs">
            {formatNumber(progress.done)} von {formatNumber(progress.total)}
          </span>
        </Progress>
      );
    },
  }),
  helper.accessor("startedAt", {
    header: "Gestartet",
    cell: ({ getValue }) => <time dateTime={getValue()}>{formatRelative(getValue())}</time>,
  }),
  helper.display({
    id: "versuche",
    header: "Versuche",
    cell: ({ row }) => <span className="font-mono">{attemptsLabel(row.original)}</span>,
  }),
  helper.accessor((job) => jobStatuses[job.status].label, {
    id: "status",
    header: "Status",
    cell: ({ row }) => <StatusBadge job={row.original} />,
  }),
]);

function JobDetail({ job }: { job: Job }) {
  const [retrying, setRetrying] = useState(false);
  const failing = job.status === "fehler" || job.status === "abbruch";

  async function retry() {
    setRetrying(true);
    await retryJob(job.id);
    setRetrying(false);
    toast.add({ type: "success", title: "Auftrag neu gestartet", description: `${job.id} läuft wieder.` });
  }

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <CardTitle>
            <h2 id="auftrag-detail" className="text-lg font-bold tracking-tight">
              {job.title}
            </h2>
          </CardTitle>
          <CardDescription>
            <span className="font-mono">{job.id}</span>, {job.kind}, gestartet {formatRelative(job.startedAt)}
          </CardDescription>
        </div>
        <StatusBadge job={job} />
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {job.error ? (
          <Alert variant="destructive">
            <AlertDescription>
              <span>
                <strong>Letzter Fehler:</strong> {job.error}
              </span>
            </AlertDescription>
          </Alert>
        ) : null}
        {job.note ? <p className="text-sm text-muted-foreground">{job.note}</p> : null}
        {job.log ? (
          <ol className="flex flex-col text-sm">
            {job.log.map((attempt) => (
              <li key={attempt.label} className="flex items-center gap-4 border-t py-2">
                <time dateTime={attempt.at} className="w-36 shrink-0 font-mono text-muted-foreground">
                  {formatDateTime(attempt.at)}
                </time>
                <span className="flex-1">{attempt.label}</span>
                <span className={attempt.failed ? "font-mono text-destructive" : "font-mono text-muted-foreground"}>
                  {attempt.result}
                </span>
              </li>
            ))}
          </ol>
        ) : null}
        {failing ? (
          <div className="flex flex-wrap gap-2">
            <Button size="lg" disabled={retrying} onClick={() => void retry()}>
              {retrying ? <Spinner data-icon="inline-start" /> : <RotateCcw data-icon="inline-start" />}
              {retrying ? "Wird gestartet…" : "Jetzt erneut versuchen"}
            </Button>
            {job.status === "fehler" ? (
              <ConfirmButton
                size="lg"
                label="Auftrag abbrechen"
                title={`Auftrag ${job.id} abbrechen?`}
                description="Es folgen keine weiteren Versuche. Der Auftrag bleibt mit seinem Verlauf im Protokoll."
                onConfirm={() => {
                  cancelJob(job.id);
                  toast.add({ type: "info", title: "Auftrag abgebrochen", description: job.title });
                }}
              />
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function VerwaltungAuftraegePage() {
  const { status, auftrag } = useSearch({ from: "/mock/verwaltung/auftraege" });
  const navigate = useNavigate({ from: "/mock/verwaltung/auftraege" });
  const jobs = useJobs();
  const visible = useMemo(
    () => (status ? jobs.filter((job) => jobStatuses[job.status].group === status) : jobs),
    [jobs, status],
  );
  const selected =
    jobs.find((job) => job.id === auftrag) ??
    jobs.find((job) => jobStatuses[job.status].group === "fehlgeschlagen") ??
    jobs[0];

  return (
    <>
      <header className="flex max-w-2xl flex-col gap-1.5">
        <h1 className="text-3xl font-bold tracking-tight">Aufträge</h1>
        <p className="text-muted-foreground">
          Massen-Erstellungen und Webhooks aus d.velop laufen im Hintergrund. Fehlgeschlagene Aufträge werden
          automatisch wiederholt, mit wachsendem Abstand.
        </p>
      </header>
      <ToggleGroup
        aria-label="Nach Status filtern"
        variant="outline"
        className="flex-wrap"
        value={[status ?? "alle"]}
        onValueChange={(value) => {
          const next = jobGroups.find((group) => group.id === value[0])?.id;
          void navigate({ search: (previous) => ({ ...previous, status: next }), replace: true });
        }}
      >
        <ToggleGroupItem value="alle">
          Alle <span className="font-mono text-xs text-muted-foreground">{jobs.length}</span>
        </ToggleGroupItem>
        {jobGroups.map((group) => (
          <ToggleGroupItem key={group.id} value={group.id}>
            {group.label}
            <span className="font-mono text-xs text-muted-foreground">
              {jobs.filter((job) => jobStatuses[job.status].group === group.id).length}
            </span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Card>
        <CardContent>
          <DataTable
            label="Aufträge"
            columns={columns}
            data={visible}
            getRowId={(job) => job.id}
            selectedRowId={selected?.id}
            unit={["Auftrag", "Aufträgen"]}
            emptyText="Keine Aufträge mit diesem Status."
          />
        </CardContent>
      </Card>
      {selected ? <JobDetail key={selected.id} job={selected} /> : null}
    </>
  );
}
