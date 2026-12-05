# Sajha Plate

Sajha Plate is a food donation coordination platform that helps food donors and NGOs arrange surplus-food pickups. It supports the coordination process; donors and NGOs arrange collection directly.

## What it does

- **Donors** can create and manage food offers with category, quantity, servings, pickup times, location, storage details, allergens, and optional photos.
- **NGOs** can browse offers in a list or on a map, filter and sort them, post food needs, and request pickups.
- **Pickup coordination** supports explicit donor approval, pickup codes, volunteer assignments, readiness and collection confirmations, a persisted status timeline, handover details, proof photos, and completion records. Recommendations and assignments never approve a pickup automatically.
- **Volunteers** can register for admin verification, set availability, accept an open pickup task, view pickup details after assignment, and confirm collection with the donor's code.
- **AI donation matching** deterministically ranks verified, eligible NGOs without a paid AI service. Configurable weights are distance (30%), food category (25%), NGO demand and quantity/servings fit (25%), current pickup workload (10%), and donation urgency (10%). Missing coordinates, demand, or deadlines reduce the score instead of receiving a perfect match. Donors can invite a recommended NGO; accepting creates a normal pending pickup request that still requires donor approval.
- **Administrators** can review and verify donor, NGO, and volunteer accounts; inspect offers, requests, and activity; view donation charts; and export completed records as CSV.
- **NGO planning** uses Pandas and scikit-learn linear regression on the NGO's recorded monthly needs. It shows no fabricated sample data and is not a guarantee or automatic order; sparse history is explicitly marked low-confidence.
- **Impact page** summarizes donor-confirmed records, keeps food quantities separated by unit, and labels serving counts as estimates.
- **AI assistant** answers general questions and offers optional photo-based listing suggestions using Google Gemini. Verified donors can create a donation by voice or text in English or Hindi; it asks for missing details one at a time, fills the existing editable form, and requires donor review before the existing offer submission. If browser speech recognition cannot connect, donors may explicitly consent to send a short clip to Gemini for transcription; Sajha Plate does not persist the clip.
- **Notifications** are persisted in-app updates only; the app does not send SMS or email.

## Technology

- Frontend: React, TypeScript, Vite, Tailwind CSS, React Router, and Leaflet maps.
- Backend: Python, Flask, Flask-CORS, Pandas, and scikit-learn.
- Database: SQLite. The backend creates its tables and a local administrator account at startup.

## Project layout

```text
Backend/
  app.py              Flask API, SQLite migrations, and route handlers
  services/           NGO matching and demand-estimation logic
  tests/              Focused API workflow and migration tests
  requirements.txt    Python dependencies
  sajha_plate.db      SQLite database created when the backend runs
project/
  src/
    components/       Shared UI components
    lib/              API client, application context, and shared types
    pages/            Home, login, registration, dashboards, and impact pages
  package.json        Frontend scripts and dependencies
render.yaml           Render Blueprint for the frontend and backend
```

## Run locally

Use Python 3.10 or later and Node.js 20.19+ or 22.12+.

### 1. Start the backend

In a PowerShell terminal:

```powershell
cd Backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python app.py
```

The API runs at `http://127.0.0.1:5000`. The health endpoint is `http://127.0.0.1:5000/api/health`. Existing SQLite data is retained as new columns and tables are added. Set `DATABASE_PATH` to choose a database file; the default is `Backend/sajha_plate.db`.

The AI assistant and image suggestions are optional. To enable them locally, set `GEMINI_API_KEY` in the backend process environment before starting Flask. You can also set `GEMINI_MODEL`; it defaults to `gemini-2.5-flash`. Never commit API keys to GitHub. Uploaded images are limited to JPEG, PNG, or WebP under 5 MB.

### 2. Start the frontend

Open a second terminal:

```powershell
cd project
npm install
npm run dev
```

Open the Vite URL shown in the terminal, usually `http://localhost:5173`. By default, the frontend sends API requests to `http://127.0.0.1:5000`. To use another backend URL, set `VITE_API_URL` in a frontend environment file such as `project/.env.local`, then restart Vite.

## Administrator account

On an empty database, the backend seeds an administrator using `ADMIN_EMAIL` and `ADMIN_PASSWORD`. For local development, the code has demo fallback values; set your own values before exposing the app publicly. On Render, the Blueprint generates an administrator password; find it in the API service's Environment settings. A deployment must also set `FLASK_SECRET_KEY`; Render generates one in the Blueprint.

## API overview

All API routes are under `/api`.

| Area | Routes |
| --- | --- |
| Health | `GET /api/health` |
| Authentication | `POST /api/register`, `POST /api/login`, `GET /api/me`, `POST /api/logout` |
| Food offers | `GET /api/offers`, `POST /api/offers`, `PUT /api/offers/<id>`, `PATCH /api/offers/<id>/cancel` |
| Recommendations | `GET /api/offers/<id>/recommendations` (legacy), `GET /api/matching/offers/<id>`, `GET /api/matching/recommendations/<id>` (donor-owned offer or admin) |
| Pickup invitations | `GET /api/matching/invitations`, `POST /api/matching/offers/<id>/invitations`, `PATCH /api/matching/invitations/<id>` (verified donor/NGO, role and ownership checked) |
| NGO needs | `GET /api/needs`, `POST /api/needs`, `GET /api/needs/predictions` |
| Pickup requests | `GET /api/requests`, `POST /api/requests`, request actions under `/api/requests/<id>/...`, and `GET /api/requests/<id>/events` |
| Volunteers | `GET /api/volunteer/tasks`, `PATCH /api/volunteer/availability`, `PATCH /api/requests/<id>/assign-volunteer`, and `PATCH /api/requests/<id>/volunteer-pickup` |
| Notifications | `GET /api/notifications`, `PATCH /api/notifications/read`, `DELETE /api/notifications/<id>` |
| Donation records | `GET /api/records` |
| Administration | `GET /api/admin/overview`, `GET /api/admin/users`, `PATCH /api/admin/users/<id>/status`, `GET /api/admin/report.csv` |
| AI assistant | `POST /api/chat`, `POST /api/food-assistant/analyze-photo`, `POST /api/food-assistant/voice-donation`, `POST /api/food-assistant/transcribe` (Gemini routes require `GEMINI_API_KEY`; donation routes require a verified donor) |

AI suggestions can be inaccurate. Donors must review and correct all voice-assisted donation details before publishing. Photo assistance does not evaluate freshness, hygiene, allergens, or whether food is safe to eat. People must make food-safety decisions themselves. Pickup directions use the donor's saved map pin; the app does not track volunteer GPS location.

## Deploy on Render

The root [render.yaml](render.yaml) defines a free Flask web service and a static frontend. Push the repository to GitHub, then create a Blueprint in Render from that repository.

The free backend stores SQLite at `/tmp/sajha_plate.db`. This filesystem is temporary: database contents, including accounts and offers, may be lost when the service restarts or redeploys. The free backend may also sleep when idle, so the first request can take longer. This configuration is intended for demos, not durable production data. `FRONTEND_ORIGINS` controls which frontend origins may call the API; update it if you use a custom domain.

To enable the AI assistant on Render, add `GEMINI_API_KEY` to the **Environment** settings of the `sajha-plate-api` service. Keep the key secret; it is only used by the backend. `GEMINI_MODEL` is optional.

The deployed demo is available at [sajha-plate-site.onrender.com](https://sajha-plate-site.onrender.com). The backend health check is [sajha-plate-api.onrender.com/api/health](https://sajha-plate-api.onrender.com/api/health).

## Checks

From `project/`:

```powershell
npm run typecheck
npm run build
```

From `Backend/`:

```powershell
python -m py_compile app.py
python -m unittest discover -s tests -v
```
