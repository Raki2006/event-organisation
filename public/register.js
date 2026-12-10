const params = new URLSearchParams(window.location.search);
const projectId = Number(params.get('projectId'));
let loadedData = null;
let pendingRegistrationPayload = null;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderAllEventSelectorsSection(customLabel = '') {
  const events = loadedData?.events || [];
  if (!events.length) return '';

  const sectionHeading = customLabel || 'Events & Team Members';
  const cardsHtml = events.map((ev) => {
    const min = Math.max(0, Number(ev.min_team_size ?? 1));
    const max = Math.max(min, Number(ev.max_team_size ?? ev.team_size ?? min));

    const options = [];
    if (max === 0) {
      options.push('<option value="0" selected>0 members</option>');
    } else if (min === 0) {
      options.push(`<option value="0" selected>0 — Not appearing</option>`);
      for (let n = 1; n <= max; n += 1) {
        options.push(`<option value="${n}">${n} ${n === 1 ? 'member' : 'members'}</option>`);
      }
    } else if (events.length > 1) {
      options.push(`<option value="0" selected>0 — Not participating</option>`);
      for (let n = min; n <= max; n += 1) {
        options.push(`<option value="${n}">${n} ${n === 1 ? 'member' : 'members'}</option>`);
      }
    } else {
      if (min !== max) {
        options.push(`<option value="">Select members (${min} to ${max})...</option>`);
      }
      for (let n = min; n <= max; n += 1) {
        options.push(`<option value="${n}" ${min === max && n === min ? 'selected' : ''}>${n} ${n === 1 ? 'member' : 'members'}</option>`);
      }
    }

    const rangeLabel = min === max
      ? `${min} member${min === 1 ? '' : 's'}`
      : `Min ${min}, Max ${max} members`;

    return `
      <div class="card" style="margin:0 0 12px;padding:14px;background:var(--surface-alt,#f8fafc);border:1px solid var(--border,#cbd5e1);">
        <div class="field full" style="margin-bottom:0;">
          <label for="ev_count_${ev.id}">How many members will appear for ${escapeHtml(ev.name)}?</label>
          <small class="muted" style="display:block;margin:-2px 0 8px;">Allowed: ${escapeHtml(rangeLabel)}</small>
          <select id="ev_count_${ev.id}" data-event-count="${ev.id}" ${events.length === 1 && min > 0 ? 'required' : ''}>
            ${options.join('')}
          </select>
          <div id="ev_members_${ev.id}" style="margin-top:10px;"></div>
        </div>
      </div>
    `;
  }).join('');

  return `
    <div class="field full" style="margin:12px 0 6px;">
      <label style="display:block;margin-bottom:8px;font-weight:700;">${escapeHtml(sectionHeading)}</label>
      ${cardsHtml}
    </div>
  `;
}

function renderCustomFieldInput(field) {
  if (field.field_type === 'EVENT_TEAM') {
    return renderAllEventSelectorsSection(field.label);
  }

  const reqAttr = field.required ? 'required' : '';
  const reqStar = field.required ? ' *' : '';
  const ph = escapeHtml(field.placeholder || '');
  const id = `cf_${field.id}`;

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

function renderEventMemberNameInputs(eventId) {
  const container = document.getElementById(`ev_members_${eventId}`);
  const countSel = document.getElementById(`ev_count_${eventId}`);
  if (!container || !countSel) return;

  const ev = (loadedData?.events || []).find((e) => Number(e.id) === Number(eventId));
  if (!ev) {
    container.innerHTML = '';
    return;
  }

  const count = Number(countSel.value || 0);
  if (!Number.isInteger(count) || count <= 0) {
    container.innerHTML = '';
    return;
  }

  // Preserve names already typed if user changes e.g. from 2 to 3 members
  const existingValues = Array.from(container.querySelectorAll(`input[data-ev-member="${eventId}"]`))
    .map((inp) => inp.value);

  const inputsHtml = [];
  for (let i = 1; i <= count; i += 1) {
    const inputId = `ev_${eventId}_member_${i}`;
    const prevVal = existingValues[i - 1] ? ` value="${escapeHtml(existingValues[i - 1])}"` : '';
    inputsHtml.push(`
      <div class="field" style="margin:0;">
        <label for="${inputId}">Member ${i} Name *</label>
        <input id="${inputId}" data-ev-member="${eventId}" type="text" placeholder="Enter Member ${i} name"${prevVal} required />
      </div>
    `);
  }

  container.innerHTML = `
    <small class="muted" style="display:block;margin-bottom:8px;">Enter ${count} participant name${count === 1 ? '' : 's'} for ${escapeHtml(ev.name)}:</small>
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
  submitBtn.textContent = 'Preview Registration';
  const fields = data.fields || [];
  const events = data.events || [];
  const hasEventTeamField = fields.some((f) => f.field_type === 'EVENT_TEAM');

  if (!fields.length && !events.length) {
    fieldsContainer.innerHTML = '<p class="muted">Registration form questions or events have not been added yet by the Admin.</p>';
    submitBtn.disabled = true;
    return;
  }

  let html = '';
  let renderedEventsInline = false;
  for (const f of fields) {
    if (f.field_type === 'EVENT_TEAM') {
      if (!renderedEventsInline) {
        html += renderAllEventSelectorsSection(f.label);
        renderedEventsInline = true;
      }
    } else {
      html += renderCustomFieldInput(f);
    }
  }
  if (!hasEventTeamField && events.length > 0) {
    html += renderAllEventSelectorsSection();
  }

  fieldsContainer.innerHTML = html;
  for (const ev of events) {
    const sel = document.getElementById(`ev_count_${ev.id}`);
    if (sel) {
      sel.addEventListener('change', () => renderEventMemberNameInputs(ev.id));
      if (Number(sel.value || 0) > 0) {
        renderEventMemberNameInputs(ev.id);
      }
    }
  }
  submitBtn.disabled = false;
}

function buildRegistrationPayload() {
  const fields = loadedData?.fields || [];
  const events = loadedData?.events || [];
  const answers = {};
  const payload = {
    project_id: projectId,
    answers
  };

  for (const field of fields) {
    if (field.field_type !== 'EVENT_TEAM') {
      const el = document.getElementById(`cf_${field.id}`);
      answers[String(field.id)] = el ? el.value.trim() : '';
    }
  }

  if (events.length > 0) {
    payload.event_teams = events.map((event) => {
      const select = document.getElementById(`ev_count_${event.id}`);
      const memberCount = select ? Number(select.value || 0) : 0;
      const memberEls = Array.from(document.querySelectorAll(`input[data-ev-member="${event.id}"]`));
      const names = memberEls.map((input) => input.value.trim()).filter(Boolean);
      return {
        event_id: event.id,
        member_count: memberCount,
        participant_names: names
      };
    });
  }

  return payload;
}

function renderRegistrationPreview(payload) {
  const fields = loadedData?.fields || [];
  const answers = fields
    .filter((field) => field.field_type !== 'EVENT_TEAM')
    .map((field) => `
      <div class="registration-preview-row">
        <dt>${escapeHtml(field.label)}</dt>
        <dd>${escapeHtml(payload.answers[String(field.id)] || '-')}</dd>
      </div>
    `);
  const eventTeams = (payload.event_teams || []).map((team) => {
    const event = (loadedData?.events || []).find((item) => Number(item.id) === Number(team.event_id));
    if (!event) return '';
    const participation = team.member_count > 0
      ? `${team.member_count} member${team.member_count === 1 ? '' : 's'}${team.participant_names.length ? `: ${team.participant_names.join(', ')}` : ''}`
      : 'Not participating';
    return `
      <div class="registration-preview-row">
        <dt>${escapeHtml(event.name)}</dt>
        <dd>${escapeHtml(participation)}</dd>
      </div>
    `;
  });
  const rows = [...answers, ...eventTeams].filter(Boolean);
  document.getElementById('reg-preview-summary').innerHTML = rows.length
    ? `<dl class="registration-preview-list">${rows.join('')}</dl>`
    : '<p class="muted">No registration details were entered.</p>';
}

function showParticipantConfirmation() {
  const section = document.getElementById('participant-confirmation');
  const typeEl = document.getElementById('participant-confirmation-type');
  const imageEl = document.getElementById('participant-confirmation-image');
  const messageEl = document.getElementById('participant-confirmation-message');
  const confirmation = loadedData?.confirmation;
  const hasContent = Boolean(confirmation?.enabled && (confirmation.message || confirmation.image_data));

  section.classList.toggle('hidden', !hasContent);
  if (!hasContent) return;

  const labels = {
    info: 'Information',
    announcement: 'Announcement',
    success: 'Success',
    warning: 'Important / Warning'
  };
  const type = labels[confirmation.message_type] ? confirmation.message_type : 'info';
  typeEl.textContent = labels[type];
  typeEl.className = `confirmation-type confirmation-type--${type}`;
  messageEl.textContent = confirmation.message || '';
  imageEl.classList.toggle('hidden', !confirmation.image_data);
  if (confirmation.image_data) imageEl.src = confirmation.image_data;
  else imageEl.removeAttribute('src');
}

async function submitRegistration() {
  if (!pendingRegistrationPayload) return;
  const confirmButton = document.getElementById('reg-preview-confirm-btn');
  const errorEl = document.getElementById('pub-preview-error');
  confirmButton.disabled = true;
  confirmButton.textContent = 'Submitting...';
  errorEl.textContent = '';
  errorEl.classList.add('hidden');

  try {
    const res = await fetch('/api/public/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pendingRegistrationPayload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Registration failed. Please try again.');
    }

    pendingRegistrationPayload = null;
    const regs = Array.isArray(data.registrations) && data.registrations.length
      ? data.registrations
      : (data.registration ? [data.registration] : []);
    if (!regs.length) {
      document.getElementById('reg-form-card').classList.add('hidden');
      document.getElementById('reg-preview-card').classList.add('hidden');
      document.getElementById('reg-success-card').classList.remove('hidden');
      document.getElementById('confirmed-lot').textContent = 'Submitted';
      document.getElementById('confirmed-details').textContent =
        'Your registration was accepted, but registration details were not returned. Contact the event administrator to confirm your registration number.';
      document.getElementById('confirmed-answers-list').innerHTML = '';
      showParticipantConfirmation();
      return;
    }
    const primaryReg = regs[0];
    document.getElementById('reg-form-card').classList.add('hidden');
    document.getElementById('reg-preview-card').classList.add('hidden');
    document.getElementById('reg-success-card').classList.remove('hidden');
    const uniqueRegNums = [...new Set(regs.map((reg) => reg.reg_number || reg.lot_number).filter(Boolean))];
    document.getElementById('confirmed-lot').textContent = uniqueRegNums.join(', ');
    document.getElementById('confirmed-details').textContent = regs.length > 1
      ? `Registered for ${regs.length} events under ${primaryReg.project_name}.`
      : (primaryReg.event_name ? `Registered for ${primaryReg.event_name}.` : `Registration saved under ${primaryReg.project_name}.`);

    const fields = loadedData?.fields || [];
    const fieldSummaryHtml = fields
      .filter((field) => field.field_type !== 'EVENT_TEAM')
      .map((field) => `<div><strong>${escapeHtml(field.label)}:</strong> ${escapeHtml(primaryReg.custom_answers?.[String(field.id)] || '-')}</div>`)
      .join('');
    const eventTeamsSummaryHtml = regs
      .filter((reg) => reg.event_name)
      .map((reg) => `<div><strong>${escapeHtml(reg.event_name)} (${escapeHtml(reg.reg_number || reg.lot_number)}):</strong> ${escapeHtml(reg.team_members || reg.participant_name || '-')}</div>`)
      .join('');
    document.getElementById('confirmed-answers-list').innerHTML = `${fieldSummaryHtml}${eventTeamsSummaryHtml}`;
    showParticipantConfirmation();
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.classList.remove('hidden');
  } finally {
    confirmButton.disabled = false;
    confirmButton.textContent = 'Confirm & Submit Registration';
  }
}

document.getElementById('public-reg-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('pub-submit-error');
  errEl.textContent = '';
  pendingRegistrationPayload = buildRegistrationPayload();
  renderRegistrationPreview(pendingRegistrationPayload);
  document.getElementById('reg-form-card').classList.add('hidden');
  document.getElementById('reg-preview-card').classList.remove('hidden');
  document.getElementById('pub-preview-error').textContent = '';
  document.getElementById('pub-preview-error').classList.add('hidden');
});

document.getElementById('reg-preview-edit-btn').addEventListener('click', () => {
  document.getElementById('reg-preview-card').classList.add('hidden');
  document.getElementById('reg-form-card').classList.remove('hidden');
  document.getElementById('pub-submit-error').textContent = '';
});

document.getElementById('reg-preview-confirm-btn').addEventListener('click', submitRegistration);

document.getElementById('register-another-btn').addEventListener('click', () => {
  document.getElementById('public-reg-form').reset();
  pendingRegistrationPayload = null;
  document.getElementById('reg-success-card').classList.add('hidden');
  document.getElementById('reg-preview-card').classList.add('hidden');
  document.getElementById('reg-form-card').classList.remove('hidden');
  init();
});

init().catch((err) => {
  document.getElementById('reg-form-card').classList.add('hidden');
  document.getElementById('reg-error-card').classList.remove('hidden');
  document.getElementById('reg-load-error').textContent = err.message;
});
