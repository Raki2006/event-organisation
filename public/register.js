const params = new URLSearchParams(window.location.search);
const projectId = Number(params.get('projectId'));
let loadedData = null;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderCustomFieldInput(field) {
  const reqAttr = field.required ? 'required' : '';
  const reqStar = field.required ? ' *' : '';
  const ph = escapeHtml(field.placeholder || '');
  const id = `cf_${field.id}`;

  if (field.field_type === 'EVENT_TEAM') {
    const events = loadedData?.events || [];
    const opts = events.map((ev) => {
      const min = Math.max(0, Number(ev.min_team_size ?? 1));
      const max = Math.max(min, Number(ev.max_team_size ?? ev.team_size ?? min));
      const teamInfo = min === max ? `${min} participant${min === 1 ? '' : 's'}` : `${min}-${max} participants`;
      return `<option value="${ev.id}">${escapeHtml(ev.name)} (${escapeHtml(teamInfo)})</option>`;
    }).join('');
    return `
      <div class="field full" style="margin-bottom:10px;">
        <label for="cf_event_${field.id}">${escapeHtml(field.label)}${reqStar}</label>
        <select id="cf_event_${field.id}" ${reqAttr}>
          <option value="">Select Event...</option>
          ${opts}
        </select>
        <div id="cf_team_names_${field.id}" style="margin-top:10px;"></div>
      </div>
    `;
  }

  if (field.field_type === 'TEXTAREA') {
    return `
      <div class="field full" style="margin-bottom:10px;">
        <label for="${id}">${escapeHtml(field.label)}${reqStar}</label>
        <textarea id="${id}" rows="3" placeholder="${ph}" ${reqAttr}></textarea>
      </div>
    `;
  }

  if (field.field_type === 'SELECT') {
    const opts = (field.options || [])
      .map((o) => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`)
      .join('');
    return `
      <div class="field full" style="margin-bottom:10px;">
        <label for="${id}">${escapeHtml(field.label)}${reqStar}</label>
        <select id="${id}" ${reqAttr}>
          <option value="">Select...</option>
          ${opts}
        </select>
      </div>
    `;
  }

  const htmlTypeMap = {
    NUMBER: 'number',
    PHONE: 'tel',
    EMAIL: 'email',
    TEXT: 'text'
  };
  const inputType = htmlTypeMap[field.field_type] || 'text';
  const hasMin = field.field_type === 'NUMBER' && field.min_value !== null && field.min_value !== undefined && field.min_value !== '';
  const hasMax = field.field_type === 'NUMBER' && field.max_value !== null && field.max_value !== undefined && field.max_value !== '';
  const boundsAttrs = field.field_type === 'NUMBER'
    ? ` step="any"${hasMin ? ` min="${escapeHtml(field.min_value)}"` : ''}${hasMax ? ` max="${escapeHtml(field.max_value)}"` : ''}`
    : '';
  const rangeHint = (hasMin || hasMax)
    ? `<small class="muted" style="display:block;margin-top:4px;">Allowed range: ${hasMin ? `Min ${escapeHtml(field.min_value)}` : ''}${hasMin && hasMax ? ' &ndash; ' : ''}${hasMax ? `Max ${escapeHtml(field.max_value)}` : ''}</small>`
    : '';
  return `
    <div class="field full" style="margin-bottom:10px;">
      <label for="${id}">${escapeHtml(field.label)}${reqStar}</label>
      <input id="${id}" type="${inputType}" placeholder="${ph}"${boundsAttrs} ${reqAttr} />
      ${rangeHint}
    </div>
  `;
}

function renderTeamMemberInputs(fieldId) {
  const container = document.getElementById(`cf_team_names_${fieldId}`);
  const eventSel = document.getElementById(`cf_event_${fieldId}`);
  if (!container || !eventSel) return;

  const ev = (loadedData?.events || []).find((e) => Number(e.id) === Number(eventSel.value));
  if (!ev) {
    container.innerHTML = '';
    return;
  }

  const min = Math.max(0, Number(ev.min_team_size ?? 1));
  const max = Math.max(min, Number(ev.max_team_size ?? ev.team_size ?? min));
  if (max === 0) {
    container.innerHTML = '<small class="muted" style="display:block;">No participant names required for this event.</small>';
    return;
  }
  const note = min === 1 && max === 1
    ? 'Individual event: enter 1 participant name.'
    : (min === max
      ? `Team event: enter all ${min} participant names.`
      : `Team event: minimum ${min} required, maximum ${max} participant names.`);

  const inputsHtml = [];
  for (let i = 1; i <= max; i += 1) {
    const isReq = i <= min;
    const inputId = `cf_${fieldId}_member_${i}`;
    inputsHtml.push(`
      <div class="field" style="margin:0;">
        <label for="${inputId}">Participant ${i} Name ${isReq ? '*' : '(optional)'}</label>
        <input id="${inputId}" data-team-member="${fieldId}" type="text" placeholder="Enter Participant ${i} name" ${isReq ? 'required' : ''} />
      </div>
    `);
  }

  container.innerHTML = `
    <small class="muted" style="display:block;margin-bottom:8px;">${escapeHtml(note)}</small>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;">
      ${inputsHtml.join('')}
    </div>
  `;
}

async function init() {
  if (!projectId) {
    document.getElementById('reg-form-card').classList.add('hidden');
    document.getElementById('reg-error-card').classList.remove('hidden');
    document.getElementById('reg-load-error').textContent = 'Missing projectId in registration link. Ask your coordinator for the connected registration link.';
    return;
  }

  document.getElementById('reg-quiz-link').href = `/quiz.html?projectId=${projectId}`;

  const res = await fetch(`/api/public/register-info?projectId=${projectId}`);
  const data = await res.json();
  if (!res.ok) {
    document.getElementById('reg-form-card').classList.add('hidden');
    document.getElementById('reg-error-card').classList.remove('hidden');
    document.getElementById('reg-load-error').textContent = data.error || 'Could not load project registration details.';
    return;
  }

  loadedData = data;
  document.getElementById('reg-project-title').textContent = data.project.name;
  document.getElementById('reg-project-subtitle').textContent =
    `${data.project.project_type}${data.project.organiser_name ? ` • ${data.project.organiser_name}` : ''}`;

  const boxesEl = document.getElementById('public-content-boxes');
  const boxes = data.contentBoxes || [];
  boxesEl.innerHTML = boxes.map((b) => `
    <section class="card" style="border-left:4px solid #1d4ed8;">
      <h3 style="margin:0 0 6px;font-size:1rem;">${escapeHtml(b.title)}</h3>
      <p style="margin:0;white-space:pre-wrap;color:#334155;">${escapeHtml(b.content)}</p>
    </section>
  `).join('');

  const fieldsContainer = document.getElementById('pub-custom-fields');
  const submitBtn = document.getElementById('pub-submit-btn');
  const fields = data.fields || [];
  if (!fields.length) {
    fieldsContainer.innerHTML = '<p class="muted">Registration form questions have not been added yet by the Admin.</p>';
    submitBtn.disabled = true;
  } else {
    fieldsContainer.innerHTML = fields.map(renderCustomFieldInput).join('');
    for (const f of fields) {
      if (f.field_type === 'EVENT_TEAM') {
        document.getElementById(`cf_event_${f.id}`)?.addEventListener('change', () => {
          renderTeamMemberInputs(f.id);
        });
      }
    }
    submitBtn.disabled = false;
  }
}

document.getElementById('public-reg-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('pub-submit-error');
  errEl.textContent = '';

  const fields = loadedData?.fields || [];
  const answers = {};
  const payload = {
    project_id: projectId,
    answers
  };

  for (const f of fields) {
    if (f.field_type === 'EVENT_TEAM') {
      const eventSel = document.getElementById(`cf_event_${f.id}`);
      const selectedEventId = eventSel ? Number(eventSel.value) : 0;
      const memberEls = Array.from(document.querySelectorAll(`input[data-team-member="${f.id}"]`));
      const names = memberEls.map((inp) => inp.value.trim()).filter(Boolean);
      if (selectedEventId) {
        payload.event_id = selectedEventId;
        payload.participant_names = names;
      }
      answers[String(f.id)] = names.join(', ');
    } else {
      const el = document.getElementById(`cf_${f.id}`);
      answers[String(f.id)] = el ? el.value.trim() : '';
    }
  }

  const res = await fetch('/api/public/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) {
    errEl.textContent = data.error || 'Registration failed';
    return;
  }

  const reg = data.registration;
  document.getElementById('reg-form-card').classList.add('hidden');
  document.getElementById('reg-success-card').classList.remove('hidden');
  document.getElementById('confirmed-lot').textContent = reg.lot_number;
  document.getElementById('confirmed-details').textContent =
    reg.event_name ? `Registered for ${reg.event_name}.` : `Registration saved under ${reg.project_name}.`;

  const answersHtml = fields
    .map((f) => `<div><strong>${escapeHtml(f.label)}:</strong> ${escapeHtml(reg.custom_answers?.[String(f.id)] || '-')}</div>`)
    .join('');
  document.getElementById('confirmed-answers-list').innerHTML = answersHtml;

  const quizBtn = document.getElementById('confirmed-quiz-btn');
  if (reg.prelim_mode === 'ONLINE_QUIZ') {
    quizBtn.href = `/quiz.html?projectId=${projectId}&lot=${encodeURIComponent(reg.lot_number)}`;
    quizBtn.classList.remove('hidden');
  } else {
    quizBtn.classList.add('hidden');
  }
});

document.getElementById('register-another-btn').addEventListener('click', () => {
  document.getElementById('public-reg-form').reset();
  document.getElementById('reg-success-card').classList.add('hidden');
  document.getElementById('reg-form-card').classList.remove('hidden');
  init();
});

init().catch((err) => {
  document.getElementById('reg-form-card').classList.add('hidden');
  document.getElementById('reg-error-card').classList.remove('hidden');
  document.getElementById('reg-load-error').textContent = err.message;
});
