---
status: accepted
date: 2026-12-10
---

# Eine Instanz pro Kunde

## Kontext

Jeder Kunde bringt ein eigenes Vorlagen-Repo, eigenes SSO und ein eigenes DMS mit, das meist On-Premises läuft.

## Optionen

- Eine Instanz aus App-Service und PostgreSQL pro Kunde, konfiguriert per Env-Vars
- Eine mandantenfähige Instanz für alle Kunden

## Entscheidung

Gewählt: eine Instanz pro Kunde, weil Env-Vars dann die gesamte Kundenkonfiguration abdecken und Kundendaten physisch getrennt bleiben.

### Konsequenzen

- Gut: Kein Tenant-Scoping in Code und Datenbank, Betrieb beim Kunden On-Premises möglich ([Infrastruktur](../APP.md#1-infrastruktur-1-instanz-pro-kunde)).
- Schlecht: Deployment und Updates laufen je Kunde.
- Schlecht: Ob d.velop Cloud ein mandantenfähiges Modell verlangt, ist offen ([Cloud-Betrieb](../integration/dvelop.md#7-cloud-betrieb), [Offene Punkte](../APP.md#6-offene-punkte)).
