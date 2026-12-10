import { Link, Outlet } from "@tanstack/react-router";
import { Activity, History, KeyRound, Layers } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { instance, jobStatuses, useJobs } from "@/mock/verwaltung";

const navLink = buttonVariants({
  variant: "ghost",
  className:
    "h-11 justify-start gap-2.5 px-3 data-[status=active]:bg-secondary data-[status=active]:text-primary [&_svg]:size-4.5",
});

export function VerwaltungLayout() {
  const failed = useJobs().filter((job) => jobStatuses[job.status].group === "fehlgeschlagen").length;

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-6 px-6 py-7 md:flex-row md:items-start">
      <aside className="flex flex-col gap-1 rounded-xl bg-card p-3 ring-1 ring-foreground/10 md:w-60 md:shrink-0">
        <nav aria-label="Verwaltung" className="flex flex-col gap-0.5">
          <Link to="/mock/verwaltung/vorlagen" className={navLink}>
            <Layers aria-hidden="true" />
            Vorlagen & Repositories
          </Link>
          <Link to="/mock/verwaltung/auftraege" className={navLink}>
            <Activity aria-hidden="true" />
            <span className="flex-1 text-left">Aufträge</span>
            {failed > 0 ? (
              <Badge variant="warning">
                {failed}
                <span className="sr-only"> fehlgeschlagen</span>
              </Badge>
            ) : null}
          </Link>
          <Link to="/mock/verwaltung/protokoll" className={navLink}>
            <History aria-hidden="true" />
            Protokoll
          </Link>
          <Link to="/mock/verwaltung/zugaenge" className={navLink}>
            <KeyRound aria-hidden="true" />
            Zugänge
          </Link>
        </nav>
        <section
          aria-labelledby="instanz"
          className="mt-2 flex flex-col gap-1.5 border-t px-3 pt-3 pb-1 text-xs text-muted-foreground"
        >
          <h2 id="instanz" className="font-semibold text-foreground">
            Diese Instanz
          </h2>
          <dl className="flex flex-col gap-1.5">
            {[
              ["Typst", instance.typst],
              ["typst.ts", instance.typstTs],
              ["Branch", instance.branch],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-2">
                <dt>{label}</dt>
                <dd className="font-mono text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col gap-6">
        <Outlet />
      </div>
    </div>
  );
}
