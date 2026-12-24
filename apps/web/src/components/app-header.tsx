import { Link, useMatchRoute } from "@tanstack/react-router";
import { ArrowLeft, ChevronDown, ClipboardCheck, FilePlus, Files, Link2, LogIn, LogOut, Settings2 } from "lucide-react";
import { type ReactNode, use } from "react";
import { BrandMark } from "@/components/brand-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { adminPages, appBase, authClient, me } from "@/lib/api";
import { endDrafts } from "@/lib/drafts";

type User = NonNullable<Awaited<typeof me>>;

const roleLabels = { admin: "Admin", member: "Mitglied", reader: "Leser" } satisfies Record<User["role"], string>;

const focusRing =
  "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid";
const navLink = `inline-flex h-8 items-center rounded-full px-2 text-sm font-semibold text-muted-foreground hover:text-foreground active:bg-foreground/10 aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground lg:px-3.5 ${focusRing}`;
const tabLink = `flex min-h-12 flex-1 flex-col items-center justify-center gap-0.5 rounded-full py-1.5 text-[11px] leading-[1.3] font-semibold text-muted-foreground hover:text-foreground active:bg-foreground/10 aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground [&_svg]:size-5 ${focusRing}`;

function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

async function signOut() {
  await authClient.signOut();
  endDrafts();
  location.assign(`${appBase}anmelden`);
}

function UserMenu({ user }: { user: User }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Benutzermenü, ${user.name}`}
        className={`flex h-10 items-center gap-2 rounded-full pr-2 pl-1 text-sm hover:bg-muted active:bg-foreground/10 aria-expanded:bg-muted pointer-coarse:h-11 ${focusRing}`}
      >
        <Avatar className="after:hidden">
          <AvatarFallback className="bg-secondary text-xs font-bold text-foreground">
            {initials(user.name)}
          </AvatarFallback>
        </Avatar>
        <span className={`hidden font-semibold ${user.canReview ? "lg:inline" : "md:inline"}`}>{user.name}</span>
        <ChevronDown aria-hidden="true" className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="w-65">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex flex-col items-start gap-0.5 px-2.5 py-2 text-sm font-normal text-foreground">
            <span className="font-semibold">{user.name}</span>
            <span className="text-xs break-all text-muted-foreground">{user.email}</span>
            <Badge variant="secondary" className="mt-1.5">
              {user.roles
                .map((key) => (key === "admin" || key === "reader" || key === "member" ? roleLabels[key] : key))
                .join(", ")}
            </Badge>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        {user.dmsLink && (
          <DropdownMenuItem render={<Link to="/verknuepfen" />}>
            <Link2 aria-hidden="true" />
            d.velop-Konto verknüpfen
          </DropdownMenuItem>
        )}
        {user.sessionSource === "dvelop" ? (
          <>
            <DropdownMenuItem render={<Link to="/anmelden" />}>
              <LogIn aria-hidden="true" />
              Mit Organisationskonto anmelden
            </DropdownMenuItem>
            <DropdownMenuItem render={<a href="/" />}>
              <ArrowLeft aria-hidden="true" />
              Zurück zu d.velop
            </DropdownMenuItem>
          </>
        ) : (
          <DropdownMenuItem onClick={signOut}>
            <LogOut aria-hidden="true" />
            Abmelden
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function skipToContent(event: React.MouseEvent) {
  event.preventDefault();
  document.getElementById("inhalt")?.focus();
}

export function AppShell({ children }: { children: ReactNode }) {
  const user = use(me);
  const admin = adminPages(user).length > 0;
  const matchRoute = useMatchRoute();
  const creating = (
    ["/vorlagen/$templateRepoId/$templateId", "/fertig/$documentId", "/import", "/dms/dvelop"] as const
  ).some((to) => matchRoute({ to }) || matchRoute({ to, pending: true }))
    ? "page"
    : undefined;

  return (
    <>
      <a
        href="#inhalt"
        onClick={skipToContent}
        className="sr-only rounded-lg bg-card text-sm font-semibold focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-3 focus:py-2 focus:ring-2 focus:ring-ring focus:outline-none"
      >
        Zum Inhalt springen
      </a>
      <header className="sticky top-0 z-40 border-b bg-card">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 pr-[max(--spacing(4),env(safe-area-inset-right))] pl-[max(--spacing(4),env(safe-area-inset-left))] md:h-16 md:gap-6 md:pr-[max(--spacing(6),env(safe-area-inset-right))] md:pl-[max(--spacing(6),env(safe-area-inset-left))]">
          <Link
            to="/"
            aria-label="NeoReport, zur Startseite"
            className={`flex items-center gap-2.5 rounded-lg pointer-coarse:min-h-11 ${focusRing}`}
          >
            <BrandMark />
            <span className="text-lg leading-none font-extrabold tracking-[-0.03em]">NeoReport</span>
          </Link>
          <nav
            aria-label="Hauptnavigation"
            className="hidden gap-1 rounded-full bg-card p-1 ring-1 ring-border md:flex"
          >
            <Link
              to="/"
              activeOptions={{ exact: true, includeSearch: false }}
              aria-current={creating}
              className={navLink}
            >
              Dokument erstellen
            </Link>
            <Link to="/serienbrief" className={navLink}>
              Serienbrief
            </Link>
            {user?.canReview && (
              <Link to="/pruefung" className={navLink}>
                Prüfung
              </Link>
            )}
            {admin ? (
              <Link to="/verwaltung" className={navLink}>
                Verwaltung
              </Link>
            ) : null}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle />
            {user ? <UserMenu user={user} /> : null}
          </div>
        </div>
      </header>
      <div id="inhalt" tabIndex={-1} className="outline-none">
        {children}
      </div>
      <div aria-hidden="true" className="h-[calc(80px+env(safe-area-inset-bottom))] md:hidden" />
      <nav
        aria-label="Hauptnavigation"
        className="fixed right-[max(--spacing(2),env(safe-area-inset-right))] bottom-[calc(--spacing(2)+env(safe-area-inset-bottom))] left-[max(--spacing(2),env(safe-area-inset-left))] z-40 flex rounded-full bg-card p-1 shadow-[0_6px_20px_-8px_rgb(0_0_0/0.25)] ring-1 ring-border md:hidden pointer-coarse:[body:has(:is(input,textarea,select):focus)_&]:hidden"
      >
        <Link to="/" activeOptions={{ exact: true, includeSearch: false }} aria-current={creating} className={tabLink}>
          <FilePlus aria-hidden="true" />
          Erstellen
        </Link>
        <Link to="/serienbrief" className={tabLink}>
          <Files aria-hidden="true" />
          Serienbrief
        </Link>
        {user?.canReview && (
          <Link to="/pruefung" className={tabLink}>
            <ClipboardCheck aria-hidden="true" />
            Prüfung
          </Link>
        )}
        {admin ? (
          <Link to="/verwaltung" className={tabLink}>
            <Settings2 aria-hidden="true" />
            Verwaltung
          </Link>
        ) : null}
      </nav>
    </>
  );
}
