const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createAppServer } = require('./server');
const { normalizeTursoHttpUrl } = require('./db');

const TEST_DIR = path.join(__dirname, 'data', 'test_tmp');
const TEST_DB = path.join(TEST_DIR, 'test_events.db');
const TEST_EXPORTS = path.join(TEST_DIR, 'exports');

async function startTestServer() {
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
  const server = createAppServer({ dbPath: TEST_DB, exportsDir: TEST_EXPORTS });
  await server.ready;
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

async function reqJson(baseUrl, route, options = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await res.json();
  return { status: res.status, data, headers: res.headers };
}

function extractCookie(headers) {
  const setCookie = headers.get('set-cookie');
  return setCookie ? setCookie.split(';')[0] : '';
}

test('Owner setup, Owner-created Registration Admin, Content Boxes, Public Registration Link, and Prelims Workflow', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    // 0. Create Owner account
    const status0 = await reqJson(baseUrl, '/api/auth/status');
    assert.equal(status0.data.hasAdmins, false);

    const setupRes = await reqJson(baseUrl, '/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ full_name: 'College Owner', username: 'owner', password: 'secret' })
    });
    assert.equal(setupRes.status, 201);
    assert.equal(setupRes.data.admin.role, 'OWNER');
    const ownerCookie = extractCookie(setupRes.headers);

    // Unauthenticated call is rejected
    const unauthProjects = await reqJson(baseUrl, '/api/projects');
    assert.equal(unauthProjects.status, 401);

    // 1. Owner creates a Registration Admin (username & password created by Owner)
    const regAdminRes = await reqJson(baseUrl, '/api/admins', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ full_name: 'Reg Desk Admin', username: 'regadmin1', password: 'pass123', role: 'REG_ADMIN' })
    });
    assert.equal(regAdminRes.status, 201);
    assert.equal(regAdminRes.data.admin.role, 'REG_ADMIN');

    // Registration Admin logs in
    const regLogin = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'regadmin1', password: 'pass123' })
    });
    assert.equal(regLogin.status, 200);
    const regCookie = extractCookie(regLogin.headers);

    // Registration Admin CANNOT create other admins or projects or events
    const forbiddenAdmin = await reqJson(baseUrl, '/api/admins', {
      method: 'POST',
      headers: { Cookie: regCookie },
      body: JSON.stringify({ full_name: 'Hacker', username: 'hack', password: 'pass123', role: 'OWNER' })
    });
    assert.equal(forbiddenAdmin.status, 403);

    const forbiddenProj = await reqJson(baseUrl, '/api/projects', {
      method: 'POST',
      headers: { Cookie: regCookie },
      body: JSON.stringify({ name: 'Blocked Project', project_type: 'Department' })
    });
    assert.equal(forbiddenProj.status, 403);

    // 2. Owner creates Project & Preliminary Event
    const projRes = await reqJson(baseUrl, '/api/projects', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({
        name: 'Com Carnival 2026',
        project_type: 'Department',
        organiser_name: 'Department of Commerce'
      })
    });
    assert.equal(projRes.status, 201);
    const projectId = projRes.data.project.id;

    const evRes = await reqJson(baseUrl, '/api/events', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({
        project_id: projectId,
        code: 'DEB',
        name: 'Parliamentary Debate Prelims',
        category: 'Literary',
        prelim_mode: 'SCORE_SHEET',
        team_size: 2,
        max_score: 50,
        qualifiers_limit: 2,
        venue: 'Hall B',
        status: 'PRELIMS_LIVE'
      })
    });
    assert.equal(evRes.status, 201);
    const debateId = evRes.data.event.id;

    // 3. Registration Admin customizes the registration form (adds custom fields + content box)
    const f1 = await reqJson(baseUrl, '/api/registration-fields', {
      method: 'POST',
      headers: { Cookie: regCookie },
      body: JSON.stringify({
        project_id: projectId,
        label: 'What is your College Name?',
        field_type: 'TEXT',
        placeholder: 'Enter college name',
        required: true
      })
    });
    assert.equal(f1.status, 201);

    const f2 = await reqJson(baseUrl, '/api/registration-fields', {
      method: 'POST',
      headers: { Cookie: regCookie },
      body: JSON.stringify({
        project_id: projectId,
        label: 'Participant Name',
        field_type: 'TEXT',
        required: true
      })
    });
    assert.equal(f2.status, 201);

    const f3 = await reqJson(baseUrl, '/api/registration-fields', {
      method: 'POST',
      headers: { Cookie: regCookie },
      body: JSON.stringify({
        project_id: projectId,
        label: 'Department',
        field_type: 'SELECT',
        options: ['B.Com', 'BBA', 'M.Com'],
        required: true
      })
    });
    assert.equal(f3.status, 201);

    const invalidBounds = await reqJson(baseUrl, '/api/registration-fields', {
      method: 'POST',
      headers: { Cookie: regCookie },
      body: JSON.stringify({
        project_id: projectId,
        label: 'Invalid Range',
        field_type: 'NUMBER',
        min_value: 10,
        max_value: 5,
        required: true
      })
    });
    assert.equal(invalidBounds.status, 400);

    const f4 = await reqJson(baseUrl, '/api/registration-fields', {
      method: 'POST',
      headers: { Cookie: regCookie },
      body: JSON.stringify({
        project_id: projectId,
        label: 'Team Size',
        field_type: 'NUMBER',
        min_value: 1,
        max_value: 5,
        required: true
      })
    });
    assert.equal(f4.status, 201);
    assert.equal(f4.data.field.min_value, 1);
    assert.equal(f4.data.field.max_value, 5);

    // Reorder field 2 up before field 1
    const moveRes = await reqJson(baseUrl, `/api/registration-fields/${f2.data.field.id}`, {
      method: 'PATCH',
      headers: { Cookie: regCookie },
      body: JSON.stringify({ move: 'UP' })
    });
    assert.equal(moveRes.status, 200);
    assert.equal(moveRes.data.fields[0].id, f2.data.field.id);

    const boxCreate = await reqJson(baseUrl, '/api/content-boxes', {
      method: 'POST',
      headers: { Cookie: regCookie },
      body: JSON.stringify({
        project_id: projectId,
        title: 'ID Card Notice',
        content: 'Bring college ID card to Hall B by 9:00 AM.',
        show_on_register_link: true
      })
    });
    assert.equal(boxCreate.status, 201);
    const boxId = boxCreate.data.contentBox.id;

    const savedConfirmation = await reqJson(baseUrl, '/api/registration-confirmation', {
      method: 'PUT',
      headers: { Cookie: regCookie },
      body: JSON.stringify({
        project_id: projectId,
        message_type: 'announcement',
        image_data: `data:image/png;base64,${Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64')}`,
        message: 'Please arrive 30 minutes early.',
        enabled: true
      })
    });
    assert.equal(savedConfirmation.status, 200);
    assert.equal(savedConfirmation.data.confirmation.message_type, 'announcement');
    assert.equal(savedConfirmation.data.confirmation.message, 'Please arrive 30 minutes early.');
    assert.equal(savedConfirmation.data.confirmation.enabled, true);

    const imageAtLimit = Buffer.alloc(300 * 1024);
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(imageAtLimit);
    const limitConfirmation = await reqJson(baseUrl, '/api/registration-confirmation', {
      method: 'PUT',
      headers: { Cookie: regCookie },
      body: JSON.stringify({
        project_id: projectId,
        message_type: 'announcement',
        image_data: `data:image/png;base64,${imageAtLimit.toString('base64')}`,
        message: 'Please arrive 30 minutes early.',
        enabled: true
      })
    });
    assert.equal(limitConfirmation.status, 200);

    const oversizedImage = Buffer.alloc(300 * 1024 + 1);
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(oversizedImage);
    const tooLargeConfirmation = await reqJson(baseUrl, '/api/registration-confirmation', {
      method: 'PUT',
      headers: { Cookie: regCookie },
      body: JSON.stringify({
        project_id: projectId,
        message_type: 'info',
        image_data: `data:image/png;base64,${oversizedImage.toString('base64')}`,
        message: '',
        enabled: true
      })
    });
    assert.equal(tooLargeConfirmation.status, 400);
    assert.match(tooLargeConfirmation.data.error, /300 KB/);

    // 4. Connected Public Registration Link returns custom fields & accepts dynamic answers
    const pubInfo = await reqJson(baseUrl, `/api/public/register-info?projectId=${projectId}`);
    assert.equal(pubInfo.status, 200);
    assert.equal(pubInfo.data.fields.length, 4);
    assert.equal(pubInfo.data.fields[1].label, 'What is your College Name?');
    assert.equal(pubInfo.data.confirmation.message, 'Please arrive 30 minutes early.');
    assert.equal(pubInfo.data.confirmation.enabled, true);

    const belowMin = await reqJson(baseUrl, '/api/public/register', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        event_id: debateId,
        answers: {
          [String(f1.data.field.id)]: 'Bishop Heber College',
          [String(f2.data.field.id)]: 'Student Public',
          [String(f3.data.field.id)]: 'B.Com',
          [String(f4.data.field.id)]: '0'
        }
      })
    });
    assert.equal(belowMin.status, 400);

    const aboveMax = await reqJson(baseUrl, '/api/public/register', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        event_id: debateId,
        answers: {
          [String(f1.data.field.id)]: 'Bishop Heber College',
          [String(f2.data.field.id)]: 'Student Public',
          [String(f3.data.field.id)]: 'B.Com',
          [String(f4.data.field.id)]: '6'
        }
      })
    });
    assert.equal(aboveMax.status, 400);

    const pubReg1 = await reqJson(baseUrl, '/api/public/register', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        event_id: debateId,
        answers: {
          [String(f1.data.field.id)]: 'Bishop Heber College',
          [String(f2.data.field.id)]: 'Student Public',
          [String(f3.data.field.id)]: 'B.Com',
          [String(f4.data.field.id)]: '3'
        }
      })
    });
    assert.equal(pubReg1.status, 201);
    assert.equal(pubReg1.data.registration.lot_number, 'DEB-001');
    assert.equal(pubReg1.data.registration.participant_name, 'Student Public');
    assert.equal(pubReg1.data.registration.college_name, 'Bishop Heber College');
    assert.equal(pubReg1.data.registration.custom_answers[String(f1.data.field.id)], 'Bishop Heber College');
    assert.equal(pubReg1.data.registration.custom_answers[String(f4.data.field.id)], '3');

    // 5. Registration Admin sees and edits custom answers, but CANNOT edit scores
    const regEdit = await reqJson(baseUrl, `/api/registrations/${pubReg1.data.registration.id}`, {
      method: 'PATCH',
      headers: { Cookie: regCookie },
      body: JSON.stringify({
        custom_answers: {
          [String(f1.data.field.id)]: 'Bishop Heber College (Autonomous)',
          [String(f2.data.field.id)]: 'Student Public Edited',
          [String(f3.data.field.id)]: 'BBA'
        },
        checkin_status: 'CHECKED_IN',
        remarks: 'Verified ID card'
      })
    });
    assert.equal(regEdit.status, 200);
    assert.equal(regEdit.data.registration.participant_name, 'Student Public Edited');
    assert.equal(regEdit.data.registration.custom_answers[String(f3.data.field.id)], 'BBA');

    const participantsAfterRegCheckin = await reqJson(baseUrl, `/api/events/${debateId}/participants`, {
      headers: { Cookie: ownerCookie }
    });
    const checkedInParticipant = participantsAfterRegCheckin.data.participants.find(
      (participant) => participant.id === pubReg1.data.registration.id
    );
    assert.equal(checkedInParticipant.attendance_status, 'PRESENT');

    const regScoreBlocked = await reqJson(baseUrl, `/api/registrations/${pubReg1.data.registration.id}`, {
      method: 'PATCH',
      headers: { Cookie: regCookie },
      body: JSON.stringify({ prelim_score: 50 })
    });
    assert.equal(regScoreBlocked.status, 403);

    const allExport = await fetch(`${baseUrl}/api/projects/${projectId}/export-registrations`, {
      headers: { Cookie: regCookie }
    });
    assert.equal(allExport.status, 200);
    const allCsv = await allExport.text();
    assert.match(allCsv, /What is your College Name\?/);
    assert.match(allCsv, /Bishop Heber College \(Autonomous\)/);

    // 6. Owner registers 2 more teams, scores all, auto-shortlists, exports CSV, and tests Undo/Redo
    const col1 = await reqJson(baseUrl, '/api/colleges', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ project_id: projectId, name: 'Alpha College', short_code: 'ALP', college_type: 'INTER_COLLEGE' })
    });
    const r2 = await reqJson(baseUrl, '/api/registrations', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ event_id: debateId, college_id: col1.data.college.id, participant_name: 'Team Two' })
    });
    const r3 = await reqJson(baseUrl, '/api/registrations', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ event_id: debateId, college_id: col1.data.college.id, participant_name: 'Team Three' })
    });

    await reqJson(baseUrl, `/api/registrations/${pubReg1.data.registration.id}`, {
      method: 'PATCH',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ checkin_status: 'CHECKED_IN', prelim_score: 40, tie_breaker_score: 5 })
    });
    await reqJson(baseUrl, `/api/registrations/${r2.data.registration.id}`, {
      method: 'PATCH',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ checkin_status: 'CHECKED_IN', prelim_score: 45, tie_breaker_score: 4 })
    });
    await reqJson(baseUrl, `/api/registrations/${r3.data.registration.id}`, {
      method: 'PATCH',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ checkin_status: 'CHECKED_IN', prelim_score: 40, tie_breaker_score: 9 })
    });

    const shortlistRes = await reqJson(baseUrl, `/api/events/${debateId}/shortlist`, {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({})
    });
    assert.equal(shortlistRes.status, 200);
    assert.equal(shortlistRes.data.registrations[0].lot_number, 'DEB-002');
    assert.equal(shortlistRes.data.registrations[0].qualification_status, 'QUALIFIED');
    assert.equal(shortlistRes.data.registrations[1].lot_number, 'DEB-003');
    assert.equal(shortlistRes.data.registrations[1].qualification_status, 'QUALIFIED');

    const exportHttp = await fetch(`${baseUrl}/api/events/${debateId}/export`, {
      headers: { Cookie: ownerCookie }
    });
    assert.equal(exportHttp.status, 200);
    assert.equal(fs.readdirSync(TEST_EXPORTS).length, 2);

    // Undo content box delete
    await reqJson(baseUrl, `/api/content-boxes/${boxId}`, {
      method: 'DELETE',
      headers: { Cookie: regCookie }
    });
    const afterBoxDel = await reqJson(baseUrl, `/api/content-boxes?projectId=${projectId}`, {
      headers: { Cookie: regCookie }
    });
    assert.equal(afterBoxDel.data.contentBoxes.length, 0);

    const undoRes = await reqJson(baseUrl, `/api/projects/${projectId}/undo`, {
      method: 'POST',
      headers: { Cookie: regCookie },
      body: '{}'
    });
    assert.equal(undoRes.status, 200);
    const afterBoxUndo = await reqJson(baseUrl, `/api/content-boxes?projectId=${projectId}`, {
      headers: { Cookie: regCookie }
    });
    assert.equal(afterBoxUndo.data.contentBoxes.length, 1);

    // 7. Events auto-code + Per-Event Admin & Password creation + Multiple Admins per Event
    const bmRes = await reqJson(baseUrl, '/api/events', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ project_id: projectId, name: 'Best Manager' })
    });
    assert.equal(bmRes.status, 201);
    assert.equal(bmRes.data.event.code, 'BM');
    const bmId = bmRes.data.event.id;

    const ea1Res = await reqJson(baseUrl, '/api/admins', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({
        role: 'EVENT_ADMIN',
        project_id: projectId,
        event_id: bmId,
        username: 'bmadmin1',
        password: 'bmpass1'
      })
    });
    assert.equal(ea1Res.status, 201);
    assert.equal(ea1Res.data.admin.role, 'EVENT_ADMIN');
    assert.equal(ea1Res.data.admin.event_id, bmId);

    // Add another admin to the exact same event
    const ea2Res = await reqJson(baseUrl, '/api/admins', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({
        role: 'EVENT_ADMIN',
        project_id: projectId,
        event_id: bmId,
        full_name: 'BM Second Coordinator',
        username: 'bmadmin2',
        password: 'bmpass2'
      })
    });
    assert.equal(ea2Res.status, 201);
    assert.equal(ea2Res.data.admin.event_id, bmId);

    // Duplicate username rejected with 409
    const dupUser = await reqJson(baseUrl, '/api/admins', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({
        role: 'EVENT_ADMIN',
        project_id: projectId,
        event_id: debateId,
        username: 'bmadmin1',
        password: 'otherpass'
      })
    });
    assert.equal(dupUser.status, 409);

    // Event Admin logs in and gets scoped status
    const eaLogin = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'bmadmin1', password: 'bmpass1' })
    });
    assert.equal(eaLogin.status, 200);
    assert.equal(eaLogin.data.admin.role, 'EVENT_ADMIN');
    assert.equal(eaLogin.data.admin.event_id, bmId);
    const eaCookie = extractCookie(eaLogin.headers);

    const eaStatus = await reqJson(baseUrl, '/api/auth/status', { headers: { Cookie: eaCookie } });
    assert.equal(eaStatus.status, 200);
    assert.equal(eaStatus.data.admin.event_name, 'Best Manager');
    const eaConfirmationBlocked = await reqJson(baseUrl, `/api/registration-confirmation?projectId=${projectId}`, {
      headers: { Cookie: eaCookie }
    });
    assert.equal(eaConfirmationBlocked.status, 403);

    const eaProjects = await reqJson(baseUrl, '/api/projects', { headers: { Cookie: eaCookie } });
    assert.equal(eaProjects.status, 200);
    assert.equal(eaProjects.data.projects.length, 1);

    const eaBlocked = await reqJson(baseUrl, '/api/events', {
      method: 'POST',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({ project_id: projectId, name: 'Unauthorized Event' })
    });
    assert.equal(eaBlocked.status, 403);

    // Owner updates Event Admin password
    const eaPatch = await reqJson(baseUrl, `/api/admins/${ea1Res.data.admin.id}`, {
      method: 'PATCH',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ full_name: 'BM Lead Updated', password: 'newbmpass' })
    });
    assert.equal(eaPatch.status, 200);
    assert.equal(eaPatch.data.admin.full_name, 'BM Lead Updated');

    const eaNewLogin = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'bmadmin1', password: 'newbmpass' })
    });
    assert.equal(eaNewLogin.status, 200);

    // Unrelated Undo preserves Event Admins on bmId
    const box2 = await reqJson(baseUrl, '/api/content-boxes', {
      method: 'POST',
      headers: { Cookie: regCookie },
      body: JSON.stringify({ project_id: projectId, title: 'Temp', content: 'Temp notice' })
    });
    assert.equal(box2.status, 201);
    const undoTemp = await reqJson(baseUrl, `/api/projects/${projectId}/undo`, {
      method: 'POST',
      headers: { Cookie: regCookie },
      body: '{}'
    });
    assert.equal(undoTemp.status, 200);
    const adminsAfterUndo = await reqJson(baseUrl, `/api/admins?projectId=${projectId}`, { headers: { Cookie: ownerCookie } });
    assert.equal(adminsAfterUndo.data.admins.filter((a) => a.event_id === bmId).length, 2);

    // 8. Event Admin: see participants, mark per-event attendance, and make preliminary questions (MCQ + Written)
    const pubGeneralReg = await reqJson(baseUrl, '/api/public/register', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        answers: {
          [String(f1.data.field.id)]: 'PSG College',
          [String(f2.data.field.id)]: 'Arjun K',
          [String(f3.data.field.id)]: 'BBA',
          [String(f4.data.field.id)]: '2'
        }
      })
    });
    assert.equal(pubGeneralReg.status, 201);
    const generalRegId = pubGeneralReg.data.registration.id;

    const eaParts1 = await reqJson(baseUrl, `/api/events/${bmId}/participants`, { headers: { Cookie: eaCookie } });
    assert.equal(eaParts1.status, 200);
    assert.ok(eaParts1.data.participants.some((p) => p.id === generalRegId && p.attendance_status === 'REGISTERED'));

    const markPresent = await reqJson(baseUrl, `/api/events/${bmId}/attendance`, {
      method: 'PATCH',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({ registration_id: generalRegId, status: 'PRESENT' })
    });
    assert.equal(markPresent.status, 200);

    const eaParts2 = await reqJson(baseUrl, `/api/events/${bmId}/participants`, { headers: { Cookie: eaCookie } });
    assert.equal(eaParts2.data.counts.present, 1);
    assert.equal(eaParts2.data.participants.find((p) => p.id === generalRegId).attendance_status, 'PRESENT');

    // Cross-event isolation: Event Admin on bmId cannot access/edit debateId participants, attendance, or questions
    const crossPart = await reqJson(baseUrl, `/api/events/${debateId}/participants`, { headers: { Cookie: eaCookie } });
    assert.equal(crossPart.status, 403);
    const crossAtt = await reqJson(baseUrl, `/api/events/${debateId}/attendance`, {
      method: 'PATCH',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({ registration_id: generalRegId, status: 'ABSENT' })
    });
    assert.equal(crossAtt.status, 403);
    const crossQ = await reqJson(baseUrl, `/api/events/${debateId}/questions`, {
      method: 'POST',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({ question_type: 'TEXT', question_text: 'Cross event?', marks: 5 })
    });
    assert.equal(crossQ.status, 403);

    // Event Admin makes MCQ + Written/Text preliminary questions for their own event
    const eaMcq = await reqJson(baseUrl, `/api/events/${bmId}/questions`, {
      method: 'POST',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({
        question_type: 'MCQ',
        question_text: 'What does KPI stand for?',
        option_a: 'Key Performance Indicator',
        option_b: 'Key Process Index',
        option_c: 'Known Product Item',
        option_d: 'None',
        correct_option: 'A',
        marks: 5
      })
    });
    assert.equal(eaMcq.status, 201);
    assert.equal(eaMcq.data.question.question_type, 'MCQ');

    const eaText = await reqJson(baseUrl, `/api/events/${bmId}/questions`, {
      method: 'POST',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({
        question_type: 'TEXT',
        question_text: 'Explain your leadership strategy in 2 minutes.',
        marks: 10
      })
    });
    assert.equal(eaText.status, 201);
    assert.equal(eaText.data.question.question_type, 'TEXT');

    const eaEditQ = await reqJson(baseUrl, `/api/questions/${eaText.data.question.id}`, {
      method: 'PATCH',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({ question_text: 'Explain your crisis leadership strategy.', marks: 15 })
    });
    assert.equal(eaEditQ.status, 200);
    assert.equal(eaEditQ.data.question.marks, 15);

    const eaDelQ = await reqJson(baseUrl, `/api/questions/${eaMcq.data.question.id}`, {
      method: 'DELETE',
      headers: { Cookie: eaCookie }
    });
    assert.equal(eaDelQ.status, 200);

    const eaQList = await reqJson(baseUrl, `/api/events/${bmId}/questions`, { headers: { Cookie: eaCookie } });
    assert.equal(eaQList.status, 200);
    assert.equal(eaQList.data.questions.length, 1);

    // 9. Event Admin Rounds: Online (Questions & Options with Shuffle) + Paper (Enter Team Marks)
    const onlineRndRes = await reqJson(baseUrl, `/api/events/${bmId}/rounds`, {
      method: 'POST',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({
        name: 'Round 1 Online Quiz',
        mode: 'ONLINE',
        shuffle_questions: true,
        shuffle_options: true,
        duration_minutes: 10,
        max_score: 20
      })
    });
    assert.equal(onlineRndRes.status, 201);
    assert.equal(onlineRndRes.data.round.status, 'NOT_STARTED');
    const onlineRoundId = onlineRndRes.data.round.id;

    const rq1 = await reqJson(baseUrl, `/api/events/${bmId}/questions`, {
      method: 'POST',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({
        round_id: onlineRoundId,
        question_type: 'MCQ',
        question_text: 'CEO stands for?',
        option_a: 'Chief Executive Officer',
        option_b: 'Central Economic Office',
        option_c: 'Corporate Entry Order',
        option_d: 'None',
        correct_option: 'A',
        marks: 10
      })
    });
    assert.equal(rq1.status, 201);
    assert.equal(rq1.data.question.round_id, onlineRoundId);

    const rq2 = await reqJson(baseUrl, `/api/events/${bmId}/questions`, {
      method: 'POST',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({
        round_id: onlineRoundId,
        question_type: 'MCQ',
        question_text: 'Break-even means?',
        option_a: 'Loss',
        option_b: 'No profit no loss',
        option_c: 'High tax',
        option_d: 'Debt',
        correct_option: 'B',
        marks: 10
      })
    });
    assert.equal(rq2.status, 201);

    // Quiz blocked before pressing Start (both direct roundId and shared Quiz Link)
    const blockedBeforeStart = await reqJson(
      baseUrl,
      `/api/quiz/session?projectId=${projectId}&roundId=${onlineRoundId}&lot=${encodeURIComponent(pubGeneralReg.data.registration.lot_number)}`
    );
    assert.equal(blockedBeforeStart.status, 403);

    const blockedSharedLink = await reqJson(
      baseUrl,
      `/api/quiz/session?projectId=${projectId}&lot=${encodeURIComponent(pubGeneralReg.data.registration.lot_number)}`
    );
    assert.equal(blockedSharedLink.status, 403);

    const startOnlineRound = await reqJson(baseUrl, `/api/rounds/${onlineRoundId}/status`, {
      method: 'PATCH',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({ status: 'RUNNING' })
    });
    assert.equal(startOnlineRound.status, 200);
    assert.equal(startOnlineRound.data.round.status, 'RUNNING');

    // Opening shared Quiz Link (without roundId) shows ONLY started Round 1 questions
    const sharedQuizRound1 = await reqJson(
      baseUrl,
      `/api/quiz/session?projectId=${projectId}&lot=${encodeURIComponent(pubGeneralReg.data.registration.lot_number)}`
    );
    assert.equal(sharedQuizRound1.status, 200);
    assert.equal(sharedQuizRound1.data.round.id, onlineRoundId);
    assert.equal(sharedQuizRound1.data.questions.length, 2);

    const roundSession = await reqJson(
      baseUrl,
      `/api/quiz/session?projectId=${projectId}&roundId=${onlineRoundId}&lot=${encodeURIComponent(pubGeneralReg.data.registration.lot_number)}`
    );
    assert.equal(roundSession.status, 200);
    assert.equal(roundSession.data.round.id, onlineRoundId);
    assert.equal(roundSession.data.round.status, 'RUNNING');
    assert.equal(roundSession.data.questions.length, 2);
    assert.equal(roundSession.data.questions[0].options.length, 4);
    assert.equal(roundSession.data.questions[0].correct_option, undefined);

    const roundSubmit = await reqJson(baseUrl, '/api/quiz/submit', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        round_id: onlineRoundId,
        lot_number: pubGeneralReg.data.registration.lot_number,
        answers: {
          [String(rq1.data.question.id)]: 'A',
          [String(rq2.data.question.id)]: 'B'
        },
        time_taken_seconds: 25
      })
    });
    assert.equal(roundSubmit.status, 200);
    assert.equal(roundSubmit.data.submitted, true);
    assert.equal(roundSubmit.data.score, undefined);
    assert.equal(roundSubmit.data.correctCount, undefined);

    const revisitSubmitted = await reqJson(
      baseUrl,
      `/api/quiz/session?projectId=${projectId}&roundId=${onlineRoundId}&lot=${encodeURIComponent(pubGeneralReg.data.registration.lot_number)}`
    );
    assert.equal(revisitSubmitted.status, 200);
    assert.equal(revisitSubmitted.data.alreadySubmitted, true);
    assert.equal(revisitSubmitted.data.submission.score, undefined);

    const dupRoundSubmit = await reqJson(baseUrl, '/api/quiz/submit', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        round_id: onlineRoundId,
        lot_number: pubGeneralReg.data.registration.lot_number,
        answers: {},
        time_taken_seconds: 10
      })
    });
    assert.equal(dupRoundSubmit.status, 409);

    // Tick (SELECTED) on Online Round preserves score
    const tickOnlineTeam = await reqJson(baseUrl, `/api/rounds/${onlineRoundId}/selection`, {
      method: 'PATCH',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({ registration_id: generalRegId, selection_status: 'SELECTED' })
    });
    assert.equal(tickOnlineTeam.status, 200);
    assert.equal(tickOnlineTeam.data.selection_status, 'SELECTED');

    const onlineScoresCheck = await reqJson(baseUrl, `/api/rounds/${onlineRoundId}/scores`, { headers: { Cookie: eaCookie } });
    const onlineTeamRow = onlineScoresCheck.data.scores.find((s) => s.id === generalRegId);
    assert.equal(onlineTeamRow.round_score, 20);
    assert.equal(onlineTeamRow.selection_status, 'SELECTED');

    // Add Online Round 02 and press Start -> auto-stops Round 1 & Quiz Link serves ONLY Round 02 questions
    const onlineRnd2Res = await reqJson(baseUrl, `/api/events/${bmId}/rounds`, {
      method: 'POST',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({
        name: 'Round 02 Online',
        mode: 'ONLINE',
        duration_minutes: 10,
        max_score: 10
      })
    });
    assert.equal(onlineRnd2Res.status, 201);
    const onlineRound2Id = onlineRnd2Res.data.round.id;

    const rq3 = await reqJson(baseUrl, `/api/events/${bmId}/questions`, {
      method: 'POST',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({
        round_id: onlineRound2Id,
        question_type: 'MCQ',
        question_text: 'ROI stands for?',
        option_a: 'Return on Investment',
        option_b: 'Rate of Interest',
        option_c: 'Risk of Inflation',
        option_d: 'None',
        correct_option: 'A',
        marks: 10
      })
    });
    assert.equal(rq3.status, 201);

    const startRound2 = await reqJson(baseUrl, `/api/rounds/${onlineRound2Id}/status`, {
      method: 'PATCH',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({ status: 'RUNNING' })
    });
    assert.equal(startRound2.status, 200);
    assert.equal(startRound2.data.round.status, 'RUNNING');

    const roundsAfterStart2 = await reqJson(baseUrl, `/api/events/${bmId}/rounds`, { headers: { Cookie: eaCookie } });
    assert.equal(roundsAfterStart2.data.rounds.find((r) => r.id === onlineRoundId).status, 'STOPPED');
    assert.equal(roundsAfterStart2.data.rounds.find((r) => r.id === onlineRound2Id).status, 'RUNNING');

    const sharedQuizRound2 = await reqJson(
      baseUrl,
      `/api/quiz/session?projectId=${projectId}&lot=${encodeURIComponent(pubGeneralReg.data.registration.lot_number)}`
    );
    assert.equal(sharedQuizRound2.status, 200);
    assert.equal(sharedQuizRound2.data.round.id, onlineRound2Id);
    assert.equal(sharedQuizRound2.data.questions.length, 1);
    assert.equal(sharedQuizRound2.data.questions[0].id, rq3.data.question.id);

    // Separate per-event Student Quiz Link works independently even when another event runs an online round simultaneously
    const debateRndRes = await reqJson(baseUrl, `/api/events/${debateId}/rounds`, {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ name: 'Debate Online R1', mode: 'ONLINE', max_score: 10 })
    });
    assert.equal(debateRndRes.status, 201);
    const debateRoundId = debateRndRes.data.round.id;
    const debateStartRes = await reqJson(baseUrl, `/api/rounds/${debateRoundId}/status`, {
      method: 'PATCH',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ status: 'RUNNING' })
    });
    assert.equal(debateStartRes.status, 200);
    assert.equal(debateStartRes.data.round.status, 'RUNNING');

    const bmRoundsAfterDebateStart = await reqJson(baseUrl, `/api/events/${bmId}/rounds`, { headers: { Cookie: eaCookie } });
    assert.equal(bmRoundsAfterDebateStart.data.rounds.find((round) => round.id === onlineRound2Id).status, 'RUNNING');

    const bmQuizInfo = await reqJson(baseUrl, `/api/quiz/info?projectId=${projectId}&eventId=${bmId}`);
    assert.equal(bmQuizInfo.status, 200);
    assert.equal(bmQuizInfo.data.event.id, bmId);
    assert.equal(bmQuizInfo.data.activeRound.id, onlineRound2Id);

    const bmEventQuizSession = await reqJson(
      baseUrl,
      `/api/quiz/session?projectId=${projectId}&eventId=${bmId}&lot=${encodeURIComponent(pubGeneralReg.data.registration.lot_number)}`
    );
    assert.equal(bmEventQuizSession.status, 200);
    assert.equal(bmEventQuizSession.data.round.id, onlineRound2Id);
    assert.equal(bmEventQuizSession.data.questions.length, 1);

    const debateOnlyReg = await reqJson(baseUrl, '/api/public/register', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        event_id: debateId,
        answers: {
          [String(f1.data.field.id)]: 'Debate College',
          [String(f2.data.field.id)]: 'Kiran',
          [String(f3.data.field.id)]: 'BA',
          [String(f4.data.field.id)]: '1'
        }
      })
    });
    assert.equal(debateOnlyReg.status, 201);

    const wrongEventQuiz = await reqJson(
      baseUrl,
      `/api/quiz/session?projectId=${projectId}&eventId=${bmId}&lot=${encodeURIComponent(debateOnlyReg.data.registration.lot_number)}`
    );
    assert.equal(wrongEventQuiz.status, 404);

    // Stop Online Round 02 blocks further submissions
    const stopOnlineRound = await reqJson(baseUrl, `/api/rounds/${onlineRound2Id}/status`, {
      method: 'PATCH',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({ status: 'STOPPED' })
    });
    assert.equal(stopOnlineRound.status, 200);
    assert.equal(stopOnlineRound.data.round.status, 'STOPPED');

    const submitAfterStop = await reqJson(baseUrl, '/api/quiz/submit', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        round_id: onlineRound2Id,
        lot_number: pubGeneralReg.data.registration.lot_number,
        answers: {},
        time_taken_seconds: 5
      })
    });
    assert.equal(submitAfterStop.status, 403);

    const selectRound2Team = await reqJson(baseUrl, `/api/rounds/${onlineRound2Id}/selection`, {
      method: 'PATCH',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({ registration_id: generalRegId, selection_status: 'SELECTED' })
    });
    assert.equal(selectRound2Team.status, 200);

    const paperRndRes = await reqJson(baseUrl, `/api/events/${bmId}/rounds`, {
      method: 'POST',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({
        name: 'Round 2 Case Paper',
        mode: 'PAPER',
        max_score: 50
      })
    });
    assert.equal(paperRndRes.status, 201);
    const paperRoundId = paperRndRes.data.round.id;

    // Paper rounds do not support Start/Stop
    const paperStatusRejected = await reqJson(baseUrl, `/api/rounds/${paperRoundId}/status`, {
      method: 'PATCH',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({ status: 'RUNNING' })
    });
    assert.equal(paperStatusRejected.status, 400);

    const savePaper = await reqJson(baseUrl, `/api/rounds/${paperRoundId}/scores`, {
      method: 'PATCH',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({
        entries: [{ registration_id: generalRegId, score: 42.5, remarks: 'Strong analysis' }]
      })
    });
    assert.equal(savePaper.status, 200);

    // Wrong (REJECTED) on Paper Round + re-saving marks keeps REJECTED
    const rejectPaperTeam = await reqJson(baseUrl, `/api/rounds/${paperRoundId}/selection`, {
      method: 'PATCH',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({ registration_id: generalRegId, selection_status: 'REJECTED' })
    });
    assert.equal(rejectPaperTeam.status, 200);

    const updatePaper = await reqJson(baseUrl, `/api/rounds/${paperRoundId}/scores`, {
      method: 'PATCH',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({
        entries: [{ registration_id: generalRegId, score: 45, remarks: 'Updated mark' }]
      })
    });
    assert.equal(updatePaper.status, 200);

    const paperScores = await reqJson(baseUrl, `/api/rounds/${paperRoundId}/scores`, { headers: { Cookie: eaCookie } });
    assert.equal(paperScores.status, 200);
    const scoredRow = paperScores.data.scores.find((s) => s.id === generalRegId);
    assert.equal(scoredRow.round_score, 45);
    assert.equal(scoredRow.round_remarks, 'Updated mark');
    assert.equal(scoredRow.selection_status, 'REJECTED');

    const crossRoundForbidden = await reqJson(baseUrl, `/api/events/${debateId}/rounds`, {
      method: 'POST',
      headers: { Cookie: eaCookie },
      body: JSON.stringify({ name: 'Hijack Round', mode: 'PAPER' })
    });
    assert.equal(crossRoundForbidden.status, 403);

    // Deleting event removes its linked Event Admins
    const delBm = await reqJson(baseUrl, `/api/events/${bmId}`, {
      method: 'DELETE',
      headers: { Cookie: ownerCookie }
    });
    assert.equal(delBm.status, 200);
    const adminsAfterDel = await reqJson(baseUrl, `/api/admins?projectId=${projectId}`, { headers: { Cookie: ownerCookie } });
    assert.equal(adminsAfterDel.data.admins.filter((a) => a.event_id === bmId).length, 0);

    // 10. Event Admin Sets Event Min/Max Team Size + EVENT_TEAM Dynamic Participant Names Field
    const badBounds = await reqJson(baseUrl, '/api/events', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({
        project_id: projectId,
        name: 'Invalid Bounds Event',
        min_team_size: 4,
        max_team_size: 2
      })
    });
    assert.equal(badBounds.status, 400);

    const teamEvRes = await reqJson(baseUrl, '/api/events', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({
        project_id: projectId,
        name: 'IT Quiz'
      })
    });
    assert.equal(teamEvRes.status, 201);
    assert.equal(teamEvRes.data.event.min_team_size, 1);
    assert.equal(teamEvRes.data.event.max_team_size, 1);
    const teamEvId = teamEvRes.data.event.id;

    const eaTeamAdmin = await reqJson(baseUrl, '/api/admins', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({
        role: 'EVENT_ADMIN',
        project_id: projectId,
        event_id: teamEvId,
        username: 'itqadmin',
        password: 'password123'
      })
    });
    assert.equal(eaTeamAdmin.status, 201);

    const eaTeamLogin = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'itqadmin', password: 'password123' })
    });
    assert.equal(eaTeamLogin.status, 200);
    const eaTeamCookie = eaTeamLogin.headers.get('set-cookie').split(';')[0];

    const eaBadBounds = await reqJson(baseUrl, `/api/events/${teamEvId}/team-size`, {
      method: 'PATCH',
      headers: { Cookie: eaTeamCookie },
      body: JSON.stringify({ min_team_size: 4, max_team_size: 2 })
    });
    assert.equal(eaBadBounds.status, 400);

    const crossTeamBounds = await reqJson(baseUrl, `/api/events/${debateId}/team-size`, {
      method: 'PATCH',
      headers: { Cookie: eaTeamCookie },
      body: JSON.stringify({ min_team_size: 2, max_team_size: 3 })
    });
    assert.equal(crossTeamBounds.status, 403);

    const eaDeleteForbidden = await reqJson(baseUrl, `/api/events/${teamEvId}`, {
      method: 'DELETE',
      headers: { Cookie: eaTeamCookie }
    });
    assert.equal(eaDeleteForbidden.status, 403);

    const eaSetTeam = await reqJson(baseUrl, `/api/events/${teamEvId}/team-size`, {
      method: 'PATCH',
      headers: { Cookie: eaTeamCookie },
      body: JSON.stringify({ min_team_size: 2, max_team_size: 4 })
    });
    assert.equal(eaSetTeam.status, 200);
    assert.equal(eaSetTeam.data.event.min_team_size, 2);
    assert.equal(eaSetTeam.data.event.max_team_size, 4);
    assert.equal(eaSetTeam.data.event.team_size, 4);

    // Owner editing event name/code without team bounds preserves Event Admin's min/max setting
    const ownerRenameEv = await reqJson(baseUrl, `/api/events/${teamEvId}`, {
      method: 'PUT',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ project_id: projectId, name: 'IT Quiz', code: teamEvRes.data.event.code })
    });
    assert.equal(ownerRenameEv.status, 200);
    assert.equal(ownerRenameEv.data.event.min_team_size, 2);
    assert.equal(ownerRenameEv.data.event.max_team_size, 4);

    const fTeam = await reqJson(baseUrl, '/api/registration-fields', {
      method: 'POST',
      headers: { Cookie: regCookie },
      body: JSON.stringify({
        project_id: projectId,
        label: 'Event & Team Members',
        field_type: 'EVENT_TEAM',
        required: true
      })
    });
    assert.equal(fTeam.status, 201);
    assert.equal(fTeam.data.field.field_type, 'EVENT_TEAM');
    const fTeamId = fTeam.data.field.id;

    const pubTeamInfo = await reqJson(baseUrl, `/api/public/register-info?projectId=${projectId}`);
    assert.equal(pubTeamInfo.status, 200);
    const infoTeamEv = pubTeamInfo.data.events.find((ev) => ev.id === teamEvId);
    assert.equal(infoTeamEv.min_team_size, 2);
    assert.equal(infoTeamEv.max_team_size, 4);
    assert.ok(pubTeamInfo.data.fields.some((fld) => fld.id === fTeamId && fld.field_type === 'EVENT_TEAM'));

    const baseAnswers = {
      [String(f1.data.field.id)]: 'St. Joseph College',
      [String(f2.data.field.id)]: 'Alice',
      [String(f3.data.field.id)]: 'B.Com',
      [String(f4.data.field.id)]: '3'
    };

    const tooFewMembers = await reqJson(baseUrl, '/api/public/register', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        event_id: teamEvId,
        participant_names: ['Alice'],
        answers: baseAnswers
      })
    });
    assert.equal(tooFewMembers.status, 400);

    const tooManyMembers = await reqJson(baseUrl, '/api/public/register', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        event_id: teamEvId,
        participant_names: ['Alice', 'Bob', 'Charlie', 'Dave', 'Eve'],
        answers: baseAnswers
      })
    });
    assert.equal(tooManyMembers.status, 400);

    const validTeamReg = await reqJson(baseUrl, '/api/public/register', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        event_id: teamEvId,
        participant_names: ['Alice', 'Bob', 'Charlie'],
        answers: baseAnswers
      })
    });
    assert.equal(validTeamReg.status, 201);
    assert.equal(validTeamReg.data.registration.event_id, teamEvId);
    assert.equal(validTeamReg.data.registration.participant_name, 'Alice');
    assert.equal(validTeamReg.data.registration.team_members, 'Alice, Bob, Charlie');
    assert.equal(
      validTeamReg.data.registration.custom_answers[String(fTeamId)],
      'IT Quiz: Alice, Bob, Charlie'
    );

    const eaTeamParts = await reqJson(baseUrl, `/api/events/${teamEvId}/participants`, { headers: { Cookie: eaTeamCookie } });
    assert.equal(eaTeamParts.status, 200);
    assert.equal(eaTeamParts.data.event.min_team_size, 2);
    assert.equal(eaTeamParts.data.event.max_team_size, 4);
    const teamPart = eaTeamParts.data.participants.find((p) => p.id === validTeamReg.data.registration.id);
    assert.ok(teamPart);
    assert.equal(teamPart.team_members, 'Alice, Bob, Charlie');

    const negMin = await reqJson(baseUrl, `/api/events/${teamEvId}/team-size`, {
      method: 'PATCH',
      headers: { Cookie: eaTeamCookie },
      body: JSON.stringify({ min_team_size: -1, max_team_size: 3 })
    });
    assert.equal(negMin.status, 400);

    const zeroMinSet = await reqJson(baseUrl, `/api/events/${teamEvId}/team-size`, {
      method: 'PATCH',
      headers: { Cookie: eaTeamCookie },
      body: JSON.stringify({ min_team_size: 0, max_team_size: 3 })
    });
    assert.equal(zeroMinSet.status, 200);
    assert.equal(zeroMinSet.data.event.min_team_size, 0);
    assert.equal(zeroMinSet.data.event.max_team_size, 3);

    const zeroNamesReg = await reqJson(baseUrl, '/api/public/register', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        event_id: teamEvId,
        participant_names: [],
        answers: baseAnswers
      })
    });
    assert.equal(zeroNamesReg.status, 201);
    assert.equal(zeroNamesReg.data.registration.custom_answers[String(fTeamId)], 'IT Quiz');

    const eaZeroCheck = await reqJson(baseUrl, `/api/events/${teamEvId}/participants`, { headers: { Cookie: eaTeamCookie } });
    assert.equal(eaZeroCheck.status, 200);
    assert.equal(eaZeroCheck.data.event.min_team_size, 0);

    // Owner has full edit parity with Event Admin + Registration Admin
    const ownerTeamSize = await reqJson(baseUrl, `/api/events/${teamEvId}/team-size`, {
      method: 'PATCH',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ min_team_size: 1, max_team_size: 4 })
    });
    assert.equal(ownerTeamSize.status, 200);
    assert.equal(ownerTeamSize.data.event.min_team_size, 1);
    assert.equal(ownerTeamSize.data.event.max_team_size, 4);

    const ownerParts = await reqJson(baseUrl, `/api/events/${teamEvId}/participants`, { headers: { Cookie: ownerCookie } });
    assert.equal(ownerParts.status, 200);
    assert.ok(ownerParts.data.participants.length >= 2);

    const ownerAtt = await reqJson(baseUrl, `/api/events/${teamEvId}/attendance`, {
      method: 'PATCH',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ registration_id: validTeamReg.data.registration.id, status: 'PRESENT' })
    });
    assert.equal(ownerAtt.status, 200);

    const ownerRound = await reqJson(baseUrl, `/api/events/${teamEvId}/rounds`, {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ name: 'Owner Round', mode: 'PAPER', max_score: 50 })
    });
    assert.equal(ownerRound.status, 201);
    const ownerRoundId = ownerRound.data.round.id;

    const ownerPaperScore = await reqJson(baseUrl, `/api/rounds/${ownerRoundId}/scores`, {
      method: 'PATCH',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ registration_id: validTeamReg.data.registration.id, score: 42, remarks: 'Owner scored' })
    });
    assert.equal(ownerPaperScore.status, 200);

    const ownerRoundSel = await reqJson(baseUrl, `/api/rounds/${ownerRoundId}/selection`, {
      method: 'PATCH',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ registration_id: validTeamReg.data.registration.id, selection_status: 'SELECTED' })
    });
    assert.equal(ownerRoundSel.status, 200);

    const ownerRegEdit = await reqJson(baseUrl, `/api/registrations/${validTeamReg.data.registration.id}`, {
      method: 'PATCH',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ remarks: 'Edited by Owner' })
    });
    assert.equal(ownerRegEdit.status, 200);
    assert.equal(ownerRegEdit.data.registration.remarks, 'Edited by Owner');

    const indexHtmlRes = await fetch(`${baseUrl}/`);
    assert.equal(indexHtmlRes.status, 200);
    const indexHtml = await indexHtmlRes.text();
    assert.ok(indexHtml.includes('id="tab-event-workspace"'));
    assert.ok(indexHtml.includes('id="owner-workspace-event-select"'));
    assert.ok(indexHtml.includes('id="home-reg-desk-box"'));

    const appJsRes = await fetch(`${baseUrl}/app.js`);
    assert.equal(appJsRes.status, 200);
    const appJs = await appJsRes.text();
    assert.ok(appJs.includes('function openOwnerEventWorkspace'));
    assert.ok(appJs.includes('function getActiveWorkspaceEventId'));

    // Per-event automatic member count ("How many members will appear for <Event>?") + dynamic names
    const bmEv = await reqJson(baseUrl, '/api/events', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ project_id: projectId, name: 'Best Manager', code: 'BMGR', min_team_size: 0, max_team_size: 1 })
    });
    assert.equal(bmEv.status, 201);
    const bmEvId = bmEv.data.event.id;
    assert.equal(bmEv.data.event.min_team_size, 0);
    assert.equal(bmEv.data.event.max_team_size, 1);

    const bzEv = await reqJson(baseUrl, '/api/events', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ project_id: projectId, name: 'Business Quiz', code: 'BQZ', min_team_size: 1, max_team_size: 3 })
    });
    assert.equal(bzEv.status, 201);
    const bzEvId = bzEv.data.event.id;

    // 0 members for all events rejected (400)
    const zeroAllRes = await reqJson(baseUrl, '/api/public/register', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        answers: baseAnswers,
        event_teams: [
          { event_id: bmEvId, member_count: 0, participant_names: [] },
          { event_id: bzEvId, member_count: 0, participant_names: [] }
        ]
      })
    });
    assert.equal(zeroAllRes.status, 400);

    // Out-of-range member count rejected (Best Manager max is 1)
    const overMaxBmRes = await reqJson(baseUrl, '/api/public/register', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        answers: baseAnswers,
        event_teams: [
          { event_id: bmEvId, member_count: 2, participant_names: ['One', 'Two'] }
        ]
      })
    });
    assert.equal(overMaxBmRes.status, 400);

    // Mismatched member count vs filled names rejected (selected 3, filled only 2)
    const mismatchRes = await reqJson(baseUrl, '/api/public/register', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        answers: baseAnswers,
        event_teams: [
          { event_id: bzEvId, member_count: 3, participant_names: ['One', 'Two'] }
        ]
      })
    });
    assert.equal(mismatchRes.status, 400);

    // College A: 0 in Best Manager, 3 in Business Quiz -> 1 registration with 3 names
    const reg3Res = await reqJson(baseUrl, '/api/public/register', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        answers: baseAnswers,
        event_teams: [
          { event_id: bmEvId, member_count: 0, participant_names: [] },
          { event_id: bzEvId, member_count: 3, participant_names: ['Arun', 'Bala', 'Charan'] }
        ]
      })
    });
    assert.equal(reg3Res.status, 201);
    assert.equal(reg3Res.data.registrations.length, 1);
    assert.equal(reg3Res.data.registrations[0].event_id, bzEvId);
    assert.equal(reg3Res.data.registrations[0].team_members, 'Arun, Bala, Charan');

    // College B: 1 in Best Manager, 2 in Business Quiz -> 2 registrations with exact names
    const reg2Res = await reqJson(baseUrl, '/api/public/register', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        answers: baseAnswers,
        event_teams: [
          { event_id: bmEvId, member_count: 1, participant_names: ['Deepa'] },
          { event_id: bzEvId, member_count: 2, participant_names: ['Esha', 'Farhan'] }
        ]
      })
    });
    assert.equal(reg2Res.status, 201);
    assert.equal(reg2Res.data.registrations.length, 2);
    assert.equal(reg2Res.data.registrations[0].event_id, bmEvId);
    assert.equal(reg2Res.data.registrations[0].team_members, 'Deepa');
    assert.equal(reg2Res.data.registrations[1].event_id, bzEvId);
    assert.equal(reg2Res.data.registrations[1].team_members, 'Esha, Farhan');

    const regJsRes = await fetch(`${baseUrl}/register.js`);
    assert.equal(regJsRes.status, 200);
    const regJs = await regJsRes.text();
    assert.ok(regJs.includes('How many members will appear for'));
    assert.ok(regJs.includes('function renderEventMemberNameInputs'));
    assert.ok(regJs.includes("fetch('/api/public/register'"));
    assert.ok(regJs.includes('reg-preview-confirm-btn'));
    const regHtmlRes = await fetch(`${baseUrl}/register.html`);
    assert.equal(regHtmlRes.status, 200);
    const regHtml = await regHtmlRes.text();
    assert.ok(regHtml.includes('Review Your Registration'));
    assert.ok(regHtml.includes('Confirm &amp; Submit Registration'));
    assert.ok(regHtml.includes('participant-confirmation'));
  } finally {
    await server.closeDb();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  }
});

function startMockTursoServer() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  const expectedToken = 'turso-test-token';
  let activeBaton = null;

  function decodeArg(arg) {
    if (!arg || arg.type === 'null') return null;
    if (arg.type === 'integer') return Number(arg.value);
    if (arg.type === 'float') return Number(arg.value);
    if (arg.type === 'text') return String(arg.value ?? '');
    if (arg.type === 'blob') return Buffer.from(arg.base64 || '', 'base64');
    return arg.value ?? null;
  }

  function encodeCell(val) {
    if (val === null || val === undefined) return { type: 'null' };
    if (typeof val === 'number') {
      if (Number.isInteger(val)) return { type: 'integer', value: String(val) };
      return { type: 'float', value: val };
    }
    if (typeof val === 'bigint') return { type: 'integer', value: val.toString() };
    if (Buffer.isBuffer(val) || val instanceof Uint8Array) {
      return { type: 'blob', base64: Buffer.from(val).toString('base64') };
    }
    return { type: 'text', value: String(val) };
  }

  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/v2/pipeline') {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    if (req.headers.authorization !== `Bearer ${expectedToken}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const results = [];
      let nextBaton = payload.baton || activeBaton;

      for (const item of payload.requests || []) {
        if (item.type === 'close') {
          nextBaton = null;
          activeBaton = null;
          results.push({ type: 'ok', response: { type: 'close' } });
          continue;
        }
        if (item.type === 'execute') {
          try {
            const sql = String(item.stmt.sql || '').trim();
            const upper = sql.toUpperCase();
            if (upper.startsWith('BEGIN')) {
              sqlite.exec(sql);
              nextBaton = 'baton-session-1';
              activeBaton = nextBaton;
              results.push({
                type: 'ok',
                response: {
                  type: 'execute',
                  result: { cols: [], rows: [], affected_row_count: 0, last_insert_rowid: null }
                }
              });
              continue;
            }
            if (upper === 'COMMIT' || upper === 'ROLLBACK') {
              sqlite.exec(sql);
              results.push({
                type: 'ok',
                response: {
                  type: 'execute',
                  result: { cols: [], rows: [], affected_row_count: 0, last_insert_rowid: null }
                }
              });
              continue;
            }
            const args = Array.isArray(item.stmt.args) ? item.stmt.args.map(decodeArg) : [];
            const stmt = sqlite.prepare(sql);
            const colsMeta = stmt.columns();
            if (colsMeta.length > 0) {
              const rows = stmt.all(...args);
              results.push({
                type: 'ok',
                response: {
                  type: 'execute',
                  result: {
                    cols: colsMeta.map((c) => ({ name: c.name, decltype: c.type || null })),
                    rows: rows.map((row) => colsMeta.map((c) => encodeCell(row[c.name]))),
                    affected_row_count: 0,
                    last_insert_rowid: null
                  }
                }
              });
            } else {
              const info = stmt.run(...args);
              results.push({
                type: 'ok',
                response: {
                  type: 'execute',
                  result: {
                    cols: [],
                    rows: [],
                    affected_row_count: Number(info.changes ?? 0),
                    last_insert_rowid: info.lastInsertRowid != null ? String(info.lastInsertRowid) : null
                  }
                }
              });
            }
          } catch (err) {
            results.push({
              type: 'error',
              error: { message: err.message }
            });
          }
        }
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ baton: nextBaton, base_url: null, results }));
    });
  });

  return { server, sqlite, token: expectedToken };
}

test('Turso HTTP v2 pipeline adapter, /api/health, and HTTPS proxy cookie work end-to-end', async () => {
  assert.equal(normalizeTursoHttpUrl('libsql://demo-user.turso.io/'), 'https://demo-user.turso.io');
  assert.equal(normalizeTursoHttpUrl('turso://demo-user.turso.io'), 'https://demo-user.turso.io');

  const mockTurso = startMockTursoServer();
  await new Promise((resolve) => mockTurso.server.listen(0, '127.0.0.1', resolve));
  const tursoPort = mockTurso.server.address().port;
  const mockExportsDir = path.join(TEST_DIR, 'turso_exports');

  const appServer = createAppServer({
    tursoUrl: `http://127.0.0.1:${tursoPort}`,
    tursoAuthToken: mockTurso.token,
    exportsDir: mockExportsDir
  });

  try {
    await appServer.ready;
    await new Promise((resolve) => appServer.listen(0, '127.0.0.1', resolve));
    const appBaseUrl = `http://127.0.0.1:${appServer.address().port}`;

    const health = await reqJson(appBaseUrl, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);
    assert.equal(health.data.dbMode, 'turso');

    const setup = await reqJson(appBaseUrl, '/api/auth/setup', {
      method: 'POST',
      headers: { 'x-forwarded-proto': 'https' },
      body: JSON.stringify({ full_name: 'Cloud Owner', username: 'cloudowner', password: 'secret' })
    });
    assert.equal(setup.status, 201);
    const setCookieHeader = setup.headers.get('set-cookie') || '';
    assert.ok(setCookieHeader.includes('Secure'));
    const cookie = extractCookie(setup.headers);

    const proj = await reqJson(appBaseUrl, '/api/projects', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ name: 'Cloud Fest 2026', project_type: 'College' })
    });
    assert.equal(proj.status, 201);
    const projectId = proj.data.project.id;

    // Duplicate project name triggers UNIQUE constraint error through Turso error envelope -> HTTP 409
    const dupProj = await reqJson(appBaseUrl, '/api/projects', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ name: 'Cloud Fest 2026', project_type: 'College' })
    });
    assert.equal(dupProj.status, 409);

    // Seed sample + Undo (tests interactive Turso baton transaction!)
    const seedRes = await reqJson(appBaseUrl, `/api/projects/${projectId}/seed-sample`, {
      method: 'POST',
      headers: { Cookie: cookie }
    });
    assert.equal(seedRes.status, 200);
    assert.equal(seedRes.data.seeded, true);

    const undoRes = await reqJson(appBaseUrl, `/api/projects/${projectId}/undo`, {
      method: 'POST',
      headers: { Cookie: cookie }
    });
    assert.equal(undoRes.status, 200);
    assert.equal(undoRes.data.undone, true);

    const redoRes = await reqJson(appBaseUrl, `/api/projects/${projectId}/redo`, {
      method: 'POST',
      headers: { Cookie: cookie }
    });
    assert.equal(redoRes.status, 200);
    assert.equal(redoRes.data.redone, true);

    const regCsvRes = await fetch(`${appBaseUrl}/api/projects/${projectId}/export-registrations`, {
      headers: { Cookie: cookie }
    });
    assert.equal(regCsvRes.status, 200);
    const regCsvBuf = Buffer.from(await regCsvRes.arrayBuffer());
    assert.deepEqual(
      [regCsvBuf[0], regCsvBuf[1], regCsvBuf[2]],
      [0xef, 0xbb, 0xbf],
      'Registrations CSV export should include UTF-8 BOM bytes for Excel'
    );

    const evListRes = await reqJson(appBaseUrl, `/api/events?projectId=${projectId}`, {
      headers: { Cookie: cookie }
    });
    assert.equal(evListRes.status, 200);
    const firstEventId = evListRes.data.events[0].id;
    const prelimCsvRes = await fetch(`${appBaseUrl}/api/events/${firstEventId}/export`, {
      headers: { Cookie: cookie }
    });
    assert.equal(prelimCsvRes.status, 200);
    const prelimCsvBuf = Buffer.from(await prelimCsvRes.arrayBuffer());
    assert.deepEqual(
      [prelimCsvBuf[0], prelimCsvBuf[1], prelimCsvBuf[2]],
      [0xef, 0xbb, 0xbf],
      'Event prelims CSV export should include UTF-8 BOM bytes for Excel'
    );

    const indexHtml = await (await fetch(`${appBaseUrl}/`)).text();
    assert.ok(indexHtml.includes('id="reg-export-excel-btn"'));
    assert.ok(indexHtml.includes('id="reg-export-pdf-btn"'));
    assert.ok(indexHtml.includes('id="reg-ep-excel-btn"'));
    assert.ok(indexHtml.includes('id="reg-ep-pdf-btn"'));
    assert.ok(indexHtml.includes('id="reg-ep-sections"'));
    assert.ok(indexHtml.includes('id="reg-single-view-card"'));
    assert.ok(indexHtml.includes('id="reg-edit-card"'));
    assert.ok(indexHtml.includes('id="reg-ci-find-form"'));
    assert.ok(indexHtml.includes('id="tab-attendance-report"'));
    assert.ok(indexHtml.includes('id="home-attendance-box"'));
    assert.ok(indexHtml.includes('id="tab-results-winners"'));
    assert.ok(indexHtml.includes('id="home-winners-box"'));
    assert.ok(indexHtml.includes('id="admin-shell"'));
    assert.ok(indexHtml.includes('id="admin-sidebar"'));
    assert.ok(indexHtml.includes('id="event-admin-navigation"'));
    assert.ok(indexHtml.includes('id="registration-navigation"'));
    assert.ok(indexHtml.includes('id="profile-menu-toggle"'));
    assert.ok(indexHtml.includes('id="notifications-btn"'));
    assert.ok(indexHtml.includes('id="sidebar-collapse-btn"'));
    assert.ok(indexHtml.includes('id="sidebar-open-btn"'));
    assert.ok(indexHtml.includes('class="workspace-body"'));
    assert.ok(indexHtml.includes('id="ea-att-excel-btn"'));
    assert.ok(indexHtml.includes('id="ea-att-pdf-btn"'));

    const appJs = await (await fetch(`${appBaseUrl}/app.js`)).text();
    assert.ok(appJs.includes('function downloadExcelCsv('));
    assert.ok(appJs.includes('function downloadTableAsPdf('));
    assert.ok(appJs.includes('function exportRoundData('));
    assert.ok(appJs.includes('function renderRegEventParticipants('));
    assert.ok(appJs.includes('function getRegEventWiseData('));
    assert.ok(appJs.includes('function openSingleRegistrationView('));
    assert.ok(appJs.includes('function openEditRegistrationGroup('));
    assert.ok(appJs.includes('function renderRegCheckinPanel('));
    assert.ok(appJs.includes('function renderOwnerAttendanceReport('));
    assert.ok(appJs.includes('function renderOwnerScoreAndWinners('));
    assert.ok(appJs.includes('async function autoPickPrizeWinners('));

    const regHtml = await (await fetch(`${appBaseUrl}/register.html`)).text();
    assert.ok(!regHtml.includes('Student Quiz Portal'));
    assert.ok(!regHtml.includes('reg-quiz-link'));
    assert.ok(!regHtml.includes('confirmed-quiz-btn'));
    assert.ok(regHtml.includes('Your Registration Number:'));

    // Multi-event single form submission shares one submission_id + REG-xxx reg_number
    const ev2Res = await reqJson(appBaseUrl, '/api/events', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        project_id: projectId,
        name: 'Best Manager',
        min_team_size: 0,
        max_team_size: 2
      })
    });
    assert.equal(ev2Res.status, 201);
    const secondEventId = ev2Res.data.event.id;

    const multiRegRes = await reqJson(appBaseUrl, '/api/public/register', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        answers: {},
        event_teams: [
          { event_id: firstEventId, member_count: 1, participant_names: ['Team Alpha Lead'] },
          { event_id: secondEventId, member_count: 1, participant_names: ['BM Soloist'] }
        ]
      })
    });
    assert.equal(multiRegRes.status, 201);
    assert.equal(multiRegRes.data.registrations.length, 2);
    const subId1 = multiRegRes.data.registrations[0].submission_id;
    const subId2 = multiRegRes.data.registrations[1].submission_id;
    assert.ok(subId1 && subId1 === subId2, 'Multi-event rows from one submission share submission_id');
    const regNo1 = multiRegRes.data.registrations[0].reg_number;
    const regNo2 = multiRegRes.data.registrations[1].reg_number;
    assert.ok(regNo1.startsWith('REG-') && regNo1 === regNo2, 'Multi-event rows from one submission share one combined REG number');
    assert.equal(multiRegRes.data.registrations[0].lot_number, '');

    // Second public registration also succeeds cleanly with empty initial lot_number
    const multiRegRes2 = await reqJson(appBaseUrl, '/api/public/register', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        answers: {},
        event_teams: [
          { event_id: firstEventId, member_count: 1, participant_names: ['Second Team Lead'] }
        ]
      })
    });
    assert.equal(multiRegRes2.status, 201);
    assert.ok(multiRegRes2.data.registration.reg_number.startsWith('REG-'));
    assert.notEqual(multiRegRes2.data.registration.reg_number, regNo1);

    // Check-In flow: assign Lot No., Lot Name, Payment (GPAY), and Check-In -> Check-Out across group
    const checkInRes = await reqJson(appBaseUrl, `/api/registrations/${multiRegRes.data.registrations[0].id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        sync_group: true,
        lot_number: 'LOT-099',
        lot_name: 'Team Phoenix',
        payment_method: 'GPAY',
        checkin_status: 'CHECKED_IN'
      })
    });
    assert.equal(checkInRes.status, 200);
    assert.equal(checkInRes.data.registration.lot_name, 'Team Phoenix');
    assert.equal(checkInRes.data.registration.payment_method, 'GPAY');
    assert.equal(checkInRes.data.registration.checkin_status, 'CHECKED_IN');

    // Edit grouped submission (per-event member names + CASH + CHECKED_OUT)
    const editGroupRes = await reqJson(appBaseUrl, `/api/registrations/${multiRegRes.data.registrations[0].id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        lot_number: 'LOT-099',
        lot_name: 'Team Phoenix',
        payment_method: 'CASH',
        group_updates: [
          { id: multiRegRes.data.registrations[0].id, team_members: 'Edited Alpha 1, Edited Alpha 2', checkin_status: 'CHECKED_OUT' },
          { id: multiRegRes.data.registrations[1].id, team_members: 'Edited BM Lead', checkin_status: 'CHECKED_OUT' }
        ]
      })
    });
    assert.equal(editGroupRes.status, 200);
    const afterEditRegs = await reqJson(appBaseUrl, `/api/registrations?projectId=${projectId}`, {
      headers: { Cookie: cookie }
    });
    const editedRows = afterEditRegs.data.registrations.filter((r) => r.submission_id === subId1);
    assert.equal(editedRows.length, 2);
    assert.equal(editedRows[0].lot_number, 'LOT-099');
    assert.equal(editedRows[1].lot_number, 'LOT-099');
    assert.equal(editedRows[0].lot_name, 'Team Phoenix');
    assert.equal(editedRows[1].payment_method, 'CASH');
    assert.equal(editedRows[0].checkin_status, 'CHECKED_OUT');
    assert.equal(editedRows[0].team_members, 'Edited Alpha 1, Edited Alpha 2');
    assert.equal(editedRows[1].team_members, 'Edited BM Lead');

    // Owner Scores & Prize Winners API: scoreboard read, manual prize, and auto-prizes by score
    const scoreRegA = await reqJson(appBaseUrl, `/api/registrations/${multiRegRes.data.registrations[0].id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ prelim_score: 78 })
    });
    assert.equal(scoreRegA.status, 200);
    const scoreRegB = await reqJson(appBaseUrl, `/api/registrations/${multiRegRes2.data.registration.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ prelim_score: 94 })
    });
    assert.equal(scoreRegB.status, 200);

    const autoPrizeRes = await reqJson(appBaseUrl, `/api/events/${firstEventId}/auto-prizes`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: '{}'
    });
    assert.equal(autoPrizeRes.status, 200);
    assert.equal(autoPrizeRes.data.winners[0].registration_id, multiRegRes2.data.registration.id);
    assert.equal(autoPrizeRes.data.winners[0].prize_position, '1ST');
    assert.equal(autoPrizeRes.data.winners[1].registration_id, multiRegRes.data.registrations[0].id);
    assert.equal(autoPrizeRes.data.winners[1].prize_position, '2ND');

    const manualPrizeRes = await reqJson(appBaseUrl, `/api/registrations/${multiRegRes.data.registrations[1].id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ prize_position: '1ST', prize_note: 'Gold Medal' })
    });
    assert.equal(manualPrizeRes.status, 200);
    assert.equal(manualPrizeRes.data.registration.prize_position, '1ST');
    assert.equal(manualPrizeRes.data.registration.prize_note, 'Gold Medal');

    const scoreboardRes = await reqJson(appBaseUrl, `/api/scoreboard?projectId=${projectId}`, {
      headers: { Cookie: cookie }
    });
    assert.equal(scoreboardRes.status, 200);
    assert.ok(Array.isArray(scoreboardRes.data.events));
    assert.ok(Array.isArray(scoreboardRes.data.rounds));
    assert.ok(Array.isArray(scoreboardRes.data.roundScores));
    const sbTarget = scoreboardRes.data.registrations.find((r) => r.id === multiRegRes.data.registrations[1].id);
    assert.equal(sbTarget.prize_position, '1ST');
    assert.equal(sbTarget.prize_note, 'Gold Medal');

    const groupDelRes = await reqJson(appBaseUrl, `/api/registrations/${multiRegRes.data.registrations[0].id}?scope=group`, {
      method: 'DELETE',
      headers: { Cookie: cookie }
    });
    assert.equal(groupDelRes.status, 200);
    const afterDelRegs = await reqJson(appBaseUrl, `/api/registrations?projectId=${projectId}`, {
      headers: { Cookie: cookie }
    });
    assert.equal(
      afterDelRegs.data.registrations.some((r) => r.submission_id === subId1),
      false,
      'Group delete should remove all event rows in that submission'
    );
  } finally {
    await appServer.closeDb();
    await new Promise((resolve) => appServer.close(resolve));
    await new Promise((resolve) => mockTurso.server.close(resolve));
    mockTurso.sqlite.close();
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  }
});

test('Selected teams alone advance to later rounds and access their quizzes', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const setup = await reqJson(baseUrl, '/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ full_name: 'Round Owner', username: 'roundowner', password: 'secret' })
    });
    assert.equal(setup.status, 201);
    const ownerCookie = extractCookie(setup.headers);

    const projectRes = await reqJson(baseUrl, '/api/projects', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ name: 'Round Advancement Project', project_type: 'Department' })
    });
    assert.equal(projectRes.status, 201);
    const projectId = projectRes.data.project.id;

    const eventRes = await reqJson(baseUrl, '/api/events', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ project_id: projectId, code: 'ADV', name: 'Advancement Quiz', prelim_mode: 'ONLINE_QUIZ' })
    });
    assert.equal(eventRes.status, 201);
    const eventId = eventRes.data.event.id;

    const collegeRes = await reqJson(baseUrl, '/api/colleges', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ project_id: projectId, name: 'Advancement College', short_code: 'ADV-C', college_type: 'INTER_COLLEGE' })
    });
    assert.equal(collegeRes.status, 201);
    const collegeId = collegeRes.data.college.id;

    const selectedTeamRes = await reqJson(baseUrl, '/api/registrations', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ project_id: projectId, event_id: eventId, college_id: collegeId, participant_name: 'Selected Team' })
    });
    const pendingTeamRes = await reqJson(baseUrl, '/api/registrations', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ project_id: projectId, event_id: eventId, college_id: collegeId, participant_name: 'Pending Team' })
    });
    const rejectedTeamRes = await reqJson(baseUrl, '/api/registrations', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ project_id: projectId, event_id: eventId, college_id: collegeId, participant_name: 'Deselected Team' })
    });
    assert.equal(selectedTeamRes.status, 201);
    assert.equal(pendingTeamRes.status, 201);
    assert.equal(rejectedTeamRes.status, 201);
    const selectedTeam = selectedTeamRes.data.registration;
    const pendingTeam = pendingTeamRes.data.registration;
    const rejectedTeam = rejectedTeamRes.data.registration;

    const createRound = async (name) => reqJson(baseUrl, `/api/events/${eventId}/rounds`, {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ name, mode: 'ONLINE', max_score: 10 })
    });
    const createQuestion = async (roundId, questionText) => reqJson(baseUrl, `/api/events/${eventId}/questions`, {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({
        round_id: roundId,
        question_type: 'MCQ',
        question_text: questionText,
        option_a: 'Correct',
        option_b: 'Wrong',
        option_c: 'Wrong',
        option_d: 'Wrong',
        correct_option: 'A',
        marks: 10
      })
    });
    const setRoundStatus = async (roundId, status) => reqJson(baseUrl, `/api/rounds/${roundId}/status`, {
      method: 'PATCH',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ status })
    });
    const markSelection = async (roundId, registrationId, selectionStatus) => reqJson(baseUrl, `/api/rounds/${roundId}/selection`, {
      method: 'PATCH',
      headers: { Cookie: ownerCookie },
      body: JSON.stringify({ registration_id: registrationId, selection_status: selectionStatus })
    });

    const round1Res = await createRound('Round 1');
    assert.equal(round1Res.status, 201);
    const round1Id = round1Res.data.round.id;
    const roundList = await reqJson(baseUrl, `/api/events/${eventId}/rounds`, { headers: { Cookie: ownerCookie } });
    assert.equal(roundList.status, 200);
    assert.equal(roundList.data.rounds[0].id, round1Id);
    assert.equal(roundList.data.rounds[0].selected_count, 0);
    assert.equal((await createQuestion(round1Id, 'Round 1 question')).status, 201);

    const round1Scores = await reqJson(baseUrl, `/api/rounds/${round1Id}/scores`, { headers: { Cookie: ownerCookie } });
    assert.equal(round1Scores.status, 200);
    assert.deepEqual(new Set(round1Scores.data.scores.map((team) => team.id)), new Set([selectedTeam.id, pendingTeam.id, rejectedTeam.id]));

    assert.equal((await markSelection(round1Id, selectedTeam.id, 'SELECTED')).status, 200);
    assert.equal((await markSelection(round1Id, rejectedTeam.id, 'REJECTED')).status, 200);
    assert.equal((await setRoundStatus(round1Id, 'RUNNING')).status, 200);
    const round1PendingSession = await reqJson(
      baseUrl,
      `/api/quiz/session?projectId=${projectId}&roundId=${round1Id}&lot=${encodeURIComponent(pendingTeam.lot_number)}`
    );
    assert.equal(round1PendingSession.status, 200, 'Round 1 remains open to all event participants');

    const round2Res = await createRound('Round 2');
    assert.equal(round2Res.status, 201);
    const round2Id = round2Res.data.round.id;
    assert.equal((await createQuestion(round2Id, 'Round 2 question')).status, 201);

    const round2Scores = await reqJson(baseUrl, `/api/rounds/${round2Id}/scores`, { headers: { Cookie: ownerCookie } });
    assert.equal(round2Scores.status, 200);
    assert.deepEqual(round2Scores.data.scores.map((team) => team.id), [selectedTeam.id]);
    assert.equal((await markSelection(round2Id, pendingTeam.id, 'SELECTED')).status, 403);
    assert.equal((await markSelection(round2Id, rejectedTeam.id, 'SELECTED')).status, 403);
    assert.equal((await setRoundStatus(round2Id, 'RUNNING')).status, 200);

    const selectedSession = await reqJson(
      baseUrl,
      `/api/quiz/session?projectId=${projectId}&roundId=${round2Id}&lot=${encodeURIComponent(selectedTeam.lot_number)}`
    );
    assert.equal(selectedSession.status, 200);
    assert.equal(selectedSession.data.questions.length, 1);

    for (const route of [
      `/api/quiz/session?projectId=${projectId}&roundId=${round2Id}&lot=${encodeURIComponent(pendingTeam.lot_number)}`,
      `/api/quiz/session?projectId=${projectId}&roundId=${round2Id}&lot=${encodeURIComponent(rejectedTeam.lot_number)}`,
      `/api/quiz/session?projectId=${projectId}&eventId=${eventId}&lot=${encodeURIComponent(pendingTeam.lot_number)}`,
      `/api/quiz/session?projectId=${projectId}&lot=${encodeURIComponent(pendingTeam.lot_number)}`
    ]) {
      assert.equal((await reqJson(baseUrl, route)).status, 403);
    }

    const blockedRoundSubmit = await reqJson(baseUrl, '/api/quiz/submit', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        round_id: round2Id,
        lot_number: pendingTeam.lot_number,
        answers: {},
        time_taken_seconds: 5
      })
    });
    assert.equal(blockedRoundSubmit.status, 403);

    const blockedLegacySubmit = await reqJson(baseUrl, '/api/quiz/submit', {
      method: 'POST',
      body: JSON.stringify({ project_id: projectId, lot_number: pendingTeam.lot_number, answers: {} })
    });
    assert.equal(blockedLegacySubmit.status, 400);

    assert.equal((await markSelection(round2Id, selectedTeam.id, 'SELECTED')).status, 200);
    const round3Res = await createRound('Round 3');
    assert.equal(round3Res.status, 201);
    const round3Scores = await reqJson(baseUrl, `/api/rounds/${round3Res.data.round.id}/scores`, { headers: { Cookie: ownerCookie } });
    assert.equal(round3Scores.status, 200);
    assert.deepEqual(round3Scores.data.scores.map((team) => team.id), [selectedTeam.id]);
  } finally {
    await server.closeDb();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  }
});
