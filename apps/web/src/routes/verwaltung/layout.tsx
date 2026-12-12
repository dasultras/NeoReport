import { Link, Outlet } from "@tanstack/react-router";
import { Activity, History, KeyRound, Layers } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

const navLink = buttonVariants({
  variant: "ghost",
  className:
    "h-11 justify-start gap-2.5 px-3 data-[status=active]:bg-secondary data-[status=active]:text-primary [&_svg]:size-4.5",
});

export function VerwaltungLayout() {
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-6 px-6 py-7 md:flex-row md:items-start">
      <aside className="flex flex-col gap-1 rounded-xl bg-card p-3 ring-1 ring-foreground/10 md:w-60 md:shrink-0">
        <nav aria-label="Verwaltung" className="flex flex-col gap-0.5">
          <Link to="/verwaltung/vorlagen" className={navLink}>
            <Layers aria-hidden="true" />
            Vorlagen & Repositories
          </Link>
          <Link to="/verwaltung/auftraege" className={navLink}>
            <Activity aria-hidden="true" />
            Aufträge
          </Link>
          <Link to="/verwaltung/protokoll" className={navLink}>
            <History aria-hidden="true" />
            Protokoll
          </Link>
          <Link to="/verwaltung/zugaenge" className={navLink}>
            <KeyRound aria-hidden="true" />
            Zugänge
          </Link>
        </nav>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col gap-6">
        <Outlet />
      </div>
    </div>
  );
}
