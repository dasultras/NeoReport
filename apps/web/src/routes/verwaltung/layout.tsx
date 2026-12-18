import { createContext, use, useState } from "react";
import { me, adminPages } from "@/lib/api";
import { Link, Outlet, useMatch } from "@tanstack/react-router";
import { Activity, ChevronRight, History, KeyRound, Layers, Users } from "lucide-react";
import { page } from "@/components/route-fallbacks";
import { Button, buttonVariants } from "@/components/ui/button";

const navLink = buttonVariants({
  variant: "ghost",
  className:
    "h-11 justify-start gap-2.5 px-3 data-[status=active]:bg-primary data-[status=active]:text-primary-foreground dark:data-[status=active]:bg-primary [&_svg]:size-4.5",
});

export const PermissionSection = createContext<string | undefined>(undefined);

export function VerwaltungLayout() {
  const user = use(me);
  const pages = adminPages(user);
  const directory = useMatch({ from: "/app/verwaltung/gruppen", shouldThrow: false })?.loaderData;
  const sections = [
    ...(user?.permissions.includes("repositories") ? ["Freigaben"] : []),
    ...(user?.permissions.includes("groups") ? ["Gruppen"] : []),
    "Benutzer",
    ...(directory?.roleState ? ["Rollen"] : []),
  ];
  const [selected, setSelected] = useState<string>();
  const section = selected && sections.includes(selected) ? selected : sections[0];
  const permissions = (
    <>
      <Users aria-hidden="true" />
      Berechtigungen
      <ChevronRight aria-hidden="true" className="ml-auto group-open:rotate-90" />
    </>
  );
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
          {pages.includes("/verwaltung/gruppen") &&
            (directory ? (
              <details open className="group">
                <summary
                  className={`${navLink} w-full cursor-pointer group-not-open:bg-primary group-not-open:text-primary-foreground`}
                >
                  {permissions}
                </summary>
                <div className="my-0.5 ml-5 flex flex-col gap-0.5 border-l pl-2">
                  {sections.map((item) => (
                    <Button
                      key={item}
                      className="h-9 justify-start"
                      autoFocus={section === item}
                      aria-pressed={section === item}
                      variant={section === item ? "default" : "ghost"}
                      onClick={() => setSelected(item)}
                    >
                      {item}
                    </Button>
                  ))}
                </div>
              </details>
            ) : (
              <Link to="/verwaltung/gruppen" className={navLink}>
                {permissions}
              </Link>
            ))}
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
        <PermissionSection value={section}>
          <Outlet />
        </PermissionSection>
      </div>
    </main>
  );
}
