// Modal dialogs (bottom sheet on phones, centred dialog on desktop)

import { kolkataTimeToUTC, formatTimeKolkata, addDays } from '../timezone.js';
import { showToast } from './toast.js';
import { escapeHTML } from '../html.js';
import { icon } from '../icons.js';

let activeBackdrop = null;
let lastFocused = null;

function onKeydown(e) {
  if (e.key === 'Escape') closeModal();
}

export function openModal(htmlContent, onMounted = null) {
  closeModal();
  lastFocused = document.activeElement;

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal-content" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      ${htmlContent}
    </div>
  `;

  const content = backdrop.querySelector('.modal-content');
  content.addEventListener('click', (e) => e.stopPropagation());
  backdrop.addEventListener('click', () => closeModal());
  content.querySelectorAll('[data-close]').forEach((btn) => { btn.onclick = closeModal; });
  document.addEventListener('keydown', onKeydown);

  document.body.appendChild(backdrop);
  activeBackdrop = backdrop;
  requestAnimationFrame(() => backdrop.classList.add('active'));

  if (onMounted) onMounted(content);

  const focusTarget = content.querySelector('[autofocus]') ||
    content.querySelector('input:not([type="hidden"]), textarea, button.btn-primary');
  if (focusTarget) setTimeout(() => focusTarget.focus(), 50);
}

export function closeModal() {
  document.removeEventListener('keydown', onKeydown);
  if (activeBackdrop) {
    activeBackdrop.classList.remove('active');
    const el = activeBackdrop;
    activeBackdrop = null;
    setTimeout(() => el.remove(), 220);
    if (lastFocused && document.contains(lastFocused)) lastFocused.focus();
  }
}

// ---------- shared building blocks ----------

function header(title, sub = '') {
  return `
    <div class="modal-header">
      <div>
        <h3 class="modal-title" id="modal-title">${title}</h3>
        ${sub ? `<p class="modal-sub">${sub}</p>` : ''}
      </div>
      <button type="button" class="btn-icon" data-close aria-label="Close">${icon('x', 18)}</button>
    </div>`;
}

function footer(primaryLabel, { cancel = 'Cancel', variant = 'btn-primary', type = 'submit', id = '' } = {}) {
  return `
    <div class="modal-footer">
      ${cancel ? `<button type="button" class="action-btn" data-close>${cancel}</button>` : ''}
      <button type="${type}" class="${variant}" ${id ? `id="${id}"` : ''}>${primaryLabel}</button>
    </div>`;
}

function categoryChips(categories, prefix) {
  return categories.map((cat, idx) => `
    <input type="radio" id="${prefix}-${cat.id}" name="category_id" value="${cat.id}" class="chip-radio" ${idx === 0 ? 'checked' : ''}>
    <label for="${prefix}-${cat.id}" class="chip-label">
      <span class="cat-dot" style="background-color: ${escapeHTML(cat.color)}"></span>
      ${escapeHTML(cat.name)}
    </label>
  `).join('');
}

function starRating(id, value, label) {
  const stars = [1, 2, 3, 4, 5].map((v) => `
    <button type="button" class="star-item ${v <= value ? 'active' : ''}" data-val="${v}"
      role="radio" aria-checked="${v === value}" aria-label="${v} of 5">★</button>
  `).join('');
  return `<div class="star-rating" id="${id}" role="radiogroup" aria-label="${label}">${stars}</div>`;
}

function wireStars(container, initial) {
  let value = initial;
  const paint = () => container.querySelectorAll('.star-item').forEach((s) => {
    const v = parseInt(s.dataset.val, 10);
    s.classList.toggle('active', v <= value);
    s.setAttribute('aria-checked', String(v === value));
  });
  container.querySelectorAll('.star-item').forEach((star) => {
    star.onclick = () => { value = parseInt(star.dataset.val, 10); paint(); };
  });
  return () => value;
}

function minutesBetween(startHHMM, endHHMM) {
  const [sh, sm] = startHHMM.split(':').map(Number);
  const [eh, em] = endHHMM.split(':').map(Number);
  let diff = (eh * 60 + em) - (sh * 60 + sm);
  if (diff <= 0) diff += 24 * 60;
  return diff;
}

function spanLabel(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (!h) return `${m} min`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function dateInKolkata(iso) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(iso));
}

function friendlyDate(dateStr) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short',
  }).format(new Date(`${dateStr}T12:00:00+05:30`));
}

// Live duration hint for a start/end pair; warns outside the 45–120 min range.
function wireDurationHint(startInput, endInput, hint) {
  const update = () => {
    if (!startInput.value || !endInput.value) return;
    const mins = minutesBetween(startInput.value, endInput.value);
    let text = spanLabel(mins);
    let cls = 'duration-hint';
    if (mins < 45) { text += ' · shorter than the usual 45 min'; cls += ' is-warn'; }
    else if (mins > 120) { text += ' · over 2 hours, consider splitting it'; cls += ' is-warn'; }
    hint.className = cls;
    hint.textContent = text;
  };
  startInput.addEventListener('input', update);
  endInput.addEventListener('input', update);
  update();
}

// ---------- 1. Plan block ----------

export function showCreateBlockModal({ categories, defaultDate, defaultStart = '09:00', defaultEnd = '10:30', onSubmit }) {
  const html = `
    ${header('Plan a block', friendlyDate(defaultDate))}
    <form id="create-block-form">
      <div class="form-group">
        <label class="form-label" for="block-title">What will you do?</label>
        <input type="text" id="block-title" class="form-input" placeholder="Solve 3 DP problems" required autofocus maxlength="255">
        <div class="form-hint">A verb and a concrete outcome.</div>
      </div>

      <div class="form-group">
        <span class="form-label">Category</span>
        <div class="category-chips">${categoryChips(categories, 'cat')}</div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="block-start">Start</label>
          <input type="time" id="block-start" class="form-input" value="${defaultStart}" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="block-end">End</label>
          <input type="time" id="block-end" class="form-input" value="${defaultEnd}" required>
        </div>
      </div>
      <div id="duration-feedback" class="duration-hint"></div>

      <div class="form-group">
        <label class="form-label" for="block-note">Note <span class="form-optional">optional</span></label>
        <textarea id="block-note" class="form-textarea" rows="2" placeholder="Links, context or a checklist"></textarea>
      </div>

      ${footer('Add block')}
    </form>
  `;

  openModal(html, (content) => {
    const startInput = content.querySelector('#block-start');
    const endInput = content.querySelector('#block-end');
    wireDurationHint(startInput, endInput, content.querySelector('#duration-feedback'));

    content.querySelector('#create-block-form').onsubmit = (e) => {
      e.preventDefault();
      const title = content.querySelector('#block-title').value.trim();
      const catEl = content.querySelector('input[name="category_id"]:checked');
      const categoryId = catEl ? parseInt(catEl.value, 10) : null;
      const note = content.querySelector('#block-note').value.trim();
      const startTime = startInput.value;
      const endTime = endInput.value;

      const startAt = kolkataTimeToUTC(defaultDate, startTime);
      let endAt = kolkataTimeToUTC(defaultDate, endTime);
      if (endTime <= startTime) {
        endAt = kolkataTimeToUTC(addDays(defaultDate, 1), endTime); // crosses midnight
      }

      onSubmit({ title, category_id: categoryId, start_at: startAt, end_at: endAt, note });
      closeModal();
    };
  });
}

// ---------- 2. Skip reason ----------

export function showSkipReasonModal({ block, onConfirm }) {
  const reasons = [
    { key: 'tired', label: 'Low energy', desc: 'Short on sleep or physically tired' },
    { key: 'distracted', label: 'Distracted', desc: 'Phone, feeds or a wandering mind' },
    { key: 'overran', label: 'Previous block overran', desc: 'Something earlier took longer' },
    { key: 'priorities_changed', label: 'Priorities changed', desc: 'Something more urgent came up' },
    { key: 'other', label: 'Something else', desc: 'Anything not covered above' },
  ];

  const items = reasons.map((r, idx) => `
    <label class="radio-card">
      <input type="radio" name="skip_reason" value="${r.key}" ${idx === 0 ? 'checked' : ''}>
      <span class="radio-text"><span>${r.label}</span><small>${r.desc}</small></span>
    </label>
  `).join('');

  const html = `
    ${header('Why was it skipped?', escapeHTML(block.title))}
    <form id="skip-reason-form">
      <div class="radio-list">${items}</div>
      ${footer('Mark skipped', { variant: 'btn-danger' })}
    </form>
  `;

  openModal(html, (content) => {
    content.querySelector('#skip-reason-form').onsubmit = (e) => {
      e.preventDefault();
      onConfirm(content.querySelector('input[name="skip_reason"]:checked').value);
      closeModal();
    };
  });
}

// ---------- 3. Move block ----------

export function showMoveModal({ block, onMove, onDrop }) {
  const moveCount = block.move_count || 0;
  const startMs = Date.parse(block.start_at);
  const isWithin24h = Date.now() >= startMs - 24 * 3600 * 1000;
  const isAtLimit = isWithin24h && moveCount >= 2;

  if (isAtLimit) {
    const html = `
      ${header('Move limit reached', escapeHTML(block.title))}
      <div class="error-box">
        This block starts within 24 hours and has already moved ${moveCount} times.
        Drop it, or shrink it to fit the time you have left today.
      </div>
      ${footer('Drop block', { cancel: 'Keep as planned', variant: 'btn-danger', type: 'button', id: 'btn-drop-block' })}
    `;
    openModal(html, (content) => {
      content.querySelector('#btn-drop-block').onclick = () => {
        closeModal();
        if (onDrop) onDrop();
      };
    });
    return;
  }

  const note = isWithin24h
    ? `<div class="info-box">This will be move ${moveCount + 1} of 2 allowed within 24 hours of the start.</div>`
    : '<div class="info-box">More than 24 hours out, so this move is free and doesn\'t count toward the limit.</div>';

  const html = `
    ${header('Move block', escapeHTML(block.title))}
    ${note}
    <form id="move-block-form">
      <div class="form-group">
        <label class="form-label" for="move-date">Date</label>
        <input type="date" id="move-date" class="form-input" value="${dateInKolkata(block.start_at)}" required>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="move-start">Start</label>
          <input type="time" id="move-start" class="form-input" value="${formatTimeKolkata(block.start_at)}" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="move-end">End</label>
          <input type="time" id="move-end" class="form-input" value="${formatTimeKolkata(block.end_at)}" required>
        </div>
      </div>
      <div id="move-duration" class="duration-hint"></div>
      ${footer('Move block')}
    </form>
  `;

  openModal(html, (content) => {
    const startInput = content.querySelector('#move-start');
    const endInput = content.querySelector('#move-end');
    wireDurationHint(startInput, endInput, content.querySelector('#move-duration'));

    content.querySelector('#move-block-form').onsubmit = (e) => {
      e.preventDefault();
      const dateVal = content.querySelector('#move-date').value;
      const startVal = startInput.value;
      const endVal = endInput.value;

      const newStartAt = kolkataTimeToUTC(dateVal, startVal);
      let newEndAt = kolkataTimeToUTC(dateVal, endVal);
      if (endVal <= startVal) {
        newEndAt = kolkataTimeToUTC(addDays(dateVal, 1), endVal); // crosses midnight
      }

      onMove(newStartAt, newEndAt);
      closeModal();
    };
  });
}

// ---------- 4. Unresolved blocks ----------

export function showDebtDrawer({ debtBlocks, onResolve }) {
  const items = debtBlocks.map((b) => `
    <div class="resolve-item">
      <div class="resolve-info">
        <div class="resolve-title">${escapeHTML(b.title)}</div>
        <div class="resolve-meta">
          <span class="cat-dot" style="background-color: ${escapeHTML(b.category_color || '#3a63d8')}"></span>
          ${escapeHTML(b.category_name || 'General')} · ${friendlyDate(dateInKolkata(b.start_at))},
          ${formatTimeKolkata(b.start_at)}–${formatTimeKolkata(b.end_at)}
        </div>
      </div>
      <div class="resolve-actions">
        <button class="action-btn btn-sm" data-action="done" data-id="${b.id}">${icon('check', 14)} Done</button>
        <button class="action-btn btn-sm" data-action="partial" data-id="${b.id}">Partial</button>
        <button class="action-btn btn-sm" data-action="skip" data-id="${b.id}">Skip</button>
      </div>
    </div>
  `).join('');

  const html = `
    ${header(`Unresolved blocks (${debtBlocks.length})`, 'These ended without a status. Mark what actually happened.')}
    <div class="modal-scroll">
      ${items || '<div class="empty-desc">Nothing to resolve. Every past block has a status.</div>'}
    </div>
  `;

  openModal(html, (content) => {
    content.querySelectorAll('[data-action]').forEach((btn) => {
      btn.onclick = () => {
        const id = parseInt(btn.dataset.id, 10);
        const block = debtBlocks.find((x) => x.id === id);
        closeModal();
        if (onResolve) onResolve(block, btn.dataset.action);
      };
    });
  });
}

// ---------- 5. Templates ----------

export function showManageTemplatesModal({ templates, onAdd, onToggle, onDelete, onApply }) {
  const weekdayNames = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  const items = templates.map((t) => {
    const days = (t.weekdays || []).map((d) => weekdayNames[d] || d).join(', ');
    return `
      <div class="list-row ${!t.active ? 'is-inactive' : ''}">
        <div class="list-row-main">
          <div class="list-row-title">
            <span class="cat-dot" style="background-color: ${escapeHTML(t.category_color || '#3a63d8')}"></span>
            ${escapeHTML(t.title)}
          </div>
          <div class="list-row-sub">${days} · ${escapeHTML(t.start_time.slice(0, 5))}–${escapeHTML(t.end_time.slice(0, 5))}</div>
        </div>
        <button class="action-btn btn-sm" data-action="toggle" data-id="${t.id}">${t.active ? 'Pause' : 'Resume'}</button>
        <button class="btn-icon" data-action="delete" data-id="${t.id}" title="Delete template" aria-label="Delete template">${icon('trash', 16)}</button>
      </div>`;
  }).join('');

  const html = `
    ${header('Templates', 'Recurring blocks you can apply to a week in one go.')}
    <button type="button" class="action-btn btn-block-sm" id="btn-add-template-modal">${icon('plus', 14)} New template</button>
    <div class="modal-scroll">
      ${items || '<div class="empty-desc">No templates yet. Add the blocks you repeat every week.</div>'}
    </div>
    ${footer(`${icon('bolt', 14)} Apply to this week`, { cancel: 'Close', type: 'button', id: 'btn-apply-templates-now' })}
  `;

  openModal(html, (content) => {
    content.querySelector('#btn-add-template-modal').onclick = () => {
      closeModal();
      if (onAdd) onAdd();
    };
    content.querySelector('#btn-apply-templates-now').onclick = () => {
      closeModal();
      if (onApply) onApply();
    };
    content.querySelectorAll('[data-action]').forEach((btn) => {
      btn.onclick = () => {
        const tmpl = templates.find((x) => x.id === parseInt(btn.dataset.id, 10));
        if (btn.dataset.action === 'toggle' && onToggle) {
          onToggle(tmpl);
        } else if (btn.dataset.action === 'delete' && onDelete) {
          if (confirm(`Delete template "${tmpl.title}"? Future planned blocks from it are removed; past and done blocks stay.`)) {
            onDelete(tmpl);
          }
        }
      };
    });
  });
}

export function showCreateTemplateModal({ categories, onSubmit }) {
  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const weekdayPills = weekdays.map((label, i) => `
    <input type="checkbox" id="wday-${i + 1}" name="weekday" value="${i + 1}" class="weekday-pill-input" ${i < 5 ? 'checked' : ''}>
    <label for="wday-${i + 1}" class="weekday-pill-label">${label}</label>
  `).join('');

  const html = `
    ${header('New template')}
    <form id="create-template-form">
      <div class="form-group">
        <label class="form-label" for="tmpl-title">Title</label>
        <input type="text" id="tmpl-title" class="form-input" placeholder="Deep work: projects" required autofocus maxlength="255">
      </div>
      <div class="form-group">
        <span class="form-label">Category</span>
        <div class="category-chips">${categoryChips(categories, 'tmpl-cat')}</div>
      </div>
      <div class="form-group">
        <span class="form-label">Repeats on</span>
        <div class="weekday-selector">${weekdayPills}</div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="tmpl-start">Start</label>
          <input type="time" id="tmpl-start" class="form-input" value="09:00" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="tmpl-end">End</label>
          <input type="time" id="tmpl-end" class="form-input" value="10:30" required>
        </div>
      </div>
      <div id="tmpl-duration" class="duration-hint"></div>
      ${footer('Save template')}
    </form>
  `;

  openModal(html, (content) => {
    const startInput = content.querySelector('#tmpl-start');
    const endInput = content.querySelector('#tmpl-end');
    wireDurationHint(startInput, endInput, content.querySelector('#tmpl-duration'));

    content.querySelector('#create-template-form').onsubmit = (e) => {
      e.preventDefault();
      const checkedDays = Array.from(content.querySelectorAll('input[name="weekday"]:checked'))
        .map((el) => parseInt(el.value, 10));
      if (checkedDays.length === 0) {
        showToast('Pick at least one day', 'error');
        return;
      }
      if (startInput.value === endInput.value) {
        showToast('Start and end can\'t be the same time', 'error');
        return;
      }
      const catEl = content.querySelector('input[name="category_id"]:checked');
      onSubmit({
        title: content.querySelector('#tmpl-title').value.trim(),
        category_id: catEl ? parseInt(catEl.value, 10) : null,
        weekdays: checkedDays,
        start_time: startInput.value,
        end_time: endInput.value,
        active: true,
      });
      closeModal();
    };
  });
}

// ---------- 7. Sleep ----------

export function showSleepLogModal({ defaultDate, targetBedtime, targetWake, existingLog, onSave }) {
  const bed = existingLog ? formatTimeKolkata(existingLog.sleep_at) : (targetBedtime || '23:00');
  const wake = existingLog ? formatTimeKolkata(existingLog.wake_at) : (targetWake || '07:00');
  const quality = existingLog?.quality || 4;

  const html = `
    ${header(existingLog ? 'Edit sleep' : 'Log sleep', `Night before ${friendlyDate(defaultDate)}`)}
    <form id="sleep-log-form">
      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="sleep-bedtime">Fell asleep</label>
          <input type="time" id="sleep-bedtime" class="form-input" value="${bed}" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="sleep-waketime">Woke up</label>
          <input type="time" id="sleep-waketime" class="form-input" value="${wake}" required>
        </div>
      </div>
      <div id="sleep-calc-feedback" class="duration-hint"></div>
      <div class="form-group">
        <span class="form-label">Quality</span>
        ${starRating('sleep-quality-stars', quality, 'Sleep quality')}
      </div>
      ${footer(existingLog ? 'Save' : 'Log sleep')}
    </form>
  `;

  openModal(html, (content) => {
    const bedInput = content.querySelector('#sleep-bedtime');
    const wakeInput = content.querySelector('#sleep-waketime');
    const feedback = content.querySelector('#sleep-calc-feedback');
    const getQuality = wireStars(content.querySelector('#sleep-quality-stars'), quality);

    const update = () => {
      const mins = minutesBetween(bedInput.value, wakeInput.value);
      feedback.className = `duration-hint ${mins < 360 ? 'is-warn' : ''}`;
      feedback.textContent = `${spanLabel(mins)} of sleep${mins < 360 ? ' · under 6 hours' : ''}`;
    };
    bedInput.addEventListener('input', update);
    wakeInput.addEventListener('input', update);
    update();

    content.querySelector('#sleep-log-form').onsubmit = (e) => {
      e.preventDefault();
      const bedVal = bedInput.value;
      const wakeVal = wakeInput.value;

      // Bedtime later on the clock than wake time means sleep began the previous evening.
      const sleepDate = bedVal > wakeVal ? addDays(defaultDate, -1) : defaultDate;
      const sleepAt = kolkataTimeToUTC(sleepDate, bedVal);
      const wakeAt = kolkataTimeToUTC(defaultDate, wakeVal);

      const dMins = Math.round((new Date(wakeAt) - new Date(sleepAt)) / 60000);
      if (dMins < 60 || dMins > 960) {
        showToast('Sleep must be between 1 and 16 hours', 'error');
        return;
      }

      onSave({ date: defaultDate, sleep_at: sleepAt, wake_at: wakeAt, quality: getQuality() });
      closeModal();
    };
  });
}

// ---------- 8. Habits ----------

export function showManageHabitsModal({ habits, onAdd, onToggleActive }) {
  const activeCount = habits.filter((h) => h.active).length;

  const items = habits.map((h) => `
    <div class="list-row ${!h.active ? 'is-inactive' : ''}">
      <div class="list-row-main">
        <div class="list-row-title">${escapeHTML(h.name)}</div>
        <div class="list-row-sub">${h.active ? 'Active' : 'Paused · history kept'}</div>
      </div>
      <button class="action-btn btn-sm" data-action="toggle" data-id="${h.id}">${h.active ? 'Pause' : 'Resume'}</button>
    </div>
  `).join('');

  const addArea = activeCount < 5
    ? `<form id="add-habit-form" class="inline-form">
        <input type="text" id="habit-name-input" class="form-input" placeholder="Read 10 pages" required autofocus maxlength="100" aria-label="New habit">
        <button type="submit" class="btn-primary">${icon('plus', 14)} Add</button>
      </form>`
    : '<div class="info-box">You have 5 active habits, the maximum. Pause one to add another.</div>';

  const html = `
    ${header('Habits', `${activeCount} of 5 active`)}
    ${addArea}
    <div class="modal-scroll">
      ${items || '<div class="empty-desc">No habits yet. Pick a few small things to do every day.</div>'}
    </div>
    ${footer('Done', { cancel: '', type: 'button', variant: 'action-btn', id: 'btn-habits-done' })}
  `;

  openModal(html, (content) => {
    content.querySelector('#btn-habits-done').onclick = closeModal;

    const addForm = content.querySelector('#add-habit-form');
    if (addForm) {
      addForm.onsubmit = (e) => {
        e.preventDefault();
        const name = content.querySelector('#habit-name-input').value.trim();
        if (name) {
          closeModal();
          onAdd(name);
        }
      };
    }

    content.querySelectorAll('[data-action="toggle"]').forEach((btn) => {
      btn.onclick = () => {
        const habit = habits.find((x) => x.id === parseInt(btn.dataset.id, 10));
        closeModal();
        onToggleActive(habit);
      };
    });
  });
}

// ---------- 9. Close the day ----------

export function showCloseDayModal({ date, unresolvedBlocks, existingReview, onResolveBlock, onSubmit }) {
  const rating = existingReview ? existingReview.rating : 4;
  const wins = existingReview ? existingReview.wins : '';
  const misses = existingReview ? existingReview.misses : '';

  let leftover = '';
  if (unresolvedBlocks && unresolvedBlocks.length > 0) {
    const rows = unresolvedBlocks.map((b) => `
      <div class="resolve-item">
        <div class="resolve-info">
          <div class="resolve-title">${escapeHTML(b.title)}</div>
          <div class="resolve-meta">${formatTimeKolkata(b.start_at)}–${formatTimeKolkata(b.end_at)}</div>
        </div>
        <div class="resolve-actions">
          <button type="button" class="action-btn btn-sm" data-action="done" data-id="${b.id}">${icon('check', 14)} Done</button>
          <button type="button" class="action-btn btn-sm" data-action="skip" data-id="${b.id}">Skip</button>
        </div>
      </div>
    `).join('');

    leftover = `
      <div class="leftover-box">
        <div class="leftover-title">${icon('alert', 14)} ${unresolvedBlocks.length} block${unresolvedBlocks.length === 1 ? '' : 's'} still planned</div>
        <p class="leftover-sub">Resolve them now, or close anyway and they stay as debt.</p>
        ${rows}
      </div>`;
  }

  const html = `
    ${header(existingReview ? 'Edit day review' : 'Close the day', friendlyDate(date))}
    ${leftover}
    <form id="close-day-form">
      <div class="form-group">
        <span class="form-label">How did today go?</span>
        ${starRating('review-stars', rating, 'Day rating')}
      </div>
      <div class="form-group">
        <label class="form-label" for="review-wins">A win</label>
        <textarea id="review-wins" class="form-textarea" rows="2" placeholder="Finished the DP set before lunch">${escapeHTML(wins)}</textarea>
      </div>
      <div class="form-group">
        <label class="form-label" for="review-misses">A miss, and what you'd change</label>
        <textarea id="review-misses" class="form-textarea" rows="2" placeholder="Scrolled after lunch; phone goes in the drawer tomorrow">${escapeHTML(misses)}</textarea>
      </div>
      ${footer(existingReview ? 'Save review' : 'Close day')}
    </form>
  `;

  openModal(html, (content) => {
    const getRating = wireStars(content.querySelector('#review-stars'), rating);

    content.querySelectorAll('[data-action]').forEach((btn) => {
      btn.onclick = () => {
        const block = unresolvedBlocks.find((x) => x.id === parseInt(btn.dataset.id, 10));
        closeModal();
        if (onResolveBlock) onResolveBlock(block, btn.dataset.action);
      };
    });

    content.querySelector('#close-day-form').onsubmit = (e) => {
      e.preventDefault();
      onSubmit({
        date,
        rating: getRating(),
        wins: content.querySelector('#review-wins').value.trim(),
        misses: content.querySelector('#review-misses').value.trim(),
      });
      closeModal();
    };
  });
}
