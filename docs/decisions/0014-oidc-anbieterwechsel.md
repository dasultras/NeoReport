---
status: accepted
date: 2026-12-17
---

# Zwei Anmeldungen verbinden das bestehende Konto mit dem neuen OIDC-Anbieter

## Kontext

Beim Wechsel des Anbieters kann dieselbe Person ein anderes Subject erhalten. Eine E-Mail-Adresse kann später einer anderen Person gehören.

## Optionen

- Konten anhand der E-Mail-Adresse zuordnen. Das kann Rechte und Dokumenthistorie an die falsche Person übertragen.
- Die bisherige Sitzung und eine Anmeldung beim neuen Anbieter gemeinsam prüfen.

## Entscheidung

Better Auth prüft die zweite Identität getrennt von der laufenden Sitzung. Erst bei der [Aktivierung](../APP.md#oidc-anbieter-wechseln) übernimmt NeoReport die bestätigten Verknüpfungen zu bestehenden lokalen IDs. In der UI muss der aktivierende Systemadmin sein eigenes Konto in derselben Sitzung bestätigt haben. Bei einer per Environment vorgegebenen Konfiguration aktiviert der Betreiber das vorbereitete Ziel beim Deployment. Dafür muss die Sitzung mindestens eines bestätigten Systemadmins noch gültig sein.

## Konsequenzen

- Der bisherige Anbieter bleibt bis zur Aktivierung verfügbar. Ein Abbruch lässt bestehende Konten unberührt.
- Fehlt der bisherige Zugang, kann der Betreiber per Serverkonsole einen einmaligen Nachweis für einen bestehenden Systemadmin ausstellen. Auch dann muss der aktive Anbieter die neue Identität bestätigen.
