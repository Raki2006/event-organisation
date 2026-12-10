const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');

const {
  DATA_DIR,
  EXPORTS_DIR,
  DB_PATH,
  ensureDataDirs,
  createDatabase,
  seedProjectSamplePrelims
} = require('./db');
const {
  captureProjectSnapshot,
  recordUndoCheckpoint,
  getHistoryStatus,
  performUndo,
  performRedo
} = require('./history');
const {
  hashPassword,
  verifyPassword,
  createSession,
  getSessionAdmin,
  deleteSession,
  hasAnyAdmins,
  buildSessionCookie,
  buildClearSessionCookie
} = require('./auth');

const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_PORT = Number(process.env.PORT || 4050);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders
  });
  res.end(body);
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { error: message });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > 2 * 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function csvEscape(value) {
  const text = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

async function generateLotNumber(db, projectId, eventId, eventCode) {
  const prefix = String(eventCode || 'REG').trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'REG';
  const rows = eventId
    ? await db.all('SELECT lot_number FROM registrations WHERE project_id = ? AND event_id = ?', projectId, eventId)
    : await db.all('SELECT lot_number FROM registrations WHERE project_id = ?', projectId);
  let maxNum = 0;
  const pattern = new RegExp(`^${prefix}-(\\d+)$`);
  for (const row of rows) {
    const match = pattern.exec(row.lot_number);
    if (match) {
      maxNum = Math.max(maxNum, Number(match[1]));
    }
  }
  return `${prefix}-${String(maxNum + 1).padStart(3, '0')}`;
}

async function generateRegistrationNumber(db, projectId) {
  const rows = await db.all('SELECT reg_number, lot_number FROM registrations WHERE project_id = ?', projectId);
  let maxNum = 0;
  const pattern = /^REG-(\d+)$/;
  for (const row of rows) {
    for (const val of [row.reg_number, row.lot_number]) {
      const match = pattern.exec(String(val || '').trim().toUpperCase());
      if (match) {
        maxNum = Math.max(maxNum, Number(match[1]));
      }
    }
  }
  return `REG-${String(maxNum + 1).padStart(3, '0')}`;
}

function parseFieldRow(row) {
  let options = [];
  try {
    const parsed = JSON.parse(row.options_json || '[]');
    if (Array.isArray(parsed)) options = parsed;
  } catch {
    options = [];
  }
  return { ...row, options };
}

function hydrateRegistration(row) {
  if (!row) return row;
  let customAnswers = {};
  try {
    const parsed = JSON.parse(row.custom_answers_json || '{}');
    if (parsed && typeof parsed === 'object') customAnswers = parsed;
  } catch {
    customAnswers = {};
  }
  return { ...row, custom_answers: customAnswers };
}

function formatAdminUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    full_name: row.full_name,
    username: row.username,
    role: row.role,
    project_id: row.project_id ?? null,
    event_id: row.event_id ?? null,
    event_name: row.event_name || null,
    event_code: row.event_code || null,
    created_at: row.created_at
  };
}

async function fetchAdminById(db, adminId) {
  return db.get(
    `SELECT a.id, a.full_name, a.username, a.role, a.project_id, a.event_id,
            e.name AS event_name, e.code AS event_code, a.created_at
     FROM admins a
     LEFT JOIN events e ON e.id = a.event_id
     WHERE a.id = ?`,
    adminId
  );
}

async function generateUniqueEventCode(db, projectId, eventName, requestedCode = '') {
  const manual = String(requestedCode || '').trim().toUpperCase();
  if (manual) return manual;
  const words = String(eventName || '').trim().toUpperCase().replace(/[^A-Z0-9\s]/g, '').split(/\s+/).filter(Boolean);
  let base = words.length > 1
    ? words.map((w) => w[0]).join('').slice(0, 6)
    : (words[0] || 'EV').slice(0, 4);
  if (!base) base = 'EV';
  const rows = await db.all('SELECT UPPER(code) AS code FROM events WHERE project_id = ?', projectId);
  const existing = new Set(rows.map((r) => r.code));
  if (!existing.has(base)) return base;
  let num = 2;
  while (existing.has(`${base}${num}`)) num += 1;
  return `${base}${num}`;
}

function shuffleArray(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function buildQuizQuestionView(q, shuffleOptions = false) {
  const opts = [
    { key: 'A', text: q.option_a },
    { key: 'B', text: q.option_b },
    { key: 'C', text: q.option_c },
    { key: 'D', text: q.option_d }
  ];
  return {
    id: q.id,
    event_id: q.event_id,
    round_id: q.round_id ?? null,
    question_text: q.question_text,
    option_a: q.option_a,
    option_b: q.option_b,
    option_c: q.option_c,
    option_d: q.option_d,
    options: shuffleOptions ? shuffleArray(opts) : opts,
    marks: q.marks
  };
}

function extractSummaryFromAnswers(fields, answers) {
  let participantName = '';
  let collegeName = '';
  let department = '';
  let phone = '';
  let email = '';
  let teamMembers = '';

  for (const f of fields) {
    const val = String(answers[String(f.id)] ?? '').trim();
    if (!val) continue;
    const lbl = f.label.toLowerCase();
    if (!participantName && (lbl.includes('name') && !lbl.includes('college') && !lbl.includes('school') && !lbl.includes('team'))) {
      participantName = val;
    } else if (!collegeName && (lbl.includes('college') || lbl.includes('institution') || lbl.includes('school'))) {
      collegeName = val;
    } else if (!department && (lbl.includes('department') || lbl.includes('dept') || lbl.includes('class') || lbl.includes('course'))) {
      department = val;
    } else if (!teamMembers && lbl.includes('member')) {
      teamMembers = val;
    } else if (!phone && (f.field_type === 'PHONE' || lbl.includes('phone') || lbl.includes('mobile') || lbl.includes('contact'))) {
      phone = val;
    } else if (!email && (f.field_type === 'EMAIL' || lbl.includes('email') || lbl.includes('mail'))) {
      email = val;
    }
  }

  if (!participantName) {
    const firstAnswered = fields.map((f) => String(answers[String(f.id)] ?? '').trim()).find(Boolean);
    participantName = firstAnswered || 'Participant';
  }

  return { participantName, collegeName, department, phone, email, teamMembers };
}

async function computeShortlist(db, eventId, { resetManualOverrides = false } = {}) {
  const event = await db.get('SELECT * FROM events WHERE id = ?', eventId);
  if (!event) return null;

  if (resetManualOverrides) {
    await db.run('UPDATE registrations SET manual_override = 0 WHERE event_id = ?', eventId);
  }

  const rows = await db.all(
    `SELECT id, checkin_status, prelim_score, tie_breaker_score, manual_override, qualification_status
     FROM registrations
     WHERE event_id = ?
     ORDER BY
       CASE WHEN prelim_score IS NULL THEN 1 ELSE 0 END ASC,
       prelim_score DESC,
       tie_breaker_score DESC,
       id ASC`,
    eventId
  );

  const updateSql = `
    UPDATE registrations
    SET qualification_status = ?
    WHERE id = ?
  `;

  const manualQualifiedIds = new Set(
    rows.filter((r) => r.manual_override === 1 && r.qualification_status === 'QUALIFIED').map((r) => r.id)
  );
  let qualifiedCount = manualQualifiedIds.size;

  for (const row of rows) {
    if (row.manual_override === 1) continue;

    if (row.prelim_score === null || row.checkin_status === 'ABSENT') {
      await db.run(updateSql, 'NOT_QUALIFIED', row.id);
      continue;
    }

    if (qualifiedCount < event.qualifiers_limit) {
      await db.run(updateSql, 'QUALIFIED', row.id);
      qualifiedCount += 1;
    } else {
      await db.run(updateSql, 'NOT_QUALIFIED', row.id);
    }
  }

  const updatedRows = await db.all(
    `SELECT r.*, c.name AS college_name, c.short_code AS college_code, c.college_type
     FROM registrations r
     LEFT JOIN colleges c ON c.id = r.college_id
     WHERE r.event_id = ?
     ORDER BY
       CASE WHEN r.prelim_score IS NULL THEN 1 ELSE 0 END ASC,
       r.prelim_score DESC,
       r.tie_breaker_score DESC,
       r.id ASC`,
    eventId
  );
  return updatedRows.map(hydrateRegistration);
}

function serveStaticFile(res, urlPath) {
  const cleanPath = urlPath === '/' ? '/index.html' : urlPath;
  const resolved = path.normalize(path.join(PUBLIC_DIR, cleanPath));
  if (!resolved.startsWith(PUBLIC_DIR)) {
    sendError(res, 403, 'Forbidden');
    return;
  }

  fs.readFile(resolved, (err, content) => {
    if (err) {
      sendError(res, 404, 'Not found');
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': content.length
    });
    res.end(content);
  });
}

function requireProjectId(parsedUrl, body = null) {
  const fromQuery = parsedUrl.searchParams.get('projectId');
  const fromBody = body && (body.project_id ?? body.projectId);
  const value = Number(fromQuery || fromBody);
  return Number.isInteger(value) && value > 0 ? value : null;
}

async function withUndoCheckpoint(db, projectId, label, actionFn) {
  const before = await captureProjectSnapshot(db, projectId);
  const result = await actionFn();
  await recordUndoCheckpoint(db, projectId, label, before);
  return result;
}

function createAppServer(options = {}) {
  const dbPath = options.dbPath || DB_PATH;
  const exportsDir = options.exportsDir || EXPORTS_DIR;
  fs.mkdirSync(exportsDir, { recursive: true });

  const dbPromise = createDatabase({
    dbPath,
    tursoUrl: options.tursoUrl,
    tursoAuthToken: options.tursoAuthToken
  });

  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;
    const method = req.method.toUpperCase();

    try {
      if (!pathname.startsWith('/api/')) {
        serveStaticFile(res, pathname);
        return;
      }

      if (method === 'GET' && pathname === '/api/health') {
        const db = await dbPromise;
        sendJson(res, 200, { ok: true, dbMode: db.mode });
        return;
      }

      const db = await dbPromise;

      // Auth & First-Admin Setup (Public)
      if (method === 'GET' && pathname === '/api/auth/status') {
        const hasAdmins = await hasAnyAdmins(db);
        const admin = await getSessionAdmin(db, req);
        sendJson(res, 200, {
          hasAdmins,
          authenticated: Boolean(admin),
          admin: formatAdminUser(admin)
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/setup') {
        if (await hasAnyAdmins(db)) {
          sendError(res, 403, 'Owner already exists. Please sign in.');
          return;
        }
        const body = await readJsonBody(req);
        const fullName = String(body.full_name || '').trim();
        const username = String(body.username || '').trim().toLowerCase();
        const password = String(body.password || '');
        if (!fullName || !username || password.length < 4) {
          sendError(res, 400, 'Full name, username, and password (min 4 characters) are required');
          return;
        }
        const info = await db.run(
          `INSERT INTO admins (full_name, username, password_hash, role)
           VALUES (?, ?, ?, 'OWNER')`,
          fullName,
          username,
          hashPassword(password)
        );
        const admin = formatAdminUser(await fetchAdminById(db, info.lastInsertRowid));
        const session = await createSession(db, admin.id);
        sendJson(res, 201, { admin }, { 'Set-Cookie': buildSessionCookie(session.token, req) });
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJsonBody(req);
        const username = String(body.username || '').trim().toLowerCase();
        const password = String(body.password || '');
        const adminRow = await db.get('SELECT * FROM admins WHERE LOWER(username) = ?', username);
        if (!adminRow || !verifyPassword(password, adminRow.password_hash)) {
          sendError(res, 401, 'Invalid username or password');
          return;
        }
        const session = await createSession(db, adminRow.id);
        sendJson(
          res,
          200,
          { admin: formatAdminUser(await fetchAdminById(db, adminRow.id)) },
          { 'Set-Cookie': buildSessionCookie(session.token, req) }
        );
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/logout') {
        await deleteSession(db, req);
        sendJson(res, 200, { loggedOut: true }, { 'Set-Cookie': buildClearSessionCookie(req) });
        return;
      }

      // Public Registration Link API (no admin login required)
      if (method === 'GET' && pathname === '/api/public/register-info') {
        const projectId = requireProjectId(parsedUrl);
        if (!projectId) {
          sendError(res, 400, 'projectId is required in registration link');
          return;
        }
        const project = await db.get('SELECT id, name, project_type, organiser_name FROM projects WHERE id = ?', projectId);
        if (!project) {
          sendError(res, 404, 'Event project not found');
          return;
        }
        const events = await db.all(
          `SELECT id, code, name, category, prelim_mode, team_size, min_team_size, max_team_size, prelim_datetime, venue, rules, status
           FROM events
           WHERE project_id = ?
           ORDER BY id ASC`,
          projectId
        );
        const colleges = await db.all(
          `SELECT id, name, short_code, college_type
           FROM colleges
           WHERE project_id = ?
           ORDER BY name ASC`,
          projectId
        );
        const contentBoxes = await db.all(
          `SELECT id, title, content, updated_at
           FROM content_boxes
           WHERE project_id = ? AND show_on_register_link = 1
           ORDER BY id ASC`,
          projectId
        );
        const confirmationRow = await db.get(
          `SELECT message_type, image_data, message, enabled
           FROM registration_confirmations
           WHERE project_id = ?`,
          projectId
        );
        const fieldRows = await db.all(
          `SELECT *
           FROM registration_fields
           WHERE project_id = ?
           ORDER BY sort_order ASC, id ASC`,
          projectId
        );
        const fields = fieldRows.map(parseFieldRow);
        const confirmation = confirmationRow ? {
          message_type: confirmationRow.message_type,
          image_data: confirmationRow.image_data,
          message: confirmationRow.message,
          enabled: Boolean(confirmationRow.enabled)
        } : null;
        sendJson(res, 200, { project, events, colleges, contentBoxes, fields, confirmation });
        return;
      }

      if (method === 'POST' && pathname === '/api/public/register') {
        const body = await readJsonBody(req);
        const projectId = requireProjectId(parsedUrl, body);
        if (!projectId) {
          sendError(res, 400, 'Project ID is required');
          return;
        }
        const project = await db.get('SELECT * FROM projects WHERE id = ?', projectId);
        if (!project) {
          sendError(res, 404, 'Event project not found');
          return;
        }

        const customFields = (
          await db.all('SELECT * FROM registration_fields WHERE project_id = ? ORDER BY sort_order ASC, id ASC', projectId)
        ).map(parseFieldRow);
        const rawAnswers = body.answers && typeof body.answers === 'object' ? body.answers : {};
        const cleanAnswers = {};
        const hasEventTeamsArray = Array.isArray(body.event_teams);

        const eventId = !hasEventTeamsArray && body.event_id ? Number(body.event_id) : null;
        let event = null;
        if (eventId) {
          event = await db.get('SELECT * FROM events WHERE id = ? AND project_id = ?', eventId, projectId);
          if (!event) {
            sendError(res, 404, 'Preliminary event not found for this project');
            return;
          }
        }
        const participantNames = Array.isArray(body.participant_names)
          ? body.participant_names.map((n) => String(n || '').trim()).filter(Boolean)
          : null;

        for (const f of customFields) {
          if (f.field_type === 'EVENT_TEAM') {
            if (hasEventTeamsArray) {
              cleanAnswers[String(f.id)] = '';
              continue;
            }
            if (f.required && !event) {
              sendError(res, 400, `"${f.label}": please select an event`);
              return;
            }
            if (event) {
              const names = participantNames || String(rawAnswers[String(f.id)] || '')
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
              const minReq = Math.max(0, Number(event.min_team_size ?? 1));
              const maxAllowed = Math.max(minReq, Number(event.max_team_size ?? event.team_size ?? minReq));
              if (names.length < minReq) {
                sendError(res, 400, `${event.name} requires at least ${minReq} participant name(s)`);
                return;
              }
              if (names.length > maxAllowed) {
                sendError(res, 400, `${event.name} allows at most ${maxAllowed} participant name(s)`);
                return;
              }
              cleanAnswers[String(f.id)] = names.length ? `${event.name}: ${names.join(', ')}` : event.name;
            } else {
              cleanAnswers[String(f.id)] = '';
            }
            continue;
          }

          const val = String(rawAnswers[String(f.id)] ?? '').trim();
          if (f.required && !val) {
            sendError(res, 400, `"${f.label}" is required`);
            return;
          }
          if (val && f.field_type === 'NUMBER') {
            const num = Number(val);
            if (!Number.isFinite(num)) {
              sendError(res, 400, `"${f.label}" must be a valid number`);
              return;
            }
            if (f.min_value !== null && f.min_value !== undefined && num < Number(f.min_value)) {
              sendError(res, 400, `"${f.label}" must be at least ${f.min_value}`);
              return;
            }
            if (f.max_value !== null && f.max_value !== undefined && num > Number(f.max_value)) {
              sendError(res, 400, `"${f.label}" must be at most ${f.max_value}`);
              return;
            }
          }
          cleanAnswers[String(f.id)] = val;
        }

        const summary = customFields.length > 0
          ? extractSummaryFromAnswers(customFields, cleanAnswers)
          : {
              participantName: String(body.participant_name || '').trim(),
              collegeName: String(body.new_college_name || '').trim(),
              department: String(body.department || '').trim(),
              phone: String(body.phone || '').trim(),
              email: String(body.email || '').trim(),
              teamMembers: String(body.team_members || '').trim()
            };

        const resolveCollegeId = async () => {
          let collegeId = body.college_id ? Number(body.college_id) : null;
          const colNameToLink = String(body.new_college_name || summary.collegeName || '').trim();
          if (!collegeId && colNameToLink) {
            const existingCol = await db.get(
              'SELECT id FROM colleges WHERE project_id = ? AND LOWER(name) = LOWER(?)',
              projectId,
              colNameToLink
            );
            if (existingCol) {
              collegeId = existingCol.id;
            } else {
              const rawCode = String(body.new_college_code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
              const autoCode = rawCode || colNameToLink
                .split(/\s+/)
                .map((w) => w[0] || '')
                .join('')
                .toUpperCase()
                .replace(/[^A-Z0-9]/g, '')
                .slice(0, 6) || 'COL';
              const colInfo = await db.run(
                `INSERT INTO colleges (project_id, name, short_code, college_type, city)
                 VALUES (?, ?, ?, ?, ?)`,
                projectId,
                colNameToLink,
                autoCode,
                body.new_college_type === 'INTRA_DEPARTMENT' ? 'INTRA_DEPARTMENT' : 'INTER_COLLEGE',
                String(body.city || '').trim()
              );
              collegeId = Number(colInfo.lastInsertRowid);
            }
          }
          return collegeId;
        };

        if (hasEventTeamsArray) {
          const projectEvents = await db.all('SELECT * FROM events WHERE project_id = ? ORDER BY id ASC', projectId);
          const eventsById = new Map(projectEvents.map((e) => [Number(e.id), e]));
          const selectedTeams = [];

          for (const item of body.event_teams) {
            const evId = Number(item?.event_id);
            const ev = eventsById.get(evId);
            if (!ev) {
              sendError(res, 404, 'Selected event not found for this project');
              return;
            }
            const count = Number(item?.member_count ?? 0);
            if (!Number.isInteger(count) || count < 0) {
              sendError(res, 400, `Invalid member count for ${ev.name}`);
              return;
            }
            if (count === 0) continue;

            const minReq = Math.max(0, Number(ev.min_team_size ?? 1));
            const maxAllowed = Math.max(minReq, Number(ev.max_team_size ?? ev.team_size ?? minReq));
            if (count < minReq || count > maxAllowed) {
              sendError(res, 400, `${ev.name} allows ${minReq === maxAllowed ? minReq : `${minReq} to ${maxAllowed}`} member(s)`);
              return;
            }
            const names = Array.isArray(item?.participant_names)
              ? item.participant_names.map((n) => String(n || '').trim()).filter(Boolean)
              : [];
            if (names.length !== count) {
              sendError(res, 400, `Please enter all ${count} member name(s) for ${ev.name}`);
              return;
            }
            selectedTeams.push({ ev, count, names });
          }

          if (projectEvents.length > 0 && selectedTeams.length === 0) {
            sendError(res, 400, 'Please select the number of members for at least one event');
            return;
          }

          const submissionId = crypto.randomUUID();
          const createdRegistrations = await withUndoCheckpoint(
            db,
            projectId,
            selectedTeams.length > 1
              ? `Online reg (${selectedTeams.length} events)`
              : `Online reg (${selectedTeams[0]?.ev.code || 'REG'})`,
            async () => {
              const collegeId = await resolveCollegeId();
              const targets = selectedTeams.length > 0
                ? selectedTeams
                : [{ ev: null, count: 0, names: [] }];
              const sharedRegNumber = await generateRegistrationNumber(db, projectId);
              const createdList = [];

              for (const entry of targets) {
                const ev = entry.ev;
                const entryAnswers = { ...cleanAnswers };
                for (const f of customFields) {
                  if (f.field_type === 'EVENT_TEAM') {
                    entryAnswers[String(f.id)] = ev
                      ? `${ev.name} (${entry.count}): ${entry.names.join(', ')}`
                      : '';
                  }
                }
                const pName = entry.names[0] || String(body.participant_name || summary.participantName || '').trim() || 'Participant';
                const teamStr = entry.names.length ? entry.names.join(', ') : (summary.teamMembers || pName);
                const info = await db.run(
                  `INSERT INTO registrations (
                     project_id, reg_number, lot_number, lot_name, submission_id, event_id, college_id, participant_name,
                     team_members, department, phone, email, custom_answers_json, payment_method, checkin_status
                   )
                   VALUES (?, ?, '', '', ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'REGISTERED')`,
                  projectId,
                  sharedRegNumber,
                  submissionId,
                  ev ? ev.id : null,
                  collegeId,
                  pName,
                  teamStr,
                  String(body.department || summary.department || '').trim(),
                  String(body.phone || summary.phone || '').trim(),
                  String(body.email || summary.email || '').trim(),
                  JSON.stringify(entryAnswers)
                );
                const row = await db.get(
                  `SELECT r.*, e.name AS event_name, e.code AS event_code, e.prelim_mode,
                          c.name AS college_name, c.short_code AS college_code, p.name AS project_name
                   FROM registrations r
                   LEFT JOIN events e ON e.id = r.event_id
                   LEFT JOIN colleges c ON c.id = r.college_id
                   JOIN projects p ON p.id = r.project_id
                   WHERE r.id = ?`,
                  info.lastInsertRowid
                );
                createdList.push(hydrateRegistration(row));
              }
              return createdList;
            }
          );

          sendJson(res, 201, {
            registration: createdRegistrations[0],
            registrations: createdRegistrations
          });
          return;
        }

        if (event && participantNames !== null && !customFields.some((f) => f.field_type === 'EVENT_TEAM')) {
          const minReq = Math.max(0, Number(event.min_team_size ?? 1));
          const maxAllowed = Math.max(minReq, Number(event.max_team_size ?? event.team_size ?? minReq));
          if (participantNames.length < minReq) {
            sendError(res, 400, `${event.name} requires at least ${minReq} participant name(s)`);
            return;
          }
          if (participantNames.length > maxAllowed) {
            sendError(res, 400, `${event.name} allows at most ${maxAllowed} participant name(s)`);
            return;
          }
        }

        const teamLeadFromNames = participantNames && participantNames.length ? participantNames[0] : '';
        const teamListFromNames = participantNames && participantNames.length ? participantNames.join(', ') : '';
        const participantName = String(body.participant_name || teamLeadFromNames || summary.participantName || '').trim();
        if (!participantName) {
          sendError(res, 400, 'Please fill in the registration fields');
          return;
        }

        const registration = await withUndoCheckpoint(
          db,
          projectId,
          `Online reg (${event ? event.code : 'REG'})`,
          async () => {
            const collegeId = await resolveCollegeId();
            const regNumber = await generateRegistrationNumber(db, projectId);
            const lotNumber = await generateLotNumber(db, projectId, event ? event.id : null, event ? event.code : 'LOT');
            const info = await db.run(
              `INSERT INTO registrations (
                 project_id, reg_number, lot_number, lot_name, event_id, college_id, participant_name,
                 team_members, department, phone, email, custom_answers_json, payment_method, checkin_status
               )
               VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, '', 'REGISTERED')`,
              projectId,
              regNumber,
              lotNumber,
              event ? event.id : null,
              collegeId,
              participantName,
              String(body.team_members || teamListFromNames || summary.teamMembers || participantName).trim(),
              String(body.department || summary.department || '').trim(),
              String(body.phone || summary.phone || '').trim(),
              String(body.email || summary.email || '').trim(),
              JSON.stringify(cleanAnswers)
            );
            const row = await db.get(
              `SELECT r.*, e.name AS event_name, e.code AS event_code, e.prelim_mode,
                      c.name AS college_name, c.short_code AS college_code, p.name AS project_name
               FROM registrations r
               LEFT JOIN events e ON e.id = r.event_id
               LEFT JOIN colleges c ON c.id = r.college_id
               JOIN projects p ON p.id = r.project_id
               WHERE r.id = ?`,
              info.lastInsertRowid
            );
            return hydrateRegistration(row);
          }
        );

        sendJson(res, 201, { registration, registrations: [registration] });
        return;
      }

      // Role-based authentication & permission guard (quiz portal remains public)
      let currentAdmin = null;
      if (!pathname.startsWith('/api/quiz/') && (await hasAnyAdmins(db))) {
        currentAdmin = await getSessionAdmin(db, req);
        if (!currentAdmin) {
          sendError(res, 401, 'Sign in required');
          return;
        }
        if (method !== 'GET') {
          if (currentAdmin.role === 'VIEWER') {
            sendError(res, 403, 'View-only access: cannot make changes');
            return;
          }
          if (currentAdmin.role === 'EVENT_ADMIN') {
            const qEventMatch = /^\/api\/events\/(\d+)\/(questions|attendance|rounds|team-size)$/.exec(pathname);
            const patchEventMatch = method === 'PATCH' ? /^\/api\/events\/(\d+)$/.exec(pathname) : null;
            const isOwnEventWrite =
              (qEventMatch && Number(qEventMatch[1]) === Number(currentAdmin.event_id)) ||
              (patchEventMatch && Number(patchEventMatch[1]) === Number(currentAdmin.event_id));
            const isQuestionItemRoute = /^\/api\/questions\/\d+$/.test(pathname);
            const isRoundRoute = /^\/api\/rounds\/\d+(\/(scores|selection|status))?$/.test(pathname);
            if (!isOwnEventWrite && !isQuestionItemRoute && !isRoundRoute) {
              sendError(res, 403, 'Event Admin can only manage team size, rounds, preliminary questions, marks, and attendance for their assigned event');
              return;
            }
          }
          if (currentAdmin.role === 'REG_ADMIN') {
            const allowed =
              pathname.startsWith('/api/colleges') ||
              pathname.startsWith('/api/registrations') ||
              pathname.startsWith('/api/registration-fields') ||
              pathname === '/api/registration-confirmation' ||
              pathname.startsWith('/api/content-boxes') ||
              /^\/api\/projects\/\d+\/(undo|redo)$/.test(pathname);
            if (!allowed) {
              sendError(res, 403, 'Registration Admin can only manage registration form fields, registrations, colleges, and content boxes');
              return;
            }
          }
        }
      }

      if (pathname === '/api/registration-confirmation') {
        if (!currentAdmin || !['OWNER', 'REG_ADMIN'].includes(currentAdmin.role)) {
          sendError(res, 403, 'Only the Owner or Registration Admin can manage participant confirmation messages');
          return;
        }
        if (method === 'GET') {
          const projectId = requireProjectId(parsedUrl);
          if (!projectId) {
            sendError(res, 400, 'projectId is required');
            return;
          }
          const confirmation = await db.get(
            `SELECT project_id, message_type, image_data, message, enabled, updated_at
             FROM registration_confirmations
             WHERE project_id = ?`,
            projectId
          );
          sendJson(res, 200, {
            confirmation: confirmation ? {
              ...confirmation,
              enabled: Boolean(confirmation.enabled)
            } : null
          });
          return;
        }
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const projectId = requireProjectId(parsedUrl, body);
          const messageType = String(body.message_type || 'info');
          const imageData = String(body.image_data || '');
          const message = String(body.message || '').trim();
          const allowedTypes = new Set(['info', 'announcement', 'success', 'warning']);
          if (!projectId) {
            sendError(res, 400, 'project_id is required');
            return;
          }
          if (!allowedTypes.has(messageType)) {
            sendError(res, 400, 'Message type must be info, announcement, success, or warning');
            return;
          }
          if (message.length > 10000) {
            sendError(res, 400, 'Message must be 10,000 characters or fewer');
            return;
          }
          if (imageData) {
            const imageMatch = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(imageData);
            if (!imageMatch) {
              sendError(res, 400, 'Image must be a PNG, JPEG, GIF, or WebP data URL');
              return;
            }
            const imageBytes = Buffer.from(imageMatch[2], 'base64');
            if (!imageBytes.length || imageBytes.length > 300 * 1024) {
              sendError(res, 400, 'Image must be no larger than 300 KB');
              return;
            }
            const mimeType = `image/${imageMatch[1]}`;
            const isPng = mimeType === 'image/png' && imageBytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
            const isJpeg = mimeType === 'image/jpeg' && imageBytes.length >= 3 && imageBytes[0] === 255 && imageBytes[1] === 216 && imageBytes[2] === 255;
            const isGif = mimeType === 'image/gif' && ['GIF87a', 'GIF89a'].includes(imageBytes.subarray(0, 6).toString('ascii'));
            const isWebp = mimeType === 'image/webp' &&
              imageBytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
              imageBytes.subarray(8, 12).toString('ascii') === 'WEBP';
            if (!isPng && !isJpeg && !isGif && !isWebp) {
              sendError(res, 400, 'Image data does not match its PNG, JPEG, GIF, or WebP type');
              return;
            }
          }
          const project = await db.get('SELECT id FROM projects WHERE id = ?', projectId);
          if (!project) {
            sendError(res, 404, 'Event project not found');
            return;
          }
          await db.run(
            `INSERT INTO registration_confirmations
               (project_id, message_type, image_data, message, enabled, updated_at)
             VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(project_id) DO UPDATE SET
               message_type = excluded.message_type,
               image_data = excluded.image_data,
               message = excluded.message,
               enabled = excluded.enabled,
               updated_at = CURRENT_TIMESTAMP`,
            projectId,
            messageType,
            imageData,
            message,
            body.enabled === true || body.enabled === 1 ? 1 : 0
          );
          const confirmation = await db.get(
            `SELECT project_id, message_type, image_data, message, enabled, updated_at
             FROM registration_confirmations
             WHERE project_id = ?`,
            projectId
          );
          sendJson(res, 200, {
            confirmation: {
              ...confirmation,
              enabled: Boolean(confirmation.enabled)
            }
          });
          return;
        }
      }

      // Admin Management (Owner creates/edits/deletes Registration Admins, Event Admins & Viewers)
      if (pathname === '/api/admins' || /^\/api\/admins\/\d+$/.test(pathname)) {
        if (currentAdmin && currentAdmin.role !== 'OWNER') {
          sendError(res, 403, 'Only the Owner can manage admin accounts');
          return;
        }
      }

      if (method === 'GET' && pathname === '/api/admins') {
        const projectId = requireProjectId(parsedUrl);
        const rows = projectId
          ? await db.all(
              `SELECT a.id, a.full_name, a.username, a.role, a.project_id, a.event_id,
                      e.name AS event_name, e.code AS event_code, a.created_at
               FROM admins a
               LEFT JOIN events e ON e.id = a.event_id
               WHERE a.project_id IS NULL OR a.project_id = ?
               ORDER BY a.id ASC`,
              projectId
            )
          : await db.all(
              `SELECT a.id, a.full_name, a.username, a.role, a.project_id, a.event_id,
                      e.name AS event_name, e.code AS event_code, a.created_at
               FROM admins a
               LEFT JOIN events e ON e.id = a.event_id
               ORDER BY a.id ASC`
            );
        sendJson(res, 200, { admins: rows.map(formatAdminUser) });
        return;
      }

      if (method === 'POST' && pathname === '/api/admins') {
        const body = await readJsonBody(req);
        const username = String(body.username || '').trim().toLowerCase();
        const password = String(body.password || '');
        const role = ['OWNER', 'REG_ADMIN', 'EVENT_ADMIN', 'VIEWER'].includes(body.role) ? body.role : 'REG_ADMIN';
        const eventId = body.event_id ? Number(body.event_id) : null;

        let projectId = body.project_id ? Number(body.project_id) : null;
        let fullName = String(body.full_name || '').trim();
        if (role === 'EVENT_ADMIN') {
          if (!Number.isInteger(eventId) || eventId <= 0) {
            sendError(res, 400, 'event_id is required for an Event Admin');
            return;
          }
          const ev = await db.get('SELECT id, project_id, name FROM events WHERE id = ?', eventId);
          if (!ev) {
            sendError(res, 404, 'Event not found');
            return;
          }
          projectId = ev.project_id;
          if (!fullName) fullName = username;
        }

        if (!fullName || !username || password.length < 4) {
          sendError(res, 400, 'Full name, username, and password (min 4 characters) are required');
          return;
        }
        const existingUser = await db.get('SELECT id FROM admins WHERE LOWER(username) = ?', username);
        if (existingUser) {
          sendError(res, 409, 'Username already exists. Please choose a different username.');
          return;
        }

        const info = await db.run(
          `INSERT INTO admins (full_name, username, password_hash, role, project_id, event_id)
           VALUES (?, ?, ?, ?, ?, ?)`,
          fullName,
          username,
          hashPassword(password),
          role,
          projectId,
          role === 'EVENT_ADMIN' ? eventId : null
        );
        const admin = formatAdminUser(await fetchAdminById(db, info.lastInsertRowid));
        sendJson(res, 201, { admin });
        return;
      }

      const adminMatch = /^\/api\/admins\/(\d+)$/.exec(pathname);
      if (adminMatch) {
        const adminId = Number(adminMatch[1]);
        const target = await db.get('SELECT * FROM admins WHERE id = ?', adminId);
        if (!target) {
          sendError(res, 404, 'Admin not found');
          return;
        }
        if (method === 'PATCH' || method === 'PUT') {
          const body = await readJsonBody(req);
          const nextName = body.full_name !== undefined ? String(body.full_name).trim() : target.full_name;
          const nextRole = ['OWNER', 'REG_ADMIN', 'EVENT_ADMIN', 'VIEWER'].includes(body.role) ? body.role : target.role;
          if (body.password !== undefined && String(body.password) !== '' && String(body.password).length < 4) {
            sendError(res, 400, 'Password must be at least 4 characters');
            return;
          }
          const nextHash = body.password && String(body.password).length >= 4
            ? hashPassword(body.password)
            : target.password_hash;
          await db.run(
            'UPDATE admins SET full_name = ?, role = ?, password_hash = ? WHERE id = ?',
            nextName || target.full_name,
            nextRole,
            nextHash,
            adminId
          );
          const updated = formatAdminUser(await fetchAdminById(db, adminId));
          sendJson(res, 200, { admin: updated });
          return;
        }
        if (method === 'DELETE') {
          if (currentAdmin && currentAdmin.id === adminId) {
            sendError(res, 400, 'You cannot delete the currently signed-in account');
            return;
          }
          const totalOwnersRow = await db.get("SELECT COUNT(*) AS count FROM admins WHERE role = 'OWNER'");
          if (target.role === 'OWNER' && Number(totalOwnersRow?.count || 0) <= 1) {
            sendError(res, 400, 'At least one Owner account must remain');
            return;
          }
          await db.run('DELETE FROM admins WHERE id = ?', adminId);
          sendJson(res, 200, { deleted: true });
          return;
        }
      }

      // Content Boxes (Owner & Registration Admin can add, edit, view, delete)
      if (method === 'GET' && pathname === '/api/content-boxes') {
        const projectId = requireProjectId(parsedUrl);
        if (!projectId) {
          sendError(res, 400, 'projectId is required');
          return;
        }
        const contentBoxes = await db.all('SELECT * FROM content_boxes WHERE project_id = ? ORDER BY id DESC', projectId);
        sendJson(res, 200, { contentBoxes });
        return;
      }

      if (method === 'POST' && pathname === '/api/content-boxes') {
        const body = await readJsonBody(req);
        const projectId = requireProjectId(parsedUrl, body);
        const title = String(body.title || '').trim();
        const content = String(body.content || '').trim();
        if (!projectId || !title || !content) {
          sendError(res, 400, 'project_id, title, and content are required');
          return;
        }
        const created = await withUndoCheckpoint(db, projectId, `Add content box: ${title}`, async () => {
          const info = await db.run(
            `INSERT INTO content_boxes (project_id, title, content, show_on_register_link, created_by)
             VALUES (?, ?, ?, ?, ?)`,
            projectId,
            title,
            content,
            body.show_on_register_link === false || body.show_on_register_link === 0 ? 0 : 1,
            currentAdmin ? currentAdmin.full_name : 'Owner'
          );
          return db.get('SELECT * FROM content_boxes WHERE id = ?', info.lastInsertRowid);
        });
        sendJson(res, 201, { contentBox: created });
        return;
      }

      const contentBoxMatch = /^\/api\/content-boxes\/(\d+)$/.exec(pathname);
      if (contentBoxMatch) {
        const boxId = Number(contentBoxMatch[1]);
        const existing = await db.get('SELECT * FROM content_boxes WHERE id = ?', boxId);
        if (!existing) {
          sendError(res, 404, 'Content box not found');
          return;
        }
        if (method === 'PATCH' || method === 'PUT') {
          const body = await readJsonBody(req);
          const title = body.title !== undefined ? String(body.title).trim() : existing.title;
          const content = body.content !== undefined ? String(body.content).trim() : existing.content;
          if (!title || !content) {
            sendError(res, 400, 'Title and content cannot be empty');
            return;
          }
          const showPublic = body.show_on_register_link !== undefined
            ? (body.show_on_register_link ? 1 : 0)
            : existing.show_on_register_link;
          const updated = await withUndoCheckpoint(db, existing.project_id, `Update content box: ${title}`, async () => {
            await db.run(
              `UPDATE content_boxes
               SET title = ?, content = ?, show_on_register_link = ?, updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`,
              title,
              content,
              showPublic,
              boxId
            );
            return db.get('SELECT * FROM content_boxes WHERE id = ?', boxId);
          });
          sendJson(res, 200, { contentBox: updated });
          return;
        }
        if (method === 'DELETE') {
          await withUndoCheckpoint(db, existing.project_id, `Delete content box: ${existing.title}`, async () => {
            await db.run('DELETE FROM content_boxes WHERE id = ?', boxId);
          });
          sendJson(res, 200, { deleted: true });
          return;
        }
      }

      // Custom Registration Form Fields (Owner & Registration Admin)
      if (method === 'GET' && pathname === '/api/registration-fields') {
        const projectId = requireProjectId(parsedUrl);
        if (!projectId) {
          sendError(res, 400, 'projectId is required');
          return;
        }
        const fieldRows = await db.all(
          'SELECT * FROM registration_fields WHERE project_id = ? ORDER BY sort_order ASC, id ASC',
          projectId
        );
        sendJson(res, 200, { fields: fieldRows.map(parseFieldRow) });
        return;
      }

      const ALLOWED_FIELD_TYPES = ['TEXT', 'TEXTAREA', 'NUMBER', 'PHONE', 'EMAIL', 'SELECT', 'EVENT_TEAM'];

      if (method === 'POST' && pathname === '/api/registration-fields') {
        const body = await readJsonBody(req);
        const projectId = requireProjectId(parsedUrl, body);
        const label = String(body.label || '').trim();
        const fieldType = ALLOWED_FIELD_TYPES.includes(body.field_type) ? body.field_type : 'TEXT';
        const rawOptions = Array.isArray(body.options)
          ? body.options
          : String(body.options || '').split(',');
        const options = rawOptions.map((o) => String(o).trim()).filter(Boolean);

        if (!projectId || !label) {
          sendError(res, 400, 'project_id and field label/question are required');
          return;
        }
        if (fieldType === 'SELECT' && options.length === 0) {
          sendError(res, 400, 'Dropdown field requires at least one option');
          return;
        }

        const parseBound = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
        const minValue = fieldType === 'NUMBER' ? parseBound(body.min_value) : null;
        const maxValue = fieldType === 'NUMBER' ? parseBound(body.max_value) : null;
        if (minValue !== null && !Number.isFinite(minValue)) {
          sendError(res, 400, 'Minimum value must be a valid number');
          return;
        }
        if (maxValue !== null && !Number.isFinite(maxValue)) {
          sendError(res, 400, 'Maximum value must be a valid number');
          return;
        }
        if (minValue !== null && maxValue !== null && minValue > maxValue) {
          sendError(res, 400, 'Minimum value cannot be greater than Maximum value');
          return;
        }

        const created = await withUndoCheckpoint(db, projectId, `Add form field: ${label}`, async () => {
          const maxOrderRow = await db.get(
            'SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM registration_fields WHERE project_id = ?',
            projectId
          );
          const maxOrder = Number(maxOrderRow?.max_order || 0);
          const info = await db.run(
            `INSERT INTO registration_fields (project_id, label, field_type, placeholder, options_json, min_value, max_value, required, sort_order)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            projectId,
            label,
            fieldType,
            String(body.placeholder || '').trim(),
            JSON.stringify(options),
            minValue,
            maxValue,
            body.required === false || body.required === 0 ? 0 : 1,
            maxOrder + 1
          );
          return parseFieldRow(await db.get('SELECT * FROM registration_fields WHERE id = ?', info.lastInsertRowid));
        });
        sendJson(res, 201, { field: created });
        return;
      }

      const regFieldMatch = /^\/api\/registration-fields\/(\d+)$/.exec(pathname);
      if (regFieldMatch) {
        const fieldId = Number(regFieldMatch[1]);
        const existing = await db.get('SELECT * FROM registration_fields WHERE id = ?', fieldId);
        if (!existing) {
          sendError(res, 404, 'Registration field not found');
          return;
        }
        if (method === 'PATCH' || method === 'PUT') {
          const body = await readJsonBody(req);
          if (body.move === 'UP' || body.move === 'DOWN') {
            const ordered = await db.all(
              'SELECT * FROM registration_fields WHERE project_id = ? ORDER BY sort_order ASC, id ASC',
              existing.project_id
            );
            const idx = ordered.findIndex((f) => f.id === fieldId);
            const swapIdx = body.move === 'UP' ? idx - 1 : idx + 1;
            if (idx !== -1 && swapIdx >= 0 && swapIdx < ordered.length) {
              await withUndoCheckpoint(db, existing.project_id, `Reorder field: ${existing.label}`, async () => {
                const temp = ordered[idx];
                ordered[idx] = ordered[swapIdx];
                ordered[swapIdx] = temp;
                for (let i = 0; i < ordered.length; i += 1) {
                  await db.run('UPDATE registration_fields SET sort_order = ? WHERE id = ?', i + 1, ordered[i].id);
                }
              });
            }
            const fieldRows = await db.all(
              'SELECT * FROM registration_fields WHERE project_id = ? ORDER BY sort_order ASC, id ASC',
              existing.project_id
            );
            sendJson(res, 200, { fields: fieldRows.map(parseFieldRow) });
            return;
          }

          const nextLabel = body.label !== undefined ? String(body.label).trim() : existing.label;
          if (!nextLabel) {
            sendError(res, 400, 'Field label cannot be empty');
            return;
          }
          const nextType = ALLOWED_FIELD_TYPES.includes(body.field_type) ? body.field_type : existing.field_type;
          const nextOptions = body.options !== undefined
            ? (Array.isArray(body.options) ? body.options : String(body.options).split(','))
                .map((o) => String(o).trim())
                .filter(Boolean)
            : parseFieldRow(existing).options;
          if (nextType === 'SELECT' && nextOptions.length === 0) {
            sendError(res, 400, 'Dropdown field requires at least one option');
            return;
          }

          const parseBound = (v, fallback) => {
            if (v === undefined) return fallback;
            if (v === '' || v === null) return null;
            return Number(v);
          };
          const nextMin = nextType === 'NUMBER' ? parseBound(body.min_value, existing.min_value) : null;
          const nextMax = nextType === 'NUMBER' ? parseBound(body.max_value, existing.max_value) : null;
          if (nextMin !== null && !Number.isFinite(nextMin)) {
            sendError(res, 400, 'Minimum value must be a valid number');
            return;
          }
          if (nextMax !== null && !Number.isFinite(nextMax)) {
            sendError(res, 400, 'Maximum value must be a valid number');
            return;
          }
          if (nextMin !== null && nextMax !== null && nextMin > nextMax) {
            sendError(res, 400, 'Minimum value cannot be greater than Maximum value');
            return;
          }

          const updated = await withUndoCheckpoint(db, existing.project_id, `Update field: ${nextLabel}`, async () => {
            await db.run(
              `UPDATE registration_fields
               SET label = ?, field_type = ?, placeholder = ?, options_json = ?, min_value = ?, max_value = ?, required = ?
               WHERE id = ?`,
              nextLabel,
              nextType,
              body.placeholder !== undefined ? String(body.placeholder).trim() : existing.placeholder,
              JSON.stringify(nextOptions),
              nextMin,
              nextMax,
              body.required !== undefined ? (body.required ? 1 : 0) : existing.required,
              fieldId
            );
            return parseFieldRow(await db.get('SELECT * FROM registration_fields WHERE id = ?', fieldId));
          });
          sendJson(res, 200, { field: updated });
          return;
        }
        if (method === 'DELETE') {
          await withUndoCheckpoint(db, existing.project_id, `Delete form field: ${existing.label}`, async () => {
            await db.run('DELETE FROM registration_fields WHERE id = ?', fieldId);
          });
          sendJson(res, 200, { deleted: true });
          return;
        }
      }

      // Projects (Start / Project Type Screen)
      if (method === 'GET' && pathname === '/api/projects') {
        const projects = currentAdmin && currentAdmin.role === 'EVENT_ADMIN' && currentAdmin.project_id
          ? await db.all(
              `SELECT p.*,
                 (SELECT COUNT(*) FROM events e WHERE e.project_id = p.id) AS event_count,
                 (SELECT COUNT(*) FROM registrations r WHERE r.project_id = p.id) AS registration_count
               FROM projects p
               WHERE p.id = ?
               ORDER BY p.id DESC`,
              currentAdmin.project_id
            )
          : await db.all(
              `SELECT p.*,
                 (SELECT COUNT(*) FROM events e WHERE e.project_id = p.id) AS event_count,
                 (SELECT COUNT(*) FROM registrations r WHERE r.project_id = p.id) AS registration_count
               FROM projects p
               ORDER BY p.id DESC`
            );
        sendJson(res, 200, {
          projects,
          storage: {
            mode: db.mode,
            dataDir: db.mode === 'turso' ? 'Turso Cloud' : path.dirname(dbPath),
            dbPath: db.mode === 'turso' ? db.displayUrl : dbPath,
            exportsDir
          }
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/projects') {
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        const projectType = String(body.project_type || 'Department').trim() || 'Department';
        const organiserName = String(body.organiser_name || '').trim();
        if (!name) {
          sendError(res, 400, 'Project name is required');
          return;
        }
        const info = await db.run(
          `INSERT INTO projects (name, project_type, organiser_name)
           VALUES (?, ?, ?)`,
          name,
          projectType,
          organiserName
        );
        const project = await db.get('SELECT * FROM projects WHERE id = ?', info.lastInsertRowid);
        sendJson(res, 201, { project });
        return;
      }

      const projectSeedMatch = /^\/api\/projects\/(\d+)\/seed-sample$/.exec(pathname);
      if (projectSeedMatch && method === 'POST') {
        const projectId = Number(projectSeedMatch[1]);
        const project = await db.get('SELECT * FROM projects WHERE id = ?', projectId);
        if (!project) {
          sendError(res, 404, 'Project not found');
          return;
        }
        const seeded = await withUndoCheckpoint(db, projectId, 'Load sample prelim events', () =>
          seedProjectSamplePrelims(db, projectId)
        );
        sendJson(res, 200, { seeded });
        return;
      }

      const projectUndoMatch = /^\/api\/projects\/(\d+)\/undo$/.exec(pathname);
      if (projectUndoMatch && method === 'POST') {
        const projectId = Number(projectUndoMatch[1]);
        const result = await performUndo(db, projectId);
        if (!result) {
          sendError(res, 400, 'Nothing to undo');
          return;
        }
        sendJson(res, 200, { undone: true, ...result });
        return;
      }

      const projectRedoMatch = /^\/api\/projects\/(\d+)\/redo$/.exec(pathname);
      if (projectRedoMatch && method === 'POST') {
        const projectId = Number(projectRedoMatch[1]);
        const result = await performRedo(db, projectId);
        if (!result) {
          sendError(res, 400, 'Nothing to redo');
          return;
        }
        sendJson(res, 200, { redone: true, ...result });
        return;
      }

      const projectMatch = /^\/api\/projects\/(\d+)$/.exec(pathname);
      if (projectMatch) {
        const projectId = Number(projectMatch[1]);
        const project = await db.get('SELECT * FROM projects WHERE id = ?', projectId);
        if (!project) {
          sendError(res, 404, 'Project not found');
          return;
        }
        if (method === 'GET') {
          sendJson(res, 200, { project });
          return;
        }
        if (method === 'DELETE') {
          await db.run('DELETE FROM admins WHERE project_id = ?', projectId);
          await db.run('DELETE FROM projects WHERE id = ?', projectId);
          sendJson(res, 200, { deleted: true });
          return;
        }
      }

      // Overview (Project-scoped)
      if (method === 'GET' && pathname === '/api/overview') {
        const projectId = requireProjectId(parsedUrl);
        if (!projectId) {
          sendError(res, 400, 'projectId is required');
          return;
        }
        const project = await db.get('SELECT * FROM projects WHERE id = ?', projectId);
        if (!project) {
          sendError(res, 404, 'Project not found');
          return;
        }
        const [
          totalEventsRow,
          liveEventsRow,
          totalCollegesRow,
          totalRegistrationsRow,
          checkedInRow,
          scoredRow,
          qualifiedRow,
          eventsSummary,
          historyStatus
        ] = await Promise.all([
          db.get('SELECT COUNT(*) AS count FROM events WHERE project_id = ?', projectId),
          db.get("SELECT COUNT(*) AS count FROM events WHERE project_id = ? AND status = 'PRELIMS_LIVE'", projectId),
          db.get('SELECT COUNT(*) AS count FROM colleges WHERE project_id = ?', projectId),
          db.get('SELECT COUNT(*) AS count FROM registrations WHERE project_id = ?', projectId),
          db.get("SELECT COUNT(*) AS count FROM registrations WHERE project_id = ? AND checkin_status = 'CHECKED_IN'", projectId),
          db.get('SELECT COUNT(*) AS count FROM registrations WHERE project_id = ? AND prelim_score IS NOT NULL', projectId),
          db.get("SELECT COUNT(*) AS count FROM registrations WHERE project_id = ? AND qualification_status = 'QUALIFIED'", projectId),
          db.all(
            `SELECT e.*,
               (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id) AS registered_count,
               (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.checkin_status = 'CHECKED_IN') AS checked_in_count,
               (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.prelim_score IS NOT NULL) AS scored_count,
               (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.qualification_status = 'QUALIFIED') AS qualified_count,
               (SELECT COUNT(*) FROM quiz_questions q WHERE q.event_id = e.id) AS question_count
             FROM events e
             WHERE e.project_id = ?
             ORDER BY e.id ASC`,
            projectId
          ),
          getHistoryStatus(db, projectId)
        ]);
        const stats = {
          totalEvents: Number(totalEventsRow?.count || 0),
          liveEvents: Number(liveEventsRow?.count || 0),
          totalColleges: Number(totalCollegesRow?.count || 0),
          totalRegistrations: Number(totalRegistrationsRow?.count || 0),
          checkedIn: Number(checkedInRow?.count || 0),
          scored: Number(scoredRow?.count || 0),
          qualified: Number(qualifiedRow?.count || 0)
        };
        sendJson(res, 200, {
          project,
          stats,
          events: eventsSummary,
          history: historyStatus,
          storage: {
            mode: db.mode,
            dataDir: db.mode === 'turso' ? 'Turso Cloud' : path.dirname(dbPath),
            dbPath: db.mode === 'turso' ? db.displayUrl : dbPath,
            exportsDir
          }
        });
        return;
      }

      // Events (Project-scoped)
      if (method === 'GET' && pathname === '/api/events') {
        const projectId = requireProjectId(parsedUrl);
        if (!projectId) {
          sendError(res, 400, 'projectId is required');
          return;
        }
        const events = await db.all(
          `SELECT e.*,
             (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id) AS registered_count,
             (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.checkin_status = 'CHECKED_IN') AS checked_in_count,
             (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.qualification_status = 'QUALIFIED') AS qualified_count,
             (SELECT COUNT(*) FROM quiz_questions q WHERE q.event_id = e.id) AS question_count
           FROM events e
           WHERE e.project_id = ?
           ORDER BY e.id ASC`,
          projectId
        );
        sendJson(res, 200, { events });
        return;
      }

      const parseEventTeamBounds = (body, existing = null) => {
        const hasMin = body.min_team_size !== undefined && body.min_team_size !== '' && body.min_team_size !== null;
        const hasMax = body.max_team_size !== undefined && body.max_team_size !== '' && body.max_team_size !== null;
        const hasLegacyTeam = body.team_size !== undefined && body.team_size !== '' && body.team_size !== null;

        const minTeam = hasMin
          ? Number(body.min_team_size)
          : (existing ? Number(existing.min_team_size ?? 1) : 1);
        const maxTeam = hasMax
          ? Number(body.max_team_size)
          : (hasLegacyTeam
              ? Number(body.team_size)
              : (existing ? Number(existing.max_team_size ?? existing.team_size ?? 1) : minTeam));

        if (!Number.isInteger(minTeam) || minTeam < 0) {
          return { error: 'Minimum participants per team must be a whole number of 0 or greater' };
        }
        if (!Number.isInteger(maxTeam) || maxTeam < 0) {
          return { error: 'Maximum participants per team must be a whole number of 0 or greater' };
        }
        if (minTeam > maxTeam) {
          return { error: 'Minimum participants per team cannot be greater than Maximum participants' };
        }
        return { minTeam, maxTeam };
      };

      if (method === 'POST' && pathname === '/api/events') {
        const body = await readJsonBody(req);
        const projectId = requireProjectId(parsedUrl, body);
        const name = String(body.name || '').trim();
        if (!projectId || !name) {
          sendError(res, 400, 'project_id and event name are required');
          return;
        }
        const bounds = parseEventTeamBounds(body);
        if (bounds.error) {
          sendError(res, 400, bounds.error);
          return;
        }
        const code = await generateUniqueEventCode(db, projectId, name, body.code);
        const created = await withUndoCheckpoint(db, projectId, `Create event ${code}`, async () => {
          const info = await db.run(
            `INSERT INTO events (project_id, code, name, category, prelim_mode, team_size, min_team_size, max_team_size, prelim_datetime, venue, max_score, qualifiers_limit, quiz_duration_minutes, rules, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            projectId,
            code,
            name,
            String(body.category || 'General').trim(),
            body.prelim_mode === 'ONLINE_QUIZ' ? 'ONLINE_QUIZ' : 'SCORE_SHEET',
            bounds.maxTeam,
            bounds.minTeam,
            bounds.maxTeam,
            String(body.prelim_datetime || '').trim(),
            String(body.venue || '').trim(),
            Math.max(1, Number(body.max_score || 100)),
            Math.max(1, Number(body.qualifiers_limit || 5)),
            Math.max(1, Number(body.quiz_duration_minutes || 15)),
            String(body.rules || '').trim(),
            ['UPCOMING', 'PRELIMS_LIVE', 'PRELIMS_COMPLETED'].includes(body.status) ? body.status : 'UPCOMING'
          );
          return db.get('SELECT * FROM events WHERE id = ?', info.lastInsertRowid);
        });
        sendJson(res, 201, { event: created });
        return;
      }

      const saveEventTeamBounds = async (existing, body) => {
        const bounds = parseEventTeamBounds(body, existing);
        if (bounds.error) return { error: bounds.error };
        const updated = await withUndoCheckpoint(db, existing.project_id, `Update team size ${existing.code}`, async () => {
          await db.run(
            'UPDATE events SET team_size = ?, min_team_size = ?, max_team_size = ? WHERE id = ?',
            bounds.maxTeam,
            bounds.minTeam,
            bounds.maxTeam,
            existing.id
          );
          return db.get('SELECT * FROM events WHERE id = ?', existing.id);
        });
        return { event: updated };
      };

      const eventTeamSizeMatch = /^\/api\/events\/(\d+)\/team-size$/.exec(pathname);
      if (eventTeamSizeMatch && (method === 'PATCH' || method === 'PUT')) {
        const eventId = Number(eventTeamSizeMatch[1]);
        const existing = await db.get('SELECT * FROM events WHERE id = ?', eventId);
        if (!existing) {
          sendError(res, 404, 'Event not found');
          return;
        }
        if (currentAdmin && currentAdmin.role === 'EVENT_ADMIN' && Number(currentAdmin.event_id) !== eventId) {
          sendError(res, 403, 'Event Admin can only set team size for their assigned event');
          return;
        }
        const body = await readJsonBody(req);
        const result = await saveEventTeamBounds(existing, body);
        if (result.error) {
          sendError(res, 400, result.error);
          return;
        }
        sendJson(res, 200, { event: result.event });
        return;
      }

      const eventMatch = /^\/api\/events\/(\d+)$/.exec(pathname);
      if (eventMatch) {
        const eventId = Number(eventMatch[1]);
        const existing = await db.get('SELECT * FROM events WHERE id = ?', eventId);
        if (!existing) {
          sendError(res, 404, 'Event not found');
          return;
        }
        if (method === 'PUT' || method === 'PATCH') {
          const body = await readJsonBody(req);
          if (currentAdmin && currentAdmin.role === 'EVENT_ADMIN') {
            if (Number(currentAdmin.event_id) !== eventId) {
              sendError(res, 403, 'Event Admin can only edit team size for their assigned event');
              return;
            }
            const result = await saveEventTeamBounds(existing, body);
            if (result.error) {
              sendError(res, 400, result.error);
              return;
            }
            sendJson(res, 200, { event: result.event });
            return;
          }
          const nextName = String(body.name ?? existing.name).trim() || existing.name;
          const nextCode = String(body.code ?? '').trim().toUpperCase() || existing.code;
          const bounds = parseEventTeamBounds(body, existing);
          if (bounds.error) {
            sendError(res, 400, bounds.error);
            return;
          }
          const updated = await withUndoCheckpoint(db, existing.project_id, `Update event ${existing.code}`, async () => {
            await db.run(
              `UPDATE events
               SET code = ?, name = ?, category = ?, prelim_mode = ?, team_size = ?,
                   min_team_size = ?, max_team_size = ?, prelim_datetime = ?, venue = ?,
                   max_score = ?, qualifiers_limit = ?, quiz_duration_minutes = ?, rules = ?, status = ?
               WHERE id = ?`,
              nextCode,
              nextName,
              String(body.category ?? existing.category).trim(),
              body.prelim_mode ? (body.prelim_mode === 'ONLINE_QUIZ' ? 'ONLINE_QUIZ' : 'SCORE_SHEET') : existing.prelim_mode,
              bounds.maxTeam,
              bounds.minTeam,
              bounds.maxTeam,
              String(body.prelim_datetime ?? existing.prelim_datetime).trim(),
              String(body.venue ?? existing.venue).trim(),
              Math.max(1, Number(body.max_score ?? existing.max_score)),
              Math.max(1, Number(body.qualifiers_limit ?? existing.qualifiers_limit)),
              Math.max(1, Number(body.quiz_duration_minutes ?? existing.quiz_duration_minutes)),
              String(body.rules ?? existing.rules).trim(),
              ['UPCOMING', 'PRELIMS_LIVE', 'PRELIMS_COMPLETED'].includes(body.status) ? body.status : existing.status,
              eventId
            );
            return db.get('SELECT * FROM events WHERE id = ?', eventId);
          });
          sendJson(res, 200, { event: updated });
          return;
        }
        if (method === 'DELETE') {
          await withUndoCheckpoint(db, existing.project_id, `Delete event ${existing.code}`, async () => {
            await db.run('DELETE FROM admins WHERE event_id = ?', eventId);
            await db.run('DELETE FROM events WHERE id = ?', eventId);
          });
          sendJson(res, 200, { deleted: true });
          return;
        }
      }

      // Event Participants & Per-Event Attendance (Owner & scoped Event Admin)
      const eventParticipantsMatch = /^\/api\/events\/(\d+)\/participants$/.exec(pathname);
      if (eventParticipantsMatch && method === 'GET') {
        const eventId = Number(eventParticipantsMatch[1]);
        const event = await db.get('SELECT * FROM events WHERE id = ?', eventId);
        if (!event) {
          sendError(res, 404, 'Event not found');
          return;
        }
        if (currentAdmin && currentAdmin.role === 'EVENT_ADMIN' && Number(currentAdmin.event_id) !== eventId) {
          sendError(res, 403, 'Event Admin can only view participants for their assigned event');
          return;
        }
        const search = String(parsedUrl.searchParams.get('search') || '').trim();
        const fieldRows = await db.all(
          'SELECT * FROM registration_fields WHERE project_id = ? ORDER BY sort_order ASC, id ASC',
          event.project_id
        );
        const fields = fieldRows.map(parseFieldRow);
        const conditions = ['r.project_id = ?', '(r.event_id = ? OR r.event_id IS NULL)'];
        const params = [eventId, eventId, eventId, event.project_id, eventId];
        if (search) {
          const like = `%${search}%`;
          conditions.push('(r.reg_number LIKE ? OR r.lot_number LIKE ? OR r.lot_name LIKE ? OR r.participant_name LIKE ? OR r.team_members LIKE ? OR COALESCE(c.name, \'\') LIKE ? OR r.custom_answers_json LIKE ?)');
          params.push(like, like, like, like, like, like, like);
        }
        const participantRows = await db.all(
          `SELECT r.*, e.name AS event_name, e.code AS event_code,
                  c.name AS college_name, c.short_code AS college_code,
                  COALESCE(
                    ea.status,
                    CASE
                      WHEN r.event_id = ? AND r.checkin_status = 'CHECKED_IN' THEN 'PRESENT'
                      WHEN r.event_id = ? AND r.checkin_status = 'ABSENT' THEN 'ABSENT'
                      ELSE 'REGISTERED'
                    END
                  ) AS attendance_status,
                  ea.updated_at AS attendance_updated_at
           FROM registrations r
           LEFT JOIN events e ON e.id = r.event_id
           LEFT JOIN colleges c ON c.id = r.college_id
           LEFT JOIN event_attendance ea ON ea.event_id = ? AND ea.registration_id = r.id
           WHERE ${conditions.join(' AND ')}
           ORDER BY r.id ASC`,
          ...params
        );
        const participants = participantRows.map(hydrateRegistration);

        const counts = { total: participants.length, present: 0, absent: 0, registered: 0 };
        for (const p of participants) {
          if (p.attendance_status === 'PRESENT') counts.present += 1;
          else if (p.attendance_status === 'ABSENT') counts.absent += 1;
          else counts.registered += 1;
        }
        sendJson(res, 200, { event, fields, participants, counts });
        return;
      }

      const eventAttendanceMatch = /^\/api\/events\/(\d+)\/attendance$/.exec(pathname);
      if (eventAttendanceMatch && (method === 'POST' || method === 'PATCH' || method === 'PUT')) {
        const eventId = Number(eventAttendanceMatch[1]);
        const event = await db.get('SELECT * FROM events WHERE id = ?', eventId);
        if (!event) {
          sendError(res, 404, 'Event not found');
          return;
        }
        if (currentAdmin && currentAdmin.role === 'EVENT_ADMIN' && Number(currentAdmin.event_id) !== eventId) {
          sendError(res, 403, 'Event Admin can only mark attendance for their assigned event');
          return;
        }
        const body = await readJsonBody(req);
        const regId = Number(body.registration_id);
        const status = String(body.status || '').trim().toUpperCase();
        if (!Number.isInteger(regId) || regId <= 0 || !['REGISTERED', 'PRESENT', 'ABSENT'].includes(status)) {
          sendError(res, 400, 'registration_id and valid status (REGISTERED, PRESENT, ABSENT) are required');
          return;
        }
        const reg = await db.get('SELECT * FROM registrations WHERE id = ? AND project_id = ?', regId, event.project_id);
        if (!reg || (reg.event_id !== null && Number(reg.event_id) !== eventId)) {
          sendError(res, 404, 'Participant registration not found for this event');
          return;
        }

        const actor = currentAdmin ? currentAdmin.username : 'Owner';
        await withUndoCheckpoint(db, event.project_id, `Attendance ${reg.lot_number} (${event.code})`, async () => {
          await db.run(
            `INSERT INTO event_attendance (project_id, event_id, registration_id, status, updated_by, updated_at)
             VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(event_id, registration_id) DO UPDATE SET
               status = excluded.status,
               updated_by = excluded.updated_by,
               updated_at = CURRENT_TIMESTAMP`,
            event.project_id,
            eventId,
            regId,
            status,
            actor
          );

          if (reg.event_id !== null && Number(reg.event_id) === eventId) {
            const mappedCheckin = status === 'PRESENT' ? 'CHECKED_IN' : (status === 'ABSENT' ? 'ABSENT' : 'REGISTERED');
            await db.run('UPDATE registrations SET checkin_status = ? WHERE id = ?', mappedCheckin, regId);
          }
        });
        sendJson(res, 200, { updated: true, event_id: eventId, registration_id: regId, status });
        return;
      }

      const getRoundWithCounts = async (roundId) => db.get(
        `SELECT r.*,
           (SELECT COUNT(*) FROM quiz_questions q WHERE q.round_id = r.id) AS question_count,
           (SELECT COUNT(*) FROM round_scores rs WHERE rs.round_id = r.id AND rs.score IS NOT NULL) AS scored_count,
           (SELECT COUNT(*) FROM round_scores rs WHERE rs.round_id = r.id AND rs.selection_status = 'SELECTED') AS selected_count
         FROM event_rounds r
         WHERE r.id = ?`,
        roundId
      );

      const getPreviousRound = async (round) => db.get(
        `SELECT id, name, sort_order
         FROM event_rounds
         WHERE event_id = ? AND sort_order < ?
         ORDER BY sort_order DESC, id DESC
         LIMIT 1`,
        round.event_id,
        round.sort_order
      );

      const isRegistrationAdvanced = async (round, registrationId) => {
        const previousRound = await getPreviousRound(round);
        if (!previousRound) return true;
        const previousSelection = await db.get(
          'SELECT selection_status FROM round_scores WHERE round_id = ? AND registration_id = ?',
          previousRound.id,
          registrationId
        );
        return previousSelection?.selection_status === 'SELECTED';
      };

      // Event Rounds (Online with Shuffled Questions/Options or Paper with Team Mark Entry)
      const eventRoundsMatch = /^\/api\/events\/(\d+)\/rounds$/.exec(pathname);
      if (eventRoundsMatch) {
        const eventId = Number(eventRoundsMatch[1]);
        const event = await db.get('SELECT * FROM events WHERE id = ?', eventId);
        if (!event) {
          sendError(res, 404, 'Event not found');
          return;
        }
        if (currentAdmin && currentAdmin.role === 'EVENT_ADMIN' && Number(currentAdmin.event_id) !== eventId) {
          sendError(res, 403, 'Event Admin can only access rounds for their assigned event');
          return;
        }
        if (method === 'GET') {
          const rounds = await db.all(
            `SELECT r.*,
               (SELECT COUNT(*) FROM quiz_questions q WHERE q.round_id = r.id) AS question_count,
               (SELECT COUNT(*) FROM round_scores rs WHERE rs.round_id = r.id AND rs.selection_status = 'SELECTED') AS selected_count
             FROM event_rounds r
             WHERE r.event_id = ?
             ORDER BY r.sort_order ASC, r.id ASC`,
            eventId
          );
          sendJson(res, 200, { event, rounds });
          return;
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const name = String(body.name || '').trim();
          const mode = String(body.mode || 'ONLINE').trim().toUpperCase();
          if (!name || !['ONLINE', 'PAPER'].includes(mode)) {
            sendError(res, 400, 'Round name and valid mode (ONLINE or PAPER) are required');
            return;
          }
          const status = ['NOT_STARTED', 'RUNNING', 'STOPPED'].includes(String(body.status || '').toUpperCase())
            ? String(body.status).toUpperCase()
            : 'NOT_STARTED';
          const shuffleQ = body.shuffle_questions === false || body.shuffle_questions === 0 ? 0 : 1;
          const shuffleOpt = body.shuffle_options === false || body.shuffle_options === 0 ? 0 : 1;
          const duration = Math.max(1, Number(body.duration_minutes || 15) || 15);
          const maxScore = Math.max(1, Number(body.max_score || 100) || 100);
          const sortOrderRow = await db.get('SELECT COALESCE(MAX(sort_order), -1) + 1 AS nextOrder FROM event_rounds WHERE event_id = ?', eventId);
          const sortOrder = Number(sortOrderRow?.nextOrder || 0);

          const round = await withUndoCheckpoint(db, event.project_id, `Add round: ${name} (${event.code})`, async () => {
            const info = await db.run(
              `INSERT INTO event_rounds (project_id, event_id, name, mode, status, shuffle_questions, shuffle_options, duration_minutes, max_score, sort_order)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              event.project_id,
              eventId,
              name,
              mode,
              status,
              shuffleQ,
              shuffleOpt,
              duration,
              maxScore,
              sortOrder
            );
            return getRoundWithCounts(info.lastInsertRowid);
          });
          sendJson(res, 201, { round });
          return;
        }
      }

      const roundStatusMatch = /^\/api\/rounds\/(\d+)\/status$/.exec(pathname);
      if (roundStatusMatch && (method === 'PATCH' || method === 'POST' || method === 'PUT')) {
        const roundId = Number(roundStatusMatch[1]);
        const round = await db.get('SELECT * FROM event_rounds WHERE id = ?', roundId);
        if (!round) {
          sendError(res, 404, 'Round not found');
          return;
        }
        if (currentAdmin && currentAdmin.role === 'EVENT_ADMIN' && Number(round.event_id) !== Number(currentAdmin.event_id)) {
          sendError(res, 403, 'Event Admin can only start or stop rounds for their assigned event');
          return;
        }
        if (round.mode !== 'ONLINE') {
          sendError(res, 400, 'Start and Stop are only available for Online rounds');
          return;
        }
        const body = await readJsonBody(req);
        const nextStatus = String(body.status || '').trim().toUpperCase();
        if (!['NOT_STARTED', 'RUNNING', 'STOPPED'].includes(nextStatus)) {
          sendError(res, 400, 'Valid round status (NOT_STARTED, RUNNING, STOPPED) is required');
          return;
        }
        const actionVerb = nextStatus === 'RUNNING' ? 'Start' : (nextStatus === 'STOPPED' ? 'Stop' : 'Reset');
        const updated = await withUndoCheckpoint(db, round.project_id, `${actionVerb} round: ${round.name}`, async () => {
          if (nextStatus === 'RUNNING') {
            await db.run(
              "UPDATE event_rounds SET status = 'STOPPED' WHERE event_id = ? AND id != ? AND status = 'RUNNING'",
              round.event_id,
              roundId
            );
          }
          await db.run('UPDATE event_rounds SET status = ? WHERE id = ?', nextStatus, roundId);
          return getRoundWithCounts(roundId);
        });
        sendJson(res, 200, { round: updated });
        return;
      }

      const roundSelectionMatch = /^\/api\/rounds\/(\d+)\/selection$/.exec(pathname);
      if (roundSelectionMatch && (method === 'PATCH' || method === 'POST' || method === 'PUT')) {
        const roundId = Number(roundSelectionMatch[1]);
        const round = await db.get('SELECT * FROM event_rounds WHERE id = ?', roundId);
        if (!round) {
          sendError(res, 404, 'Round not found');
          return;
        }
        if (currentAdmin && currentAdmin.role === 'EVENT_ADMIN' && Number(round.event_id) !== Number(currentAdmin.event_id)) {
          sendError(res, 403, 'Event Admin can only select teams for their assigned event');
          return;
        }
        const body = await readJsonBody(req);
        const regId = Number(body.registration_id);
        const selStatus = String(body.selection_status || '').trim().toUpperCase();
        if (!Number.isInteger(regId) || regId <= 0 || !['PENDING', 'SELECTED', 'REJECTED'].includes(selStatus)) {
          sendError(res, 400, 'registration_id and valid selection_status (PENDING, SELECTED, REJECTED) are required');
          return;
        }
        const reg = await db.get('SELECT id, event_id FROM registrations WHERE id = ? AND project_id = ?', regId, round.project_id);
        if (!reg || (reg.event_id !== null && Number(reg.event_id) !== Number(round.event_id))) {
          sendError(res, 404, 'Participant registration not found for this event');
          return;
        }
        if (!(await isRegistrationAdvanced(round, regId))) {
          sendError(res, 403, 'This participant was not selected in the previous round');
          return;
        }
        const actor = currentAdmin ? currentAdmin.username : 'Owner';
        await withUndoCheckpoint(db, round.project_id, `Team selection (${round.name})`, async () => {
          await db.run(
            `INSERT INTO round_scores (project_id, event_id, round_id, registration_id, selection_status, updated_by, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(round_id, registration_id) DO UPDATE SET
               selection_status = excluded.selection_status,
               updated_by = excluded.updated_by,
               updated_at = CURRENT_TIMESTAMP`,
            round.project_id,
            round.event_id,
            roundId,
            regId,
            selStatus,
            actor
          );
        });
        sendJson(res, 200, { updated: true, round_id: roundId, registration_id: regId, selection_status: selStatus });
        return;
      }

      const roundItemMatch = /^\/api\/rounds\/(\d+)$/.exec(pathname);
      if (roundItemMatch) {
        const roundId = Number(roundItemMatch[1]);
        const round = await db.get('SELECT * FROM event_rounds WHERE id = ?', roundId);
        if (!round) {
          sendError(res, 404, 'Round not found');
          return;
        }
        if (currentAdmin && currentAdmin.role === 'EVENT_ADMIN' && Number(round.event_id) !== Number(currentAdmin.event_id)) {
          sendError(res, 403, 'Event Admin can only manage rounds for their assigned event');
          return;
        }
        if (method === 'PATCH' || method === 'PUT') {
          const body = await readJsonBody(req);
          const nextName = body.name !== undefined ? String(body.name).trim() : round.name;
          const nextMode = body.mode !== undefined ? String(body.mode).trim().toUpperCase() : round.mode;
          if (!nextName || !['ONLINE', 'PAPER'].includes(nextMode)) {
            sendError(res, 400, 'Round name and valid mode (ONLINE or PAPER) are required');
            return;
          }
          const nextStatus = body.status !== undefined && ['NOT_STARTED', 'RUNNING', 'STOPPED'].includes(String(body.status).toUpperCase())
            ? String(body.status).toUpperCase()
            : (round.status || 'NOT_STARTED');
          const nextShuffleQ = body.shuffle_questions !== undefined
            ? (body.shuffle_questions ? 1 : 0)
            : round.shuffle_questions;
          const nextShuffleOpt = body.shuffle_options !== undefined
            ? (body.shuffle_options ? 1 : 0)
            : round.shuffle_options;
          const nextDuration = Math.max(1, Number(body.duration_minutes ?? round.duration_minutes) || round.duration_minutes);
          const nextMax = Math.max(1, Number(body.max_score ?? round.max_score) || round.max_score);

          const updated = await withUndoCheckpoint(db, round.project_id, `Update round: ${nextName}`, async () => {
            await db.run(
              `UPDATE event_rounds
               SET name = ?, mode = ?, status = ?, shuffle_questions = ?, shuffle_options = ?, duration_minutes = ?, max_score = ?
               WHERE id = ?`,
              nextName,
              nextMode,
              nextStatus,
              nextShuffleQ,
              nextShuffleOpt,
              nextDuration,
              nextMax,
              roundId
            );
            return getRoundWithCounts(roundId);
          });
          sendJson(res, 200, { round: updated });
          return;
        }
        if (method === 'DELETE') {
          await withUndoCheckpoint(db, round.project_id, `Delete round: ${round.name}`, async () => {
            await db.run('DELETE FROM event_rounds WHERE id = ?', roundId);
          });
          sendJson(res, 200, { deleted: true });
          return;
        }
      }

      const roundScoresMatch = /^\/api\/rounds\/(\d+)\/scores$/.exec(pathname);
      if (roundScoresMatch) {
        const roundId = Number(roundScoresMatch[1]);
        const round = await db.get('SELECT * FROM event_rounds WHERE id = ?', roundId);
        if (!round) {
          sendError(res, 404, 'Round not found');
          return;
        }
        if (currentAdmin && currentAdmin.role === 'EVENT_ADMIN' && Number(round.event_id) !== Number(currentAdmin.event_id)) {
          sendError(res, 403, 'Event Admin can only access scores for their assigned event');
          return;
        }
        if (method === 'GET') {
          const fieldRows = await db.all(
            'SELECT * FROM registration_fields WHERE project_id = ? ORDER BY sort_order ASC, id ASC',
            round.project_id
          );
          const fields = fieldRows.map(parseFieldRow);
          const previousRound = await getPreviousRound(round);
          const advancementFilter = previousRound
            ? `AND EXISTS (
                 SELECT 1 FROM round_scores prior
                 WHERE prior.round_id = ?
                   AND prior.registration_id = r.id
                   AND prior.selection_status = 'SELECTED'
               )`
            : '';
          const queryParams = [
            round.event_id,
            round.event_id,
            round.event_id,
            roundId,
            round.project_id,
            round.event_id
          ];
          if (previousRound) queryParams.push(previousRound.id);
          const rawRows = await db.all(
            `SELECT r.*, e.name AS event_name, e.code AS event_code, c.name AS college_name,
                    COALESCE(
                      ea.status,
                      CASE
                        WHEN r.event_id = ? AND r.checkin_status = 'CHECKED_IN' THEN 'PRESENT'
                        WHEN r.event_id = ? AND r.checkin_status = 'ABSENT' THEN 'ABSENT'
                        ELSE 'REGISTERED'
                      END
                    ) AS attendance_status,
                    rs.score AS round_score,
                    COALESCE(rs.selection_status, 'PENDING') AS selection_status,
                    rs.remarks AS round_remarks,
                    rs.correct_count,
                    rs.total_questions,
                    rs.time_taken_seconds,
                    rs.submitted_at
             FROM registrations r
             LEFT JOIN events e ON e.id = r.event_id
             LEFT JOIN colleges c ON c.id = r.college_id
             LEFT JOIN event_attendance ea ON ea.event_id = ? AND ea.registration_id = r.id
             LEFT JOIN round_scores rs ON rs.round_id = ? AND rs.registration_id = r.id
             WHERE r.project_id = ? AND (r.event_id = ? OR r.event_id IS NULL)
               ${advancementFilter}
             ORDER BY
               CASE WHEN rs.score IS NULL THEN 1 ELSE 0 END ASC,
               rs.score DESC,
               r.id ASC`,
            ...queryParams
          );
          const rows = rawRows.map(hydrateRegistration);
          sendJson(res, 200, { round, fields, scores: rows });
          return;
        }
        if (method === 'POST' || method === 'PATCH' || method === 'PUT') {
          const body = await readJsonBody(req);
          const rawEntries = Array.isArray(body.entries) ? body.entries : [body];
          const normalized = [];
          for (const entry of rawEntries) {
            const regId = Number(entry.registration_id);
            if (!Number.isInteger(regId) || regId <= 0) {
              sendError(res, 400, 'Valid registration_id is required');
              return;
            }
            const reg = await db.get('SELECT id, event_id FROM registrations WHERE id = ? AND project_id = ?', regId, round.project_id);
            if (!reg || (reg.event_id !== null && Number(reg.event_id) !== Number(round.event_id))) {
              sendError(res, 404, `Participant registration ${regId} not found for this event`);
              return;
            }
            if (!(await isRegistrationAdvanced(round, regId))) {
              sendError(res, 403, 'This participant was not selected in the previous round');
              return;
            }
            const rawScore = entry.score;
            let parsedScore = null;
            if (rawScore !== '' && rawScore !== null && rawScore !== undefined) {
              parsedScore = Number(rawScore);
              if (!Number.isFinite(parsedScore) || parsedScore < 0) {
                sendError(res, 400, 'Mark / score must be a non-negative number');
                return;
              }
            }
            normalized.push({
              regId,
              score: parsedScore,
              remarks: entry.remarks !== undefined ? String(entry.remarks) : ''
            });
          }

          const actor = currentAdmin ? currentAdmin.username : 'Owner';
          await withUndoCheckpoint(db, round.project_id, `Save round marks (${round.name})`, async () => {
            const upsertSql = `
              INSERT INTO round_scores (project_id, event_id, round_id, registration_id, score, remarks, updated_by, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
              ON CONFLICT(round_id, registration_id) DO UPDATE SET
                score = excluded.score,
                remarks = excluded.remarks,
                updated_by = excluded.updated_by,
                updated_at = CURRENT_TIMESTAMP
            `;
            for (const item of normalized) {
              await db.run(upsertSql, round.project_id, round.event_id, roundId, item.regId, item.score, item.remarks, actor);
            }
          });
          sendJson(res, 200, { saved: normalized.length });
          return;
        }
      }

      // Event Preliminary Questions (MCQ or Written/Text, optionally scoped to round_id)
      const parseQuestionInput = (body, existing = null) => {
        const qType = ['MCQ', 'TEXT'].includes(String(body.question_type || (existing ? existing.question_type : 'MCQ')).toUpperCase())
          ? String(body.question_type || (existing ? existing.question_type : 'MCQ')).toUpperCase()
          : 'MCQ';
        const qText = String(body.question_text ?? (existing ? existing.question_text : '')).trim();
        const optA = qType === 'TEXT' ? '' : String(body.option_a ?? (existing ? existing.option_a : '')).trim();
        const optB = qType === 'TEXT' ? '' : String(body.option_b ?? (existing ? existing.option_b : '')).trim();
        const optC = qType === 'TEXT' ? '' : String(body.option_c ?? (existing ? existing.option_c : '')).trim();
        const optD = qType === 'TEXT' ? '' : String(body.option_d ?? (existing ? existing.option_d : '')).trim();
        const rawCorrect = String(body.correct_option ?? (existing ? existing.correct_option : 'A')).trim().toUpperCase();
        const correct = qType === 'TEXT' ? '' : rawCorrect;
        const marks = Math.max(0.5, Number(body.marks ?? (existing ? existing.marks : 1)) || 1);

        if (!qText) return { error: 'Question text is required' };
        if (qType === 'MCQ' && (!optA || !optB || !optC || !optD || !['A', 'B', 'C', 'D'].includes(correct))) {
          return { error: 'Question text, all 4 options (A-D), and valid correct_option are required for MCQ questions' };
        }
        return { qType, qText, optA, optB, optC, optD, correct, marks };
      };

      const eventQuestionsMatch = /^\/api\/events\/(\d+)\/questions$/.exec(pathname);
      if (eventQuestionsMatch) {
        const eventId = Number(eventQuestionsMatch[1]);
        const event = await db.get('SELECT * FROM events WHERE id = ?', eventId);
        if (!event) {
          sendError(res, 404, 'Event not found');
          return;
        }
        if (currentAdmin && currentAdmin.role === 'EVENT_ADMIN' && Number(currentAdmin.event_id) !== eventId) {
          sendError(res, 403, 'Event Admin can only access preliminary questions for their assigned event');
          return;
        }
        if (method === 'GET') {
          const roundIdParam = parsedUrl.searchParams.get('roundId');
          const questions = roundIdParam
            ? await db.all('SELECT * FROM quiz_questions WHERE event_id = ? AND round_id = ? ORDER BY id ASC', eventId, Number(roundIdParam))
            : await db.all('SELECT * FROM quiz_questions WHERE event_id = ? ORDER BY id ASC', eventId);
          sendJson(res, 200, { event, questions });
          return;
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const roundId = body.round_id ? Number(body.round_id) : null;
          if (roundId) {
            const round = await db.get('SELECT id FROM event_rounds WHERE id = ? AND event_id = ?', roundId, eventId);
            if (!round) {
              sendError(res, 404, 'Round not found for this event');
              return;
            }
          }
          const parsed = parseQuestionInput(body);
          if (parsed.error) {
            sendError(res, 400, parsed.error);
            return;
          }
          const question = await withUndoCheckpoint(db, event.project_id, `Add preliminary question (${event.code})`, async () => {
            const info = await db.run(
              `INSERT INTO quiz_questions (event_id, round_id, question_type, question_text, option_a, option_b, option_c, option_d, correct_option, marks)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              eventId,
              roundId,
              parsed.qType,
              parsed.qText,
              parsed.optA,
              parsed.optB,
              parsed.optC,
              parsed.optD,
              parsed.correct,
              parsed.marks
            );
            return db.get('SELECT * FROM quiz_questions WHERE id = ?', info.lastInsertRowid);
          });
          sendJson(res, 201, { question });
          return;
        }
      }

      const questionMatch = /^\/api\/questions\/(\d+)$/.exec(pathname);
      if (questionMatch) {
        const qId = Number(questionMatch[1]);
        const qRow = await db.get(
          `SELECT q.*, e.project_id, e.code
           FROM quiz_questions q
           JOIN events e ON e.id = q.event_id
           WHERE q.id = ?`,
          qId
        );
        if (!qRow) {
          if (method === 'DELETE') {
            sendJson(res, 200, { deleted: true });
            return;
          }
          sendError(res, 404, 'Question not found');
          return;
        }
        if (currentAdmin && currentAdmin.role === 'EVENT_ADMIN' && Number(qRow.event_id) !== Number(currentAdmin.event_id)) {
          sendError(res, 403, 'Event Admin can only modify preliminary questions for their assigned event');
          return;
        }
        if (method === 'PATCH' || method === 'PUT') {
          const body = await readJsonBody(req);
          const parsed = parseQuestionInput(body, qRow);
          if (parsed.error) {
            sendError(res, 400, parsed.error);
            return;
          }
          const updated = await withUndoCheckpoint(db, qRow.project_id, `Update preliminary question (${qRow.code})`, async () => {
            await db.run(
              `UPDATE quiz_questions
               SET question_type = ?, question_text = ?, option_a = ?, option_b = ?, option_c = ?, option_d = ?, correct_option = ?, marks = ?
               WHERE id = ?`,
              parsed.qType,
              parsed.qText,
              parsed.optA,
              parsed.optB,
              parsed.optC,
              parsed.optD,
              parsed.correct,
              parsed.marks,
              qId
            );
            return db.get('SELECT * FROM quiz_questions WHERE id = ?', qId);
          });
          sendJson(res, 200, { question: updated });
          return;
        }
        if (method === 'DELETE') {
          await withUndoCheckpoint(db, qRow.project_id, `Remove preliminary question (${qRow.code})`, async () => {
            await db.run('DELETE FROM quiz_questions WHERE id = ?', qId);
          });
          sendJson(res, 200, { deleted: true });
          return;
        }
      }

      // Shortlist & Export
      const shortlistMatch = /^\/api\/events\/(\d+)\/shortlist$/.exec(pathname);
      if (shortlistMatch && method === 'POST') {
        const eventId = Number(shortlistMatch[1]);
        const event = await db.get('SELECT * FROM events WHERE id = ?', eventId);
        if (!event) {
          sendError(res, 404, 'Event not found');
          return;
        }
        const body = await readJsonBody(req);
        const ranked = await withUndoCheckpoint(db, event.project_id, `Auto-shortlist ${event.code}`, () =>
          computeShortlist(db, eventId, {
            resetManualOverrides: Boolean(body.resetManualOverrides)
          })
        );
        sendJson(res, 200, { registrations: ranked });
        return;
      }

      const autoPrizesMatch = /^\/api\/events\/(\d+)\/auto-prizes$/.exec(pathname);
      if (autoPrizesMatch && method === 'POST') {
        const eventId = Number(autoPrizesMatch[1]);
        const event = await db.get('SELECT * FROM events WHERE id = ?', eventId);
        if (!event) {
          sendError(res, 404, 'Event not found');
          return;
        }
        const result = await withUndoCheckpoint(db, event.project_id, `Auto-pick winners (${event.code})`, async () => {
          const eventRegs = await db.all(
            'SELECT * FROM registrations WHERE project_id = ? AND event_id = ? ORDER BY id ASC',
            event.project_id,
            eventId
          );
          const rScores = await db.all(
            'SELECT * FROM round_scores WHERE project_id = ? AND event_id = ?',
            event.project_id,
            eventId
          );
          const scoreMap = new Map();
          for (const rs of rScores) {
            const list = scoreMap.get(rs.registration_id) || [];
            list.push(rs);
            scoreMap.set(rs.registration_id, list);
          }
          const scored = eventRegs
            .map((r) => {
              const list = scoreMap.get(r.id) || [];
              const numericRoundScores = list.filter((item) => item.score !== null && item.score !== undefined);
              const roundTotal = numericRoundScores.reduce((acc, item) => acc + Number(item.score || 0), 0);
              const totalTime = list.reduce((acc, item) => acc + Number(item.time_taken_seconds || 0), 0);
              const effectiveScore = numericRoundScores.length > 0
                ? roundTotal
                : (r.prelim_score !== null && r.prelim_score !== undefined ? Number(r.prelim_score) : null);
              return { reg: r, effectiveScore, totalTime };
            })
            .filter((item) => item.effectiveScore !== null)
            .sort((a, b) => {
              if (b.effectiveScore !== a.effectiveScore) return b.effectiveScore - a.effectiveScore;
              const tieDiff = Number(b.reg.tie_breaker_score || 0) - Number(a.reg.tie_breaker_score || 0);
              if (tieDiff !== 0) return tieDiff;
              if (a.totalTime > 0 && b.totalTime > 0 && a.totalTime !== b.totalTime) {
                return a.totalTime - b.totalTime;
              }
              return a.reg.id - b.reg.id;
            });

          await db.run('UPDATE registrations SET prize_position = ? WHERE project_id = ? AND event_id = ?', '', event.project_id, eventId);
          const positions = ['1ST', '2ND', '3RD'];
          const winners = [];
          for (let i = 0; i < Math.min(positions.length, scored.length); i += 1) {
            const prize = positions[i];
            const item = scored[i];
            await db.run('UPDATE registrations SET prize_position = ? WHERE id = ?', prize, item.reg.id);
            winners.push({ registration_id: item.reg.id, prize_position: prize, score: item.effectiveScore });
          }
          return { winners };
        });
        sendJson(res, 200, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/scoreboard') {
        const projectId = requireProjectId(parsedUrl);
        if (!projectId) {
          sendError(res, 400, 'projectId is required');
          return;
        }
        const [events, rounds, roundScores, fieldRows, rawRegs] = await Promise.all([
          db.all('SELECT * FROM events WHERE project_id = ? ORDER BY id ASC', projectId),
          db.all('SELECT * FROM event_rounds WHERE project_id = ? ORDER BY event_id ASC, sort_order ASC, id ASC', projectId),
          db.all('SELECT * FROM round_scores WHERE project_id = ? ORDER BY round_id ASC, registration_id ASC', projectId),
          db.all('SELECT * FROM registration_fields WHERE project_id = ? ORDER BY sort_order ASC, id ASC', projectId),
          db.all(
            `SELECT r.*, e.name AS event_name, e.code AS event_code, e.max_score, e.qualifiers_limit, e.prelim_mode,
                    c.name AS college_name, c.short_code AS college_code, c.college_type
             FROM registrations r
             LEFT JOIN events e ON e.id = r.event_id
             LEFT JOIN colleges c ON c.id = r.college_id
             WHERE r.project_id = ?
             ORDER BY r.event_id ASC, r.id ASC`,
            projectId
          )
        ]);
        sendJson(res, 200, {
          events,
          rounds,
          roundScores,
          fields: fieldRows.map(parseFieldRow),
          registrations: rawRegs.map(hydrateRegistration)
        });
        return;
      }

      const exportMatch = /^\/api\/events\/(\d+)\/export$/.exec(pathname);
      if (exportMatch && method === 'GET') {
        const eventId = Number(exportMatch[1]);
        const event = await db.get(
          `SELECT e.*, p.name AS project_name
           FROM events e
           JOIN projects p ON p.id = e.project_id
           WHERE e.id = ?`,
          eventId
        );
        if (!event) {
          sendError(res, 404, 'Event not found');
          return;
        }
        const rows = await db.all(
          `SELECT r.*, c.name AS college_name, c.short_code AS college_code
           FROM registrations r
           LEFT JOIN colleges c ON c.id = r.college_id
           WHERE r.event_id = ?
           ORDER BY
             CASE WHEN r.prelim_score IS NULL THEN 1 ELSE 0 END ASC,
             r.prelim_score DESC,
             r.tie_breaker_score DESC,
             r.id ASC`,
          eventId
        );

        const header = [
          'Project',
          'Rank',
          'Lot Number',
          'College / Department',
          'Participant / Team Lead',
          'Team Members',
          'Department',
          'Phone',
          'Check-In',
          'Prelim Score',
          'Tie-Breaker',
          'Qualification Status',
          'Remarks'
        ];
        const lines = [header.join(',')];
        rows.forEach((row, index) => {
          lines.push([
            event.project_name,
            row.prelim_score !== null ? index + 1 : '',
            row.lot_number,
            row.college_name || '',
            row.participant_name,
            row.team_members,
            row.department,
            row.phone,
            row.checkin_status,
            row.prelim_score === null ? '' : row.prelim_score,
            row.tie_breaker_score,
            row.qualification_status,
            row.remarks
          ].map(csvEscape).join(','));
        });

        const csvContent = '\uFEFF' + lines.join('\r\n');
        const safeProj = event.project_name.replace(/[^A-Z0-9_-]/gi, '_').slice(0, 24);
        const safeCode = event.code.replace(/[^A-Z0-9_-]/gi, '_');
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const exportFilename = `${safeProj}_${safeCode}_prelims_${stamp}.csv`;
        const exportFilePath = path.join(exportsDir, exportFilename);
        fs.mkdirSync(exportsDir, { recursive: true });
        fs.writeFileSync(exportFilePath, csvContent, 'utf8');

        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${exportFilename}"`,
          'X-Export-Path': exportFilePath
        });
        res.end(csvContent);
        return;
      }

      const exportRegsMatch = /^\/api\/projects\/(\d+)\/export-registrations$/.exec(pathname);
      if (exportRegsMatch && method === 'GET') {
        const projectId = Number(exportRegsMatch[1]);
        const project = await db.get('SELECT * FROM projects WHERE id = ?', projectId);
        if (!project) {
          sendError(res, 404, 'Project not found');
          return;
        }
        const fields = await db.all(
          'SELECT * FROM registration_fields WHERE project_id = ? ORDER BY sort_order ASC, id ASC',
          projectId
        );
        const rawRows = await db.all(
          `SELECT r.*, e.name AS event_name, e.code AS event_code, c.name AS college_name
           FROM registrations r
           LEFT JOIN events e ON e.id = r.event_id
           LEFT JOIN colleges c ON c.id = r.college_id
           WHERE r.project_id = ?
           ORDER BY r.id ASC`,
          projectId
        );
        const rows = rawRows.map(hydrateRegistration);

        const header = [
          'Lot Number',
          'Event',
          ...fields.map((f) => f.label),
          'Participant / Name',
          'Team Members',
          'College / Dept',
          'Phone',
          'Email',
          'Attendance'
        ];
        const lines = [header.map(csvEscape).join(',')];
        for (const r of rows) {
          lines.push([
            r.lot_number,
            r.event_code ? `${r.event_code} - ${r.event_name}` : '',
            ...fields.map((f) => r.custom_answers[String(f.id)] ?? ''),
            r.participant_name,
            r.team_members || '',
            r.college_name || '',
            r.phone,
            r.email,
            r.checkin_status
          ].map(csvEscape).join(','));
        }
        const csvContent = '\uFEFF' + lines.join('\r\n');
        const safeProj = project.name.replace(/[^A-Z0-9_-]/gi, '_').slice(0, 24);
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const exportFilename = `${safeProj}_registrations_${stamp}.csv`;
        const exportFilePath = path.join(exportsDir, exportFilename);
        fs.mkdirSync(exportsDir, { recursive: true });
        fs.writeFileSync(exportFilePath, csvContent, 'utf8');

        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${exportFilename}"`,
          'X-Export-Path': exportFilePath
        });
        res.end(csvContent);
        return;
      }

      // Colleges (Project-scoped)
      if (method === 'GET' && pathname === '/api/colleges') {
        const projectId = requireProjectId(parsedUrl);
        if (!projectId) {
          sendError(res, 400, 'projectId is required');
          return;
        }
        const colleges = await db.all(
          `SELECT c.*,
             (SELECT COUNT(*) FROM registrations r WHERE r.college_id = c.id) AS registration_count
           FROM colleges c
           WHERE c.project_id = ?
           ORDER BY c.name ASC`,
          projectId
        );
        sendJson(res, 200, { colleges });
        return;
      }

      if (method === 'POST' && pathname === '/api/colleges') {
        const body = await readJsonBody(req);
        const projectId = requireProjectId(parsedUrl, body);
        const name = String(body.name || '').trim();
        const shortCode = String(body.short_code || '').trim().toUpperCase();
        if (!projectId || !name || !shortCode) {
          sendError(res, 400, 'project_id, College/Department name, and short code are required');
          return;
        }
        const created = await withUndoCheckpoint(db, projectId, `Add ${shortCode}`, async () => {
          const info = await db.run(
            `INSERT INTO colleges (project_id, name, short_code, college_type, coordinator_name, coordinator_phone, city)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            projectId,
            name,
            shortCode,
            body.college_type === 'INTRA_DEPARTMENT' ? 'INTRA_DEPARTMENT' : 'INTER_COLLEGE',
            String(body.coordinator_name || '').trim(),
            String(body.coordinator_phone || '').trim(),
            String(body.city || '').trim()
          );
          return db.get('SELECT * FROM colleges WHERE id = ?', info.lastInsertRowid);
        });
        sendJson(res, 201, { college: created });
        return;
      }

      const collegeMatch = /^\/api\/colleges\/(\d+)$/.exec(pathname);
      if (collegeMatch && method === 'DELETE') {
        const collegeId = Number(collegeMatch[1]);
        const colRow = await db.get('SELECT * FROM colleges WHERE id = ?', collegeId);
        if (colRow) {
          await withUndoCheckpoint(db, colRow.project_id, `Delete ${colRow.short_code}`, async () => {
            await db.run('DELETE FROM colleges WHERE id = ?', collegeId);
          });
        }
        sendJson(res, 200, { deleted: true });
        return;
      }

      // Registrations (Project-scoped)
      if (method === 'GET' && pathname === '/api/registrations') {
        const projectId = requireProjectId(parsedUrl);
        const eventId = parsedUrl.searchParams.get('eventId');
        const collegeId = parsedUrl.searchParams.get('collegeId');
        const search = parsedUrl.searchParams.get('search');

        const conditions = [];
        const params = [];
        if (projectId) {
          conditions.push('r.project_id = ?');
          params.push(projectId);
        }
        if (eventId) {
          conditions.push('r.event_id = ?');
          params.push(Number(eventId));
        }
        if (collegeId) {
          conditions.push('r.college_id = ?');
          params.push(Number(collegeId));
        }
        if (search) {
          conditions.push('(r.reg_number LIKE ? OR r.lot_number LIKE ? OR r.lot_name LIKE ? OR r.participant_name LIKE ? OR r.team_members LIKE ? OR COALESCE(c.name, \'\') LIKE ? OR r.custom_answers_json LIKE ?)');
          const like = `%${search.trim()}%`;
          params.push(like, like, like, like, like, like, like);
        }

        const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
        const rawRegs = await db.all(
          `SELECT r.*, e.name AS event_name, e.code AS event_code, e.max_score, e.qualifiers_limit, e.prelim_mode,
                  c.name AS college_name, c.short_code AS college_code, c.college_type
           FROM registrations r
           LEFT JOIN events e ON e.id = r.event_id
           LEFT JOIN colleges c ON c.id = r.college_id
           ${whereClause}
           ORDER BY
             r.event_id ASC,
             CASE WHEN r.prelim_score IS NULL THEN 1 ELSE 0 END ASC,
             r.prelim_score DESC,
             r.tie_breaker_score DESC,
             r.id ASC`,
          ...params
        );
        sendJson(res, 200, { registrations: rawRegs.map(hydrateRegistration) });
        return;
      }

      if (method === 'POST' && pathname === '/api/registrations') {
        const body = await readJsonBody(req);
        const eventId = body.event_id ? Number(body.event_id) : null;
        const collegeId = body.college_id ? Number(body.college_id) : null;
        let projectId = requireProjectId(parsedUrl, body);
        let event = null;
        if (eventId) {
          event = await db.get('SELECT * FROM events WHERE id = ?', eventId);
          if (!event) {
            sendError(res, 404, 'Event not found');
            return;
          }
          projectId = event.project_id;
        }
        if (!projectId) {
          sendError(res, 400, 'project_id or event_id is required');
          return;
        }
        if (collegeId) {
          const college = await db.get('SELECT * FROM colleges WHERE id = ?', collegeId);
          if (!college || college.project_id !== projectId) {
            sendError(res, 400, 'College/Department does not belong to this project');
            return;
          }
        }
        const participantName = String(body.participant_name || '').trim() || 'Participant';
        const regNumber =
          String(body.reg_number || '').trim().toUpperCase() ||
          (await generateRegistrationNumber(db, projectId));
        const lotNumber =
          String(body.lot_number || '').trim().toUpperCase() ||
          (await generateLotNumber(db, projectId, eventId, event ? event.code : 'LOT'));
        const lotName = String(body.lot_name || '').trim();
        const paymentMethod = ['CASH', 'GPAY'].includes(String(body.payment_method || '').toUpperCase())
          ? String(body.payment_method).toUpperCase()
          : '';
        const initCheckin = ['REGISTERED', 'CHECKED_IN', 'CHECKED_OUT', 'ABSENT'].includes(body.checkin_status)
          ? body.checkin_status
          : 'REGISTERED';

        const created = await withUndoCheckpoint(db, projectId, `Register ${regNumber}`, async () => {
          const info = await db.run(
            `INSERT INTO registrations (
               project_id, reg_number, lot_number, lot_name, event_id, college_id, participant_name,
               team_members, department, phone, email, custom_answers_json, payment_method, checkin_status
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            projectId,
            regNumber,
            lotNumber,
            lotName,
            eventId,
            collegeId,
            participantName,
            String(body.team_members || participantName).trim(),
            String(body.department || '').trim(),
            String(body.phone || '').trim(),
            String(body.email || '').trim(),
            JSON.stringify(body.custom_answers && typeof body.custom_answers === 'object' ? body.custom_answers : {}),
            paymentMethod,
            initCheckin
          );
          const row = await db.get(
            `SELECT r.*, e.name AS event_name, e.code AS event_code, c.name AS college_name, c.short_code AS college_code
             FROM registrations r
             LEFT JOIN events e ON e.id = r.event_id
             LEFT JOIN colleges c ON c.id = r.college_id
             WHERE r.id = ?`,
            info.lastInsertRowid
          );
          return hydrateRegistration(row);
        });
        sendJson(res, 201, { registration: created });
        return;
      }

      const regMatch = /^\/api\/registrations\/(\d+)$/.exec(pathname);
      if (regMatch) {
        const regId = Number(regMatch[1]);
        const existing = await db.get('SELECT * FROM registrations WHERE id = ?', regId);
        if (!existing) {
          sendError(res, 404, 'Registration not found');
          return;
        }
        if (method === 'PATCH' || method === 'PUT') {
          const body = await readJsonBody(req);
          if (
            currentAdmin &&
            currentAdmin.role === 'REG_ADMIN' &&
            (body.prelim_score !== undefined ||
              body.tie_breaker_score !== undefined ||
              body.qualification_status !== undefined ||
              body.manual_override !== undefined ||
              body.prize_position !== undefined ||
              body.prize_note !== undefined)
          ) {
            sendError(res, 403, 'Only the Owner can edit preliminary scores, finalist qualification, or prize winners');
            return;
          }
          const nextCheckin = ['REGISTERED', 'CHECKED_IN', 'CHECKED_OUT', 'ABSENT'].includes(body.checkin_status)
            ? body.checkin_status
            : existing.checkin_status;
          const nextScore = body.prelim_score === '' || body.prelim_score === null
            ? null
            : (body.prelim_score !== undefined ? Number(body.prelim_score) : existing.prelim_score);
          const nextTie = body.tie_breaker_score !== undefined ? Number(body.tie_breaker_score || 0) : existing.tie_breaker_score;
          const nextRemarks = body.remarks !== undefined ? String(body.remarks) : existing.remarks;
          let nextQual = existing.qualification_status;
          let nextOverride = existing.manual_override;
          if (['PENDING', 'QUALIFIED', 'NOT_QUALIFIED'].includes(body.qualification_status)) {
            nextQual = body.qualification_status;
            nextOverride = body.manual_override !== undefined ? (body.manual_override ? 1 : 0) : 1;
          }
          const nextPrize = body.prize_position !== undefined
            ? (['1ST', '2ND', '3RD', 'CONSOLATION'].includes(String(body.prize_position).toUpperCase())
                ? String(body.prize_position).toUpperCase()
                : '')
            : (existing.prize_position || '');
          const nextPrizeNote = body.prize_note !== undefined ? String(body.prize_note).trim() : (existing.prize_note || '');

          let nextCustomJson = existing.custom_answers_json || '{}';
          let syncedSummary = null;
          if (body.custom_answers && typeof body.custom_answers === 'object') {
            nextCustomJson = JSON.stringify(body.custom_answers);
            const customFields = (
              await db.all('SELECT * FROM registration_fields WHERE project_id = ? ORDER BY sort_order ASC, id ASC', existing.project_id)
            ).map(parseFieldRow);
            if (customFields.length > 0) {
              syncedSummary = extractSummaryFromAnswers(customFields, body.custom_answers);
            }
          }

          const nextLot = body.lot_number !== undefined
            ? String(body.lot_number).trim().toUpperCase()
            : existing.lot_number;
          const nextLotName = body.lot_name !== undefined
            ? String(body.lot_name).trim()
            : (existing.lot_name || '');
          const nextPayment = body.payment_method !== undefined
            ? (['CASH', 'GPAY'].includes(String(body.payment_method).toUpperCase())
                ? String(body.payment_method).toUpperCase()
                : '')
            : (existing.payment_method || '');

          const nowIso = new Date().toISOString();
          const computeTimestamps = (row, status) => ({
            checkedInAt: status === 'CHECKED_IN'
              ? (row.checked_in_at || nowIso)
              : (status === 'REGISTERED' ? null : (row.checked_in_at || null)),
            checkedOutAt: status === 'CHECKED_OUT'
              ? nowIso
              : (status === 'REGISTERED' || status === 'CHECKED_IN' ? null : (row.checked_out_at || null))
          });

          let nextCollegeId = existing.college_id;
          if (syncedSummary && syncedSummary.collegeName) {
            const existingCol = await db.get(
              'SELECT id FROM colleges WHERE project_id = ? AND LOWER(name) = LOWER(?)',
              existing.project_id,
              syncedSummary.collegeName
            );
            if (existingCol) {
              nextCollegeId = existingCol.id;
            } else {
              const autoCode = syncedSummary.collegeName
                .split(/\s+/)
                .map((w) => w[0] || '')
                .join('')
                .toUpperCase()
                .replace(/[^A-Z0-9]/g, '')
                .slice(0, 6) || 'COL';
              const colInfo = await db.run(
                `INSERT INTO colleges (project_id, name, short_code, college_type, city)
                 VALUES (?, ?, ?, 'INTER_COLLEGE', '')`,
                existing.project_id,
                syncedSummary.collegeName,
                autoCode
              );
              nextCollegeId = Number(colInfo.lastInsertRowid);
            }
          }

          const labelRef = existing.reg_number || nextLot || existing.lot_number;
          const updated = await withUndoCheckpoint(db, existing.project_id, `Update ${labelRef}`, async () => {
            if (Array.isArray(body.group_updates) && body.group_updates.length > 0) {
              for (const item of body.group_updates) {
                const targetId = Number(item?.id);
                if (!Number.isInteger(targetId) || targetId <= 0) continue;
                const rowExisting = await db.get(
                  'SELECT * FROM registrations WHERE id = ? AND project_id = ?',
                  targetId,
                  existing.project_id
                );
                if (!rowExisting) continue;

                const rowMembersRaw = item.team_members !== undefined
                  ? String(item.team_members).trim()
                  : rowExisting.team_members;
                const firstMember = rowMembersRaw
                  ? rowMembersRaw.split(',').map((s) => s.trim()).filter(Boolean)[0] || ''
                  : '';
                const rowParticipant = item.participant_name !== undefined && String(item.participant_name).trim()
                  ? String(item.participant_name).trim()
                  : (firstMember || (syncedSummary && syncedSummary.participantName) || rowExisting.participant_name);
                const rowCheckin = ['REGISTERED', 'CHECKED_IN', 'CHECKED_OUT', 'ABSENT'].includes(item.checkin_status)
                  ? item.checkin_status
                  : rowExisting.checkin_status;
                const rowRemarks = item.remarks !== undefined ? String(item.remarks) : rowExisting.remarks;
                const ts = computeTimestamps(rowExisting, rowCheckin);

                let rowCustomJson = nextCustomJson;
                if (body.custom_answers && typeof body.custom_answers === 'object') {
                  let existingParsed = {};
                  try {
                    existingParsed = JSON.parse(rowExisting.custom_answers_json || '{}');
                  } catch {
                    existingParsed = {};
                  }
                  const mergedAnswers = { ...existingParsed, ...body.custom_answers };
                  rowCustomJson = JSON.stringify(mergedAnswers);
                }

                await db.run(
                  `UPDATE registrations
                   SET lot_number = ?, lot_name = ?, payment_method = ?, college_id = ?, checkin_status = ?,
                       checked_in_at = ?, checked_out_at = ?, remarks = ?,
                       participant_name = ?, team_members = ?, department = ?, phone = ?, email = ?, custom_answers_json = ?
                   WHERE id = ?`,
                  nextLot,
                  nextLotName,
                  nextPayment,
                  nextCollegeId,
                  rowCheckin,
                  ts.checkedInAt,
                  ts.checkedOutAt,
                  rowRemarks,
                  rowParticipant,
                  rowMembersRaw,
                  syncedSummary && syncedSummary.department ? syncedSummary.department : rowExisting.department,
                  syncedSummary && syncedSummary.phone ? syncedSummary.phone : rowExisting.phone,
                  syncedSummary && syncedSummary.email ? syncedSummary.email : rowExisting.email,
                  rowCustomJson,
                  targetId
                );
              }
            } else if (body.sync_group || body.scope === 'group') {
              let groupRows = [existing];
              if (existing.submission_id) {
                groupRows = await db.all(
                  'SELECT * FROM registrations WHERE project_id = ? AND submission_id = ?',
                  existing.project_id,
                  existing.submission_id
                );
              } else if (existing.reg_number) {
                groupRows = await db.all(
                  'SELECT * FROM registrations WHERE project_id = ? AND reg_number = ?',
                  existing.project_id,
                  existing.reg_number
                );
              }
              for (const rowExisting of groupRows) {
                const ts = computeTimestamps(rowExisting, nextCheckin);
                await db.run(
                  `UPDATE registrations
                   SET lot_number = ?, lot_name = ?, payment_method = ?, checkin_status = ?,
                       checked_in_at = ?, checked_out_at = ?, remarks = ?
                   WHERE id = ?`,
                  nextLot,
                  nextLotName,
                  nextPayment,
                  nextCheckin,
                  ts.checkedInAt,
                  ts.checkedOutAt,
                  body.remarks !== undefined ? nextRemarks : rowExisting.remarks,
                  rowExisting.id
                );
              }
            } else {
              const ts = computeTimestamps(existing, nextCheckin);
              await db.run(
                `UPDATE registrations
                 SET lot_number = ?, lot_name = ?, payment_method = ?, college_id = ?, checkin_status = ?,
                     checked_in_at = ?, checked_out_at = ?, prelim_score = ?, tie_breaker_score = ?, remarks = ?,
                     qualification_status = ?, manual_override = ?, prize_position = ?, prize_note = ?,
                     participant_name = ?, team_members = ?, department = ?, phone = ?, email = ?, custom_answers_json = ?
                 WHERE id = ?`,
                nextLot,
                nextLotName,
                nextPayment,
                nextCollegeId,
                nextCheckin,
                ts.checkedInAt,
                ts.checkedOutAt,
                nextScore,
                nextTie,
                nextRemarks,
                nextQual,
                nextOverride,
                nextPrize,
                nextPrizeNote,
                body.participant_name !== undefined
                  ? String(body.participant_name).trim()
                  : (syncedSummary ? syncedSummary.participantName : existing.participant_name),
                body.team_members !== undefined
                  ? String(body.team_members).trim()
                  : (syncedSummary && syncedSummary.teamMembers ? syncedSummary.teamMembers : existing.team_members),
                body.department !== undefined
                  ? String(body.department).trim()
                  : (syncedSummary && syncedSummary.department ? syncedSummary.department : existing.department),
                body.phone !== undefined
                  ? String(body.phone).trim()
                  : (syncedSummary && syncedSummary.phone ? syncedSummary.phone : existing.phone),
                body.email !== undefined
                  ? String(body.email).trim()
                  : (syncedSummary && syncedSummary.email ? syncedSummary.email : existing.email),
                nextCustomJson,
                regId
              );
            }

            if (body.checkin_status !== undefined) {
              let attendanceGroup = [existing];
              if (existing.submission_id) {
                attendanceGroup = await db.all(
                  'SELECT * FROM registrations WHERE project_id = ? AND submission_id = ?',
                  existing.project_id,
                  existing.submission_id
                );
              } else if (existing.reg_number) {
                attendanceGroup = await db.all(
                  'SELECT * FROM registrations WHERE project_id = ? AND reg_number = ?',
                  existing.project_id,
                  existing.reg_number
                );
              }
              const attendanceStatus = nextCheckin === 'CHECKED_IN'
                ? 'PRESENT'
                : (nextCheckin === 'ABSENT' ? 'ABSENT' : 'REGISTERED');
              for (const groupRegistration of attendanceGroup) {
                const timestamps = computeTimestamps(groupRegistration, nextCheckin);
                await db.run(
                  `UPDATE registrations
                   SET checkin_status = ?, checked_in_at = ?, checked_out_at = ?
                   WHERE id = ?`,
                  nextCheckin,
                  timestamps.checkedInAt,
                  timestamps.checkedOutAt,
                  groupRegistration.id
                );
                if (groupRegistration.event_id) {
                  await db.run(
                    `INSERT INTO event_attendance (project_id, event_id, registration_id, status, updated_by, updated_at)
                     VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                     ON CONFLICT(event_id, registration_id) DO UPDATE SET
                       status = excluded.status,
                       updated_by = excluded.updated_by,
                       updated_at = CURRENT_TIMESTAMP`,
                    groupRegistration.project_id,
                    groupRegistration.event_id,
                    groupRegistration.id,
                    attendanceStatus,
                    currentAdmin?.username || 'Registration Committee'
                  );
                }
              }
            }

            const row = await db.get(
              `SELECT r.*, e.name AS event_name, e.code AS event_code, e.max_score, e.qualifiers_limit,
                      c.name AS college_name, c.short_code AS college_code
               FROM registrations r
               LEFT JOIN events e ON e.id = r.event_id
               LEFT JOIN colleges c ON c.id = r.college_id
               WHERE r.id = ?`,
              regId
            );
            return hydrateRegistration(row);
          });
          sendJson(res, 200, { registration: updated });
          return;
        }
        if (method === 'DELETE') {
          const scope = parsedUrl.searchParams.get('scope');
          const idsParam = String(parsedUrl.searchParams.get('ids') || '')
            .split(',')
            .map((v) => Number(v.trim()))
            .filter((n) => Number.isInteger(n) && n > 0);

          await withUndoCheckpoint(db, existing.project_id, `Delete ${existing.lot_number}`, async () => {
            if (scope === 'group' && existing.submission_id) {
              await db.run(
                'DELETE FROM registrations WHERE project_id = ? AND submission_id = ?',
                existing.project_id,
                existing.submission_id
              );
            } else if (idsParam.length > 1) {
              const placeholders = idsParam.map(() => '?').join(',');
              await db.run(
                `DELETE FROM registrations WHERE project_id = ? AND id IN (${placeholders})`,
                existing.project_id,
                ...idsParam
              );
            } else {
              await db.run('DELETE FROM registrations WHERE id = ?', regId);
            }
          });
          sendJson(res, 200, { deleted: true });
          return;
        }
      }

      const getRoundAvailabilityError = (round) => {
        const st = round.status || 'NOT_STARTED';
        if (st === 'NOT_STARTED') {
          return `${round.name} has not started yet. Please wait for the coordinator to press Start.`;
        }
        if (st === 'STOPPED') {
          return `${round.name} has been stopped. Submissions are closed.`;
        }
        return '';
      };

      const serveOnlineRoundSession = async (round, reg) => {
        if (!(await isRegistrationAdvanced(round, reg.id))) {
          sendError(res, 403, 'You were not selected to advance from the previous round');
          return;
        }
        const existingSubmission = await db.get(
          'SELECT * FROM round_scores WHERE round_id = ? AND registration_id = ? AND submitted_at IS NOT NULL',
          round.id,
          reg.id
        );

        const availErr = getRoundAvailabilityError(round);
        if (availErr && !existingSubmission) {
          sendError(res, 403, availErr);
          return;
        }

        let rawQuestions = await db.all(
          `SELECT *
           FROM quiz_questions
           WHERE event_id = ? AND round_id = ? AND COALESCE(question_type, 'MCQ') = 'MCQ'
           ORDER BY id ASC`,
          round.event_id,
          round.id
        );
        if (round.shuffle_questions) {
          rawQuestions = shuffleArray(rawQuestions);
        }
        const questions = rawQuestions.map((q) => buildQuizQuestionView(q, Boolean(round.shuffle_options)));

        sendJson(res, 200, {
          round: {
            id: round.id,
            name: round.name,
            status: round.status || 'NOT_STARTED',
            event_id: round.event_id,
            duration_minutes: round.duration_minutes,
            shuffle_questions: Boolean(round.shuffle_questions),
            shuffle_options: Boolean(round.shuffle_options)
          },
          registration: {
            ...reg,
            event_name: round.event_name,
            event_code: round.event_code,
            project_name: round.project_name,
            quiz_duration_minutes: round.duration_minutes,
            rules: round.event_rules || ''
          },
          questions,
          alreadySubmitted: Boolean(existingSubmission),
          submission: existingSubmission ? { submitted_at: existingSubmission.submitted_at } : null
        });
      };

      const findRunningOnlineRoundForEvent = async (eventId) => db.get(
        `SELECT rnd.*, e.name AS event_name, e.code AS event_code, e.rules AS event_rules, p.name AS project_name
         FROM event_rounds rnd
         JOIN events e ON e.id = rnd.event_id
         JOIN projects p ON p.id = rnd.project_id
         WHERE rnd.event_id = ? AND rnd.mode = 'ONLINE' AND rnd.status = 'RUNNING'
         ORDER BY rnd.sort_order ASC, rnd.id ASC`,
        eventId
      );

      // Public Quiz Info (Event Title & Active Started Round status for /quiz.html)
      if (method === 'GET' && pathname === '/api/quiz/info') {
        const projectId = requireProjectId(parsedUrl);
        const eventId = Number(parsedUrl.searchParams.get('eventId') || 0);
        if (eventId > 0) {
          const ev = await db.get(
            `SELECT e.id, e.project_id, e.code, e.name, p.name AS project_name, p.project_type, p.organiser_name
             FROM events e
             JOIN projects p ON p.id = e.project_id
             WHERE e.id = ?`,
            eventId
          );
          if (!ev || (projectId && Number(ev.project_id) !== projectId)) {
            sendError(res, 404, 'Event not found');
            return;
          }
          const running = await findRunningOnlineRoundForEvent(eventId);
          const onlineCountRow = await db.get(
            "SELECT COUNT(*) AS count FROM event_rounds WHERE event_id = ? AND mode = 'ONLINE'",
            eventId
          );
          sendJson(res, 200, {
            project: { id: ev.project_id, name: ev.project_name, project_type: ev.project_type, organiser_name: ev.organiser_name },
            event: { id: ev.id, code: ev.code, name: ev.name },
            activeRound: running ? { id: running.id, name: running.name, duration_minutes: running.duration_minutes } : null,
            hasOnlineRounds: Number(onlineCountRow?.count || 0) > 0
          });
          return;
        }
        if (projectId) {
          const project = await db.get('SELECT id, name, project_type, organiser_name FROM projects WHERE id = ?', projectId);
          if (!project) {
            sendError(res, 404, 'Event project not found');
            return;
          }
          sendJson(res, 200, { project, event: null, activeRound: null, hasOnlineRounds: false });
          return;
        }
        sendJson(res, 200, { project: null, event: null, activeRound: null, hasOnlineRounds: false });
        return;
      }

      // Online Preliminary Quiz Portal API (supports ?roundId=..., ?eventId=..., or active RUNNING Online Round)
      if (method === 'GET' && pathname === '/api/quiz/session') {
        const lot = String(parsedUrl.searchParams.get('lot') || '').trim().toUpperCase();
        const projectId = requireProjectId(parsedUrl);
        const eventId = Number(parsedUrl.searchParams.get('eventId') || 0);
        const roundId = Number(parsedUrl.searchParams.get('roundId') || 0);
        if (!lot) {
          sendError(res, 400, 'Lot/Chest number is required');
          return;
        }

        if (roundId > 0) {
          const round = await db.get(
            `SELECT rnd.*, e.name AS event_name, e.code AS event_code, e.rules AS event_rules, p.name AS project_name
             FROM event_rounds rnd
             JOIN events e ON e.id = rnd.event_id
             JOIN projects p ON p.id = rnd.project_id
             WHERE rnd.id = ?`,
            roundId
          );
          if (!round) {
            sendError(res, 404, 'Round not found');
            return;
          }
          if (round.mode !== 'ONLINE') {
            sendError(res, 400, `${round.name} is configured for Paper mode, not Online Quiz`);
            return;
          }
          const reg = await db.get(
            `SELECT * FROM registrations
             WHERE project_id = ? AND (UPPER(lot_number) = ? OR UPPER(COALESCE(reg_number, '')) = ?) AND (event_id IS NULL OR event_id = ?)
             ORDER BY CASE WHEN event_id = ? THEN 0 ELSE 1 END, id ASC
             LIMIT 1`,
            round.project_id,
            lot,
            lot,
            round.event_id,
            round.event_id
          );
          if (!reg) {
            sendError(res, 404, 'Participant registration not found');
            return;
          }
          await serveOnlineRoundSession(round, reg);
          return;
        }

        if (eventId > 0) {
          const ev = await db.get(
            `SELECT e.*, p.name AS project_name
             FROM events e
             JOIN projects p ON p.id = e.project_id
             WHERE e.id = ?`,
            eventId
          );
          if (!ev || (projectId && Number(ev.project_id) !== projectId)) {
            sendError(res, 404, 'Event not found');
            return;
          }
          const reg = await db.get(
            `SELECT r.*, COALESCE(c.name, '') AS college_name, ? AS event_name, ? AS event_code,
                    ? AS prelim_mode, ? AS quiz_duration_minutes, ? AS max_score, ? AS rules, ? AS project_name
             FROM registrations r
             LEFT JOIN colleges c ON c.id = r.college_id
             WHERE r.project_id = ? AND (UPPER(r.lot_number) = ? OR UPPER(COALESCE(r.reg_number, '')) = ?) AND (r.event_id = ? OR r.event_id IS NULL)
             ORDER BY CASE WHEN r.event_id = ? THEN 0 ELSE 1 END, r.id ASC
             LIMIT 1`,
            ev.name, ev.code, ev.prelim_mode, ev.quiz_duration_minutes, ev.max_score, ev.rules, ev.project_name,
            ev.project_id, lot, lot, eventId, eventId
          );
          if (!reg) {
            sendError(res, 404, `No participant found with Lot / Registration Number "${lot}" for ${ev.name}`);
            return;
          }
          const running = await findRunningOnlineRoundForEvent(eventId);
          if (running) {
            await serveOnlineRoundSession(running, reg);
            return;
          }
          const onlineCountRow = await db.get(
            "SELECT COUNT(*) AS count FROM event_rounds WHERE event_id = ? AND mode = 'ONLINE'",
            eventId
          );
          if (Number(onlineCountRow?.count || 0) > 0) {
            sendError(res, 403, `${ev.name}: no online round is currently running. Please wait for the coordinator to press Start.`);
            return;
          }
          if (ev.prelim_mode !== 'ONLINE_QUIZ') {
            sendError(res, 400, `${ev.name} does not have an active online quiz round`);
            return;
          }
          const existingSubmission = await db.get('SELECT * FROM quiz_submissions WHERE registration_id = ?', reg.id);
          const rawQuestions = await db.all(
            `SELECT * FROM quiz_questions
             WHERE event_id = ? AND COALESCE(question_type, 'MCQ') = 'MCQ'
             ORDER BY id ASC`,
            eventId
          );
          const questions = rawQuestions.map((q) => buildQuizQuestionView(q, false));
          sendJson(res, 200, {
            round: null,
            registration: reg,
            questions,
            alreadySubmitted: Boolean(existingSubmission),
            submission: existingSubmission ? { submitted_at: existingSubmission.submitted_at } : null
          });
          return;
        }

        const query = projectId
          ? `SELECT r.*, e.name AS event_name, e.code AS event_code, e.prelim_mode, e.quiz_duration_minutes,
                    e.max_score, e.rules, COALESCE(c.name, '') AS college_name, p.name AS project_name
             FROM registrations r
             LEFT JOIN events e ON e.id = r.event_id
             LEFT JOIN colleges c ON c.id = r.college_id
             JOIN projects p ON p.id = r.project_id
             WHERE r.project_id = ? AND (UPPER(r.lot_number) = ? OR UPPER(COALESCE(r.reg_number, '')) = ?)
             ORDER BY CASE WHEN UPPER(r.lot_number) = ? THEN 0 ELSE 1 END, r.id ASC`
          : `SELECT r.*, e.name AS event_name, e.code AS event_code, e.prelim_mode, e.quiz_duration_minutes,
                    e.max_score, e.rules, COALESCE(c.name, '') AS college_name, p.name AS project_name
             FROM registrations r
             LEFT JOIN events e ON e.id = r.event_id
             LEFT JOIN colleges c ON c.id = r.college_id
             JOIN projects p ON p.id = r.project_id
             WHERE UPPER(r.lot_number) = ? OR UPPER(COALESCE(r.reg_number, '')) = ?
             ORDER BY CASE WHEN UPPER(r.lot_number) = ? THEN 0 ELSE 1 END, r.id ASC`;
        const matches = projectId
          ? await db.all(query, projectId, lot, lot, lot)
          : await db.all(query, lot, lot, lot);

        if (matches.length === 0) {
          sendError(res, 404, `No participant found with Lot Number "${lot}"`);
          return;
        }
        const uniqueProjectCount = new Set(matches.map((m) => m.project_id)).size;
        if (uniqueProjectCount > 1) {
          sendError(res, 400, 'Multiple projects have this Lot Number. Open the Quiz Portal from your active project.');
          return;
        }
        let registration = matches[0];
        if (matches.length > 1) {
          for (const candidate of matches) {
            if (candidate.event_id) {
              const activeRnd = await findRunningOnlineRoundForEvent(candidate.event_id);
              if (activeRnd) {
                registration = candidate;
                break;
              }
            }
          }
        }

        const runningRounds = registration.event_id
          ? await db.all(
              `SELECT rnd.*, e.name AS event_name, e.code AS event_code, e.rules AS event_rules, p.name AS project_name
               FROM event_rounds rnd
               JOIN events e ON e.id = rnd.event_id
               JOIN projects p ON p.id = rnd.project_id
               WHERE rnd.event_id = ? AND rnd.mode = 'ONLINE' AND rnd.status = 'RUNNING'
               ORDER BY rnd.sort_order ASC, rnd.id ASC`,
              registration.event_id
            )
          : await db.all(
              `SELECT rnd.*, e.name AS event_name, e.code AS event_code, e.rules AS event_rules, p.name AS project_name
               FROM event_rounds rnd
               JOIN events e ON e.id = rnd.event_id
               JOIN projects p ON p.id = rnd.project_id
               WHERE rnd.project_id = ? AND rnd.mode = 'ONLINE' AND rnd.status = 'RUNNING'
               ORDER BY rnd.sort_order ASC, rnd.id ASC`,
              registration.project_id
            );

        if (runningRounds.length === 1) {
          await serveOnlineRoundSession(runningRounds[0], registration);
          return;
        }
        if (runningRounds.length > 1) {
          sendError(res, 400, 'Multiple events have an online round running right now. Open your event-specific Quiz Link.');
          return;
        }

        const onlineRoundCountRow = registration.event_id
          ? await db.get("SELECT COUNT(*) AS count FROM event_rounds WHERE event_id = ? AND mode = 'ONLINE'", registration.event_id)
          : await db.get("SELECT COUNT(*) AS count FROM event_rounds WHERE project_id = ? AND mode = 'ONLINE'", registration.project_id);
        if (Number(onlineRoundCountRow?.count || 0) > 0) {
          sendError(res, 403, 'No online round is currently running. Please wait for the coordinator to press Start.');
          return;
        }

        if (!registration.event_id || registration.prelim_mode !== 'ONLINE_QUIZ') {
          sendError(res, 400, `${registration.event_name || 'This event'} does not have an active online quiz round`);
          return;
        }
        const existingSubmission = await db.get('SELECT * FROM quiz_submissions WHERE registration_id = ?', registration.id);
        const rawQuestions = await db.all(
          `SELECT *
           FROM quiz_questions
           WHERE event_id = ? AND COALESCE(question_type, 'MCQ') = 'MCQ'
           ORDER BY id ASC`,
          registration.event_id
        );
        const questions = rawQuestions.map((q) => buildQuizQuestionView(q, false));

        sendJson(res, 200, {
          round: null,
          registration,
          questions,
          alreadySubmitted: Boolean(existingSubmission),
          submission: existingSubmission ? { submitted_at: existingSubmission.submitted_at } : null
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/quiz/submit') {
        const body = await readJsonBody(req);
        const lot = String(body.lot_number || '').trim().toUpperCase();
        const projectId = requireProjectId(parsedUrl, body);
        const roundId = Number(body.round_id || 0);
        const answers = body.answers && typeof body.answers === 'object' ? body.answers : {};
        const timeTaken = Math.max(0, Number(body.time_taken_seconds || 0));

        if (roundId > 0) {
          const round = await db.get('SELECT * FROM event_rounds WHERE id = ?', roundId);
          if (!round || round.mode !== 'ONLINE') {
            sendError(res, 404, 'Online round not found');
            return;
          }
          const availErr = getRoundAvailabilityError(round);
          if (availErr) {
            sendError(res, 403, availErr);
            return;
          }
          const reg = await db.get(
            `SELECT * FROM registrations
             WHERE project_id = ? AND (UPPER(lot_number) = ? OR UPPER(COALESCE(reg_number, '')) = ?) AND (event_id IS NULL OR event_id = ?)
             ORDER BY CASE WHEN event_id = ? THEN 0 ELSE 1 END, id ASC
             LIMIT 1`,
            round.project_id,
            lot,
            lot,
            round.event_id,
            round.event_id
          );
          if (!reg) {
            sendError(res, 404, 'Participant registration not found');
            return;
          }
          if (!(await isRegistrationAdvanced(round, reg.id))) {
            sendError(res, 403, 'You were not selected to advance from the previous round');
            return;
          }
          const existingRoundSub = await db.get(
            'SELECT * FROM round_scores WHERE round_id = ? AND registration_id = ? AND submitted_at IS NOT NULL',
            roundId,
            reg.id
          );
          if (existingRoundSub) {
            sendError(res, 409, `${round.name} has already been submitted for this Lot / Registration Number`);
            return;
          }

          const questions = await db.all(
            `SELECT * FROM quiz_questions
             WHERE event_id = ? AND round_id = ? AND COALESCE(question_type, 'MCQ') = 'MCQ'
             ORDER BY id ASC`,
            round.event_id,
            roundId
          );
          let correctCount = 0;
          let totalScore = 0;
          for (const q of questions) {
            const chosen = String(answers[String(q.id)] || '').trim().toUpperCase();
            if (chosen && chosen === q.correct_option) {
              correctCount += 1;
              totalScore += Number(q.marks);
            }
          }

          await db.run(
            `INSERT INTO round_scores (
               project_id, event_id, round_id, registration_id, score, remarks,
               answers_json, correct_count, total_questions, time_taken_seconds,
               submitted_at, updated_by, updated_at
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, 'Online Quiz Portal', CURRENT_TIMESTAMP)
             ON CONFLICT(round_id, registration_id) DO UPDATE SET
               score = excluded.score,
               remarks = excluded.remarks,
               answers_json = excluded.answers_json,
               correct_count = excluded.correct_count,
               total_questions = excluded.total_questions,
               time_taken_seconds = excluded.time_taken_seconds,
               submitted_at = CURRENT_TIMESTAMP,
               updated_by = 'Online Quiz Portal',
               updated_at = CURRENT_TIMESTAMP`,
            round.project_id,
            round.event_id,
            roundId,
            reg.id,
            totalScore,
            `${round.name}: ${correctCount}/${questions.length} correct in ${timeTaken}s`,
            JSON.stringify(answers),
            correctCount,
            questions.length,
            timeTaken
          );

          await db.run(
            `INSERT OR IGNORE INTO event_attendance (project_id, event_id, registration_id, status, updated_by)
             VALUES (?, ?, ?, 'PRESENT', 'Online Quiz Portal')`,
            round.project_id,
            round.event_id,
            reg.id
          );

          sendJson(res, 200, {
            submitted: true,
            roundId,
            totalQuestions: questions.length,
            timeTakenSeconds: timeTaken
          });
          return;
        }

        const registration = projectId
          ? await db.get(
              `SELECT r.*, e.quiz_duration_minutes
               FROM registrations r
               JOIN events e ON e.id = r.event_id
               WHERE r.project_id = ? AND (UPPER(r.lot_number) = ? OR UPPER(COALESCE(r.reg_number, '')) = ?)`,
              projectId,
              lot,
              lot
            )
          : await db.get(
              `SELECT r.*, e.quiz_duration_minutes
               FROM registrations r
               JOIN events e ON e.id = r.event_id
               WHERE UPPER(r.lot_number) = ? OR UPPER(COALESCE(r.reg_number, '')) = ?`,
              lot,
              lot
            );

        if (!registration) {
          sendError(res, 404, 'Participant registration not found');
          return;
        }
        const onlineRoundCount = await db.get(
          "SELECT COUNT(*) AS count FROM event_rounds WHERE event_id = ? AND mode = 'ONLINE'",
          registration.event_id
        );
        if (Number(onlineRoundCount?.count || 0) > 0) {
          sendError(res, 400, 'Please submit using the active round quiz session');
          return;
        }
        const existing = await db.get('SELECT * FROM quiz_submissions WHERE registration_id = ?', registration.id);
        if (existing) {
          sendError(res, 409, 'Preliminary quiz has already been submitted for this Lot Number');
          return;
        }

        const questions = await db.all(
          "SELECT * FROM quiz_questions WHERE event_id = ? AND COALESCE(question_type, 'MCQ') = 'MCQ' ORDER BY id ASC",
          registration.event_id
        );
        let correctCount = 0;
        let totalScore = 0;
        for (const q of questions) {
          const chosen = String(answers[String(q.id)] || '').trim().toUpperCase();
          if (chosen && chosen === q.correct_option) {
            correctCount += 1;
            totalScore += Number(q.marks);
          }
        }

        const tieBreaker = Math.max(0, (registration.quiz_duration_minutes * 60) - timeTaken);

        await db.run(
          `INSERT INTO quiz_submissions (registration_id, event_id, answers_json, correct_count, total_questions, score, time_taken_seconds)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          registration.id,
          registration.event_id,
          JSON.stringify(answers),
          correctCount,
          questions.length,
          totalScore,
          timeTaken
        );

        await db.run(
          `UPDATE registrations
           SET checkin_status = 'CHECKED_IN',
               prelim_score = ?,
               tie_breaker_score = ?,
               remarks = ?,
               quiz_submitted_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          totalScore,
          tieBreaker,
          `Online prelims: ${correctCount}/${questions.length} correct in ${timeTaken}s`,
          registration.id
        );

        sendJson(res, 200, {
          submitted: true,
          totalQuestions: questions.length,
          timeTakenSeconds: timeTaken
        });
        return;
      }

      sendError(res, 404, 'API route not found');
    } catch (error) {
      if (String(error.message).includes('UNIQUE constraint failed')) {
        sendError(res, 409, 'Duplicate entry: name, code, or lot number already exists in this project');
        return;
      }
      sendError(res, 500, error.message || 'Internal server error');
    }
  });

  server.ready = dbPromise.then((db) => {
    server.db = db;
    return db;
  });
  server.closeDb = async () => {
    const db = await dbPromise;
    await db.close();
  };
  server.dbPath = dbPath;
  server.exportsDir = exportsDir;
  return server;
}

if (require.main === module) {
  ensureDataDirs();
  const server = createAppServer();
  const listenHost = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
  server.ready
    .then((db) => {
      server.listen(DEFAULT_PORT, listenHost, () => {
        console.log(`College Event Organisation (Prelims) running at http://${listenHost}:${DEFAULT_PORT}`);
        console.log(`Database mode: ${db.mode} (${db.displayUrl})`);
      });
    })
    .catch((err) => {
      console.error('Failed to initialize database:', err);
      process.exit(1);
    });
}

module.exports = {
  createAppServer,
  generateLotNumber,
  computeShortlist
};
