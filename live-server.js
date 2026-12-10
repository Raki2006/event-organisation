const http = require('node:http');
const { createAppServer } = require('./server');

const PORT = Number(process.env.PORT || 4050);
const HOST = process.env.HOST || '127.0.0.1';

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

const app = createAppServer();

app.ready.then(async db => {
  const originalRequest = app.listeners('request')[0];
  app.removeAllListeners('request');
  app.on('request', async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/api/public/projects') {
      const projects = await db.all('SELECT id, name, project_type, organiser_name FROM projects ORDER BY id DESC');
      sendJson(res, 200, { projects });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/public/live-actions') {
      const projectId = Number(url.searchParams.get('projectId'));
      if (!Number.isInteger(projectId) || projectId <= 0) {
        sendJson(res, 400, { error: 'projectId is required' });
        return;
      }
      const project = await db.get('SELECT id, name, project_type, organiser_name FROM projects WHERE id = ?', projectId);
      if (!project) {
        sendJson(res, 404, { error: 'Project not found' });
        return;
      }

      const events = await db.all('SELECT * FROM events WHERE project_id = ? ORDER BY id ASC', projectId);
      const eventActions = [];
      for (const event of events) {
        const participants = await db.all(`SELECT r.*, COALESCE(ea.status,
          CASE WHEN r.checkin_status = 'CHECKED_IN' THEN 'PRESENT' WHEN r.checkin_status = 'ABSENT' THEN 'ABSENT' ELSE 'REGISTERED' END) AS status
          FROM registrations r LEFT JOIN event_attendance ea ON ea.event_id = ? AND ea.registration_id = r.id
          WHERE r.project_id = ? AND (r.event_id = ? OR r.event_id IS NULL)`, event.id, projectId, event.id);
        let present = 0, absent = 0, registered = 0;
        for (const participant of participants) {
          if (participant.status === 'PRESENT') present++;
          else if (participant.status === 'ABSENT') absent++;
          else registered++;
        }
        eventActions.push({ id:event.id, code:event.code, name:event.name, present, absent, registered });
      }

      const recent = await db.all(`SELECT ea.status, ea.updated_at, ea.updated_by, r.lot_number, r.participant_name,
        r.team_members, e.name AS event_name
        FROM event_attendance ea JOIN registrations r ON r.id = ea.registration_id
        LEFT JOIN events e ON e.id = ea.event_id
        WHERE ea.project_id = ? ORDER BY ea.updated_at DESC, ea.id DESC LIMIT 20`, projectId);
      sendJson(res, 200, { project, events:eventActions, recent, updatedAt:new Date().toISOString() });
      return;
    }

    await originalRequest(req, res);
  });

  app.listen(PORT, HOST, () => {
    console.log(`Live Event Actions running at http://${HOST}:${PORT}`);
    console.log(`Live dashboard: http://${HOST}:${PORT}/live.html?projectId=<project-id>`);
  });
}).catch(error => {
  console.error(error);
  process.exit(1);
});
