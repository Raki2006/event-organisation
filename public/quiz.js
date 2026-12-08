let currentSession = null;
let startedAtMs = null;
let timerInterval = null;

const quizParams = new URLSearchParams(window.location.search);
const urlProjectId = quizParams.get('projectId');
const urlEventId = quizParams.get('eventId');
const urlRoundId = quizParams.get('roundId');
const urlLot = quizParams.get('lot');
if (urlLot) {
  document.getElementById('lot-input').value = urlLot.toUpperCase();
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function startTimer(totalSeconds) {
  let remaining = totalSeconds;
  const el = document.getElementById('quiz-timer');
  el.textContent = `Time Left: ${formatTime(remaining)}`;
  clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    remaining -= 1;
    el.textContent = `Time Left: ${formatTime(Math.max(0, remaining))}`;
    if (remaining <= 0) {
      clearInterval(timerInterval);
      submitQuiz();
    }
  }, 1000);
}

async function loadQuizInfo() {
  if (!urlProjectId && !urlEventId) return;
  try {
    const query = new URLSearchParams();
    if (urlProjectId) query.set('projectId', urlProjectId);
    if (urlEventId) query.set('eventId', urlEventId);
    const res = await fetch(`/api/quiz/info?${query.toString()}`);
    if (!res.ok) return;
    const data = await res.json();
    if (data.event) {
      document.getElementById('quiz-portal-title').textContent = `${data.event.name} (${data.event.code}) — Student Quiz`;
      if (data.project) {
        document.getElementById('quiz-portal-subtitle').textContent = data.project.name;
      }
      document.getElementById('login-card-title').textContent = `${data.event.name} — Candidate Check-In`;
      if (data.activeRound) {
        document.getElementById('lot-help-hint').innerHTML =
          `<span class="pill pill-green">Live: ${escapeHtml(data.activeRound.name)}</span> Enter your Lot / Chest Number to begin.`;
      } else if (data.hasOnlineRounds) {
        document.getElementById('lot-help-hint').textContent =
          'Waiting for coordinator to Start an online round for this event.';
      }
    } else if (data.project) {
      document.getElementById('quiz-portal-subtitle').textContent = `${data.project.name} • Enter your Lot Number`;
    }
  } catch {
    // Non-blocking header enhancement
  }
}
loadQuizInfo();

document.getElementById('lot-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const lot = document.getElementById('lot-input').value.trim().toUpperCase();
  const errEl = document.getElementById('lot-error');
  errEl.textContent = '';

  try {
    const query = new URLSearchParams({ lot });
    if (urlProjectId) query.set('projectId', urlProjectId);
    if (urlEventId) query.set('eventId', urlEventId);
    if (urlRoundId) query.set('roundId', urlRoundId);
    const res = await fetch(`/api/quiz/session?${query.toString()}`);
    const data = await res.json();
    if (!res.ok) {
      errEl.textContent = data.error || 'Unable to load preliminary session';
      return;
    }

    if (data.alreadySubmitted) {
      document.getElementById('login-card').classList.add('hidden');
      document.getElementById('result-card').classList.remove('hidden');
      document.getElementById('result-summary').textContent =
        `Lot ${data.registration.lot_number} (${data.registration.participant_name}) has already submitted answers.`;
      return;
    }

    if (!data.questions.length) {
      errEl.textContent = 'No questions have been added to this round yet.';
      return;
    }

    currentSession = data;
    startedAtMs = Date.now();
    document.getElementById('login-card').classList.add('hidden');
    document.getElementById('quiz-card').classList.remove('hidden');
    const roundSuffix = data.round ? ` — ${data.round.name}` : '';
    document.getElementById('quiz-event-title').textContent = `${data.registration.event_name} (${data.registration.event_code})${roundSuffix}`;
    document.getElementById('quiz-candidate-meta').textContent =
      `${data.registration.project_name} • Lot: ${data.registration.lot_number} • ${data.registration.participant_name}${data.registration.college_name ? ` • ${data.registration.college_name}` : ''}`;
    document.getElementById('quiz-rules').textContent = data.registration.rules || '';

    const letters = ['A', 'B', 'C', 'D'];
    const container = document.getElementById('quiz-questions-container');
    container.innerHTML = data.questions.map((q, idx) => {
      const optList = Array.isArray(q.options) && q.options.length
        ? q.options
        : letters.map((k) => ({ key: k, text: q[`option_${k.toLowerCase()}`] }));
      return `
        <div class="quiz-question-card">
          <strong>Q${idx + 1}. ${escapeHtml(q.question_text)}</strong>
          <span class="muted">(${escapeHtml(q.marks)} marks)</span>
          ${optList.map((opt, optIdx) => `
            <label class="quiz-option">
              <input type="radio" name="q_${q.id}" value="${escapeHtml(opt.key)}" />
              <span><strong>${letters[optIdx] || opt.key}.</strong> ${escapeHtml(opt.text)}</span>
            </label>
          `).join('')}
        </div>
      `;
    }).join('');

    startTimer(Number(data.registration.quiz_duration_minutes || 15) * 60);
  } catch (err) {
    errEl.textContent = err.message;
  }
});

async function submitQuiz() {
  if (!currentSession) return;
  clearInterval(timerInterval);

  const answers = {};
  for (const q of currentSession.questions) {
    const checked = document.querySelector(`input[name="q_${q.id}"]:checked`);
    if (checked) answers[String(q.id)] = checked.value;
  }

  const timeTakenSeconds = Math.max(1, Math.round((Date.now() - startedAtMs) / 1000));
  const res = await fetch('/api/quiz/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      project_id: currentSession.registration.project_id,
      round_id: currentSession.round?.id || null,
      lot_number: currentSession.registration.lot_number,
      answers,
      time_taken_seconds: timeTakenSeconds
    })
  });
  const data = await res.json();
  if (!res.ok) {
    alert(data.error || 'Failed to submit preliminary quiz');
    return;
  }

  document.getElementById('quiz-card').classList.add('hidden');
  document.getElementById('result-card').classList.remove('hidden');
  document.getElementById('result-summary').textContent =
    `Your answers have been submitted successfully (Time taken: ${data.timeTakenSeconds}s).`;
  currentSession = null;
}

document.getElementById('quiz-submit-form').addEventListener('submit', (e) => {
  e.preventDefault();
  submitQuiz();
});
