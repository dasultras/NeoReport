def card(title, lead, hold):
    return {"title": title, "lead": lead, "hold": hold}


def shot(title, clips, *lines, hold=0):
    return {"title": title, "clips": clips, "lines": lines, "hold": hold}


WALKTHROUGH_PILOT = [
    card("Rechnung mit Live-Vorschau", "NeoReport", 1.3),
    shot("Rechnung erfassen", [("invoice-customer", 600, 3650)],
         "In NeoReport füllst du die Rechnung im Browser aus."),
    shot("Live-Vorschau", [("invoice-position", 2020, 5260)],
         "Typst aktualisiert die Vorschau beim Tippen."),
    shot("Dokument ablegen", [("store", 700, 1450), ("store-result", 130, 3080)],
         ("Am Ende speicherst du das Dokument als PDF A drei B.",
          "Am Ende speicherst du das Dokument als PDF/A-3b.")),
]

WALKTHROUGH = [
    card("Von der Vorlage ins DMS", "NeoReport", 2.4),
    shot("Anmelden und Vorlage wählen",
         [("login", 1100, 2750), ("list", 700, 2080)],
         "Du meldest dich per Single Sign-on an.", "Dann wählst du die Rechnungsvorlage."),
    shot("Kunde und Rechnung",
         [("invoice-customer", 590, 3440), ("invoice-number", 1450, 2550)],
         "Im Formular erfasst du Kunde, Adresse und Rechnungsnummer."),
    shot("Position und Live-Vorschau", [("invoice-position", 640, 5850)],
         ("Sobald du Position und Preis ergänzt, aktualisiert Taipst die Vorschau.",
          "Sobald du Position und Preis ergänzt, aktualisiert Typst die Vorschau."),
         "Du siehst sofort, wie die Rechnung aussieht."),
    shot("Dokument ablegen", [("store", 635, 1450), ("store-result", 0, 3110)],
         ("Ein Klick legt die Rechnung als PDF A drei B im DMS ab.",
          "Ein Klick legt die Rechnung als PDF/A-3b im DMS ab."),
         "Payload, Schema und Manifest stecken in der Datei."),
    shot("Metadaten in Paperless", [("paperless", 160, 4720)],
         ("In Paperless N G X sind Titel und Korrespondent schon eingetragen.",
          "In Paperless-ngx sind Titel und Korrespondent schon eingetragen.")),
    shot("Vorlagenstand in Git", [("admin-vorlagen", 250, 4400)],
         "Änderungen an der Vorlage landen in Git.",
         "Das Formular folgt dem Schema der Vorlage."),
    card("NeoReport", "github.com/dasultras/NeoReport", 3.5),
]

OVERVIEW = [
    card("Vorlagen zentral pflegen", "NeoReport", 2.7),
    shot("Vorlagen und Versionen", [("admin-vorlagen", 250, 5500)],
         "Wenn Abteilungen eigene Vorlagen verschicken, ist schnell unklar, welche Fassung gilt.",
         "NeoReport hält die Vorlagen zentral in Git."),
    shot("Änderungen mit Review", [("admin-vorlagen", 2900, 5550)],
         "Änderungen lassen sich im Repository prüfen und bei Bedarf zurücknehmen.",
         "NeoReport zeigt, welcher Stand geladen ist."),
    card("Ein Formular pro Vorlage", "Erfassung und Live-Vorschau", 2.25),
    shot("Erfassung im Browser",
         [("invoice-customer", 590, 3400), ("invoice-number", 1400, 2570)],
         "Das Team füllt die Felder im Browser aus.",
         "Pflichtfelder und Schritte kommen aus dem Schema der Vorlage."),
    shot("Live-Vorschau", [("invoice-position", 640, 5860)],
         ("Taipst aktualisiert beim Tippen die Vorschau.",
          "Typst aktualisiert beim Tippen die Vorschau."),
         "So sieht das Team schon beim Erfassen, was im Dokument steht."),
    card("Daten im Dokument", "PDF/A-3b mit eingebetteten Formulardaten", 2.25),
    shot("PDF und eingebettete Daten", [("store-result", 130, 3830)],
         ("Das Ergebnis ist ein PDF A drei B mit Payload, Schema und Manifest.",
          "Das Ergebnis ist ein PDF/A-3b mit Payload, Schema und Manifest.")),
    shot("Vorhandenes Dokument importieren", [("import", 2310, 8390)],
         "Beim Import eines bestehenden Dokuments kann NeoReport die eingebetteten Daten wieder ins Formular laden."),
    card("Ablage und Serienbriefe", "Paperless-ngx und d.velop documents", 2.3),
    shot("DMS und Metadaten", [("paperless", 20, 5330)],
         ("Die Ablage geht an Paperless N G X oder an Develop Documents.",
          "Die Ablage geht an Paperless-ngx oder an d.velop documents."),
         "Titel und weitere Metadaten kommen aus dem Formular."),
    shot("Serienbrief", [("serienbrief", 2450, 7180)],
         "Serienbriefe verarbeiten eine ganze Empfängerliste auf einmal."),
    shot("Zugänge", [("admin-zugaenge", 850, 5320)],
         ("Der Zugang läuft über O I D C. Administratoren verwalten die Zugänge und Vorlagen.",
          "Der Zugang läuft über OIDC. Administratoren verwalten die Zugänge und Vorlagen.")),
    card("NeoReport", "Quellcode auf github.com/dasultras/NeoReport", 3.6),
]

TRAILER = [
    card("Von der Vorlage ins DMS", "NeoReport", 2.35),
    shot("Vorlage aus Git wählen", [("list", 150, 2000)]),
    shot("Rechnung im Browser erfassen", [("invoice-customer", 590, 4390)]),
    shot("Die Vorschau aktualisiert sich", [("invoice-position", 660, 5720)]),
    shot("Als PDF/A-3b ablegen", [("store", 650, 1440), ("store-result", 100, 2840)]),
    shot("Metadaten in Paperless", [("paperless", 270, 4120)]),
    card("NeoReport", "github.com/dasultras/NeoReport", 3.25),
]

CUTS = {
    "WalkthroughPilot": ("b-pilot", WALKTHROUGH_PILOT),
    "Walkthrough": ("b-walkthrough", WALKTHROUGH),
    "Overview": ("c-entscheider", OVERVIEW),
    "Trailer": ("a-trailer", TRAILER),
}
