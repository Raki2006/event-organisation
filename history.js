const MAX_HISTORY_ENTRIES = 50;

function captureProjectSnapshot(db, projectId) {
  const events = db.prepare('SELECT * FROM events WHERE project_id = ? ORDER BY id ASC').all(projectId);
  const colleges = db.prepare('SELECT * FROM colleges WHERE project_id = ? ORDER BY id ASC').all(projectId);
  const registrations = db.prepare('SELECT * FROM registrations WHERE project_id = ? ORDER BY id ASC').all(projectId);
  const quizQuestions = db.prepare(`
    SELECT q.*
    FROM quiz_questions q
    JOIN events e ON e.id = q.event_id
    WHERE e.project_id = ?
    ORDER BY q.id ASC
  `).all(projectId);
  const quizSubmissions = db.prepare(`
    SELECT s.*
    FROM quiz_submissions s
    JOIN events e ON e.id = s.event_id
    WHERE e.project_id = ?
    ORDER BY s.id ASC
  `).all(projectId);

  const contentBoxes = db.prepare('SELECT * FROM content_boxes WHERE project_id = ? ORDER BY id ASC').all(projectId);
  const registrationFields = db.prepare('SELECT * FROM registration_fields WHERE project_id = ? ORDER BY sort_order ASC, id ASC').all(projectId);
  const eventAttendance = db.prepare('SELECT * FROM event_attendance WHERE project_id = ? ORDER BY id ASC').all(projectId);
  const eventRounds = db.prepare('SELECT * FROM event_rounds WHERE project_id = ? ORDER BY sort_order ASC, id ASC').all(projectId);
  const roundScores = db.prepare('SELECT * FROM round_scores WHERE project_id = ? ORDER BY id ASC').all(projectId);

  return { events, colleges, registrations, quizQuestions, quizSubmissions, contentBoxes, registrationFields, eventAttendance, eventRounds, roundScores };
}

function restoreProjectSnapshot(db, projectId, snapshot) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM round_scores WHERE project_id = ?').run(projectId);
    db.prepare('DELETE FROM event_attendance WHERE project_id = ?').run(projectId);
    db.prepare('DELETE FROM registration_fields WHERE project_id = ?').run(projectId);
    db.prepare('DELETE FROM content_boxes WHERE project_id = ?').run(projectId);
    db.prepare('DELETE FROM registrations WHERE project_id = ?').run(projectId);
    db.prepare('DELETE FROM event_rounds WHERE project_id = ?').run(projectId);
    db.prepare('DELETE FROM events WHERE project_id = ?').run(projectId);
    db.prepare('DELETE FROM colleges WHERE project_id = ?').run(projectId);

    const insertEvent = db.prepare(`
      INSERT INTO events (id, project_id, code, name, category, prelim_mode, team_size, min_team_size, max_team_size, prelim_datetime, venue, max_score, qualifiers_limit, quiz_duration_minutes, rules, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const ev of snapshot.events) {
      insertEvent.run(
        ev.id, ev.project_id, ev.code, ev.name, ev.category, ev.prelim_mode, ev.team_size,
        ev.min_team_size ?? 1, ev.max_team_size ?? ev.team_size ?? 1,
        ev.prelim_datetime, ev.venue, ev.max_score, ev.qualifiers_limit,
        ev.quiz_duration_minutes, ev.rules, ev.status, ev.created_at
      );
    }

    const insertRound = db.prepare(`
      INSERT INTO event_rounds (id, project_id, event_id, name, mode, status, shuffle_questions, shuffle_options, duration_minutes, max_score, sort_order, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const rnd of (snapshot.eventRounds || [])) {
      insertRound.run(
        rnd.id, rnd.project_id, rnd.event_id, rnd.name, rnd.mode, rnd.status || 'NOT_STARTED', rnd.shuffle_questions,
        rnd.shuffle_options, rnd.duration_minutes, rnd.max_score, rnd.sort_order, rnd.created_at
      );
    }

    const insertCollege = db.prepare(`
      INSERT INTO colleges (id, project_id, name, short_code, college_type, coordinator_name, coordinator_phone, city, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const c of snapshot.colleges) {
      insertCollege.run(
        c.id, c.project_id, c.name, c.short_code, c.college_type,
        c.coordinator_name, c.coordinator_phone, c.city, c.created_at
      );
    }

    const insertReg = db.prepare(`
      INSERT INTO registrations (id, project_id, lot_number, event_id, college_id, participant_name, team_members, department, phone, email, custom_answers_json, checkin_status, prelim_score, tie_breaker_score, remarks, qualification_status, manual_override, quiz_submitted_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const r of snapshot.registrations) {
      insertReg.run(
        r.id, r.project_id, r.lot_number, r.event_id, r.college_id, r.participant_name,
        r.team_members, r.department, r.phone, r.email, r.custom_answers_json || '{}', r.checkin_status,
        r.prelim_score, r.tie_breaker_score, r.remarks, r.qualification_status,
        r.manual_override, r.quiz_submitted_at, r.created_at
      );
    }

    const insertQuestion = db.prepare(`
      INSERT INTO quiz_questions (id, event_id, round_id, question_type, question_text, option_a, option_b, option_c, option_d, correct_option, marks, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const q of snapshot.quizQuestions) {
      insertQuestion.run(
        q.id, q.event_id, q.round_id ?? null, q.question_type || 'MCQ', q.question_text, q.option_a, q.option_b, q.option_c, q.option_d,
        q.correct_option, q.marks, q.created_at
      );
    }

    const insertSubmission = db.prepare(`
      INSERT INTO quiz_submissions (id, registration_id, event_id, answers_json, correct_count, total_questions, score, time_taken_seconds, submitted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const s of snapshot.quizSubmissions) {
      insertSubmission.run(
        s.id, s.registration_id, s.event_id, s.answers_json, s.correct_count,
        s.total_questions, s.score, s.time_taken_seconds, s.submitted_at
      );
    }

    const insertContentBox = db.prepare(`
      INSERT INTO content_boxes (id, project_id, title, content, show_on_register_link, created_by, updated_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const box of (snapshot.contentBoxes || [])) {
      insertContentBox.run(
        box.id, box.project_id, box.title, box.content, box.show_on_register_link,
        box.created_by, box.updated_at, box.created_at
      );
    }

    const insertRegField = db.prepare(`
      INSERT INTO registration_fields (id, project_id, label, field_type, placeholder, options_json, min_value, max_value, required, sort_order, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const f of (snapshot.registrationFields || [])) {
      insertRegField.run(
        f.id, f.project_id, f.label, f.field_type, f.placeholder,
        f.options_json, f.min_value ?? null, f.max_value ?? null, f.required, f.sort_order, f.created_at
      );
    }

    const insertAttendance = db.prepare(`
      INSERT INTO event_attendance (id, project_id, event_id, registration_id, status, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const att of (snapshot.eventAttendance || [])) {
      insertAttendance.run(
        att.id, att.project_id, att.event_id, att.registration_id, att.status, att.updated_by, att.updated_at
      );
    }

    const insertRoundScore = db.prepare(`
      INSERT INTO round_scores (id, project_id, event_id, round_id, registration_id, score, selection_status, remarks, answers_json, correct_count, total_questions, time_taken_seconds, submitted_at, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const rs of (snapshot.roundScores || [])) {
      insertRoundScore.run(
        rs.id, rs.project_id, rs.event_id, rs.round_id, rs.registration_id, rs.score,
        rs.selection_status || 'PENDING', rs.remarks,
        rs.answers_json || '{}', rs.correct_count || 0, rs.total_questions || 0,
        rs.time_taken_seconds || 0, rs.submitted_at, rs.updated_by || '', rs.updated_at
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function recordUndoCheckpoint(db, projectId, actionLabel, beforeSnapshot) {
  db.prepare("DELETE FROM project_history WHERE project_id = ? AND stack_type = 'REDO'").run(projectId);
  db.prepare(`
    INSERT INTO project_history (project_id, stack_type, action_label, snapshot_json)
    VALUES (?, 'UNDO', ?, ?)
  `).run(projectId, actionLabel, JSON.stringify(beforeSnapshot));

  const count = db.prepare("SELECT COUNT(*) AS count FROM project_history WHERE project_id = ? AND stack_type = 'UNDO'").get(projectId).count;
  if (count > MAX_HISTORY_ENTRIES) {
    db.prepare(`
      DELETE FROM project_history
      WHERE id IN (
        SELECT id FROM project_history
        WHERE project_id = ? AND stack_type = 'UNDO'
        ORDER BY id ASC
        LIMIT ?
      )
    `).run(projectId, count - MAX_HISTORY_ENTRIES);
  }
}

function getHistoryStatus(db, projectId) {
  const undoRow = db.prepare(`
    SELECT action_label FROM project_history
    WHERE project_id = ? AND stack_type = 'UNDO'
    ORDER BY id DESC LIMIT 1
  `).get(projectId);
  const redoRow = db.prepare(`
    SELECT action_label FROM project_history
    WHERE project_id = ? AND stack_type = 'REDO'
    ORDER BY id DESC LIMIT 1
  `).get(projectId);
  const undoCount = db.prepare("SELECT COUNT(*) AS count FROM project_history WHERE project_id = ? AND stack_type = 'UNDO'").get(projectId).count;
  const redoCount = db.prepare("SELECT COUNT(*) AS count FROM project_history WHERE project_id = ? AND stack_type = 'REDO'").get(projectId).count;

  return {
    undoCount,
    redoCount,
    nextUndoLabel: undoRow ? undoRow.action_label : '',
    nextRedoLabel: redoRow ? redoRow.action_label : ''
  };
}

function stepHistory(db, projectId, fromStack, toStack) {
  const entry = db.prepare(`
    SELECT * FROM project_history
    WHERE project_id = ? AND stack_type = ?
    ORDER BY id DESC LIMIT 1
  `).get(projectId, fromStack);

  if (!entry) return null;

  const currentSnapshot = captureProjectSnapshot(db, projectId);
  const targetSnapshot = JSON.parse(entry.snapshot_json);

  restoreProjectSnapshot(db, projectId, targetSnapshot);
  db.prepare('DELETE FROM project_history WHERE id = ?').run(entry.id);
  db.prepare(`
    INSERT INTO project_history (project_id, stack_type, action_label, snapshot_json)
    VALUES (?, ?, ?, ?)
  `).run(projectId, toStack, entry.action_label, JSON.stringify(currentSnapshot));

  return {
    actionLabel: entry.action_label,
    history: getHistoryStatus(db, projectId)
  };
}

function performUndo(db, projectId) {
  return stepHistory(db, projectId, 'UNDO', 'REDO');
}

function performRedo(db, projectId) {
  return stepHistory(db, projectId, 'REDO', 'UNDO');
}

module.exports = {
  captureProjectSnapshot,
  recordUndoCheckpoint,
  getHistoryStatus,
  performUndo,
  performRedo
};
