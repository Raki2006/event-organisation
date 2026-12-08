# College Event Organisation & Prelims Management

A lightweight Node.js + SQLite/Turso web application for managing college events, registrations, online preliminary quiz rounds, shortlisting, and multi-member admin accounts.

## Features
- Multi-user cookie-based admin authentication (`Owner` & `Registration Admin` / `Event Admin` / `Viewer` roles)
- Project, college, event, and lot-number registration management
- Separate public registration link and per-event student quiz links
- Online prelim quiz rounds controlled from the admin panel (only active round questions shown to students; scores withheld from students on submission)
- Shortlisting, undo/redo history, and CSV export support
- Zero external npm dependencies (uses Node.js built-in `http`, `node:sqlite` locally, and Turso HTTP Pipeline API in the cloud)

## Requirements
- **Node.js `>= 22.13.0`**

## Run Locally (Offline SQLite)
```bash
npm start
```
By default, the server starts at `http://127.0.0.1:4050` and stores SQLite data in `./data/events.db`.

On Windows PowerShell, you can also run:
```powershell
.\start.ps1
```

## Run Tests
```bash
npm test
```

## Deploy 100% Free 24x7 (Render + Turso)
1. **Create a free database on [Turso](https://app.turso.tech):**
   - Sign in (with GitHub), create a database, click **Connect** / generate an auth token, and copy:
     - `TURSO_DATABASE_URL` (`libsql://...`)
     - `TURSO_AUTH_TOKEN`
2. **Deploy on [Render](https://dashboard.render.com):**
   - Click **New + → Web Service** (or **Blueprint** using `render.yaml`), select your GitHub repo `Raki2006/event-organisation`.
   - Runtime: **Node** · Start Command: `node server.js` · Plan: **Free** · Health Check Path: `/api/health`.
   - Under **Environment Variables**, add `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`, then click **Create Web Service**.

## Environment Variables
- `PORT` — Port to listen on (default: `4050`). When `PORT` is set, the server automatically binds to `0.0.0.0`.
- `HOST` — Optional bind host override (defaults to `0.0.0.0` when `PORT` is set, otherwise `127.0.0.1`).
- `DATA_DIR` — Local folder path for `events.db` and CSV exports when running locally (default: `./data`).
- `TURSO_DATABASE_URL` — Turso database URL (`libsql://...` or `https://...`). When set, uses Turso cloud DB instead of local SQLite file.
- `TURSO_AUTH_TOKEN` — Auth token for `TURSO_DATABASE_URL`.
