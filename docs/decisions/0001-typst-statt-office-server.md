---
status: accepted
date: 2026-12-10
---

# Typst statt Office-Server

## Kontext

NeoReport ersetzt Office-Server-Lösungen wie Omnidocs und soll self-hosting-fähig, leichtgewichtig und reproduzierbar PDF/A-3b erzeugen. Keine Open-Source-Plattform deckt das ab ([Marktanalyse](../marktanalyse.md)).

## Optionen

- Typst-Vorlagen, gerendert mit Typst-CLI und `typst.ts`
- DOCX-Vorlagen mit LibreOffice-Konvertierung, etwa Carbone oder Gotenberg
- Browser-WYSIWYG-Formulare mit pdfme

## Entscheidung

Gewählt: Typst, weil ein einzelnes Binary PDF/A-3b in rund 60 ms erzeugt, Vorlagen als Text in Git reviewbar sind und derselbe Compiler als WASM im Browser läuft. LibreOffice wäre ein schwerer Zusatzdienst, pdfme ist schwach bei mehrseitigem Fließtext.

### Konsequenzen

- Gut: Kein Office-Server im Betrieb, Rendering ist ein Prozessaufruf ([Rendering](../APP.md#3-rendering-fonts--pdfa-3-envelope)).
- Schlecht: Bestehende Word-Vorlagen müssen nach Typst migriert werden ([Xential-Migration](../integration/xential-typst-migration.md)).
- Schlecht: Fertige Dokumente lassen sich nicht frei wie in Word nachbearbeiten. Ob Formular und Markdown-Freitext reichen, ist offen ([Offene Punkte](../APP.md#6-offene-punkte)).
