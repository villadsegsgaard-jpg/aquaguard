# AquaGuard

Web-Anwendung aus der Maturitätsarbeit «AquaGuard: KI-gestützte Erkennung von
Ertrinkungsgefahr in Hallenbädern» (Villads Egsgaard, Kantonsschule Hohe
Promenade, 2026). Sie wertet die Bilder einer Kamera mit einem
Objekterkennungsmodell aus, zeigt die Erkennungen als Boxen an und schlägt
Alarm, wenn dieselbe Person über mehrere Runden als `drowning` erkannt wird.
Aufbau und Alarmlogik sind in Kapitel 5 der Arbeit beschrieben.

Das Repository wurde am 15.12.2026 für die Abgabe angelegt. Entwickelt wurde
die Anwendung vom 13.09. bis 09.11.2026; den Verlauf mit Daten beschreibt
[ENTWICKLUNG.md](ENTWICKLUNG.md). Den Programmcode hat zu grossen Teilen das
KI-Werkzeug Claude Code erzeugt, gesteuert durch ein von Villads Egsgaard
verfasstes Konzept zu Design, Funktionen und Funktionsweise sowie seine
laufenden Anweisungen (siehe KI-Verzeichnis im Anhang der Arbeit).

## Aufbau

- `frontend/`: React-Oberfläche (Vite) mit fünf Seiten: Live Monitor,
  Alert Log, Pool Map, Analytics, Settings.
- `backend/`: Node.js-Server (Express, WebSocket). Leitet Bilder an das
  Modell weiter, speichert Alarme, Alarmbilder und Einstellungen als Dateien
  in `data/`. Der API-Schlüssel bleibt im Backend und gelangt nie in den
  Browser.

Bildquellen im Live Monitor: Webcam, Smartphone (über das lokale Netz),
Bildschirmaufnahme, Videodatei, Bildfolge.

## Starten

Voraussetzung: Node.js.

```bash
npm install                # Hilfspaket zum gemeinsamen Start
npm run install:all        # Pakete für backend/ und frontend/
cp backend/.env.example backend/.env
```

In `backend/.env` den eigenen Roboflow-API-Schlüssel eintragen (oder später
in den Settings). Für das Modell der Arbeit (Version 3, RF-DETR-large):

```
ROBOFLOW_MODEL_ID=maturv3
ROBOFLOW_MODEL_VERSION=2
CONFIDENCE_THRESHOLD=0.40
```

Dann:

```bash
npm run dev
```

- Frontend: http://localhost:5173
- Backend: http://localhost:3001

`backend/.env` darf nie ins Repository (steht in `.gitignore`).

## Hinweise

- **Lokale Inferenz:** Statt der Roboflow-Cloud kann ein lokaler
  Inferenzserver verwendet werden (`ROBOFLOW_API_URL=http://127.0.0.1:9001`).
  Dessen Einrichtung liegt im Projektordner der Arbeit und ist nicht Teil
  dieses Repositorys.
- **Smartphone als Kamera:** Das Backend startet zusätzlich einen HTTPS-Port
  (3443) für die Smartphone-Seite. Das Zertifikat wird beim ersten Start mit
  `openssl` erzeugt und in `backend/certs/` abgelegt (nicht im Repository).
- **Nicht enthalten:** Testbilder aus fremden Datensätzen, Alarmbilder aus
  Tests, das Hintergrundfoto der Pool Map, Zertifikate und Schlüssel. Das
  Hintergrundfoto legt man in der Anwendung selbst fest (Live Monitor →
  «Use for Heatmap»).
