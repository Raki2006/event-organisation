const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const EXPORTS_DIR = path.join(DATA_DIR, 'exports');
const DB_PATH = path.join(DATA_DIR, 'events.db');

function ensureDataDirs(exportsDir = EXPORTS_DIR) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(exportsDir, { recursive: true });
}

function normalizeTursoHttpUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (trimmed.startsWith('libsql://')) {
    return `https://${trimmed.slice('libsql://'.length)}`;
  }
  if (trimmed.startsWith('turso://')) {
    return `https://${trimmed.slice('turso://'.length)}`;
  }
  return trimmed;
}

function encodeHranaValue(val) {
  if (val === null || val === undefined) {
    return { type: 'null' };
  }
  if (typeof val === 'boolean') {
    return { type: 'integer', value: val ? '1' : '0' };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { type: 'null' };
    if (Number.isInteger(val)) {
      return { type: 'integer', value: String(val) };
    }
    return { type: 'float', value: val };
  }
  if (typeof val === 'bigint') {
    return { type: 'integer', value: val.toString() };
  }
  if (Buffer.isBuffer(val) || val instanceof Uint8Array) {
    return { type: 'blob', base64: Buffer.from(val).toString('base64') };
  }
  if (val instanceof Date) {
    return { type: 'text', value: val.toISOString() };
  }
  return { type: 'text', value: String(val) };
}

function decodeHranaCell(cell) {
  if (!cell || cell.type === 'null') return null;
  if (cell.type === 'integer') {
    const num = Number(cell.value);
    return Number.isSafeInteger(num) ? num : cell.value;
  }
  if (cell.type === 'float') {
    return Number(cell.value);
  }
  if (cell.type === 'text') {
    return String(cell.value ?? '');
  }
  if (cell.type === 'blob') {
    return Buffer.from(cell.base64 || '', 'base64');
  }
  return cell.value ?? null;
}

function parseHranaResultRows(result) {
  const cols = Array.isArray(result?.cols) ? result.cols : [];
  const rawRows = Array.isArray(result?.rows) ? result.rows : [];
  return rawRows.map((row) => {
    const obj = {};
    for (let i = 0; i < cols.length; i += 1) {
      const colName = cols[i]?.name ?? `col_${i}`;
      obj[colName] = decodeHranaCell(row[i]);
    }
    return obj;
  });
}

function createTursoHttpAdapter({ url, authToken }) {
  const defaultBaseUrl = normalizeTursoHttpUrl(url);
  if (!defaultBaseUrl) {
    throw new Error('TURSO_DATABASE_URL is empty or invalid');
  }
  const token = String(authToken || '').trim();

  async function callPipeline(requests, state = {}) {
    const targetBase = normalizeTursoHttpUrl(state.baseUrl) || defaultBaseUrl;
    const headers = { 'Content-Type': 'application/json' };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const payload = { requests };
    if (state.baton) {
      payload.baton = state.baton;
    }

    const res = await fetch(`${targetBase}/v2/pipeline`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      throw new Error(`Turso HTTP ${res.status}: ${bodyText || res.statusText}`);
    }

    const data = await res.json();
    const results = Array.isArray(data.results) ? data.results : [];
    for (const item of results) {
      if (item?.type === 'error') {
        throw new Error(item.error?.message || 'Turso SQL error');
      }
    }

    return {
      baton: data.baton ?? null,
      baseUrl: data.base_url ? normalizeTursoHttpUrl(data.base_url) : targetBase,
      results
    };
  }

  function makeExecutor(stateRef = null) {
    async function executeOne(sql, params) {
      const stmt = { sql };
      if (params.length > 0) {
        stmt.args = params.map(encodeHranaValue);
      }

      const requests = stateRef
        ? [{ type: 'execute', stmt }]
        : [{ type: 'execute', stmt }, { type: 'close' }];

      const response = await callPipeline(requests, stateRef || {});
      if (stateRef) {
        stateRef.baton = response.baton;
        stateRef.baseUrl = response.baseUrl;
      }

      const execRes = response.results[0]?.response?.result || {};
      return {
        rows: parseHranaResultRows(execRes),
        changes: Number(execRes.affected_row_count ?? 0),
        lastInsertRowid: execRes.last_insert_rowid != null ? Number(execRes.last_insert_rowid) : 0
      };
    }

    return {
      mode: 'turso',
      displayUrl: defaultBaseUrl,
      async get(sql, ...params) {
        const res = await executeOne(sql, params);
        return res.rows[0];
      },
      async all(sql, ...params) {
        const res = await executeOne(sql, params);
        return res.rows;
      },
      async run(sql, ...params) {
        const res = await executeOne(sql, params);
        return {
          changes: res.changes,
          lastInsertRowid: res.lastInsertRowid
        };
      },
      async exec(sql) {
        await executeOne(sql, []);
      },
      async execStatements(statements) {
        const clean = statements.map((s) => String(s || '').trim()).filter(Boolean);
        if (clean.length === 0) return;
        const requests = clean.map((sql) => ({ type: 'execute', stmt: { sql } }));
        if (!stateRef) {
          requests.push({ type: 'close' });
        }
        const response = await callPipeline(requests, stateRef || {});
        if (stateRef) {
          stateRef.baton = response.baton;
          stateRef.baseUrl = response.baseUrl;
        }
      }
    };
  }

  const root = makeExecutor(null);
  return {
    ...root,
    async transaction(fn) {
      const state = { baton: null, baseUrl: defaultBaseUrl };
      const beginRes = await callPipeline([{ type: 'execute', stmt: { sql: 'BEGIN IMMEDIATE' } }], state);
      state.baton = beginRes.baton;
      state.baseUrl = beginRes.baseUrl;

      const tx = makeExecutor(state);
      try {
        const output = await fn(tx);
        await callPipeline([{ type: 'execute', stmt: { sql: 'COMMIT' } }, { type: 'close' }], state);
        return output;
      } catch (err) {
        try {
          if (state.baton) {
            await callPipeline([{ type: 'execute', stmt: { sql: 'ROLLBACK' } }, { type: 'close' }], state);
          }
        } catch {
          // Ignore rollback failure when underlying statement already aborted transaction
        }
        throw err;
      }
    },
    async close() {
      // Stateless HTTP pipeline closes per request
    }
  };
}

function createLocalSqliteAdapter(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const rawDb = new DatabaseSync(dbPath);
  rawDb.exec('PRAGMA journal_mode = WAL;');
  rawDb.exec('PRAGMA foreign_keys = ON;');

  let txQueue = Promise.resolve();

  function cloneRow(row) {
    return row ? { ...row } : undefined;
  }

  const adapter = {
    mode: 'sqlite',
    displayUrl: dbPath,
    async get(sql, ...params) {
      return cloneRow(rawDb.prepare(sql).get(...params));
    },
    async all(sql, ...params) {
      return rawDb.prepare(sql).all(...params).map((r) => ({ ...r }));
    },
    async run(sql, ...params) {
      const info = rawDb.prepare(sql).run(...params);
      return {
        changes: Number(info.changes ?? 0),
        lastInsertRowid: info.lastInsertRowid != null ? Number(info.lastInsertRowid) : 0
      };
    },
    async exec(sql) {
      rawDb.exec(sql);
    },
    async execStatements(statements) {
      for (const stmt of statements) {
        const clean = String(stmt || '').trim();
        if (clean) rawDb.exec(clean);
      }
    },
    transaction(fn) {
      const runTx = async () => {
        rawDb.exec('BEGIN IMMEDIATE');
        try {
          const result = await fn(adapter);
          rawDb.exec('COMMIT');
          return result;
        } catch (err) {
          try {
            rawDb.exec('ROLLBACK');
          } catch {
            // Ignore if already rolled back
          }
          throw err;
        }
      };
      const next = txQueue.then(runTx, runTx);
      txQueue = next.catch(() => {});
      return next;
    },
    async close() {
      rawDb.close();
    }
  };

  return adapter;
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    project_type TEXT NOT NULL DEFAULT 'College Event',
    organiser_name TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Academic',
    prelim_mode TEXT NOT NULL CHECK(prelim_mode IN ('SCORE_SHEET', 'ONLINE_QUIZ')) DEFAULT 'SCORE_SHEET',
    team_size INTEGER NOT NULL DEFAULT 1,
    min_team_size INTEGER NOT NULL DEFAULT 1,
    max_team_size INTEGER NOT NULL DEFAULT 1,
    prelim_datetime TEXT DEFAULT '',
    venue TEXT DEFAULT '',
    max_score REAL NOT NULL DEFAULT 100,
    qualifiers_limit INTEGER NOT NULL DEFAULT 5,
    quiz_duration_minutes INTEGER NOT NULL DEFAULT 15,
    rules TEXT DEFAULT '',
    status TEXT NOT NULL CHECK(status IN ('UPCOMING', 'PRELIMS_LIVE', 'PRELIMS_COMPLETED')) DEFAULT 'UPCOMING',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(project_id, code),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS colleges (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    short_code TEXT NOT NULL,
    college_type TEXT NOT NULL CHECK(college_type IN ('INTER_COLLEGE', 'INTRA_DEPARTMENT')) DEFAULT 'INTER_COLLEGE',
    coordinator_name TEXT DEFAULT '',
    coordinator_phone TEXT DEFAULT '',
    city TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(project_id, name),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS registrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    reg_number TEXT NOT NULL DEFAULT '',
    lot_number TEXT NOT NULL DEFAULT '',
    lot_name TEXT DEFAULT '',
    submission_id TEXT DEFAULT NULL,
    event_id INTEGER NULL,
    college_id INTEGER NULL,
    participant_name TEXT NOT NULL DEFAULT '',
    team_members TEXT DEFAULT '',
    department TEXT DEFAULT '',
    phone TEXT DEFAULT '',
    email TEXT DEFAULT '',
    custom_answers_json TEXT NOT NULL DEFAULT '{}',
    payment_method TEXT NOT NULL CHECK(payment_method IN ('', 'CASH', 'GPAY')) DEFAULT '',
    checkin_status TEXT NOT NULL CHECK(checkin_status IN ('REGISTERED', 'CHECKED_IN', 'CHECKED_OUT', 'ABSENT')) DEFAULT 'REGISTERED',
    checked_in_at DATETIME DEFAULT NULL,
    checked_out_at DATETIME DEFAULT NULL,
    prelim_score REAL DEFAULT NULL,
    tie_breaker_score REAL NOT NULL DEFAULT 0,
    remarks TEXT DEFAULT '',
    qualification_status TEXT NOT NULL CHECK(qualification_status IN ('PENDING', 'QUALIFIED', 'NOT_QUALIFIED')) DEFAULT 'PENDING',
    manual_override INTEGER NOT NULL DEFAULT 0,
    prize_position TEXT NOT NULL CHECK(prize_position IN ('', '1ST', '2ND', '3RD', 'CONSOLATION')) DEFAULT '',
    prize_note TEXT DEFAULT '',
    quiz_submitted_at DATETIME DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
    FOREIGN KEY (college_id) REFERENCES colleges(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS registration_fields (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    label TEXT NOT NULL,
    field_type TEXT NOT NULL CHECK(field_type IN ('TEXT', 'TEXTAREA', 'NUMBER', 'PHONE', 'EMAIL', 'SELECT', 'EVENT_TEAM')) DEFAULT 'TEXT',
    placeholder TEXT DEFAULT '',
    options_json TEXT NOT NULL DEFAULT '[]',
    min_value REAL DEFAULT NULL,
    max_value REAL DEFAULT NULL,
    required INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS event_rounds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    event_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    mode TEXT NOT NULL CHECK(mode IN ('ONLINE', 'PAPER')) DEFAULT 'ONLINE',
    status TEXT NOT NULL CHECK(status IN ('NOT_STARTED', 'RUNNING', 'STOPPED')) DEFAULT 'NOT_STARTED',
    shuffle_questions INTEGER NOT NULL DEFAULT 1,
    shuffle_options INTEGER NOT NULL DEFAULT 1,
    duration_minutes INTEGER NOT NULL DEFAULT 15,
    max_score REAL NOT NULL DEFAULT 100,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS round_scores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    event_id INTEGER NOT NULL,
    round_id INTEGER NOT NULL,
    registration_id INTEGER NOT NULL,
    score REAL DEFAULT NULL,
    selection_status TEXT NOT NULL CHECK(selection_status IN ('PENDING', 'SELECTED', 'REJECTED')) DEFAULT 'PENDING',
    remarks TEXT DEFAULT '',
    answers_json TEXT DEFAULT '{}',
    correct_count INTEGER NOT NULL DEFAULT 0,
    total_questions INTEGER NOT NULL DEFAULT 0,
    time_taken_seconds INTEGER NOT NULL DEFAULT 0,
    submitted_at DATETIME DEFAULT NULL,
    updated_by TEXT DEFAULT '',
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(round_id, registration_id),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
    FOREIGN KEY (round_id) REFERENCES event_rounds(id) ON DELETE CASCADE,
    FOREIGN KEY (registration_id) REFERENCES registrations(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS quiz_questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL,
    round_id INTEGER NULL,
    question_type TEXT NOT NULL CHECK(question_type IN ('MCQ', 'TEXT')) DEFAULT 'MCQ',
    question_text TEXT NOT NULL,
    option_a TEXT NOT NULL DEFAULT '',
    option_b TEXT NOT NULL DEFAULT '',
    option_c TEXT NOT NULL DEFAULT '',
    option_d TEXT NOT NULL DEFAULT '',
    correct_option TEXT NOT NULL CHECK(correct_option IN ('A', 'B', 'C', 'D', '')) DEFAULT 'A',
    marks REAL NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
    FOREIGN KEY (round_id) REFERENCES event_rounds(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS event_attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    event_id INTEGER NOT NULL,
    registration_id INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('REGISTERED', 'PRESENT', 'ABSENT')) DEFAULT 'REGISTERED',
    updated_by TEXT DEFAULT '',
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(event_id, registration_id),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
    FOREIGN KEY (registration_id) REFERENCES registrations(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS quiz_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    registration_id INTEGER NOT NULL UNIQUE,
    event_id INTEGER NOT NULL,
    answers_json TEXT NOT NULL,
    correct_count INTEGER NOT NULL DEFAULT 0,
    total_questions INTEGER NOT NULL DEFAULT 0,
    score REAL NOT NULL DEFAULT 0,
    time_taken_seconds INTEGER NOT NULL DEFAULT 0,
    submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (registration_id) REFERENCES registrations(id) ON DELETE CASCADE,
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS project_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    stack_type TEXT NOT NULL CHECK(stack_type IN ('UNDO', 'REDO')),
    action_label TEXT NOT NULL DEFAULT '',
    snapshot_json TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('OWNER', 'REG_ADMIN', 'EVENT_ADMIN', 'VIEWER')) DEFAULT 'REG_ADMIN',
    project_id INTEGER NULL,
    event_id INTEGER NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS admin_sessions (
    token TEXT PRIMARY KEY,
    admin_id INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME NOT NULL,
    FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS content_boxes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    show_on_register_link INTEGER NOT NULL DEFAULT 1,
    created_by TEXT DEFAULT '',
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS registration_confirmations (
    project_id INTEGER PRIMARY KEY,
    message_type TEXT NOT NULL DEFAULT 'info',
    image_data TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  )`
];

async function createDatabase(options = {}) {
  const opts = typeof options === 'string' ? { dbPath: options } : options;
  const tursoUrl = opts.tursoUrl !== undefined ? opts.tursoUrl : process.env.TURSO_DATABASE_URL;
  const tursoAuthToken = opts.tursoAuthToken !== undefined ? opts.tursoAuthToken : process.env.TURSO_AUTH_TOKEN;

  const db = tursoUrl
    ? createTursoHttpAdapter({ url: tursoUrl, authToken: tursoAuthToken })
    : createLocalSqliteAdapter(opts.dbPath || DB_PATH);

  // Upgrade v1 schema (which had no projects table) cleanly if needed
  const hasProjectsTable = await db.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'projects'");
  const hasEventsTable = await db.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'events'");

  if (hasEventsTable && !hasProjectsTable) {
    await db.execStatements([
      'PRAGMA foreign_keys = OFF',
      'DROP TABLE IF EXISTS quiz_submissions',
      'DROP TABLE IF EXISTS quiz_questions',
      'DROP TABLE IF EXISTS registrations',
      'DROP TABLE IF EXISTS colleges',
      'DROP TABLE IF EXISTS events',
      'PRAGMA foreign_keys = ON'
    ]);
  }

  await db.execStatements(SCHEMA_STATEMENTS);

  // Legacy local DB migrations (no-op on newly initialized databases)
  const adminsMeta = await db.get("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'admins'");
  const adminCols = (await db.all('PRAGMA table_info(admins)')).map((c) => c.name);
  if (
    adminsMeta &&
    adminsMeta.sql &&
    (!adminsMeta.sql.includes("'EVENT_ADMIN'") || !adminCols.includes('project_id') || !adminCols.includes('event_id'))
  ) {
    const hasProjectCol = adminCols.includes('project_id');
    const hasEventCol = adminCols.includes('event_id');
    await db.execStatements([
      'PRAGMA foreign_keys = OFF',
      `CREATE TABLE admins_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        full_name TEXT NOT NULL,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('OWNER', 'REG_ADMIN', 'EVENT_ADMIN', 'VIEWER')) DEFAULT 'REG_ADMIN',
        project_id INTEGER NULL,
        event_id INTEGER NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
      `INSERT INTO admins_new (id, full_name, username, password_hash, role, project_id, event_id, created_at)
       SELECT id, full_name, username, password_hash,
         CASE WHEN role = 'ADMIN' THEN 'OWNER' ELSE role END,
         ${hasProjectCol ? 'project_id' : 'NULL'},
         ${hasEventCol ? 'event_id' : 'NULL'},
         created_at
       FROM admins`,
      'DROP TABLE admins',
      'ALTER TABLE admins_new RENAME TO admins',
      'PRAGMA foreign_keys = ON'
    ]);
  }

  const regCols = await db.all('PRAGMA table_info(registrations)');
  const regMeta = await db.get("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'registrations'");
  const needsRegRebuild = Boolean(
    !regCols.some((c) => c.name === 'custom_answers_json') ||
    !regCols.some((c) => c.name === 'reg_number') ||
    !regCols.some((c) => c.name === 'payment_method') ||
    !regCols.some((c) => c.name === 'lot_name') ||
    !regCols.some((c) => c.name === 'checked_in_at') ||
    !regCols.some((c) => c.name === 'checked_out_at') ||
    !regCols.some((c) => c.name === 'prize_position') ||
    !regCols.some((c) => c.name === 'prize_note') ||
    (regMeta && regMeta.sql && (
      /UNIQUE\s*\(\s*project_id\s*,\s*lot_number/i.test(regMeta.sql) ||
      !regMeta.sql.includes("'CHECKED_OUT'")
    ))
  );
  const hadRegNumberBefore = regCols.some((c) => c.name === 'reg_number');
  if (needsRegRebuild) {
    const colSet = new Set(regCols.map((c) => c.name));
    await db.execStatements([
      'PRAGMA foreign_keys = OFF',
      `CREATE TABLE registrations_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL,
        reg_number TEXT NOT NULL DEFAULT '',
        lot_number TEXT NOT NULL DEFAULT '',
        lot_name TEXT DEFAULT '',
        submission_id TEXT DEFAULT NULL,
        event_id INTEGER NULL,
        college_id INTEGER NULL,
        participant_name TEXT NOT NULL DEFAULT '',
        team_members TEXT DEFAULT '',
        department TEXT DEFAULT '',
        phone TEXT DEFAULT '',
        email TEXT DEFAULT '',
        custom_answers_json TEXT NOT NULL DEFAULT '{}',
        payment_method TEXT NOT NULL CHECK(payment_method IN ('', 'CASH', 'GPAY')) DEFAULT '',
        checkin_status TEXT NOT NULL CHECK(checkin_status IN ('REGISTERED', 'CHECKED_IN', 'CHECKED_OUT', 'ABSENT')) DEFAULT 'REGISTERED',
        checked_in_at DATETIME DEFAULT NULL,
        checked_out_at DATETIME DEFAULT NULL,
        prelim_score REAL DEFAULT NULL,
        tie_breaker_score REAL NOT NULL DEFAULT 0,
        remarks TEXT DEFAULT '',
        qualification_status TEXT NOT NULL CHECK(qualification_status IN ('PENDING', 'QUALIFIED', 'NOT_QUALIFIED')) DEFAULT 'PENDING',
        manual_override INTEGER NOT NULL DEFAULT 0,
        prize_position TEXT NOT NULL CHECK(prize_position IN ('', '1ST', '2ND', '3RD', 'CONSOLATION')) DEFAULT '',
        prize_note TEXT DEFAULT '',
        quiz_submitted_at DATETIME DEFAULT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
        FOREIGN KEY (college_id) REFERENCES colleges(id) ON DELETE CASCADE
      )`,
      `INSERT INTO registrations_new (
        id, project_id, reg_number, lot_number, lot_name, submission_id, event_id, college_id, participant_name, team_members,
        department, phone, email, custom_answers_json, payment_method, checkin_status, checked_in_at, checked_out_at,
        prelim_score, tie_breaker_score, remarks, qualification_status, manual_override, prize_position, prize_note, quiz_submitted_at, created_at
      )
      SELECT
        id,
        project_id,
        ${colSet.has('reg_number') ? "COALESCE(reg_number, '')" : "''"},
        COALESCE(lot_number, ''),
        ${colSet.has('lot_name') ? "COALESCE(lot_name, '')" : "''"},
        ${colSet.has('submission_id') ? 'submission_id' : 'NULL'},
        event_id,
        college_id,
        participant_name,
        team_members,
        department,
        phone,
        email,
        ${colSet.has('custom_answers_json') ? "COALESCE(custom_answers_json, '{}')" : "'{}'"},
        ${colSet.has('payment_method') ? "COALESCE(payment_method, '')" : "''"},
        checkin_status,
        ${colSet.has('checked_in_at') ? 'checked_in_at' : 'NULL'},
        ${colSet.has('checked_out_at') ? 'checked_out_at' : 'NULL'},
        prelim_score,
        tie_breaker_score,
        remarks,
        qualification_status,
        manual_override,
        ${colSet.has('prize_position') ? "COALESCE(prize_position, '')" : "''"},
        ${colSet.has('prize_note') ? "COALESCE(prize_note, '')" : "''"},
        quiz_submitted_at,
        created_at
      FROM registrations`,
      'DROP TABLE registrations',
      'ALTER TABLE registrations_new RENAME TO registrations',
      'PRAGMA foreign_keys = ON'
    ]);
  }

  // Backfill reg_number (REG-001, ...) for any pre-existing registrations that don't have one yet
  if (!hadRegNumberBefore) {
    const existingRegs = await db.all(
      'SELECT id, project_id, reg_number, lot_number, submission_id FROM registrations ORDER BY project_id ASC, id ASC'
    );
    const projectCounter = new Map();
    const subRegNumber = new Map();
    for (const r of existingRegs) {
      if (r.reg_number) continue;
      const subKey = r.submission_id ? `${r.project_id}|${r.submission_id}` : `row:${r.id}`;
      let regNum = subRegNumber.get(subKey);
      if (!regNum) {
        const nextIdx = (projectCounter.get(r.project_id) || 0) + 1;
        projectCounter.set(r.project_id, nextIdx);
        regNum = `REG-${String(nextIdx).padStart(3, '0')}`;
        subRegNumber.set(subKey, regNum);
      }
      // Clear auto-generated LOT-xxx placeholders so Check-In assigns real Lot No. & Lot Name
      const nextLot = /^LOT-\d+$/i.test(String(r.lot_number || '')) ? '' : (r.lot_number || '');
      await db.run(
        'UPDATE registrations SET reg_number = ?, lot_number = ? WHERE id = ?',
        regNum,
        nextLot,
        r.id
      );
    }
  }

  const eventCols = (await db.all('PRAGMA table_info(events)')).map((c) => c.name);
  if (!eventCols.includes('min_team_size')) {
    await db.exec('ALTER TABLE events ADD COLUMN min_team_size INTEGER NOT NULL DEFAULT 1');
  }
  if (!eventCols.includes('max_team_size')) {
    await db.execStatements([
      'ALTER TABLE events ADD COLUMN max_team_size INTEGER NOT NULL DEFAULT 1',
      'UPDATE events SET max_team_size = MAX(1, team_size) WHERE team_size > 1'
    ]);
  }

  const fieldCols = await db.all('PRAGMA table_info(registration_fields)');
  if (!fieldCols.some((c) => c.name === 'min_value')) {
    await db.exec('ALTER TABLE registration_fields ADD COLUMN min_value REAL DEFAULT NULL');
  }
  if (!fieldCols.some((c) => c.name === 'max_value')) {
    await db.exec('ALTER TABLE registration_fields ADD COLUMN max_value REAL DEFAULT NULL');
  }
  const fieldMeta = await db.get("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'registration_fields'");
  if (fieldMeta && fieldMeta.sql && !fieldMeta.sql.includes("'EVENT_TEAM'")) {
    await db.execStatements([
      'PRAGMA foreign_keys = OFF',
      `CREATE TABLE registration_fields_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL,
        label TEXT NOT NULL,
        field_type TEXT NOT NULL CHECK(field_type IN ('TEXT', 'TEXTAREA', 'NUMBER', 'PHONE', 'EMAIL', 'SELECT', 'EVENT_TEAM')) DEFAULT 'TEXT',
        placeholder TEXT DEFAULT '',
        options_json TEXT NOT NULL DEFAULT '[]',
        min_value REAL DEFAULT NULL,
        max_value REAL DEFAULT NULL,
        required INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      )`,
      `INSERT INTO registration_fields_new (id, project_id, label, field_type, placeholder, options_json, min_value, max_value, required, sort_order, created_at)
       SELECT id, project_id, label, field_type, placeholder, options_json, min_value, max_value, required, sort_order, created_at
       FROM registration_fields`,
      'DROP TABLE registration_fields',
      'ALTER TABLE registration_fields_new RENAME TO registration_fields',
      'PRAGMA foreign_keys = ON'
    ]);
  }

  const quizMeta = await db.get("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'quiz_questions'");
  const quizCols = (await db.all('PRAGMA table_info(quiz_questions)')).map((c) => c.name);
  if (quizMeta && quizMeta.sql && (!quizCols.includes('question_type') || !quizMeta.sql.includes("'TEXT'"))) {
    await db.execStatements([
      'PRAGMA foreign_keys = OFF',
      `CREATE TABLE quiz_questions_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id INTEGER NOT NULL,
        round_id INTEGER NULL,
        question_type TEXT NOT NULL CHECK(question_type IN ('MCQ', 'TEXT')) DEFAULT 'MCQ',
        question_text TEXT NOT NULL,
        option_a TEXT NOT NULL DEFAULT '',
        option_b TEXT NOT NULL DEFAULT '',
        option_c TEXT NOT NULL DEFAULT '',
        option_d TEXT NOT NULL DEFAULT '',
        correct_option TEXT NOT NULL CHECK(correct_option IN ('A', 'B', 'C', 'D', '')) DEFAULT 'A',
        marks REAL NOT NULL DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
        FOREIGN KEY (round_id) REFERENCES event_rounds(id) ON DELETE CASCADE
      )`,
      `INSERT INTO quiz_questions_new (id, event_id, round_id, question_type, question_text, option_a, option_b, option_c, option_d, correct_option, marks, created_at)
       SELECT id, event_id, ${quizCols.includes('round_id') ? 'round_id' : 'NULL'}, ${quizCols.includes('question_type') ? 'question_type' : "'MCQ'"}, question_text, option_a, option_b, option_c, option_d, correct_option, marks, created_at
       FROM quiz_questions`,
      'DROP TABLE quiz_questions',
      'ALTER TABLE quiz_questions_new RENAME TO quiz_questions',
      'PRAGMA foreign_keys = ON'
    ]);
  } else if (quizMeta && !quizCols.includes('round_id')) {
    await db.exec('ALTER TABLE quiz_questions ADD COLUMN round_id INTEGER NULL REFERENCES event_rounds(id) ON DELETE CASCADE');
  }

  const roundCols = (await db.all('PRAGMA table_info(event_rounds)')).map((c) => c.name);
  if (!roundCols.includes('status')) {
    await db.exec("ALTER TABLE event_rounds ADD COLUMN status TEXT NOT NULL CHECK(status IN ('NOT_STARTED', 'RUNNING', 'STOPPED')) DEFAULT 'NOT_STARTED'");
  }

  const roundScoreCols = (await db.all('PRAGMA table_info(round_scores)')).map((c) => c.name);
  if (!roundScoreCols.includes('selection_status')) {
    await db.exec("ALTER TABLE round_scores ADD COLUMN selection_status TEXT NOT NULL CHECK(selection_status IN ('PENDING', 'SELECTED', 'REJECTED')) DEFAULT 'PENDING'");
  }

  return db;
}

async function seedProjectSamplePrelims(db, projectId) {
  const countRow = await db.get('SELECT COUNT(*) AS count FROM events WHERE project_id = ?', projectId);
  if (countRow.count > 0) return false;

  const insertEventSql = `
    INSERT INTO events (project_id, code, name, category, prelim_mode, team_size, prelim_datetime, venue, max_score, qualifiers_limit, quiz_duration_minutes, rules, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;

  const ev1 = await db.run(
    insertEventSql,
    projectId,
    'QZ',
    'Business & General Quiz (Prelims)',
    'Quiz',
    'ONLINE_QUIZ',
    2,
    '2026-12-10 09:30',
    'Auditorium Hall A',
    20,
    6,
    15,
    'Written/online MCQ preliminary round. Top 6 teams qualify for finals. Tie-breaker: faster submission time.',
    'PRELIMS_LIVE'
  );

  const ev2 = await db.run(
    insertEventSql,
    projectId,
    'BM',
    'Best Manager (Prelims)',
    'Management',
    'SCORE_SHEET',
    1,
    '2026-12-10 10:30',
    'Seminar Room 201',
    100,
    5,
    15,
    'Caselet analysis + 2-minute pitch in preliminary screening. Top 5 qualify.',
    'UPCOMING'
  );

  await db.run(
    insertEventSql,
    projectId,
    'MK',
    'AdZap & Marketing Strategy (Prelims)',
    'Marketing',
    'SCORE_SHEET',
    4,
    '2026-12-10 11:30',
    'Commerce Block 104',
    50,
    4,
    15,
    'Preliminary product pitch (3 mins). Creativity and clarity evaluated.',
    'UPCOMING'
  );

  const insertCollegeSql = `
    INSERT INTO colleges (project_id, name, short_code, college_type, coordinator_name, coordinator_phone, city)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `;

  const c1 = await db.run(insertCollegeSql, projectId, "St. Joseph's College (Autonomous)", 'SJC', 'INTER_COLLEGE', 'Prof. Arun Kumar', '9876543210', 'Tiruchirappalli');
  const c2 = await db.run(insertCollegeSql, projectId, 'Bishop Heber College', 'BHC', 'INTER_COLLEGE', 'Dr. Meena Devi', '9876501234', 'Tiruchirappalli');
  const c3 = await db.run(insertCollegeSql, projectId, 'Department of Commerce (Host)', 'COM', 'INTRA_DEPARTMENT', 'Prof. Priya S', '9840011223', 'Campus');

  const insertRegSql = `
    INSERT INTO registrations (project_id, lot_number, event_id, college_id, participant_name, team_members, department, phone, checkin_status, prelim_score, tie_breaker_score, remarks, qualification_status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;

  await db.run(insertRegSql, projectId, 'QZ-001', ev1.lastInsertRowid, c1.lastInsertRowid, 'Karthik R', 'Karthik R, Vignesh M', 'B.Com', '9000011111', 'CHECKED_IN', 18, 9, 'Strong round', 'PENDING');
  await db.run(insertRegSql, projectId, 'QZ-002', ev1.lastInsertRowid, c2.lastInsertRowid, 'Divya S', 'Divya S, Ananya K', 'BBA', '9000022222', 'CHECKED_IN', 16, 7, 'Quick finisher', 'PENDING');
  await db.run(insertRegSql, projectId, 'QZ-003', ev1.lastInsertRowid, c3.lastInsertRowid, 'Rahul P', 'Rahul P, Sanjay T', 'M.Com', '9000033333', 'REGISTERED', null, 0, '', 'PENDING');
  await db.run(insertRegSql, projectId, 'BM-001', ev2.lastInsertRowid, c1.lastInsertRowid, 'Nandhini V', 'Nandhini V', 'BBA', '9000044444', 'CHECKED_IN', 88, 9, 'Sharp case breakdown', 'PENDING');

  const insertQSql = `
    INSERT INTO quiz_questions (event_id, question_text, option_a, option_b, option_c, option_d, correct_option, marks)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `;

  await db.run(insertQSql, ev1.lastInsertRowid, 'Which financial statement shows a company’s assets, liabilities, and equity at a specific date?', 'Income Statement', 'Balance Sheet', 'Cash Flow Statement', 'Trial Balance', 'B', 5);
  await db.run(insertQSql, ev1.lastInsertRowid, 'What does "ROI" stand for in business management?', 'Rate of Inflation', 'Return on Investment', 'Ratio of Income', 'Reserve of Inventory', 'B', 5);
  await db.run(insertQSql, ev1.lastInsertRowid, 'In marketing, the 4 Ps stand for Product, Price, Place, and ____?', 'People', 'Process', 'Promotion', 'Profit', 'C', 5);
  await db.run(insertQSql, ev1.lastInsertRowid, 'Which Indian regulator oversees the securities and capital markets?', 'RBI', 'IRDAI', 'SEBI', 'NABARD', 'C', 5);

  return true;
}

module.exports = {
  DATA_DIR,
  EXPORTS_DIR,
  DB_PATH,
  ensureDataDirs,
  createDatabase,
  seedProjectSamplePrelims,
  normalizeTursoHttpUrl
};
