#let data = json(bytes(sys.inputs.payload))
#set text(font: "Fira Sans", lang: "de", size: 11pt)
#set page(margin: 28mm)
#text(fill: rgb("#576474"))[Personalabteilung · Muster GmbH]
#v(16mm)
#text(size: 24pt)[Arbeitsvertrag]
#v(6mm)
Die Muster GmbH stellt #data.name für die Position „#data.position“ ein.
#v(14mm)
#text(size: 9pt, fill: rgb("#576474"))[Beispieldokument für NeoReport · Nur für Testzwecke]
