---
status: accepted
date: 2026-12-17
---

# NeoReport veröffentlicht den fachlich geprüften Git-Commit

## Kontext

Eine Fachabteilung soll die Vorlage anhand einer PDF-Vorschau prüfen können. Ein persönlicher Arbeitsstand kann sich währenddessen ändern.

## Optionen

- Pull Requests auf dem Git-Host eröffnen und dessen Freigabestatus abfragen. Das erfordert eine Integration je Git-Host und eine Zuordnung der dortigen Konten.
- Einen festen Commit explizit zur Prüfung einreichen und die [Freigaben pro Pfad](0012-ordnerfreigaben.md) für die Entscheidung verwenden.

## Entscheidung

NeoReport bindet die Prüfung an Repository, Ausgangsstand und eingereichten Commit. Eine zweite berechtigte Person entscheidet in der Web-App. Ein atomarer Git-Push prüft beide Referenzen, aktualisiert den Zielbranch und entfernt die Review-Referenz. Git und PostgreSQL haben keine gemeinsame Transaktion. Steht der Zielbranch beim erneuten Abgleich auf dem geprüften Commit und fehlt die Review-Referenz, schließt NeoReport die offene Prüfung ohne weiteren Push ab.

## Konsequenzen

- Die fachliche Prüfung benötigt kein Konto auf dem Git-Host. Technisches Review und CI bleiben dort möglich.
- Der Betreiber muss die Schreibrechte für Zielbranch und Review-Referenzen im Git-Host beschränken. Ein direkter Push kann die Prüfung umgehen.
