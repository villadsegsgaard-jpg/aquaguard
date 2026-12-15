# Entwicklung von AquaGuard

Die Anwendung wurde vom 13.09. bis 09.11.2026 entwickelt, ohne dass die
einzelnen Schritte in Git gespeichert wurden. Dieses Repository wurde erst am
15.12.2026 für die Abgabe angelegt. Die folgende Übersicht stützt sich auf das
Arbeitslog der Maturarbeit (`logs/arbeitslog.md`) und die Berichte in
`reports/webapp/`.

Arbeitsteilung: Konzept (Design, Funktionen, Funktionsweise), Funktionswünsche, Tests im Browser und
Entscheidungen von Villads Egsgaard; Programmcode zu grossen Teilen von
Claude Code nach diesen Vorgaben.

## 13.09.2026: Grundgerüst und erste Funktionen

- Grundgerüst nach dem Konzept: Backend mit allen Schnittstellen und
  WebSocket, Frontend mit fünf Seiten (Live Monitor, Alert Log, Pool Map,
  Analytics, Settings).
- Erster Testlauf im Browser. Drei Fehler gefunden und behoben, unter anderem:
  Der Regler für die Konfidenzschwelle änderte nur die Anzeige, nicht die
  Alarmlogik.
- API-Schlüssel in den Settings eintragbar (wird nie an den Browser
  zurückgegeben); neue Quelle «Bildfolge».
- Alarm zweistufig: erst gelbe Warnung, erst bei anhaltender Erkennung roter
  Alarm.
- Anbindung an Roboflow: längste Fehlersuche des Projekts (Fehler 401, 404,
  405, 400). Ursache: Das Bild wurde als Formularfeld statt als reiner
  Base64-Text verschickt. Danach erste echte Erkennung.
- Test mit 163 Bildern eines fremden Datensatzes über die eigene Schnittstelle
  (Schwelle 0,55: in 145 von 161 auswertbaren Bildern war die stärkste
  Erkennung ein `drowning`).
- Zuschnitt des Erkennungsbereichs («Zoom»): Der Ausschnitt wird vor dem
  Senden auf volle Grösse hochskaliert. Beim Testen erkannte das Modell damit
  spürbar besser. Dazu die Quelle «Bildschirmaufnahme».
- Einstellbares Intervall zwischen zwei Bildern, weil die Boxen beim
  Standardwert von 2 Sekunden oft neben den Personen lagen.
- Live Monitor läuft beim Seitenwechsel weiter (vorher stoppte die Kamera).
- Eskalierender Alarmton: schneller ab 10 Sekunden, Dauerton ab 30 Sekunden.
- Alarmbestätigung nach Anzahl Runden statt nach Sekunden.

## 20.09.2026: Lokaler Inferenzserver

- Das Modell von Version 3 lässt sich lokal statt in der Cloud ausführen
  (Umschalter in den Settings).
- Messung: lokal etwa 440 ms pro Bild, Cloud etwa 200 ms. Der lokale Modus
  blieb trotzdem als Option (ohne Internet, ohne laufende Kosten, Bilder
  verlassen den Rechner nicht).

## 30.09.2026: Bildaufnahme

- Seitenverhältnis bei der Bildaufnahme korrigiert; die Boxen lagen in der
  Anzeige teilweise verschoben.

## 05.10.2026: Demo-Bildfolge

- Bildfolge-Quelle wechselt alle 5 statt 10 Sekunden.

## 11.10.2026: Alarm pro Person

- Die Runden werden pro erkannter Person gezählt statt pro Zone des Beckens.

## 15.10.2026: Pool Map und Personen-Tracking

- Pool Map neu: Kalibrierung über das Foto des Beckens, massstabsgetreue
  Draufsicht und 3D-Ansicht, Becken mit beliebig vielen Ecken.
- Jede erkannte Person erhält eine eigene ID, die von Runde zu Runde über
  Lage und Überlappung der Boxen zugeordnet wird.

## 09.11.2026: Smartphone als Kamera

- Neue Quelle «iPhone Camera»: Das Smartphone schickt sein Kamerabild über
  das lokale Netz (HTTPS-Seite mit QR-Code im Live Monitor, auch über den
  persönlichen Hotspot).

## 10.11.2026: Demonstration im Hallenbad

- Einsatz mit Version 3, Schwelle 0,40 und Alarm nach zwei Runden; ein
  iPhone am Beckenrand als Kamera. Die gespielte Notlage löste Alarm aus
  (Abschnitt 6.3.1 der Arbeit).

## 15.12.2026: Repository

- Repository mit dem Stand der Abgabe angelegt. Weitere Änderungen werden ab
  jetzt als einzelne Commits gespeichert.
