/* 应用内核：会话、API、图标、弹窗与可访问性辅助。 */
const ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/>',
  bookOpen: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  calendarDays: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01"/>',
  chart: '<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 5-6"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.7-3.7"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.42 1.42"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  chevronLeft: '<path d="m15 18-6-6 6-6"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  userCheck: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="m16 11 2 2 4-4"/>',
  settings: '<path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  mapPin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  cap: '<path d="m2 10 10-5 10 5-10 5-10-5Z"/><path d="M6 12v5c3 2 9 2 12 0v-5M22 10v6"/>',
  clipboard: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M8 12h8M8 16h5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/>',
  alert: '<path d="M10.3 3.6 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.6a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
  alertCircle: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  xCircle: '<circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  printer: '<path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8" rx="1"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5"/>',
  filter: '<path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3Z"/>',
  layoutGrid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  arrowUpRight: '<path d="M7 17 17 7M7 7h10v10"/>',
  arrowDown: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M9.9 4.2A10.8 10.8 0 0 1 12 4c6.5 0 10 7 10 7a17.7 17.7 0 0 1-2.2 3.2M6.6 6.6A18.4 18.4 0 0 0 2 11s3.5 7 10 7a9.8 9.8 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2M2 2l20 20"/>',
  layers: '<path d="m12 2 10 5-10 5L2 7l10-5ZM2 12l10 5 10-5M2 17l10 5 10-5"/>',
  fileText: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  home: '<path d="m3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V10Z"/><path d="M9 22V12h6v10"/>',
  award: '<circle cx="12" cy="8" r="6"/><path d="M8.2 13.5 7 22l5-3 5 3-1.2-8.5"/>',
  send: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z"/>',
  trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5Z"/>',
  undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6.4 2.6L3 13"/>',
  sparkles: '<path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z"/>',
  command: '<path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 0 0 0-6Z"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>',
  megaphone: '<path d="m3 11 18-5v12L3 14v-3ZM11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  percent: '<path d="m19 5-14 14"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2"/>',
  keyboard: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M18 13h.01M10 13h4M8 16h8"/>',
  wifi: '<path d="M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01M2 9a15 15 0 0 1 20 0"/>',
  circle: '<circle cx="12" cy="12" r="9"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
  archive: '<rect x="3" y="3" width="18" height="5" rx="1"/><path d="M5 8v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4"/>',
};
export const state = {
  token: null, user: null, page: 'dashboard', term: '2026-fall', theme: 'light',
  demoAccounts: [], modal: null, modalReturnFocus: null,
  data: { courses: null, mine: null, timetable: null, grades: {}, audit: null, testdata: null },
  enrollment: { filter: '', college: '', credit: '', status: 'all', view: 'grid', loading: false, busy: null },
  timetable: { loading: false },
  grades: { selected: null, rows: [], original: {}, dirty: false, loading: false, busy: false, errorRow: null },
  audit: { objectType: '', objectId: '', loading: false },
  testdata: { loading: false, busy: false },
  ui: { popover: null, commandItems: [], commandIndex: 0 },
};
export class ApiError extends Error {
  constructor(status, payload) {
    super(payload?.message || `请求失败（${status}）`);
    this.status = status; this.code = payload?.code || 'REQUEST_FAILED'; this.detail = payload?.detail || {}; this.traceId = payload?.trace_id || '';
  }
}
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
export const esc = escapeHtml;
export function icon(name, size = 18, strokeWidth = 1.8, cls = '') {
  return `<svg class="ic ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name] || ICONS.circle}</svg>`;
}
export function asset(path, method = 'GET', body, headers = {}, auth = true, extra = {}) {
  const opts = { method, headers: { Accept: 'application/json', ...headers }, ...extra };
  if (auth && state.token) opts.headers.Authorization = `Bearer ${state.token}`;
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  if (method !== 'GET' && !opts.headers['Idempotency-Key']) {
    opts.headers['Idempotency-Key'] = (globalThis.crypto && typeof crypto.randomUUID === 'function')
      ? crypto.randomUUID() : `req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }
  return fetch(path, opts);
}
export async function api(path, options = {}) {
  const { method = 'GET', body, headers = {}, auth = true } = options;
  let res;
  try { res = await asset(path, method, body, headers, auth); }
  catch (_) { throw new ApiError(0, { code: 'NETWORK_ERROR', message: '暂时无法连接教务服务，请检查网络或本地服务后重试。' }); }
  const text = await res.text();
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch (_) { data = null; } }
  if (!res.ok) {
    const err = new ApiError(res.status, data || { code: `HTTP_${res.status}`, message: res.status >= 500 ? '服务暂时繁忙，请稍后重试。' : '请求未成功，请稍后重试。' });
    if (err.code === 'AUTH_TOKEN_INVALID' && auth && state.token) window.dispatchEvent(new CustomEvent('cj:unauthorized'));
    throw err;
  }
  if (data === null) throw new ApiError(502, { code: 'BAD_RESPONSE', message: '服务返回了无法识别的数据。' });
  return data;
}
export async function downloadFrom(path, headers = {}) {
  let res;
  try { res = await asset(path, 'GET', undefined, headers); }
  catch (_) { throw new ApiError(0, { code: 'NETWORK_ERROR', message: '下载失败，请检查网络连接。' }); }
  if (!res.ok) { let data = null; try { data = await res.json(); } catch (_) {} throw new ApiError(res.status, data || { message: '导出失败，请稍后重试。' }); }
  return res.blob();
}
export function unwrapList(payload, keys = ['items', 'classes', 'courses', 'rows', 'records', 'logs']) {
  if (Array.isArray(payload)) return payload;
  for (const key of keys) if (Array.isArray(payload?.[key])) return payload[key];
  if (Array.isArray(payload?.data)) return payload.data;
  return [];
}
export function unwrapItem(payload, keys = ['item', 'course', 'data']) {
  for (const key of keys) if (payload?.[key] && typeof payload[key] === 'object') return payload[key];
  return payload;
}
export async function copyText(text) {
  try { await navigator.clipboard.writeText(String(text)); return true; }
  catch (_) {
    const el = document.createElement('textarea'); el.value = String(text); el.style.position = 'fixed'; el.style.opacity = '0'; document.body.appendChild(el); el.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (_) {} el.remove(); return ok;
  }
}
export const roleMeta = {
  student: { label: '学生', short: '同学', color: 'blue' },
  teacher: { label: '教师', short: '老师', color: 'teal' },
  admin: { label: '教务管理员', short: '管理员', color: 'amber' },
  college_admin: { label: '院系管理员', short: '院系管理员', color: 'violet' },
  leader: { label: '校领导', short: '校领导', color: 'gray' },
  sysadmin: { label: '系统管理员', short: '系统管理员', color: 'gray' },
};
export const GRADE_STATE = {
  NOT_ENTERED: { label: '未录入', tone: 'gray' }, DRAFT: { label: '草稿', tone: 'blue' }, SUBMITTED: { label: '待审核', tone: 'amber' },
  REVIEWED: { label: '已审核', tone: 'teal' }, PUBLISHED: { label: '已发布', tone: 'green' }, ARCHIVED: { label: '已归档', tone: 'gray' },
};
export const ENROLL_STATE = {
  available: { label: '可选', tone: 'green' }, enrolled: { label: '已选', tone: 'green' }, full: { label: '已满', tone: 'red' },
  time_conflict: { label: '时间冲突', tone: 'amber' }, duplicate: { label: '已修读', tone: 'gray' }, waitlist: { label: '候补中', tone: 'blue' },
  forbidden: { label: '无选课资格', tone: 'gray' }, dropped: { label: '已退选', tone: 'gray' },
};
export function badge(label, tone = 'gray', noDot = false) { return `<span class="badge ${tone}${noDot ? ' no-dot' : ''}">${esc(label)}</span>`; }
export function toTone(stateName) { return (GRADE_STATE[String(stateName || '').toUpperCase()] || { label: stateName || '未知', tone: 'gray' }); }
export function initials(name) { const text = String(name || '?').trim(); return text.length <= 2 ? text : text.slice(-2); }
export function formatDateTime(value, withSeconds = false) {
  if (!value) return '—';
  const d = new Date(value); if (Number.isNaN(d.getTime())) return String(value);
  const opts = { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false };
  if (withSeconds) opts.second = '2-digit';
  return new Intl.DateTimeFormat('zh-CN', opts).format(d).replace(/\//g, '-');
}
export function formatFullDate(value) {
  if (!value) return '—'; const d = new Date(value); if (Number.isNaN(d.getTime())) return String(value);
  return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(d);
}
export function todayLabel() {
  return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }).format(new Date());
}
export function navigate(page) {
  if (location.hash === `#/${page}`) window.dispatchEvent(new CustomEvent('cj:navigate', { detail: page }));
  else location.hash = `#/${page}`;
}
export function toast(message, type = 'success', title = '') {
  const stack = document.getElementById('toast-root'); if (!stack) return;
  const iconName = { success: 'check', error: 'x', warning: 'alert', info: 'info' }[type] || 'info';
  const titles = { success: '操作成功', error: '操作未完成', warning: '请注意', info: '提示' };
  const el = document.createElement('div'); el.className = `toast ${type}`; el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = `<span class="toast-icon">${icon(iconName, 13, 2.4)}</span><div class="toast-content">${title !== null ? `<strong>${esc(title || titles[type] || titles.info)}</strong>` : ''}<span>${esc(message)}</span></div><button class="toast-close" aria-label="关闭提示">${icon('x', 14)}</button>`;
  stack.appendChild(el);
  let timer = setTimeout(close, type === 'error' ? 6800 : 4000);
  function close() { clearTimeout(timer); el.classList.add('leaving'); setTimeout(() => el.remove(), 220); }
  el.querySelector('.toast-close').addEventListener('click', close);
  el.addEventListener('mouseenter', () => clearTimeout(timer)); el.addEventListener('mouseleave', () => { timer = setTimeout(close, 2400); });
}
export function busy(button, loading, loadingText) {
  if (!button) return;
  if (loading) {
    if (!button.dataset.originalHtml) button.dataset.originalHtml = button.innerHTML;
    button.disabled = true; button.setAttribute('aria-busy', 'true');
    button.innerHTML = `<span class="loader" aria-hidden="true"></span>${loadingText ? `<span>${esc(loadingText)}</span>` : button.dataset.originalHtml}`;
  } else {
    button.disabled = false; button.removeAttribute('aria-busy');
    if (button.dataset.originalHtml) { button.innerHTML = button.dataset.originalHtml; delete button.dataset.originalHtml; }
  }
}
export function openModal({ title, subtitle = '', iconName = '', iconTone = '', size = '', body = '', footer = '', dismissible = true, onClose = null }) {
  closeModal(true);
  const root = document.getElementById('modal-root');
  state.modalReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const titleId = `modal-title-${Date.now()}`;
  root.innerHTML = `<div class="modal-layer" data-modal-backdrop><div class="modal ${size ? `modal-${size}` : ''}" role="dialog" aria-modal="true" aria-labelledby="${titleId}" tabindex="-1"><div class="modal-head">${iconName ? `<span class="modal-head-icon ${iconTone}">${icon(iconName, 19)}</span>` : ''}<div><h2 class="modal-title" id="${titleId}">${esc(title)}</h2>${subtitle ? `<p class="modal-sub">${esc(subtitle)}</p>` : ''}</div>${dismissible ? `<button class="modal-close" type="button" data-modal-close aria-label="关闭对话框">${icon('x', 18)}</button>` : ''}</div><div class="modal-body">${body}</div>${footer ? `<div class="modal-foot">${footer}</div>` : ''}</div></div>`;
  state.modal = { onClose, dismissible }; document.body.classList.add('no-scroll');
  const layer = root.firstElementChild;
  layer.addEventListener('mousedown', e => { if (e.target === layer && dismissible) closeModal(); });
  root.querySelectorAll('[data-modal-close]').forEach(b => b.addEventListener('click', () => closeModal()));
  const focusTarget = root.querySelector('[autofocus], input:not([type=hidden]), select, textarea, .modal-foot .btn-primary, .modal-close, .modal');
  if (focusTarget) setTimeout(() => { if (document.contains(focusTarget)) focusTarget.focus(); }, 30);
  return root.querySelector('.modal');
}
export function closeModal(silent = false) {
  const root = document.getElementById('modal-root'); if (!root || !root.firstElementChild) return;
  const info = state.modal; state.modal = null; root.innerHTML = ''; document.body.classList.remove('no-scroll');
  if (!silent && typeof info?.onClose === 'function') { try { info.onClose(); } catch (_) {} }
  if (!silent && state.modalReturnFocus && document.contains(state.modalReturnFocus)) { try { state.modalReturnFocus.focus({ preventScroll: true }); } catch (_) {} }
  state.modalReturnFocus = null;
}
export function debounce(fn, wait = 160) { let t; return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), wait); }; }
export function setTheme(theme) {
  state.theme = theme === 'dark' ? 'dark' : 'light'; document.documentElement.dataset.theme = state.theme;
  try { localStorage.setItem('cj-theme', state.theme); } catch (_) {}
  const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = state.theme === 'dark' ? '#0B1220' : '#2563EB';
  window.dispatchEvent(new CustomEvent('cj:theme', { detail: state.theme }));
}
export function setPopover(name) {
  state.ui.popover = state.ui.popover === name ? null : name;
  window.dispatchEvent(new CustomEvent('cj:popover', { detail: state.ui.popover }));
}
export function statusOfRow(row) { return String(row?.status || row?.availability || row?.state || '').toLowerCase(); }
