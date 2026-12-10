# Project structure

- `server.js` - HTTP server, API routes, application startup, and static-file serving
- `db.js` - local SQLite and Turso database adapters, migrations, and seed setup
- `auth.js` - password hashing, session cookies, and admin authentication
- `history.js` - project undo/redo snapshots
- `public/` - browser frontend, shared role-aware admin dashboard shell, styles, and public registration/quiz pages
- `data/` - local SQLite database and CSV exports
- `test_prelims.js` - end-to-end and Turso adapter tests
- `render.yaml` - Render deployment configuration
- `start.ps1` - convenient Windows PowerShell launcher
- `.env.example` - safe environment-variable template
- `.vscode/` - VS Code tasks, launch configuration, and editor settings

The project is deliberately kept as a dependency-free Node.js application. The browser, API, authentication, and database code remain in the existing project files; no new project or external dependency was introduced.

Public registration now includes a review-before-submit step and can show a project-specific confirmation message with an optional image after submission.
