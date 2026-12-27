/* 通知公告：按角色送达；教职工可按权限查看全部、发布与编辑。 */
import { api, icon, esc, state, openModal, formatDateTime } from '../core.js';
import { openForm, emptyState, loadingPanel, errorPanel, statusBadge } from './ui-kit.js';

const ROLE_LABEL = { all: '全体师生', student: '学生', teacher: '教师', admin: '教务管理员', college_admin: '院系管理员', leader: '校领导' };
const TONE = { '教务通知': 'blue', '考试安排': 'amber', '教学活动': 'violet', '系统维护': 'gray', '学籍管理': 'green', '选课提醒': 'blue', '教学发展': 'violet', '校园服务': 'green' };
const NOTICE_CATEGORIES = ['教务通知', '考试安排', '选课提醒', '教学活动', '教学发展', '校园服务', '学籍管理', '系统维护'];

export async function renderNotices(root) {
  const role = state.user.role; const manager = ['admin', 'sysadmin', 'college_admin'].includes(role);
  let items = []; let query = ''; let category = '';
  root.innerHTML = `<header class="page-head"><div><h1 class="page-title">通知公告</h1><p class="page-desc">${manager ? '面向不同角色发布教务动态，重要通知可置顶。' : '与你相关的教务安排、考试提醒与教学动态。'}</p></div><div class="page-actions">${manager ? `<button class="btn btn-primary" id="notice-add">${icon('plus', 16)}发布通知</button>` : ''}<button class="btn btn-outline" id="notice-refresh">${icon('refresh', 16)}刷新</button></div></header><div id="notice-body">${loadingPanel('正在获取通知公告…')}</div>`;
  const body = root.querySelector('#notice-body');
  root.querySelector('#notice-refresh').addEventListener('click', () => load());
  root.querySelector('#notice-add')?.addEventListener('click', () => editNotice(null));

  async function load() {
    body.innerHTML = loadingPanel('正在获取通知公告…');
    try {
      const payload = await api(`/api/announcements${manager ? '?all=1' : ''}`);
      if (state.page !== 'notices') return; items = payload.items || []; draw();
    } catch (err) { if (state.page === 'notices') body.innerHTML = errorPanel(err, 'notice-retry'); body.querySelector('#notice-retry')?.addEventListener('click', load); }
  }
  function draw() {
    const cats = [...new Set(items.map(x => x.category).filter(Boolean))];
    const k = query.toLowerCase();
    const filtered = items.filter(x => (!category || x.category === category) && (!k || `${x.title} ${x.content} ${x.category} ${x.publisher_name || ''}`.toLowerCase().includes(k)));
    body.innerHTML = `<div class="se-notice-layout"><section class="se-notice-main">
      <div class="filter-bar"><div class="se-search">${icon('search', 16)}<input type="search" id="notice-search" value="${esc(query)}" placeholder="搜索标题、正文或发布人" aria-label="搜索通知"></div><button class="btn btn-outline btn-sm" id="notice-clear-category" ${category ? '' : 'hidden'}>清除分类</button><span class="filter-count">共 ${filtered.length} 条</span></div>
      <div class="se-choice-row" role="group" aria-label="通知分类"><button type="button" class="se-choice${!category ? ' active' : ''}" data-cat="">全部</button>${cats.map(c => `<button type="button" class="se-choice${category === c ? ' active' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      <div class="se-notice-list" id="notice-list">${filtered.length ? filtered.map(card).join('') : emptyState('megaphone', '暂无通知', '当前分类与关键词下没有通知，请调整筛选条件。')}</div></section>
      <aside class="panel se-notice-aside"><div class="panel-head"><h2 class="panel-title">${icon('info', 17)}阅读提示</h2></div><div class="panel-body"><p>${manager ? '发布通知时请选择准确的角色对象；置顶通知始终展示在列表最前。每次发布或编辑都会记录到审计日志。' : '这里仅展示面向全体或你所在角色的通知；考试、选课等时间节点请以本页最新公告为准。'}</p><div class="se-keyline"></div><dl class="se-facts"><div><dt>当前身份</dt><dd>${esc(state.user.name)}</dd></div><div><dt>可见通知</dt><dd>${items.length} 条</dd></div><div><dt>置顶通知</dt><dd>${items.filter(x => x.pinned).length} 条</dd></div></dl></div></aside></div>`;
    body.querySelector('#notice-search').addEventListener('input', event => { query = event.target.value; const caret = event.target.selectionStart; draw(); const input = body.querySelector('#notice-search'); input.focus(); input.setSelectionRange(caret, caret); });
    body.querySelector('#notice-clear-category').addEventListener('click', () => { category = ''; draw(); });
    body.querySelectorAll('[data-cat]').forEach(btn => btn.addEventListener('click', () => { category = btn.dataset.cat; draw(); }));
    body.querySelectorAll('[data-open]').forEach(btn => btn.addEventListener('click', () => showNotice(items.find(x => x.announcement_id === Number(btn.dataset.open)))));
    body.querySelectorAll('[data-edit-notice]').forEach(btn => btn.addEventListener('click', e => { e.stopPropagation(); editNotice(items.find(x => x.announcement_id === Number(btn.dataset.editNotice))); }));
  }
  function card(x) {
    return `<article class="se-notice-card${x.pinned ? ' pinned' : ''}" data-card="${x.announcement_id}"><div class="se-notice-meta">${x.pinned ? statusBadge('置顶', 'red') : ''}${statusBadge(x.category, TONE[x.category] || 'blue')}${manager ? statusBadge(ROLE_LABEL[x.target_role] || x.target_role, 'gray') : ''}<time>${esc(formatDateTime(x.published_at))}</time></div><h2>${esc(x.title)}</h2><p>${esc(x.content)}</p><footer><span>${icon('user', 14)}${esc(x.publisher_name || '教务处')}</span><div>${manager ? `<button class="btn btn-ghost btn-sm" data-edit-notice="${x.announcement_id}">${icon('edit', 14)}编辑</button>` : ''}<button class="btn btn-soft btn-sm" data-open="${x.announcement_id}">查看全文${icon('arrowRight', 14)}</button></div></footer></article>`;
  }
  function showNotice(x) {
    openModal({ title: x.title, subtitle: `${x.category} · ${x.publisher_name || '教务处'} · ${formatDateTime(x.published_at)}`, iconName: 'megaphone', size: 'lg', body: `<div class="se-article"><p>${esc(x.content)}</p></div><div class="notice" style="margin-top:18px">${icon('info', 17)}<span>发布对象：${esc(ROLE_LABEL[x.target_role] || x.target_role || '全体师生')}${x.pinned ? ' · 本条通知已置顶' : ''}</span></div>`, footer: `<button class="btn btn-primary" data-modal-close>我知道了</button>` });
  }
  function localInput(iso) { const d = iso ? new Date(iso) : new Date(); if (Number.isNaN(d.getTime())) return ''; const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; }
  function editNotice(x) {
    if (!manager) return;
    const fields = [
      { name: 'title', label: '通知标题', required: true, full: true, placeholder: '简明说明通知事项，最多 100 字' },
      { name: 'category', label: '通知分类', type: 'select', required: true, options: [...new Set([...NOTICE_CATEGORIES, ...items.map(n => n.category), x?.category].filter(Boolean))].map(v => ({ value: v, label: v })) },
      { name: 'target_role', label: '发布对象', type: 'select', required: true, options: Object.entries(ROLE_LABEL).map(([value, label]) => ({ value, label })) },
      { name: 'published_at', label: '发布时间', type: 'datetime-local', required: true },
      { name: 'content', label: '正文', type: 'textarea', required: true, full: true, rows: 7, placeholder: '说明事项、时间节点、办理方式与咨询渠道' },
      { name: 'pinned', label: '置顶此通知', type: 'checkbox', full: true },
    ];
    const initial = x ? { ...x, published_at: localInput(x.published_at) } : { category: '教务通知', target_role: 'all', published_at: localInput() };
    openForm({ title: x ? '编辑通知' : '发布通知', subtitle: '通知将立即送达所选角色', iconName: 'megaphone', fields, initial, submitText: x ? '保存修改' : '立即发布', onSubmit: body => {
      const payload = { ...body, published_at: new Date(body.published_at).toISOString() };
      return api(x ? `/api/announcements/${x.announcement_id}` : '/api/announcements', { method: x ? 'PUT' : 'POST', body: payload });
    }, onSuccess: load });
  }
  load();
}
