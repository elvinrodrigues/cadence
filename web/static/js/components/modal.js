// Modal Dialog and Bottom-Sheet Controller

import { kolkataTimeToUTC, formatTimeKolkata, getDurationMinutes, addDays } from '../timezone.js';
import { showToast } from './toast.js';
import { escapeHTML } from '../html.js';

let activeBackdrop = null;

export function openModal(htmlContent, onMounted = null) {
  closeModal();

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal-content" onclick="event.stopPropagation()">
      ${htmlContent}
    </div>
  `;

  backdrop.addEventListener('click', () => closeModal());
  document.body.appendChild(backdrop);
  activeBackdrop = backdrop;

  // Trigger smooth entrance animation
  requestAnimationFrame(() => {
    backdrop.classList.add('active');
  });

  if (onMounted) {
    onMounted(backdrop.querySelector('.modal-content'));
  }
}

export function closeModal() {
  if (activeBackdrop) {
    activeBackdrop.classList.remove('active');
    const el = activeBackdrop;
    activeBackdrop = null;
    setTimeout(() => {
      if (el.parentNode) {
        el.parentNode.removeChild(el);
      }
    }, 250);
  }
}

// 1. Create Block Modal
export function showCreateBlockModal({ categories, defaultDate, defaultStart = '09:00', defaultEnd = '10:30', onSubmit }) {
  const categoryChips = categories.map((cat, idx) => `
    <input type="radio" id="cat-${cat.id}" name="category_id" value="${cat.id}" class="chip-radio" ${idx === 0 ? 'checked' : ''}>
    <label for="cat-${cat.id}" class="chip-label">
      <span class="cat-dot" style="background-color: ${escapeHTML(cat.color)}"></span>
      ${escapeHTML(cat.name)}
    </label>
  `).join('');

  const html = `
    <div class="modal-header">
      <h3 class="modal-title">Plan New Block</h3>
      <button class="btn-icon" id="modal-close-btn">&times;</button>
    </div>
    <form id="create-block-form">
      <div class="form-group">
        <label class="form-label" for="block-title">Title (Verb + Outcome)</label>
        <input type="text" id="block-title" class="form-input" placeholder="e.g. Solve 3 DP problems" required autofocus>
        <div class="form-hint">State what you will do and the concrete result.</div>
      </div>

      <div class="form-group">
        <label class="form-label">Category</label>
        <div class="category-chips">
          ${categoryChips}
        </div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="block-start">Start Time (IST)</label>
          <input type="time" id="block-start" class="form-input" value="${defaultStart}" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="block-end">End Time (IST)</label>
          <input type="time" id="block-end" class="form-input" value="${defaultEnd}" required>
        </div>
      </div>

      <div id="duration-feedback" class="warning-box" style="display: none;"></div>

      <div class="form-group">
        <label class="form-label" for="block-note">Notes (Optional)</label>
        <textarea id="block-note" class="form-textarea" rows="2" placeholder="Key links, context, or checklist"></textarea>
      </div>

      <div style="display: flex; gap: 10px; margin-top: 20px;">
        <button type="button" class="action-btn" id="modal-cancel-btn" style="flex: 1;">Cancel</button>
        <button type="submit" class="btn-primary" style="flex: 2; justify-content: center;">Add Block</button>
      </div>
    </form>
  `;

  openModal(html, (content) => {
    content.querySelector('#modal-close-btn').onclick = closeModal;
    content.querySelector('#modal-cancel-btn').onclick = closeModal;

    const startInput = content.querySelector('#block-start');
    const endInput = content.querySelector('#block-end');
    const feedback = content.querySelector('#duration-feedback');

    function checkDuration() {
      const startVal = startInput.value;
      const endVal = endInput.value;
      if (!startVal || !endVal) return;

      const [sh, sm] = startVal.split(':').map(Number);
      const [eh, em] = endVal.split(':').map(Number);
      let diffMins = (eh * 60 + em) - (sh * 60 + sm);
      if (diffMins < 0) diffMins += 24 * 60;

      if (diffMins < 45) {
        feedback.style.display = 'block';
        feedback.innerHTML = `⚠️ <strong>Short Block (${diffMins} min):</strong> Standard blocks are 45–120 min.`;
      } else if (diffMins > 120) {
        feedback.style.display = 'block';
        feedback.innerHTML = `⚠️ <strong>Long Block (${diffMins} min):</strong> Focus fades after 2 hours. Consider splitting into 2 sessions.`;
      } else {
        feedback.style.display = 'none';
      }
    }

    startInput.addEventListener('change', checkDuration);
    endInput.addEventListener('change', checkDuration);
    checkDuration();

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
        // Crosses midnight: end time is on next day
        const nextDay = addDays(defaultDate, 1);
        endAt = kolkataTimeToUTC(nextDay, endTime);
      }

      onSubmit({
        title,
        category_id: categoryId,
        start_at: startAt,
        end_at: endAt,
        note,
      });
      closeModal();
    };
  });
}

// 2. Skip Reason Modal
export function showSkipReasonModal({ block, onConfirm }) {
  const reasons = [
    { key: 'tired', label: 'Tired / Low Energy', desc: 'Sleep deficit or physical fatigue' },
    { key: 'distracted', label: 'Distracted / Lost Focus', desc: 'Social media, mind wandering' },
    { key: 'overran', label: 'Previous Block Overran', desc: 'Earlier task took longer than expected' },
    { key: 'priorities_changed', label: 'Priorities Changed', desc: 'Urgent task or schedule shift' },
    { key: 'other', label: 'Other Reason', desc: 'Unforeseen circumstances' },
  ];

  const radioItems = reasons.map((r, idx) => `
    <label class="radio-card">
      <input type="radio" name="skip_reason" value="${r.key}" ${idx === 0 ? 'checked' : ''}>
      <div>
        <span>${r.label}</span>
        <div style="font-size: 0.72rem; color: var(--text-muted);">${r.desc}</div>
      </div>
    </label>
  `).join('');

  const html = `
    <div class="modal-header">
      <h3 class="modal-title">Reason for Skipping</h3>
      <button class="btn-icon" id="modal-close-btn">&times;</button>
    </div>
    <div style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 14px;">
      Accountability requires honesty: Why did <strong>${escapeHTML(block.title)}</strong> not happen?
    </div>
    <form id="skip-reason-form">
      <div class="radio-list">
        ${radioItems}
      </div>
      <div style="display: flex; gap: 10px; margin-top: 20px;">
        <button type="button" class="action-btn" id="modal-cancel-btn" style="flex: 1;">Cancel</button>
        <button type="submit" class="action-btn btn-skip" style="flex: 2; justify-content: center; background-color: var(--color-skipped); color: #fff;">
          Confirm Skip
        </button>
      </div>
    </form>
  `;

  openModal(html, (content) => {
    content.querySelector('#modal-close-btn').onclick = closeModal;
    content.querySelector('#modal-cancel-btn').onclick = closeModal;

    content.querySelector('#skip-reason-form').onsubmit = (e) => {
      e.preventDefault();
      const selected = content.querySelector('input[name="skip_reason"]:checked').value;
      onConfirm(selected);
      closeModal();
    };
  });
}

// 3. Move Block Modal (Enforces Move Limits with 24h Grace Window)
export function showMoveModal({ block, defaultDate, onMove, onDrop }) {
  const moveCount = block.move_count || 0;
  const now = Date.now();
  const startTime = new Date(block.start_at).getTime();
  const isWithin24h = now >= (startTime - 24 * 3600 * 1000);
  const isAtLimit = isWithin24h && moveCount >= 2;

  let contentHTML = '';

  if (isAtLimit) {
    // 3rd attempt within 24h: Forced drop or shrink
    contentHTML = `
      <div class="modal-header">
        <h3 class="modal-title">Move Limit Reached</h3>
        <button class="btn-icon" id="modal-close-btn">&times;</button>
      </div>
      <div class="error-box">
        ⛔ <strong>Hard Rule:</strong> This block starts within 24 hours and has already been moved <strong>${moveCount} times</strong>. Moving it again fosters false planning.
      </div>
      <div style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 20px;">
        You must either <strong>drop</strong> this block or <strong>shrink</strong> it into today's remaining time.
      </div>
      <div style="display: flex; flex-direction: column; gap: 10px;">
        <button type="button" class="action-btn btn-skip" id="btn-drop-block" style="background-color: var(--color-skipped); color: #fff; height: 42px;">
          Drop This Block (Mark Skipped)
        </button>
        <button type="button" class="action-btn" id="modal-cancel-btn">Keep As Planned</button>
      </div>
    `;
  } else {
    const curStart = formatTimeKolkata(block.start_at);
    const curEnd = formatTimeKolkata(block.end_at);

    let infoNote = '';
    if (!isWithin24h) {
      infoNote = `
        <div style="font-size: 0.78rem; color: #93c5fd; background: rgba(59, 130, 246, 0.12); padding: 6px 10px; border-radius: var(--radius-sm); margin-bottom: 12px;">
          ✨ <strong>Early Reschedule:</strong> Rescheduling >24h in advance is free and does not count towards the 2-move limit.
        </div>
      `;
    } else {
      infoNote = `
        <div style="font-size: 0.82rem; color: var(--text-secondary); margin-bottom: 14px;">
          Rescheduling <strong>${escapeHTML(block.title)}</strong> (Move ${moveCount + 1} of 2 permitted within 24h).
        </div>
      `;
    }

    contentHTML = `
      <div class="modal-header">
        <h3 class="modal-title">Reschedule Block</h3>
        <button class="btn-icon" id="modal-close-btn">&times;</button>
      </div>
      ${infoNote}
      <form id="move-block-form">
        <div class="form-group">
          <label class="form-label" for="move-date">Date (IST)</label>
          <input type="date" id="move-date" class="form-input" value="${defaultDate}" required>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="move-start">New Start Time</label>
            <input type="time" id="move-start" class="form-input" value="${curStart}" required>
          </div>
          <div class="form-group">
            <label class="form-label" for="move-end">New End Time</label>
            <input type="time" id="move-end" class="form-input" value="${curEnd}" required>
          </div>
        </div>
        <div style="display: flex; gap: 10px; margin-top: 20px;">
          <button type="button" class="action-btn" id="modal-cancel-btn" style="flex: 1;">Cancel</button>
          <button type="submit" class="action-btn btn-move" style="flex: 2; justify-content: center; background-color: var(--color-moved); color: #fff;">
            Reschedule Block
          </button>
        </div>
      </form>
    `;
  }

  openModal(contentHTML, (content) => {
    content.querySelector('#modal-close-btn').onclick = closeModal;
    content.querySelector('#modal-cancel-btn').onclick = closeModal;

    if (isAtLimit) {
      content.querySelector('#btn-drop-block').onclick = () => {
        closeModal();
        if (onDrop) onDrop();
      };
    } else {
      content.querySelector('#move-block-form').onsubmit = (e) => {
        e.preventDefault();
        const dateVal = content.querySelector('#move-date').value;
        const startVal = content.querySelector('#move-start').value;
        const endVal = content.querySelector('#move-end').value;

        const newStartAt = kolkataTimeToUTC(dateVal, startVal);
        let newEndAt = kolkataTimeToUTC(dateVal, endVal);
        if (endVal <= startVal) {
          // Crosses midnight: end time is on next day
          const nextDay = addDays(dateVal, 1);
          newEndAt = kolkataTimeToUTC(nextDay, endVal);
        }

        onMove(newStartAt, newEndAt);
        closeModal();
      };
    }
  });
}

// 5. Template Management Modals
export function showManageTemplatesModal({ templates, categories, onAdd, onToggle, onDelete, onApply }) {
  const weekdayNames = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  const items = templates.map((t) => {
    const daysStr = (t.weekdays || []).map((d) => weekdayNames[d] || d).join(', ');
    return `
      <div class="template-item ${!t.active ? 'is-inactive' : ''}" data-id="${t.id}">
        <div>
          <div style="display: flex; align-items: center; gap: 6px; margin-bottom: 4px;">
            <span class="cat-dot" style="background-color: ${escapeHTML(t.category_color || '#6366f1')}"></span>
            <strong>${escapeHTML(t.title)}</strong>
          </div>
          <div style="font-size: 0.75rem; color: var(--text-secondary);">
            ${daysStr} • ${t.start_time}–${t.end_time}
          </div>
        </div>
        <div style="display: flex; align-items: center; gap: 8px;">
          <button class="action-btn" data-action="toggle" data-id="${t.id}" style="padding: 4px 8px; font-size: 0.72rem;">
            ${t.active ? 'Active' : 'Paused'}
          </button>
          <button class="btn-icon" data-action="delete" data-id="${t.id}" title="Delete template" style="color: #fca5a5;">
            🗑
          </button>
        </div>
      </div>
    `;
  }).join('');

  const html = `
    <div class="modal-header">
      <h3 class="modal-title">Recurring Templates</h3>
      <button class="btn-icon" id="modal-close-btn">&times;</button>
    </div>
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px;">
      <span style="font-size: 0.8rem; color: var(--text-secondary);">Auto-generate blocks for upcoming weeks</span>
      <button class="btn-primary" id="btn-add-template-modal" style="padding: 4px 10px; font-size: 0.75rem;">
        + New Template
      </button>
    </div>
    <div style="max-height: 50vh; overflow-y: auto; margin-bottom: 16px;">
      ${items || '<div class="empty-desc">No templates yet. Create one to automate your weekly schedule!</div>'}
    </div>
    <div style="display: flex; gap: 10px;">
      <button type="button" class="action-btn" id="modal-cancel-btn" style="flex: 1;">Close</button>
      <button type="button" class="btn-primary" id="btn-apply-templates-now" style="flex: 2; justify-content: center;">
        ⚡ Apply to This Week
      </button>
    </div>
  `;

  openModal(html, (content) => {
    content.querySelector('#modal-close-btn').onclick = closeModal;
    content.querySelector('#modal-cancel-btn').onclick = closeModal;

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
        const id = parseInt(btn.dataset.id, 10);
        const action = btn.dataset.action;
        const tmpl = templates.find((x) => x.id === id);

        if (action === 'toggle' && onToggle) {
          onToggle(tmpl);
        } else if (action === 'delete' && onDelete) {
          if (confirm(`Delete template "${tmpl.title}"? Future planned blocks will be removed; past and done blocks will be kept.`)) {
            onDelete(tmpl);
          }
        }
      };
    });
  });
}

// 6. Create Template Modal
export function showCreateTemplateModal({ categories, onSubmit }) {
  const categoryChips = categories.map((cat, idx) => `
    <input type="radio" id="tmpl-cat-${cat.id}" name="category_id" value="${cat.id}" class="chip-radio" ${idx === 0 ? 'checked' : ''}>
    <label for="tmpl-cat-${cat.id}" class="chip-label">
      <span class="cat-dot" style="background-color: ${escapeHTML(cat.color)}"></span>
      ${escapeHTML(cat.name)}
    </label>
  `).join('');

  const weekdaysList = [
    { day: 1, label: 'Mon' },
    { day: 2, label: 'Tue' },
    { day: 3, label: 'Wed' },
    { day: 4, label: 'Thu' },
    { day: 5, label: 'Fri' },
    { day: 6, label: 'Sat' },
    { day: 7, label: 'Sun' },
  ];

  const weekdayPills = weekdaysList.map((w) => `
    <input type="checkbox" id="wday-${w.day}" name="weekday" value="${w.day}" class="weekday-pill-input" checked>
    <label for="wday-${w.day}" class="weekday-pill-label">${w.label}</label>
  `).join('');

  const html = `
    <div class="modal-header">
      <h3 class="modal-title">New Recurring Template</h3>
      <button class="btn-icon" id="modal-close-btn">&times;</button>
    </div>
    <form id="create-template-form">
      <div class="form-group">
        <label class="form-label" for="tmpl-title">Title</label>
        <input type="text" id="tmpl-title" class="form-input" placeholder="e.g. Deep Work: Projects" required autofocus>
      </div>

      <div class="form-group">
        <label class="form-label">Category</label>
        <div class="category-chips">
          ${categoryChips}
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">Repeat on Weekdays (1=Mon..7=Sun)</label>
        <div class="weekday-selector">
          ${weekdayPills}
        </div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="tmpl-start">Start Time (IST)</label>
          <input type="time" id="tmpl-start" class="form-input" value="09:00" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="tmpl-end">End Time (IST)</label>
          <input type="time" id="tmpl-end" class="form-input" value="10:30" required>
        </div>
      </div>

      <div style="display: flex; gap: 10px; margin-top: 20px;">
        <button type="button" class="action-btn" id="modal-cancel-btn" style="flex: 1;">Cancel</button>
        <button type="submit" class="btn-primary" style="flex: 2; justify-content: center;">Save Template</button>
      </div>
    </form>
  `;

  openModal(html, (content) => {
    content.querySelector('#modal-close-btn').onclick = closeModal;
    content.querySelector('#modal-cancel-btn').onclick = closeModal;

    content.querySelector('#create-template-form').onsubmit = (e) => {
      e.preventDefault();
      const title = content.querySelector('#tmpl-title').value.trim();
      const catEl = content.querySelector('input[name="category_id"]:checked');
      const categoryId = catEl ? parseInt(catEl.value, 10) : null;

      const checkedDays = Array.from(content.querySelectorAll('input[name="weekday"]:checked'))
        .map((el) => parseInt(el.value, 10));

      if (checkedDays.length === 0) {
        showToast('Select at least one weekday', 'error');
        return;
      }

      const startTime = content.querySelector('#tmpl-start').value;
      const endTime = content.querySelector('#tmpl-end').value;

      if (endTime === startTime) {
        showToast('Start time and end time cannot be equal', 'error');
        return;
      }

      onSubmit({
        title,
        category_id: categoryId,
        weekdays: checkedDays,
        start_time: startTime,
        end_time: endTime,
        active: true,
      });
      closeModal();
    };
  });
}

// 4. Unresolved Past Blocks (Debt) Drawer
export function showDebtDrawer({ debtBlocks, onResolve }) {
  const items = debtBlocks.map((b) => `
    <div class="debt-item" data-id="${b.id}">
      <div class="debt-item-header">
        <span class="cat-pill">
          <span class="cat-dot" style="background-color: ${escapeHTML(b.category_color || '#6366f1')}"></span>
          ${escapeHTML(b.category_name || 'General')}
        </span>
        <span class="debt-item-time">Overdue (${formatTimeKolkata(b.start_at)} – ${formatTimeKolkata(b.end_at)})</span>
      </div>
      <div class="block-title" style="font-size: 0.95rem;">${escapeHTML(b.title)}</div>
      <div class="block-actions" style="margin-top: 10px;">
        <button class="action-btn btn-done" data-action="done" data-id="${b.id}">✓ Done</button>
        <button class="action-btn btn-partial" data-action="partial" data-id="${b.id}">½ Partial</button>
        <button class="action-btn btn-skip" data-action="skip" data-id="${b.id}">✗ Skip</button>
      </div>
    </div>
  `).join('');

  const html = `
    <div class="modal-header">
      <h3 class="modal-title" style="color: #fca5a5;">Unresolved Past Blocks (${debtBlocks.length})</h3>
      <button class="btn-icon" id="modal-close-btn">&times;</button>
    </div>
    <div style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 14px;">
      These planned blocks ended in the past without being marked. Clear your debt to maintain an honest streak!
    </div>
    <div style="max-height: 55vh; overflow-y: auto;">
      ${items || '<div class="empty-desc">No unresolved debt! All past blocks are closed.</div>'}
    </div>
  `;

  openModal(html, (content) => {
    content.querySelector('#modal-close-btn').onclick = closeModal;

    content.querySelectorAll('.action-btn').forEach((btn) => {
      btn.onclick = () => {
        const id = parseInt(btn.dataset.id, 10);
        const action = btn.dataset.action;
        const block = debtBlocks.find((x) => x.id === id);
        closeModal();
        if (onResolve) onResolve(block, action);
      };
    });
  });
}

// 7. Sleep Log Modal
export function showSleepLogModal({ defaultDate, targetBedtime, targetWake, existingLog, onSave }) {
  let defaultSleepTime = targetBedtime || '23:00';
  let defaultWakeTime = targetWake || '07:00';
  let defaultQuality = 4;

  if (existingLog) {
    defaultSleepTime = formatTimeKolkata(existingLog.sleep_at);
    defaultWakeTime = formatTimeKolkata(existingLog.wake_at);
    defaultQuality = existingLog.quality || 4;
  }

  const starsHtml = [1, 2, 3, 4, 5].map((val) => `
    <span class="star-item ${val <= defaultQuality ? 'active' : ''}" data-val="${val}">★</span>
  `).join('');

  const html = `
    <div class="modal-header">
      <h3 class="modal-title">🌙 Log Sleep for ${defaultDate}</h3>
      <button class="btn-icon" id="modal-close-btn">&times;</button>
    </div>
    <form id="sleep-log-form">
      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="sleep-bedtime">Bedtime (IST)</label>
          <input type="time" id="sleep-bedtime" class="form-input" value="${defaultSleepTime}" required>
          <div class="form-hint">Time you slept</div>
        </div>
        <div class="form-group">
          <label class="form-label" for="sleep-waketime">Wake Time (IST)</label>
          <input type="time" id="sleep-waketime" class="form-input" value="${defaultWakeTime}" required>
          <div class="form-hint">Time you woke up</div>
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">Sleep Quality (1 - 5 Stars)</label>
        <div class="star-rating" id="sleep-quality-stars">
          ${starsHtml}
        </div>
        <input type="hidden" id="sleep-quality-val" value="${defaultQuality}">
      </div>

      <div id="sleep-calc-feedback" class="form-hint" style="margin-bottom: 16px; font-weight: 600; color: var(--accent);"></div>

      <div style="display: flex; gap: 10px; margin-top: 20px;">
        <button type="button" class="action-btn" id="modal-cancel-btn" style="flex: 1;">Cancel</button>
        <button type="submit" class="btn-primary" style="flex: 2; justify-content: center;">Save Sleep Log</button>
      </div>
    </form>
  `;

  openModal(html, (content) => {
    content.querySelector('#modal-close-btn').onclick = closeModal;
    content.querySelector('#modal-cancel-btn').onclick = closeModal;

    let currentQuality = defaultQuality;
    const starContainer = content.querySelector('#sleep-quality-stars');
    const qualityInput = content.querySelector('#sleep-quality-val');

    starContainer.querySelectorAll('.star-item').forEach((star) => {
      star.onclick = () => {
        currentQuality = parseInt(star.dataset.val, 10);
        qualityInput.value = currentQuality;
        starContainer.querySelectorAll('.star-item').forEach((s) => {
          const val = parseInt(s.dataset.val, 10);
          if (val <= currentQuality) s.classList.add('active');
          else s.classList.remove('active');
        });
      };
    });

    content.querySelector('#sleep-log-form').onsubmit = (e) => {
      e.preventDefault();
      const bedVal = content.querySelector('#sleep-bedtime').value;
      const wakeVal = content.querySelector('#sleep-waketime').value;

      // If bedtime is in clock terms later than wake, sleep started the previous evening
      let sleepDate = defaultDate;
      const [bh, bm] = bedVal.split(':').map(Number);
      const [wh, wm] = wakeVal.split(':').map(Number);
      if (bh * 60 + bm > wh * 60 + wm) {
        sleepDate = addDays(defaultDate, -1);
      }

      const sleepAt = kolkataTimeToUTC(sleepDate, bedVal);
      const wakeAt = kolkataTimeToUTC(defaultDate, wakeVal);

      const dMins = Math.round((new Date(wakeAt) - new Date(sleepAt)) / 60000);
      if (dMins < 60 || dMins > 960) {
        showToast('Sleep duration must be between 1 and 16 hours', 'error');
        return;
      }

      onSave({
        date: defaultDate,
        sleep_at: sleepAt,
        wake_at: wakeAt,
        quality: currentQuality,
      });
      closeModal();
    };
  });
}

// 8. Manage Habits Modal
export function showManageHabitsModal({ habits, onAdd, onToggleActive }) {
  const items = habits.map((h) => `
    <div class="template-item ${!h.active ? 'is-inactive' : ''}" data-id="${h.id}">
      <div>
        <div style="font-weight: 600; font-size: 0.9rem;">${escapeHTML(h.name)}</div>
        <div style="font-size: 0.75rem; color: var(--text-secondary); margin-top: 2px;">
          ${h.active ? 'Active habit' : 'Paused (logs preserved)'}
        </div>
      </div>
      <div>
        <button class="action-btn" data-action="toggle" data-id="${h.id}" style="padding: 4px 10px; font-size: 0.75rem;">
          ${h.active ? 'Pause' : 'Activate'}
        </button>
      </div>
    </div>
  `).join('');

  const activeCount = habits.filter((h) => h.active).length;

  const html = `
    <div class="modal-header">
      <h3 class="modal-title">Daily Habits (${activeCount}/5 Active)</h3>
      <button class="btn-icon" id="modal-close-btn">&times;</button>
    </div>

    ${activeCount < 5 ? `
    <form id="add-habit-form" style="display: flex; gap: 8px; margin-bottom: 16px;">
      <input type="text" id="habit-name-input" class="form-input" placeholder="e.g. Read 10 pages, Meditate" required autofocus>
      <button type="submit" class="btn-primary" style="white-space: nowrap; padding: 0 14px;">+ Add</button>
    </form>
    ` : `
    <div class="warning-box" style="margin-bottom: 16px; font-size: 0.8rem;">
      ⚠️ Maximum 5 active habits reached. Pause an existing habit to add a new one.
    </div>
    `}

    <div style="max-height: 50vh; overflow-y: auto; margin-bottom: 14px;">
      ${items || '<div class="empty-desc">No habits created yet. Build daily consistency!</div>'}
    </div>

    <button type="button" class="action-btn" id="modal-cancel-btn" style="width: 100%; justify-content: center;">Done</button>
  `;

  openModal(html, (content) => {
    content.querySelector('#modal-close-btn').onclick = closeModal;
    content.querySelector('#modal-cancel-btn').onclick = closeModal;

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
        const id = parseInt(btn.dataset.id, 10);
        const habit = habits.find((x) => x.id === id);
        closeModal();
        onToggleActive(habit);
      };
    });
  });
}

// 9. Day Close Review Modal
export function showCloseDayModal({ date, unresolvedBlocks, existingReview, onResolveBlock, onSubmit }) {
  let defaultRating = existingReview ? existingReview.rating : 4;
  let defaultWins = existingReview ? existingReview.wins : '';
  let defaultMisses = existingReview ? existingReview.misses : '';

  const starsHtml = [1, 2, 3, 4, 5].map((val) => `
    <span class="star-item ${val <= defaultRating ? 'active' : ''}" data-val="${val}">★</span>
  `).join('');

  let leftoverWarning = '';
  if (unresolvedBlocks && unresolvedBlocks.length > 0) {
    const listHtml = unresolvedBlocks.map((b) => `
      <div style="display: flex; justify-content: space-between; align-items: center; padding: 6px 0; border-bottom: 1px solid rgba(239, 68, 68, 0.2);">
        <span style="font-size: 0.85rem; font-weight: 600;">${escapeHTML(b.title)}</span>
        <div style="display: flex; gap: 4px;">
          <button class="action-btn" data-action="done" data-id="${b.id}" style="padding: 2px 6px; font-size: 0.7rem;">✓ Done</button>
          <button class="action-btn" data-action="skip" data-id="${b.id}" style="padding: 2px 6px; font-size: 0.7rem;">✗ Skip</button>
        </div>
      </div>
    `).join('');

    leftoverWarning = `
      <div class="warning-box" style="margin-bottom: 16px; border-color: #ef4444; background: rgba(239, 68, 68, 0.1);">
        <strong style="color: #f87171;">⚠️ ${unresolvedBlocks.length} Leftover Block(s)</strong>
        <div style="font-size: 0.78rem; margin: 4px 0 8px 0; opacity: 0.9;">
          You can resolve them now or proceed with day close (they will remain as red debt and receive 0 credit).
        </div>
        <div>${listHtml}</div>
      </div>
    `;
  }

  const html = `
    <div class="modal-header">
      <h3 class="modal-title">🌙 Close Day — ${date}</h3>
      <button class="btn-icon" id="modal-close-btn">&times;</button>
    </div>

    ${leftoverWarning}

    <form id="close-day-form">
      <div class="form-group">
        <label class="form-label">Day Rating (1 - 5 Stars)</label>
        <div class="star-rating" id="review-stars">
          ${starsHtml}
        </div>
        <input type="hidden" id="review-rating-val" value="${defaultRating}">
      </div>

      <div class="form-group">
        <label class="form-label" for="review-wins">What went well today? (Wins)</label>
        <textarea id="review-wins" class="form-textarea" rows="2" placeholder="e.g. Completed 3 DP problems, stayed focused">${defaultWins}</textarea>
      </div>

      <div class="form-group">
        <label class="form-label" for="review-misses">What didn't go well / Lessons? (Misses)</label>
        <textarea id="review-misses" class="form-textarea" rows="2" placeholder="e.g. Scrolled phone after lunch, started late">${defaultMisses}</textarea>
      </div>

      <div style="display: flex; gap: 10px; margin-top: 20px;">
        <button type="button" class="action-btn" id="modal-cancel-btn" style="flex: 1;">Cancel</button>
        <button type="submit" class="btn-primary" style="flex: 2; justify-content: center; background: #6366f1;">
          ✓ Submit Day Close
        </button>
      </div>
    </form>
  `;

  openModal(html, (content) => {
    content.querySelector('#modal-close-btn').onclick = closeModal;
    content.querySelector('#modal-cancel-btn').onclick = closeModal;

    let currentRating = defaultRating;
    const starContainer = content.querySelector('#review-stars');
    const ratingInput = content.querySelector('#review-rating-val');

    starContainer.querySelectorAll('.star-item').forEach((star) => {
      star.onclick = () => {
        currentRating = parseInt(star.dataset.val, 10);
        ratingInput.value = currentRating;
        starContainer.querySelectorAll('.star-item').forEach((s) => {
          const val = parseInt(s.dataset.val, 10);
          if (val <= currentRating) s.classList.add('active');
          else s.classList.remove('active');
        });
      };
    });

    content.querySelectorAll('[data-action]').forEach((btn) => {
      btn.onclick = () => {
        const id = parseInt(btn.dataset.id, 10);
        const action = btn.dataset.action;
        const block = unresolvedBlocks.find((x) => x.id === id);
        closeModal();
        if (onResolveBlock) onResolveBlock(block, action);
      };
    });

    content.querySelector('#close-day-form').onsubmit = (e) => {
      e.preventDefault();
      const wins = content.querySelector('#review-wins').value.trim();
      const misses = content.querySelector('#review-misses').value.trim();

      onSubmit({
        date,
        rating: currentRating,
        wins,
        misses,
      });
      closeModal();
    };
  });
}
