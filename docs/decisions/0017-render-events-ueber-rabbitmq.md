---
status: accepted
date: 2026-12-22
---

# RabbitMQ verteilt Render-Events als optionaler Broker

## Kontext

Wer einen Auftrag über die API erstellt, erfährt nur durch wiederholtes Abfragen, wann das PDF fertig ist. Mehrere Systeme sollen unabhängig voneinander reagieren können, auch wenn sie zeitweise offline sind. [pg-boss](0006-pg-boss-als-job-queue.md) ist dafür ungeeignet, weil Empfänger sonst Zugriff auf die Datenbank bräuchten.

## Optionen

- Events über AMQP 0-9-1 an einen Topic Exchange in RabbitMQ veröffentlichen
- Empfänger weiter die Batch-API abfragen lassen

## Entscheidung

Mit `RABBITMQ_URL` veröffentlicht NeoReport [`render.succeeded` und `render.failed`](../../apps/api/src/events.ts). Status und Event-Job landen in derselben PostgreSQL-Transaktion, pg-boss stellt den Job danach dem Broker zu. Das Event enthält nur IDs, Status und Dateiname, das PDF bleibt hinter der API.

### Konsequenzen

- Gut: Ein Ausfall des Brokers verzögert Events, verliert sie aber nicht. Ohne `RABBITMQ_URL` bleibt es bei zwei Laufzeitkomponenten.
- Schlecht: Events können doppelt oder in anderer Reihenfolge ankommen. Empfänger müssen damit umgehen.
- Schlecht: Jeder Empfänger sieht IDs und Dateinamen aller Aufträge der Instanz. Der Zugang zum Broker muss entsprechend beschränkt sein.
