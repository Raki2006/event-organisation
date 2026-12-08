const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const EXPORTS_DIR = path.join(DATA_DIR, 'exports');
const DB_PATH = path.join(DATA_DIR, 'events.db');

function ensureDataDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(EXPORTS_DIR, { recursive: true });
}

function createDatabase(dbPath = DB_PATH) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  // Upgrade v1 schema (which had no projects table) cleanly if needed
  const hasProjectsTable = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'projects'")
    .get();
  const hasEventsTable = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'events'")
    .get();

  if (hasEventsTable && !hasProjectsTable) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      DROP TABLE IF EXISTS quiz_submissions;
      DROP TABLE IF EXISTS quiz_questions;
      DROP TABLE IF EXISTS registrations;
      DROP TABLE IF EXISTS colleges;
      DROP TABLE IF EXISTS events;
      PRAGMA foreign_keys = ON;
    `);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      project_type TEXT NOT NULL DEFAULT 'College Event',
      organiser_name TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS events (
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
    );

    CREATE TABLE IF NOT EXISTS colleges (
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
    );

    CREATE TABLE IF NOT EXISTS registrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      lot_number TEXT NOT NULL,
      event_id INTEGER NULL,
      college_id INTEGER NULL,
      participant_name TEXT NOT NULL DEFAULT '',
      team_members TEXT DEFAULT '',
      department TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      custom_answers_json TEXT NOT NULL DEFAULT '{}',
      checkin_status TEXT NOT NULL CHECK(checkin_status IN ('REGISTERED', 'CHECKED_IN', 'ABSENT')) DEFAULT 'REGISTERED',
      prelim_score REAL DEFAULT NULL,
      tie_breaker_score REAL NOT NULL DEFAULT 0,
      remarks TEXT DEFAULT '',
      qualification_status TEXT NOT NULL CHECK(qualification_status IN ('PENDING', 'QUALIFIED', 'NOT_QUALIFIED')) DEFAULT 'PENDING',
      manual_override INTEGER NOT NULL DEFAULT 0,
      quiz_submitted_at DATETIME DEFAULT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(project_id, lot_number),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
      FOREIGN KEY (college_id) REFERENCES colleges(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS registration_fields (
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
    );

    CREATE TABLE IF NOT EXISTS event_rounds (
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
    );

    CREATE TABLE IF NOT EXISTS round_scores (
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
    );

    CREATE TABLE IF NOT EXISTS quiz_questions (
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
    );

    CREATE TABLE IF NOT EXISTS event_attendance (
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
    );

    CREATE TABLE IF NOT EXISTS quiz_submissions (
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
    );

    CREATE TABLE IF NOT EXISTS project_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      stack_type TEXT NOT NULL CHECK(stack_type IN ('UNDO', 'REDO')),
      action_label TEXT NOT NULL DEFAULT '',
      snapshot_json TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('OWNER', 'REG_ADMIN', 'EVENT_ADMIN', 'VIEWER')) DEFAULT 'REG_ADMIN',
      project_id INTEGER NULL,
      event_id INTEGER NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS admin_sessions (
      token TEXT PRIMARY KEY,
      admin_id INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      expires_at DATETIME NOT NULL,
      FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS content_boxes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      show_on_register_link INTEGER NOT NULL DEFAULT 1,
      created_by TEXT DEFAULT '',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );
  `);

  // Migrate admins table cleanly to support EVENT_ADMIN, project_id, and event_id
  const adminsMeta = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'admins'")
    .get();
  const adminCols = db.prepare('PRAGMA table_info(admins)').all().map((c) => c.name);
  if (
    adminsMeta &&
    adminsMeta.sql &&
    (!adminsMeta.sql.includes("'EVENT_ADMIN'") || !adminCols.includes('project_id') || !adminCols.includes('event_id'))
  ) {
    const hasProjectCol = adminCols.includes('project_id');
    const hasEventCol = adminCols.includes('event_id');
    db.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE admins_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        full_name TEXT NOT NULL,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('OWNER', 'REG_ADMIN', 'EVENT_ADMIN', 'VIEWER')) DEFAULT 'REG_ADMIN',
        project_id INTEGER NULL,
        event_id INTEGER NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO admins_new (id, full_name, username, password_hash, role, project_id, event_id, created_at)
      SELECT id, full_name, username, password_hash,
        CASE WHEN role = 'ADMIN' THEN 'OWNER' ELSE role END,
        ${hasProjectCol ? 'project_id' : 'NULL'},
        ${hasEventCol ? 'event_id' : 'NULL'},
        created_at
      FROM admins;
      DROP TABLE admins;
      ALTER TABLE admins_new RENAME TO admins;
      PRAGMA foreign_keys = ON;
    `);
  }

  // Migrate registrations table if missing custom_answers_json (also makes event_id/college_id nullable)
  const regCols = db.prepare('PRAGMA table_info(registrations)').all();
  if (!regCols.some((c) => c.name === 'custom_answers_json')) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE registrations_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL,
        lot_number TEXT NOT NULL,
        event_id INTEGER NULL,
        college_id INTEGER NULL,
        participant_name TEXT NOT NULL DEFAULT '',
        team_members TEXT DEFAULT '',
        department TEXT DEFAULT '',
        phone TEXT DEFAULT '',
        email TEXT DEFAULT '',
        custom_answers_json TEXT NOT NULL DEFAULT '{}',
        checkin_status TEXT NOT NULL CHECK(checkin_status IN ('REGISTERED', 'CHECKED_IN', 'ABSENT')) DEFAULT 'REGISTERED',
        prelim_score REAL DEFAULT NULL,
        tie_breaker_score REAL NOT NULL DEFAULT 0,
        remarks TEXT DEFAULT '',
        qualification_status TEXT NOT NULL CHECK(qualification_status IN ('PENDING', 'QUALIFIED', 'NOT_QUALIFIED')) DEFAULT 'PENDING',
        manual_override INTEGER NOT NULL DEFAULT 0,
        quiz_submitted_at DATETIME DEFAULT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(project_id, lot_number),
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
        FOREIGN KEY (college_id) REFERENCES colleges(id) ON DELETE CASCADE
      );
      INSERT INTO registrations_new (
        id, project_id, lot_number, event_id, college_id, participant_name, team_members,
        department, phone, email, custom_answers_json, checkin_status, prelim_score,
        tie_breaker_score, remarks, qualification_status, manual_override, quiz_submitted_at, created_at
      )
      SELECT
        id, project_id, lot_number, event_id, college_id, participant_name, team_members,
        department, phone, email, '{}', checkin_status, prelim_score,
        tie_breaker_score, remarks, qualification_status, manual_override, quiz_submitted_at, created_at
      FROM registrations;
      DROP TABLE registrations;
      ALTER TABLE registrations_new RENAME TO registrations;
      PRAGMA foreign_keys = ON;
    `);
  }

  const eventCols = db.prepare('PRAGMA table_info(events)').all().map((c) => c.name);
  if (!eventCols.includes('min_team_size')) {
    db.exec('ALTER TABLE events ADD COLUMN min_team_size INTEGER NOT NULL DEFAULT 1;');
  }
  if (!eventCols.includes('max_team_size')) {
    db.exec('ALTER TABLE events ADD COLUMN max_team_size INTEGER NOT NULL DEFAULT 1;');
    db.exec('UPDATE events SET max_team_size = MAX(1, team_size) WHERE team_size > 1;');
  }

  const fieldCols = db.prepare('PRAGMA table_info(registration_fields)').all();
  if (!fieldCols.some((c) => c.name === 'min_value')) {
    db.exec('ALTER TABLE registration_fields ADD COLUMN min_value REAL DEFAULT NULL;');
  }
  if (!fieldCols.some((c) => c.name === 'max_value')) {
    db.exec('ALTER TABLE registration_fields ADD COLUMN max_value REAL DEFAULT NULL;');
  }
  const fieldMeta = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'registration_fields'")
    .get();
  if (fieldMeta && fieldMeta.sql && !fieldMeta.sql.includes("'EVENT_TEAM'")) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE registration_fields_new (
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
      );
      INSERT INTO registration_fields_new (id, project_id, label, field_type, placeholder, options_json, min_value, max_value, required, sort_order, created_at)
      SELECT id, project_id, label, field_type, placeholder, options_json, min_value, max_value, required, sort_order, created_at
      FROM registration_fields;
      DROP TABLE registration_fields;
      ALTER TABLE registration_fields_new RENAME TO registration_fields;
      PRAGMA foreign_keys = ON;
    `);
  }

  const quizMeta = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'quiz_questions'")
    .get();
  const quizCols = db.prepare('PRAGMA table_info(quiz_questions)').all().map((c) => c.name);
  if (quizMeta && quizMeta.sql && (!quizCols.includes('question_type') || !quizMeta.sql.includes("'TEXT'"))) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE quiz_questions_new (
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
      );
      INSERT INTO quiz_questions_new (id, event_id, round_id, question_type, question_text, option_a, option_b, option_c, option_d, correct_option, marks, created_at)
      SELECT id, event_id, ${quizCols.includes('round_id') ? 'round_id' : 'NULL'}, ${quizCols.includes('question_type') ? 'question_type' : "'MCQ'"}, question_text, option_a, option_b, option_c, option_d, correct_option, marks, created_at
      FROM quiz_questions;
      DROP TABLE quiz_questions;
      ALTER TABLE quiz_questions_new RENAME TO quiz_questions;
      PRAGMA foreign_keys = ON;
    `);
  } else if (quizMeta && !quizCols.includes('round_id')) {
    db.exec('ALTER TABLE quiz_questions ADD COLUMN round_id INTEGER NULL REFERENCES event_rounds(id) ON DELETE CASCADE;');
  }

  const roundCols = db.prepare('PRAGMA table_info(event_rounds)').all().map((c) => c.name);
  if (!roundCols.includes('status')) {
    db.exec("ALTER TABLE event_rounds ADD COLUMN status TEXT NOT NULL CHECK(status IN ('NOT_STARTED', 'RUNNING', 'STOPPED')) DEFAULT 'NOT_STARTED';");
  }

  const roundScoreCols = db.prepare('PRAGMA table_info(round_scores)').all().map((c) => c.name);
  if (!roundScoreCols.includes('selection_status')) {
    db.exec("ALTER TABLE round_scores ADD COLUMN selection_status TEXT NOT NULL CHECK(selection_status IN ('PENDING', 'SELECTED', 'REJECTED')) DEFAULT 'PENDING';");
  }

  return db;
}

function seedProjectSamplePrelims(db, projectId) {
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM events WHERE project_id = ?').get(projectId);
  if (countRow.count > 0) return false;

  const insertEvent = db.prepare(`
    INSERT INTO events (project_id, code, name, category, prelim_mode, team_size, prelim_datetime, venue, max_score, qualifiers_limit, quiz_duration_minutes, rules, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const ev1 = insertEvent.run(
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

  const ev2 = insertEvent.run(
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

  const ev3 = insertEvent.run(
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

  const insertCollege = db.prepare(`
    INSERT INTO colleges (project_id, name, short_code, college_type, coordinator_name, coordinator_phone, city)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const c1 = insertCollege.run(projectId, "St. Joseph's College (Autonomous)", 'SJC', 'INTER_COLLEGE', 'Prof. Arun Kumar', '9876543210', 'Tiruchirappalli');
  const c2 = insertCollege.run(projectId, 'Bishop Heber College', 'BHC', 'INTER_COLLEGE', 'Dr. Meena Devi', '9876501234', 'Tiruchirappalli');
  const c3 = insertCollege.run(projectId, 'Department of Commerce (Host)', 'COM', 'INTRA_DEPARTMENT', 'Prof. Priya S', '9840011223', 'Campus');

  const insertReg = db.prepare(`
    INSERT INTO registrations (project_id, lot_number, event_id, college_id, participant_name, team_members, department, phone, checkin_status, prelim_score, tie_breaker_score, remarks, qualification_status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertReg.run(projectId, 'QZ-001', ev1.lastInsertRowid, c1.lastInsertRowid, 'Karthik R', 'Karthik R, Vignesh M', 'B.Com', '9000011111', 'CHECKED_IN', 18, 9, 'Strong round', 'PENDING');
  insertReg.run(projectId, 'QZ-002', ev1.lastInsertRowid, c2.lastInsertRowid, 'Divya S', 'Divya S, Ananya K', 'BBA', '9000022222', 'CHECKED_IN', 16, 7, 'Quick finisher', 'PENDING');
  insertReg.run(projectId, 'QZ-003', ev1.lastInsertRowid, c3.lastInsertRowid, 'Rahul P', 'Rahul P, Sanjay T', 'M.Com', '9000033333', 'REGISTERED', null, 0, '', 'PENDING');
  insertReg.run(projectId, 'BM-001', ev2.lastInsertRowid, c1.lastInsertRowid, 'Nandhini V', 'Nandhini V', 'BBA', '9000044444', 'CHECKED_IN', 88, 9, 'Sharp case breakdown', 'PENDING');

  const insertQ = db.prepare(`
    INSERT INTO quiz_questions (event_id, question_text, option_a, option_b, option_c, option_d, correct_option, marks)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertQ.run(ev1.lastInsertRowid, 'Which financial statement shows a company’s assets, liabilities, and equity at a specific date?', 'Income Statement', 'Balance Sheet', 'Cash Flow Statement', 'Trial Balance', 'B', 5);
  insertQ.run(ev1.lastInsertRowid, 'What does "ROI" stand for in business management?', 'Rate of Inflation', 'Return on Investment', 'Ratio of Income', 'Reserve of Inventory', 'B', 5);
  insertQ.run(ev1.lastInsertRowid, 'In marketing, the 4 Ps stand for Product, Price, Place, and ____?', 'People', 'Process', 'Promotion', 'Profit', 'C', 5);
  insertQ.run(ev1.lastInsertRowid, 'Which Indian regulator oversees the securities and capital markets?', 'RBI', 'IRDAI', 'SEBI', 'NABARD', 'C', 5);

  return true;
}

module.exports = {
  DATA_DIR,
  EXPORTS_DIR,
  DB_PATH,
  ensureDataDirs,
  createDatabase,
  seedProjectSamplePrelims
};
