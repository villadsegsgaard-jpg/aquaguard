# AquaGuard

KI-gestütztes Ertrinkungserkennungs-Dashboard — das Web-App-Produkt der Maturarbeit
"Entwicklung und Evaluation eines KI-Modells zur Erkennung von Ertrinkungsgefahr in
Hallenbädern". Live-Kamera-Feed → Roboflow-Inferenz → Alarm-Workflow → Alert-Log,
Pool-Heatmap und Analytics.

## Setup

```bash
cd aquaguard
npm run install:all      # installs backend/ and frontend/ dependencies
```

Copy the env template and fill in your Roboflow API key:

```bash
cp backend/.env.example backend/.env
```

Then edit `backend/.env`:

```
ROBOFLOW_API_KEY=your_key_here
ROBOFLOW_MODEL_ID=villads-matur-v1
ROBOFLOW_MODEL_VERSION=1
INFERENCE_INTERVAL_MS=2000
CONFIDENCE_THRESHOLD=0.55
PORT=3001
```

**Important:** the API key is read only by the backend (`process.env.ROBOFLOW_API_KEY`)
and never sent to or stored in the browser. Don't put it in `frontend/`, and never
commit `backend/.env` (it's already in `.gitignore`).

- `ROBOFLOW_MODEL_ID` should match your Roboflow project. It currently points at
  `villads-matur-v1` (Version 1, "Dataset-Matur-V1"). Update to Version 2
  ("crowdtrainiert", `ROBOFLOW_MODEL_VERSION=2`) or the new Version 3
  (RF-DETR-Large, once training completes and depending on which Roboflow account/
  project it ends up under) as the underlying model improves — see the project's
  `CLAUDE.md` and `reports/training/` for the current recommended model/version and
  confidence threshold.

## Run

```bash
npm run dev
```

Runs both servers concurrently (via the root `package.json` + `concurrently`):
- Backend: `http://localhost:3001`
- Frontend: `http://localhost:5173` (proxies `/api` and `/ws` to the backend, see
  `frontend/vite.config.js`)

Or separately: `npm run dev:backend` / `npm run dev:frontend`.

## Folder structure

```
aquaguard/
  backend/           Express API + WebSocket push (routes/, lib/storage.js)
  frontend/          Vite + React single-page app (src/)
  data/
    alerts/          One PNG screenshot + one metadata JSON per confirmed alert
    false_alarms/    Screenshots + metadata for detections marked "False Alarm"
    heatmap.json     All detection points (not just alerts) for the Pool Map page
    events.json      Full event log (alerts, false alarms) backing Analytics
```

`data/alerts/` and `data/false_alarms/` are plain files on disk — no database.
Both are directly zippable (Settings → "Export all data as ZIP") and the
screenshots in `data/false_alarms/` in particular are meant to be uploaded back
to Roboflow as negative examples for the next training round, closing the loop
between real-world false positives and future retraining.

## Notes

- No external UI library — every component is built from the CSS design tokens
  in `frontend/src/index.css` (Linear.app-inspired dark theme).
- Charts use `chart.js` as a normal npm dependency (imported directly, not
  loaded from a CDN `<script>` tag) to avoid load-order race conditions between
  the CDN script and React's render.
- The pool heatmap is a from-scratch Canvas 2D implementation
  (`src/utils/heatmapUtils.js`), not the `heatmap.js` library.
- Zone naming is unified across the app as `{shallow|center|deep}-{a|b}`
  (`src/utils/zonemap.js`), displayed as e.g. "Deep end — Lane A".
- The Settings page's Roboflow fields are read-only/informational: the actual
  API key, model ID and version live only in `backend/.env`.
