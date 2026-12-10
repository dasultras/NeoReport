import type { App as Api } from "@neoreport/api";
import { createAuthClient } from "better-auth/react";
import { hc } from "hono/client";
import { LogIn, LogOut, Monitor, Moon, Sun } from "lucide-react";
import { use, useState } from "react";
import { Button } from "@/components/ui/button";

const api = hc<Api>("/");
const authClient = createAuthClient();
const mePromise = api.api.v1.me.$get().then((response) => (response.ok ? response.json() : null));

async function signOut() {
  await authClient.signOut();
  location.reload();
}

const themes = {
  system: { next: "light", label: "System", Icon: Monitor },
  light: { next: "dark", label: "Hell", Icon: Sun },
  dark: { next: "system", label: "Dunkel", Icon: Moon },
} as const;
type Theme = keyof typeof themes;

function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => {
    const explicit = document.documentElement.dataset.theme;
    return explicit === "light" || explicit === "dark" ? explicit : "system";
  });
  const { next, label, Icon } = themes[theme];

  function cycle() {
    if (next === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = next;
    try {
      if (next === "system") localStorage.removeItem("neoreport-theme");
      else localStorage.setItem("neoreport-theme", next);
    } catch {
      // WHY: storage can be blocked; the choice then lasts until reload
    }
    setTheme(next);
  }

  return (
    <Button
      variant="ghost"
      size="icon"
      className="fixed top-4 right-4"
      aria-label={`Farbschema: ${label}`}
      title={`Farbschema: ${label}`}
      onClick={cycle}
    >
      <Icon aria-hidden="true" />
    </Button>
  );
}

export function App() {
  const me = use(mePromise);
  const [failed, setFailed] = useState(false);

  async function signIn() {
    const { error } = await authClient.signIn.social({ provider: "oidc", callbackURL: "/" });
    setFailed(Boolean(error));
  }

  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col justify-center gap-6 p-6">
      <ThemeToggle />
      <h1 className="text-3xl font-bold tracking-tight">NeoReport</h1>
      {me ? (
        <>
          <p>Angemeldet als {me.name}</p>
          <Button variant="outline" size="lg" onClick={signOut}>
            <LogOut aria-hidden="true" data-icon="inline-start" />
            Abmelden
          </Button>
        </>
      ) : (
        <>
          {failed ? <p role="alert">Die Anmeldung hat nicht geklappt. Versuch es noch einmal.</p> : null}
          <Button size="lg" onClick={signIn}>
            <LogIn aria-hidden="true" data-icon="inline-start" />
            Mit Single Sign-on anmelden
          </Button>
        </>
      )}
    </main>
  );
}
