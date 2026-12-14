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
  success: "#047857"
  warning: "#A16207"
  category-1: "#D97706"
  category-2: "#2563EB"
  category-3: "#E11D48"
  category-4: "#059669"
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
  success: "#6EE7B7"
  warning: "#FCD34D"
  category-1: "#FBBF24"
  category-2: "#60A5FA"
  category-3: "#FB7185"
  category-4: "#34D399"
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
    padding: "{spacing.xs}"
  tab-item-active:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.full}"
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
- Aktive Einträge in Header-Navigation, Tab-Bar und Verwaltungsnavigation sind eine `primary`-Fläche mit `primary-foreground`-Text (5,7:1). `primary` ist nie Textfarbe: Auf `secondary` erreicht es im Dunkelmodus nur 2,65:1. Links stehen deshalb in `foreground` mit Unterstreichung.
- `secondary`, `muted` und `accent` teilen sich eine Fläche (`secondary`); `accent` ist nach shadcn-Konvention die Hover-Fläche, nicht die Markenfarbe.
- `input` nutzt die `subtle`-Grautöne aus Polycure, damit Eingaberahmen 3:1 Kontrast erreichen.
- `success` und `warning` sind die `ok`- und `warn`-Töne aus Polycure, für Status-Badges wie „Aktuell“ oder „Wird wiederholt“. Fehler bleiben `destructive`.
- `category-1` bis `category-4` (Amber, Blau, Rose, Smaragd aus Polycure) markieren Vorlagen-Kategorien, nur als Farbfeld neben dem Kategorienamen, nie als alleiniger Bedeutungsträger.

# Brand & Logo

![NeoReport Bildmarke](../apps/web/public/favicon.svg)

## Bildmarke (Dokument mit Bevel-Trendlinie)

- **Stil:** Flache, einfarbige Silhouette mit transparenten Negativraum-Aussparungen (`fill-rule="evenodd"`, **keine Verläufe**, keine Schlagschatten oder 3D-Effekte). Bleibt bis `16×16px` Favicon-Größe gestochen scharf.
- **Basis-Geometrie (`viewBox="0 0 64 64"`):** Abgeleitet von der minimalen Tax-Tracker-Dokumentform – Dokumentkörper `52×60` (`x: 6..58`, `y: 2..62`, Außenradius `rx = 8`) mit 45°-abgeschnittener Ecke oben rechts (`(35,2) → (58,25)`) und abgesetztem Dreieck (`(42,2) → (58,18)`, `rx = 2`). Bewusst ohne Euro-Symbol (`€`) und ohne konzentrische Steuererklärungs-Ecken.
- **Binnenaufbau (`x: 18..46`, einheitlich `12u` Seiten- und Unterrand):**
  - **Titelbalken oben links:** `17×5.5` (`x: 18..35`, `y: 15.5..21.0`, `rx = 1.3`) – lässt dem Diagonal-Streifen oben rechts klaren Raum.
  - **Trendlinie (Bevel Cut):** `3.8u` starke Verlaufslinie (`(18,38.8) → (28,31.4) → (35,35.6) → (46,28.4)`) mit gekappten Fasen-Ecken (`bevel`, ohne spitze Miter-Überstände) und vertikal bündigen Enden an `x = 18` und `x = 46`.
  - **Fußzeile:** Bündige Textlinie `28×3.6` (`x: 18..46`, `y: 46.4..50.0`, `rx = 0.9`) mit jeweils `5.8u` Abstand zum Chart-Bereich.

## Wortmarke & Lockup

- **Text:** `NeoReport`
- **Schrift:** `Plus Jakarta Sans`, **800 ExtraBold**, `letter-spacing: -0.03em`, `line-height: 1.05` (`1.0` im Inline-Lockup).
- **Farbvarianten:**
  - **Standard Light:** Bildmarke in **Electric Violet (`#7C3AED`)** + Wortmarke in `#18181B` auf `#FFFFFF`.
  - **Standard Dark:** Bildmarke in **Electric Violet (`#8B5CF6`)** + Wortmarke in `#F4F4F5` auf `#161618` / `#1E1E21`.
  - **Monochrome:** Bildmarke und Wortmarke einfarbig in `#18181B` (Light / Druck) bzw. `#F4F4F5` (Dark).

## Assets im Repo

- `apps/web/public/favicon.svg`: skalierbares SVG-Favicon (`fill="#8B5CF6"`, transparente Negativraum-Aussparungen)
- `docs/brand/neoreport-logo.svg`: horizontaler Lockup für Light- und adaptive Oberflächen (`#7C3AED` / `#18181B`, `@media (prefers-color-scheme: dark)` Fallback)
- `docs/brand/neoreport-logo-dark.svg`: horizontaler Lockup für Dark-Surfaces (`#8B5CF6` / `#F4F4F5`)

# Icons

**Lucide** (`lucide-react`)

# Typography

**Primary Font (Wortmarke, UI & Headlines):** `Plus Jakarta Sans` (Fallback: `system-ui`, `-apple-system`, `sans-serif`; in `apps/web` via `@fontsource-variable/plus-jakarta-sans`)

- Für Wortmarke, Headlines, Fließtext, Buttons, Labels und Navigationskomponenten.
- Moderne, geometrische Grotesk mit hoher Lesbarkeit, frischer Tonalität und subtilem Tech-Appeal.

**Monospace & Tabular Data:** `JetBrains Mono` (Fallback: `SF Mono`, `Menlo`, `monospace`; in `apps/web` via `@fontsource-variable/jetbrains-mono`)

- Für Template-IDs (`invoice-de`), Git-Commit-SHAs (`a4f9c12`), PDF/A-3-Artefakte (`payload.json`, `schema.json`, `manifest.json`, `*.pdf`), Typst-Ausdrücke, Schemaversionen und DMS-Indexfelder.
- Verhindert das Verrutschen von Zahlen- und Code-Spalten und unterstreicht die deterministische Präzision der Rendering-Pipeline.
