# Moderne Open-Source Template-Management-Lösungen

Derzeit deckt keine einzelne Open-Source-Plattform alle Funktionen von Omnidocs (Corporate-Design-Governance, visuelle Pflege, geführte Formulare, leichtgewichtiges Rendering und DMS-Anbindung) vollständig ab:

| Projekt            | Repository                      | GitHub Stars | Lizenz           | Tech-Stack & Fokus               | Stärken & Grenzen                                                                                                                    |
| :----------------- | :------------------------------ | :----------- | :--------------- | :------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- |
| **Gotenberg**      | `gotenberg/gotenberg`           | ~10.000      | MIT              | Go-API (Chromium & LibreOffice)  | De-facto-Standard für containerisierte PDF/A-Pipelines; reine Konvertierungs-Engine ohne Template-UI oder Klausellogik.              |
| **pdfme**          | `pdfme/pdfme`                   | ~4.000       | MIT              | TypeScript, React, JSON Schema   | Moderner Browser-WYSIWYG-Editor + automatische Formular-UI; gut für fixe Formulare, schwach bei komplexem mehrseitigem Fließtext.    |
| **Carbone**        | `carboneio/carbone`             | ~1.700       | Community / AGPL | Node.js (DOCX, XLSX, ODT, HTML)  | Strikte Trennung von Office-Template und JSON-Daten; nutzt für PDFs weiterhin LibreOffice und bietet kaum Governance-UI im OSS-Kern. |
| **Docassemble**    | `jhpyle/docassemble`            | ~1.200       | MIT              | Python, YAML, Markdown, DOCX/PDF | Sehr stark für geführte Interviews, Entscheidungsbäume und bedingte Textbausteine; schwergewichtiger Monolith statt Edge/WASM.       |
| **Accord Project** | `accordproject/template-engine` | ~200         | Apache-2.0       | TypeScript, Markdown, Concerto   | „Contracts-as-Code“ mit strikter Typvalidierung und Klausellogik; Fokus auf Vertragsstruktur statt Corporate-Design-Layouts.         |
