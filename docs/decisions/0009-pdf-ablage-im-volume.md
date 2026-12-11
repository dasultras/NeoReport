---
status: accepted
date: 2026-12-11
---

# Erzeugte PDFs liegen befristet in einem Volume

## Kontext

Zum Herunterladen erzeugte PDFs aus Formular und Serienbrief müssen Neuladen und Container-Updates überstehen. Ins DMS abgelegte PDFs liegen bereits im DMS.

## Optionen

- Dateien in einem benannten Docker-Volume, befristet und mit Größenobergrenze
- PDFs als `bytea` in PostgreSQL
- Nur im Browser-Tab, wie bisher

## Entscheidung

Gewählt: das befristete Volume mit Obergrenze, weil die PDFs Zwischenergebnisse und keine Archivdaten sind. Datenbank und ihre Backups bleiben frei von Dokumenten, der Speicher wächst nicht unbegrenzt, und anders als im Tab überstehen die PDFs Neuladen und Updates.

### Konsequenzen

- Gut: App und Batch-Worker teilen sich einen Speicher, abrufbar nur über die API mit Session und Eigentümer-Prüfung ([Infrastruktur](../APP.md#1-infrastruktur-1-instanz-pro-kunde)).
- Schlecht: Abgelaufene oder verdrängte PDFs sind weg, dauerhaft aufbewahren muss das DMS.
- Schlecht: Mehrere App-Instanzen auf einem Volume sind nicht vorgesehen, die Obergrenze gilt pro Prozess ([ADR 0005](0005-eine-instanz-pro-kunde.md)).
