import { Monitor, Moon, Sun } from "lucide-react";
import { useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";

const themes = {
  system: { next: "light", label: "System", Icon: Monitor },
  light: { next: "dark", label: "Hell", Icon: Sun },
  dark: { next: "system", label: "Dunkel", Icon: Moon },
} as const;
type Theme = keyof typeof themes;

export function ThemeToggle({ className }: { className?: string }) {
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
      className={cn("text-muted-foreground", className)}
      aria-label="Darstellung"
      title={`Darstellung: ${label}`}
      onClick={cycle}
    >
      <Icon aria-hidden="true" />
    </Button>
  );
}
