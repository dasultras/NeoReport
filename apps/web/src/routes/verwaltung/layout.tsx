import { use } from "react";
import { me, adminPages } from "@/lib/api";
import { Link, Outlet } from "@tanstack/react-router";
import { Activity, History, KeyRound, Layers, Users } from "lucide-react";
import { page } from "@/components/route-fallbacks";
import { buttonVariants } from "@/components/ui/button";

const navLink = buttonVariants({
  variant: "ghost",
  className:
    "h-11 justify-start gap-2.5 px-3 data-[status=active]:bg-primary data-[status=active]:text-primary-foreground dark:data-[status=active]:bg-primary [&_svg]:size-4.5",
});

export function VerwaltungLayout() {
  const pages = adminPages(use(me));
  return (
    <main className={`${page} grid items-start gap-6 md:grid-cols-[15rem_minmax(0,1fr)]`}>
      <aside className="flex flex-col gap-1 rounded-lg bg-card p-3 ring-1 ring-foreground/10">
        <nav aria-label="Verwaltung" className="flex flex-col gap-0.5">
          {pages.includes("/verwaltung/vorlagen") && (
            <Link to="/verwaltung/vorlagen" className={navLink}>
              <Layers aria-hidden="true" />
              Vorlagen & Repositories
            </Link>
          )}
          {pages.includes("/verwaltung/gruppen") && (
            <Link to="/verwaltung/gruppen" className={navLink}>
              <Users aria-hidden="true" />
              Berechtigungen
            </Link>
          )}
          {pages.includes("/verwaltung/auftraege") && (
            <Link to="/verwaltung/auftraege" className={navLink}>
              <Activity aria-hidden="true" />
              Aufträge
            </Link>
          )}
          {pages.includes("/verwaltung/protokoll") && (
            <Link to="/verwaltung/protokoll" className={navLink}>
              <History aria-hidden="true" />
              Protokoll
            </Link>
          )}
          {pages.includes("/verwaltung/zugaenge") && (
            <Link to="/verwaltung/zugaenge" className={navLink}>
              <KeyRound aria-hidden="true" />
              Zugänge
            </Link>
          )}
        </nav>
      </aside>
      <div className="flex min-w-0 flex-col gap-6">
        <Outlet />
      </div>
    </main>
  );
}
