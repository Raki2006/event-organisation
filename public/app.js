const state = {
  currentAdmin: null,
  activeProjectId: null,
  activeProject: null,
  projects: [],
  admins: [],
  regFields: [],
  contentBoxes: [],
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
  eaQuestions: []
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

function canEditRegistrations() {
  return isOwner() || isRegAdmin();
}

function canEditOwnerOnly() {
  return isOwner();
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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
    REGISTERED: ['Registered', 'pill-gray'],
    CHECKED_IN: ['Checked-In', 'pill-blue'],
    ABSENT: ['Absent', 'pill-red'],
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
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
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
  document.getElementById('workspace-shell').classList.add('hidden');
  document.getElementById('project-launcher').classList.add('hidden');
  document.getElementById('auth-screen').classList.remove('hidden');
  document.getElementById('admin-setup-card').classList.toggle('hidden', hasAdmins);
  document.getElementById('admin-login-card').classList.toggle('hidden', !hasAdmins);
}

function applyRoleUiVisibility() {
  if (!state.currentAdmin) return;
  const roleMap = {
    OWNER: 'Owner • Full Access',
    REG_ADMIN: 'Registration Admin • Edit & See',
    EVENT_ADMIN: `Event Admin${state.currentAdmin.event_name ? ` • ${state.currentAdmin.event_name}` : ''}`,
    VIEWER: 'Viewer • See Only'
  };
  const roleText = roleMap[state.currentAdmin.role] || state.currentAdmin.role;
  const pillClass = state.currentAdmin.role === 'OWNER'
    ? 'pill pill-green'
    : (state.currentAdmin.role === 'REG_ADMIN' ? 'pill pill-blue' : 'pill pill-amber');

  document.getElementById('launcher-admin-badge').textContent = `${state.currentAdmin.full_name} (${roleText})`;
  document.getElementById('launcher-admin-badge').className = pillClass;
  document.getElementById('active-admin-pill').textContent = roleText;
  document.getElementById('active-admin-pill').className = pillClass;

  // Only Owner can create new projects on Launcher or access Owner-only tabs
  document.getElementById('launcher-create-card').classList.toggle('hidden', !isOwner());
  document.querySelectorAll('[data-owner-only="true"]').forEach((el) => {
    el.classList.toggle('hidden', !isOwner());
  });
  document.querySelectorAll('[data-non-event-admin="true"]').forEach((el) => {
    el.classList.toggle('hidden', isEventAdmin());
  });
  const formBuilderCard = document.getElementById('form-builder-card');
  if (formBuilderCard) {
    formBuilderCard.classList.toggle('hidden', !canEditRegistrations());
  }
  const eventAdminWs = document.getElementById('event-admin-workspace');
  if (eventAdminWs) {
    eventAdminWs.classList.toggle('hidden', !isEventAdmin());
    if (isEventAdmin()) {
      const titleEl = document.getElementById('event-admin-home-title');
      const descEl = document.getElementById('event-admin-home-desc');
      const codeStr = state.currentAdmin.event_code ? ` (${state.currentAdmin.event_code})` : '';
      if (titleEl) titleEl.textContent = `${state.currentAdmin.event_name || 'Assigned Event'}${codeStr}`;
      if (descEl) descEl.textContent = `Signed in as ${state.currentAdmin.full_name} (@${state.currentAdmin.username})`;
    }
  }
}

function showLauncher() {
  state.activeProjectId = null;
  state.activeProject = null;
  const url = new URL(window.location.href);
  url.searchParams.delete('projectId');
  window.history.replaceState({}, '', url);
  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('workspace-shell').classList.add('hidden');
  document.getElementById('project-launcher').classList.remove('hidden');
  applyRoleUiVisibility();
  loadProjects();
}

async function openProject(projectId) {
  state.activeProjectId = Number(projectId);
  state.eaActiveSection = 'overview';
  state.eaActiveRoundId = null;
  const url = new URL(window.location.href);
  url.searchParams.set('projectId', String(state.activeProjectId));
  window.history.replaceState({}, '', url);

  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('project-launcher').classList.add('hidden');
  document.getElementById('workspace-shell').classList.remove('hidden');
  applyRoleUiVisibility();
  switchTab(isRegAdmin() ? 'registrations' : 'overview');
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
  if (isOwner()) {
    requests.push(api(`/api/admins?projectId=${pid}`));
  }

  const [overviewRes, eventsRes, collegesRes, fieldsRes, boxesRes, adminsRes] = await Promise.all(requests);
  state.overview = overviewRes;
  state.activeProject = overviewRes.project;
  state.events = eventsRes.events;
  state.colleges = collegesRes.colleges;
  state.regFields = fieldsRes.fields || [];
  state.contentBoxes = boxesRes.contentBoxes;
  state.admins = adminsRes ? adminsRes.admins : [];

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

  renderOverview();
  updateHistoryButtons(overviewRes.history);
  if (isEventAdmin()) {
    await loadEventAdminWorkspace();
    return;
  }
  renderEventsList();
  populateSelects();
  renderRegFields();
  renderContentBoxes();
  if (isOwner()) renderAdmins();
  await Promise.all([loadRegistrations(), loadQuestions(), loadShortlist()]);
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

function renderRegFields() {
  const list = document.getElementById('reg-fields-list');
  const countEl = document.getElementById('reg-fields-count');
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

  const fields = state.regFields || [];
  const dynamicCols = fields.length > 0
    ? fields.map((f) => `<th>${escapeHtml(f.label)}</th>`).join('')
    : '<th>Participant</th><th>College / Dept</th><th>Phone</th>';

  thead.innerHTML = `
    <tr>
      <th>Lot No.</th>
      <th>Event</th>
      ${dynamicCols}
      <th>Attendance</th>
      <th class="no-print">Actions</th>
    </tr>
  `;

  const totalCols = 4 + (fields.length > 0 ? fields.length : 3);
  if (!registrations.length) {
    tbody.innerHTML = `<tr><td colspan="${totalCols}" class="muted">No registration responses submitted yet.</td></tr>`;
    return;
  }

  const editable = canEditRegistrations();
  tbody.innerHTML = registrations.map((r) => {
    const answerCells = fields.length > 0
      ? fields.map((f) => `<td>${escapeHtml(r.custom_answers?.[String(f.id)] || '-')}</td>`).join('')
      : `<td><strong>${escapeHtml(r.participant_name)}</strong></td><td>${escapeHtml(r.college_name || '-')}</td><td>${escapeHtml(r.phone || '-')}</td>`;

    return `
      <tr>
        <td><strong>${escapeHtml(r.lot_number)}</strong></td>
        <td>${r.event_code ? `${escapeHtml(r.event_code)} &mdash; ${escapeHtml(r.event_name)}` : '<span class="muted">-</span>'}</td>
        ${answerCells}
        <td>${statusPill(r.checkin_status)}</td>
        <td class="no-print">
          ${editable ? `
            <div class="inline-controls">
              <button class="btn btn-sm btn-ghost" onclick="startEditRegistration(${r.id})">Edit</button>
              <button class="btn btn-sm btn-secondary" onclick="setCheckin(${r.id}, 'CHECKED_IN')">Check In</button>
              <button class="btn btn-sm btn-ghost" onclick="setCheckin(${r.id}, 'ABSENT')">Absent</button>
              <button class="btn btn-sm btn-danger" onclick="deleteRegistration(${r.id})">Delete</button>
            </div>
          ` : '<span class="muted">View only</span>'}
        </td>
      </tr>
    `;
  }).join('');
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

async function deleteRegistration(regId) {
  if (!confirm('Remove this participant/team registration?')) return;
  try {
    await api(`/api/registrations/${regId}`, { method: 'DELETE' });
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
}

async function loadEventAdminWorkspace() {
  const eventId = state.currentAdmin?.event_id;
  if (!eventId) return;
  const search = document.getElementById('ea-participant-search')?.value || '';
  const query = search ? `?search=${encodeURIComponent(search)}` : '';
  const [partRes, roundsRes] = await Promise.all([
    api(`/api/events/${eventId}/participants${query}`),
    api(`/api/events/${eventId}/rounds`)
  ]);
  state.eaParticipants = partRes.participants || [];
  state.eaCounts = partRes.counts || { total: 0, present: 0, absent: 0, registered: 0 };
  if (Array.isArray(partRes.fields)) state.regFields = partRes.fields;
  state.eaRounds = roundsRes.rounds || [];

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
    setText('event-admin-home-title', `${ev.name} (${ev.code})`);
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
}

async function loadActiveRoundDetails() {
  const eventId = state.currentAdmin?.event_id;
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
    return `<button type="button" class="ea-nav-btn ${active ? 'active' : ''}" data-ea-round-id="${r.id}" onclick="selectEventRound(${r.id})"><span class="ea-nav-btn-label">${escapeHtml(r.name)}</span><span class="ea-nav-badge">${stateDot}${modeTag}</span></button>`;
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
          ${renderRoundSelectionSummary(state.eaRoundScores)}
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
      ${state.eaRoundScores.length ? `<button type="button" class="btn btn-primary no-print" onclick="saveAllPaperMarks(${round.id})">Save All Marks</button>` : ''}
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
  const eventId = state.currentAdmin?.event_id;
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
  const dynamicCols = fields.length > 0
    ? fields.map((f) => `<th>${escapeHtml(f.label)}</th>`).join('')
    : '<th>Participant / Name</th>';
  thead.innerHTML = `<tr><th>Lot No.</th>${dynamicCols}<th>Attendance</th></tr>`;

  const filterVal = document.getElementById('ea-attendance-filter')?.value || '';
  const rows = filterVal
    ? state.eaParticipants.filter((p) => p.attendance_status === filterVal)
    : state.eaParticipants;

  const colSpan = 2 + Math.max(1, fields.length);
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="${colSpan}" class="muted">No participants found for this event.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map((p) => {
    const answerCells = fields.length > 0
      ? fields.map((f) => `<td>${escapeHtml((p.custom_answers && p.custom_answers[String(f.id)]) || '-')}</td>`).join('')
      : `<td><strong>${escapeHtml(p.participant_name)}</strong></td>`;
    const st = p.attendance_status || 'REGISTERED';
    return `
      <tr>
        <td><code>${escapeHtml(p.lot_number)}</code></td>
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
  const eventId = state.currentAdmin?.event_id;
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

document.getElementById('launcher-logout-btn').addEventListener('click', signOut);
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
    ['team_size', 'event-team-size'],
    ['max_score', 'event-max-score'],
    ['qualifiers_limit', 'event-qualifiers'],
    ['quiz_duration_minutes', 'event-duration']
  ];
  for (const [key, domId] of numFields) {
    const el = document.getElementById(domId);
    if (el) payload[key] = Number(el.value);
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

document.getElementById('export-csv-btn').addEventListener('click', async () => {
  const eventId = document.getElementById('shortlist-event-select').value;
  if (!eventId) return;
  const res = await fetch(`/api/events/${eventId}/export`);
  if (!res.ok) {
    showToast('Failed to export CSV', true);
    return;
  }
  const savedPath = res.headers.get('X-Export-Path');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `prelims_event_${eventId}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast(`CSV saved to ${savedPath || 'D:\\event-organisation\\data\\exports'}`);
});

document.getElementById('print-shortlist-btn').addEventListener('click', () => {
  window.print();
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

// Event Admin Workspace Listeners
document.getElementById('ea-team-size-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const eventId = state.currentAdmin?.event_id;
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
  const eventId = state.currentAdmin?.event_id;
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
  const eventId = state.currentAdmin?.event_id;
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
