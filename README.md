# Sajha Plate

Sajha Plate is a food donation coordination platform that helps food donors and NGOs arrange surplus-food pickups. It supports the coordination process; donors and NGOs arrange collection directly.

## What it does

- **Donors** can create and manage food offers with category, quantity, servings, pickup times, location, storage details, allergens, and optional photos.
- **NGOs** can browse offers in a list or on a map, filter and sort them, post food needs, and request pickups.
- **Pickup coordination** supports donor approval or rejection, pickup codes, handover details, proof photos, and completion records.
- **Administrators** can review accounts, verify or reject donors and NGOs, and view platform activity.
- **Impact page** summarizes completed donation records.

## Technology

- Frontend: React, TypeScript, Vite, Tailwind CSS, React Router, and Leaflet maps.
- Backend: Python, Flask, and Flask-CORS.
- Database: SQLite. The backend creates its tables and a local administrator account at startup.

## Project layout

```text
Backend/
  app.py              Flask API and SQLite schema initialization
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

The API runs at `http://127.0.0.1:5000`. The health endpoint is `http://127.0.0.1:5000/api/health`.

### 2. Start the frontend

Open a second terminal:

```powershell
cd project
npm install
npm run dev
```

Open the Vite URL shown in the terminal, usually `http://localhost:5173`. By default, the frontend sends API requests to `http://127.0.0.1:5000`. To use another backend URL, set `VITE_API_URL` in a frontend environment file such as `project/.env.local`, then restart Vite.

## Administrator account

On an empty database, the backend seeds an administrator using `ADMIN_EMAIL` and `ADMIN_PASSWORD`. For local development, the code has demo fallback values; set your own values before exposing the app publicly. On Render, the Blueprint generates an administrator password; find it in the API service's Environment settings.

## API overview

All API routes are under `/api`.

| Area | Routes |
| --- | --- |
| Health | `GET /api/health` |
| Authentication | `POST /api/register`, `POST /api/login`, `GET /api/me`, `POST /api/logout` |
| Food offers | `GET /api/offers`, `POST /api/offers`, `PUT /api/offers/<id>`, `PATCH /api/offers/<id>/cancel` |
| NGO needs | `GET /api/needs`, `POST /api/needs` |
| Pickup requests | `GET /api/requests`, `POST /api/requests`, and request actions under `/api/requests/<id>/...` |
| Donation records | `GET /api/records` |
| Administration | `GET /api/admin/overview`, `GET /api/admin/users`, and `PATCH /api/admin/users/<id>/status` |

## Deploy on Render

The root [render.yaml](render.yaml) defines a free Flask web service and a static frontend. Push the repository to GitHub, then create a Blueprint in Render from that repository.

The free backend stores SQLite at `/tmp/sajha_plate.db`. This filesystem is temporary: database contents, including accounts and offers, may be lost when the service restarts or redeploys. The free backend may also sleep when idle, so the first request can take longer. This configuration is intended for demos, not durable production data.

## Checks

From `project/`:

```powershell
npm run typecheck
npm run build
```

From `Backend/`:

```powershell
python -m py_compile app.py
```
