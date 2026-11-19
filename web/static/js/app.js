// Main Application Controller (Vanilla JS ES Module)

import { api } from './api.js';
import {
  getTodayDateString,
  formatDateFriendly,
  formatTimeRange,
  formatDuration,
  formatTimeKolkata,
  isBlockActiveNow,
  getCurrentISTClock,
  addDays,
  getMondayOfWeek,
} from './timezone.js';
import { showToast } from './components/toast.js';
import {
  showCreateBlockModal,
  showSkipReasonModal,
  showMoveModal,
  showDebtDrawer,
  showManageTemplatesModal,
  showCreateTemplateModal,
} from './components/modal.js';

// Application State
const state = {
  currentView: 'today', // 'today' | 'week' | 'upcoming'
  currentDate: getTodayDateString(),
  weekStartDate: getMondayOfWeek(getTodayDateString()),
  categories: [],
  blocks: [],
  weekData: null,
  upcomingData: null,
  templates: [],
  settings: {},
  debtCount: 0,
  debtBlocks: [],
  authenticated: false,
};

// DOM Elements
const elements = {
  headerDate: document.getElementById('header-date'),
  headerClock: document.getElementById('header-clock'),
  debtBadge: document.getElementById('debt-badge'),
  debtCount: document.getElementById('debt-count'),
  logoutBtn: document.getElementById('logout-btn'),
  loginView: document.getElementById('login-view'),
  mainView: document.getElementById('main-view'),
  loginForm: document.getElementById('login-form'),
  loginError: document.getElementById('login-error'),

  // Views
  todayView: document.getElementById('today-view'),
  weekView: document.getElementById('week-view'),
  upcomingView: document.getElementById('upcoming-view'),

  // Today View Controls
  timelineContainer: document.getElementById('timeline-container'),
  emptyState: document.getElementById('empty-state'),
  addBlockBtn: document.getElementById('add-block-btn'),

  // Week View Controls
  weekGridContainer: document.getElementById('week-grid-container'),
  weekRangeLabel: document.getElementById('week-range-label'),
  weekPrevBtn: document.getElementById('week-prev-btn'),
  weekNextBtn: document.getElementById('week-next-btn'),
  weekTodayBtn: document.getElementById('week-today-btn'),
  weekTemplatesBtn: document.getElementById('week-templates-btn'),
  weekAddBlockBtn: document.getElementById('week-add-block-btn'),

  // Upcoming View Controls
  upcomingContainer: document.getElementById('upcoming-agenda-container'),
  upcomingDebtBanner: document.getElementById('upcoming-debt-banner'),
  upcomingAddBlockBtn: document.getElementById('upcoming-add-block-btn'),

  // Navigation
  navItems: document.querySelectorAll('.bottom-nav .nav-item'),
};

// Application Initialization
async function init() {
  updateClock();
  setInterval(updateClock, 30000); // 30s update

  window.addEventListener('cadence:unauthorized', () => {
    showLoginView();
  });

  setupEventListeners();

  try {
    await api.checkAuth();
    state.authenticated = true;
    showMainView();
    await loadInitialData();
  } catch (err) {
    showLoginView();
  }
}

function updateClock() {
  if (elements.headerClock) {
    elements.headerClock.textContent = getCurrentISTClock();
  }
  if (elements.headerDate) {
    elements.headerDate.textContent = formatDateFriendly(state.currentDate);
  }
}

function showLoginView() {
  state.authenticated = false;
  if (elements.loginView) elements.loginView.style.display = 'flex';
  if (elements.mainView) elements.mainView.style.display = 'none';
  if (elements.debtBadge) elements.debtBadge.style.display = 'none';
  if (elements.logoutBtn) elements.logoutBtn.style.display = 'none';
}

function showMainView() {
  state.authenticated = true;
  if (elements.loginView) elements.loginView.style.display = 'none';
  if (elements.mainView) elements.mainView.style.display = 'block';
  if (elements.debtBadge) elements.debtBadge.style.display = state.debtCount > 0 ? 'inline-flex' : 'none';
  if (elements.logoutBtn) elements.logoutBtn.style.display = 'inline-flex';
}

function switchView(viewName) {
  state.currentView = viewName;

  // Toggle active view container
  if (elements.todayView) elements.todayView.style.display = viewName === 'today' ? 'block' : 'none';
  if (elements.weekView) elements.weekView.style.display = viewName === 'week' ? 'block' : 'none';
  if (elements.upcomingView) elements.upcomingView.style.display = viewName === 'upcoming' ? 'block' : 'none';

  // Toggle active class on bottom nav
  elements.navItems.forEach((item) => {
    if (item.dataset.page === viewName) {
      item.classList.add('active');
    } else {
      item.classList.remove('active');
    }
  });

  // Fetch or render view data
  if (viewName === 'today') {
    refreshTimeline();
  } else if (viewName === 'week') {
    refreshWeekView();
  } else if (viewName === 'upcoming') {
    refreshUpcomingView();
  }
}

function setupEventListeners() {
  // Login form submission
  if (elements.loginForm) {
    elements.loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const password = document.getElementById('login-password').value;
      elements.loginError.style.display = 'none';

      try {
        await api.login(password);
        showToast('Welcome to Cadence', 'success');
        showMainView();
        await loadInitialData();
      } catch (err) {
        elements.loginError.textContent = err.message;
        elements.loginError.style.display = 'block';
      }
    });
  }

  // Logout button
  if (elements.logoutBtn) {
    elements.logoutBtn.addEventListener('click', async () => {
      try {
        await api.logout();
        showToast('Logged out');
        showLoginView();
      } catch (err) {
        showToast('Failed to logout', 'error');
      }
    });
  }

  // Add block buttons
  if (elements.addBlockBtn) {
    elements.addBlockBtn.addEventListener('click', () => promptCreateBlock(state.currentDate));
  }
  if (elements.weekAddBlockBtn) {
    elements.weekAddBlockBtn.addEventListener('click', () => promptCreateBlock(state.weekStartDate));
  }
  if (elements.upcomingAddBlockBtn) {
    elements.upcomingAddBlockBtn.addEventListener('click', () => promptCreateBlock(state.currentDate));
  }

  // Week navigation
  if (elements.weekPrevBtn) {
    elements.weekPrevBtn.addEventListener('click', () => {
      state.weekStartDate = addDays(state.weekStartDate, -7);
      refreshWeekView();
    });
  }
  if (elements.weekNextBtn) {
    elements.weekNextBtn.addEventListener('click', () => {
      state.weekStartDate = addDays(state.weekStartDate, 7);
      refreshWeekView();
    });
  }
  if (elements.weekTodayBtn) {
    elements.weekTodayBtn.addEventListener('click', () => {
      state.weekStartDate = getMondayOfWeek(state.currentDate);
      refreshWeekView();
    });
  }

  // Week templates button
  if (elements.weekTemplatesBtn) {
    elements.weekTemplatesBtn.addEventListener('click', () => {
      openTemplatesModal();
    });
  }

  // Debt badge click -> open debt review drawer
  if (elements.debtBadge) {
    elements.debtBadge.addEventListener('click', () => {
      showDebtDrawer({
        debtBlocks: state.debtBlocks,
        onResolve: async (block, action) => {
          if (action === 'skip') {
            showSkipReasonModal({
              block,
              onConfirm: async (reason) => {
                await api.updateStatus(block.id, 'skipped', reason);
                showToast(`Resolved: ${block.title}`, 'success');
                await refreshAllViews();
              },
            });
          } else {
            await api.updateStatus(block.id, action);
            showToast(`Marked ${action}: ${block.title}`, 'success');
            await refreshAllViews();
          }
        },
      });
    });
  }

  // Bottom navigation clicks
  elements.navItems.forEach((item) => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      const page = item.dataset.page;
      if (['today', 'week', 'upcoming'].includes(page)) {
        switchView(page);
      } else {
        showToast(`${item.querySelector('span:last-child').textContent} view is coming in Phase 4!`, 'info');
      }
    });
  });
}

function promptCreateBlock(defaultDate) {
  showCreateBlockModal({
    categories: state.categories,
    defaultDate: defaultDate || state.currentDate,
    onSubmit: async (blockData) => {
      try {
        await api.createBlock(blockData);
        showToast('Block planned', 'success');
        await refreshAllViews();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },
  });
}

async function loadInitialData() {
  try {
    const [cats, setts] = await Promise.all([
      api.getCategories(),
      api.getSettings().catch(() => ({})),
      refreshDebt(),
      refreshTimeline(),
    ]);
    state.categories = cats || [];
    state.settings = setts || {};
  } catch (err) {
    console.error('Failed to load initial data:', err);
  }
}

async function refreshAllViews() {
  await refreshDebt();
  if (state.currentView === 'today') {
    await refreshTimeline();
  } else if (state.currentView === 'week') {
    await refreshWeekView();
  } else if (state.currentView === 'upcoming') {
    await refreshUpcomingView();
  }
}

async function refreshDebt() {
  try {
    const debtData = await api.getDebt();
    state.debtCount = debtData.count || 0;
    state.debtBlocks = debtData.blocks || [];

    if (elements.debtCount) {
      elements.debtCount.textContent = state.debtCount;
    }

    if (state.debtCount > 0) {
      elements.debtBadge.style.display = 'inline-flex';
    } else {
      elements.debtBadge.style.display = 'none';
    }
  } catch (err) {
    console.warn('Debt check failed:', err);
  }
}

// ==========================================
// 1. TODAY TIMELINE VIEW
// ==========================================

async function refreshTimeline() {
  try {
    const blocks = await api.getBlocksForDate(state.currentDate);
    state.blocks = blocks || [];
    renderTimeline();
  } catch (err) {
    showToast('Failed to load timeline', 'error');
  }
}

function renderTimeline() {
  if (!elements.timelineContainer) return;
  elements.timelineContainer.innerHTML = '';

  if (state.blocks.length === 0) {
    if (elements.emptyState) elements.emptyState.style.display = 'block';
    return;
  }

  if (elements.emptyState) elements.emptyState.style.display = 'none';

  // Identify next upcoming block
  const now = Date.now();
  let nextBlockId = null;
  for (const b of state.blocks) {
    const startTime = new Date(b.start_at).getTime();
    if (startTime > now && b.status === 'planned') {
      nextBlockId = b.id;
      break;
    }
  }

  state.blocks.forEach((block) => {
    const card = createBlockCard(block, nextBlockId);
    elements.timelineContainer.appendChild(card);
  });
}

function createBlockCard(block, nextBlockId) {
  const card = document.createElement('div');
  const isCurrent = isBlockActiveNow(block.start_at, block.end_at);
  const isNext = block.id === nextBlockId && !isCurrent;

  card.className = `block-card ${isCurrent ? 'is-current' : ''} is-${block.status}`;
  card.style.setProperty('--block-cat-color', block.category_color || '#6366f1');

  const timeRange = formatTimeRange(block.start_at, block.end_at);
  const duration = formatDuration(block.start_at, block.end_at);

  let activeIndicator = '';
  if (isCurrent) {
    activeIndicator = '<span class="tag-active-indicator">CURRENT NOW</span>';
  } else if (isNext) {
    activeIndicator = '<span class="tag-active-indicator" style="background-color: #3b82f6;">NEXT UP</span>';
  }

  let movePill = '';
  if (block.move_count > 0) {
    const isMax = block.move_count >= 2;
    movePill = `<span class="move-pill ${isMax ? 'warning' : ''}">Moved ${block.move_count}/2</span>`;
  }

  let skipPill = '';
  if (block.status === 'skipped' && block.skip_reason) {
    skipPill = `<span class="skip-pill">Skip: ${block.skip_reason}</span>`;
  }

  let warningBox = '';
  if (block.warnings && block.warnings.length > 0) {
    warningBox = block.warnings.map((w) => `<div class="block-warning">⚠️ ${w}</div>`).join('');
  }

  card.innerHTML = `
    <div class="block-header">
      <div class="block-time">
        ${timeRange}
        <span class="duration-pill">${duration}</span>
      </div>
      <div class="block-tags">
        ${activeIndicator}
        <span class="tag-status ${block.status}">${block.status}</span>
      </div>
    </div>

    <div class="block-title">${escapeHTML(block.title)}</div>

    <div class="block-meta">
      <span class="cat-pill">
        <span class="cat-dot" style="background-color: ${block.category_color || '#6366f1'}"></span>
        ${escapeHTML(block.category_name || 'General')}
      </span>
      ${movePill}
      ${skipPill}
    </div>

    ${warningBox}

    ${block.note ? `<div style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 10px;">${escapeHTML(block.note)}</div>` : ''}

    <div class="block-actions">
      <button class="action-btn btn-done ${block.status === 'done' ? 'active' : ''}" data-action="done">
        ✓ Done
      </button>
      <button class="action-btn btn-partial ${block.status === 'partial' ? 'active' : ''}" data-action="partial">
        ½ Partial
      </button>
      <button class="action-btn btn-skip ${block.status === 'skipped' ? 'active' : ''}" data-action="skip">
        ✗ Skip
      </button>
      <button class="action-btn btn-move" data-action="move">
        ➜ Move
      </button>
      <button class="btn-icon" data-action="delete" title="Delete block" style="color: var(--text-muted); padding: 4px 6px;">
        🗑
      </button>
    </div>
  `;

  card.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleBlockAction(block, btn.dataset.action);
    });
  });

  return card;
}

async function handleBlockAction(block, action) {
  try {
    switch (action) {
      case 'done':
        await api.updateStatus(block.id, 'done');
        showToast('Marked as done!', 'success');
        break;

      case 'partial':
        await api.updateStatus(block.id, 'partial');
        showToast('Marked as partial', 'info');
        break;

      case 'skip':
        showSkipReasonModal({
          block,
          onConfirm: async (reason) => {
            await api.updateStatus(block.id, 'skipped', reason);
            showToast('Marked as skipped', 'info');
            await refreshAllViews();
          },
        });
        return;

      case 'move':
        showMoveModal({
          block,
          defaultDate: state.currentDate,
          onMove: async (newStart, newEnd) => {
            try {
              await api.moveBlock(block.id, newStart, newEnd);
              showToast('Block rescheduled', 'success');
              await refreshAllViews();
            } catch (err) {
              showToast(err.message, 'error');
            }
          },
          onDrop: async () => {
            showSkipReasonModal({
              block,
              onConfirm: async (reason) => {
                await api.updateStatus(block.id, 'skipped', reason);
                showToast('Block dropped and marked skipped', 'info');
                await refreshAllViews();
              },
            });
          },
        });
        return;

      case 'delete':
        if (confirm(`Delete "${block.title}"?`)) {
          await api.deleteBlock(block.id);
          showToast('Block deleted');
        } else {
          return;
        }
        break;
    }

    await refreshAllViews();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ==========================================
// 2. WEEK PLANNING VIEW
// ==========================================

async function refreshWeekView() {
  try {
    const data = await api.getWeekBlocks(state.weekStartDate);
    state.weekData = data;
    renderWeekView();
  } catch (err) {
    showToast('Failed to load week view: ' + err.message, 'error');
  }
}

function renderWeekView() {
  if (!elements.weekGridContainer || !state.weekData) return;

  const { week_start, days } = state.weekData;
  const weekEndDate = addDays(week_start, 6);

  if (elements.weekRangeLabel) {
    elements.weekRangeLabel.textContent = `${formatDateFriendly(week_start)} – ${formatDateFriendly(weekEndDate)}`;
  }

  elements.weekGridContainer.innerHTML = '';

  days.forEach((day) => {
    const isToday = day.date === state.currentDate;
    const col = document.createElement('div');
    col.className = `day-column ${isToday ? 'is-today' : ''}`;

    // Workload summary pills & warnings
    const focusHours = (day.focus_hours || 0).toFixed(1);
    const bufferPct = (day.buffer_percentage || 0).toFixed(0);
    const overlapIds = new Set(day.overlapping_block_ids || []);
    const dayName = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      weekday: 'short',
    }).format(new Date(day.date + 'T12:00:00+05:30'));

    let workloadBadges = `
      <div class="day-workload">
        <span class="workload-pill ${day.has_focus_warning ? 'warning' : ''}" title="${day.has_focus_warning ? 'Over 6 hours focused load!' : 'Total focused hours'}">
          ${day.has_focus_warning ? '⚠️ ' : ''}🎯 ${focusHours}h focus
        </span>
        <span class="workload-pill ${day.has_buffer_warning ? 'warning' : ''}" title="${day.has_buffer_warning ? 'Buffer under 20%!' : 'Buffer ratio of awake hours'}">
          ${day.has_buffer_warning ? '⚠️ ' : ''}🛡️ ${bufferPct}% buf
        </span>
      </div>
    `;

    // Blocks list for day
    let blocksHtml = '';
    if (day.blocks && day.blocks.length > 0) {
      blocksHtml = day.blocks.map((b) => {
        const isOverlap = overlapIds.has(b.id);
        const timeStr = `${formatTimeKolkata(b.start_at)}–${formatTimeKolkata(b.end_at)}`;
        const durationStr = formatDuration(b.start_at, b.end_at);

        return `
          <div class="week-block-card is-${b.status} ${isOverlap ? 'has-overlap' : ''}"
               data-block-id="${b.id}"
               style="border-left: 3px solid ${b.category_color || '#6366f1'};">
            <div class="week-block-header">
              <span class="week-block-time">${timeStr} (${durationStr})</span>
              <span class="tag-status ${b.status}" style="font-size: 0.62rem; padding: 1px 4px;">${b.status}</span>
            </div>
            <div class="week-block-title">${escapeHTML(b.title)}</div>
            ${isOverlap ? '<div style="font-size: 0.65rem; color: #f87171; margin-top: 2px;">⚠️ Overlaps with another block</div>' : ''}
            ${b.move_count > 0 ? `<div style="font-size: 0.65rem; color: var(--text-muted); margin-top: 2px;">Moved ${b.move_count}/2</div>` : ''}
            <div class="week-block-actions" style="margin-top: 6px; display: flex; gap: 4px;">
              <button class="action-btn" data-action="quick-done" data-id="${b.id}" style="padding: 2px 6px; font-size: 0.68rem;">✓</button>
              <button class="action-btn" data-action="quick-move" data-id="${b.id}" style="padding: 2px 6px; font-size: 0.68rem;">➜ Move</button>
            </div>
          </div>
        `;
      }).join('');
    } else {
      blocksHtml = `<div class="empty-desc" style="padding: 12px 6px; font-size: 0.75rem;">No blocks</div>`;
    }

    col.innerHTML = `
      <div class="day-column-header">
        <div class="day-title">
          <span>${dayName}</span>
          <span style="font-size: 0.75rem; color: var(--text-secondary);">${formatDateFriendly(day.date)}</span>
        </div>
        ${isToday ? '<span class="today-badge">TODAY</span>' : ''}
      </div>
      ${workloadBadges}
      <div class="day-blocks-list" style="margin-top: 8px;">
        ${blocksHtml}
      </div>
      <button class="action-btn btn-add-day-block" data-date="${day.date}" style="margin-top: 8px; width: 100%; font-size: 0.72rem; padding: 4px 0; justify-content: center;">
        + Add Block
      </button>
    `;

    // Attach actions within the day column
    col.querySelector('.btn-add-day-block').onclick = () => promptCreateBlock(day.date);

    col.querySelectorAll('[data-action="quick-done"]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const id = parseInt(btn.dataset.id, 10);
        await api.updateStatus(id, 'done');
        showToast('Marked as done', 'success');
        await refreshAllViews();
      };
    });

    col.querySelectorAll('[data-action="quick-move"]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const id = parseInt(btn.dataset.id, 10);
        const block = (day.blocks || []).find((x) => x.id === id);
        if (block) {
          handleBlockAction(block, 'move');
        }
      };
    });

    elements.weekGridContainer.appendChild(col);
  });
}

// ==========================================
// 3. UPCOMING 14-DAY AGENDA VIEW
// ==========================================

async function refreshUpcomingView() {
  try {
    const data = await api.getUpcomingBlocks(14);
    state.upcomingData = data;
    renderUpcomingView();
  } catch (err) {
    showToast('Failed to load upcoming agenda: ' + err.message, 'error');
  }
}

function renderUpcomingView() {
  if (!elements.upcomingContainer || !state.upcomingData) return;

  // Render debt banner if overdue items exist
  if (state.debtCount > 0) {
    elements.upcomingDebtBanner.style.display = 'block';
    elements.upcomingDebtBanner.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center;">
        <div>
          <strong>⚠️ ${state.debtCount} Unresolved Past Block(s)</strong>
          <div style="font-size: 0.78rem; opacity: 0.9;">Past blocks must be resolved before day close.</div>
        </div>
        <button class="btn-primary" id="btn-resolve-debt-upcoming" style="padding: 4px 10px; font-size: 0.75rem; background: #ef4444;">
          Resolve Now
        </button>
      </div>
    `;
    elements.upcomingDebtBanner.querySelector('#btn-resolve-debt-upcoming').onclick = () => {
      elements.debtBadge.click();
    };
  } else {
    elements.upcomingDebtBanner.style.display = 'none';
  }

  elements.upcomingContainer.innerHTML = '';
  const { days } = state.upcomingData;

  days.forEach((day) => {
    const isToday = day.date === state.currentDate;
    const daySection = document.createElement('div');
    daySection.className = 'agenda-day-group';

    const focusHours = (day.focus_hours || 0).toFixed(1);
    const totalHours = (day.total_scheduled_hours || 0).toFixed(1);
    const dayName = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      weekday: 'short',
    }).format(new Date(day.date + 'T12:00:00+05:30'));

    let blocksList = '';
    if (day.blocks && day.blocks.length > 0) {
      blocksList = day.blocks.map((b) => {
        const timeRange = formatTimeRange(b.start_at, b.end_at);
        const duration = formatDuration(b.start_at, b.end_at);

        return `
          <div class="agenda-block-row is-${b.status}">
            <div class="agenda-block-time">
              <span>${timeRange}</span>
              <span class="duration-pill" style="font-size: 0.65rem;">${duration}</span>
            </div>
            <div class="agenda-block-info">
              <div class="agenda-block-title">${escapeHTML(b.title)}</div>
              <div class="agenda-block-meta">
                <span class="cat-pill" style="font-size: 0.7rem;">
                  <span class="cat-dot" style="background-color: ${b.category_color || '#6366f1'}"></span>
                  ${escapeHTML(b.category_name || 'General')}
                </span>
                ${b.move_count > 0 ? `<span class="move-pill" style="font-size: 0.65rem;">Moved ${b.move_count}/2</span>` : ''}
              </div>
            </div>
            <div class="agenda-block-actions">
              <button class="action-btn" data-action="quick-move" data-id="${b.id}" style="padding: 3px 8px; font-size: 0.7rem;">
                ➜ Move
              </button>
            </div>
          </div>
        `;
      }).join('');
    } else {
      blocksList = `<div class="empty-desc" style="padding: 8px 0; font-size: 0.8rem;">No blocks planned</div>`;
    }

    daySection.innerHTML = `
      <div class="agenda-day-header">
        <div style="display: flex; align-items: baseline; gap: 8px;">
          <strong style="font-size: 0.95rem;">${dayName}</strong>
          <span style="font-size: 0.8rem; color: var(--text-secondary);">${formatDateFriendly(day.date)}</span>
          ${isToday ? '<span class="today-badge">TODAY</span>' : ''}
        </div>
        <div style="display: flex; align-items: center; gap: 8px;">
          <span style="font-size: 0.75rem; color: var(--text-muted);">
            🎯 ${focusHours}h focus • ${totalHours}h total
          </span>
          <button class="action-btn btn-add-agenda-block" data-date="${day.date}" style="padding: 2px 6px; font-size: 0.7rem;">
            + Plan
          </button>
        </div>
      </div>
      <div class="agenda-blocks-container" style="margin-top: 8px;">
        ${blocksList}
      </div>
    `;

    daySection.querySelector('.btn-add-agenda-block').onclick = () => promptCreateBlock(day.date);

    daySection.querySelectorAll('[data-action="quick-move"]').forEach((btn) => {
      btn.onclick = () => {
        const id = parseInt(btn.dataset.id, 10);
        const block = (day.blocks || []).find((x) => x.id === id);
        if (block) {
          handleBlockAction(block, 'move');
        }
      };
    });

    elements.upcomingContainer.appendChild(daySection);
  });
}

// ==========================================
// 4. TEMPLATE MANAGEMENT MODALS
// ==========================================

async function openTemplatesModal() {
  try {
    const tmpls = await api.getTemplates();
    state.templates = tmpls || [];

    showManageTemplatesModal({
      templates: state.templates,
      categories: state.categories,
      onAdd: () => {
        showCreateTemplateModal({
          categories: state.categories,
          onSubmit: async (tmplData) => {
            try {
              await api.createTemplate(tmplData);
              showToast('Template created', 'success');
              openTemplatesModal(); // Reopen updated list
            } catch (err) {
              showToast(err.message, 'error');
            }
          },
        });
      },
      onToggle: async (tmpl) => {
        try {
          await api.updateTemplate(tmpl.id, {
            ...tmpl,
            active: !tmpl.active,
          });
          showToast(`Template ${!tmpl.active ? 'activated' : 'paused'}`);
          openTemplatesModal();
        } catch (err) {
          showToast(err.message, 'error');
        }
      },
      onDelete: async (tmpl) => {
        try {
          await api.deleteTemplate(tmpl.id);
          showToast('Template deleted');
          openTemplatesModal();
          await refreshAllViews();
        } catch (err) {
          showToast(err.message, 'error');
        }
      },
      onApply: async () => {
        try {
          const res = await api.applyTemplates(state.weekStartDate);
          showToast(`Templates applied! Created ${res.created_count} blocks.`, 'success');
          await refreshAllViews();
        } catch (err) {
          showToast('Failed to apply templates: ' + err.message, 'error');
        }
      },
    });
  } catch (err) {
    showToast('Failed to load templates: ' + err.message, 'error');
  }
}

function escapeHTML(str) {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Start app on DOMContentLoaded
document.addEventListener('DOMContentLoaded', init);
