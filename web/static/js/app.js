// Main Application Controller (Vanilla JS ES Module)

import { api } from './api.js';
import {
  getTodayDateString,
  formatDateFriendly,
  formatTimeRange,
  formatDuration,
  isBlockActiveNow,
  getCurrentISTClock,
} from './timezone.js';
import { showToast } from './components/toast.js';
import {
  showCreateBlockModal,
  showSkipReasonModal,
  showMoveModal,
  showDebtDrawer,
} from './components/modal.js';

// Application State
const state = {
  currentDate: getTodayDateString(),
  categories: [],
  blocks: [],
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
  timelineContainer: document.getElementById('timeline-container'),
  emptyState: document.getElementById('empty-state'),
  addBlockBtn: document.getElementById('add-block-btn'),
  logoutBtn: document.getElementById('logout-btn'),
  loginView: document.getElementById('login-view'),
  mainView: document.getElementById('main-view'),
  loginForm: document.getElementById('login-form'),
  loginError: document.getElementById('login-error'),
};

// Application Initialization
async function init() {
  updateClock();
  setInterval(updateClock, 30000); // Update clock every 30s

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
  if (elements.debtBadge) elements.debtBadge.style.display = 'inline-flex';
  if (elements.logoutBtn) elements.logoutBtn.style.display = 'inline-flex';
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

  // Add block button
  if (elements.addBlockBtn) {
    elements.addBlockBtn.addEventListener('click', () => {
      showCreateBlockModal({
        categories: state.categories,
        defaultDate: state.currentDate,
        onSubmit: async (blockData) => {
          try {
            await api.createBlock(blockData);
            showToast('Block planned', 'success');
            await refreshTimeline();
            await refreshDebt();
          } catch (err) {
            showToast(err.message, 'error');
          }
        },
      });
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
                await refreshTimeline();
                await refreshDebt();
              },
            });
          } else {
            await api.updateStatus(block.id, action);
            showToast(`Marked ${action}: ${block.title}`, 'success');
            await refreshTimeline();
            await refreshDebt();
          }
        },
      });
    });
  }

  // Bottom navigation clicks (future phase placeholders)
  document.querySelectorAll('.nav-item').forEach((item) => {
    item.addEventListener('click', (e) => {
      const page = item.dataset.page;
      if (page !== 'today') {
        e.preventDefault();
        showToast(`${item.querySelector('span:last-child').textContent} view is coming in next phase!`, 'info');
      }
    });
  });
}

async function loadInitialData() {
  try {
    const [cats] = await Promise.all([
      api.getCategories(),
      refreshDebt(),
      refreshTimeline(),
    ]);
    state.categories = cats || [];
  } catch (err) {
    console.error('Failed to load initial data:', err);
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

  // Badges & metadata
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

  // Attach action button handlers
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
            await refreshTimeline();
            await refreshDebt();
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
              await refreshTimeline();
              await refreshDebt();
            } catch (err) {
              if (err.code === 'MAX_MOVES_EXCEEDED') {
                showToast(err.message, 'error');
              } else {
                showToast(err.message, 'error');
              }
            }
          },
          onDrop: async () => {
            showSkipReasonModal({
              block,
              onConfirm: async (reason) => {
                await api.updateStatus(block.id, 'skipped', reason);
                showToast('Block dropped and marked skipped', 'info');
                await refreshTimeline();
                await refreshDebt();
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

    await refreshTimeline();
    await refreshDebt();
  } catch (err) {
    showToast(err.message, 'error');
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
