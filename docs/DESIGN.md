---
version: alpha
name: NeoReport
description: Klar geführt, modern, clean, funktional (Sovereign Velvet).
colors:
  # Sovereign Velvet: Midnight Plum als strukturgebendes Primary,
  # Bordeaux-Berry (#6B143C) als nobler Akzent auf warmem Alabaster-Hintergrund (#FAF8FB)
  # shadcn-Konvention, damit sie 1:1 den CSS-Variablen entsprechen.
  primary: "#220B1E"
  primary-foreground: "#FFFFFF"
  accent: "#6B143C"
  accent-foreground: "#FFFFFF"
  accent-subtle: "#F7E8EF"
  accent-subtle-foreground: "#6B143C"
  background: "#FAF8FB"
  foreground: "#220B1E"
  muted-foreground: "#70536A"
  card: "#FFFFFF"
  border: "#EBDBE5"
  destructive: "#D64545"
typography:
  font-family-sans: '"Plus Jakarta Sans", system-ui, -apple-system, sans-serif'
  font-family-mono: '"JetBrains Mono", "SF Mono", Menlo, monospace'
  wordmark:
    fontFamily: "{typography.font-family-sans}"
    fontWeight: 800
    lineHeight: 1.05
    letterSpacing: -0.03em
  headline-lg:
    fontFamily: "{typography.font-family-sans}"
    fontSize: 30px
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: -0.03em
  body-md:
    fontFamily: "{typography.font-family-sans}"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.5
  label-sm:
    fontFamily: "{typography.font-family-sans}"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 1.3
  mono-code:
    fontFamily: "{typography.font-family-mono}"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.4
rounded:
  sm: 8px
  md: 10px
  lg: 12px
  full: 999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
components:
  screen:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    typography: "{typography.headline-lg}"
  screen-subtitle:
    textColor: "{colors.muted-foreground}"
    typography: "{typography.body-md}"
  glass-surface:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.lg}"
    padding: "{spacing.md}"
  glass-nav:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.full}"
    padding: "{spacing.sm}"
  tab-item-active:
    textColor: "{colors.accent}"
    typography: "{typography.label-sm}"
  tab-item-inactive:
    textColor: "{colors.muted-foreground}"
    typography: "{typography.label-sm}"
---

## Overview

Ziel: klar geführt, modern, clean, funktional

- Kein Dark Mode, Professional Look vom Light Mode
- Zielgruppe sind Leute die ein wenig Tech-affiner sind, ist aber für jeden gedacht
- Soll spielerisch, aber professionell und modern wirken

# Brand & Logo

# Icons

**Lucide** (`lucide-react`)

# Typography

**Primary Font (UI & Headlines):** `Plus Jakarta Sans` (Fallback: `system-ui`, `-apple-system`, `sans-serif`)

- Für Headlines, Fließtext, Buttons, Labels und Navigationskomponenten.
- Moderne, geometrische Grotesk mit hoher Lesbarkeit, frischer Tonalität und subtilem Tech-Appeal.

**Monospace & Tabular Data:** `JetBrains Mono` (Fallback: `SF Mono`, `Menlo`, `monospace`)

- Für alle Steuer- und Finanzbeträge (`+ 1.482,50 €`), Pauschalen-Fortschritte, ERiC-Feldkennungen (`E0102102`), Dateinamen (`*.pdf`) und KI/MCP-Agenten-Payloads.
- Verhindert das Verrutschen von Zahlenreihen und unterstreicht die algorithmische Präzision.
