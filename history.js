const MAX_HISTORY_ENTRIES = 50;

async function captureProjectSnapshot(db, projectId) {
  const events = await db.all('SELECT * FROM events WHERE project_id = ? ORDER BY id ASC', projectId);
  const colleges = await db.all('SELECT * FROM colleges WHERE project_id = ? ORDER BY id ASC', projectId);
  const registrations = await db.all('SELECT * FROM registrations WHERE project_id = ? ORDER BY id ASC', projectId);
  const quizQuestions = await db.all(
    `SELECT q.*
     FROM quiz_questions q
     JOIN events e ON e.id = q.event_id
     WHERE e.project_id = ?
     ORDER BY q.id ASC`,
    projectId
  );
  const quizSubmissions = await db.all(
    `SELECT s.*
     FROM quiz_submissions s
     JOIN events e ON e.id = s.event_id
     WHERE e.project_id = ?
     ORDER BY s.id ASC`,
    projectId
  );

  const contentBoxes = await db.all('SELECT * FROM content_boxes WHERE project_id = ? ORDER BY id ASC', projectId);
  const registrationFields = await db.all(
    'SELECT * FROM registration_fields WHERE project_id = ? ORDER BY sort_order ASC, id ASC',
    projectId
  );
  const eventAttendance = await db.all('SELECT * FROM event_attendance WHERE project_id = ? ORDER BY id ASC', projectId);
  const eventRounds = await db.all('SELECT * FROM event_rounds WHERE project_id = ? ORDER BY sort_order ASC, id ASC', projectId);
  const roundScores = await db.all('SELECT * FROM round_scores WHERE project_id = ? ORDER BY id ASC', projectId);

  return { events, colleges, registrations, quizQuestions, quizSubmissions, contentBoxes, registrationFields, eventAttendance, eventRounds, roundScores };
}

async function restoreProjectSnapshot(db, projectId, snapshot) {
  await db.transaction(async (tx) => {
    await tx.run('DELETE FROM round_scores WHERE project_id = ?', projectId);
    await tx.run('DELETE FROM event_attendance WHERE project_id = ?', projectId);
    await tx.run('DELETE FROM registration_fields WHERE project_id = ?', projectId);
    await tx.run('DELETE FROM content_boxes WHERE project_id = ?', projectId);
    await tx.run('DELETE FROM registrations WHERE project_id = ?', projectId);
    await tx.run('DELETE FROM event_rounds WHERE project_id = ?', projectId);
    await tx.run('DELETE FROM events WHERE project_id = ?', projectId);
    await tx.run('DELETE FROM colleges WHERE project_id = ?', projectId);

    const insertEventSql = `
      INSERT INTO events (id, project_id, code, name, category, prelim_mode, team_size, min_team_size, max_team_size, prelim_datetime, venue, max_score, qualifiers_limit, quiz_duration_minutes, rules, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    for (const ev of snapshot.events) {
      await tx.run(
        insertEventSql,
        ev.id, ev.project_id, ev.code, ev.name, ev.category, ev.prelim_mode, ev.team_size,
        ev.min_team_size ?? 1, ev.max_team_size ?? ev.team_size ?? 1,
        ev.prelim_datetime, ev.venue, ev.max_score, ev.qualifiers_limit,
        ev.quiz_duration_minutes, ev.rules, ev.status, ev.created_at
      );
    }

    const insertRoundSql = `
      INSERT INTO event_rounds (id, project_id, event_id, name, mode, status, shuffle_questions, shuffle_options, duration_minutes, max_score, sort_order, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    for (const rnd of (snapshot.eventRounds || [])) {
      await tx.run(
        insertRoundSql,
        rnd.id, rnd.project_id, rnd.event_id, rnd.name, rnd.mode, rnd.status || 'NOT_STARTED', rnd.shuffle_questions,
        rnd.shuffle_options, rnd.duration_minutes, rnd.max_score, rnd.sort_order, rnd.created_at
      );
    }

    const insertCollegeSql = `
      INSERT INTO colleges (id, project_id, name, short_code, college_type, coordinator_name, coordinator_phone, city, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    for (const c of snapshot.colleges) {
      await tx.run(
        insertCollegeSql,
        c.id, c.project_id, c.name, c.short_code, c.college_type,
        c.coordinator_name, c.coordinator_phone, c.city, c.created_at
      );
    }

    const insertRegSql = `
      INSERT INTO registrations (id, project_id, reg_number, lot_number, lot_name, submission_id, event_id, college_id, participant_name, team_members, department, phone, email, custom_answers_json, payment_method, checkin_status, checked_in_at, checked_out_at, prelim_score, tie_breaker_score, remarks, qualification_status, manual_override, prize_position, prize_note, quiz_submitted_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    for (const r of snapshot.registrations) {
      await tx.run(
        insertRegSql,
        r.id, r.project_id, r.reg_number || '', r.lot_number || '', r.lot_name || '', r.submission_id ?? null, r.event_id, r.college_id, r.participant_name,
        r.team_members, r.department, r.phone, r.email, r.custom_answers_json || '{}', r.payment_method || '', r.checkin_status,
        r.checked_in_at ?? null, r.checked_out_at ?? null,
        r.prelim_score, r.tie_breaker_score, r.remarks, r.qualification_status,
        r.manual_override, r.prize_position || '', r.prize_note || '', r.quiz_submitted_at, r.created_at
      );
    }

    const insertQuestionSql = `
      INSERT INTO quiz_questions (id, event_id, round_id, question_type, question_text, option_a, option_b, option_c, option_d, correct_option, marks, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    for (const q of snapshot.quizQuestions) {
      await tx.run(
        insertQuestionSql,
        q.id, q.event_id, q.round_id ?? null, q.question_type || 'MCQ', q.question_text, q.option_a, q.option_b, q.option_c, q.option_d,
        q.correct_option, q.marks, q.created_at
      );
    }

    const insertSubmissionSql = `
      INSERT INTO quiz_submissions (id, registration_id, event_id, answers_json, correct_count, total_questions, score, time_taken_seconds, submitted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    for (const s of snapshot.quizSubmissions) {
      await tx.run(
        insertSubmissionSql,
        s.id, s.registration_id, s.event_id, s.answers_json, s.correct_count,
        s.total_questions, s.score, s.time_taken_seconds, s.submitted_at
      );
    }

    const insertContentBoxSql = `
      INSERT INTO content_boxes (id, project_id, title, content, show_on_register_link, created_by, updated_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `;
    for (const box of (snapshot.contentBoxes || [])) {
      await tx.run(
        insertContentBoxSql,
        box.id, box.project_id, box.title, box.content, box.show_on_register_link,
        box.created_by, box.updated_at, box.created_at
      );
    }

    const insertRegFieldSql = `
      INSERT INTO registration_fields (id, project_id, label, field_type, placeholder, options_json, min_value, max_value, required, sort_order, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    for (const f of (snapshot.registrationFields || [])) {
      await tx.run(
        insertRegFieldSql,
        f.id, f.project_id, f.label, f.field_type, f.placeholder,
        f.options_json, f.min_value ?? null, f.max_value ?? null, f.required, f.sort_order, f.created_at
      );
    }

    const insertAttendanceSql = `
      INSERT INTO event_attendance (id, project_id, event_id, registration_id, status, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `;
    for (const att of (snapshot.eventAttendance || [])) {
      await tx.run(
        insertAttendanceSql,
        att.id, att.project_id, att.event_id, att.registration_id, att.status, att.updated_by, att.updated_at
      );
    }

    const insertRoundScoreSql = `
      INSERT INTO round_scores (id, project_id, event_id, round_id, registration_id, score, selection_status, remarks, answers_json, correct_count, total_questions, time_taken_seconds, submitted_at, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    for (const rs of (snapshot.roundScores || [])) {
      await tx.run(
        insertRoundScoreSql,
        rs.id, rs.project_id, rs.event_id, rs.round_id, rs.registration_id, rs.score,
        rs.selection_status || 'PENDING', rs.remarks,
        rs.answers_json || '{}', rs.correct_count || 0, rs.total_questions || 0,
        rs.time_taken_seconds || 0, rs.submitted_at, rs.updated_by || '', rs.updated_at
      );
    }
  });
}

async function recordUndoCheckpoint(db, projectId, actionLabel, beforeSnapshot) {
  await db.run("DELETE FROM project_history WHERE project_id = ? AND stack_type = 'REDO'", projectId);
  await db.run(
    `INSERT INTO project_history (project_id, stack_type, action_label, snapshot_json)
     VALUES (?, 'UNDO', ?, ?)`,
    projectId,
    actionLabel,
    JSON.stringify(beforeSnapshot)
  );

  const countRow = await db.get(
    "SELECT COUNT(*) AS count FROM project_history WHERE project_id = ? AND stack_type = 'UNDO'",
    projectId
  );
  const count = Number(countRow?.count || 0);
  if (count > MAX_HISTORY_ENTRIES) {
    await db.run(
      `DELETE FROM project_history
       WHERE id IN (
         SELECT id FROM project_history
         WHERE project_id = ? AND stack_type = 'UNDO'
         ORDER BY id ASC
         LIMIT ?
       )`,
      projectId,
      count - MAX_HISTORY_ENTRIES
    );
  }
}

async function getHistoryStatus(db, projectId) {
  const undoRow = await db.get(
    `SELECT action_label FROM project_history
     WHERE project_id = ? AND stack_type = 'UNDO'
     ORDER BY id DESC LIMIT 1`,
    projectId
  );
  const redoRow = await db.get(
    `SELECT action_label FROM project_history
     WHERE project_id = ? AND stack_type = 'REDO'
     ORDER BY id DESC LIMIT 1`,
    projectId
  );
  const undoCountRow = await db.get(
    "SELECT COUNT(*) AS count FROM project_history WHERE project_id = ? AND stack_type = 'UNDO'",
    projectId
  );
  const redoCountRow = await db.get(
    "SELECT COUNT(*) AS count FROM project_history WHERE project_id = ? AND stack_type = 'REDO'",
    projectId
  );

  return {
    undoCount: Number(undoCountRow?.count || 0),
    redoCount: Number(redoCountRow?.count || 0),
    nextUndoLabel: undoRow ? undoRow.action_label : '',
    nextRedoLabel: redoRow ? redoRow.action_label : ''
  };
}

async function stepHistory(db, projectId, fromStack, toStack) {
  const entry = await db.get(
    `SELECT * FROM project_history
     WHERE project_id = ? AND stack_type = ?
     ORDER BY id DESC LIMIT 1`,
    projectId,
    fromStack
  );

  if (!entry) return null;

  const currentSnapshot = await captureProjectSnapshot(db, projectId);
  const targetSnapshot = JSON.parse(entry.snapshot_json);

  await restoreProjectSnapshot(db, projectId, targetSnapshot);
  await db.run('DELETE FROM project_history WHERE id = ?', entry.id);
  await db.run(
    `INSERT INTO project_history (project_id, stack_type, action_label, snapshot_json)
     VALUES (?, ?, ?, ?)`,
    projectId,
    toStack,
    entry.action_label,
    JSON.stringify(currentSnapshot)
  );

  return {
    actionLabel: entry.action_label,
    history: await getHistoryStatus(db, projectId)
  };
}

async function performUndo(db, projectId) {
  return stepHistory(db, projectId, 'UNDO', 'REDO');
}

async function performRedo(db, projectId) {
  return stepHistory(db, projectId, 'REDO', 'UNDO');
}

module.exports = {
  captureProjectSnapshot,
  recordUndoCheckpoint,
  getHistoryStatus,
  performUndo,
  performRedo
};
