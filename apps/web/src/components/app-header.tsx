import { Link } from "@tanstack/react-router";
import { ArrowLeft, LogOut } from "lucide-react";
import { use } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { appBase, authClient, me } from "@/lib/api";

function Logo() {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className="size-7 text-primary">
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M14 2h21l23 23v29a8 8 0 0 1-8 8H14a8 8 0 0 1-8-8V10a8 8 0 0 1 8-8ZM42 2h14a2 2 0 0 1 2 2v14ZM19.3 15.5h14.4a1.3 1.3 0 0 1 1.3 1.3v2.9a1.3 1.3 0 0 1-1.3 1.3H19.3a1.3 1.3 0 0 1-1.3-1.3v-2.9a1.3 1.3 0 0 1 1.3-1.3ZM18 41.16l10.11-7.48 5.91 3.55 2.02-.04L46 30.67v-4.54l-11.04 7.23-5.98-3.59-2.11.1L18 36.44ZM18.9 46.4h26.2a.9.9 0 0 1 .9.9v1.8a.9.9 0 0 1-.9.9H18.9a.9.9 0 0 1-.9-.9v-1.8a.9.9 0 0 1 .9-.9Z"
      />
    </svg>
  );
}

const navLink = buttonVariants({
  variant: "ghost",
  className: "aria-[current=page]:bg-secondary aria-[current=page]:text-primary",
});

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
  location.assign(`${appBase}anmelden`);
}

export function AppHeader() {
  const user = use(me);

  return (
    <header className="border-b bg-card">
      <div className="mx-auto flex min-h-16 max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-6 py-2">
        <Link to="/" aria-label="NeoReport, zur Startseite" className="flex items-center gap-2.5 rounded-lg">
          <Logo />
          <span className="text-lg leading-none font-extrabold tracking-[-0.03em]">NeoReport</span>
        </Link>
        <nav
          aria-label="Hauptnavigation"
          className="order-last flex basis-full flex-wrap gap-1 sm:order-none sm:flex-1 sm:basis-auto"
        >
          <Link to="/" activeOptions={{ exact: true }} className={navLink}>
            Dokument erstellen
          </Link>
          <Link to="/serienbrief" className={navLink}>
            Serienbrief
          </Link>
          {user?.role === "admin" ? (
            <Link to="/verwaltung" className={navLink}>
              Verwaltung
            </Link>
          ) : null}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <ThemeToggle />
          {user ? (
            <>
              <Avatar>
                <AvatarFallback>{initials(user.name)}</AvatarFallback>
              </Avatar>
              <span className="hidden flex-col text-sm leading-tight sm:flex">
                <span className="font-semibold">{user.name}</span>
                <span className="text-muted-foreground">{user.email}</span>
              </span>
              {user.sessionSource === "dvelop" ? (
                <a
                  href="/"
                  aria-label="Zurück zu d.velop"
                  title="Zurück zu d.velop"
                  className={buttonVariants({ variant: "ghost", size: "icon" })}
                >
                  <ArrowLeft />
                </a>
              ) : (
                <Button variant="ghost" size="icon" aria-label="Abmelden" title="Abmelden" onClick={signOut}>
                  <LogOut />
                </Button>
              )}
            </>
          ) : null}
        </div>
      </div>
    </header>
  );
}
