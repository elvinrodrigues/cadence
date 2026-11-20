// Main Application Controller (Vanilla JS ES Module)

import { api } from './api.js';
import { escapeHTML } from './html.js';
import {
  getTodayDateString,
  formatDateFriendly,
  formatTimeRange,
  formatDuration,
  formatTimeKolkata,
  getCurrentISTClock,
  addDays,
  getMondayOfWeek,
} from './timezone.js';
import { showToast } from './components/toast.js';
import { icon } from './icons.js';
import {
  minutesIntoDay,
  nowMinutesIntoDay,
  minutesToHHMM,
  formatHours,
  formatSpan,
  awakeWindow,
  blockState,
  blockMinutes,
  focusSummary,
  freeGaps,
  ceilTo,
  assignLanes,
} from './today-layout.js';
import {
  showCreateBlockModal,
  showSkipReasonModal,
  showMoveModal,
  showDebtDrawer,
  showManageTemplatesModal,
  showCreateTemplateModal,
  showSleepLogModal,
  showManageHabitsModal,
  showCloseDayModal,
} from './components/modal.js';

// Application State
const state = {
  currentView: 'today', // 'today' | 'week' | 'upcoming'
  currentDate: getTodayDateString(), // the real date in IST
  viewDate: getTodayDateString(), // the day shown on the Today screen
  weekStartDate: getMondayOfWeek(getTodayDateString()),
  categories: [],
  blocks: [],
  habits: [],
  sleepSummary: null,
  todayReview: null,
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
  todayTitle: document.getElementById('today-title'),
  dayPrevBtn: document.getElementById('day-prev-btn'),
  dayNextBtn: document.getElementById('day-next-btn'),
  dayTodayBtn: document.getElementById('day-today-btn'),
  dayPickerInput: document.getElementById('day-picker-input'),
  summaryContainer: document.getElementById('summary-container'),
  habitsWidgetContainer: document.getElementById('habits-widget-container'),
  timelineContainer: document.getElementById('timeline-container'),
  debtContainer: document.getElementById('debt-container'),
  addBlockBtn: document.getElementById('add-block-btn'),
  dayCloseContainer: document.getElementById('day-close-container'),

  // Week View Controls
  weekGridContainer: document.getElementById('week-grid-container'),
  weekRangeLabel: document.getElementById('week-range-label'),
  weekSummary: document.getElementById('week-summary'),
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
  navItems: document.querySelectorAll('.app-nav .nav-item'),
};

// Application Initialization
async function init() {
  hydrateIcons(document);
  updateClock();
  setInterval(tick, 30000);

  window.addEventListener('cadence:unauthorized', () => {
    showLoginView();
  });

  setupEventListeners();

  try {
    await api.checkAuth();
    state.authenticated = true;
    const initialView = viewFromPath(window.location.pathname);
    const requested = new URLSearchParams(window.location.search).get('date');
    if (initialView === 'today' && /^\d{4}-\d{2}-\d{2}$/.test(requested || '')) {
      state.viewDate = requested;
      updateClock();
    }
    showMainView();
    await loadInitialData();
    if (initialView !== 'today') switchView(initialView);
  } catch (err) {
    showLoginView();
  }
}

function hydrateIcons(root) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    el.innerHTML = icon(el.dataset.icon, 16);
  });
}

function relativeDayLabel(dateStr) {
  if (dateStr === state.currentDate) return '';
  if (dateStr === addDays(state.currentDate, -1)) return 'Yesterday';
  if (dateStr === addDays(state.currentDate, 1)) return 'Tomorrow';
  return dateStr < state.currentDate ? 'Past day' : 'Planning ahead';
}

function updateClock() {
  const clock = getCurrentISTClock();
  if (elements.headerClock) elements.headerClock.textContent = clock;

  const noon = new Date(`${state.viewDate}T12:00:00+05:30`);
  const weekday = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long' }).format(noon);
  const rel = relativeDayLabel(state.viewDate);
  if (elements.headerDate) {
    elements.headerDate.textContent = rel ? `${rel} · ${weekday}` : `${weekday} · ${clock}`;
    elements.headerDate.classList.toggle('is-other', Boolean(rel));
  }
  if (elements.todayTitle) {
    const sameYear = state.viewDate.slice(0, 4) === state.currentDate.slice(0, 4);
    elements.todayTitle.textContent = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }),
    }).format(noon);
  }
  if (elements.dayTodayBtn) elements.dayTodayBtn.style.display = rel ? 'inline-flex' : 'none';
  if (elements.dayPickerInput) elements.dayPickerInput.value = state.viewDate;
}

// Show a different day on the Today screen.
async function goToDay(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return;
  state.viewDate = dateStr;
  openBlockIds.clear();
  updateClock();
  if (state.currentView !== 'today') {
    switchView('today'); // also refreshes the timeline
    return;
  }
  syncDayInURL();
  await refreshTimeline();
}

function syncDayInURL() {
  if (state.currentView !== 'today') return;
  const url = state.viewDate === state.currentDate ? '/' : `/?date=${state.viewDate}`;
  if (window.location.pathname + window.location.search !== url) {
    window.history.replaceState(null, '', url);
  }
}

// Every 30s: keep the clock, now line, progress and day bar current.
function tick() {
  const today = getTodayDateString();
  if (today !== state.currentDate) {
    const wasOnToday = state.viewDate === state.currentDate;
    state.currentDate = today;
    if (wasOnToday) state.viewDate = today;
    if (state.authenticated && state.currentView === 'today') refreshTimeline();
  }
  updateClock();
  if (state.authenticated && state.currentView === 'today') {
    renderSummary();
    renderTimeline();
  }
}

function getDateInKolkata(iso) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(iso));
}

function weekdayShort(iso) {
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(new Date(iso));
}

function showLoginView() {
  state.authenticated = false;
  if (window.location.pathname !== '/login') {
    window.history.replaceState(null, '', '/login');
  }
  if (elements.loginView) elements.loginView.style.display = 'flex';
  if (elements.mainView) elements.mainView.style.display = 'none';
  if (elements.debtBadge) elements.debtBadge.style.display = 'none';
  if (elements.logoutBtn) elements.logoutBtn.style.display = 'none';
}

function showMainView() {
  state.authenticated = true;
  if (window.location.pathname === '/login') {
    window.history.replaceState(null, '', '/');
  }
  if (elements.loginView) elements.loginView.style.display = 'none';
  if (elements.mainView) elements.mainView.style.display = 'block';
  if (elements.debtBadge) elements.debtBadge.style.display = state.debtCount > 0 ? 'inline-flex' : 'none';
  if (elements.logoutBtn) elements.logoutBtn.style.display = 'inline-flex';
}

const VIEW_PATHS = { today: '/', week: '/week', upcoming: '/upcoming' };

function viewFromPath(pathname) {
  if (pathname === '/week') return 'week';
  if (pathname === '/upcoming') return 'upcoming';
  return 'today';
}

function switchView(viewName) {
  state.currentView = viewName;
  if (viewName === 'today') {
    syncDayInURL();
  } else if (window.location.pathname !== VIEW_PATHS[viewName]) {
    window.history.replaceState(null, '', VIEW_PATHS[viewName]);
  }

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
  // Day navigation on the Today screen
  if (elements.dayPrevBtn) elements.dayPrevBtn.addEventListener('click', () => goToDay(addDays(state.viewDate, -1)));
  if (elements.dayNextBtn) elements.dayNextBtn.addEventListener('click', () => goToDay(addDays(state.viewDate, 1)));
  if (elements.dayTodayBtn) elements.dayTodayBtn.addEventListener('click', () => goToDay(state.currentDate));
  if (elements.dayPickerInput) {
    elements.dayPickerInput.addEventListener('change', (e) => goToDay(e.target.value));
  }
  document.addEventListener('keydown', (e) => {
    if (!state.authenticated || state.currentView !== 'today') return;
    if (document.querySelector('.modal-backdrop')) return;
    if (e.target instanceof Element && e.target.closest('input, textarea, select, button, [contenteditable]')) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); goToDay(addDays(state.viewDate, -1)); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); goToDay(addDays(state.viewDate, 1)); }
    else if (e.key === 't' || e.key === 'T') { goToDay(state.currentDate); }
  });

  if (elements.addBlockBtn) {
    elements.addBlockBtn.addEventListener('click', () => promptCreateBlock(state.viewDate));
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
        showToast(`${item.querySelector('.nav-label').textContent} is coming soon`, 'info');
      }
    });
  });
}

function promptCreateBlock(defaultDate, defaultStart, defaultEnd) {
  showCreateBlockModal({
    categories: state.categories,
    defaultDate: defaultDate || state.currentDate,
    defaultStart,
    defaultEnd,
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
    // Settings first: the timeline layout depends on the awake window.
    const [cats, setts] = await Promise.all([
      api.getCategories(),
      api.getSettings().catch(() => ({})),
    ]);
    state.categories = cats || [];
    state.settings = setts || {};
    await Promise.all([refreshDebt(), refreshTimeline()]);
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
    renderDebtCard();
  } catch (err) {
    console.warn('Debt check failed:', err);
  }
}

// ==========================================
// 1. TODAY VIEW
// ==========================================

const desktopQuery = window.matchMedia('(min-width: 900px)');
const openBlockIds = new Set();

async function refreshTimeline() {
  try {
    const [blocks, habits, sleepSummary, review] = await Promise.all([
      api.getBlocksForDate(state.viewDate),
      api.getHabits(state.viewDate).catch(() => []),
      api.getSleepSummary(state.viewDate).catch(() => null),
      api.getDayReview(state.viewDate).catch(() => null),
    ]);

    state.blocks = blocks || [];
    state.habits = habits || [];
    state.sleepSummary = sleepSummary;
    state.todayReview = review;

    renderToday();
  } catch (err) {
    showToast('Failed to load today', 'error');
  }
}

function viewIsFuture() { return state.viewDate > state.currentDate; }
// Day close is accepted for today and the previous 7 days (server rule).
function viewIsClosable() {
  return !viewIsFuture() && state.viewDate >= addDays(state.currentDate, -7);
}

function renderToday() {
  renderSummary();
  renderHabitsWidget();
  renderTimeline();
  renderDebtCard();
  renderDayCloseBar();
}

// ------------------------------------------
// Summary: focus, sleep, habits + day bar
// ------------------------------------------

function renderSummary() {
  if (!elements.summaryContainer) return;

  const { doneMin, plannedMin } = focusSummary(state.blocks);
  const habits = state.habits || [];
  const habitsDone = habits.filter((h) => h.done).length;

  const sleep = state.sleepSummary;
  const log = sleep?.today_log;
  let sleepTile;
  if (viewIsFuture()) {
    sleepTile = `
      <div class="stat">
        <div class="stat-label">Sleep</div>
        <div class="stat-value"><small>—</small></div>
      </div>`;
  } else if (log) {
    const under = log.duration_hours < 6;
    const avg = sleep.average_hours_last_7_days;
    sleepTile = `
      <button class="stat" id="stat-sleep" title="Edit sleep log">
        <div class="stat-label">Sleep</div>
        <div class="stat-value ${under ? 'is-warn' : ''}">${log.duration_hours.toFixed(1)}h</div>
        ${avg ? `<div class="stat-sub">7-day avg ${avg.toFixed(1)}h</div>` : ''}
      </button>`;
  } else {
    sleepTile = `
      <button class="stat" id="stat-sleep">
        <div class="stat-label">Sleep</div>
        <div class="stat-cta">Log sleep</div>
      </button>`;
  }

  elements.summaryContainer.innerHTML = `
    <div class="summary">
      <div class="stats">
        <div class="stat">
          <div class="stat-label">Focus</div>
          <div class="stat-value">${formatHours(doneMin)}<small> / ${formatHours(plannedMin)}h</small></div>
        </div>
        ${sleepTile}
        <div class="stat">
          <div class="stat-label">Habits</div>
          <div class="stat-value">${habitsDone}<small> / ${habits.length}</small></div>
        </div>
      </div>
      ${renderDayBar()}
    </div>
  `;

  const sleepBtn = elements.summaryContainer.querySelector('#stat-sleep');
  if (sleepBtn) sleepBtn.onclick = () => openSleepModal(log || null);
}

function renderDayBar() {
  const { wake, bed } = awakeWindow(state.settings);
  const span = bed - wake;
  const now = Date.now();
  const pct = (m) => Math.min(100, Math.max(0, ((m - wake) / span) * 100));

  const segs = state.blocks.map((b) => {
    const s = pct(minutesIntoDay(state.viewDate, b.start_at));
    const e = pct(minutesIntoDay(state.viewDate, b.end_at));
    if (e <= s) return '';
    return `<span class="daybar-seg s-${blockState(b, now)}" style="left:${s}%;width:${e - s}%"></span>`;
  }).join('');

  const nowMin = nowMinutesIntoDay(state.viewDate, now);
  const nowMark = nowMin >= wake && nowMin <= bed
    ? `<span class="daybar-now" style="left:calc(${pct(nowMin)}% - 1px)"></span>`
    : '';

  return `
    <div class="daybar" role="img" aria-label="Day progress from wake to bedtime">${segs}${nowMark}</div>
    <div class="daybar-legend"><span>${minutesToHHMM(wake)} wake</span><span>${minutesToHHMM(bed)} bed</span></div>
  `;
}

function openSleepModal(existingLog) {
  showSleepLogModal({
    defaultDate: state.viewDate,
    targetBedtime: state.settings?.target_bedtime || '23:00',
    targetWake: state.settings?.target_wake || '07:00',
    existingLog,
    onSave: async (logData) => {
      try {
        await api.logSleep(logData);
        showToast('Sleep logged', 'success');
        state.sleepSummary = await api.getSleepSummary(state.viewDate);
        renderSummary();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },
  });
}

// ------------------------------------------
// Habits
// ------------------------------------------

function renderHabitsWidget() {
  if (!elements.habitsWidgetContainer) return;
  const habits = state.habits || [];

  const chips = habits.length
    ? habits.map((h) => {
        const streak = h.streak > 0 ? `${icon('flame', 12)}${h.streak}d · ` : '';
        return `
          <button class="habit-chip ${h.done ? 'is-done' : ''}" data-id="${h.id}" aria-pressed="${h.done}"
            ${viewIsFuture() ? 'disabled title="Habits can only be marked on or after the day"' : ''}>
            <span class="habit-check">${icon(h.done ? 'circleCheck' : 'circle', 16)}</span>
            <span>${escapeHTML(h.name)}</span>
            <span class="habit-meta">${streak}${Math.round(h.hit_rate ?? 0)}%</span>
          </button>`;
      }).join('')
    : '<div class="habits-empty">No habits yet. Add up to 5 you want to keep daily.</div>';

  elements.habitsWidgetContainer.innerHTML = `
    <div class="habits">
      <div class="habits-head">
        <h2 class="section-title">Habits</h2>
        <button class="btn-icon" id="btn-manage-habits" title="Manage habits" aria-label="Manage habits">${icon('settings', 16)}</button>
      </div>
      <div class="habit-chips">${chips}</div>
    </div>
  `;

  elements.habitsWidgetContainer.querySelector('#btn-manage-habits').onclick = () => openManageHabitsModal();

  elements.habitsWidgetContainer.querySelectorAll('.habit-chip').forEach((chip) => {
    chip.onclick = async () => {
      const id = parseInt(chip.dataset.id, 10);
      const habit = habits.find((h) => h.id === id);
      if (!habit) return;
      const newDone = !habit.done;
      try {
        await api.setHabitDone(id, state.viewDate, newDone);
        state.habits = (await api.getHabits(state.viewDate)) || [];
        renderHabitsWidget();
        renderSummary();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });
}

async function openManageHabitsModal() {
  try {
    const allHabits = await api.getAllHabits();
    const reload = async () => {
      state.habits = (await api.getHabits(state.viewDate)) || [];
      renderHabitsWidget();
      renderSummary();
      openManageHabitsModal();
    };
    showManageHabitsModal({
      habits: allHabits || [],
      onAdd: async (name) => {
        try {
          await api.createHabit(name);
          showToast('Habit added', 'success');
          await reload();
        } catch (err) {
          showToast(err.message, 'error');
        }
      },
      onToggleActive: async (habit) => {
        try {
          if (habit.active) {
            await api.deactivateHabit(habit.id);
            showToast(`Paused "${habit.name}"`);
          } else {
            await api.activateHabit(habit.id);
            showToast(`Activated "${habit.name}"`);
          }
          await reload();
        } catch (err) {
          showToast(err.message, 'error');
        }
      },
    });
  } catch (err) {
    showToast('Failed to load habits: ' + err.message, 'error');
  }
}

// ------------------------------------------
// Debt from earlier days
// ------------------------------------------

function renderDebtCard() {
  if (!elements.debtContainer) return;
  const earlier = (state.debtBlocks || []).filter(
    (b) => getDateInKolkata(b.start_at) < state.viewDate,
  );

  if (earlier.length === 0) {
    elements.debtContainer.innerHTML = '';
    return;
  }

  const shown = earlier.slice(0, 4).map((b) => `
    <li><span>${escapeHTML(b.title)}</span><span>${weekdayShort(b.start_at)}</span></li>
  `).join('');
  const more = earlier.length > 4 ? `<li><span>+${earlier.length - 4} more</span><span></span></li>` : '';

  elements.debtContainer.innerHTML = `
    <div class="side-card is-danger">
      <div class="side-card-title">${icon('alert', 14)} ${earlier.length} unresolved from earlier</div>
      <ul class="debt-list">${shown}${more}</ul>
      <button class="action-btn btn-sm" id="btn-resolve-earlier">Resolve</button>
    </div>
  `;
  elements.debtContainer.querySelector('#btn-resolve-earlier').onclick = () => elements.debtBadge.click();
}

// ------------------------------------------
// Day close
// ------------------------------------------

function renderDayCloseBar() {
  if (!elements.dayCloseContainer) return;

  const review = state.todayReview;
  const leftoverBlocks = state.blocks.filter((b) => b.status === 'planned');
  const closeAt = state.settings?.close_day_time || '22:00';
  const closable = viewIsClosable();

  if (viewIsFuture()) {
    elements.dayCloseContainer.innerHTML = '';
    return;
  }

  if (!review && !closable) {
    elements.dayCloseContainer.innerHTML = `
      <div class="side-card close-card">
        <div class="close-body">
          <div class="side-card-title">${icon('moon', 14)} Not closed</div>
          <div class="side-card-sub">Days older than a week can't be closed.</div>
        </div>
      </div>`;
    return;
  }

  if (review) {
    const stars = '★'.repeat(review.rating || 0) + '☆'.repeat(5 - (review.rating || 0));
    const bits = [];
    if (review.count_unresolved > 0) bits.push(`${review.count_unresolved} left unresolved`);
    if (review.wins) bits.push(`Win: ${escapeHTML(review.wins)}`);
    elements.dayCloseContainer.innerHTML = `
      <div class="side-card close-card is-closed">
        <div class="close-body">
          <div class="side-card-title">${icon('circleCheck', 14)} Day closed <span class="stars" aria-label="${review.rating} of 5">${stars}</span></div>
          <div class="side-card-sub">${bits.join(' · ') || 'Review saved'}</div>
        </div>
        ${closable ? '<button class="action-btn btn-sm" id="btn-reclose-day">Edit review</button>' : ''}
      </div>
    `;
    const reclose = elements.dayCloseContainer.querySelector('#btn-reclose-day');
    if (reclose) reclose.onclick = () => openCloseDayModal(review, leftoverBlocks);
  } else {
    const sub = leftoverBlocks.length
      ? `${leftoverBlocks.length} block${leftoverBlocks.length === 1 ? '' : 's'} still planned`
      : 'Rate it, note a win and a miss';
    elements.dayCloseContainer.innerHTML = `
      <div class="side-card close-card">
        <div class="close-body">
          <div class="side-card-title">${icon('moon', 14)} ${state.viewDate === state.currentDate ? `Close the day at ${closeAt}` : 'Close this day'}</div>
          <div class="side-card-sub">${sub}</div>
        </div>
        <button class="action-btn btn-sm" id="btn-open-close-day">Close day</button>
      </div>
    `;
    elements.dayCloseContainer.querySelector('#btn-open-close-day').onclick = () => {
      openCloseDayModal(null, leftoverBlocks);
    };
  }
}

function openCloseDayModal(existingReview, unresolvedBlocks) {
  const reopen = async () => {
    await refreshAllViews();
    state.todayReview = await api.getDayReview(state.viewDate).catch(() => null);
    openCloseDayModal(state.todayReview, state.blocks.filter((b) => b.status === 'planned'));
  };

  showCloseDayModal({
    date: state.viewDate,
    unresolvedBlocks,
    existingReview,
    onResolveBlock: async (block, action) => {
      if (action === 'skip') {
        showSkipReasonModal({
          block,
          onConfirm: async (reason) => {
            await api.updateStatus(block.id, 'skipped', reason);
            showToast('Block resolved', 'success');
            await reopen();
          },
        });
      } else {
        await api.updateStatus(block.id, action);
        showToast(`Marked ${action}: ${block.title}`, 'success');
        await reopen();
      }
    },
    onSubmit: async (reviewData) => {
      try {
        await api.closeDay(reviewData);
        showToast('Day closed', 'success');
        await refreshAllViews();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },
  });
}

// ------------------------------------------
// Timeline (list on phones, hour grid on desktop)
// ------------------------------------------

function renderTimeline() {
  if (!elements.timelineContainer) return;
  if (desktopQuery.matches) {
    renderTimelineGrid();
  } else {
    renderTimelineList();
  }
}

function sortedBlocks() {
  return [...state.blocks].sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
}

function nextPlannedId(blocks, now) {
  const next = blocks.find((b) => b.status === 'planned' && Date.parse(b.start_at) > now);
  return next ? next.id : null;
}

function blockCardHTML(block, st, now, isNext) {
  const mins = blockMinutes(block);
  const color = escapeHTML(block.category_color || '#3a63d8');

  let badge = '';
  if (st === 'current') {
    const left = Math.max(0, Math.round((Date.parse(block.end_at) - now) / 60000));
    badge = `<span class="bcard-badge now">Now · ${formatSpan(left)} left</span>`;
  } else if (st === 'debt') {
    badge = '<span class="bcard-badge">Unresolved</span>';
  } else if (st === 'done') {
    badge = `<span class="bcard-badge">${icon('circleCheck', 14)} Done</span>`;
  } else if (st === 'partial') {
    badge = `<span class="bcard-badge">${icon('circleHalf', 14)} Partial</span>`;
  } else if (st === 'skipped') {
    const reason = block.skip_reason ? ` · ${escapeHTML(block.skip_reason.replace('_', ' '))}` : '';
    badge = `<span class="bcard-badge">${icon('circleX', 14)} Skipped${reason}</span>`;
  } else if (isNext) {
    badge = '<span class="bcard-badge">Next</span>';
  }

  const moved = block.move_count > 0
    ? `<span class="bcard-badge ${block.move_count >= 2 ? 'is-maxed' : ''}">Moved ${block.move_count}/2</span>`
    : '';

  let progress = '';
  if (st === 'current') {
    const done = Math.min(100, Math.max(0, ((now - Date.parse(block.start_at)) / (mins * 60000)) * 100));
    progress = `<div class="bcard-progress"><span style="width:${done.toFixed(1)}%"></span></div>`;
  }

  const warn = (block.warnings || []).map((w) => `<div class="bcard-warn">${escapeHTML(w)}</div>`).join('');
  const resolved = st === 'done' || st === 'partial' || st === 'skipped';
  const btn = (action, label, active) =>
    `<button class="action-btn btn-sm ${active ? 'active' : ''}" data-action="${action}">${label}</button>`;

  return `
    <div class="bcard-top">
      <div class="bcard-title">${escapeHTML(block.title)}</div>
      ${badge}
    </div>
    <div class="bcard-meta">
      <span class="bcard-cat"><span class="cat-dot" style="background:${color}"></span>${escapeHTML(block.category_name || 'General')}</span>
      <span>${formatTimeRange(block.start_at, block.end_at)}</span>
      <span>${formatSpan(mins)}</span>
      ${moved}
    </div>
    ${progress}
    ${block.note ? `<div class="bcard-note">${escapeHTML(block.note)}</div>` : ''}
    ${warn}
    <div class="bcard-actions">
      ${btn('done', `${icon('check', 14)} Done`, block.status === 'done')}
      ${btn('partial', 'Partial', block.status === 'partial')}
      ${btn('skip', 'Skip', block.status === 'skipped')}
      ${resolved ? '' : btn('move', `Move ${icon('arrowRight', 14)}`, false)}
      <span class="spacer"></span>
      <button class="btn-icon" data-action="delete" title="Delete block" aria-label="Delete block">${icon('trash', 16)}</button>
    </div>
  `;
}

function wireBlockCard(el, block) {
  el.addEventListener('click', (e) => {
    const actionBtn = e.target.closest('[data-action]');
    if (actionBtn) {
      e.stopPropagation();
      handleBlockAction(block, actionBtn.dataset.action);
      return;
    }
    if (openBlockIds.has(block.id)) openBlockIds.delete(block.id); else openBlockIds.add(block.id);
    el.classList.toggle('is-open');
  });
}

function makeBlockCard(block, now, nextId, extraClass = '') {
  const st = blockState(block, now);
  const el = document.createElement('div');
  el.className = `bcard is-${st} ${extraClass} ${openBlockIds.has(block.id) ? 'is-open' : ''}`;
  el.innerHTML = blockCardHTML(block, st, now, block.id === nextId);
  wireBlockCard(el, block);
  return el;
}

function freeSlotLabel(gap) {
  return `Free ${minutesToHHMM(gap.start)}–${minutesToHHMM(gap.end)} · ${formatSpan(gap.end - gap.start)} · plan a block`;
}

const DEFAULT_BLOCK_MIN = 60;

// A 1-hour slot inside `gap`, starting at `atMin` snapped to 15 minutes (or the gap start).
function slotInGap(gap, atMin = gap.start) {
  const first = ceilTo(gap.start, 15);
  const last = Math.max(first, gap.end - Math.min(DEFAULT_BLOCK_MIN, gap.end - first));
  const start = Math.min(last, Math.max(first, Math.round(atMin / 15) * 15));
  return { start, end: Math.min(gap.end, start + DEFAULT_BLOCK_MIN) };
}

function planInGap(gap, atMin) {
  const { start, end } = slotInGap(gap, atMin);
  promptCreateBlock(state.viewDate, minutesToHHMM(start), minutesToHHMM(end));
}

function upcomingGaps(blocks, nowMin) {
  const { wake, bed } = awakeWindow(state.settings);
  const from = Math.max(wake, ceilTo(nowMin, 15));
  return from < bed ? freeGaps(state.viewDate, blocks, from, bed, 45) : [];
}

function renderTimelineList() {
  const container = elements.timelineContainer;
  container.innerHTML = '';
  const blocks = sortedBlocks();
  const now = Date.now();
  const nowMin = nowMinutesIntoDay(state.viewDate, now);

  if (blocks.length === 0) {
    const past = state.viewDate < state.currentDate;
    container.innerHTML = past
      ? `<div class="empty-state">
          <h3 class="empty-title">Nothing was planned</h3>
          <p class="empty-desc">No blocks on this day.</p>
        </div>`
      : `<div class="empty-state">
          <h3 class="empty-title">${state.viewDate === state.currentDate ? 'Plan your first block' : 'Nothing planned yet'}</h3>
          <p class="empty-desc">45–120 minutes, a verb and an outcome. Unfinished blocks become debt.</p>
          <button class="btn-primary" id="empty-plan-btn">${icon('plus', 16)} Plan block</button>
        </div>`;
    const planBtn = container.querySelector('#empty-plan-btn');
    if (!planBtn) return;
    planBtn.onclick = () => promptCreateBlock(state.viewDate);
    return;
  }

  const nextId = nextPlannedId(blocks, now);
  const gaps = upcomingGaps(blocks, nowMin);

  // Interleave blocks, free gaps and the now line in chronological order.
  const items = [
    ...blocks.map((b) => ({ at: minutesIntoDay(state.viewDate, b.start_at), kind: 'block', block: b })),
    ...gaps.map((g) => ({ at: g.start, kind: 'gap', gap: g })),
  ].sort((a, b) => a.at - b.at || (a.kind === 'block' ? -1 : 1));

  const list = document.createElement('div');
  list.className = 'tl-list';
  let nowPlaced = nowMin < 0 || nowMin > 1440;

  for (const item of items) {
    if (!nowPlaced && item.at > nowMin) {
      list.insertAdjacentHTML('beforeend', `
        <div class="tl-now" aria-label="Now"><span class="tl-now-time">${minutesToHHMM(nowMin)}</span><span class="tl-now-line"></span></div>`);
      nowPlaced = true;
    }
    const row = document.createElement('div');
    row.className = 'tl-row';
    if (item.kind === 'block') {
      row.innerHTML = `<div class="tl-time">${formatTimeKolkata(item.block.start_at)}</div>`;
      row.appendChild(makeBlockCard(item.block, now, nextId));
    } else {
      row.innerHTML = `<div class="tl-time">${minutesToHHMM(item.gap.start)}</div>`;
      const free = document.createElement('button');
      free.className = 'tl-free';
      free.textContent = `Free · ${formatSpan(item.gap.end - item.gap.start)} · plan a block`;
      free.onclick = () => planInGap(item.gap);
      row.appendChild(free);
    }
    list.appendChild(row);
  }
  if (!nowPlaced) {
    list.insertAdjacentHTML('beforeend', `
      <div class="tl-now" aria-label="Now"><span class="tl-now-time">${minutesToHHMM(nowMin)}</span><span class="tl-now-line"></span></div>`);
  }

  container.appendChild(list);
}

function renderTimelineGrid() {
  const container = elements.timelineContainer;
  container.innerHTML = '';
  const blocks = sortedBlocks();
  const now = Date.now();
  const nowMin = nowMinutesIntoDay(state.viewDate, now);
  const { wake, bed } = awakeWindow(state.settings);

  // Visible range: awake window, widened to fit every block and the current time.
  let startMin = wake;
  let endMin = bed;
  for (const b of blocks) {
    startMin = Math.min(startMin, minutesIntoDay(state.viewDate, b.start_at));
    endMin = Math.max(endMin, minutesIntoDay(state.viewDate, b.end_at));
  }
  if (nowMin >= 0 && nowMin <= 1440) {
    startMin = Math.min(startMin, nowMin);
    endMin = Math.max(endMin, nowMin);
  }
  const startHour = Math.max(0, Math.floor(startMin / 60));
  const endHour = Math.min(30, Math.ceil(endMin / 60));
  const hourH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hour-h')) || 56;
  const y = (m) => ((m - startHour * 60) / 60) * hourH;

  const grid = document.createElement('div');
  grid.className = 'tg';
  for (let h = startHour; h <= endHour; h++) {
    grid.insertAdjacentHTML('beforeend',
      `<div class="tg-hour"><span class="tg-hour-label">${minutesToHHMM(h * 60)}</span></div>`);
  }

  const lane = document.createElement('div');
  lane.className = 'tg-lane';
  grid.appendChild(lane);

  // Hover preview of the 1-hour slot a click would create.
  const ghost = document.createElement('div');
  ghost.className = 'tg-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  const minuteAt = (clientY) => startHour * 60 + ((clientY - lane.getBoundingClientRect().top) / hourH) * 60;

  for (const gap of upcomingGaps(blocks, nowMin)) {
    const top = y(gap.start) + 2;
    const height = y(gap.end) - y(gap.start) - 4;
    const free = document.createElement('button');
    free.className = 'tg-free';
    free.style.top = `${top}px`;
    free.style.height = `${height}px`;
    free.textContent = freeSlotLabel(gap);
    free.setAttribute('aria-label', `${freeSlotLabel(gap)}. Plans from ${minutesToHHMM(slotInGap(gap).start)}.`);

    free.addEventListener('mousemove', (e) => {
      const slot = slotInGap(gap, minuteAt(e.clientY));
      ghost.style.top = `${y(slot.start) + 2}px`;
      ghost.style.height = `${Math.max(20, y(slot.end) - y(slot.start) - 4)}px`;
      ghost.textContent = `${minutesToHHMM(slot.start)}–${minutesToHHMM(slot.end)}`;
      ghost.classList.add('is-visible');
      free.classList.add('is-hovering');
    });
    free.addEventListener('mouseleave', () => {
      ghost.classList.remove('is-visible');
      free.classList.remove('is-hovering');
    });
    // Mouse clicks plan at the pointer; keyboard activation (detail 0) plans at the gap start.
    free.addEventListener('click', (e) => planInGap(gap, e.detail ? minuteAt(e.clientY) : gap.start));
    lane.appendChild(free);
  }
  lane.appendChild(ghost);

  const lanes = assignLanes(state.viewDate, blocks);
  const nextId = nextPlannedId(blocks, now);
  for (const b of blocks) {
    const s = minutesIntoDay(state.viewDate, b.start_at);
    const e = minutesIntoDay(state.viewDate, b.end_at);
    const top = y(s) + 2;
    const height = Math.max(26, y(e) - y(s) - 4);
    const { lane: li, lanes: n } = lanes.get(b.id) || { lane: 0, lanes: 1 };

    const cls = ['tg-block'];
    if (height < 56) cls.push('is-short');
    if (height >= 110) cls.push('is-roomy');
    const card = makeBlockCard(b, now, nextId, cls.join(' '));
    card.style.top = `${top}px`;
    card.style.height = `${height}px`;
    card.style.setProperty('--min-h', `${height}px`);
    card.style.left = `calc(${(li / n) * 100}% + ${li ? 3 : 0}px)`;
    card.style.width = `calc(${100 / n}% - ${n > 1 ? 3 : 0}px)`;
    lane.appendChild(card);
  }

  if (nowMin >= startHour * 60 && nowMin <= endHour * 60) {
    grid.insertAdjacentHTML('beforeend', `<div class="tg-now" style="top:${y(nowMin) - 1}px" aria-label="Now"></div>`);
  }

  container.appendChild(grid);
}

desktopQuery.addEventListener('change', () => {
  if (state.authenticated && state.currentView === 'today') renderTimeline();
});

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
          try {
            await api.deleteBlock(block.id);
            showToast('Block deleted');
          } catch (delErr) {
            if (delErr.status === 409) {
              showToast(delErr.message, 'warning');
              showSkipReasonModal({
                block,
                onConfirm: async (reason) => {
                  await api.updateStatus(block.id, 'skipped', reason);
                  showToast('Block marked as skipped', 'info');
                  await refreshAllViews();
                },
              });
              return;
            }
            throw delErr;
          }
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
  if (elements.weekRangeLabel) {
    elements.weekRangeLabel.textContent = `${formatDateFriendly(week_start)} – ${formatDateFriendly(addDays(week_start, 6))}`;
  }

  const now = Date.now();
  const allBlocks = days.flatMap((d) => d.blocks || []);
  renderWeekSummary(allBlocks, now);

  elements.weekGridContainer.innerHTML = '';
  days.forEach((day) => {
    elements.weekGridContainer.appendChild(buildWeekDay(day, now));
  });
}

function renderWeekSummary(blocks, now) {
  if (!elements.weekSummary) return;
  const { doneMin, plannedMin } = focusSummary(blocks);
  const counted = blocks.filter((b) => b.status !== 'skipped');
  const doneCount = blocks.filter((b) => b.status === 'done').length;
  const unresolved = blocks.filter((b) => blockState(b, now) === 'debt').length;

  elements.weekSummary.innerHTML = `
    <div class="week-stat"><span class="stat-label">Planned</span><span class="stat-value">${formatHours(plannedMin)}h</span></div>
    <div class="week-stat"><span class="stat-label">Done</span><span class="stat-value">${formatHours(doneMin)}h</span></div>
    <div class="week-stat"><span class="stat-label">Blocks done</span><span class="stat-value">${doneCount}<small> / ${counted.length}</small></span></div>
    <div class="week-stat ${unresolved ? 'is-danger' : ''}"><span class="stat-label">Unresolved</span><span class="stat-value">${unresolved}</span></div>
  `;
}

function buildWeekDay(day, now) {
  const isToday = day.date === state.currentDate;
  const isPast = day.date < state.currentDate;
  const noon = new Date(`${day.date}T12:00:00+05:30`);
  const dow = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(noon);
  const dayNum = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric' }).format(noon);
  const focus = day.focus_hours || 0;
  const load = Math.min(100, (focus / 6) * 100);
  const overlapIds = new Set(day.overlapping_block_ids || []);
  const blocks = [...(day.blocks || [])].sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));

  const notes = [];
  if (day.has_focus_warning) notes.push('<span class="day-note is-danger">Over 6h of focus</span>');
  if (day.has_buffer_warning) notes.push('<span class="day-note is-warn">Under 20% free time</span>');
  if (overlapIds.size) notes.push('<span class="day-note is-warn">Overlapping blocks</span>');

  const col = document.createElement('section');
  col.className = `day-column ${isToday ? 'is-today' : ''} ${isPast ? 'is-past' : ''}`;
  col.setAttribute('aria-label', formatDateFriendly(day.date));
  col.innerHTML = `
    <header class="day-head">
      <button class="day-name-link" data-open-day title="Open this day"><span class="day-date"><span class="day-dow">${dow}</span><span class="day-num">${dayNum}</span></span></button>
      <span class="day-focus" title="Focus hours">${focus ? `${focus.toFixed(1).replace('.0', '')}h` : ''}</span>
    </header>
    <div class="day-load ${day.has_focus_warning ? 'is-over' : ''}" role="img" aria-label="${focus.toFixed(1)} of 6 focus hours"><span style="width:${load}%"></span></div>
    ${notes.length ? `<div class="day-notes">${notes.join('')}</div>` : ''}
    <div class="day-blocks"></div>
  `;

  col.querySelector('[data-open-day]').onclick = () => goToDay(day.date);
  const list = col.querySelector('.day-blocks');
  if (blocks.length === 0) {
    list.innerHTML = `<div class="day-empty">${isPast ? 'Nothing logged' : 'Nothing planned'}</div>`;
  }
  for (const b of blocks) list.appendChild(buildWeekBlock(b, now, overlapIds.has(b.id)));

  if (!isPast) {
    const add = document.createElement('button');
    add.className = 'day-add';
    add.innerHTML = `${icon('plus', 14)} Add`;
    add.onclick = () => promptCreateBlock(day.date);
    col.appendChild(add);
  }
  return col;
}

function buildWeekBlock(b, now, overlaps) {
  const st = blockState(b, now);
  const statusIcon = {
    done: icon('circleCheck', 14),
    partial: icon('circleHalf', 14),
    skipped: icon('circleX', 14),
    debt: icon('alert', 14),
    current: '<span class="wblock-live" aria-label="In progress"></span>',
    planned: '',
  }[st];
  const resolved = st === 'done' || st === 'partial' || st === 'skipped';

  const el = document.createElement('div');
  el.className = `wblock is-${st} ${overlaps ? 'has-overlap' : ''} ${openBlockIds.has(b.id) ? 'is-open' : ''}`;
  el.style.setProperty('--cat', b.category_color || '#3a63d8');
  el.innerHTML = `
    <div class="wblock-top">
      <span class="wblock-time">${formatTimeKolkata(b.start_at)}–${formatTimeKolkata(b.end_at)}</span>
      <span class="wblock-status">${statusIcon}</span>
    </div>
    <div class="wblock-title">${escapeHTML(b.title)}</div>
    ${b.move_count > 0 ? `<div class="wblock-meta ${b.move_count >= 2 ? 'is-maxed' : ''}">Moved ${b.move_count}/2</div>` : ''}
    <div class="wblock-actions">
      ${resolved ? '' : `<button class="action-btn btn-sm" data-action="done">${icon('check', 12)} Done</button>`}
      ${resolved ? '' : '<button class="action-btn btn-sm" data-action="skip">Skip</button>'}
      ${resolved ? '' : '<button class="action-btn btn-sm" data-action="move">Move</button>'}
      ${resolved ? '<button class="action-btn btn-sm" data-action="partial">Partial</button><button class="action-btn btn-sm" data-action="done">Done</button>' : ''}
    </div>
  `;
  wireBlockCard(el, b);
  return el;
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
          <strong>${state.debtCount} unresolved past block${state.debtCount === 1 ? '' : 's'}</strong>
          <div style="font-size: 0.78rem; opacity: 0.9;">Past blocks must be resolved before day close.</div>
        </div>
        <button class="action-btn btn-sm" id="btn-resolve-debt-upcoming">
          Resolve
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
                  <span class="cat-dot" style="background-color: ${escapeHTML(b.category_color || '#6366f1')}"></span>
                  ${escapeHTML(b.category_name || 'General')}
                </span>
                ${b.move_count > 0 ? `<span class="move-pill" style="font-size: 0.65rem;">Moved ${b.move_count}/2</span>` : ''}
              </div>
            </div>
            <div class="agenda-block-actions">
              <button class="action-btn btn-sm" data-action="quick-move" data-id="${b.id}">Move</button>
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
            ${focusHours}h focus · ${totalHours}h total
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

// Start app on DOMContentLoaded
document.addEventListener('DOMContentLoaded', init);
