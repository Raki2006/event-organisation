const state = {
  currentAdmin: null,
  activeProjectId: null,
  activeProject: null,
  projects: [],
  admins: [],
  regFields: [],
  contentBoxes: [],
  registrationConfirmation: null,
  overview: null,
  events: [],
  colleges: [],
  registrations: [],
  shortlistRows: [],
  eaParticipants: [],
  eaCounts: { total: 0, present: 0, absent: 0, registered: 0 },
  eaRounds: [],
  eaActiveSection: 'overview',
  eaActiveRoundId: null,
  eaRoundScores: [],
  eaQuestions: [],
  regActiveSection: 'link',
  selectedWorkspaceEventId: null,
  scoreboard: { events: [], rounds: [], roundScores: [], fields: [], registrations: [] }
};

function isOwner() {
  return Boolean(state.currentAdmin && state.currentAdmin.role === 'OWNER');
}

function isRegAdmin() {
  return Boolean(state.currentAdmin && state.currentAdmin.role === 'REG_ADMIN');
}

function isEventAdmin() {
  return Boolean(state.currentAdmin && state.currentAdmin.role === 'EVENT_ADMIN');
}

function getActiveWorkspaceEventId() {
  return isEventAdmin()
    ? Number(state.currentAdmin?.event_id || 0)
    : Number(state.selectedWorkspaceEventId || 0);
}

function canEditRegistrations() {
  return isOwner() || isRegAdmin();
}

function canEditOwnerOnly() {
  return isOwner();
}

function canAccessTab(tabName) {
  if (isOwner()) return true;
  if (isEventAdmin()) return tabName === 'event-workspace';
  if (isRegAdmin()) return tabName === 'registrations';
  return state.currentAdmin?.role === 'VIEWER' && tabName === 'registrations';
}

function getAdminRoleLabel(admin = state.currentAdmin) {
  if (!admin) return 'Administrator';
  const roleMap = {
    OWNER: 'Owner · Full access',
    REG_ADMIN: 'Registration admin',
    EVENT_ADMIN: 'Event admin',
    VIEWER: 'Viewer · Read only'
  };
  return roleMap[admin.role] || admin.role;
}

function updateAdminHeader(pageTitle) {
  const activePanel = document.querySelector('.tab-panel.active');
  const activeTab = state.activeProjectId && activePanel ? activePanel.id.replace(/^tab-/, '') : '';
  const pageTitles = {
    overview: 'Overview',
    admins: 'Admins & Links',
    events: 'Events & Workspaces',
    registrations: 'Registration Desk',
    shortlist: 'Scoring & Shortlist',
    'attendance-report': 'Attendance',
    'results-winners': 'Scores & Winners',
    'event-workspace': 'Event Workspace'
  };
  const title = pageTitle || pageTitles[activeTab] || 'Projects';
  const heading = document.getElementById('header-page-title');
  const breadcrumb = document.getElementById('breadcrumb-page');
  const projectWrap = document.getElementById('breadcrumb-project-wrap');
  if (heading) heading.textContent = title;
  if (breadcrumb) breadcrumb.textContent = title;
  if (projectWrap) projectWrap.classList.toggle('hidden', !state.activeProjectId);
  renderAdminNotifications();
}

function updateAdminSidebar() {
  const activePanel = document.querySelector('.tab-panel.active');
  const activeTab = state.activeProjectId && activePanel ? activePanel.id.replace(/^tab-/, '') : '';
  const activeNavTab = activeTab === 'event-workspace' ? 'events' : activeTab;

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === activeNavTab);
  });
  const projectsNav = document.getElementById('nav-projects');
  if (projectsNav) projectsNav.classList.toggle('active', !state.activeProjectId);
  if (!state.activeProjectId) {
    document.querySelectorAll('#admin-primary-nav .tab-btn').forEach((btn) => btn.classList.add('hidden'));
  }

  const primaryNav = document.getElementById('admin-primary-nav');
  const primaryCaption = document.getElementById('admin-primary-nav-caption');
  const showEventNavigation = activeTab === 'event-workspace' && (isOwner() || isEventAdmin());
  const showRegistrationNavigation = activeTab === 'registrations' && !isEventAdmin();
  document.getElementById('event-admin-navigation')?.classList.toggle('hidden', !showEventNavigation);
  document.getElementById('registration-navigation')?.classList.toggle('hidden', !showRegistrationNavigation);
  primaryNav?.classList.toggle('hidden', isEventAdmin());
  primaryCaption?.classList.toggle('hidden', isEventAdmin());
  document.getElementById('nav-projects')?.classList.toggle('hidden', Boolean(state.activeProjectId) || isEventAdmin());
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeExportFilename(name) {
  return String(name || 'export')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'export';
}

function csvEscapeCell(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function downloadExcelCsv(filename, headers, rows) {
  if (!rows || !rows.length) {
    showToast('No saved data to export yet', true);
    return;
  }
  const csvLines = [
    headers.map(csvEscapeCell).join(','),
    ...rows.map((row) => row.map(csvEscapeCell).join(','))
  ];
  const csvContent = '\uFEFF' + csvLines.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const safeName = filename.toLowerCase().endsWith('.csv') ? filename : `${sanitizeExportFilename(filename)}.csv`;
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Excel file (${safeName}) downloaded`);
}

function downloadTableAsPdf(title, subtitle, headers, rows) {
  if (!rows || !rows.length) {
    showToast('No saved data to export yet', true);
    return;
  }
  const thHtml = headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
  const bodyHtml = rows
    .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell ?? '-')}</td>`).join('')}</tr>`)
    .join('');
  const generatedAt = new Date().toLocaleString();
  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: auto; margin: 12mm; }
    body { font-family: Arial, Helvetica, sans-serif; color: #111827; margin: 0; padding: 8px; }
    h1 { font-size: 16pt; margin: 0 0 4px; }
    .sub { font-size: 9.5pt; color: #4b5563; margin: 0 0 12px; }
    table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: top; word-break: break-word; }
    th { background: #f1f5f9; font-weight: 700; }
    tr:nth-child(even) td { background: #f8fafc; }
    thead { display: table-header-group; }
  </style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <p class="sub">${escapeHtml(subtitle || '')}${subtitle ? ' • ' : ''}Generated: ${escapeHtml(generatedAt)} • Total rows: ${rows.length}</p>
  <table>
    <thead><tr>${thHtml}</tr></thead>
    <tbody>${bodyHtml}</tbody>
  </table>
</body>
</html>`;

  const oldFrame = document.getElementById('pdf-export-frame');
  if (oldFrame) oldFrame.remove();

  const frame = document.createElement('iframe');
  frame.id = 'pdf-export-frame';
  frame.style.position = 'fixed';
  frame.style.right = '0';
  frame.style.bottom = '0';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  document.body.appendChild(frame);

  const doc = frame.contentDocument || frame.contentWindow.document;
  doc.open();
  doc.write(html);
  doc.close();

  const triggerPrint = () => {
    try {
      frame.contentWindow.focus();
      frame.contentWindow.print();
    } catch (err) {
      showToast('Unable to open PDF print dialog', true);
    }
  };
  setTimeout(triggerPrint, 120);
}

function formatSelectionExportLabel(status) {
  if (status === 'SELECTED') return 'Selected (✓)';
  if (status === 'REJECTED' || status === 'NOT_SELECTED') return 'Not Selected (✗)';
  return 'Pending';
}

function getRegEventWiseData() {
  const registrations = state.registrations || [];
  const allEvents = state.events || [];
  const fields = (state.regFields || []).filter((f) => f.field_type !== 'EVENT_TEAM');
  const evFilter = document.getElementById('reg-ep-event-filter')?.value || '';
  const searchVal = (document.getElementById('reg-ep-search')?.value || '').trim().toLowerCase();

  const matchesSearch = (r, evName = '') => {
    if (!searchVal) return true;
    const answersText = r.custom_answers ? Object.values(r.custom_answers).join(' ') : '';
    const haystack = `${r.lot_number || ''} ${evName || r.event_name || ''} ${r.event_code || ''} ${r.college_name || ''} ${r.participant_name || ''} ${r.team_members || ''} ${answersText}`.toLowerCase();
    return haystack.includes(searchVal);
  };

  const targetEvents = evFilter
    ? allEvents.filter((ev) => String(ev.id) === String(evFilter))
    : allEvents;

  const sections = targetEvents.map((ev) => {
    const rows = registrations.filter(
      (r) => Number(r.event_id) === Number(ev.id) && matchesSearch(r, ev.name)
    );
    return { event: ev, rows };
  });

  if (!evFilter) {
    const generalRows = registrations.filter(
      (r) => !r.event_id && (r.team_members || r.participant_name) && matchesSearch(r, 'General')
    );
    if (generalRows.length) {
      sections.push({
        event: { id: 0, name: 'General / Unassigned', code: 'REG' },
        rows: generalRows
      });
    }
  }

  return { sections, fields };
}

function getEventParticipantCollegeName(r, fields) {
  if (r.college_name) return r.college_name;
  const collegeField = (fields || []).find((f) => /college|institution|school|department|dept/i.test(f.label || '')) || (fields || [])[0];
  if (collegeField && r.custom_answers && r.custom_answers[String(collegeField.id)]) {
    return r.custom_answers[String(collegeField.id)];
  }
  return '-';
}

function getRegEventParticipantRowCells(r, fields) {
  const collegeName = getEventParticipantCollegeName(r, fields);
  const membersText = r.team_members || r.participant_name || '-';
  return [
    r.reg_number || r.lot_number || '-',
    collegeName,
    membersText
  ];
}

function exportSingleRegEventParticipants(eventId, format) {
  const { sections, fields } = getRegEventWiseData();
  const section = sections.find((s) => Number(s.event.id) === Number(eventId));
  if (!section) return;
  const headers = ['Registration No.', 'College Name', 'Members'];
  const rows = section.rows.map((r) => getRegEventParticipantRowCells(r, fields));
  const ev = section.event;
  if (format === 'excel') {
    downloadExcelCsv(`${sanitizeExportFilename(ev.code || ev.name)}_participants.csv`, headers, rows);
  } else {
    downloadTableAsPdf(
      `${ev.name}${ev.code ? ` (${ev.code})` : ''} — Participants`,
      `${state.activeProject?.name || 'Event'} • Total: ${rows.length}`,
      headers,
      rows
    );
  }
}

function buildRegEventParticipantsExportData() {
  const { sections, fields } = getRegEventWiseData();
  const headers = ['Event', 'Registration No.', 'College Name', 'Members'];
  const rows = [];
  for (const s of sections) {
    const evLabel = `${s.event.name}${s.event.code ? ` (${s.event.code})` : ''}`;
    for (const r of s.rows) {
      rows.push([evLabel, ...getRegEventParticipantRowCells(r, fields)]);
    }
  }

  const evFilter = document.getElementById('reg-ep-event-filter')?.value || '';
  const selectedEvent = evFilter ? (state.events || []).find((e) => String(e.id) === String(evFilter)) : null;
  const projName = state.activeProject?.name || 'Event_Participants';
  return {
    filename: `${sanitizeExportFilename(selectedEvent?.code || projName)}_event_participants.csv`,
    title: `${projName} — Event Participants${selectedEvent ? ` (${selectedEvent.name})` : ''}`,
    subtitle: selectedEvent ? `${selectedEvent.name} (${selectedEvent.code})` : 'Event-wise Participant List',
    headers,
    rows
  };
}

function formatPaymentMethodLabel(method) {
  const m = String(method || '').toUpperCase();
  if (m === 'CASH') return 'Cash';
  if (m === 'GPAY') return 'GPay';
  return 'Not Paid';
}

function formatCheckinStatusLabel(status) {
  if (status === 'CHECKED_IN') return 'Present';
  if (status === 'ABSENT' || status === 'CHECKED_OUT') return 'Absent';
  return 'Not Marked';
}

function buildCheckinExportData() {
  const groups = getFilteredCheckinGroups();
  const fields = (state.regFields || []).filter((f) => f.field_type !== 'EVENT_TEAM');
  const headers = ['Registration No.', 'College Name', 'Lot No.', 'Lot Name', 'Payment', 'Status'];
  const rows = groups.map((g) => {
    const r = g.primary;
    return [
      r.reg_number || r.lot_number || '-',
      getEventParticipantCollegeName(r, fields),
      r.lot_number || '-',
      r.lot_name || '-',
      formatPaymentMethodLabel(r.payment_method),
      formatCheckinStatusLabel(r.checkin_status)
    ];
  });
  const projName = state.activeProject?.name || 'Attendance';
  return {
    filename: `${sanitizeExportFilename(projName)}_present_absent_lot_register.csv`,
    title: `${projName} — Present / Absent & Lot Register`,
    subtitle: 'Registration No., Lot Allocation & Payment',
    headers,
    rows
  };
}

function getFilteredOwnerAttendanceGroups() {
  const groups = state.regGroups || [];
  const filter = document.getElementById('owner-att-filter')?.value || 'MARKED';
  const query = (document.getElementById('owner-att-search')?.value || '').trim().toLowerCase();
  const fields = (state.regFields || []).filter((f) => f.field_type !== 'EVENT_TEAM');

  return groups.filter((g) => {
    const r = g.primary;
    const st = r.checkin_status || 'REGISTERED';
    if (filter === 'MARKED' && !(st === 'CHECKED_IN' || st === 'ABSENT' || st === 'CHECKED_OUT')) return false;
    if (filter === 'CHECKED_IN' && st !== 'CHECKED_IN') return false;
    if (filter === 'ABSENT' && !(st === 'ABSENT' || st === 'CHECKED_OUT')) return false;

    if (!query) return true;
    const regNo = String(r.reg_number || r.lot_number || '').toLowerCase();
    const college = String(getEventParticipantCollegeName(r, fields)).toLowerCase();
    const lotNo = String(r.lot_number || '').toLowerCase();
    const lotName = String(r.lot_name || '').toLowerCase();
    const evText = String(g.eventSummary || '').toLowerCase();
    const memText = String(g.membersSummary || '').toLowerCase();
    return (
      regNo.includes(query) ||
      college.includes(query) ||
      lotNo.includes(query) ||
      lotName.includes(query) ||
      evText.includes(query) ||
      memText.includes(query)
    );
  });
}

function buildOwnerAttendanceExportData() {
  const groups = getFilteredOwnerAttendanceGroups();
  const fields = (state.regFields || []).filter((f) => f.field_type !== 'EVENT_TEAM');
  const headers = ['Registration No.', 'College Name', 'Lot No.', 'Lot Name', 'Events & Members', 'Payment', 'Status'];
  const rows = groups.map((g) => {
    const r = g.primary;
    const evText = g.rows
      .filter((row) => row.event_name || row.team_members || row.participant_name)
      .map((row) => {
        const mem = row.team_members || row.participant_name || '-';
        return row.event_name ? `${row.event_name}: ${mem}` : mem;
      })
      .join(' | ') || '-';
    return [
      r.reg_number || r.lot_number || '-',
      getEventParticipantCollegeName(r, fields),
      r.lot_number || '-',
      r.lot_name || '-',
      evText,
      formatPaymentMethodLabel(r.payment_method),
      formatCheckinStatusLabel(r.checkin_status)
    ];
  });
  const projName = state.activeProject?.name || 'Attendance';
  const filterVal = document.getElementById('owner-att-filter')?.value || 'MARKED';
  const filterText = filterVal === 'CHECKED_IN' ? 'Present Only' : filterVal === 'ABSENT' ? 'Absent Only' : filterVal === 'ALL' ? 'All Registrations' : 'Present & Absent';
  return {
    filename: `${sanitizeExportFilename(projName)}_owner_present_absent_list.csv`,
    title: `${projName} — Present / Absent List`,
    subtitle: filterText,
    headers,
    rows
  };
}

function formatPrizeLabel(prize) {
  const p = String(prize || '').toUpperCase();
  if (p === '1ST') return '1st Prize';
  if (p === '2ND') return '2nd Prize';
  if (p === '3RD') return '3rd Prize';
  if (p === 'CONSOLATION') return 'Consolation';
  return '-';
}

function getPrizeRankOrder(prize) {
  const p = String(prize || '').toUpperCase();
  if (p === '1ST') return 1;
  if (p === '2ND') return 2;
  if (p === '3RD') return 3;
  if (p === 'CONSOLATION') return 4;
  return 99;
}

function buildOwnerScoreboardEntries() {
  const sb = state.scoreboard || {};
  const events = sb.events?.length ? sb.events : (state.events || []);
  const rounds = sb.rounds || [];
  const roundScores = sb.roundScores || [];
  const fields = (sb.fields?.length ? sb.fields : (state.regFields || [])).filter((f) => f.field_type !== 'EVENT_TEAM');
  const registrations = sb.registrations?.length ? sb.registrations : (state.registrations || []);

  const eventMap = new Map();
  const eventOrder = new Map();
  events.forEach((ev, idx) => {
    eventMap.set(Number(ev.id), ev);
    eventOrder.set(Number(ev.id), idx);
  });

  const roundsByEvent = new Map();
  rounds.forEach((rnd) => {
    const eid = Number(rnd.event_id);
    const list = roundsByEvent.get(eid) || [];
    list.push(rnd);
    roundsByEvent.set(eid, list);
  });

  const scoreByRoundAndReg = new Map();
  roundScores.forEach((rs) => {
    scoreByRoundAndReg.set(`${rs.round_id}|${rs.registration_id}`, rs);
  });

  const entries = [];
  for (const r of registrations) {
    const hasEvent = Boolean(r.event_id);
    const hasPrelimOrPrize = (r.prelim_score !== null && r.prelim_score !== undefined) || Boolean(r.prize_position);
    if (!hasEvent && !hasPrelimOrPrize) continue;

    const eid = Number(r.event_id || 0);
    const ev = eventMap.get(eid) || (r.event_name ? { id: eid, name: r.event_name, code: r.event_code || '' } : null);
    const evRounds = eid ? (roundsByEvent.get(eid) || []) : [];

    const roundItems = evRounds.map((rnd) => {
      const rs = scoreByRoundAndReg.get(`${rnd.id}|${r.id}`) || null;
      const numericScore = rs && rs.score !== null && rs.score !== undefined ? Number(rs.score) : null;
      return {
        round: rnd,
        scoreObj: rs,
        score: numericScore,
        selectionStatus: rs?.selection_status || 'PENDING'
      };
    });

    const scoredRounds = roundItems.filter((item) => item.score !== null);
    const roundTotal = scoredRounds.reduce((sum, item) => sum + item.score, 0);
    const prelimScore = r.prelim_score !== null && r.prelim_score !== undefined ? Number(r.prelim_score) : null;
    const totalScore = scoredRounds.length > 0 ? roundTotal : prelimScore;
    const college = getEventParticipantCollegeName(r, fields);
    const members = r.team_members || r.participant_name || '-';

    const breakdownParts = roundItems.map((item) => {
      const sText = item.score !== null ? String(item.score) : '-';
      const selTag = item.selectionStatus === 'SELECTED' ? ' (✓)' : (item.selectionStatus === 'REJECTED' ? ' (✗)' : '');
      return `${item.round.name}: ${sText}${selTag}`;
    });
    if (prelimScore !== null) {
      breakdownParts.push(`Prelim: ${prelimScore}`);
    }

    entries.push({
      reg: r,
      event: ev,
      eventOrder: eventOrder.has(eid) ? eventOrder.get(eid) : 9999,
      roundItems,
      roundTotal,
      prelimScore,
      totalScore,
      hasScore: totalScore !== null,
      college,
      members,
      breakdownText: breakdownParts.join(' | ') || 'No scores yet'
    });
  }

  return entries;
}

function getFilteredOwnerScoreboardEntries() {
  const eventFilter = document.getElementById('owner-win-event-filter')?.value || '';
  const statusFilter = document.getElementById('owner-win-status-filter')?.value || 'ALL';
  const query = (document.getElementById('owner-win-search')?.value || '').trim().toLowerCase();

  return buildOwnerScoreboardEntries()
    .filter((entry) => {
      const r = entry.reg;
      if (eventFilter && String(r.event_id || '') !== String(eventFilter)) return false;
      if (statusFilter === 'WINNERS' && !r.prize_position) return false;
      if (statusFilter === 'SCORED' && !entry.hasScore) return false;

      if (!query) return true;
      const haystack = [
        r.reg_number || '',
        r.lot_number || '',
        r.lot_name || '',
        entry.college,
        entry.members,
        entry.event?.name || '',
        entry.event?.code || '',
        formatPrizeLabel(r.prize_position),
        r.prize_note || ''
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    })
    .sort((a, b) => {
      if (a.eventOrder !== b.eventOrder) return a.eventOrder - b.eventOrder;
      const pDiff = getPrizeRankOrder(a.reg.prize_position) - getPrizeRankOrder(b.reg.prize_position);
      if (pDiff !== 0) return pDiff;
      if (a.hasScore !== b.hasScore) return a.hasScore ? -1 : 1;
      if (a.hasScore && b.hasScore && b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      const tieDiff = Number(b.reg.tie_breaker_score || 0) - Number(a.reg.tie_breaker_score || 0);
      if (tieDiff !== 0) return tieDiff;
      return a.reg.id - b.reg.id;
    });
}

function buildOwnerWinnersExportData() {
  const entries = getFilteredOwnerScoreboardEntries();
  const headers = [
    'Event',
    'Registration No.',
    'Lot No.',
    'Lot Name',
    'College Name',
    'Members',
    'Round & Prelim Scores',
    'Total Score',
    'Prize Winner',
    'Prize Note'
  ];
  const rows = entries.map((entry) => {
    const r = entry.reg;
    const evLabel = entry.event
      ? `${entry.event.name}${entry.event.code ? ` (${entry.event.code})` : ''}`
      : 'General';
    return [
      evLabel,
      r.reg_number || r.lot_number || '-',
      r.lot_number || '-',
      r.lot_name || '-',
      entry.college,
      entry.members,
      entry.breakdownText,
      entry.hasScore ? entry.totalScore : '-',
      formatPrizeLabel(r.prize_position),
      r.prize_note || '-'
    ];
  });
  const projName = state.activeProject?.name || 'Results';
  const eventFilter = document.getElementById('owner-win-event-filter')?.value || '';
  const selectedEv = eventFilter ? (state.events || []).find((e) => String(e.id) === String(eventFilter)) : null;
  const statusFilter = document.getElementById('owner-win-status-filter')?.value || 'ALL';
  const subParts = [selectedEv ? `${selectedEv.name} (${selectedEv.code})` : 'All Events'];
  if (statusFilter === 'WINNERS') subParts.push('Prize Winners Only');
  else if (statusFilter === 'SCORED') subParts.push('Scored Teams Only');
  return {
    filename: `${sanitizeExportFilename(selectedEv?.code || projName)}_scores_and_prize_winners.csv`,
    title: `${projName} — Scores & Prize Winners`,
    subtitle: subParts.join(' • '),
    headers,
    rows
  };
}

function groupRegistrationsBySubmission(registrations, fields) {
  const nonEventFields = (fields || []).filter((f) => f.field_type !== 'EVENT_TEAM');
  const groups = [];
  const byKey = new Map();

  for (const r of (registrations || [])) {
    if (r.submission_id) {
      const key = `sub:${r.submission_id}`;
      let g = byKey.get(key);
      if (!g) {
        g = { primary: r, rows: [], seenEventIds: new Set() };
        byKey.set(key, g);
        groups.push(g);
      }
      g.rows.push(r);
      if (r.event_id) g.seenEventIds.add(Number(r.event_id));
      continue;
    }

    const sig = nonEventFields.length > 0
      ? nonEventFields.map((f) => String(r.custom_answers?.[String(f.id)] || '').trim()).join('\x1f')
      : `${r.college_name || ''}\x1f${r.phone || ''}\x1f${r.email || ''}`;
    const timeBucket = String(r.created_at || '').slice(0, 16);
    const legacyKey = r.event_id && sig.replace(/\x1f/g, '') ? `leg:${sig}|${timeBucket}` : `id:${r.id}`;
    const existing = byKey.get(legacyKey);
    if (existing && r.event_id && !existing.seenEventIds.has(Number(r.event_id))) {
      existing.rows.push(r);
      existing.seenEventIds.add(Number(r.event_id));
    } else {
      const g = { primary: r, rows: [r], seenEventIds: new Set(r.event_id ? [Number(r.event_id)] : []) };
      if (!existing) byKey.set(legacyKey, g);
      groups.push(g);
    }
  }

  return groups.map((g) => {
    const rows = g.rows;
    const primary = g.primary;
    const eventNames = [];
    const eventWithCodes = [];
    const seenNames = new Set();
    for (const row of rows) {
      if (row.event_name && !seenNames.has(row.event_name)) {
        seenNames.add(row.event_name);
        eventNames.push(row.event_name);
        eventWithCodes.push(`${row.event_name}${row.event_code ? ` (${row.event_code})` : ''}`);
      }
    }
    const lotNumbers = [];
    const seenLots = new Set();
    for (const row of rows) {
      if (row.lot_number && !seenLots.has(row.lot_number)) {
        seenLots.add(row.lot_number);
        lotNumbers.push(row.lot_number);
      }
    }
    const membersSummary = rows.length === 1
      ? (primary.team_members || primary.participant_name || '-')
      : rows.map((row) => {
          const m = row.team_members || row.participant_name || '-';
          return row.event_name ? `${row.event_name}: ${m}` : m;
        }).join(' | ');

    const getFieldDisplay = (field) => {
      if (field.field_type === 'EVENT_TEAM') {
        const parts = rows
          .map((row) => row.custom_answers?.[String(field.id)] || (row.event_name ? `${row.event_name}: ${row.team_members || row.participant_name || '-'}` : ''))
          .filter(Boolean);
        return parts.length ? parts.join(' | ') : '-';
      }
      return primary.custom_answers?.[String(field.id)] || '-';
    };

    return {
      primary,
      rows,
      ids: rows.map((row) => row.id),
      submissionId: primary.submission_id || null,
      hasAnyEvent: rows.some((row) => Boolean(row.event_name)),
      lotSummary: lotNumbers.length ? lotNumbers.join(', ') : '-',
      eventSummary: eventNames.length ? eventNames.join(', ') : '-',
      eventWithCodesSummary: eventWithCodes.length ? eventWithCodes.join(', ') : '-',
      membersSummary,
      getFieldDisplay
    };
  });
}

function formatGroupedMembersHtml(g, forceEventPrefix = false) {
  const rows = g.rows || [];
  if (rows.length <= 1 && !forceEventPrefix) {
    return `<strong>${escapeHtml(g.membersSummary || '-')}</strong>`;
  }
  const parts = rows.map((row) => {
    const members = row.team_members || row.participant_name || '-';
    if (row.event_name) {
      return `<div><strong style="color:#1d4ed8;">${escapeHtml(row.event_name)}:</strong> <strong>${escapeHtml(members)}</strong></div>`;
    }
    return `<div><strong>${escapeHtml(members)}</strong></div>`;
  });
  return parts.length ? parts.join('') : '-';
}

function buildRegistrationExportData() {
  const registrations = state.registrations || [];
  const fields = state.regFields || [];
  const groups = groupRegistrationsBySubmission(registrations, fields);

  const headers = fields.length > 0
    ? fields.map((f) => f.label)
    : ['Participant / Members'];

  const rows = groups.map((g) => (
    fields.length > 0
      ? fields.map((f) => g.getFieldDisplay(f))
      : [g.membersSummary]
  ));

  const projName = state.activeProject?.name || 'Registrations';
  return {
    filename: `${sanitizeExportFilename(projName)}_registrations.csv`,
    title: `${projName} — Submitted Registrations`,
    subtitle: 'Submitted Registration Responses',
    headers,
    rows
  };
}

function buildEventAttendanceExportData() {
  const fields = state.regFields || [];
  const hasEventTeamCol = fields.some((f) => f.field_type === 'EVENT_TEAM');
  const filterVal = document.getElementById('ea-attendance-filter')?.value || '';
  const source = state.eaParticipants || [];
  const filtered = filterVal ? source.filter((p) => p.attendance_status === filterVal) : source;

  const headers = ['Lot No.'];
  if (fields.length > 0) {
    fields.forEach((f) => headers.push(f.label));
    if (!hasEventTeamCol) headers.push('Team Members');
  } else {
    headers.push('Participant / Members');
  }
  headers.push('Attendance');

  const rows = filtered.map((p) => {
    const teamText = p.team_members || p.participant_name || '-';
    const st = p.attendance_status === 'PRESENT'
      ? 'Present'
      : (p.attendance_status === 'ABSENT' ? 'Absent' : 'Not Marked');
    const row = [p.lot_number || '-'];
    if (fields.length > 0) {
      fields.forEach((f) => row.push((p.custom_answers && p.custom_answers[String(f.id)]) || '-'));
      if (!hasEventTeamCol) row.push(teamText);
    } else {
      row.push(teamText);
    }
    row.push(st);
    return row;
  });

  const ev = state.eaEvent || state.events.find((e) => Number(e.id) === Number(getActiveWorkspaceEventId()));
  const evName = ev ? `${ev.name} (${ev.code})` : 'Event';
  return {
    filename: `${sanitizeExportFilename(ev?.code || ev?.name || 'event')}_attendance.csv`,
    title: `${evName} — Participants & Attendance`,
    subtitle: filterVal ? `Filter: ${filterVal}` : 'All Event Participants',
    headers,
    rows
  };
}

function exportRoundData(roundId, format) {
  const round = (state.eaRounds || []).find((r) => Number(r.id) === Number(roundId));
  if (!round) return;
  const ev = state.eaEvent || state.events.find((e) => Number(e.id) === Number(round.event_id));
  const fields = state.regFields || [];
  const scores = state.eaRoundScores || [];
  const isOnline = String(round.mode || 'PAPER').toUpperCase() === 'ONLINE';

  const headers = ['Lot No.'];
  if (fields.length > 0) {
    fields.forEach((f) => headers.push(f.label));
  } else {
    headers.push('Participant / Team');
  }

  let rows = [];
  if (isOnline) {
    headers.push('Online Score', 'Correct / Total', 'Time (s)', 'Selection');
    rows = scores.map((s) => {
      const row = [s.lot_number || '-'];
      if (fields.length > 0) {
        fields.forEach((f) => row.push((s.custom_answers && s.custom_answers[String(f.id)]) || '-'));
      } else {
        row.push(s.participant_name || '-');
      }
      row.push(
        s.submitted_at ? (s.round_score ?? 0) : 'Not submitted',
        s.submitted_at ? `${s.correct_count ?? 0}/${s.total_questions ?? 0}` : '-',
        s.submitted_at ? (s.time_taken_seconds ?? 0) : '-',
        formatSelectionExportLabel(s.selection_status)
      );
      return row;
    });
  } else {
    headers.push('Attendance', `Mark (Max ${round.max_score})`, 'Remarks', 'Selection');
    rows = scores.map((p) => {
      const row = [p.lot_number || '-'];
      if (fields.length > 0) {
        fields.forEach((f) => row.push((p.custom_answers && p.custom_answers[String(f.id)]) || '-'));
      } else {
        row.push(p.participant_name || '-');
      }
      const att = p.attendance_status === 'PRESENT'
        ? 'Present'
        : (p.attendance_status === 'ABSENT' ? 'Absent' : 'Not Marked');
      row.push(
        att,
        p.round_score ?? '',
        p.round_remarks || '',
        formatSelectionExportLabel(p.selection_status)
      );
      return row;
    });
  }

  const baseName = `${sanitizeExportFilename(ev?.code || ev?.name || 'event')}_${sanitizeExportFilename(round.name)}`;
  if (format === 'excel') {
    downloadExcelCsv(`${baseName}.csv`, headers, rows);
  } else {
    downloadTableAsPdf(
      `${ev ? ev.name + ' — ' : ''}${round.name}`,
      `${isOnline ? 'Online Mode' : 'Paper Mode'} • Max Score: ${round.max_score}`,
      headers,
      rows
    );
  }
}

function buildShortlistExportData() {
  const eventId = document.getElementById('shortlist-event-select')?.value;
  const event = (state.events || []).find((e) => String(e.id) === String(eventId));
  const list = state.shortlistRows || [];
  const headers = ['Rank', 'Lot No.', 'College', 'Team Lead & Members', 'Check-In', 'Prelim Score', 'Tie-Breaker', 'Remarks', 'Qualification'];
  const rows = list.map((r, index) => [
    r.prelim_score !== null ? `#${index + 1}` : '-',
    r.lot_number || '-',
    r.college_name || '-',
    r.team_members && r.team_members !== r.participant_name ? `${r.participant_name} (${r.team_members})` : (r.participant_name || '-'),
    r.checkin_status || '-',
    r.prelim_score ?? '-',
    r.tie_breaker_score ?? 0,
    r.remarks || '-',
    r.qualification_status || '-'
  ]);
  return {
    title: `${event ? `${event.name} (${event.code})` : 'Shortlist'} — Preliminary Scoring & Finalist Shortlist`,
    subtitle: event ? `Max Score: ${event.max_score} • Top ${event.qualifiers_limit} qualify` : '',
    headers,
    rows
  };
}

function showToast(message, isError = false) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.className = isError ? 'toast error' : 'toast';
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    toast.classList.add('hidden');
  }, 3200);
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    showAuthScreen(true);
    throw new Error(data.error || 'Sign in required');
  }
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function statusPill(status) {
  const map = {
    UPCOMING: ['Upcoming', 'pill-gray'],
    PRELIMS_LIVE: ['Prelims Live', 'pill-amber'],
    PRELIMS_COMPLETED: ['Completed', 'pill-green'],
    REGISTERED: ['Not Marked', 'pill-gray'],
    CHECKED_IN: ['Present', 'pill-green'],
    CHECKED_OUT: ['Absent', 'pill-red'],
    ABSENT: ['Absent', 'pill-red'],
    CASH: ['Cash', 'pill-green'],
    GPAY: ['GPay', 'pill-blue'],
    '1ST': ['1st Prize', 'pill-amber'],
    '2ND': ['2nd Prize', 'pill-blue'],
    '3RD': ['3rd Prize', 'pill-green'],
    CONSOLATION: ['Consolation', 'pill-gray'],
    QUALIFIED: ['Qualified', 'pill-green'],
    NOT_QUALIFIED: ['Not Qualified', 'pill-red'],
    PENDING: ['Pending', 'pill-gray'],
    SCORE_SHEET: ['Score Sheet', 'pill-blue'],
    ONLINE_QUIZ: ['Online Quiz', 'pill-amber'],
    OWNER: ['Owner (Full Access)', 'pill-green'],
    REG_ADMIN: ['Registration Admin (Edit & See)', 'pill-blue'],
    EVENT_ADMIN: ['Event Admin', 'pill-amber'],
    VIEWER: ['Viewer (See Only)', 'pill-gray']
  };
  const [label, cls] = map[status] || [status, 'pill-gray'];
  return `<span class="pill ${cls}">${escapeHtml(label)}</span>`;
}

function switchTab(tabName) {
  if (!canAccessTab(tabName)) return;
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
  updateAdminSidebar();
  updateAdminHeader();
  closeHeaderPopovers();
  closeMobileNavigation();
  if (tabName === 'results-winners' && isOwner() && state.activeProjectId) {
    loadScoreboard().catch((err) => showToast(err.message, true));
  }
}

function setHeaderPopover(button, menu, open) {
  if (!button || !menu) return;
  menu.classList.toggle('hidden', !open);
  button.setAttribute('aria-expanded', String(open));
}

function closeHeaderPopovers() {
  setHeaderPopover(document.getElementById('notifications-btn'), document.getElementById('notifications-menu'), false);
  setHeaderPopover(document.getElementById('profile-menu-toggle'), document.getElementById('profile-menu'), false);
}

function closeMobileNavigation() {
  const shell = document.getElementById('admin-shell');
  if (!shell) return;
  shell.classList.remove('mobile-nav-open');
  document.getElementById('admin-backdrop')?.classList.add('hidden');
  document.getElementById('sidebar-open-btn')?.setAttribute('aria-expanded', 'false');
}

function renderAdminNotifications() {
  const countEl = document.getElementById('notification-count');
  const summaryEl = document.getElementById('notification-summary');
  const listEl = document.getElementById('notification-list');
  if (!countEl || !summaryEl || !listEl) return;

  const alerts = [];
  if (isEventAdmin() && Number(state.eaCounts?.registered || 0) > 0) {
    alerts.push({
      message: `${state.eaCounts.registered} participant${state.eaCounts.registered === 1 ? '' : 's'} still need an attendance status.`,
      tab: 'event-workspace',
      section: 'attendance'
    });
  } else if (isOwner() && Number(state.overview?.stats?.liveEvents || 0) > 0) {
    const liveCount = Number(state.overview.stats.liveEvents);
    alerts.push({
      message: `${liveCount} preliminary event${liveCount === 1 ? ' is' : 's are'} currently live.`,
      tab: 'events'
    });
  }

  countEl.textContent = alerts.length > 9 ? '9+' : String(alerts.length);
  countEl.classList.toggle('hidden', alerts.length === 0);
  summaryEl.textContent = alerts.length ? `${alerts.length} update${alerts.length === 1 ? '' : 's'}` : 'Up to date';
  listEl.innerHTML = alerts.length
    ? alerts.map((alert, index) => `
        <button type="button" class="notification-item" data-notification-index="${index}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg>
          <span>${escapeHtml(alert.message)}</span>
        </button>
      `).join('')
    : '<p class="muted">No new notifications.</p>';
  listEl._alerts = alerts;
}

function getRegistrationUrl(projectId) {
  return `${window.location.origin}/register.html?projectId=${projectId}`;
}

function getQuizUrl(projectId) {
  return `${window.location.origin}/quiz.html?projectId=${projectId}`;
}

function getEventQuizUrl(projectId, eventId) {
  return `${window.location.origin}/quiz.html?projectId=${projectId}&eventId=${eventId}`;
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`${label} copied: ${text}`);
  } catch {
    window.prompt(`Copy ${label}:`, text);
  }
}

function showAuthScreen(hasAdmins) {
  state.currentAdmin = null;
  state.activeProjectId = null;
  document.getElementById('admin-shell').classList.add('hidden');
  document.getElementById('workspace-shell').classList.add('hidden');
  document.getElementById('project-launcher').classList.add('hidden');
  closeHeaderPopovers();
  closeMobileNavigation();
  document.getElementById('auth-screen').classList.remove('hidden');
  document.getElementById('admin-setup-card').classList.toggle('hidden', hasAdmins);
  document.getElementById('admin-login-card').classList.toggle('hidden', !hasAdmins);
}

function applyRoleUiVisibility() {
  if (!state.currentAdmin) return;
  const roleText = isEventAdmin() && state.currentAdmin.event_name
    ? `${getAdminRoleLabel()} · ${state.currentAdmin.event_name}`
    : getAdminRoleLabel();
  const pillClass = state.currentAdmin.role === 'OWNER'
    ? 'pill pill-green'
    : (state.currentAdmin.role === 'REG_ADMIN' ? 'pill pill-blue' : 'pill pill-amber');
  document.getElementById('active-admin-pill').textContent = roleText;
  document.getElementById('active-admin-pill').className = pillClass;
  document.getElementById('profile-name').textContent = state.currentAdmin.full_name;
  document.getElementById('profile-role').textContent = roleText;
  document.getElementById('profile-menu-name').textContent = state.currentAdmin.full_name;
  document.getElementById('profile-menu-username').textContent = `@${state.currentAdmin.username}`;
  document.getElementById('profile-menu-role').textContent = roleText;
  const initials = String(state.currentAdmin.full_name || state.currentAdmin.username || 'A')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] || '')
    .join('')
    .toUpperCase();
  document.getElementById('profile-avatar').textContent = initials;

  // Only Owner can create new projects on Launcher or access Owner-only tabs
  document.getElementById('launcher-create-card').classList.toggle('hidden', !isOwner());
  document.querySelectorAll('[data-owner-only="true"]').forEach((el) => {
    el.classList.toggle('hidden', !isOwner());
  });
  document.querySelectorAll('[data-nav-roles]').forEach((el) => {
    const allowedRoles = el.dataset.navRoles.split(',').map((role) => role.trim());
    el.classList.toggle('hidden', !allowedRoles.includes(state.currentAdmin.role));
  });
  document.querySelectorAll('[data-non-event-admin="true"]').forEach((el) => {
    el.classList.toggle('hidden', isEventAdmin());
  });
  document.querySelectorAll('[data-registration-editors-only="true"]').forEach((el) => {
    el.classList.toggle('hidden', !canEditRegistrations());
  });
  const formBuilderCard = document.getElementById('form-builder-card');
  if (formBuilderCard) {
    formBuilderCard.classList.toggle('hidden', !canEditRegistrations());
  }
  const eventAdminWs = document.getElementById('event-admin-workspace');
  if (eventAdminWs) {
    const showWorkspace = isEventAdmin() || isOwner();
    eventAdminWs.classList.toggle('hidden', !showWorkspace);
    if (isEventAdmin()) {
      const codeStr = state.currentAdmin.event_code ? ` (${state.currentAdmin.event_code})` : '';
      const titleEl = document.getElementById('event-admin-nav-title');
      if (titleEl) titleEl.textContent = `${state.currentAdmin.event_name || 'Assigned Event'}${codeStr}`;
    }
  }
  updateAdminSidebar();
}

function showLauncher() {
  state.activeProjectId = null;
  state.activeProject = null;
  state.selectedWorkspaceEventId = null;
  const url = new URL(window.location.href);
  url.searchParams.delete('projectId');
  window.history.replaceState({}, '', url);
  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('admin-shell').classList.remove('hidden');
  document.getElementById('workspace-shell').classList.add('hidden');
  document.getElementById('project-launcher').classList.remove('hidden');
  document.getElementById('header-workspace-actions').classList.add('hidden');
  applyRoleUiVisibility();
  updateAdminHeader('Projects');
  updateAdminSidebar();
  loadProjects();
}

async function openProject(projectId) {
  state.activeProjectId = Number(projectId);
  state.eaActiveSection = 'overview';
  state.eaActiveRoundId = null;
  state.selectedWorkspaceEventId = null;
  selectRegSection('link');
  const url = new URL(window.location.href);
  url.searchParams.set('projectId', String(state.activeProjectId));
  window.history.replaceState({}, '', url);

  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('admin-shell').classList.remove('hidden');
  document.getElementById('project-launcher').classList.add('hidden');
  document.getElementById('workspace-shell').classList.remove('hidden');
  document.getElementById('header-workspace-actions').classList.remove('hidden');
  applyRoleUiVisibility();
  if (isEventAdmin()) {
    switchTab('event-workspace');
  } else if (isRegAdmin()) {
    switchTab('registrations');
  } else if (state.currentAdmin.role === 'VIEWER') {
    switchTab('registrations');
  } else {
    switchTab('overview');
  }
  await loadAll();
}

async function loadProjects() {
  const { projects, storage } = await api('/api/projects');
  state.projects = projects;
  document.getElementById('launcher-storage-path').textContent = storage.dataDir;

  const container = document.getElementById('saved-projects-list');
  if (!projects.length) {
    container.innerHTML = '<p class="muted">No projects saved yet.</p>';
    return;
  }

  container.innerHTML = projects.map((p) => `
    <div class="event-item">
      <div>
        <h4>${escapeHtml(p.name)}</h4>
        <div class="event-meta">
          ${escapeHtml(p.project_type)}${p.organiser_name ? ` &bull; ${escapeHtml(p.organiser_name)}` : ''}
        </div>
        <div class="event-meta">
          ${escapeHtml(p.event_count)} events &bull; ${escapeHtml(p.registration_count)} entries
        </div>
      </div>
      <div class="inline-controls">
        <button type="button" class="btn btn-sm btn-primary" onclick="openProject(${p.id})">Open</button>
        ${isOwner() ? `<button type="button" class="btn btn-sm btn-danger" onclick="deleteProject(${p.id})">Delete</button>` : ''}
      </div>
    </div>
  `).join('');
}

async function deleteProject(projectId) {
  if (!confirm('Delete this entire project and all of its preliminary events and scores?')) return;
  try {
    await api(`/api/projects/${projectId}`, { method: 'DELETE' });
    showToast('Project deleted');
    await loadProjects();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function loadAll() {
  if (!state.activeProjectId) return;
  const pid = state.activeProjectId;

  const requests = [
    api(`/api/overview?projectId=${pid}`),
    api(`/api/events?projectId=${pid}`),
    api(`/api/colleges?projectId=${pid}`),
    api(`/api/registration-fields?projectId=${pid}`),
    api(`/api/content-boxes?projectId=${pid}`)
  ];
  const [overviewRes, eventsRes, collegesRes, fieldsRes, boxesRes, adminsRes, confirmationRes] = await Promise.all([
    ...requests,
    isOwner() ? api(`/api/admins?projectId=${pid}`) : Promise.resolve(null),
    canEditRegistrations()
      ? api(`/api/registration-confirmation?projectId=${pid}`)
      : Promise.resolve(null)
  ]);
  state.overview = overviewRes;
  state.activeProject = overviewRes.project;
  state.events = eventsRes.events;
  state.colleges = collegesRes.colleges;
  state.regFields = fieldsRes.fields || [];
  state.contentBoxes = boxesRes.contentBoxes;
  state.admins = adminsRes ? adminsRes.admins : [];
  state.registrationConfirmation = confirmationRes?.confirmation || {
    message_type: 'info',
    image_data: '',
    message: '',
    enabled: true
  };

  const regUrl = getRegistrationUrl(pid);
  const quizUrl = getQuizUrl(pid);

  document.getElementById('active-project-title').textContent = state.activeProject.name;
  document.getElementById('active-project-type').textContent = state.activeProject.project_type;
  document.getElementById('active-project-organiser').textContent =
    state.activeProject.organiser_name || 'Preliminary Round Management';
  document.getElementById('open-reg-link').href = `/register.html?projectId=${pid}`;
  document.getElementById('open-quiz-portal-link').href = `/quiz.html?projectId=${pid}`;
  document.getElementById('tab3-reg-url').textContent = regUrl;
  document.getElementById('tab3-open-reg-link').href = `/register.html?projectId=${pid}`;
  document.getElementById('tab5-reg-url').textContent = regUrl;
  document.getElementById('tab5-open-reg-link').href = `/register.html?projectId=${pid}`;
  document.getElementById('tab5-quiz-url').textContent = quizUrl;
  document.getElementById('tab5-open-quiz-link').href = `/quiz.html?projectId=${pid}`;
  updateAdminHeader();

  renderOverview();
  updateHistoryButtons(overviewRes.history);
  if (isEventAdmin()) {
    await loadEventAdminWorkspace();
    return;
  }
  if (isOwner()) {
    if (!state.selectedWorkspaceEventId || !state.events.some((e) => Number(e.id) === Number(state.selectedWorkspaceEventId))) {
      state.selectedWorkspaceEventId = state.events.length ? Number(state.events[0].id) : null;
    }
  }
  renderEventsList();
  populateSelects();
  renderRegFields();
  renderContentBoxes();
  renderRegistrationConfirmationEditor();
  if (isOwner()) renderAdmins();
  const tasks = [loadRegistrations(), loadQuestions(), loadShortlist()];
  if (isOwner()) {
    tasks.push(loadScoreboard());
  }
  if (isOwner() && document.getElementById('tab-event-workspace')?.classList.contains('active')) {
    tasks.push(loadEventAdminWorkspace({ skipOwnerSync: true }));
  }
  await Promise.all(tasks);
}

function updateHistoryButtons(history = {}) {
  const undoBtn = document.getElementById('undo-btn');
  const redoBtn = document.getElementById('redo-btn');
  const undoCount = Number(history.undoCount || 0);
  const redoCount = Number(history.redoCount || 0);

  undoBtn.disabled = !canEditRegistrations() || undoCount === 0;
  redoBtn.disabled = !canEditRegistrations() || redoCount === 0;
  undoBtn.title = undoCount > 0
    ? `Undo: ${history.nextUndoLabel} (Ctrl+Z)`
    : 'Nothing to undo (Ctrl+Z)';
  redoBtn.title = redoCount > 0
    ? `Redo: ${history.nextRedoLabel} (Ctrl+Y)`
    : 'Nothing to redo (Ctrl+Y)';
}

async function runUndo() {
  if (!state.activeProjectId || !canEditRegistrations()) return;
  try {
    const res = await api(`/api/projects/${state.activeProjectId}/undo`, { method: 'POST', body: '{}' });
    showToast(`Undone: ${res.actionLabel}`);
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function runRedo() {
  if (!state.activeProjectId || !canEditRegistrations()) return;
  try {
    const res = await api(`/api/projects/${state.activeProjectId}/redo`, { method: 'POST', body: '{}' });
    showToast(`Redone: ${res.actionLabel}`);
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
}

function renderOverview() {
  const { stats, events, storage } = state.overview;
  const storageBadge = document.getElementById('storage-badge');
  if (storageBadge) storageBadge.textContent = storage.dataDir;
  const storageDbEl = document.getElementById('storage-db-path');
  if (storageDbEl) storageDbEl.textContent = storage.dbPath;
  const storageExportsEl = document.getElementById('storage-exports-path');
  if (storageExportsEl) storageExportsEl.textContent = storage.exportsDir;

  const seedBtn = document.getElementById('seed-sample-btn');
  if (seedBtn) seedBtn.classList.toggle('hidden', !isOwner() || events.length > 0);

  const kpiGrid = document.getElementById('kpi-grid');
  if (kpiGrid) {
    const cards = [
      ['Preliminary Events', stats.totalEvents],
      ['Live Prelims Now', stats.liveEvents],
      ['Colleges / Depts', stats.totalColleges],
      ['Teams / Entries', stats.totalRegistrations],
      ['Checked-In', stats.checkedIn],
      ['Shortlisted Finalists', stats.qualified]
    ];
    kpiGrid.innerHTML = cards
      .map(([label, val]) => `
        <div class="kpi-card">
          <div class="kpi-label">${escapeHtml(label)}</div>
          <div class="kpi-value">${escapeHtml(val)}</div>
        </div>
      `).join('');
  }

  const tbody = document.getElementById('overview-events-body');
  if (!tbody) return;
  if (!events.length) {
    tbody.innerHTML = '<tr><td colspan="10" class="muted">No preliminary events added for this project yet.</td></tr>';
    return;
  }

  tbody.innerHTML = events.map((ev) => `
    <tr>
      <td><strong>${escapeHtml(ev.code)}</strong></td>
      <td>
        <strong>${escapeHtml(ev.name)}</strong><br />
        <span class="muted">${escapeHtml(ev.category)} &bull; Team size: ${escapeHtml(ev.team_size)}</span>
      </td>
      <td>${statusPill(ev.prelim_mode)}</td>
      <td>${escapeHtml(ev.prelim_datetime || 'TBD')}<br /><span class="muted">${escapeHtml(ev.venue || 'TBD')}</span></td>
      <td>${escapeHtml(ev.registered_count)}</td>
      <td>${escapeHtml(ev.checked_in_count)}</td>
      <td>${escapeHtml(ev.scored_count)}</td>
      <td><strong>${escapeHtml(ev.qualified_count)}</strong> / ${escapeHtml(ev.qualifiers_limit)}</td>
      <td>${statusPill(ev.status)}</td>
      <td>
        ${isOwner()
          ? `<button class="btn btn-sm btn-ghost" onclick="jumpToShortlist(${ev.id})">Score / Shortlist</button>`
          : `<button class="btn btn-sm btn-ghost" onclick="switchTab('registrations')">View Registrations</button>`}
      </td>
    </tr>
  `).join('');
}

function jumpToShortlist(eventId) {
  document.getElementById('shortlist-event-select').value = String(eventId);
  switchTab('shortlist');
  loadShortlist();
}

function populateSelects() {
  const eventOpts = state.events.map((ev) => `<option value="${ev.id}">${escapeHtml(ev.code)} — ${escapeHtml(ev.name)}</option>`).join('');
  const collegeOpts = state.colleges.map((c) => `<option value="${c.id}">${escapeHtml(c.short_code)} — ${escapeHtml(c.name)}</option>`).join('');

  const regEvent = document.getElementById('reg-event');
  if (regEvent) {
    const prevRegEvent = regEvent.value;
    regEvent.innerHTML = eventOpts || '<option value="">Create an event first</option>';
    if (prevRegEvent) regEvent.value = prevRegEvent;
  }

  const regCollege = document.getElementById('reg-college');
  if (regCollege) {
    const prevRegCollege = regCollege.value;
    regCollege.innerHTML = collegeOpts || '<option value="">Add a college/dept first</option>';
    if (prevRegCollege) regCollege.value = prevRegCollege;
  }

  const filterEvent = document.getElementById('filter-reg-event');
  if (filterEvent) {
    const prevFilterEvent = filterEvent.value;
    filterEvent.innerHTML = `<option value="">All Events</option>${eventOpts}`;
    filterEvent.value = prevFilterEvent;
  }

  const regEpFilterEvent = document.getElementById('reg-ep-event-filter');
  if (regEpFilterEvent) {
    const prevEpEvent = regEpFilterEvent.value;
    regEpFilterEvent.innerHTML = `<option value="">All Events</option>${eventOpts}`;
    if (prevEpEvent && state.events.some((e) => String(e.id) === prevEpEvent)) {
      regEpFilterEvent.value = prevEpEvent;
    }
  }

  const filterCollege = document.getElementById('filter-reg-college');
  if (filterCollege) {
    const prevFilterCollege = filterCollege.value;
    filterCollege.innerHTML = `<option value="">All Colleges / Depts</option>${collegeOpts}`;
    filterCollege.value = prevFilterCollege;
  }

  const shortlistSelect = document.getElementById('shortlist-event-select');
  const prevShortlist = shortlistSelect.value;
  shortlistSelect.innerHTML = eventOpts;
  if (prevShortlist && state.events.some((e) => String(e.id) === prevShortlist)) {
    shortlistSelect.value = prevShortlist;
  }

  const ownerWinSelect = document.getElementById('owner-win-event-filter');
  if (ownerWinSelect) {
    const prevWinEv = ownerWinSelect.value;
    ownerWinSelect.innerHTML = `<option value="">All Events</option>${eventOpts}`;
    if (prevWinEv && state.events.some((e) => String(e.id) === prevWinEv)) {
      ownerWinSelect.value = prevWinEv;
    }
  }

  const ownerWsSelect = document.getElementById('owner-workspace-event-select');
  if (ownerWsSelect) {
    ownerWsSelect.innerHTML = eventOpts || '<option value="">No events added yet</option>';
    if (state.selectedWorkspaceEventId && state.events.some((e) => Number(e.id) === Number(state.selectedWorkspaceEventId))) {
      ownerWsSelect.value = String(state.selectedWorkspaceEventId);
    }
  }

  const quizSelect = document.getElementById('quiz-event-select');
  if (quizSelect) {
    const prevQuiz = quizSelect.value;
    const quizEvents = state.events.filter((e) => e.prelim_mode === 'ONLINE_QUIZ');
    quizSelect.innerHTML = quizEvents.length
      ? quizEvents.map((ev) => `<option value="${ev.id}">${escapeHtml(ev.code)} — ${escapeHtml(ev.name)}</option>`).join('')
      : '<option value="">No Online Quiz events configured</option>';
    if (prevQuiz && quizEvents.some((e) => String(e.id) === prevQuiz)) {
      quizSelect.value = prevQuiz;
    }
  }
}

function formatTeamSizeLabel(ev) {
  const minTeam = Math.max(0, Number(ev?.min_team_size ?? 1));
  const maxTeam = Math.max(minTeam, Number(ev?.max_team_size ?? ev?.team_size ?? minTeam));
  if (minTeam === 0 && maxTeam === 0) return 'Team: 0 members';
  if (minTeam === 1 && maxTeam === 1) return 'Team: 1 (Solo)';
  return minTeam === maxTeam ? `Team: ${minTeam} members` : `Team: ${minTeam}-${maxTeam} members`;
}

function renderEventsList() {
  const container = document.getElementById('events-list');
  const countEl = document.getElementById('events-count');
  if (countEl) countEl.textContent = String(state.events.length);
  if (!container) return;

  if (!state.events.length) {
    container.innerHTML = '<p class="muted">No events added yet. Add your first event above to create admins and passwords for it.</p>';
    return;
  }

  const owner = isOwner();
  container.innerHTML = state.events.map((ev) => {
    const eventAdmins = (state.admins || []).filter((a) => Number(a.event_id) === Number(ev.id));
    const adminsHtml = eventAdmins.length
      ? `<div class="event-admin-list">${eventAdmins.map((a) => `
          <div class="event-admin-row">
            <div class="event-admin-row-top">
              <div>
                <strong>${escapeHtml(a.full_name)}</strong>
                <span class="muted">&bull; Username:</span> <code>${escapeHtml(a.username)}</code>
              </div>
              ${owner ? `
                <div class="inline-controls no-print">
                  <button type="button" class="btn btn-sm btn-ghost" onclick="toggleEventAdminEdit(${a.id})">Edit / Password</button>
                  <button type="button" class="btn btn-sm btn-danger" onclick="deleteAdmin(${a.id})">Delete</button>
                </div>
              ` : ''}
            </div>
            ${owner ? `
              <form id="event-admin-edit-${a.id}" class="event-admin-inline-form hidden" style="margin-top:10px;" onsubmit="updateEventAdmin(event, ${a.id})">
                <div class="field">
                  <label for="ea-edit-name-${a.id}">Name</label>
                  <input id="ea-edit-name-${a.id}" type="text" value="${escapeHtml(a.full_name)}" required />
                </div>
                <div class="field">
                  <label for="ea-edit-pass-${a.id}">New Password (optional)</label>
                  <input id="ea-edit-pass-${a.id}" type="password" minlength="4" placeholder="Leave blank to keep" />
                </div>
                <div class="inline-controls">
                  <button type="submit" class="btn btn-sm btn-primary">Save</button>
                  <button type="button" class="btn btn-sm btn-ghost" onclick="toggleEventAdminEdit(${a.id}, false)">Cancel</button>
                </div>
              </form>
            ` : ''}
          </div>
        `).join('')}</div>`
      : '<p class="muted" style="margin-bottom:10px;">No admin created for this event yet.</p>';

    const teamLabel = formatTeamSizeLabel(ev);

    return `
      <div class="event-admin-card">
        <div class="event-admin-card-head">
          <div class="inline-controls">
            <h3>${escapeHtml(ev.name)}</h3>
            <code>${escapeHtml(ev.code)}</code>
            <span class="pill pill-gray">${escapeHtml(teamLabel)}</span>
            <span class="pill pill-blue">${eventAdmins.length} Admin${eventAdmins.length === 1 ? '' : 's'}</span>
          </div>
          ${owner ? `
            <div class="inline-controls no-print">
              <button type="button" class="btn btn-sm btn-secondary" onclick="openOwnerEventWorkspace(${ev.id}, 'attendance')">Participants (${ev.registered_count ?? 0})</button>
              <button type="button" class="btn btn-sm btn-primary" onclick="openOwnerEventWorkspace(${ev.id})">Manage Rounds, Team &amp; Quiz &rarr;</button>
              <button type="button" class="btn btn-sm btn-ghost" onclick="editEvent(${ev.id})">Edit Event</button>
              <button type="button" class="btn btn-sm btn-danger" onclick="deleteEvent(${ev.id})">Delete Event</button>
            </div>
          ` : ''}
        </div>

        <div class="event-admin-section">
          <div class="event-admin-section-title">Admins &amp; Passwords for ${escapeHtml(ev.name)}</div>
          ${adminsHtml}
          ${owner ? `
            <form class="event-admin-inline-form no-print" onsubmit="createEventAdmin(event, ${ev.id})">
              <div class="field">
                <label for="ea-name-${ev.id}">Admin Name (optional)</label>
                <input id="ea-name-${ev.id}" type="text" placeholder="e.g. Coordinator 1" />
              </div>
              <div class="field">
                <label for="ea-user-${ev.id}">Username *</label>
                <input id="ea-user-${ev.id}" type="text" placeholder="e.g. ${escapeHtml(ev.code.toLowerCase())}admin1" required />
              </div>
              <div class="field">
                <label for="ea-pass-${ev.id}">Password (min 4) *</label>
                <input id="ea-pass-${ev.id}" type="password" minlength="4" placeholder="Enter password" required />
              </div>
              <div>
                <button type="submit" class="btn btn-primary">${eventAdmins.length ? '+ Add Another Admin' : '+ Create Admin'}</button>
              </div>
            </form>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');
}

async function openOwnerEventWorkspace(eventId, section = 'overview') {
  state.selectedWorkspaceEventId = Number(eventId);
  state.eaActiveSection = section || 'overview';
  state.eaActiveRoundId = null;
  const sel = document.getElementById('owner-workspace-event-select');
  if (sel) sel.value = String(state.selectedWorkspaceEventId);
  switchTab('event-workspace');
  await loadEventAdminWorkspace();
}

async function createEventAdmin(e, eventId) {
  e.preventDefault();
  const fullName = document.getElementById(`ea-name-${eventId}`)?.value || '';
  const username = document.getElementById(`ea-user-${eventId}`)?.value || '';
  const password = document.getElementById(`ea-pass-${eventId}`)?.value || '';
  try {
    await api('/api/admins', {
      method: 'POST',
      body: JSON.stringify({
        role: 'EVENT_ADMIN',
        project_id: state.activeProjectId,
        event_id: eventId,
        full_name: fullName,
        username,
        password
      })
    });
    showToast('Event admin account created');
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
}

function toggleEventAdminEdit(adminId, forceShow = null) {
  const form = document.getElementById(`event-admin-edit-${adminId}`);
  if (!form) return;
  if (forceShow === false) {
    form.classList.add('hidden');
  } else {
    form.classList.toggle('hidden');
  }
}

async function updateEventAdmin(e, adminId) {
  e.preventDefault();
  const fullName = document.getElementById(`ea-edit-name-${adminId}`)?.value || '';
  const password = document.getElementById(`ea-edit-pass-${adminId}`)?.value || '';
  const payload = { full_name: fullName };
  if (password) payload.password = password;
  try {
    await api(`/api/admins/${adminId}`, { method: 'PATCH', body: JSON.stringify(payload) });
    showToast('Event admin updated');
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
}

function editEvent(eventId) {
  const ev = state.events.find((e) => e.id === eventId);
  if (!ev) return;
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  };
  setVal('event-id', ev.id);
  setVal('event-code', ev.code);
  setVal('event-category', ev.category);
  setVal('event-name', ev.name);
  setVal('event-mode', ev.prelim_mode);
  setVal('event-status', ev.status);
  setVal('event-team-size', ev.team_size);
  setVal('event-min-team', Math.max(0, Number(ev.min_team_size ?? 1)));
  setVal('event-max-team', Math.max(0, Number(ev.max_team_size ?? ev.team_size ?? 1)));
  setVal('event-max-score', ev.max_score);
  setVal('event-qualifiers', ev.qualifiers_limit);
  setVal('event-duration', ev.quiz_duration_minutes);
  setVal('event-datetime', ev.prelim_datetime);
  setVal('event-venue', ev.venue);
  setVal('event-rules', ev.rules);
  const titleEl = document.getElementById('event-form-title');
  if (titleEl) titleEl.textContent = `Edit Event: ${ev.name}`;
  const btnEl = document.getElementById('event-submit-btn');
  if (btnEl) btnEl.textContent = 'Update Event';
  document.getElementById('event-reset-btn')?.classList.remove('hidden');
}

function resetEventForm() {
  document.getElementById('event-form')?.reset();
  const idEl = document.getElementById('event-id');
  if (idEl) idEl.value = '';
  const minEl = document.getElementById('event-min-team');
  if (minEl) minEl.value = '0';
  const maxEl = document.getElementById('event-max-team');
  if (maxEl) maxEl.value = '1';
  const titleEl = document.getElementById('event-form-title');
  if (titleEl) titleEl.textContent = 'Add Event';
  const btnEl = document.getElementById('event-submit-btn');
  if (btnEl) btnEl.textContent = '+ Add Event';
  document.getElementById('event-reset-btn')?.classList.add('hidden');
}

async function deleteEvent(eventId) {
  if (!confirm('Delete this event and all its registrations/scores?')) return;
  try {
    await api(`/api/events/${eventId}`, { method: 'DELETE' });
    showToast('Event deleted');
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function loadQuestions() {
  const quizSelect = document.getElementById('quiz-event-select');
  const list = document.getElementById('questions-list');
  const countEl = document.getElementById('q-count');
  if (!quizSelect || !list || !countEl) return;
  const eventId = quizSelect.value;
  if (!eventId) {
    countEl.textContent = '0';
    list.innerHTML = '<p class="muted">Create or select an event with mode "Online MCQ Quiz Portal".</p>';
    return;
  }
  const { questions } = await api(`/api/events/${eventId}/questions`);
  countEl.textContent = String(questions.length);
  if (!questions.length) {
    list.innerHTML = '<p class="muted">No questions added for this quiz event yet.</p>';
    return;
  }
  list.innerHTML = questions.map((q, idx) => `
    <div class="question-item">
      <div style="display:flex;justify-content:space-between;gap:8px;">
        <p>${idx + 1}. ${escapeHtml(q.question_text)} (${escapeHtml(q.marks)} marks)</p>
        ${isOwner() ? `<button class="btn btn-sm btn-danger" onclick="deleteQuestion(${q.id})">Remove</button>` : ''}
      </div>
      <div class="event-meta">
        A: ${escapeHtml(q.option_a)} | B: ${escapeHtml(q.option_b)} | C: ${escapeHtml(q.option_c)} | D: ${escapeHtml(q.option_d)}
        &mdash; <strong>Answer: ${escapeHtml(q.correct_option)}</strong>
      </div>
    </div>
  `).join('');
}

async function deleteQuestion(questionId) {
  try {
    await api(`/api/questions/${questionId}`, { method: 'DELETE' });
    showToast('Question removed');
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
}

function fieldTypeLabel(t) {
  const map = {
    TEXT: 'Short Text',
    TEXTAREA: 'Long Text',
    NUMBER: 'Number',
    PHONE: 'Phone',
    EMAIL: 'Email',
    SELECT: 'Dropdown',
    EVENT_TEAM: 'Event & Team Participant Names'
  };
  return map[t] || t;
}

function syncRegFieldTypeUi(type) {
  document.getElementById('field-options-wrap')?.classList.toggle('hidden', type !== 'SELECT');
  document.getElementById('field-number-bounds')?.classList.toggle('hidden', type !== 'NUMBER');
  document.getElementById('field-placeholder-wrap')?.classList.toggle('hidden', type === 'EVENT_TEAM');
}

function selectRegSection(section) {
  if (section === 'confirmation' && !canEditRegistrations()) section = 'link';
  state.regActiveSection = section || 'link';
  document.querySelectorAll('[data-reg-panel]').forEach((panel) => {
    panel.classList.toggle('active', panel.dataset.regPanel === state.regActiveSection);
  });
  document.querySelectorAll('[data-reg-nav]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.regNav === state.regActiveSection);
  });
  if (state.regActiveSection === 'responses') {
    closeSingleRegistrationView();
  }
  const sectionTitles = {
    link: 'Registration Link',
    fields: 'Form Fields',
    responses: 'Submitted Registrations',
    participants: 'Event Participants',
    checkin: 'Attendance & Lots',
    confirmation: 'Confirmation Message'
  };
  updateAdminHeader(sectionTitles[state.regActiveSection] || 'Registration Desk');
  updateAdminSidebar();
  closeMobileNavigation();
}

function renderRegFields() {
  const list = document.getElementById('reg-fields-list');
  const countEl = document.getElementById('reg-fields-count');
  const navCountEl = document.getElementById('reg-nav-fields-count');
  if (navCountEl) navCountEl.textContent = String(state.regFields.length);
  if (!list) return;
  if (countEl) countEl.textContent = String(state.regFields.length);

  if (!state.regFields.length) {
    list.innerHTML = '<p class="muted">No questions added yet. Add your first question on the left (e.g. "What is your College Name?").</p>';
    return;
  }

  const editable = canEditRegistrations();
  list.innerHTML = state.regFields.map((f, idx) => `
    <div class="event-item">
      <div>
        <h4>${idx + 1}. ${escapeHtml(f.label)} ${f.required ? '<span class="pill pill-blue">Required</span>' : '<span class="pill pill-gray">Optional</span>'}</h4>
        <div class="event-meta">
          Type: <strong>${escapeHtml(fieldTypeLabel(f.field_type))}</strong>
          ${f.field_type === 'EVENT_TEAM' ? ' &bull; Shows Event dropdown + dynamic Participant Name boxes based on Min/Max team size' : ''}
          ${f.placeholder ? ` &bull; Hint: "${escapeHtml(f.placeholder)}"` : ''}
          ${f.field_type === 'SELECT' && f.options?.length ? ` &bull; Options: ${escapeHtml(f.options.join(', '))}` : ''}
          ${f.field_type === 'NUMBER' && f.min_value !== null && f.min_value !== undefined ? ` &bull; Min: <strong>${escapeHtml(f.min_value)}</strong>` : ''}
          ${f.field_type === 'NUMBER' && f.max_value !== null && f.max_value !== undefined ? ` &bull; Max: <strong>${escapeHtml(f.max_value)}</strong>` : ''}
        </div>
      </div>
      ${editable ? `
        <div class="inline-controls no-print">
          <button type="button" class="btn btn-sm btn-ghost" onclick="moveRegField(${f.id}, 'UP')" ${idx === 0 ? 'disabled' : ''}>&uarr;</button>
          <button type="button" class="btn btn-sm btn-ghost" onclick="moveRegField(${f.id}, 'DOWN')" ${idx === state.regFields.length - 1 ? 'disabled' : ''}>&darr;</button>
          <button type="button" class="btn btn-sm btn-ghost" onclick="editRegField(${f.id})">Edit</button>
          <button type="button" class="btn btn-sm btn-danger" onclick="deleteRegField(${f.id})">Delete</button>
        </div>
      ` : ''}
    </div>
  `).join('');
}

function editRegField(fieldId) {
  const f = state.regFields.find((x) => x.id === fieldId);
  if (!f) return;
  selectRegSection('fields');
  document.getElementById('field-edit-id').value = f.id;
  document.getElementById('field-label').value = f.label;
  document.getElementById('field-type').value = f.field_type;
  document.getElementById('field-placeholder').value = f.placeholder || '';
  document.getElementById('field-options').value = (f.options || []).join(', ');
  document.getElementById('field-min').value = f.min_value ?? '';
  document.getElementById('field-max').value = f.max_value ?? '';
  syncRegFieldTypeUi(f.field_type);
  document.getElementById('field-required').checked = Boolean(f.required);
  document.getElementById('field-form-title').textContent = `Edit Question: ${f.label}`;
  document.getElementById('field-submit-btn').textContent = 'Update Field';
  document.getElementById('field-reset-btn').classList.remove('hidden');
}

function resetRegFieldForm() {
  document.getElementById('reg-field-form')?.reset();
  const idEl = document.getElementById('field-edit-id');
  if (idEl) idEl.value = '';
  syncRegFieldTypeUi('TEXT');
  const reqEl = document.getElementById('field-required');
  if (reqEl) reqEl.checked = true;
  const titleEl = document.getElementById('field-form-title');
  if (titleEl) titleEl.textContent = 'Add Question / Field to Registration Form';
  const btnEl = document.getElementById('field-submit-btn');
  if (btnEl) btnEl.textContent = '+ Add Field to Form';
  document.getElementById('field-reset-btn')?.classList.add('hidden');
}

async function moveRegField(fieldId, direction) {
  try {
    await api(`/api/registration-fields/${fieldId}`, {
      method: 'PATCH',
      body: JSON.stringify({ move: direction })
    });
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function deleteRegField(fieldId) {
  if (!confirm('Remove this field from the registration form?')) return;
  try {
    await api(`/api/registration-fields/${fieldId}`, { method: 'DELETE' });
    showToast('Field removed from registration form');
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function loadRegistrations() {
  if (!state.activeProjectId) return;
  const tbody = document.getElementById('registrations-body');
  const thead = document.getElementById('registrations-head');
  if (!tbody || !thead) return;

  const params = new URLSearchParams({ projectId: String(state.activeProjectId) });
  const ev = document.getElementById('filter-reg-event')?.value;
  const search = document.getElementById('filter-reg-search')?.value.trim();
  if (ev) params.set('eventId', ev);
  if (search) params.set('search', search);

  const { registrations } = await api(`/api/registrations?${params.toString()}`);
  state.registrations = registrations;
  renderRegEventParticipants();
  const fields = state.regFields || [];
  const groups = groupRegistrationsBySubmission(registrations, fields);
  state.regGroups = groups;
  renderRegCheckinPanel();
  renderOwnerAttendanceReport();
  const navRespEl = document.getElementById('reg-nav-responses-count');
  if (navRespEl) navRespEl.textContent = String(groups.length);

  const editable = canEditRegistrations();
  const showActionCol = groups.length > 0;

  if (fields.length === 0 && groups.length === 0) {
    thead.innerHTML = '';
    tbody.innerHTML = '<tr><td class="muted">No columns yet &mdash; add a question above to automatically create table headers.</td></tr>';
    closeSingleRegistrationView();
    return;
  }

  const headerCells = fields.map((f) => `<th>${escapeHtml(f.label)}</th>`);
  if (fields.length === 0) {
    headerCells.push('<th>Participant / Members</th>');
  }
  if (showActionCol) {
    headerCells.push('<th class="no-print"></th>');
  }

  thead.innerHTML = `<tr>${headerCells.join('')}</tr>`;

  if (!groups.length) {
    tbody.innerHTML = `<tr><td colspan="${headerCells.length}" class="muted">No registration responses submitted yet.</td></tr>`;
    closeSingleRegistrationView();
    return;
  }

  tbody.innerHTML = groups.map((g, gIdx) => {
    const cells = fields.length > 0
      ? fields.map((f, fIdx) => {
          if (f.field_type === 'EVENT_TEAM') {
            return `<td>${formatGroupedMembersHtml(g, true)}</td>`;
          }
          const val = g.getFieldDisplay(f);
          if (fIdx === 0) {
            return `<td><button type="button" onclick="openSingleRegistrationView(${gIdx})" style="background:none;border:0;padding:0;color:#1d4ed8;font-weight:700;cursor:pointer;text-decoration:underline;font:inherit;text-align:left;">${escapeHtml(val)}</button></td>`;
          }
          return `<td>${escapeHtml(val)}</td>`;
        })
      : [`<td>${formatGroupedMembersHtml(g)}</td>`];
    if (showActionCol) {
      const idsAttr = g.ids.join(',');
      const subAttr = escapeHtml(g.submissionId || '');
      const editBtn = editable
        ? `<button type="button" class="btn btn-sm btn-ghost" onclick="openEditRegistrationGroup(${gIdx})">Edit</button>`
        : '';
      const delBtn = editable
        ? `<button type="button" class="btn btn-sm btn-danger" onclick="deleteRegistration(${g.primary.id}, '${idsAttr}', '${subAttr}')">Delete</button>`
        : '';
      cells.push(`<td class="no-print"><div class="inline-controls"><button type="button" class="btn btn-sm btn-secondary" onclick="openSingleRegistrationView(${gIdx})">View</button>${editBtn}${delBtn}</div></td>`);
    }
    return `<tr>${cells.join('')}</tr>`;
  }).join('');

  if (state.activeEditRegIndex !== null && state.activeEditRegIndex !== undefined) {
    if (state.activeEditRegIndex < groups.length) {
      openEditRegistrationGroup(state.activeEditRegIndex, { keepReturnToSingle: true });
    } else {
      cancelEditRegistrationGroup();
    }
  } else if (state.activeSingleRegIndex !== null && state.activeSingleRegIndex !== undefined) {
    if (state.activeSingleRegIndex < groups.length) {
      openSingleRegistrationView(state.activeSingleRegIndex);
    } else {
      closeSingleRegistrationView();
    }
  }
}

function closeSingleRegistrationView() {
  state.activeSingleRegIndex = null;
  state.activeEditRegIndex = null;
  document.getElementById('reg-single-view-card')?.classList.add('hidden');
  document.getElementById('reg-edit-card')?.classList.add('hidden');
  document.getElementById('reg-responses-list-card')?.classList.remove('hidden');
}

function getSingleRegistrationTitle(g) {
  const fields = (state.regFields || []).filter((f) => f.field_type !== 'EVENT_TEAM');
  if (fields.length > 0) {
    const firstVal = g.getFieldDisplay(fields[0]);
    if (firstVal && firstVal !== '-') return firstVal;
  }
  return g.primary.college_name || g.primary.participant_name || g.lotSummary || 'Registration';
}

function openSingleRegistrationView(index) {
  const groups = state.regGroups || [];
  const g = groups[index];
  const card = document.getElementById('reg-single-view-card');
  const listCard = document.getElementById('reg-responses-list-card');
  const editCard = document.getElementById('reg-edit-card');
  if (!g || !card || !listCard) return;

  state.activeSingleRegIndex = index;
  state.activeEditRegIndex = null;
  listCard.classList.add('hidden');
  editCard?.classList.add('hidden');
  card.classList.remove('hidden');

  const fields = (state.regFields || []).filter((f) => f.field_type !== 'EVENT_TEAM');
  const titleText = getSingleRegistrationTitle(g);
  const submittedAt = g.primary.created_at ? new Date(g.primary.created_at.replace(' ', 'T') + (g.primary.created_at.includes('T') ? '' : 'Z')).toLocaleString() : '-';

  const detailsHtml = fields.length > 0
    ? fields.map((f) => `
        <div class="kpi-card" style="text-align:left;padding:12px 14px;">
          <div class="kpi-label">${escapeHtml(f.label)}</div>
          <div style="font-size:1rem;font-weight:700;margin-top:4px;word-break:break-word;">${escapeHtml(g.getFieldDisplay(f))}</div>
        </div>
      `).join('')
    : `
        <div class="kpi-card" style="text-align:left;padding:12px 14px;">
          <div class="kpi-label">College / Participant</div>
          <div style="font-size:1rem;font-weight:700;margin-top:4px;">${escapeHtml(titleText)}</div>
        </div>
      `;

  const eventRows = g.rows.filter((r) => r.event_id || r.event_name || r.team_members || r.participant_name);
  const eventRowsHtml = eventRows.length
    ? eventRows.map((r) => {
        const evLabel = r.event_name
          ? `<strong>${escapeHtml(r.event_name)}</strong>${r.event_code ? ` <code>${escapeHtml(r.event_code)}</code>` : ''}`
          : '<span class="muted">General</span>';
        const members = r.team_members || r.participant_name || '-';
        return `
          <tr>
            <td><code>${escapeHtml(r.reg_number || r.lot_number || '-')}</code></td>
            <td>${evLabel}</td>
            <td><strong>${escapeHtml(members)}</strong></td>
            <td>${statusPill(r.checkin_status || 'REGISTERED')}</td>
          </tr>
        `;
      }).join('')
    : '<tr><td colspan="4" class="muted">No events linked to this submission.</td></tr>';

  const editSingleBtn = canEditRegistrations()
    ? `<button type="button" class="btn btn-secondary btn-sm" onclick="openEditRegistrationGroup(${index})">Edit</button>`
    : '';
  const regNoLabel = g.primary.reg_number || g.primary.lot_number || '-';
  const lotSummaryParts = [g.primary.lot_number, g.primary.lot_name].filter(Boolean);
  const lotPill = lotSummaryParts.length
    ? `<span class="pill pill-green">Lot: ${escapeHtml(lotSummaryParts.join(' — '))}</span>`
    : '';
  const payPill = g.primary.payment_method ? statusPill(g.primary.payment_method) : '';

  card.innerHTML = `
    <div class="card-header">
      <div>
        <div class="inline-controls" style="margin-bottom:6px;">
          <button type="button" class="btn btn-ghost btn-sm no-print" onclick="closeSingleRegistrationView()">&larr; Back</button>
          <span class="pill pill-blue">Registration No.: ${escapeHtml(regNoLabel)}</span>
          ${lotPill}
          ${payPill}
          ${statusPill(g.primary.checkin_status || 'REGISTERED')}
          <span class="pill pill-gray">Entry ${index + 1} of ${groups.length}</span>
        </div>
        <h2>${escapeHtml(titleText)}</h2>
        <p class="muted">Submitted: ${escapeHtml(submittedAt)}</p>
      </div>
      <div class="inline-controls no-print">
        <button type="button" class="btn btn-ghost btn-sm" onclick="openSingleRegistrationView(${index - 1})" ${index <= 0 ? 'disabled' : ''}>&larr; Previous</button>
        <button type="button" class="btn btn-ghost btn-sm" onclick="openSingleRegistrationView(${index + 1})" ${index >= groups.length - 1 ? 'disabled' : ''}>Next &rarr;</button>
        ${editSingleBtn}
        <button type="button" class="btn btn-secondary btn-sm" onclick="exportSingleRegistrationView(${index}, 'excel')">Download Excel (.csv)</button>
        <button type="button" class="btn btn-primary btn-sm" onclick="exportSingleRegistrationView(${index}, 'pdf')">Save PDF</button>
      </div>
    </div>

    <div class="kpi-grid" style="margin-bottom:18px;">
      ${detailsHtml}
    </div>

    <h3 style="margin:0 0 10px;font-size:1rem;">Registered Events &amp; Members (${eventRows.length})</h3>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Registration No.</th>
            <th>Event</th>
            <th>Members</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>${eventRowsHtml}</tbody>
      </table>
    </div>
  `;
}

function toggleEditPaymentBox(method) {
  const input = document.getElementById('reg_edit_payment');
  if (!input) return;
  input.value = input.value === method ? '' : method;
  ['CASH', 'GPAY'].forEach((m) => {
    const btn = document.getElementById(`reg_edit_pay_${m}`);
    if (!btn) return;
    const active = input.value === m;
    btn.className = active ? 'btn btn-sm btn-primary' : 'btn btn-sm btn-ghost';
  });
}

function openEditRegistrationGroup(index, { keepReturnToSingle = false } = {}) {
  const groups = state.regGroups || [];
  const g = groups[index];
  const editCard = document.getElementById('reg-edit-card');
  const listCard = document.getElementById('reg-responses-list-card');
  const viewCard = document.getElementById('reg-single-view-card');
  if (!g || !editCard || !listCard) return;

  if (!keepReturnToSingle) {
    state.editReturnToSingleIndex = state.activeSingleRegIndex;
  }
  state.activeEditRegIndex = index;
  listCard.classList.add('hidden');
  viewCard?.classList.add('hidden');
  editCard.classList.remove('hidden');

  const fields = (state.regFields || []).filter((f) => f.field_type !== 'EVENT_TEAM');
  const titleText = getSingleRegistrationTitle(g);
  const currentRegNo = g.primary.reg_number || g.primary.lot_number || '-';
  const currentLot = g.primary.lot_number || '';
  const currentLotName = g.primary.lot_name || '';
  const currentPayment = String(g.primary.payment_method || '').toUpperCase();

  const customInputsHtml = fields.map((f) => {
    const val = g.primary.custom_answers?.[String(f.id)] ?? '';
    const inputId = `reg_edit_cf_${f.id}`;
    if (f.field_type === 'TEXTAREA') {
      return `
        <div class="field full">
          <label for="${inputId}">${escapeHtml(f.label)}</label>
          <textarea id="${inputId}" rows="2">${escapeHtml(val)}</textarea>
        </div>
      `;
    }
    if (f.field_type === 'SELECT') {
      const opts = (f.options || [])
        .map((o) => `<option value="${escapeHtml(o)}" ${o === val ? 'selected' : ''}>${escapeHtml(o)}</option>`)
        .join('');
      return `
        <div class="field">
          <label for="${inputId}">${escapeHtml(f.label)}</label>
          <select id="${inputId}"><option value="">Select...</option>${opts}</select>
        </div>
      `;
    }
    const isNum = f.field_type === 'NUMBER';
    const typeAttr = isNum ? 'number' : (f.field_type === 'EMAIL' ? 'email' : 'text');
    return `
      <div class="field">
        <label for="${inputId}">${escapeHtml(f.label)}</label>
        <input id="${inputId}" type="${typeAttr}"${isNum ? ' step="any"' : ''} value="${escapeHtml(val)}" />
      </div>
    `;
  }).join('');

  const eventRowsHtml = g.rows.map((r) => {
    const evLabel = r.event_name
      ? `${escapeHtml(r.event_name)}${r.event_code ? ` (${escapeHtml(r.event_code)})` : ''}`
      : 'General Registration';
    const membersVal = r.team_members || r.participant_name || '';
    const st = r.checkin_status || 'REGISTERED';
    return `
      <div class="event-admin-card" style="padding:12px 14px;margin-bottom:10px;">
        <div class="form-grid" style="align-items:end;">
          <div class="field" style="grid-column:1 / -1;">
            <strong style="color:#1d4ed8;">${evLabel}</strong>
          </div>
          <div class="field">
            <label for="reg_edit_members_${r.id}">Member Names (comma-separated)</label>
            <input id="reg_edit_members_${r.id}" type="text" value="${escapeHtml(membersVal)}" placeholder="Member 1, Member 2..." />
          </div>
          <div class="field">
            <label for="reg_edit_checkin_${r.id}">Present / Absent Status</label>
            <select id="reg_edit_checkin_${r.id}">
              <option value="REGISTERED" ${st === 'REGISTERED' ? 'selected' : ''}>Not Marked</option>
              <option value="CHECKED_IN" ${st === 'CHECKED_IN' ? 'selected' : ''}>Present</option>
              <option value="ABSENT" ${(st === 'ABSENT' || st === 'CHECKED_OUT') ? 'selected' : ''}>Absent</option>
            </select>
          </div>
        </div>
      </div>
    `;
  }).join('');

  editCard.innerHTML = `
    <div class="card-header">
      <div>
        <div class="inline-controls" style="margin-bottom:6px;">
          <button type="button" class="btn btn-ghost btn-sm" onclick="cancelEditRegistrationGroup()">&larr; Cancel</button>
          <span class="pill pill-blue">Registration No.: ${escapeHtml(currentRegNo)}</span>
          <span class="pill pill-amber">Editing Entry</span>
        </div>
        <h2>Edit Registration: ${escapeHtml(titleText)}</h2>
      </div>
    </div>
    <form onsubmit="submitEditRegistrationGroup(event, ${index})">
      <div class="form-grid" style="margin-bottom:16px;">
        <div class="field">
          <label for="reg_edit_lot">Lot No. (assigned at check-in)</label>
          <input id="reg_edit_lot" type="text" value="${escapeHtml(currentLot)}" placeholder="e.g. LOT-01" />
        </div>
        <div class="field">
          <label for="reg_edit_lot_name">Lot Name</label>
          <input id="reg_edit_lot_name" type="text" value="${escapeHtml(currentLotName)}" placeholder="e.g. Team Alpha" />
        </div>
        <div class="field full">
          <label>Payment Method</label>
          <input type="hidden" id="reg_edit_payment" value="${escapeHtml(currentPayment)}" />
          <div class="inline-controls">
            <button type="button" id="reg_edit_pay_CASH" class="btn btn-sm ${currentPayment === 'CASH' ? 'btn-primary' : 'btn-ghost'}" onclick="toggleEditPaymentBox('CASH')">Cash</button>
            <button type="button" id="reg_edit_pay_GPAY" class="btn btn-sm ${currentPayment === 'GPAY' ? 'btn-primary' : 'btn-ghost'}" onclick="toggleEditPaymentBox('GPAY')">GPay</button>
          </div>
        </div>
        ${customInputsHtml}
      </div>

      <h3 style="margin:0 0 10px;font-size:1rem;">Events &amp; Members (${g.rows.length})</h3>
      ${eventRowsHtml}

      <div class="inline-controls" style="margin-top:14px;">
        <button type="submit" class="btn btn-primary">Save Changes</button>
        <button type="button" class="btn btn-ghost" onclick="cancelEditRegistrationGroup()">Cancel</button>
      </div>
    </form>
  `;
}

function cancelEditRegistrationGroup() {
  const returnIdx = state.editReturnToSingleIndex;
  state.activeEditRegIndex = null;
  state.editReturnToSingleIndex = null;
  document.getElementById('reg-edit-card')?.classList.add('hidden');
  if (returnIdx !== null && returnIdx !== undefined && (state.regGroups || [])[returnIdx]) {
    openSingleRegistrationView(returnIdx);
  } else {
    state.activeSingleRegIndex = null;
    document.getElementById('reg-single-view-card')?.classList.add('hidden');
    document.getElementById('reg-responses-list-card')?.classList.remove('hidden');
  }
}

async function submitEditRegistrationGroup(e, index) {
  e.preventDefault();
  const g = (state.regGroups || [])[index];
  if (!g) return;

  const fields = (state.regFields || []).filter((f) => f.field_type !== 'EVENT_TEAM');
  const customAnswers = {};
  for (const f of fields) {
    const el = document.getElementById(`reg_edit_cf_${f.id}`);
    if (el) customAnswers[String(f.id)] = el.value.trim();
  }

  const lotVal = document.getElementById('reg_edit_lot')?.value.trim().toUpperCase() ?? '';
  const lotNameVal = document.getElementById('reg_edit_lot_name')?.value.trim() ?? '';
  const paymentVal = document.getElementById('reg_edit_payment')?.value ?? '';
  const groupUpdates = g.rows.map((r) => ({
    id: r.id,
    team_members: document.getElementById(`reg_edit_members_${r.id}`)?.value.trim() ?? (r.team_members || ''),
    checkin_status: document.getElementById(`reg_edit_checkin_${r.id}`)?.value || r.checkin_status || 'REGISTERED'
  }));

  try {
    await api(`/api/registrations/${g.primary.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        lot_number: lotVal,
        lot_name: lotNameVal,
        payment_method: paymentVal,
        custom_answers: customAnswers,
        group_updates: groupUpdates
      })
    });
    const returnIdx = state.editReturnToSingleIndex;
    state.activeEditRegIndex = null;
    state.editReturnToSingleIndex = null;
    state.activeSingleRegIndex = returnIdx !== null && returnIdx !== undefined ? returnIdx : null;
    showToast('Registration updated');
    await loadAll();
    if (state.activeSingleRegIndex === null) {
      document.getElementById('reg-edit-card')?.classList.add('hidden');
      document.getElementById('reg-responses-list-card')?.classList.remove('hidden');
    }
  } catch (err) {
    showToast(err.message, true);
  }
}

function exportSingleRegistrationView(index, format) {
  const g = (state.regGroups || [])[index];
  if (!g) return;
  const fields = (state.regFields || []).filter((f) => f.field_type !== 'EVENT_TEAM');
  const titleText = getSingleRegistrationTitle(g);
  const subtitleParts = [
    `Registration No.: ${g.primary.reg_number || g.primary.lot_number || '-'}`,
    ...fields.map((f) => `${f.label}: ${g.getFieldDisplay(f)}`)
  ];
  if (g.primary.lot_number) subtitleParts.push(`Lot No.: ${g.primary.lot_number}`);
  if (g.primary.lot_name) subtitleParts.push(`Lot Name: ${g.primary.lot_name}`);
  if (g.primary.payment_method) subtitleParts.push(`Payment: ${formatPaymentMethodLabel(g.primary.payment_method)}`);
  const subtitle = subtitleParts.join(' • ');

  const headers = ['Registration No.', 'Event', ...fields.map((f) => f.label), 'Members', 'Lot No.', 'Lot Name', 'Payment', 'Status'];
  const rows = g.rows.map((r) => [
    r.reg_number || r.lot_number || '-',
    r.event_name ? `${r.event_name}${r.event_code ? ` (${r.event_code})` : ''}` : 'General',
    ...fields.map((f) => (r.custom_answers && r.custom_answers[String(f.id)]) || '-'),
    r.team_members || r.participant_name || '-',
    r.lot_number || '-',
    r.lot_name || '-',
    formatPaymentMethodLabel(r.payment_method),
    formatCheckinStatusLabel(r.checkin_status)
  ]);

  if (format === 'excel') {
    downloadExcelCsv(`${sanitizeExportFilename(titleText)}_registration.csv`, headers, rows);
  } else {
    downloadTableAsPdf(
      `${titleText} — Registration Sheet`,
      subtitle,
      headers,
      rows
    );
  }
}

function renderRegEventParticipants() {
  const container = document.getElementById('reg-ep-sections');
  const badgeEl = document.getElementById('reg-nav-participants-count');
  const totalEventRegs = (state.registrations || []).filter((r) => r.event_id).length;
  if (badgeEl) badgeEl.textContent = String(totalEventRegs || (state.events || []).length);
  if (!container) return;

  const { sections, fields } = getRegEventWiseData();
  if (!sections.length) {
    container.innerHTML = '<p class="muted">No events added yet. Add events first to view event-wise participants.</p>';
    return;
  }

  container.innerHTML = sections.map(({ event: ev, rows }) => {
    const rowsHtml = rows.length
      ? rows.map((r) => {
          const regNo = r.reg_number || r.lot_number || '-';
          const collegeName = getEventParticipantCollegeName(r, fields);
          const membersText = r.team_members || r.participant_name || '-';
          return `
            <tr>
              <td><code>${escapeHtml(regNo)}</code></td>
              <td>${escapeHtml(collegeName)}</td>
              <td><strong>${escapeHtml(membersText)}</strong></td>
            </tr>
          `;
        }).join('')
      : `<tr><td colspan="3" class="muted">No participants registered for ${escapeHtml(ev.name)} yet.</td></tr>`;

    return `
      <div class="event-admin-card" style="margin-bottom:14px;">
        <div class="event-admin-card-head" style="margin-bottom:10px;">
          <div class="inline-controls">
            <h3 style="color:#1d4ed8;margin:0;">${escapeHtml(ev.name)}</h3>
            ${ev.code ? `<code>${escapeHtml(ev.code)}</code>` : ''}
            <span class="pill pill-blue">${rows.length} ${rows.length === 1 ? 'Team' : 'Teams'}</span>
          </div>
          <div class="inline-controls no-print">
            <button type="button" class="btn btn-sm btn-secondary" onclick="exportSingleRegEventParticipants(${ev.id}, 'excel')">Excel (.csv)</button>
            <button type="button" class="btn btn-sm btn-ghost" onclick="exportSingleRegEventParticipants(${ev.id}, 'pdf')">Save PDF</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Registration No.</th>
                <th>College Name</th>
                <th>Members</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  }).join('');
}

function getFilteredCheckinGroups() {
  const groups = state.regGroups || [];
  const statusFilter = document.getElementById('reg-ci-status-filter')?.value || '';
  if (!statusFilter) return groups;
  if (statusFilter === 'ABSENT') {
    return groups.filter((g) => {
      const st = g.primary.checkin_status || 'REGISTERED';
      return st === 'ABSENT' || st === 'CHECKED_OUT';
    });
  }
  return groups.filter((g) => (g.primary.checkin_status || 'REGISTERED') === statusFilter);
}

function renderRegCheckinPanel() {
  const groups = state.regGroups || [];
  const badgeEl = document.getElementById('reg-nav-checkin-count');
  const presentCount = groups.filter((g) => g.primary.checkin_status === 'CHECKED_IN').length;
  if (badgeEl) badgeEl.textContent = `${presentCount}/${groups.length}`;

  const summaryEl = document.getElementById('reg-ci-summary-line');
  if (summaryEl) {
    const absentCount = groups.filter(
      (g) => g.primary.checkin_status === 'ABSENT' || g.primary.checkin_status === 'CHECKED_OUT'
    ).length;
    summaryEl.textContent = `Total: ${groups.length} • Present: ${presentCount} • Absent: ${absentCount}`;
  }

  const tbody = document.getElementById('reg-ci-body');
  if (tbody) {
    const fields = (state.regFields || []).filter((f) => f.field_type !== 'EVENT_TEAM');
    const filtered = getFilteredCheckinGroups();
    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="muted">No registrations match this filter.</td></tr>';
    } else {
      tbody.innerHTML = filtered.map((g) => {
        const gIdx = groups.indexOf(g);
        const r = g.primary;
        const regNo = r.reg_number || r.lot_number || '-';
        const college = getEventParticipantCollegeName(r, fields);
        const st = r.checkin_status || 'REGISTERED';
        const payHtml = r.payment_method ? statusPill(r.payment_method) : '<span class="muted">-</span>';
        const quickBtn = st === 'CHECKED_IN'
          ? `<button type="button" class="btn btn-sm btn-danger" onclick="saveCheckinGroupAction(${gIdx}, 'ABSENT', true)">Absent</button>`
          : `<button type="button" class="btn btn-sm btn-success" onclick="selectCheckinGroup(${gIdx})">Present</button>`;
        return `
          <tr>
            <td><button type="button" onclick="selectCheckinGroup(${gIdx})" style="background:none;border:0;padding:0;color:#1d4ed8;font-weight:700;cursor:pointer;text-decoration:underline;font:inherit;">${escapeHtml(regNo)}</button></td>
            <td><strong>${escapeHtml(college)}</strong></td>
            <td>${r.lot_number ? `<code>${escapeHtml(r.lot_number)}</code>` : '<span class="muted">-</span>'}</td>
            <td>${r.lot_name ? escapeHtml(r.lot_name) : '<span class="muted">-</span>'}</td>
            <td>${payHtml}</td>
            <td>${statusPill(st)}</td>
            <td class="no-print">
              <div class="inline-controls">
                <button type="button" class="btn btn-sm btn-secondary" onclick="selectCheckinGroup(${gIdx})">Lot / Pay</button>
                ${quickBtn}
              </div>
            </td>
          </tr>
        `;
      }).join('');
    }
  }

  if (state.activeCheckinRegIndex !== null && state.activeCheckinRegIndex !== undefined) {
    if (state.activeCheckinRegIndex < groups.length) {
      selectCheckinGroup(state.activeCheckinRegIndex);
    } else {
      state.activeCheckinRegIndex = null;
      const box = document.getElementById('reg-ci-selected-box');
      if (box) box.innerHTML = '';
    }
  }
}

function toggleCheckinPaymentBox(method) {
  const input = document.getElementById('reg-ci-payment-val');
  if (!input) return;
  input.value = input.value === method ? '' : method;
  ['CASH', 'GPAY'].forEach((m) => {
    const btn = document.getElementById(`reg-ci-pay-${m}`);
    if (!btn) return;
    const active = input.value === m;
    btn.className = active ? 'btn btn-primary' : 'btn btn-ghost';
    btn.textContent = m === 'CASH'
      ? (active ? '✓ Cash' : 'Cash')
      : (active ? '✓ GPay' : 'GPay');
  });
}

function findRegistrationForCheckin(e) {
  if (e) e.preventDefault();
  const q = (document.getElementById('reg-ci-search')?.value || '').trim().toLowerCase();
  const box = document.getElementById('reg-ci-selected-box');
  const groups = state.regGroups || [];
  if (!box) return;
  if (!q) {
    box.innerHTML = '<p class="muted">Enter a Registration No. (e.g. REG-001) or College name above to check in.</p>';
    return;
  }

  const exactMatches = [];
  const partialMatches = [];
  const fields = (state.regFields || []).filter((f) => f.field_type !== 'EVENT_TEAM');

  groups.forEach((g, idx) => {
    const r = g.primary;
    const regNo = String(r.reg_number || r.lot_number || '').toLowerCase();
    const college = String(getEventParticipantCollegeName(r, fields)).toLowerCase();
    const lot = String(r.lot_number || '').toLowerCase();
    const lotName = String(r.lot_name || '').toLowerCase();
    if (regNo === q || lot === q) {
      exactMatches.push({ g, idx });
    } else if (
      regNo.includes(q) ||
      lot.includes(q) ||
      lotName.includes(q) ||
      college.includes(q) ||
      g.membersSummary.toLowerCase().includes(q)
    ) {
      partialMatches.push({ g, idx });
    }
  });

  const hits = exactMatches.length ? exactMatches : partialMatches;
  if (!hits.length) {
    state.activeCheckinRegIndex = null;
    box.innerHTML = `<p class="muted" style="color:#b91c1c;">No registration found matching "${escapeHtml(q)}".</p>`;
    return;
  }
  if (hits.length === 1) {
    selectCheckinGroup(hits[0].idx);
    return;
  }

  box.innerHTML = `
    <div class="card" style="background:var(--surface-alt,#f8fafc);margin:0;padding:12px;">
      <p style="margin:0 0 8px;font-weight:600;">Multiple matches found — click one to open:</p>
      <div class="inline-controls">
        ${hits.map(({ g, idx }) => {
          const r = g.primary;
          const regNo = r.reg_number || r.lot_number || '-';
          const college = getEventParticipantCollegeName(r, fields);
          return `<button type="button" class="btn btn-sm btn-secondary" onclick="selectCheckinGroup(${idx})">${escapeHtml(regNo)} — ${escapeHtml(college)}</button>`;
        }).join('')}
      </div>
    </div>
  `;
}

function selectCheckinGroup(index) {
  const groups = state.regGroups || [];
  const g = groups[index];
  const box = document.getElementById('reg-ci-selected-box');
  if (!g || !box) return;

  state.activeCheckinRegIndex = index;
  const r = g.primary;
  const fields = (state.regFields || []).filter((f) => f.field_type !== 'EVENT_TEAM');
  const regNo = r.reg_number || r.lot_number || '-';
  const college = getEventParticipantCollegeName(r, fields);
  const currentPayment = String(r.payment_method || '').toUpperCase();
  const st = r.checkin_status || 'REGISTERED';
  const editable = canEditRegistrations();

  box.innerHTML = `
    <div class="card" style="background:var(--surface-alt,#f8fafc);border:1px solid var(--border);margin:0;padding:16px;">
      <div class="card-header" style="margin-bottom:12px;">
        <div>
          <div class="inline-controls" style="margin-bottom:4px;">
            <span class="pill pill-blue">Registration No.: ${escapeHtml(regNo)}</span>
            ${statusPill(st)}
            ${currentPayment ? statusPill(currentPayment) : ''}
          </div>
          <h3 style="margin:4px 0 2px;">${escapeHtml(college)}</h3>
          <p class="muted" style="margin:0;">Events: ${escapeHtml(g.eventSummary)}${g.hasAnyEvent ? ` • Members: ${escapeHtml(g.membersSummary)}` : ''}</p>
        </div>
        <button type="button" class="btn btn-sm btn-ghost" onclick="state.activeCheckinRegIndex=null;document.getElementById('reg-ci-selected-box').innerHTML='';">Close</button>
      </div>

      <div class="form-grid" style="margin-bottom:14px;">
        <div class="field">
          <label for="reg-ci-lot-no">Lot No. *</label>
          <input id="reg-ci-lot-no" type="text" value="${escapeHtml(r.lot_number || '')}" placeholder="e.g. L-01 or 101" ${editable ? '' : 'disabled'} />
        </div>
        <div class="field">
          <label for="reg-ci-lot-name">Lot Name</label>
          <input id="reg-ci-lot-name" type="text" value="${escapeHtml(r.lot_name || '')}" placeholder="e.g. Team Alpha / Phoenix" ${editable ? '' : 'disabled'} />
        </div>
      </div>

      <div class="field" style="margin-bottom:14px;">
        <label>Payment Method Click Box</label>
        <input type="hidden" id="reg-ci-payment-val" value="${escapeHtml(currentPayment)}" />
        <div class="inline-controls">
          <button type="button" id="reg-ci-pay-CASH" class="btn ${currentPayment === 'CASH' ? 'btn-primary' : 'btn-ghost'}" onclick="toggleCheckinPaymentBox('CASH')" ${editable ? '' : 'disabled'}>${currentPayment === 'CASH' ? '✓ Cash' : 'Cash'}</button>
          <button type="button" id="reg-ci-pay-GPAY" class="btn ${currentPayment === 'GPAY' ? 'btn-primary' : 'btn-ghost'}" onclick="toggleCheckinPaymentBox('GPAY')" ${editable ? '' : 'disabled'}>${currentPayment === 'GPAY' ? '✓ GPay' : 'GPay'}</button>
        </div>
      </div>

      ${editable ? `
        <div class="inline-controls">
          <button type="button" class="btn btn-success" onclick="saveCheckinGroupAction(${index}, 'CHECKED_IN')">&#10003; Present</button>
          <button type="button" class="btn btn-danger" onclick="saveCheckinGroupAction(${index}, 'ABSENT')">&#10007; Absent</button>
          <button type="button" class="btn btn-ghost" onclick="saveCheckinGroupAction(${index}, null)">Save Lot / Payment Only</button>
        </div>
      ` : '<p class="muted">View-only role cannot update attendance details.</p>'}
    </div>
  `;
}

async function saveCheckinGroupAction(index, nextStatus, useExistingValues = false) {
  const g = (state.regGroups || [])[index];
  if (!g) return;
  const r = g.primary;
  const lotNo = useExistingValues
    ? (r.lot_number || '')
    : (document.getElementById('reg-ci-lot-no')?.value.trim().toUpperCase() ?? (r.lot_number || ''));
  const lotName = useExistingValues
    ? (r.lot_name || '')
    : (document.getElementById('reg-ci-lot-name')?.value.trim() ?? (r.lot_name || ''));
  const paymentMethod = useExistingValues
    ? (r.payment_method || '')
    : (document.getElementById('reg-ci-payment-val')?.value ?? (r.payment_method || ''));
  const statusToSave = nextStatus || r.checkin_status || 'REGISTERED';

  try {
    await api(`/api/registrations/${r.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        sync_group: true,
        lot_number: lotNo,
        lot_name: lotName,
        payment_method: paymentMethod,
        checkin_status: statusToSave
      })
    });
    const regNo = r.reg_number || lotNo || 'Team';
    showToast(
      statusToSave === 'CHECKED_IN'
        ? `${regNo} marked Present${lotNo ? ` (${lotNo})` : ''}`
        : ((statusToSave === 'ABSENT' || statusToSave === 'CHECKED_OUT')
            ? `${regNo} marked Absent`
            : `${regNo} details saved`)
    );
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
}

function renderOwnerAttendanceReport() {
  const kpiEl = document.getElementById('owner-att-kpi');
  const tbody = document.getElementById('owner-att-body');
  if (!kpiEl && !tbody) return;

  const groups = state.regGroups || [];
  const presentCount = groups.filter((g) => g.primary.checkin_status === 'CHECKED_IN').length;
  const absentCount = groups.filter(
    (g) => g.primary.checkin_status === 'ABSENT' || g.primary.checkin_status === 'CHECKED_OUT'
  ).length;
  const notMarkedCount = groups.length - presentCount - absentCount;
  const cashCount = groups.filter((g) => String(g.primary.payment_method || '').toUpperCase() === 'CASH').length;
  const gpayCount = groups.filter((g) => String(g.primary.payment_method || '').toUpperCase() === 'GPAY').length;

  if (kpiEl) {
    kpiEl.innerHTML = `
      <div class="kpi-card"><div class="kpi-label">Total Teams</div><div class="kpi-value">${groups.length}</div></div>
      <div class="kpi-card"><div class="kpi-label">Present</div><div class="kpi-value">${presentCount}</div></div>
      <div class="kpi-card"><div class="kpi-label">Absent</div><div class="kpi-value">${absentCount}</div></div>
      <div class="kpi-card"><div class="kpi-label">Not Marked</div><div class="kpi-value">${notMarkedCount}</div></div>
      <div class="kpi-card"><div class="kpi-label">Cash Paid</div><div class="kpi-value">${cashCount}</div></div>
      <div class="kpi-card"><div class="kpi-label">GPay Paid</div><div class="kpi-value">${gpayCount}</div></div>
    `;
  }

  if (!tbody) return;
  const filtered = getFilteredOwnerAttendanceGroups();
  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="muted">No teams marked Present or Absent yet.</td></tr>';
    return;
  }

  const fields = (state.regFields || []).filter((f) => f.field_type !== 'EVENT_TEAM');
  tbody.innerHTML = filtered.map((g) => {
    const r = g.primary;
    const regNo = r.reg_number || r.lot_number || '-';
    const college = getEventParticipantCollegeName(r, fields);
    const st = r.checkin_status || 'REGISTERED';
    const payHtml = r.payment_method ? statusPill(r.payment_method) : '<span class="muted">-</span>';
    return `
      <tr>
        <td><code>${escapeHtml(regNo)}</code></td>
        <td><strong>${escapeHtml(college)}</strong></td>
        <td>${r.lot_number ? `<code>${escapeHtml(r.lot_number)}</code>` : '<span class="muted">-</span>'}</td>
        <td>${r.lot_name ? escapeHtml(r.lot_name) : '<span class="muted">-</span>'}</td>
        <td>${formatGroupedMembersHtml(g, true)}</td>
        <td>${payHtml}</td>
        <td>${statusPill(st)}</td>
      </tr>
    `;
  }).join('');
}

async function loadScoreboard() {
  if (!state.activeProjectId || !isOwner()) return;
  const data = await api(`/api/scoreboard?projectId=${state.activeProjectId}`);
  state.scoreboard = {
    events: data.events || [],
    rounds: data.rounds || [],
    roundScores: data.roundScores || [],
    fields: data.fields || [],
    registrations: data.registrations || []
  };
  renderOwnerScoreAndWinners();
}

function renderOwnerScoreAndWinners() {
  const kpiEl = document.getElementById('owner-win-kpi');
  const podiumEl = document.getElementById('owner-win-podium');
  const tbody = document.getElementById('owner-win-body');
  if (!kpiEl && !podiumEl && !tbody) return;

  const sb = state.scoreboard || {};
  const allEvents = sb.events?.length ? sb.events : (state.events || []);
  const allRounds = sb.rounds || [];
  const allEntries = buildOwnerScoreboardEntries();
  const scoredCount = allEntries.filter((e) => e.hasScore).length;
  const firstCount = allEntries.filter((e) => e.reg.prize_position === '1ST').length;
  const secondCount = allEntries.filter((e) => e.reg.prize_position === '2ND').length;
  const thirdPlusCount = allEntries.filter(
    (e) => e.reg.prize_position === '3RD' || e.reg.prize_position === 'CONSOLATION'
  ).length;

  if (kpiEl) {
    kpiEl.innerHTML = `
      <div class="kpi-card"><div class="kpi-label">Events</div><div class="kpi-value">${allEvents.length}</div></div>
      <div class="kpi-card"><div class="kpi-label">Event Rounds</div><div class="kpi-value">${allRounds.length}</div></div>
      <div class="kpi-card"><div class="kpi-label">Scored Teams</div><div class="kpi-value">${scoredCount}</div></div>
      <div class="kpi-card"><div class="kpi-label">1st Prize</div><div class="kpi-value">${firstCount}</div></div>
      <div class="kpi-card"><div class="kpi-label">2nd Prize</div><div class="kpi-value">${secondCount}</div></div>
      <div class="kpi-card"><div class="kpi-label">3rd / Consolation</div><div class="kpi-value">${thirdPlusCount}</div></div>
    `;
  }

  const eventFilter = document.getElementById('owner-win-event-filter')?.value || '';
  const searchQuery = (document.getElementById('owner-win-search')?.value || '').trim().toLowerCase();

  if (podiumEl) {
    const winnerEntries = allEntries
      .filter((entry) => {
        if (!entry.reg.prize_position) return false;
        if (eventFilter && String(entry.reg.event_id || '') !== String(eventFilter)) return false;
        if (!searchQuery) return true;
        const r = entry.reg;
        return `${r.reg_number || ''} ${r.lot_number || ''} ${r.lot_name || ''} ${entry.college} ${entry.members} ${entry.event?.name || ''}`
          .toLowerCase()
          .includes(searchQuery);
      })
      .sort((a, b) => {
        if (a.eventOrder !== b.eventOrder) return a.eventOrder - b.eventOrder;
        const pDiff = getPrizeRankOrder(a.reg.prize_position) - getPrizeRankOrder(b.reg.prize_position);
        if (pDiff !== 0) return pDiff;
        return a.reg.id - b.reg.id;
      });

    if (!winnerEntries.length) {
      podiumEl.innerHTML = `
        <div class="card" style="background:var(--surface-alt);margin:0;padding:14px;">
          <p class="muted" style="margin:0;">No prize winners declared yet. Select <strong>1st / 2nd / 3rd Prize</strong> below or click <strong>Auto-Pick Top 3 Winners</strong>.</p>
        </div>
      `;
    } else {
      const groupedByEvent = new Map();
      for (const entry of winnerEntries) {
        const key = String(entry.event?.id || 0);
        if (!groupedByEvent.has(key)) {
          groupedByEvent.set(key, { event: entry.event, items: [] });
        }
        groupedByEvent.get(key).items.push(entry);
      }

      podiumEl.innerHTML = Array.from(groupedByEvent.values())
        .map(({ event, items }) => {
          const evTitle = event
            ? `${escapeHtml(event.name)}${event.code ? ` <code>${escapeHtml(event.code)}</code>` : ''}`
            : 'General';
          const cardsHtml = items
            .map((entry) => {
              const r = entry.reg;
              const regLot = [r.reg_number, r.lot_number ? `Lot ${r.lot_number}` : '', r.lot_name]
                .filter(Boolean)
                .join(' • ');
              return `
                <div class="kpi-card" style="text-align:left;padding:14px;">
                  <div class="inline-controls" style="justify-content:space-between;margin-bottom:6px;">
                    ${statusPill(r.prize_position)}
                    <strong>${entry.hasScore ? `Score: ${escapeHtml(entry.totalScore)}` : 'No score'}</strong>
                  </div>
                  <div style="font-size:1rem;font-weight:700;">${escapeHtml(entry.college)}</div>
                  <div class="muted" style="font-size:0.84rem;margin-top:2px;">${escapeHtml(entry.members)}</div>
                  ${regLot ? `<div class="muted" style="font-size:0.8rem;margin-top:4px;">${escapeHtml(regLot)}</div>` : ''}
                  ${r.prize_note ? `<div style="font-size:0.82rem;margin-top:6px;color:#1d4ed8;font-weight:600;">${escapeHtml(r.prize_note)}</div>` : ''}
                </div>
              `;
            })
            .join('');
          return `
            <div style="margin-bottom:14px;">
              <h3 style="margin:0 0 8px;">${evTitle} — Prize Winners</h3>
              <div class="kpi-grid" style="margin-bottom:0;">${cardsHtml}</div>
            </div>
          `;
        })
        .join('');
    }
  }

  if (!tbody) return;
  const filtered = getFilteredOwnerScoreboardEntries();
  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="muted">No teams or scores match this filter.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered
    .map((entry) => {
      const r = entry.reg;
      const evLabel = entry.event
        ? `<strong style="color:#1d4ed8;">${escapeHtml(entry.event.name)}</strong>${entry.event.code ? `<br /><code>${escapeHtml(entry.event.code)}</code>` : ''}`
        : '<span class="muted">General</span>';
      const regParts = [];
      if (r.reg_number) regParts.push(`<code>${escapeHtml(r.reg_number)}</code>`);
      if (r.lot_number) regParts.push(`<span class="pill pill-blue">Lot ${escapeHtml(r.lot_number)}</span>`);
      if (r.lot_name) regParts.push(`<span class="muted">${escapeHtml(r.lot_name)}</span>`);

      const roundHtmlParts = entry.roundItems.map((item) => {
        const scorePart = item.score !== null ? `<strong>${escapeHtml(item.score)}</strong>` : '<span class="muted">-</span>';
        const selPart = item.selectionStatus === 'SELECTED'
          ? ' <span style="color:#15803d;font-weight:700;">&#10003;</span>'
          : (item.selectionStatus === 'REJECTED' ? ' <span style="color:#b91c1c;font-weight:700;">&#10007;</span>' : '');
        return `<div style="font-size:0.84rem;margin-bottom:2px;">${escapeHtml(item.round.name)}: ${scorePart}${selPart}</div>`;
      });
      if (entry.prelimScore !== null) {
        roundHtmlParts.push(`<div style="font-size:0.84rem;">Prelim: <strong>${escapeHtml(entry.prelimScore)}</strong></div>`);
      }
      const scoresHtml = roundHtmlParts.length
        ? roundHtmlParts.join('')
        : '<span class="muted">No scores yet</span>';

      const prize = r.prize_position || '';
      return `
        <tr>
          <td>${evLabel}</td>
          <td>${regParts.length ? regParts.join('<br />') : '<span class="muted">-</span>'}</td>
          <td><strong>${escapeHtml(entry.college)}</strong></td>
          <td>${escapeHtml(entry.members)}</td>
          <td>${scoresHtml}</td>
          <td><strong>${entry.hasScore ? escapeHtml(entry.totalScore) : '-'}</strong></td>
          <td>
            <select id="owner-win-prize-${r.id}" onchange="savePrizeWinner(${r.id}, true)" style="min-width:130px;padding:6px 8px;font-size:0.86rem;">
              <option value="" ${prize === '' ? 'selected' : ''}>— No Prize —</option>
              <option value="1ST" ${prize === '1ST' ? 'selected' : ''}>1st Prize</option>
              <option value="2ND" ${prize === '2ND' ? 'selected' : ''}>2nd Prize</option>
              <option value="3RD" ${prize === '3RD' ? 'selected' : ''}>3rd Prize</option>
              <option value="CONSOLATION" ${prize === 'CONSOLATION' ? 'selected' : ''}>Consolation</option>
            </select>
            ${prize ? `<div style="margin-top:4px;">${statusPill(prize)}</div>` : ''}
          </td>
          <td class="no-print">
            <div class="inline-controls">
              <input id="owner-win-note-${r.id}" type="text" value="${escapeHtml(r.prize_note || '')}" placeholder="Prize / Cash note..." style="min-width:140px;" />
              <button type="button" class="btn btn-sm btn-primary" onclick="savePrizeWinner(${r.id})">Save</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

async function savePrizeWinner(regId, instantFromSelect = false) {
  const prizePosition = document.getElementById(`owner-win-prize-${regId}`)?.value ?? '';
  const prizeNote = document.getElementById(`owner-win-note-${regId}`)?.value.trim() ?? '';
  try {
    await api(`/api/registrations/${regId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        prize_position: prizePosition,
        prize_note: prizeNote
      })
    });
    const label = formatPrizeLabel(prizePosition);
    showToast(prizePosition ? `${label} saved` : (instantFromSelect ? 'Prize cleared' : 'Prize details saved'));
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function autoPickPrizeWinners() {
  const selectedEventId = document.getElementById('owner-win-event-filter')?.value || '';
  const targetEvents = selectedEventId
    ? (state.events || []).filter((e) => String(e.id) === String(selectedEventId))
    : (state.events || []);

  if (!targetEvents.length) {
    showToast('Create an event first', true);
    return;
  }
  const promptText = selectedEventId
    ? `Auto-pick Top 3 Prize Winners (1st, 2nd, 3rd) by score for "${targetEvents[0].name}"?`
    : `Auto-pick Top 3 Prize Winners (1st, 2nd, 3rd) by score across all ${targetEvents.length} events?`;
  if (!confirm(promptText)) return;

  try {
    let totalPicked = 0;
    for (const ev of targetEvents) {
      const res = await api(`/api/events/${ev.id}/auto-prizes`, {
        method: 'POST',
        body: '{}'
      });
      totalPicked += (res.winners || []).length;
    }
    showToast(totalPicked > 0 ? `Assigned Top ${totalPicked} prize winner(s)` : 'No scored teams found yet to assign prizes');
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
}

function startEditRegistration(regId) {
  const reg = state.registrations.find((r) => r.id === regId);
  if (!reg) return;
  document.getElementById('edit-reg-id').value = reg.id;
  document.getElementById('edit-reg-title').textContent = `Edit Response: ${reg.lot_number}`;

  const container = document.getElementById('edit-reg-custom-fields');
  const fields = state.regFields || [];
  if (fields.length > 0) {
    container.innerHTML = `<div class="form-grid">${fields.map((f) => {
      const val = reg.custom_answers?.[String(f.id)] ?? '';
      const inputId = `edit_cf_${f.id}`;
      if (f.field_type === 'TEXTAREA') {
        return `
          <div class="field full">
            <label for="${inputId}">${escapeHtml(f.label)}</label>
            <textarea id="${inputId}" rows="2">${escapeHtml(val)}</textarea>
          </div>
        `;
      }
      if (f.field_type === 'SELECT') {
        const opts = (f.options || [])
          .map((o) => `<option value="${escapeHtml(o)}" ${o === val ? 'selected' : ''}>${escapeHtml(o)}</option>`)
          .join('');
        return `
          <div class="field">
            <label for="${inputId}">${escapeHtml(f.label)}</label>
            <select id="${inputId}"><option value="">Select...</option>${opts}</select>
          </div>
        `;
      }
      const isNum = f.field_type === 'NUMBER';
      const minAttr = isNum && f.min_value !== null && f.min_value !== undefined ? ` min="${escapeHtml(f.min_value)}"` : '';
      const maxAttr = isNum && f.max_value !== null && f.max_value !== undefined ? ` max="${escapeHtml(f.max_value)}"` : '';
      return `
        <div class="field">
          <label for="${inputId}">${escapeHtml(f.label)}</label>
          <input id="${inputId}" type="${isNum ? 'number' : 'text'}"${isNum ? ' step="any"' : ''}${minAttr}${maxAttr} value="${escapeHtml(val)}" />
        </div>
      `;
    }).join('')}</div>`;
  } else {
    container.innerHTML = `
      <div class="form-grid">
        <div class="field">
          <label for="edit-fallback-name">Participant Name</label>
          <input id="edit-fallback-name" type="text" value="${escapeHtml(reg.participant_name)}" />
        </div>
        <div class="field">
          <label for="edit-fallback-phone">Phone</label>
          <input id="edit-fallback-phone" type="text" value="${escapeHtml(reg.phone || '')}" />
        </div>
      </div>
    `;
  }

  document.getElementById('edit-reg-checkin').value = reg.checkin_status;
  document.getElementById('edit-reg-remarks').value = reg.remarks || '';
  document.getElementById('edit-reg-card').classList.remove('hidden');
  document.getElementById('edit-reg-card').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function cancelEditRegistration() {
  document.getElementById('edit-reg-form')?.reset();
  const idEl = document.getElementById('edit-reg-id');
  if (idEl) idEl.value = '';
  document.getElementById('edit-reg-card')?.classList.add('hidden');
}

async function setCheckin(regId, checkinStatus) {
  try {
    await api(`/api/registrations/${regId}`, {
      method: 'PATCH',
      body: JSON.stringify({ checkin_status: checkinStatus })
    });
    showToast(`Attendance updated to ${checkinStatus}`);
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function deleteRegistration(regId, groupIdsCsv = '', submissionId = '') {
  if (!confirm('Remove this registration entry?')) return;
  try {
    let url = `/api/registrations/${regId}`;
    if (submissionId) {
      url += '?scope=group';
    } else if (groupIdsCsv && groupIdsCsv.includes(',')) {
      url += `?ids=${encodeURIComponent(groupIdsCsv)}`;
    }
    await api(url, { method: 'DELETE' });
    showToast('Registration deleted');
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
}

// Content Boxes (Registration Admin & Owner)
function renderContentBoxes() {
  const container = document.getElementById('content-boxes-list');
  if (!container) return;
  const countEl = document.getElementById('content-box-count');
  if (countEl) countEl.textContent = String(state.contentBoxes.length);
  if (!state.contentBoxes.length) {
    container.innerHTML = '<p class="muted">No content boxes added yet. Add instructions, venue updates, or registration notes on the left.</p>';
    return;
  }
  const editable = canEditRegistrations();
  container.innerHTML = state.contentBoxes.map((box) => `
    <div class="event-item">
      <div>
        <h4>${escapeHtml(box.title)} ${box.show_on_register_link ? '<span class="pill pill-blue">On Reg Link</span>' : '<span class="pill pill-gray">Desk Only</span>'}</h4>
        <p style="margin:4px 0;white-space:pre-wrap;font-size:0.88rem;">${escapeHtml(box.content)}</p>
        <div class="event-meta">Added by ${escapeHtml(box.created_by || 'Admin')}</div>
      </div>
      ${editable ? `
        <div class="inline-controls no-print">
          <button type="button" class="btn btn-sm btn-ghost" onclick="editContentBox(${box.id})">Edit</button>
          <button type="button" class="btn btn-sm btn-danger" onclick="deleteContentBox(${box.id})">Delete</button>
        </div>
      ` : ''}
    </div>
  `).join('');
}

function getConfirmationTypeLabel(type) {
  const labels = {
    info: 'Information',
    announcement: 'Announcement',
    success: 'Success',
    warning: 'Important / Warning'
  };
  return labels[type] || labels.info;
}

function updateRegistrationConfirmationPreview() {
  const preview = document.getElementById('registration-confirmation-preview');
  const empty = document.getElementById('registration-confirmation-preview-empty');
  if (!preview || !empty) return;

  const enabled = document.getElementById('registration-confirmation-enabled').checked;
  const type = document.getElementById('registration-confirmation-type').value;
  const message = document.getElementById('registration-confirmation-message').value.trim();
  const imageData = state.registrationConfirmation?.image_data || '';
  const image = document.getElementById('registration-confirmation-preview-image');
  const emptyText = !enabled
    ? 'This participant message is disabled.'
    : 'Add a message or image to preview the confirmation information.';

  empty.textContent = emptyText;
  empty.classList.toggle('hidden', enabled && Boolean(message || imageData));
  preview.classList.toggle('hidden', !enabled || (!message && !imageData));

  const typeEl = document.getElementById('registration-confirmation-preview-type');
  typeEl.textContent = getConfirmationTypeLabel(type);
  typeEl.className = `confirmation-type confirmation-type--${type}`;
  document.getElementById('registration-confirmation-preview-message').textContent = message;
  image.classList.toggle('hidden', !imageData);
  if (imageData) image.src = imageData;
  else image.removeAttribute('src');
}

function renderRegistrationConfirmationEditor() {
  if (!canEditRegistrations()) return;
  const confirmation = state.registrationConfirmation || {};
  const enabled = document.getElementById('registration-confirmation-enabled');
  const type = document.getElementById('registration-confirmation-type');
  const message = document.getElementById('registration-confirmation-message');
  if (!enabled || !type || !message) return;

  enabled.checked = confirmation.enabled !== false;
  type.value = ['info', 'announcement', 'success', 'warning'].includes(confirmation.message_type)
    ? confirmation.message_type
    : 'info';
  message.value = confirmation.message || '';
  document.getElementById('registration-confirmation-image').value = '';
  document.getElementById('registration-confirmation-image-status').textContent =
    confirmation.image_data ? 'An image is saved.' : 'No image selected.';
  document.getElementById('registration-confirmation-remove-image').classList.toggle('hidden', !confirmation.image_data);
  updateRegistrationConfirmationPreview();
}

function editContentBox(boxId) {
  const box = state.contentBoxes.find((b) => b.id === boxId);
  if (!box) return;
  document.getElementById('content-box-id').value = box.id;
  document.getElementById('content-box-title').value = box.title;
  document.getElementById('content-box-body').value = box.content;
  document.getElementById('content-box-public').checked = Boolean(box.show_on_register_link);
  document.getElementById('content-box-submit-btn').textContent = 'Update Content Box';
  document.getElementById('content-box-reset-btn').classList.remove('hidden');
}

function resetContentBoxForm() {
  document.getElementById('content-box-form').reset();
  document.getElementById('content-box-id').value = '';
  document.getElementById('content-box-public').checked = true;
  document.getElementById('content-box-submit-btn').textContent = '+ Add Content Box';
  document.getElementById('content-box-reset-btn').classList.add('hidden');
}

async function deleteContentBox(boxId) {
  if (!confirm('Delete this content box?')) return;
  try {
    await api(`/api/content-boxes/${boxId}`, { method: 'DELETE' });
    showToast('Content box deleted');
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function loadShortlist() {
  const eventId = document.getElementById('shortlist-event-select').value;
  const tbody = document.getElementById('shortlist-body');
  const meta = document.getElementById('shortlist-meta');
  if (!eventId) {
    meta.textContent = 'Create an event first to manage preliminary scores and shortlisting.';
    tbody.innerHTML = '<tr><td colspan="10" class="muted">No events available.</td></tr>';
    return;
  }
  const event = state.events.find((e) => String(e.id) === String(eventId));
  meta.textContent = `${event.name} (${event.code}) • Max Score: ${event.max_score} • Top ${event.qualifiers_limit} qualify for Finals`;

  const { registrations } = await api(`/api/registrations?projectId=${state.activeProjectId}&eventId=${eventId}`);
  state.shortlistRows = registrations;
  if (!registrations.length) {
    tbody.innerHTML = '<tr><td colspan="10" class="muted">No participants registered for this event yet.</td></tr>';
    return;
  }

  const editable = isOwner();
  tbody.innerHTML = registrations.map((r, index) => `
    <tr>
      <td><strong>${r.prelim_score !== null ? `#${index + 1}` : '-'}</strong></td>
      <td><strong>${escapeHtml(r.lot_number)}</strong></td>
      <td>${escapeHtml(r.college_name)}</td>
      <td><strong>${escapeHtml(r.participant_name)}</strong><br /><span class="muted">${escapeHtml(r.team_members)}</span></td>
      <td>${statusPill(r.checkin_status)}</td>
      <td><input class="score-input" type="number" step="0.5" max="${escapeHtml(event.max_score)}" id="score-${r.id}" value="${r.prelim_score ?? ''}" placeholder="0" ${editable ? '' : 'disabled'} /></td>
      <td><input class="score-input" type="number" step="0.5" id="tie-${r.id}" value="${r.tie_breaker_score ?? 0}" ${editable ? '' : 'disabled'} /></td>
      <td><input class="remarks-input" type="text" id="remarks-${r.id}" value="${escapeHtml(r.remarks || '')}" placeholder="Notes" ${editable ? '' : 'disabled'} /></td>
      <td>
        ${statusPill(r.qualification_status)}
        ${r.manual_override ? '<div class="muted" style="font-size:0.72rem;">Manual override</div>' : ''}
      </td>
      <td class="no-print">
        ${editable ? `
          <div class="inline-controls">
            <button class="btn btn-sm btn-primary" onclick="saveScore(${r.id})">Save</button>
            <select onchange="overrideQualification(${r.id}, this.value)" style="min-width:115px;padding:4px 6px;font-size:0.78rem;">
              <option value="">Override...</option>
              <option value="QUALIFIED">Force Qualify</option>
              <option value="NOT_QUALIFIED">Force Eliminate</option>
            </select>
          </div>
        ` : '<span class="muted">Owner only</span>'}
      </td>
    </tr>
  `).join('');
}

async function saveScore(regId) {
  const scoreVal = document.getElementById(`score-${regId}`).value;
  const tieVal = document.getElementById(`tie-${regId}`).value;
  const remarksVal = document.getElementById(`remarks-${regId}`).value;

  try {
    await api(`/api/registrations/${regId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        prelim_score: scoreVal === '' ? null : Number(scoreVal),
        tie_breaker_score: Number(tieVal || 0),
        remarks: remarksVal,
        checkin_status: scoreVal !== '' ? 'CHECKED_IN' : undefined
      })
    });
    showToast('Prelim score saved');
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function overrideQualification(regId, qualStatus) {
  if (!qualStatus) return;
  try {
    await api(`/api/registrations/${regId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        qualification_status: qualStatus,
        manual_override: true
      })
    });
    showToast(`Qualification manually set to ${qualStatus}`);
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
}

// Event Admin Workspace (Left Sidebar Navigation, Team Size, Participants, Attendance & Rounds)
function selectEventAdminSection(section) {
  state.eaActiveSection = section || 'overview';
  document.querySelectorAll('[data-ea-panel]').forEach((panel) => {
    panel.classList.toggle('active', panel.dataset.eaPanel === state.eaActiveSection);
  });
  document.querySelectorAll('[data-ea-nav]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.eaNav === state.eaActiveSection);
  });
  document.querySelectorAll('#ea-round-tabs .ea-nav-btn').forEach((btn) => {
    const rid = Number(btn.dataset.eaRoundId);
    btn.classList.toggle('active', state.eaActiveSection === 'round' && rid === Number(state.eaActiveRoundId));
  });
  const sectionTitles = {
    overview: 'Event Overview',
    'team-size': 'Team Size',
    attendance: 'Participants & Attendance',
    'add-round': 'Add Event Round',
    round: state.eaRounds.find((round) => Number(round.id) === Number(state.eaActiveRoundId))?.name || 'Event Round'
  };
  updateAdminHeader(sectionTitles[state.eaActiveSection] || 'Event Workspace');
  updateAdminSidebar();
  closeMobileNavigation();
}

async function loadEventAdminWorkspace({ skipOwnerSync = false } = {}) {
  const eventId = getActiveWorkspaceEventId();
  if (!eventId) return;
  const search = document.getElementById('ea-participant-search')?.value || '';
  const query = search ? `?search=${encodeURIComponent(search)}` : '';
  const requests = [
    api(`/api/events/${eventId}/participants${query}`),
    api(`/api/events/${eventId}/rounds`)
  ];
  if (isOwner() && !skipOwnerSync && state.activeProjectId) {
    requests.push(api(`/api/overview?projectId=${state.activeProjectId}`));
    requests.push(api(`/api/events?projectId=${state.activeProjectId}`));
  }
  const [partRes, roundsRes, overviewRes, eventsRes] = await Promise.all(requests);
  state.eaEvent = partRes.event || null;
  state.eaParticipants = partRes.participants || [];
  state.eaCounts = partRes.counts || { total: 0, present: 0, absent: 0, registered: 0 };
  if (Array.isArray(partRes.fields)) state.regFields = partRes.fields;
  state.eaRounds = roundsRes.rounds || [];

  if (overviewRes) {
    state.overview = overviewRes;
    renderOverview();
    updateHistoryButtons(overviewRes.history);
  }
  if (eventsRes) {
    state.events = eventsRes.events || [];
    renderEventsList();
    populateSelects();
  }

  if (!state.eaRounds.some((r) => Number(r.id) === Number(state.eaActiveRoundId))) {
    state.eaActiveRoundId = state.eaRounds.length ? state.eaRounds[0].id : null;
    if (state.eaActiveSection === 'round' && !state.eaActiveRoundId) {
      state.eaActiveSection = 'add-round';
    }
  }

  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(value);
  };
  setText('ea-stat-total', state.eaCounts.total);
  setText('ea-stat-present', state.eaCounts.present);
  setText('ea-stat-absent', state.eaCounts.absent);
  setText('ea-stat-rounds', state.eaRounds.length);
  setText('ea-nav-participants-count', state.eaCounts.total);

  if (partRes.event) {
    const ev = partRes.event;
    const min = Math.max(0, Number(ev.min_team_size ?? 1));
    const max = Math.max(min, Number(ev.max_team_size ?? ev.team_size ?? min));
    const teamBadgeText = formatTeamSizeLabel(ev);
    setText('event-admin-nav-title', `${ev.name} (${ev.code})`);
    const minEl = document.getElementById('ea-min-team');
    const maxEl = document.getElementById('ea-max-team');
    if (minEl) minEl.value = String(min);
    if (maxEl) maxEl.value = String(max);
    setText('ea-team-size-badge', teamBadgeText);
    setText('ea-overview-team-badge', teamBadgeText);
    setText('ea-nav-team-badge', min === max ? String(min) : `${min}-${max}`);
  }

  const eventQuizUrl = getEventQuizUrl(state.activeProjectId, eventId);
  setText('ea-event-quiz-url', eventQuizUrl);
  const openQuizLink = document.getElementById('ea-open-event-quiz-link');
  if (openQuizLink) openQuizLink.href = `/quiz.html?projectId=${state.activeProjectId}&eventId=${eventId}`;

  renderEventAdminParticipants();
  await loadActiveRoundDetails();
  renderAdminNotifications();
}

let eventAttendanceRefreshInFlight = false;

async function refreshEventAdminAttendance() {
  const workspace = document.getElementById('workspace-shell');
  const eventId = getActiveWorkspaceEventId();
  if (!isEventAdmin() || !eventId || workspace?.classList.contains('hidden') || eventAttendanceRefreshInFlight) return;

  eventAttendanceRefreshInFlight = true;
  try {
    const search = document.getElementById('ea-participant-search')?.value || '';
    const query = search ? `?search=${encodeURIComponent(search)}` : '';
    const result = await api(`/api/events/${eventId}/participants${query}`);
    state.eaParticipants = result.participants || [];
    state.eaCounts = result.counts || { total: 0, present: 0, absent: 0, registered: 0 };
    document.getElementById('ea-stat-total')?.replaceChildren(String(state.eaCounts.total));
    document.getElementById('ea-stat-present')?.replaceChildren(String(state.eaCounts.present));
    document.getElementById('ea-stat-absent')?.replaceChildren(String(state.eaCounts.absent));
    document.getElementById('ea-nav-participants-count')?.replaceChildren(String(state.eaCounts.total));
    renderEventAdminParticipants();
    renderAdminNotifications();
  } catch {
    // Keep the last successful attendance view if a temporary refresh fails.
  } finally {
    eventAttendanceRefreshInFlight = false;
  }
}

async function loadActiveRoundDetails() {
  const eventId = getActiveWorkspaceEventId();
  const round = state.eaRounds.find((r) => Number(r.id) === Number(state.eaActiveRoundId)) || null;
  if (round && eventId) {
    if (round.mode === 'ONLINE') {
      const [qRes, scoresRes] = await Promise.all([
        api(`/api/events/${eventId}/questions?roundId=${round.id}`),
        api(`/api/rounds/${round.id}/scores`)
      ]);
      state.eaQuestions = qRes.questions || [];
      state.eaRoundScores = scoresRes.scores || [];
    } else {
      const scoresRes = await api(`/api/rounds/${round.id}/scores`);
      state.eaQuestions = [];
      state.eaRoundScores = scoresRes.scores || [];
    }
  } else {
    state.eaQuestions = [];
    state.eaRoundScores = [];
  }
  renderEventAdminRounds();
}

async function selectEventRound(roundId) {
  state.eaActiveRoundId = Number(roundId);
  selectEventAdminSection('round');
  await loadActiveRoundDetails();
}

function syncRoundModeFormUi() {
  const mode = document.getElementById('ea-round-mode')?.value || 'ONLINE';
  const isOnline = mode === 'ONLINE';
  document.getElementById('ea-round-online-opts')?.classList.toggle('hidden', !isOnline);
  document.getElementById('ea-round-shuffle-opts')?.classList.toggle('hidden', !isOnline);
}

function editEventRound(roundId) {
  const r = state.eaRounds.find((x) => Number(x.id) === Number(roundId));
  if (!r) return;
  document.getElementById('ea-round-edit-id').value = r.id;
  document.getElementById('ea-round-mode').value = r.mode;
  document.getElementById('ea-round-name').value = r.name;
  document.getElementById('ea-round-max').value = r.max_score;
  document.getElementById('ea-round-duration').value = r.duration_minutes;
  document.getElementById('ea-round-shuffle-q').checked = Boolean(r.shuffle_questions);
  document.getElementById('ea-round-shuffle-opt').checked = Boolean(r.shuffle_options);
  syncRoundModeFormUi();
  document.getElementById('ea-round-form-title').textContent = `Edit Round: ${r.name}`;
  document.getElementById('ea-round-submit-btn').textContent = 'Update Round';
  document.getElementById('ea-round-reset-btn').classList.remove('hidden');
  selectEventAdminSection('add-round');
}

function resetEventRoundForm() {
  document.getElementById('ea-round-form')?.reset();
  const idEl = document.getElementById('ea-round-edit-id');
  if (idEl) idEl.value = '';
  const modeEl = document.getElementById('ea-round-mode');
  if (modeEl) modeEl.value = 'ONLINE';
  const maxEl = document.getElementById('ea-round-max');
  if (maxEl) maxEl.value = '100';
  const durEl = document.getElementById('ea-round-duration');
  if (durEl) durEl.value = '15';
  const sqEl = document.getElementById('ea-round-shuffle-q');
  if (sqEl) sqEl.checked = true;
  const soEl = document.getElementById('ea-round-shuffle-opt');
  if (soEl) soEl.checked = true;
  syncRoundModeFormUi();
  const titleEl = document.getElementById('ea-round-form-title');
  if (titleEl) titleEl.textContent = 'Add Event Round';
  const btnEl = document.getElementById('ea-round-submit-btn');
  if (btnEl) btnEl.textContent = '+ Add Round';
  document.getElementById('ea-round-reset-btn')?.classList.add('hidden');
}

async function deleteEventRound(roundId) {
  if (!confirm('Delete this round and all its questions / entered marks?')) return;
  try {
    await api(`/api/rounds/${roundId}`, { method: 'DELETE' });
    if (Number(state.eaActiveRoundId) === Number(roundId)) {
      state.eaActiveRoundId = null;
    }
    showToast('Round deleted');
    await loadEventAdminWorkspace();
  } catch (err) {
    showToast(err.message, true);
  }
}

function renderRoundSelectionSummary(rows) {
  let selected = 0;
  let rejected = 0;
  let pending = 0;
  for (const r of rows) {
    const st = r.selection_status || 'PENDING';
    if (st === 'SELECTED') selected += 1;
    else if (st === 'REJECTED') rejected += 1;
    else pending += 1;
  }
  return `
    <div class="inline-controls">
      <span class="pill pill-green">&#10003; Selected: ${selected}</span>
      <span class="pill pill-red">&#10007; Not Selected: ${rejected}</span>
      <span class="pill pill-gray">Pending: ${pending}</span>
    </div>
  `;
}

function renderRoundSelectionCell(roundId, p) {
  const sel = p.selection_status || 'PENDING';
  const statusBadge = sel === 'SELECTED'
    ? '<span class="pill pill-green">&#10003; Selected</span>'
    : (sel === 'REJECTED'
        ? '<span class="pill pill-red">&#10007; Not Selected</span>'
        : '<span class="pill pill-gray">Pending</span>');
  const nextTick = sel === 'SELECTED' ? 'PENDING' : 'SELECTED';
  const nextWrong = sel === 'REJECTED' ? 'PENDING' : 'REJECTED';
  return `
    <td>
      <div class="inline-controls">
        ${statusBadge}
        <button type="button" class="btn btn-sm ${sel === 'SELECTED' ? 'btn-success' : 'btn-ghost'} no-print" onclick="setRoundTeamSelection(${roundId}, ${p.id}, '${nextTick}')" title="Selected (Tick)">&#10003;</button>
        <button type="button" class="btn btn-sm ${sel === 'REJECTED' ? 'btn-danger-solid' : 'btn-ghost'} no-print" onclick="setRoundTeamSelection(${roundId}, ${p.id}, '${nextWrong}')" title="Not Selected (Wrong)">&#10007;</button>
      </div>
    </td>
  `;
}

function renderEventAdminRounds() {
  const countEl = document.getElementById('ea-rounds-count');
  const tabsEl = document.getElementById('ea-round-tabs');
  const panelEl = document.getElementById('ea-active-round-panel');
  if (countEl) countEl.textContent = String(state.eaRounds.length);
  if (!tabsEl || !panelEl) return;

  if (!state.eaRounds.length) {
    tabsEl.innerHTML = '<p class="muted" style="padding:6px 10px;font-size:0.82rem;margin:0;">No rounds added yet.</p>';
    panelEl.innerHTML = '<p class="muted">No rounds added yet. Click "+ Add Event Round" on the left menu.</p>';
    selectEventAdminSection(state.eaActiveSection || 'overview');
    return;
  }

  tabsEl.innerHTML = state.eaRounds.map((r) => {
    const active = state.eaActiveSection === 'round' && Number(r.id) === Number(state.eaActiveRoundId);
    const modeTag = r.mode === 'ONLINE' ? 'Online' : 'Paper';
    const stateDot = r.mode === 'ONLINE'
      ? (r.status === 'RUNNING' ? 'Live • ' : (r.status === 'STOPPED' ? 'Stopped • ' : ''))
      : '';
    return `<button type="button" class="ea-nav-btn admin-nav-link ${active ? 'active' : ''}" data-ea-round-id="${r.id}" onclick="selectEventRound(${r.id})" title="${escapeHtml(r.name)}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v4l2.5 2.5"/></svg><span class="ea-nav-btn-label admin-nav-label">${escapeHtml(r.name)}</span><span class="ea-nav-badge">${stateDot}${modeTag}</span></button>`;
  }).join('');

  selectEventAdminSection(state.eaActiveSection || 'overview');

  const round = state.eaRounds.find((r) => Number(r.id) === Number(state.eaActiveRoundId)) || state.eaRounds[0];
  const isOnlineRound = round.mode === 'ONLINE';
  const roundStatus = round.status || 'NOT_STARTED';
  const modePill = isOnlineRound
    ? '<span class="pill pill-amber">Online Mode</span>'
    : '<span class="pill pill-blue">Paper Mode</span>';
  const statusBadge = roundStatus === 'RUNNING'
    ? '<span class="pill pill-green">Running (Live)</span>'
    : (roundStatus === 'STOPPED'
        ? '<span class="pill pill-red">Stopped</span>'
        : '<span class="pill pill-gray">Not Started</span>');

  const headerHtml = `
    <div class="event-admin-card-head" style="margin-bottom:14px;padding-bottom:12px;border-bottom:1px solid var(--border);">
      <div class="inline-controls">
        <h3>${escapeHtml(round.name)}</h3>
        ${modePill}
        ${isOnlineRound ? statusBadge : ''}
        <span class="pill pill-gray">Max Marks: ${escapeHtml(round.max_score)}</span>
        ${isOnlineRound ? `<span class="pill pill-gray">Time: ${escapeHtml(round.duration_minutes)} mins</span>` : ''}
        ${isOnlineRound && round.shuffle_questions ? '<span class="pill pill-green">Shuffle Questions</span>' : ''}
        ${isOnlineRound && round.shuffle_options ? '<span class="pill pill-green">Shuffle Options</span>' : ''}
      </div>
      <div class="inline-controls no-print">
        ${isOnlineRound ? `
          <button type="button" class="btn btn-sm btn-success" onclick="setRoundStatus(${round.id}, 'RUNNING')" ${roundStatus === 'RUNNING' ? 'disabled' : ''}>&#9654; Start</button>
          <button type="button" class="btn btn-sm btn-danger-solid" onclick="setRoundStatus(${round.id}, 'STOPPED')" ${roundStatus !== 'RUNNING' ? 'disabled' : ''}>&#9632; Stop</button>
        ` : ''}
        <button type="button" class="btn btn-sm btn-ghost" onclick="editEventRound(${round.id})">Edit Round</button>
        <button type="button" class="btn btn-sm btn-danger" onclick="deleteEventRound(${round.id})">Delete Round</button>
      </div>
    </div>
  `;

  const fields = state.regFields || [];
  const dynamicCols = fields.length > 0
    ? fields.map((f) => `<th>${escapeHtml(f.label)}</th>`).join('')
    : '<th>Participant / Team</th>';

  if (isOnlineRound) {
    const quizPortalUrl = getEventQuizUrl(state.activeProjectId, round.event_id);
    const statusHint = roundStatus === 'RUNNING'
      ? `Active now — opening this event's Student Quiz Link shows ONLY ${round.name} questions.`
      : (roundStatus === 'STOPPED'
          ? 'Round is Stopped — quiz submissions are closed.'
          : `Press Start above when ready — then this event's Student Quiz Link will show ONLY ${round.name} questions.`);

    const questionsHtml = state.eaQuestions.length
      ? state.eaQuestions.map((q, idx) => `
          <div class="question-item">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
              <p>${idx + 1}. ${escapeHtml(q.question_text)} <span class="muted">(${escapeHtml(q.marks)} marks)</span></p>
              <div class="inline-controls no-print">
                <button type="button" class="btn btn-sm btn-ghost" onclick="editEventAdminQuestion(${q.id})">Edit</button>
                <button type="button" class="btn btn-sm btn-danger" onclick="deleteEventAdminQuestion(${q.id})">Delete</button>
              </div>
            </div>
            <div class="event-meta">
              A: ${escapeHtml(q.option_a)} | B: ${escapeHtml(q.option_b)} | C: ${escapeHtml(q.option_c)} | D: ${escapeHtml(q.option_d)}
              &mdash; <strong>Correct: ${escapeHtml(q.correct_option)}</strong>
            </div>
          </div>
        `).join('')
      : '<p class="muted">No questions added to this round yet. Add questions with options on the left.</p>';

    const onlineRowsHtml = state.eaRoundScores.length
      ? state.eaRoundScores.map((s) => {
          const answerCells = fields.length > 0
            ? fields.map((f) => `<td>${escapeHtml((s.custom_answers && s.custom_answers[String(f.id)]) || '-')}</td>`).join('')
            : `<td><strong>${escapeHtml(s.participant_name)}</strong></td>`;
          const scoreText = s.submitted_at
            ? `<strong>${escapeHtml(s.round_score ?? 0)}</strong> <span class="muted">(${escapeHtml(s.correct_count)}/${escapeHtml(s.total_questions)}, ${escapeHtml(s.time_taken_seconds)}s)</span>`
            : '<span class="muted">Not submitted</span>';
          return `
            <tr>
              <td><code>${escapeHtml(s.lot_number)}</code></td>
              ${answerCells}
              <td>${scoreText}</td>
              ${renderRoundSelectionCell(round.id, s)}
            </tr>
          `;
        }).join('')
      : `<tr><td colspan="${3 + Math.max(1, fields.length)}" class="muted">No participants registered yet.</td></tr>`;

    panelEl.innerHTML = `
      ${headerHtml}
      <div class="card no-print" style="background:var(--surface-alt);margin-bottom:16px;padding:14px;">
        <div class="card-header" style="margin-bottom:0;align-items:center;">
          <div>
            <strong>Student Quiz Link (This Event)</strong>
            <div style="margin-top:4px;"><code style="word-break:break-all;">${escapeHtml(quizPortalUrl)}</code></div>
            <p class="muted" style="margin:6px 0 0;font-size:0.82rem;">${escapeHtml(statusHint)}</p>
          </div>
          <div class="inline-controls">
            <button type="button" class="btn btn-sm btn-primary" onclick="copyText('${escapeHtml(quizPortalUrl)}', 'Student Quiz Link')">Copy Quiz Link</button>
            <a href="/quiz.html?projectId=${state.activeProjectId}&eventId=${round.event_id}" target="_blank" class="btn btn-sm btn-secondary">Open Quiz &rarr;</a>
          </div>
        </div>
      </div>

      <div class="split-layout">
        <div class="card no-print" style="margin-bottom:0;">
          <div class="card-header">
            <h2 id="ea-q-form-title">Add Question &amp; Options</h2>
            <button type="button" id="ea-q-reset-btn" class="btn btn-ghost hidden" onclick="resetEventAdminQuestionForm()">Cancel Edit</button>
          </div>
          <form id="ea-question-form" class="form-grid" onsubmit="submitRoundQuestion(event, ${round.id})">
            <input type="hidden" id="ea-q-edit-id" />
            <div class="field full">
              <label for="ea-q-text">Question *</label>
              <textarea id="ea-q-text" rows="2" placeholder="Write question for ${escapeHtml(round.name)}..." required></textarea>
            </div>
            <div class="field">
              <label for="ea-q-a">Option A *</label>
              <input id="ea-q-a" type="text" required />
            </div>
            <div class="field">
              <label for="ea-q-b">Option B *</label>
              <input id="ea-q-b" type="text" required />
            </div>
            <div class="field">
              <label for="ea-q-c">Option C *</label>
              <input id="ea-q-c" type="text" required />
            </div>
            <div class="field">
              <label for="ea-q-d">Option D *</label>
              <input id="ea-q-d" type="text" required />
            </div>
            <div class="field">
              <label for="ea-q-correct">Correct Option *</label>
              <select id="ea-q-correct">
                <option value="A">Option A</option>
                <option value="B">Option B</option>
                <option value="C">Option C</option>
                <option value="D">Option D</option>
              </select>
            </div>
            <div class="field">
              <label for="ea-q-marks">Marks</label>
              <input id="ea-q-marks" type="number" min="0.5" step="0.5" value="5" />
            </div>
            <div class="field full">
              <button type="submit" class="btn btn-primary" id="ea-q-submit-btn">+ Add Question</button>
            </div>
          </form>
        </div>

        <div class="card" style="margin-bottom:0;">
          <div class="card-header">
            <div>
              <h2>Questions in ${escapeHtml(round.name)} (${state.eaQuestions.length})</h2>
              <p class="muted">Questions and options are shuffled automatically when students take this round.</p>
            </div>
          </div>
          <div class="questions-list">${questionsHtml}</div>
        </div>
      </div>

      <div style="margin-top:18px;padding-top:16px;border-top:1px solid var(--border);">
        <div class="card-header" style="margin-bottom:10px;">
          <div>
            <h2>Team Results &amp; Selection (&#10003; / &#10007;)</h2>
            <p class="muted">Mark each team as Selected (&#10003;) or Not Selected (&#10007;) for this round.</p>
          </div>
          <div class="inline-controls no-print" style="flex-wrap:wrap;justify-content:flex-end;">
            ${renderRoundSelectionSummary(state.eaRoundScores)}
            <button type="button" class="btn btn-sm btn-secondary" onclick="exportRoundData(${round.id}, 'excel')">Excel (.csv)</button>
            <button type="button" class="btn btn-sm btn-ghost" onclick="exportRoundData(${round.id}, 'pdf')">Save PDF</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Lot No.</th>${dynamicCols}<th>Online Score</th><th>Selected (&#10003; / &#10007;)</th></tr>
            </thead>
            <tbody>${onlineRowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;
    return;
  }

  // PAPER MODE: Enter marks & select teams (✓ / ✗) for each team / participant
  const rowsHtml = state.eaRoundScores.length
    ? state.eaRoundScores.map((p) => {
        const answerCells = fields.length > 0
          ? fields.map((f) => `<td>${escapeHtml((p.custom_answers && p.custom_answers[String(f.id)]) || '-')}</td>`).join('')
          : `<td><strong>${escapeHtml(p.participant_name)}</strong></td>`;
        const attBadge = p.attendance_status === 'PRESENT'
          ? '<span class="pill pill-green">Present</span>'
          : (p.attendance_status === 'ABSENT' ? '<span class="pill pill-red">Absent</span>' : '<span class="pill pill-gray">Not Marked</span>');
        return `
          <tr>
            <td><code>${escapeHtml(p.lot_number)}</code></td>
            ${answerCells}
            <td>${attBadge}</td>
            <td><input id="paper-score-${p.id}" type="number" step="any" min="0" class="score-input" value="${p.round_score ?? ''}" placeholder="0" /></td>
            <td><input id="paper-rem-${p.id}" type="text" class="remarks-input" value="${escapeHtml(p.round_remarks || '')}" placeholder="Notes..." /></td>
            ${renderRoundSelectionCell(round.id, p)}
            <td class="no-print"><button type="button" class="btn btn-sm btn-primary" onclick="savePaperMark(${round.id}, ${p.id})">Save</button></td>
          </tr>
        `;
      }).join('')
    : `<tr><td colspan="${6 + Math.max(1, fields.length)}" class="muted">No participants registered yet.</td></tr>`;

  panelEl.innerHTML = `
    ${headerHtml}
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:10px;flex-wrap:wrap;">
      <div>
        <p class="muted" style="margin:0 0 6px;">Enter marks for each team and mark Selected (&#10003;) or Not Selected (&#10007;).</p>
        ${renderRoundSelectionSummary(state.eaRoundScores)}
      </div>
      <div class="inline-controls no-print" style="flex-wrap:wrap;">
        <button type="button" class="btn btn-sm btn-secondary" onclick="exportRoundData(${round.id}, 'excel')">Excel (.csv)</button>
        <button type="button" class="btn btn-sm btn-ghost" onclick="exportRoundData(${round.id}, 'pdf')">Save PDF</button>
        ${state.eaRoundScores.length ? `<button type="button" class="btn btn-primary" onclick="saveAllPaperMarks(${round.id})">Save All Marks</button>` : ''}
      </div>
    </div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr><th>Lot No.</th>${dynamicCols}<th>Attendance</th><th>Mark (Max ${escapeHtml(round.max_score)})</th><th>Remarks</th><th>Selected (&#10003; / &#10007;)</th><th class="no-print">Action</th></tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;
}

async function setRoundStatus(roundId, status) {
  try {
    await api(`/api/rounds/${roundId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status })
    });
    showToast(status === 'RUNNING' ? 'Round started' : 'Round stopped');
    await loadEventAdminWorkspace();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function setRoundTeamSelection(roundId, registrationId, selectionStatus) {
  try {
    await api(`/api/rounds/${roundId}/selection`, {
      method: 'PATCH',
      body: JSON.stringify({ registration_id: registrationId, selection_status: selectionStatus })
    });
    const label = selectionStatus === 'SELECTED'
      ? 'Team marked Selected (✓)'
      : (selectionStatus === 'REJECTED' ? 'Team marked Not Selected (✗)' : 'Selection cleared');
    showToast(label);
    await loadEventAdminWorkspace();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function submitRoundQuestion(e, roundId) {
  e.preventDefault();
  const eventId = getActiveWorkspaceEventId();
  if (!eventId) return;
  const editId = document.getElementById('ea-q-edit-id')?.value || '';
  const payload = {
    round_id: roundId,
    question_type: 'MCQ',
    question_text: document.getElementById('ea-q-text').value,
    option_a: document.getElementById('ea-q-a').value,
    option_b: document.getElementById('ea-q-b').value,
    option_c: document.getElementById('ea-q-c').value,
    option_d: document.getElementById('ea-q-d').value,
    correct_option: document.getElementById('ea-q-correct').value,
    marks: Number(document.getElementById('ea-q-marks').value || 5)
  };
  try {
    if (editId) {
      await api(`/api/questions/${editId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      showToast('Question updated');
    } else {
      await api(`/api/events/${eventId}/questions`, { method: 'POST', body: JSON.stringify(payload) });
      showToast('Question added to round');
    }
    await loadEventAdminWorkspace();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function savePaperMark(roundId, registrationId) {
  const score = document.getElementById(`paper-score-${registrationId}`)?.value ?? '';
  const remarks = document.getElementById(`paper-rem-${registrationId}`)?.value ?? '';
  try {
    await api(`/api/rounds/${roundId}/scores`, {
      method: 'PATCH',
      body: JSON.stringify({ registration_id: registrationId, score, remarks })
    });
    showToast('Mark saved');
    await loadEventAdminWorkspace();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function saveAllPaperMarks(roundId) {
  const entries = state.eaRoundScores.map((p) => ({
    registration_id: p.id,
    score: document.getElementById(`paper-score-${p.id}`)?.value ?? '',
    remarks: document.getElementById(`paper-rem-${p.id}`)?.value ?? ''
  }));
  try {
    await api(`/api/rounds/${roundId}/scores`, {
      method: 'PATCH',
      body: JSON.stringify({ entries })
    });
    showToast(`Saved marks for ${entries.length} teams`);
    await loadEventAdminWorkspace();
  } catch (err) {
    showToast(err.message, true);
  }
}

function renderEventAdminParticipants() {
  const thead = document.getElementById('ea-participants-head');
  const tbody = document.getElementById('ea-participants-body');
  if (!thead || !tbody) return;

  const fields = state.regFields || [];
  const hasEventTeamCol = fields.some((f) => f.field_type === 'EVENT_TEAM');
  const dynamicCols = fields.length > 0
    ? `${fields.map((f) => `<th>${escapeHtml(f.label)}</th>`).join('')}${hasEventTeamCol ? '' : '<th>Team Members</th>'}`
    : '<th>Participant / Members</th>';
  thead.innerHTML = `<tr><th>Lot / Reg No.</th>${dynamicCols}<th>Attendance</th></tr>`;

  const filterVal = document.getElementById('ea-attendance-filter')?.value || '';
  const rows = filterVal
    ? state.eaParticipants.filter((p) => p.attendance_status === filterVal)
    : state.eaParticipants;

  const colSpan = 2 + (fields.length > 0 ? fields.length + (hasEventTeamCol ? 0 : 1) : 1);
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="${colSpan}" class="muted">No participants found for this event.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map((p) => {
    const teamText = p.team_members || p.participant_name || '-';
    const answerCells = fields.length > 0
      ? `${fields.map((f) => `<td>${escapeHtml((p.custom_answers && p.custom_answers[String(f.id)]) || '-')}</td>`).join('')}${hasEventTeamCol ? '' : `<td><strong>${escapeHtml(teamText)}</strong></td>`}`
      : `<td><strong>${escapeHtml(teamText)}</strong></td>`;
    const st = p.attendance_status || 'REGISTERED';
    const idBadge = p.lot_number || p.reg_number || '-';
    const subLabel = p.lot_name ? `<div class="muted" style="font-size:0.75rem;">${escapeHtml(p.lot_name)}</div>` : '';
    return `
      <tr>
        <td><code>${escapeHtml(idBadge)}</code>${subLabel}</td>
        ${answerCells}
        <td class="no-print">
          <div class="inline-controls">
            <button type="button" class="btn btn-sm ${st === 'PRESENT' ? 'btn-success' : 'btn-ghost'}" onclick="markEventAttendance(${p.id}, 'PRESENT')">Present</button>
            <button type="button" class="btn btn-sm ${st === 'ABSENT' ? 'btn-danger-solid' : 'btn-ghost'}" onclick="markEventAttendance(${p.id}, 'ABSENT')">Absent</button>
            ${st !== 'REGISTERED' ? `<button type="button" class="btn btn-sm btn-ghost" onclick="markEventAttendance(${p.id}, 'REGISTERED')">Reset</button>` : ''}
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

async function markEventAttendance(registrationId, status) {
  const eventId = getActiveWorkspaceEventId();
  if (!eventId) return;
  try {
    await api(`/api/events/${eventId}/attendance`, {
      method: 'PATCH',
      body: JSON.stringify({ registration_id: registrationId, status })
    });
    const label = status === 'PRESENT' ? 'Marked Present' : (status === 'ABSENT' ? 'Marked Absent' : 'Attendance reset');
    showToast(label);
    await loadEventAdminWorkspace();
  } catch (err) {
    showToast(err.message, true);
  }
}

function editEventAdminQuestion(questionId) {
  const q = state.eaQuestions.find((x) => Number(x.id) === Number(questionId));
  if (!q) return;
  document.getElementById('ea-q-edit-id').value = q.id;
  document.getElementById('ea-q-marks').value = q.marks;
  document.getElementById('ea-q-text').value = q.question_text;
  document.getElementById('ea-q-a').value = q.option_a || '';
  document.getElementById('ea-q-b').value = q.option_b || '';
  document.getElementById('ea-q-c').value = q.option_c || '';
  document.getElementById('ea-q-d').value = q.option_d || '';
  document.getElementById('ea-q-correct').value = q.correct_option || 'A';
  document.getElementById('ea-q-form-title').textContent = 'Edit Question';
  document.getElementById('ea-q-submit-btn').textContent = 'Update Question';
  document.getElementById('ea-q-reset-btn').classList.remove('hidden');
}

function resetEventAdminQuestionForm() {
  document.getElementById('ea-question-form')?.reset();
  const idEl = document.getElementById('ea-q-edit-id');
  if (idEl) idEl.value = '';
  const marksEl = document.getElementById('ea-q-marks');
  if (marksEl) marksEl.value = '5';
  const titleEl = document.getElementById('ea-q-form-title');
  if (titleEl) titleEl.textContent = 'Add Question & Options';
  const btnEl = document.getElementById('ea-q-submit-btn');
  if (btnEl) btnEl.textContent = '+ Add Question';
  document.getElementById('ea-q-reset-btn')?.classList.add('hidden');
}

async function deleteEventAdminQuestion(questionId) {
  if (!confirm('Delete this question?')) return;
  try {
    await api(`/api/questions/${questionId}`, { method: 'DELETE' });
    showToast('Question deleted');
    await loadEventAdminWorkspace();
  } catch (err) {
    showToast(err.message, true);
  }
}

// Admins Management (Owner Only - Tab 5)
function renderAdmins() {
  const tbody = document.getElementById('admins-body');
  if (!state.admins.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="muted">No admins configured yet.</td></tr>';
    return;
  }
  tbody.innerHTML = state.admins.map((a) => `
    <tr>
      <td><strong>${escapeHtml(a.full_name)}</strong>${state.currentAdmin && state.currentAdmin.id === a.id ? ' <span class="muted">(You)</span>' : ''}</td>
      <td><code>${escapeHtml(a.username)}</code></td>
      <td>
        ${statusPill(a.role)}
        ${a.role === 'EVENT_ADMIN' && a.event_name ? `<span class="pill pill-gray">${escapeHtml(a.event_name)}</span>` : ''}
      </td>
      <td class="no-print">
        <div class="inline-controls">
          ${a.role === 'EVENT_ADMIN'
            ? `<button type="button" class="btn btn-sm btn-ghost" onclick="switchTab('events')">Manage in Events</button>`
            : `<button type="button" class="btn btn-sm btn-ghost" onclick="editAdmin(${a.id})">Edit</button>`}
          ${state.currentAdmin && state.currentAdmin.id !== a.id
            ? `<button type="button" class="btn btn-sm btn-danger" onclick="deleteAdmin(${a.id})">Delete</button>`
            : ''}
        </div>
      </td>
    </tr>
  `).join('');
}

function editAdmin(adminId) {
  const a = state.admins.find((x) => x.id === adminId);
  if (!a) return;
  document.getElementById('admin-edit-id').value = a.id;
  document.getElementById('admin-fullname').value = a.full_name;
  document.getElementById('admin-username').value = a.username;
  document.getElementById('admin-username').disabled = true;
  document.getElementById('admin-role').value = a.role;
  const pwd = document.getElementById('admin-password');
  pwd.value = '';
  pwd.required = false;
  document.getElementById('admin-password-label').textContent = 'New Password (leave blank to keep current)';
  document.getElementById('admin-form-title').textContent = `Edit Account: ${a.username}`;
  document.getElementById('admin-submit-btn').textContent = 'Update Account';
  document.getElementById('admin-reset-btn').classList.remove('hidden');
}

function resetAdminForm() {
  document.getElementById('admin-form').reset();
  document.getElementById('admin-edit-id').value = '';
  document.getElementById('admin-username').disabled = false;
  const pwd = document.getElementById('admin-password');
  pwd.required = true;
  document.getElementById('admin-password-label').textContent = 'Password (created by Owner, min 4 chars) *';
  document.getElementById('admin-form-title').textContent = 'Create Registration Admin (by Owner)';
  document.getElementById('admin-submit-btn').textContent = '+ Create Admin Account';
  document.getElementById('admin-reset-btn').classList.add('hidden');
}

async function deleteAdmin(adminId) {
  if (!confirm('Delete this admin account?')) return;
  try {
    await api(`/api/admins/${adminId}`, { method: 'DELETE' });
    showToast('Account deleted');
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
}

// Auth Listeners
document.getElementById('admin-setup-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await api('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        full_name: document.getElementById('setup-fullname').value,
        username: document.getElementById('setup-username').value,
        password: document.getElementById('setup-password').value
      })
    });
    state.currentAdmin = res.admin;
    document.getElementById('admin-setup-form').reset();
    showToast(`Owner "${res.admin.full_name}" created`);
    showLauncher();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('admin-login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        username: document.getElementById('login-username').value,
        password: document.getElementById('login-password').value
      })
    });
    state.currentAdmin = res.admin;
    document.getElementById('admin-login-form').reset();
    showToast(`Signed in as ${res.admin.full_name}`);
    const pid = new URLSearchParams(window.location.search).get('projectId');
    if (pid) {
      await openProject(Number(pid));
    } else if (isEventAdmin() && state.currentAdmin.project_id) {
      await openProject(Number(state.currentAdmin.project_id));
    } else {
      showLauncher();
    }
  } catch (err) {
    showToast(err.message, true);
  }
});

async function signOut() {
  await api('/api/auth/logout', { method: 'POST', body: '{}' }).catch(() => {});
  showToast('Signed out');
  showAuthScreen(true);
}

document.getElementById('workspace-logout-btn').addEventListener('click', signOut);

// Launcher Listeners
document.getElementById('project-create-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await api('/api/projects', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('project-name-input').value,
        project_type: document.getElementById('project-type-input').value,
        organiser_name: document.getElementById('project-organiser-input').value
      })
    });
    document.getElementById('project-create-form').reset();
    showToast(`Project "${res.project.name}" created`);
    await openProject(res.project.id);
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('switch-project-btn').addEventListener('click', showLauncher);
document.getElementById('nav-projects').addEventListener('click', showLauncher);
document.getElementById('sidebar-collapse-btn').addEventListener('click', () => {
  const shell = document.getElementById('admin-shell');
  const collapsed = !shell.classList.contains('sidebar-collapsed');
  shell.classList.toggle('sidebar-collapsed', collapsed);
  const button = document.getElementById('sidebar-collapse-btn');
  button.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
  button.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
});
document.getElementById('sidebar-open-btn').addEventListener('click', () => {
  document.getElementById('admin-shell').classList.add('mobile-nav-open');
  document.getElementById('admin-backdrop').classList.remove('hidden');
  document.getElementById('sidebar-open-btn').setAttribute('aria-expanded', 'true');
});
document.getElementById('admin-backdrop').addEventListener('click', closeMobileNavigation);
document.getElementById('notifications-btn').addEventListener('click', (event) => {
  event.stopPropagation();
  const button = document.getElementById('notifications-btn');
  const willOpen = button.getAttribute('aria-expanded') !== 'true';
  closeHeaderPopovers();
  setHeaderPopover(button, document.getElementById('notifications-menu'), willOpen);
});
document.getElementById('profile-menu-toggle').addEventListener('click', (event) => {
  event.stopPropagation();
  const button = document.getElementById('profile-menu-toggle');
  const willOpen = button.getAttribute('aria-expanded') !== 'true';
  closeHeaderPopovers();
  setHeaderPopover(button, document.getElementById('profile-menu'), willOpen);
});
document.getElementById('notification-list').addEventListener('click', (event) => {
  const item = event.target.closest('[data-notification-index]');
  if (!item) return;
  const alerts = document.getElementById('notification-list')._alerts || [];
  const alert = alerts[Number(item.dataset.notificationIndex)];
  if (!alert) return;
  switchTab(alert.tab);
  if (alert.section) selectEventAdminSection(alert.section);
  closeHeaderPopovers();
});
document.addEventListener('click', (event) => {
  if (!event.target.closest('.header-menu-wrap')) closeHeaderPopovers();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    closeHeaderPopovers();
    closeMobileNavigation();
  }
});

document.getElementById('seed-sample-btn')?.addEventListener('click', async () => {
  if (!state.activeProjectId) return;
  try {
    await api(`/api/projects/${state.activeProjectId}/seed-sample`, { method: 'POST', body: '{}' });
    showToast('Sample preliminary events loaded');
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
});

// Copy Link Listeners
document.getElementById('copy-reg-link-btn').addEventListener('click', () => {
  if (state.activeProjectId) copyText(getRegistrationUrl(state.activeProjectId), 'Registration Link');
});
document.getElementById('tab3-copy-reg-btn').addEventListener('click', () => {
  if (state.activeProjectId) copyText(getRegistrationUrl(state.activeProjectId), 'Registration Link');
});
document.getElementById('tab5-copy-reg-btn').addEventListener('click', () => {
  if (state.activeProjectId) copyText(getRegistrationUrl(state.activeProjectId), 'Registration Link');
});
document.getElementById('tab5-copy-quiz-btn').addEventListener('click', () => {
  if (state.activeProjectId) copyText(getQuizUrl(state.activeProjectId), 'Quiz Portal Link');
});

// Workspace Listeners
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.getElementById('event-reset-btn')?.addEventListener('click', resetEventForm);

document.getElementById('event-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('event-id').value;
  const payload = {
    project_id: state.activeProjectId,
    name: document.getElementById('event-name').value
  };
  const codeEl = document.getElementById('event-code');
  if (codeEl && codeEl.value.trim()) payload.code = codeEl.value.trim();
  const optFields = [
    ['category', 'event-category'],
    ['prelim_mode', 'event-mode'],
    ['status', 'event-status'],
    ['prelim_datetime', 'event-datetime'],
    ['venue', 'event-venue'],
    ['rules', 'event-rules']
  ];
  for (const [key, domId] of optFields) {
    const el = document.getElementById(domId);
    if (el) payload[key] = el.value;
  }
  const numFields = [
    ['min_team_size', 'event-min-team'],
    ['max_team_size', 'event-max-team'],
    ['team_size', 'event-team-size'],
    ['max_score', 'event-max-score'],
    ['qualifiers_limit', 'event-qualifiers'],
    ['quiz_duration_minutes', 'event-duration']
  ];
  for (const [key, domId] of numFields) {
    const el = document.getElementById(domId);
    if (el && el.value !== '') payload[key] = Number(el.value);
  }
  try {
    if (id) {
      await api(`/api/events/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
      showToast('Event updated');
    } else {
      await api('/api/events', { method: 'POST', body: JSON.stringify(payload) });
      showToast('Event added');
    }
    resetEventForm();
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('quiz-event-select')?.addEventListener('change', loadQuestions);

document.getElementById('question-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const eventId = document.getElementById('quiz-event-select').value;
  if (!eventId) {
    showToast('Select an Online Quiz event first', true);
    return;
  }
  try {
    await api(`/api/events/${eventId}/questions`, {
      method: 'POST',
      body: JSON.stringify({
        question_text: document.getElementById('q-text').value,
        option_a: document.getElementById('q-a').value,
        option_b: document.getElementById('q-b').value,
        option_c: document.getElementById('q-c').value,
        option_d: document.getElementById('q-d').value,
        correct_option: document.getElementById('q-correct').value,
        marks: Number(document.getElementById('q-marks').value)
      })
    });
    document.getElementById('question-form').reset();
    document.getElementById('q-marks').value = '5';
    showToast('Question added to preliminary quiz');
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('field-type')?.addEventListener('change', (e) => {
  syncRegFieldTypeUi(e.target.value);
});

document.getElementById('field-reset-btn')?.addEventListener('click', resetRegFieldForm);

document.getElementById('reg-field-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const editId = document.getElementById('field-edit-id').value;
  const fieldType = document.getElementById('field-type').value;
  const payload = {
    project_id: state.activeProjectId,
    label: document.getElementById('field-label').value,
    field_type: fieldType,
    placeholder: document.getElementById('field-placeholder').value,
    options: document.getElementById('field-options').value,
    min_value: fieldType === 'NUMBER' ? document.getElementById('field-min').value : '',
    max_value: fieldType === 'NUMBER' ? document.getElementById('field-max').value : '',
    required: document.getElementById('field-required').checked
  };
  try {
    if (editId) {
      await api(`/api/registration-fields/${editId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      showToast('Registration field updated');
    } else {
      await api('/api/registration-fields', { method: 'POST', body: JSON.stringify(payload) });
      showToast('Field added to registration form');
    }
    resetRegFieldForm();
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('export-all-regs-btn')?.addEventListener('click', async () => {
  if (!state.activeProjectId) return;
  const res = await fetch(`/api/projects/${state.activeProjectId}/export-registrations`);
  if (!res.ok) {
    showToast('Failed to export registrations CSV', true);
    return;
  }
  const savedPath = res.headers.get('X-Export-Path');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `registrations_project_${state.activeProjectId}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast(`CSV saved to ${savedPath || 'D:\\event-organisation\\data\\exports'}`);
});

document.getElementById('cancel-edit-reg-btn')?.addEventListener('click', cancelEditRegistration);

document.getElementById('edit-reg-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('edit-reg-id').value;
  if (!id) return;
  try {
    const payload = {
      checkin_status: document.getElementById('edit-reg-checkin').value,
      remarks: document.getElementById('edit-reg-remarks').value
    };
    const fields = state.regFields || [];
    if (fields.length > 0) {
      const customAnswers = {};
      for (const f of fields) {
        const el = document.getElementById(`edit_cf_${f.id}`);
        if (el) customAnswers[String(f.id)] = el.value.trim();
      }
      payload.custom_answers = customAnswers;
    } else {
      const nameEl = document.getElementById('edit-fallback-name');
      const phoneEl = document.getElementById('edit-fallback-phone');
      if (nameEl) payload.participant_name = nameEl.value;
      if (phoneEl) payload.phone = phoneEl.value;
    }

    await api(`/api/registrations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    });
    cancelEditRegistration();
    showToast('Registration updated');
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('content-box-reset-btn')?.addEventListener('click', resetContentBoxForm);

document.getElementById('content-box-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const boxId = document.getElementById('content-box-id').value;
  const payload = {
    project_id: state.activeProjectId,
    title: document.getElementById('content-box-title').value,
    content: document.getElementById('content-box-body').value,
    show_on_register_link: document.getElementById('content-box-public').checked
  };
  try {
    if (boxId) {
      await api(`/api/content-boxes/${boxId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      showToast('Content box updated');
    } else {
      await api('/api/content-boxes', { method: 'POST', body: JSON.stringify(payload) });
      showToast('Content box added');
    }
    resetContentBoxForm();
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('registration-confirmation-enabled')?.addEventListener('change', updateRegistrationConfirmationPreview);
document.getElementById('registration-confirmation-type')?.addEventListener('change', updateRegistrationConfirmationPreview);
document.getElementById('registration-confirmation-message')?.addEventListener('input', updateRegistrationConfirmationPreview);

document.getElementById('registration-confirmation-image')?.addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const allowedTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
  if (!allowedTypes.includes(file.type)) {
    e.target.value = '';
    document.getElementById('registration-confirmation-image-status').textContent =
      'Choose a PNG, JPEG, GIF, or WebP image.';
    showToast('Choose a PNG, JPEG, GIF, or WebP image.', true);
    return;
  }
  if (file.size > 300 * 1024) {
    e.target.value = '';
    document.getElementById('registration-confirmation-image-status').textContent =
      'Image exceeds the 300 KB limit.';
    showToast('Image must be no larger than 300 KB.', true);
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result !== 'string' || !reader.result.startsWith(`data:${file.type};base64,`)) {
      document.getElementById('registration-confirmation-image-status').textContent = 'Could not read the selected image.';
      showToast('Could not read the selected image.', true);
      return;
    }
    state.registrationConfirmation = {
      ...(state.registrationConfirmation || {}),
      image_data: reader.result
    };
    document.getElementById('registration-confirmation-image-status').textContent =
      `${file.name} (${Math.ceil(file.size / 1024)} KB)`;
    document.getElementById('registration-confirmation-remove-image').classList.remove('hidden');
    updateRegistrationConfirmationPreview();
  };
  reader.onerror = () => {
    document.getElementById('registration-confirmation-image-status').textContent = 'Could not read the selected image.';
    showToast('Could not read the selected image.', true);
  };
  reader.readAsDataURL(file);
});

document.getElementById('registration-confirmation-remove-image')?.addEventListener('click', () => {
  state.registrationConfirmation = {
    ...(state.registrationConfirmation || {}),
    image_data: ''
  };
  document.getElementById('registration-confirmation-image').value = '';
  document.getElementById('registration-confirmation-image-status').textContent = 'No image selected.';
  document.getElementById('registration-confirmation-remove-image').classList.add('hidden');
  updateRegistrationConfirmationPreview();
});

document.getElementById('registration-confirmation-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const saveButton = document.getElementById('registration-confirmation-save-btn');
  const originalLabel = saveButton.textContent;
  saveButton.disabled = true;
  saveButton.textContent = 'Saving...';
  try {
    const result = await api('/api/registration-confirmation', {
      method: 'PUT',
      body: JSON.stringify({
        project_id: state.activeProjectId,
        message_type: document.getElementById('registration-confirmation-type').value,
        image_data: state.registrationConfirmation?.image_data || '',
        message: document.getElementById('registration-confirmation-message').value,
        enabled: document.getElementById('registration-confirmation-enabled').checked
      })
    });
    state.registrationConfirmation = result.confirmation;
    renderRegistrationConfirmationEditor();
    showToast('Participant confirmation message saved');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    saveButton.disabled = false;
    saveButton.textContent = originalLabel;
  }
});

document.getElementById('admin-reset-btn').addEventListener('click', resetAdminForm);

document.getElementById('admin-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const editId = document.getElementById('admin-edit-id').value;
  try {
    if (editId) {
      const payload = {
        full_name: document.getElementById('admin-fullname').value,
        role: document.getElementById('admin-role').value
      };
      const pwd = document.getElementById('admin-password').value;
      if (pwd) payload.password = pwd;
      await api(`/api/admins/${editId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      showToast('Account updated');
    } else {
      await api('/api/admins', {
        method: 'POST',
        body: JSON.stringify({
          full_name: document.getElementById('admin-fullname').value,
          username: document.getElementById('admin-username').value,
          role: document.getElementById('admin-role').value,
          password: document.getElementById('admin-password').value
        })
      });
      showToast('New admin account created');
    }
    resetAdminForm();
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('filter-reg-event')?.addEventListener('change', loadRegistrations);
document.getElementById('filter-reg-college')?.addEventListener('change', loadRegistrations);
document.getElementById('filter-reg-search')?.addEventListener('input', loadRegistrations);

document.getElementById('shortlist-event-select').addEventListener('change', loadShortlist);

document.getElementById('auto-shortlist-btn').addEventListener('click', async () => {
  const eventId = document.getElementById('shortlist-event-select').value;
  if (!eventId) return;
  try {
    await api(`/api/events/${eventId}/shortlist`, {
      method: 'POST',
      body: JSON.stringify({ resetManualOverrides: false })
    });
    showToast('Finalist shortlist calculated from preliminary scores');
    await loadAll();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('reg-export-excel-btn')?.addEventListener('click', () => {
  const data = buildRegistrationExportData();
  downloadExcelCsv(data.filename, data.headers, data.rows);
});

document.getElementById('reg-export-pdf-btn')?.addEventListener('click', () => {
  const data = buildRegistrationExportData();
  downloadTableAsPdf(data.title, data.subtitle, data.headers, data.rows);
});

document.getElementById('reg-ep-event-filter')?.addEventListener('change', renderRegEventParticipants);
document.getElementById('reg-ep-search')?.addEventListener('input', renderRegEventParticipants);

document.getElementById('reg-ep-excel-btn')?.addEventListener('click', () => {
  const data = buildRegEventParticipantsExportData();
  downloadExcelCsv(data.filename, data.headers, data.rows);
});

document.getElementById('reg-ep-pdf-btn')?.addEventListener('click', () => {
  const data = buildRegEventParticipantsExportData();
  downloadTableAsPdf(data.title, data.subtitle, data.headers, data.rows);
});

document.getElementById('reg-ci-find-form')?.addEventListener('submit', findRegistrationForCheckin);
document.getElementById('reg-ci-status-filter')?.addEventListener('change', renderRegCheckinPanel);

document.getElementById('reg-ci-excel-btn')?.addEventListener('click', () => {
  const data = buildCheckinExportData();
  downloadExcelCsv(data.filename, data.headers, data.rows);
});

document.getElementById('reg-ci-pdf-btn')?.addEventListener('click', () => {
  const data = buildCheckinExportData();
  downloadTableAsPdf(data.title, data.subtitle, data.headers, data.rows);
});

document.getElementById('owner-att-filter')?.addEventListener('change', renderOwnerAttendanceReport);
document.getElementById('owner-att-search')?.addEventListener('input', renderOwnerAttendanceReport);

document.getElementById('owner-att-excel-btn')?.addEventListener('click', () => {
  const data = buildOwnerAttendanceExportData();
  downloadExcelCsv(data.filename, data.headers, data.rows);
});

document.getElementById('owner-att-pdf-btn')?.addEventListener('click', () => {
  const data = buildOwnerAttendanceExportData();
  downloadTableAsPdf(data.title, data.subtitle, data.headers, data.rows);
});

document.getElementById('owner-win-event-filter')?.addEventListener('change', renderOwnerScoreAndWinners);
document.getElementById('owner-win-status-filter')?.addEventListener('change', renderOwnerScoreAndWinners);
document.getElementById('owner-win-search')?.addEventListener('input', renderOwnerScoreAndWinners);
document.getElementById('owner-win-auto-btn')?.addEventListener('click', autoPickPrizeWinners);

document.getElementById('owner-win-excel-btn')?.addEventListener('click', () => {
  const data = buildOwnerWinnersExportData();
  downloadExcelCsv(data.filename, data.headers, data.rows);
});

document.getElementById('owner-win-pdf-btn')?.addEventListener('click', () => {
  const data = buildOwnerWinnersExportData();
  downloadTableAsPdf(data.title, data.subtitle, data.headers, data.rows);
});

document.getElementById('ea-att-excel-btn')?.addEventListener('click', () => {
  const data = buildEventAttendanceExportData();
  downloadExcelCsv(data.filename, data.headers, data.rows);
});

document.getElementById('ea-att-pdf-btn')?.addEventListener('click', () => {
  const data = buildEventAttendanceExportData();
  downloadTableAsPdf(data.title, data.subtitle, data.headers, data.rows);
});

document.getElementById('export-csv-btn').addEventListener('click', async () => {
  const eventId = document.getElementById('shortlist-event-select').value;
  if (!eventId) return;
  const res = await fetch(`/api/events/${eventId}/export`);
  if (!res.ok) {
    showToast('Failed to export Excel CSV', true);
    return;
  }
  const savedPath = res.headers.get('X-Export-Path');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `prelims_event_${eventId}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Excel (.csv) downloaded${savedPath ? ` & saved to ${savedPath}` : ''}`);
});

document.getElementById('print-shortlist-btn').addEventListener('click', () => {
  const data = buildShortlistExportData();
  downloadTableAsPdf(data.title, data.subtitle, data.headers, data.rows);
});

document.getElementById('undo-btn').addEventListener('click', runUndo);
document.getElementById('redo-btn').addEventListener('click', runRedo);

document.addEventListener('keydown', (e) => {
  if (!state.activeProjectId || !canEditRegistrations()) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) {
      runRedo();
    } else {
      runUndo();
    }
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    runRedo();
  }
});

// Event Admin & Owner Event Workspace Listeners
document.getElementById('owner-workspace-event-select')?.addEventListener('change', async (e) => {
  const nextId = Number(e.target.value);
  if (!nextId) return;
  await openOwnerEventWorkspace(nextId);
});

document.getElementById('ea-team-size-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const eventId = getActiveWorkspaceEventId();
  if (!eventId) return;
  const minTeam = Number(document.getElementById('ea-min-team')?.value);
  const maxTeam = Number(document.getElementById('ea-max-team')?.value);
  if (!Number.isInteger(minTeam) || minTeam < 0) {
    showToast('Min participants per team must be 0 or greater', true);
    return;
  }
  if (!Number.isInteger(maxTeam) || maxTeam < minTeam) {
    showToast('Max participants per team cannot be less than Min participants', true);
    return;
  }
  try {
    await api(`/api/events/${eventId}/team-size`, {
      method: 'PATCH',
      body: JSON.stringify({ min_team_size: minTeam, max_team_size: maxTeam })
    });
    showToast('Team size updated');
    await loadEventAdminWorkspace();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('ea-copy-event-quiz-btn')?.addEventListener('click', () => {
  const eventId = getActiveWorkspaceEventId();
  if (state.activeProjectId && eventId) {
    copyText(getEventQuizUrl(state.activeProjectId, eventId), 'Student Quiz Link');
  }
});

document.getElementById('ea-participant-search')?.addEventListener('input', loadEventAdminWorkspace);
document.getElementById('ea-attendance-filter')?.addEventListener('change', renderEventAdminParticipants);
document.getElementById('ea-round-mode')?.addEventListener('change', syncRoundModeFormUi);
document.getElementById('ea-round-reset-btn')?.addEventListener('click', resetEventRoundForm);

document.getElementById('ea-round-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const eventId = getActiveWorkspaceEventId();
  if (!eventId) return;
  const editId = document.getElementById('ea-round-edit-id').value;
  const mode = document.getElementById('ea-round-mode').value;
  const payload = {
    name: document.getElementById('ea-round-name').value,
    mode,
    max_score: Number(document.getElementById('ea-round-max').value || 100),
    duration_minutes: mode === 'ONLINE' ? Number(document.getElementById('ea-round-duration').value || 15) : 15,
    shuffle_questions: mode === 'ONLINE' ? document.getElementById('ea-round-shuffle-q').checked : false,
    shuffle_options: mode === 'ONLINE' ? document.getElementById('ea-round-shuffle-opt').checked : false
  };
  try {
    if (editId) {
      const res = await api(`/api/rounds/${editId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      state.eaActiveRoundId = res.round?.id || state.eaActiveRoundId;
      state.eaActiveSection = state.eaActiveRoundId ? 'round' : 'overview';
      showToast('Round updated');
    } else {
      const res = await api(`/api/events/${eventId}/rounds`, { method: 'POST', body: JSON.stringify(payload) });
      state.eaActiveRoundId = res.round?.id || null;
      state.eaActiveSection = state.eaActiveRoundId ? 'round' : 'overview';
      showToast(`Round "${res.round?.name}" added`);
    }
    resetEventRoundForm();
    await loadEventAdminWorkspace();
  } catch (err) {
    showToast(err.message, true);
  }
});

setInterval(() => {
  if (!document.hidden) refreshEventAdminAttendance();
}, 3000);

// Boot: check Owner / Registration Admin / Event Admin authentication first
(async function boot() {
  try {
    const auth = await api('/api/auth/status');
    if (!auth.authenticated) {
      showAuthScreen(auth.hasAdmins);
      return;
    }
    state.currentAdmin = auth.admin;
    const initialProjectId = new URLSearchParams(window.location.search).get('projectId');
    if (initialProjectId) {
      await openProject(Number(initialProjectId)).catch(() => showLauncher());
    } else if (isEventAdmin() && state.currentAdmin.project_id) {
      await openProject(Number(state.currentAdmin.project_id)).catch(() => showLauncher());
    } else {
      showLauncher();
    }
  } catch (err) {
    showToast(err.message, true);
  }
})();
