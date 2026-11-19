// Modal Dialog and Bottom-Sheet Controller

import { kolkataTimeToUTC, formatTimeKolkata, getDurationMinutes } from '../timezone.js';
import { showToast } from './toast.js';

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
export function showCreateBlockModal({ categories, defaultDate, onSubmit }) {
  const categoryChips = categories.map((cat, idx) => `
    <input type="radio" id="cat-${cat.id}" name="category_id" value="${cat.id}" class="chip-radio" ${idx === 0 ? 'checked' : ''}>
    <label for="cat-${cat.id}" class="chip-label">
      <span class="cat-dot" style="background-color: ${cat.color}"></span>
      ${cat.name}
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
          <input type="time" id="block-start" class="form-input" value="09:00" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="block-end">End Time (IST)</label>
          <input type="time" id="block-end" class="form-input" value="10:30" required>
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
      const endAt = kolkataTimeToUTC(defaultDate, endTime);

      if (new Date(endAt) <= new Date(startAt)) {
        showToast('End time must be after start time', 'error');
        return;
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
      Accountability requires honesty: Why did <strong>${block.title}</strong> not happen?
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

// 3. Move Block Modal (Enforces Move Limits)
export function showMoveModal({ block, defaultDate, onMove, onDrop }) {
  const moveCount = block.move_count || 0;
  const isAtLimit = moveCount >= 2;

  let contentHTML = '';

  if (isAtLimit) {
    // 3rd attempt: Forced drop or shrink
    contentHTML = `
      <div class="modal-header">
        <h3 class="modal-title">Move Limit Reached</h3>
        <button class="btn-icon" id="modal-close-btn">&times;</button>
      </div>
      <div class="error-box">
        ⛔ <strong>Hard Rule:</strong> This block has already been moved <strong>${moveCount} times</strong>. Moving it again fosters false planning.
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

    contentHTML = `
      <div class="modal-header">
        <h3 class="modal-title">Reschedule Block</h3>
        <button class="btn-icon" id="modal-close-btn">&times;</button>
      </div>
      <div style="font-size: 0.82rem; color: var(--text-secondary); margin-bottom: 14px;">
        Rescheduling <strong>${block.title}</strong> (Move ${moveCount + 1} of 2 permitted).
      </div>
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
        const newEndAt = kolkataTimeToUTC(dateVal, endVal);

        if (new Date(newEndAt) <= new Date(newStartAt)) {
          showToast('End time must be after start time', 'error');
          return;
        }

        onMove(newStartAt, newEndAt);
        closeModal();
      };
    }
  });
}

// 4. Unresolved Past Blocks (Debt) Drawer
export function showDebtDrawer({ debtBlocks, onResolve }) {
  const items = debtBlocks.map((b) => `
    <div class="debt-item" data-id="${b.id}">
      <div class="debt-item-header">
        <span class="cat-pill">
          <span class="cat-dot" style="background-color: ${b.category_color || '#6366f1'}"></span>
          ${b.category_name || 'General'}
        </span>
        <span class="debt-item-time">Overdue (${formatTimeKolkata(b.start_at)} – ${formatTimeKolkata(b.end_at)})</span>
      </div>
      <div class="block-title" style="font-size: 0.95rem;">${b.title}</div>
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
