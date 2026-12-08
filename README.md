# Sajha Plate

Sajha Plate is a full-stack food redistribution platform for coordinating surplus food between verified donors and NGOs, with volunteer-assisted pickup and delivery, impact analytics, and accessible English/Hindi interfaces.

## Features

### Donation and request workflow

- Donors create, edit, cancel, and manage food offers.
- NGOs browse and map available offers, publish food needs, and request pickups.
- Donors approve or decline requests.
- AI-assisted matching ranks eligible NGOs from real data, but never automatically approves requests or assigns volunteers.
- The complete workflow is supported: request approved, volunteer assigned, heading to pickup, arrived at donor, collected, in transit, arrived at NGO, and delivered.
- Pickup and delivery use separate short-lived, hashed verification codes and are confirmed only by authorized users.

### Volunteer management

- Volunteers can register with contact details, service area, availability, working days, time slots, and a profile photo.
- Administrators approve or reject volunteer accounts.
- Verified volunteers see available tasks, accept assignments, decline or cancel them, and provide cancellation reasons.
- The volunteer dashboard shows active assignments, completed deliveries, food quantities, serving estimates, and activity history.
- Volunteers can upload pickup and delivery proof photos. Upload authorization and file validation are handled by the backend.
- Assignment changes create real notifications for the relevant donor, NGO, volunteer, and/or administrator.

### Live workflow status

- A persisted status timeline and timestamps show the latest confirmed stage.
- Leaflet maps show private or public location information only where relevant and authorized.
- Navigation links open donor and NGO destinations in external map applications.
- The app reports volunteer-reported status, not GPS tracking; it does not claim live GPS location.

### English and Hindi accessibility

- English and Hindi UI translations are organized in JSON locale files.
- Language selection is persisted locally.
- The interface includes keyboard-visible focus styles, semantic labels, ARIA descriptions, alert/dialog support, mobile navigation, larger-text controls, and simple-language-friendly copy.
- Hindi voice donation input uses the existing donation form workflow. Gemini transcription and extraction are optional, backend-only integrations.

### Impact Intelligence

- The Impact page calculates actual totals from completed donation records and pickup data.
- Filters support daily, weekly, monthly, yearly, custom date ranges, and previous-period comparison.
- The dashboard includes total donations, completed deliveries, quantities by unit, estimated servings, donor/NGO/volunteer counts, request status, trends, categories, and role-specific summaries.
- The backend provides category, NGO demand, volunteer performance, geographic, environmental, and operational analytics.
- Demand forecasts use transparent Pandas/NumPy and linear-trend methods over recorded monthly need data. Insufficient history is reported without fabricated predictions.
- Environmental output separates recorded quantities from estimates. Waste avoided and CO2e are not claimed unless defensible configured factors are available.
- Maps aggregate actual coordinates with privacy thresholds and do not return private addresses.
- CSV and PDF reports include English/Hindi content, measured values, role-scoped totals, trends, and explicit Gemini availability status.
- The Impact Intelligence assistant answers role-scoped questions using real backend aggregates and the existing Gemini integration only when configured.

### Notifications and administration

- Notifications cover assignments, cancellations, pickup stages, delivery completion, deadlines, and other workflow events.
- The admin dashboard manages account verification, volunteers, active assignments, ongoing pickups, cancelled/disputed requests, completed deliveries, and volunteer performance.
- Protected APIs use authentication and role/ownership checks.

## Technology

- Frontend: React 18, TypeScript, Vite, Tailwind CSS, React Router, Leaflet, Recharts, and localized JSON resources.
- Backend: Python, Flask, Flask-CORS, Gunicorn, Pandas, NumPy, scikit-learn, ReportLab, and HarfBuzz text shaping.
- Database: SQLite with runtime migrations and indexed reporting queries.
- AI: Google Gemini for optional voice/transcription, photo assistance, impact reports, and the impact assistant. Gemini API keys remain in the backend.

## Project layout

```text
Backend/
  app.py                              Flask application, SQLite setup, APIs
  services/
    impact_intelligence.py            Date windows, trends, and demand forecasting
    ngo_matching.py                   Deterministic NGO matching
    ngo_demand.py                     NGO monthly demand estimation
  assets/
    NotoSansDevanagari-Regular.ttf    Hindi PDF font
    OFL-NotoSansDevanagari.txt        Font license
  tests/
    test_sajha_plate_2.py             API and workflow tests
  requirements.txt

project/
  src/
    components/                       Shared navigation, dialogs, maps, pickup, chat, and voice UI
    lib/                              API client, auth context, i18n, and shared types
    pages/                            Role dashboards and impact analytics
    i18n/en.json                      English UI strings
    i18n/hi.json                      Hindi UI strings
  package.json

render.yaml                           Render Blueprint for API and static frontend
```

## Run locally

Use Python 3.10 or later and Node.js 20.19+ or 22.12+.

### 1. Start the backend

```powershell
cd Backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python app.py
```

The API runs at `http://127.0.0.1:5000`.

- Health: `http://127.0.0.1:5000/api/health`
- Default SQLite database: `Backend/sajha_plate.db`
- Set `DATABASE_PATH` to use a different SQLite file.
- Set `FLASK_SECRET_KEY` to a stable secret outside local demos.
- Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` for initial administrator credentials.
- Set `GEMINI_API_KEY` to enable Gemini-backed features.
- Set `GEMINI_MODEL` to override the default `gemini-2.5-flash` model.

Never expose Gemini keys or verification codes in frontend code or API listings. Uploaded proof photos are limited to supported image types and are protected by backend authorization and size validation.

### 2. Start the frontend

Open a second terminal:

```powershell
cd project
npm install
npm run dev
```

Open the Vite URL shown in the terminal, normally `http://localhost:5173`.

The frontend uses `http://127.0.0.1:5000` by default. Set `VITE_API_URL` in `project/.env.local` to use another backend URL:

```dotenv
VITE_API_URL=http://127.0.0.1:5000
```

Restart Vite after changing this value.

## Administrator account

The backend creates the initial administrator only when no usable administrator exists.

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` before first startup. The source includes demo fallback values for local development, but deployments must set secure credentials. Render stores the generated admin password and `FLASK_SECRET_KEY` in service environment settings.

## API overview

All application routes are under `/api`.

| Area | Main endpoints |
| --- | --- |
| Health and authentication | `GET /api/health`, `POST /api/register`, `POST /api/login`, `GET /api/me`, `POST /api/logout` |
| Offers | `GET/POST /api/offers`, `PUT /api/offers/<id>`, `PATCH /api/offers/<id>/cancel` |
| AI matching | `GET /api/matching/offers/<id>`, `GET /api/matching/recommendations/<id>`, `POST /api/matching/offers/<id>/invitations`, `PATCH /api/matching/invitations/<id>` |
| NGO needs | `GET/POST /api/needs`, `GET /api/needs/predictions` |
| Pickup requests | `GET/POST /api/requests`, `GET /api/requests/<id>/events`, approval, cancellation, assignment, collection, handover, and completion routes |
| Volunteer workflow | `GET /api/volunteer/dashboard`, `GET /api/volunteer/tasks`, `PATCH /api/volunteer/availability`, and volunteer assignment/status routes |
| Verification and proof | `POST /api/requests/<id>/pickup-code`, `POST /api/requests/<id>/delivery-code`, `POST/GET /api/requests/<id>/proofs` |
| Notifications | `GET /api/notifications`, `PATCH /api/notifications/read`, `DELETE /api/notifications/<id>` |
| Impact analytics | `GET /api/impact/analytics`, `/forecast`, `/locations`, `/report.csv`, `/report.pdf`; `POST /api/impact/assistant` |
| Administration | `GET /api/admin/overview`, `GET/PATCH` admin user, volunteer, assignment, and report routes |
| Gemini food assistant | `POST /api/chat`, `/api/food-assistant/analyze-photo`, `/api/food-assistant/voice-donation`, `/api/food-assistant/transcribe` |
| Donation records | `GET /api/records` |

Protected endpoints require authenticated sessions and enforce role and ownership rules. Impact reports and geographic data are scoped to the authenticated user.

## Impact report and forecasting behavior

- Analytics are calculated from existing donation, need, pickup, delivery, volunteer, and user records.
- No analytics-only fake records are created.
- Predictions need sufficient observed monthly history and are labeled with uncertainty.
- The API and UI do not claim a volunteer shortage as a staffing forecast unless it can be inferred from open needs and verified volunteer availability.
- Recorded kilograms are direct measured quantities. Serving counts are estimates.
- Waste and CO2e figures remain unavailable until defensible factors are configured.
- Geographic markers and results use aggregated coordinates and minimum-record thresholds.
- Gemini reports and assistant replies can be unavailable or fail without exposing the API key or inventing backend statistics.

## Deploy on Render

[render.yaml](render.yaml) defines:

- `sajha-plate-api`: Flask backend with Gunicorn.
- `sajha-plate-site`: static Vite frontend.

Push the repository to GitHub, open Render, and create a Blueprint from the repository.

The free backend currently uses `/tmp/sajha_plate.db`. This location is temporary: accounts, offers, volunteer records, notifications, and impact history can be lost during restarts or redeployment. Use a persistent database-backed deployment for durable data.
cd "C:\Users\nites\Desktop\project-bolt-sb1-hwexytpx zip\project-bolt-sb1-hwexytpx"
git add README.md
git commit -m "docs: update project README" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
git push origin main

Set these environment values in production:

| Variable | Purpose |
| --- | --- |
| `DATABASE_PATH` | Durable SQLite path or a configured `/tmp` demo path |
| `FLASK_SECRET_KEY` | Stable Flask session secret |
| `FRONTEND_ORIGINS` | Allowed frontend origin(s) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Initial administrator credentials |
| `GEMINI_API_KEY` | Optional Gemini integration |
| `GEMINI_MODEL` | Optional model override |
| `VITE_API_URL` | Deployed backend URL |

The demo URLs are:

- Frontend: [sajha-plate-site.onrender.com](https://sajha-plate-site.onrender.com)
- Backend health: [sajha-plate-api.onrender.com/api/health](https://sajha-plate-api.onrender.com/api/health)

## Tests and checks

### Frontend

From `project/`:

```powershell
npm run typecheck
npm run lint
npm run build
```

### Backend

From `Backend/`:

```powershell
python -m py_compile app.py services\impact_intelligence.py
python -m unittest discover -s tests -v
```

The backend suite covers pickup and volunteer workflows, impact analytics, role-scoped reports and assistant behavior, CSV/PDF generation, Hindi export, forecasting, and authorization.

## Safety and limitations

- AI matching and forecasting are decision-support tools, not guarantees.
- Volunteer assignments and donation approvals always require explicit authorization.
- The app uses volunteer-reported status and timestamps, not fake or inferred GPS tracking.
- Gemini responses can be unavailable or inaccurate and must be verified by users.
- Photo upload proves only that a file was submitted; it does not complete a delivery on its own.
- Environmental waste and CO2e estimates are not published unless defensible factors are configured.
- The free Render SQLite configuration is suitable for demos, not durable production data.
