---
status: accepted
date: 2026-12-17
---

# Apache Camel importiert Rechnungen in einem eigenen Prozess

## Kontext

ERP, Portal und Fachverfahren liefern CSV, JSON und XRechnung für dieselbe Rechnungsvorlage. Die Quellformate können sich unabhängig von der Vorlage ändern. NeoReport muss auch ohne diese Importe lauffähig bleiben.

## Optionen

- Apache Camel als separaten Prozess über die bestehende Batch-API anbinden
- Die Importformate direkt in der NeoReport-API verarbeiten

## Entscheidung

Die [Camel-Routen](../../camel/neoreport.camel.yaml) übersetzen die Quelldaten in das Datenmodell der Vorlage und übergeben sie an `POST /api/v1/batches`. So bleiben die Abhängigkeiten für die Quellformate auf den Import beschränkt und NeoReport validiert und rendert alle Aufträge auf demselben Weg.

### Konsequenzen

- Gut: Benennt das ERP eine CSV-Spalte um, genügt eine Änderung am [CSV-Mapping](../../camel/mappings/erp-csv.jsonata). NeoReport und die Vorlage bleiben unverändert.
- Schlecht: Wer den Import nutzt, muss einen zusätzlichen Prozess betreiben und dessen API-Schlüssel verwalten.
