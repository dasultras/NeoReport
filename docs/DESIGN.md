---
version: alpha
name: NeoReport
description: Klar geführt, modern, technisch; Hell- und Dunkelmodus mit Electric Violet (Polycure-Palette).
colors:
  # Polycure-Palette: Electric Violet auf Zinc-Neutraltönen.
  # shadcn-Konvention, damit sie 1:1 den CSS-Variablen entsprechen; Werte für den hellen Modus.
  primary: "#7C3AED"
  primary-foreground: "#FFFFFF"
  background: "#FFFFFF"
  foreground: "#18181B"
  card: "#FFFFFF"
  secondary: "#F2F2F4"
  muted-foreground: "#55555E"
  border: "#00000017"
  input: "#8E8E97"
  ring: "#7C3AED"
  destructive: "#BE123C"
colors-dark:
  primary: "#7C3AED"
  primary-foreground: "#FFFFFF"
  background: "#161618"
  foreground: "#F4F4F5"
  card: "#1E1E21"
  secondary: "#26262A"
  muted-foreground: "#A8A8B1"
  border: "#FFFFFF14"
  input: "#6B6B74"
  ring: "#8B5CF6"
  destructive: "#FDA4AF"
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
    textColor: "{colors.primary}"
    typography: "{typography.label-sm}"
  tab-item-inactive:
    textColor: "{colors.muted-foreground}"
    typography: "{typography.label-sm}"
---

## Overview

Ziel: klar geführt, modern, clean, funktional

- Hell- und Dunkelmodus: Standard folgt dem System, der Toggle oben rechts wählt System, Hell oder Dunkel (gespeichert im Browser)
- Zielgruppe sind Leute die ein wenig Tech-affiner sind, ist aber für jeden gedacht
- Soll spielerisch, aber professionell und modern wirken

# Farben

Palette aus Polycure: Electric Violet (`#8B5CF6`) als Markenakzent auf Zinc-Neutraltönen.

- `primary` ist in beiden Modi `#7C3AED`: Weiß auf `#8B5CF6` erreicht nur 4,2:1, auf `#7C3AED` 5,7:1.
- `#8B5CF6` bleibt Fokusring (`ring`) im Dunkelmodus.
- `secondary`, `muted` und `accent` teilen sich eine Fläche (`secondary`); `accent` ist nach shadcn-Konvention die Hover-Fläche, nicht die Markenfarbe.
- `input` nutzt die `subtle`-Grautöne aus Polycure, damit Eingaberahmen 3:1 Kontrast erreichen.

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
