---
status: accepted
date: 2026-12-17
---

# Vorlagenfreigaben mit den Ordnern versionieren

## Kontext

Teams pflegen Vorlagen in [getrennten Repositories](0011-vorlagenquellen.md). Sie sollen die Freigabe eines ganzen Teilbaums gemeinsam prüfen können. Ein Wechsel des Identity Provider darf keine Änderung in Git erfordern.

## Optionen

- Eine zentrale Datei pro Repository bündelt alle Regeln. Bei jeder Verschiebung muss das Team die Pfade in der Datei anpassen. Änderungen verschiedener Teams treffen dieselbe Datei.
- Eine optionale `access.json` pro Ordner wandert beim Verschieben mit. Die wirksame Regel ergibt sich aus dem Pfad, eine Gesamtübersicht muss den Baum auswerten.

## Entscheidung

Der aktive Git-Stand liefert die jeweils nächstgelegene Regel mit stabilen lokalen Gruppenschlüsseln und den Aktionen `use`, `edit` und `publish`. PostgreSQL verwaltet Gruppen und Mitgliedschaften. Für das Review speichert NeoReport Autor, Quelle, Basis, Commit und die angezeigten Änderungen.

## Konsequenzen

- Die [Verwaltung](../APP.md#vorlagenquellen) und die API werten dieselben Regeln aus. Neue Vorlagen erben die Regel ihres Ordners.
- Eine Ausnahme ersetzt die gesamte geerbte Regel. Wer eine Gruppe in der übergeordneten Regel ergänzt, muss bestehende Ausnahmen gesondert prüfen.
- Der Git-Server muss atomare Pushes unterstützen. Betreiber müssen direkte Schreibzugriffe auf den Zielbranch beschränken, sonst lässt sich das Review außerhalb von NeoReport umgehen.
