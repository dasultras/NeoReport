---
status: accepted
date: 2026-12-10
---

# pg-boss in PostgreSQL als Job-Queue

## Kontext

Massen-Renders und DMS-Webhooks brauchen Retries, Backoff und Dead-Letter. PostgreSQL läuft ohnehin für Auth und Audit-Logs.

## Optionen

- pg-boss in der vorhandenen PostgreSQL-Datenbank
- Temporal als Workflow-Engine
- Redis-basierte Queue als zusätzlicher Dienst

## Entscheidung

Gewählt: pg-boss, weil Jobs transaktional mit den übrigen Daten in derselben Datenbank landen und kein weiterer Dienst betrieben werden muss.

### Konsequenzen

- Gut: Eine Instanz bleibt bei zwei Laufzeitkomponenten ([Infrastruktur](../APP.md#1-infrastruktur-1-instanz-pro-kunde)).
- Schlecht: Mehrtägige Human-in-the-Loop-Freigaben oder Sagas über instabile DMS-Schnittstellen bildet pg-boss nicht ab. Dafür ist Temporal das vorgesehene Upgrade ([Tech-Stack](../APP.md#5-tech-stack)).
