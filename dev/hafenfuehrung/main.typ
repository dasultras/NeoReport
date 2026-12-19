#import "@preview/tiaoma:0.4.0"

#let data = json(bytes(sys.inputs.at("payload", default: read("example.json"))))
#let date = data.datum.split("-").rev().join(".")
#let ink = rgb("#12384c")
#let sea = rgb("#14696e")
#let pale = rgb("#e3f2ef")
#set document(title: "Hafenführung")
#set text(font: "Fira Sans", lang: "de", size: 12pt, fill: ink)
#set page(
  paper: "a4",
  margin: (x: 22mm, y: 29mm),
  header: [*Hafenbüro Hamburg* #h(1fr) #text(fill: sea)[Besucherservice]],
  footer: context [#text(size: 10pt)[Musterveranstaltung · NeoReport] #h(1fr) #counter(page).display("1 / 1", both: true)],
)
#show heading.where(level: 1): set text(size: 29pt)
#show heading.where(level: 2): set text(size: 16pt, fill: sea)
#set par(leading: 0.8em)
#let banner = image("hafen.svg", width: 100%, alt: "Ein Frachter zwischen Hafenkränen bei Sonnenuntergang")

#banner
#v(6mm)
#for line in data.adresse [#line #linebreak()]
#v(6mm)
= Einladung zur Hafenführung
Wir freuen uns auf Ihren Besuch im historischen Hafen. Gemeinsam gehen wir an Bord, erkunden den Maschinenraum und erleben den Hafen vom Wasser aus.
#v(4mm)
#grid(columns: (2fr, 3fr), row-gutter: 3mm,
  [*Termin*], [*Treffpunkt*],
  [#date · 10 Uhr], [#data.treffpunkt],
)
#v(5mm)
Bitte bringen Sie die Eintrittskarte auf der letzten Seite mit.

#pagebreak()
= Programm
#date #h(1fr) 10 bis 13 Uhr
#v(6mm)
#table(
  columns: (26mm, 1fr), stroke: none, inset: 10pt,
  fill: (_, y) => if y == 0 { ink } else if calc.odd(y) { pale },
  table.header(text(white)[*Uhrzeit*], text(white)[*Station*]),
  [10:00], [*Ankommen* \ Begrüßung und Ausgabe der Schwimmwesten],
  [10:30], [*An Bord* \ Rundgang über die Brücke und durch den Maschinenraum],
  [11:30], [*Hafenrundfahrt* \ Vorbei an den alten Speichern und den Schwimmdocks],
  [12:45], [*Zurück am Kai* \ Zeit für Ihre Fragen an die Besatzung],
)
#v(6mm)
== Anreise
Wir treffen uns hier: #data.treffpunkt. Planen Sie für den Fußweg von der Haltestelle etwa zehn Minuten ein.
== Was Sie mitbringen sollten
- Feste Schuhe mit rutschfester Sohle
- Eine winddichte Jacke für die Fahrt an Deck
- Ihre Eintrittskarte auf Papier oder auf dem Smartphone

#pagebreak()
= Eintrittskarte
#v(5mm)
#banner
#block(width: 100%, inset: 8mm, fill: pale)[
  #text(size: 21pt, weight: "bold")[Hafenführung] \
  #date · 10 bis 13 Uhr \
  #data.treffpunkt
  #v(7mm)
  #line(length: 100%, stroke: (paint: sea, dash: "dashed"))
  #v(5mm)
  #grid(columns: (1fr, auto), align: horizon,
    [*Buchungsnummer* \ #data.ticket],
    block(fill: white, inset: 4mm, tiaoma.qrcode(data.ticket, width: 34mm)),
  )
]
#v(5mm)
Zeigen Sie beim Einstieg den QR-Code vor. Falls er sich nicht scannen lässt, nennen Sie uns Ihre Buchungsnummer.
