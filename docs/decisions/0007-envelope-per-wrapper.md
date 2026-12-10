---
status: accepted
date: 2026-12-10
---

# Ein Wrapper des Servers hängt den Envelope an

## Kontext

Jedes PDF trägt `payload.json`, `schema.json` und `manifest.json` ([ADR 0003](0003-datenschicht-im-pdf-a-3b.md)). Die Vorlagen pflegen Kunden in ihrem Repo, der Envelope ist Sache der Plattform.

## Optionen

- Der Server kompiliert einen festen Wrapper über stdin. Er bindet die Vorlage per `include` ein und hängt die Dateien per `pdf.attach` an, das Payload kommt als `--input payload=…`.
- Jede Vorlage hängt den Envelope selbst an, etwa über `@corp/design`.
- Der Server hängt die Dateien nachträglich mit `pdf-lib` an das fertige PDF.

## Entscheidung

Gewählt: der Wrapper, weil Vorlagen dann nichts vom Envelope wissen und Typst selbst das PDF/A-3b samt `AFRelationship` schreibt. Beim nachträglichen Anhängen müsste eigener Code PDF/A-Konformität und Tagging erhalten. Mit Envelope-Code in jeder Vorlage würde er sich je Kunde auseinanderentwickeln.

### Konsequenzen

- Gut: Vorlagen lesen das Payload in einer Zeile aus `sys.inputs.payload` und fallen auf `example.json` zurück. So kompilieren sie lokal und in der CI ohne Server ([Demo-Repo](https://github.com/dasultras/NeoReport-Vorlagen)).
- Gut: Vorlagen bekommen das Payload ohne `x-internal`-Felder und können interne Felder nicht drucken.
- Schlecht: Linux begrenzt ein CLI-Argument auf 128 KiB, darum lehnt `POST /api/v1/render` Bodys über 100 KiB ab. Größere Payloads bräuchten eine Datei im Root des Klons.
