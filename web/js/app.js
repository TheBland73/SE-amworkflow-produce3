import { state, api, icon, esc, roleMeta, setTheme, setPopover, closeModal, openModal, toast, initials, navigate } from './core.js';
import { renderLogin } from './auth.js';
import { renderDashboard } from './pages/dashboard.js';
import { renderEnrollment } from './pages/enrollment.js';
import { renderTimetable } from './pages/timetable.js';
import { renderGrades } from './pages/grades.js';
import { renderAudit } from './pages/audit.js';
import { renderTestdata } from './pages/testdata.js';
import { renderAcademic } from './pages/academic.js';
import { renderNotices } from './pages/notices.js';
import { renderExams } from './pages/exams.js';
import { renderEvaluation } from './pages/evaluation.js';
import { renderScheduling } from './pages/scheduling.js';

const ALL = ['student', 'teacher', 'admin', 'college_admin', 'leader', 'sysadmin'];
const PAGES = {
  dashboard: { title: '工作台', group: '概览', icon: 'grid', roles: ALL, render: renderDashboard },
  notices: { title: '通知公告', group: '教学服务', icon: 'megaphone', roles: ALL, render: renderNotices },
  courses: { title: '课程与选课', group: '教学运行', icon: 'bookOpen', roles: ALL, render: renderEnrollment },
  schedule: { title: '课表', group: '教学运行', icon: 'calendarDays', roles: ALL, render: renderTimetable },
  grades: { title: '成绩', group: '教学运行', icon: 'chart', roles: ALL, render: renderGrades },
  exams: { title: '考试安排', group: '教学运行', icon: 'clock', roles: ALL, render: renderExams },
  evaluation: { title: '学生评教', group: '教学运行', icon: 'award', roles: ALL, render: renderEvaluation },
  academic: { title: '教务资源', group: '教务管理', icon: 'layers', roles: ALL, render: renderAcademic },
  scheduling: { title: '教学班与排课', group: '教务管理', icon: 'calendar', roles: ['admin', 'sysadmin', 'college_admin', 'leader'], render: renderScheduling },
  audit: { title: '审计日志', group: '系统管理', icon: 'shield', roles: ['admin', 'sysadmin'], render: renderAudit },
  testdata: { title: '测试数据', group: '系统管理', icon: 'database', roles: ['admin', 'sysadmin'], render: renderTestdata },
};
const app = document.getElementById('app');
let navSeq = 0;

function pageTitle(page) {
  const role = state.user?.role;
  if (page === 'courses') return role === 'student' ? '选课中心' : role === 'teacher' ? '教学班级' : '课程与教学班';
  if (page === 'schedule') return role === 'student' || role === 'teacher' ? '我的课表' : '课表总览';
  if (page === 'grades') return role === 'student' ? '我的成绩' : role === 'teacher' ? '成绩录入' : role === 'admin' ? '成绩审核' : '成绩查询';
  return PAGES[page]?.title || '工作台';
}
function allowedPages() { return Object.entries(PAGES).filter(([, p]) => p.roles.includes(state.user?.role)).map(([key]) => key); }
function allowed(page) { return Boolean(PAGES[page] && PAGES[page].roles.includes(state.user?.role)); }

function saveToken(token, remember) {
  try { localStorage.removeItem('cj-token'); sessionStorage.removeItem('cj-token'); (remember ? localStorage : sessionStorage).setItem('cj-token', token); } catch (_) {}
}
function clearToken() { try { localStorage.removeItem('cj-token'); sessionStorage.removeItem('cj-token'); } catch (_) {} }

async function onLogin(data, remember) {
  state.token = data.token; state.user = data.user; state.page = 'dashboard'; state.data = { courses: null, mine: null, timetable: null, grades: {}, audit: null, testdata: null };
  saveToken(data.token, remember);
  if (location.hash && location.hash !== '#/dashboard') history.replaceState(null, '', '#/dashboard');
  renderShell(); renderCurrentPage();
  toast(`${roleMeta[state.user.role]?.label || ''} ${state.user.name}，欢迎回来。`, 'success', '登录成功');
}

function renderShell() {
  const user = state.user; const meta = roleMeta[user.role] || { label: user.role };
  const groups = [];
  for (const [key, p] of Object.entries(PAGES)) {
    if (!p.roles.includes(user.role)) continue;
    let g = groups.find(x => x.name === p.group); if (!g) { g = { name: p.group, items: [] }; groups.push(g); }
    g.items.push({ key, ...p });
  }
  app.innerHTML = `<div class="app-shell">
    <div class="sidebar-scrim" id="sidebar-scrim"></div>
    <aside class="sidebar" aria-label="主导航">
      <div class="sidebar-brand"><span class="brand-mark" aria-hidden="true"><span></span><span></span></span><div class="sb-brand-text"><strong>澄江教务</strong><small>ACADEMIC AFFAIRS</small></div></div>
      <nav class="sidebar-nav" aria-label="功能菜单">${groups.map(g => `<div class="nav-group"><div class="nav-group-label">${esc(g.name)}</div>${g.items.map(item => `<button type="button" class="nav-item" data-nav="${item.key}" title="${esc(pageTitle(item.key))}">${icon(item.icon, 19)}<span class="nav-label">${esc(pageTitle(item.key))}</span></button>`).join('')}</div>`).join('')}</nav>
      <div class="sidebar-foot"><div class="term-name"><span class="semester-dot"></span>2026 秋季学期</div><div class="term-en">2026-fall · 教学运行中</div></div>
    </aside>
    <div class="main-shell">
      <header class="topbar">
        <button class="icon-btn menu-toggle" id="menu-toggle" type="button" aria-label="打开导航菜单" aria-controls="sidebar">${icon('menu', 21)}</button>
        <div class="topbar-context"><span>澄江教务</span>${icon('chevronRight', 13)}<strong id="top-context-page">工作台</strong></div>
        <button class="topbar-search" id="search-trigger" type="button" aria-label="打开全局搜索">${icon('search', 17)}<span class="search-placeholder">搜索页面、课程或操作…</span><span class="kbd">Ctrl K</span></button>
        <div class="topbar-actions">
          <button class="term-pill" type="button" id="term-pill" title="当前学期"><span class="semester-dot"></span><span class="term-long">2026–2027 学年</span><span>秋季学期</span>${icon('chevronDown', 13)}</button>
          <button class="icon-btn" id="theme-toggle" type="button" aria-label="切换明暗主题" title="切换明暗主题">${icon(state.theme === 'dark' ? 'sun' : 'moon', 19)}</button>
          <div class="popover-wrap" data-popover-host="notify"><button class="icon-btn" id="notify-toggle" type="button" aria-label="消息通知" aria-haspopup="true" aria-expanded="false" title="消息通知" style="position:relative">${icon('bell', 19)}<span style="position:absolute;top:8px;right:9px;width:6px;height:6px;border-radius:50%;background:var(--danger);border:1.5px solid var(--surface)"></span></button>
            <div class="popover notify-panel" id="notify-popover" hidden><div class="notify-head">消息通知 <span>3 条教务动态</span></div><div class="notify-item"><i class="notify-dot"></i><div><strong>春季学期选课通道已开放</strong><p>选课、退课与候补均可在选课中心办理，请留意学分与时间安排。</p><time>本学期 · 教务通知</time></div></div><div class="notify-item"><i class="notify-dot teal"></i><div><strong>成绩录入与发布流程已启用</strong><p>教师提交、教务审核、正式发布全程留痕，保障成绩公平可追溯。</p><time>教学运行提示</time></div></div><div class="notify-item"><i class="notify-dot amber"></i><div><strong>演示数据说明</strong><p>当前为教学演示环境，初始化与重置操作仅作用于演示数据。</p><time>系统提示</time></div></div></div>
          </div>
          <span class="top-divider"></span>
          <div class="popover-wrap" data-popover-host="profile"><button class="profile-btn" id="profile-toggle" type="button" aria-label="账户菜单" aria-haspopup="true" aria-expanded="false"><span class="avatar role-${esc(user.role)}">${esc(initials(user.name))}</span><span class="profile-copy"><strong>${esc(user.name)}</strong><small>${esc(meta.label)}</small></span>${icon('chevronDown', 13)}</button>
            <div class="popover profile-popover" id="profile-popover" hidden><div class="popover-user"><strong>${esc(user.name)}</strong><small>${esc(meta.label)} · ${esc(user.username)}</small></div><button class="menu-item" type="button" id="menu-theme">${icon(state.theme === 'dark' ? 'sun' : 'moon', 16)}切换为${state.theme === 'dark' ? '浅色' : '深色'}模式</button><button class="menu-item" type="button" id="menu-command">${icon('command', 16)}全局搜索 <span class="kbd" style="margin-left:auto">Ctrl K</span></button><button class="menu-item danger" type="button" id="logout-btn">${icon('logout', 16)}退出登录</button></div>
          </div>
        </div>
      </header>
      <main class="page" id="main" tabindex="-1"></main>
    </div>
  </div>`;
  bindShell();
}
function bindShell() {
  document.querySelectorAll('[data-nav]').forEach(b => b.addEventListener('click', () => { document.body.classList.remove('nav-open'); navigate(b.dataset.nav); }));
  document.getElementById('sidebar-scrim').addEventListener('click', () => document.body.classList.remove('nav-open'));
  document.getElementById('menu-toggle').addEventListener('click', () => document.body.classList.toggle('nav-open'));
  document.getElementById('search-trigger').addEventListener('click', openCommand);
  document.getElementById('theme-toggle').addEventListener('click', toggleTheme);
  document.getElementById('menu-theme').addEventListener('click', () => { setPopover(null); toggleTheme(); });
  document.getElementById('menu-command').addEventListener('click', () => { setPopover(null); openCommand(); });
  document.getElementById('logout-btn').addEventListener('click', logout);
  document.getElementById('notify-toggle').addEventListener('click', e => { e.stopPropagation(); setPopover('notify'); });
  document.getElementById('profile-toggle').addEventListener('click', e => { e.stopPropagation(); setPopover('profile'); });
  document.getElementById('term-pill').addEventListener('click', () => toast('当前学期为 2026 秋季学期（2026-fall），选课、课表、成绩与考试均使用该学期数据。', 'info', '学期信息'));
  document.addEventListener('click', e => { if (state.ui.popover && !e.target.closest('[data-popover-host]')) setPopover(null); });
  document.getElementById('notify-popover').addEventListener('click', e => e.stopPropagation());
  document.getElementById('profile-popover').addEventListener('click', e => e.stopPropagation());
}
function toggleTheme() { setTheme(state.theme === 'dark' ? 'light' : 'dark'); }
window.addEventListener('cj:theme', () => {
  const themeBtn = document.getElementById('theme-toggle'); if (themeBtn) themeBtn.innerHTML = icon(state.theme === 'dark' ? 'sun' : 'moon', 19);
  const menu = document.getElementById('menu-theme'); if (menu) menu.innerHTML = `${icon(state.theme === 'dark' ? 'sun' : 'moon', 16)}切换为${state.theme === 'dark' ? '浅色' : '深色'}模式`;
});
window.addEventListener('cj:popover', () => {
  for (const name of ['notify', 'profile']) {
    const panel = document.getElementById(`${name}-popover`); const btn = document.getElementById(`${name}-toggle`);
    if (panel) panel.hidden = state.ui.popover !== name;
    if (btn) btn.setAttribute('aria-expanded', String(state.ui.popover === name));
  }
});
async function logout() {
  setPopover(null);
  try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) {}
  clearToken(); state.token = null; state.user = null; history.replaceState(null, '', location.pathname + location.search);
  await renderLogin(app, onLogin, '您已安全退出登录。');
}
function loadingMarkup() {
  return `<div class="page-loading" aria-label="正在加载页面"><div class="skeleton" style="width:220px;height:30px"></div><div class="skeleton" style="width:380px;max-width:80%;height:16px"></div><div class="sk-stats" style="margin-top:16px">${'<div class="skeleton" style="height:116px;border-radius:12px"></div>'.repeat(4)}</div><div class="skeleton" style="height:280px;border-radius:12px"></div></div>`;
}
async function renderCurrentPage() {
  if (!state.user) return;
  let page = (location.hash || '#/dashboard').replace(/^#\/?/, '').split('?')[0] || 'dashboard';
  if (!allowed(page)) { page = 'dashboard'; history.replaceState(null, '', '#/dashboard'); }
  state.page = page; const seq = ++navSeq; setPopover(null); document.body.classList.remove('nav-open');
  document.querySelectorAll('[data-nav]').forEach(el => { const active = el.dataset.nav === page; el.classList.toggle('active', active); if (active) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current'); });
  const ctxTitle = document.getElementById('top-context-page'); if (ctxTitle) ctxTitle.textContent = pageTitle(page);
  const main = document.getElementById('main'); if (!main) return;
  main.innerHTML = loadingMarkup();
  const context = { isStale: () => seq !== navSeq || state.page !== page };
  try { await PAGES[page].render(main, context); if (context.isStale()) return; main.focus({ preventScroll: true }); window.scrollTo({ top: 0, behavior: 'instant' }); }
  catch (err) {
    if (context.isStale()) return;
    if (err.code === 'AUTH_TOKEN_INVALID') return;
    main.innerHTML = `<div class="page-head"><div><h1 class="page-title">${esc(pageTitle(page))}</h1></div></div><div class="panel empty-state"><div class="empty-illustration">${icon('alertCircle', 27)}</div><strong>页面暂时未能加载</strong><p>${esc(err.message || '发生了未预期的问题，请稍后重试。')}${err.traceId ? `<br><span class="mono" style="font-size:11px">追踪编号 ${esc(err.traceId)}</span>` : ''}</p><button class="btn btn-primary btn-sm" id="page-retry" type="button">${icon('refresh', 15)}重新加载</button></div>`;
    const retry = document.getElementById('page-retry'); if (retry) retry.addEventListener('click', renderCurrentPage);
  }
}

function openCommand() {
  const pages = allowedPages().map(key => ({ label: pageTitle(key), sub: PAGES[key].group, icon: PAGES[key].icon, action: () => navigate(key) }));
  const actions = [...pages, { label: `切换为${state.theme === 'dark' ? '浅色' : '深色'}模式`, sub: '外观', icon: state.theme === 'dark' ? 'sun' : 'moon', action: toggleTheme }];
  state.ui.commandItems = actions; state.ui.commandIndex = 0;
  openModal({
    title: '全局搜索', subtitle: '输入关键词筛选页面与快捷操作', size: 'sm', iconName: 'command',
    body: `<div class="command-input-wrap">${icon('search', 18)}<input type="search" id="command-input" placeholder="搜索页面或操作…" autocomplete="off" aria-label="搜索页面或操作" aria-controls="command-results" aria-autocomplete="list"></div><div class="command-list" id="command-results" role="listbox"></div>`,
  });
  const input = document.getElementById('command-input'); const list = document.getElementById('command-results');
  function draw() {
    const q = input.value.trim().toLowerCase();
    const matched = actions.filter(a => `${a.label} ${a.sub}`.toLowerCase().includes(q));
    state.ui.commandItems = matched; if (state.ui.commandIndex >= matched.length) state.ui.commandIndex = 0;
    list.innerHTML = matched.length ? `<div class="command-group-title">建议操作</div>${matched.map((a, i) => `<button type="button" class="command-item ${i === state.ui.commandIndex ? 'is-current' : ''}" role="option" aria-selected="${i === state.ui.commandIndex}" data-cmd-index="${i}"><span class="cmd-icon">${icon(a.icon, 16)}</span><span>${esc(a.label)}</span><small>${esc(a.sub)}</small></button>`).join('')}` : `<div class="command-empty">没有找到匹配的页面或操作。<br>试试“选课”“课表”“成绩”或“外观”。</div>`;
    list.querySelectorAll('[data-cmd-index]').forEach(btn => { btn.addEventListener('click', () => run(Number(btn.dataset.cmdIndex))); btn.addEventListener('mousemove', () => { if (state.ui.commandIndex !== Number(btn.dataset.cmdIndex)) { state.ui.commandIndex = Number(btn.dataset.cmdIndex); list.querySelectorAll('.command-item').forEach((el, i) => { el.classList.toggle('is-current', i === state.ui.commandIndex); el.setAttribute('aria-selected', String(i === state.ui.commandIndex)); }); } }); });
  }
  function run(index) { const item = state.ui.commandItems[index]; if (!item) return; closeModal(); item.action(); }
  input.addEventListener('input', () => { state.ui.commandIndex = 0; draw(); });
  input.addEventListener('keydown', e => {
    const len = state.ui.commandItems.length;
    if (e.key === 'ArrowDown' && len) { e.preventDefault(); state.ui.commandIndex = (state.ui.commandIndex + 1) % len; draw(); const cur = list.querySelector('.is-current'); if (cur) cur.scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'ArrowUp' && len) { e.preventDefault(); state.ui.commandIndex = (state.ui.commandIndex - 1 + len) % len; draw(); const cur = list.querySelector('.is-current'); if (cur) cur.scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'Enter') { e.preventDefault(); run(state.ui.commandIndex); }
  });
  draw();
}
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { if (state.user) { e.preventDefault(); if (state.modal) closeModal(); else openCommand(); } return; }
  if (e.key === 'Escape') { if (state.ui.popover) { setPopover(null); return; } if (state.modal?.dismissible && document.getElementById('modal-root')?.firstElementChild) closeModal(); return; }
  if (e.key === 'Tab' && document.getElementById('modal-root')?.firstElementChild) {
    const focusables = [...document.querySelectorAll('.modal button:not(:disabled), .modal input:not(:disabled), .modal select:not(:disabled), .modal textarea:not(:disabled), .modal a[href]')].filter(el => el.offsetParent !== null);
    if (!focusables.length) return; const first = focusables[0], last = focusables[focusables.length - 1];
    if (e.shiftKey && (document.activeElement === first || !document.querySelector('.modal').contains(document.activeElement))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
});
window.addEventListener('hashchange', () => { if (state.user) renderCurrentPage(); });
window.addEventListener('cj:navigate', () => { if (state.user) renderCurrentPage(); });
window.addEventListener('cj:unauthorized', () => {
  if (!state.token) return;
  clearToken(); state.token = null; state.user = null; closeModal(true); history.replaceState(null, '', location.pathname + location.search);
  renderLogin(app, onLogin, '登录状态已失效，请重新登录后继续。');
});

async function boot() {
  const hashTheme = document.documentElement.dataset.theme; state.theme = hashTheme === 'dark' ? 'dark' : 'light';
  const saved = (() => { try { return sessionStorage.getItem('cj-token') || localStorage.getItem('cj-token'); } catch (_) { return null; } })();
  if (saved) {
    state.token = saved;
    try {
      const me = await api('/api/auth/me');
      state.user = me.user || me;
      if (!state.user?.role || !state.user?.name) throw new Error('会话数据不完整');
      renderShell(); renderCurrentPage(); return;
    } catch (_) { clearToken(); state.token = null; state.user = null; }
  }
  await renderLogin(app, onLogin);
}
boot();
