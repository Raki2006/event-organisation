const crypto = require('node:crypto');

const SESSION_COOKIE = 'ceo_session';
const SESSION_TTL_DAYS = 7;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  const parts = String(storedHash || '').split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function extractSessionToken(req) {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE] || null;
}

function isHttpsRequest(req) {
  if (!req) return false;
  const proto = String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https' || Boolean(req.socket?.encrypted);
}

async function createSession(db, adminId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await db.run('INSERT INTO admin_sessions (token, admin_id, expires_at) VALUES (?, ?, ?)', token, adminId, expiresAt);
  return { token, expiresAt };
}

async function getSessionAdmin(db, req) {
  const token = extractSessionToken(req);
  if (!token) return null;
  const row = await db.get(
    `SELECT a.id, a.full_name, a.username, a.role, a.project_id, a.event_id,
            e.name AS event_name, e.code AS event_code, a.created_at, s.token, s.expires_at
     FROM admin_sessions s
     JOIN admins a ON a.id = s.admin_id
     LEFT JOIN events e ON e.id = a.event_id
     WHERE s.token = ?`,
    token
  );
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await db.run('DELETE FROM admin_sessions WHERE token = ?', token);
    return null;
  }
  return row;
}

async function deleteSession(db, req) {
  const token = extractSessionToken(req);
  if (token) {
    await db.run('DELETE FROM admin_sessions WHERE token = ?', token);
  }
}

async function hasAnyAdmins(db) {
  const row = await db.get('SELECT COUNT(*) AS count FROM admins');
  return Number(row?.count || 0) > 0;
}

function buildSessionCookie(token, req = null, maxAgeSeconds = SESSION_TTL_DAYS * 24 * 60 * 60) {
  const secureFlag = isHttpsRequest(req) ? '; Secure' : '';
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${secureFlag}`;
}

function buildClearSessionCookie(req = null) {
  const secureFlag = isHttpsRequest(req) ? '; Secure' : '';
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureFlag}`;
}

module.exports = {
  hashPassword,
  verifyPassword,
  createSession,
  getSessionAdmin,
  deleteSession,
  hasAnyAdmins,
  buildSessionCookie,
  buildClearSessionCookie
};
