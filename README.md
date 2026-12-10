# College Event Organisation & Prelims Management

A dependency-free Node.js web application for college event registration, prelim rounds, quiz scoring, attendance, shortlisting, role-based administration, CSV exports, and local or Turso database storage.

## Requirements

- Node.js **22.13.0 or newer**
- VS Code or VS Code Insiders
- Windows PowerShell or a normal terminal

The project uses Node.js built-in modules and `node:sqlite`. It has no third-party npm dependencies.

## Open in Visual Studio Code

1. Install Node.js 22 LTS or newer and restart VS Code.
2. Open VS Code.
3. Choose **File > Open Folder** and select `D:\event-organisation`.
4. Open a VS Code terminal with **Terminal > New Terminal**.
5. Confirm the runtime:

```powershell
node --version
npm --version
```

6. Install package metadata/dependencies (there are currently no third-party packages):

```powershell
npm install
```

## Run locally with SQLite

```powershell
Copy-Item .env.example .env
npm start
```

Open `http://127.0.0.1:4050`.

Local data is stored in `data\events.db`; CSV exports are written to `data\exports`.

Alternative Windows launcher:

```powershell
.\start.ps1
```

## VS Code tasks

- Press `Ctrl+Shift+B` or use **Terminal > Run Task**.
- Run **Start Event Organisation** to start the server.
- Run **Run tests** to execute the test suite.
- Use **Run and Debug > Launch Event Organisation Server** to start with VS Code debugging.

## Development mode

```powershell
npm run dev
```

Development mode restarts the server when source files change.

## Tests

```powershell
npm test
```

The test suite covers owner setup, registration-admin permissions, public registration, prelims, CSV exports, attendance, and Turso HTTP adapter behavior.

## Environment variables

Copy `.env.example` to `.env` only for local configuration. `.env` is intentionally ignored by Git.

- `PORT` - Web server port. Default: `4050`.
- `HOST` - Bind address. Default: `127.0.0.1` for local use and `0.0.0.0` when `PORT` is set by a deployment platform.
- `DATA_DIR` - Directory containing `events.db` and exports. Default: `./data`.
- `TURSO_DATABASE_URL` - Optional Turso/LibSQL database URL.
- `TURSO_AUTH_TOKEN` - Optional secret auth token for Turso.

Never commit `.env`, database credentials, API keys, or auth tokens.

## Optional Turso database

Leave both Turso variables empty to use local SQLite.

```env
TURSO_DATABASE_URL=libsql://your-database.turso.io
TURSO_AUTH_TOKEN=your-secret-token
```

Create these values in the Turso dashboard, then add them as environment variables in the hosting platform. Do not put real secrets in `.env.example` or this README.

## Deployment

`render.yaml` contains a Render web-service configuration. Configure `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` as private environment variables in the hosting dashboard.

```powershell
node server.js
```

The health endpoint is `/api/health`.

## Existing functionality

- Public student registration
- Free or paid event registration tracking
- Cash and GPay payment-method fields
- Owner, Registration Admin, Event Admin, and Viewer roles
- Event check-in, attendance, scoring, shortlisting, and exports
- Online preliminary quiz rounds
- Undo/redo history

Payment tracking is manual; this project does not currently contain an online payment gateway or payment verification. See `docs/FEATURE_STATUS.md`.

## Project documentation

- `docs/PROJECT_STRUCTURE.md` - file and folder guide
- `docs/FEATURE_STATUS.md` - implemented and incomplete features

## Backup locations

A timestamped full backup and ZIP archive were created beside this project before migration changes. Search for `event-organisation-backup-*` in `D:\`.
