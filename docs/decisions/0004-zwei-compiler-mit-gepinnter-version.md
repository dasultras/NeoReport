---
status: accepted
date: 2026-12-10
---

# Zwei fertige Typst-Compiler auf derselben Version

## Kontext

Die Formular-Vorschau soll sich beim Tippen sofort aktualisieren. Das finale PDF/A-3b entsteht auf dem Server und muss mit der Vorschau übereinstimmen.

## Optionen

- `typst.ts` (WASM) im Browser für die Vorschau, Typst-CLI auf dem Server für das PDF
- Vorschau bei jeder Änderung auf dem Server rendern
- Eigener Rust/WASM-Core mit `typst-as-lib` und `lopdf` für beides

## Entscheidung

Gewählt: zwei fertige Compiler auf derselben fixierten Version, weil `typst.ts` warm in rund 10 ms ohne Roundtrip rendert und die CLI PDF/A-3b ohne eigenen Code liefert. Der eigene Core lief im Spike, lohnt sich aber erst, wenn der Browser offline echte PDFs erzeugen muss.

### Konsequenzen

- Gut: Kein eigener Compiler-Code, Vorschau ohne Serverlast.
- Schlecht: Typst-Upgrades warten auf eine passende `typst.ts`-Version, und die CI muss Layout-Drift ausschließen ([Versions-Pinning](../APP.md#3-rendering-fonts--pdfa-3-envelope)).
- Schlecht: Fonts gehen an den Browser. Verbietet die Font-Lizenz das, rendert der Server die Vorschau als SVG.
