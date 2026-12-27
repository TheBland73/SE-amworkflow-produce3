/* 教务资源：课程库、学籍、教室、教材与培养方案。列表与写操作均直连后端。 */
import { api, icon, esc, state } from '../core.js';
import { openForm, emptyState, loadingPanel, errorPanel, table, statusBadge, canAcademic, canAdmin } from './ui-kit.js';

const STUDENT_STATUS = { ACTIVE: ['在籍', 'green'], EXCHANGE: ['交流学习', 'blue'], GRADUATED: ['已毕业', 'violet'], SUSPENDED: ['休学', 'amber'] };
const TAB_DEF = {
  catalog: { label: '课程库', icon: 'bookOpen', placeholder: '搜索课程号或课程名称' },
  programs: { label: '培养方案', icon: 'cap' },
  students: { label: '学籍档案', icon: 'users', placeholder: '搜索学号或姓名' },
  classrooms: { label: '教室资源', icon: 'mapPin', placeholder: '筛选教学楼或教室' },
  textbooks: { label: '教材清单', icon: 'book', placeholder: '搜索书名、ISBN 或课程' },
};

export async function renderAcademic(root, ctx = {}) {
  const role = state.user.role;
  const editable = canAcademic(role); const roomsEditable = canAdmin(role);
  const tabs = role === 'student' || role === 'teacher' ? ['catalog', 'programs', 'classrooms', 'textbooks'] : ['students', 'catalog', 'classrooms', 'textbooks', 'programs'];
  let active = tabs[0], keyword = '', meta = { colleges: [], majors: [] }, selectedMajor = '', rows = [], catalog = [];
  let loadSeq = 0;
  root.innerHTML = `<header class="page-head"><div><h1 class="page-title">教务资源</h1><p class="page-desc">课程、学籍、教学条件与培养方案，一处查看与维护。</p></div><div class="page-actions"><button class="btn btn-outline" id="acad-refresh">${icon('refresh', 16)}同步最新数据</button></div></header>
    <div class="se-tabs-wrap"><div class="tabs" role="tablist" aria-label="教务资源分类">${tabs.map(k => `<button type="button" class="tab" role="tab" data-atab="${k}">${icon(TAB_DEF[k].icon, 15)}${TAB_DEF[k].label}</button>`).join('')}</div></div>
    <div id="acad-tools"></div><div id="acad-content">${loadingPanel()}</div>`;
  const tools = root.querySelector('#acad-tools'); const content = root.querySelector('#acad-content');
  try { meta = await api('/api/academic/meta'); } catch (err) { content.innerHTML = errorPanel(err); return; }
  if (state.page !== 'academic') return;
  root.querySelector('#acad-refresh').addEventListener('click', () => load());
  root.querySelectorAll('[data-atab]').forEach(btn => btn.addEventListener('click', () => { active = btn.dataset.atab; keyword = ''; selectedMajor = ''; renderTools(); load(); }));

  function renderTools() {
    root.querySelectorAll('[data-atab]').forEach(b => { const on = b.dataset.atab === active; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); });
    const def = TAB_DEF[active];
    tools.innerHTML = `<div class="filter-bar se-toolbar">${def.placeholder ? `<div class="se-search">${icon('search', 16)}<input type="search" id="acad-search" value="${esc(keyword)}" placeholder="${def.placeholder}" aria-label="${def.placeholder}"></div><button class="btn btn-primary btn-sm" id="acad-query">查询</button>` : ''}
      ${active === 'programs' && role !== 'student' ? `<label class="se-inline-select">专业 <select id="acad-major">${meta.majors.map(m => `<option value="${m.major_id}"${String(m.major_id) === String(selectedMajor) ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>` : ''}
      ${active !== 'programs' && active !== 'classrooms' && active !== 'catalog' || active === 'classrooms' ? '</div>' : '</div>'}
      <span class="filter-count" id="acad-count"></span>`;
    // filter-count 位于筛选栏内部，移动到同级末尾以保持布局。
    const count = tools.querySelector('#acad-count'); const bar = tools.querySelector('.se-toolbar'); if (bar && count) { bar.appendChild(count); }
    tools.querySelector('#acad-query')?.addEventListener('click', () => { keyword = tools.querySelector('#acad-search').value.trim(); load(); });
    tools.querySelector('#acad-search')?.addEventListener('keydown', e => { if (e.key === 'Enter') { keyword = e.target.value.trim(); load(); } });
    tools.querySelector('#acad-major')?.addEventListener('change', e => { selectedMajor = e.target.value; keyword = ''; load(); });
  }

  async function load() {
    const seq = ++loadSeq; content.innerHTML = loadingPanel();
    const qs = new URLSearchParams();
    if (active === 'students') { qs.set('page_size', '100'); if (keyword) qs.set('keyword', keyword); }
    if (active === 'catalog') { if (keyword) qs.set('keyword', keyword); }
    if (active === 'classrooms' || active === 'textbooks') { if (keyword) qs.set('keyword', keyword); }
    if (active === 'programs' && selectedMajor) qs.set('major_id', selectedMajor);
    const path = { students: '/api/students', catalog: '/api/catalog/courses', classrooms: '/api/classrooms', textbooks: '/api/textbooks', programs: '/api/programs/requirements' }[active];
    try {
      let payload = await api(path + (qs.toString() ? `?${qs}` : ''));
      if (seq !== loadSeq || state.page !== 'academic') return;
      if (active === 'classrooms' && keyword) {
        const kw = keyword.toLowerCase(); payload = { ...payload, items: payload.items.filter(x => [x.name, x.building, x.kind, x.equipment].join(' ').toLowerCase().includes(kw)) };
      }
      rows = payload.items || []; content.innerHTML = active === 'programs' ? programsView(payload) : tableView(payload);
      const cnt = tools.querySelector('#acad-count'); if (cnt) cnt.textContent = `共 ${rows.length} 条${keyword ? ` · 关键词“${keyword}”` : ''}`;
      bindActions();
    } catch (err) {
      if (seq !== loadSeq) return; content.innerHTML = errorPanel(err, 'acad-retry'); content.querySelector('#acad-retry')?.addEventListener('click', load);
    }
  }

  function tableView(payload) {
    if (active === 'students') {
      const headers = ['学生', '学院 / 专业', '年级', '学籍状态', '选课', '已发布均分', ''];
      const rs = rows.map(x => `<tr><td><span class="cell-primary">${esc(x.name)}</span><span class="cell-sub">${esc(x.student_no)}${x.username ? ` · ${esc(x.username)}` : ''}</span></td><td>${esc(x.college_name)}<span class="cell-sub">${esc(x.major_name)}</span></td><td>${esc(x.grade)} 级</td><td>${statusBadge(STUDENT_STATUS[x.status]?.[0] || x.status, STUDENT_STATUS[x.status]?.[1] || 'gray')}</td><td>${x.course_count} 门</td><td><strong>${x.average_score ?? '—'}</strong></td><td class="td-actions">${editable && (role !== 'college_admin' || Number(x.college_id) === Number(state.user.college_id)) ? `<button class="btn btn-ghost btn-sm" data-edit="${x.student_id}">${icon('edit', 14)}编辑</button>` : ''}</td></tr>`);
      return table(headers, rs, '没有找到匹配的学生档案。');
    }
    if (active === 'catalog') {
      const rs = rows.map(x => `<tr><td><span class="cell-primary">${esc(x.course_name)}</span><span class="cell-sub">${esc(x.course_code)} · ${esc(x.category)}</span></td><td><strong>${x.credit}</strong> 学分</td><td>${esc(x.college_name)}</td><td>${x.class_count} 个<span class="cell-sub">${x.enrolled_total} 人次选课</span></td><td>${x.textbook_count} 本</td><td class="td-actions">${editable ? `<button class="btn btn-ghost btn-sm" data-edit="${x.course_id}">${icon('edit', 14)}编辑</button>` : ''}</td></tr>`);
      return table(['课程', '学分', '开课学院', '教学班 / 选课', '教材', ''], rs, '课程库暂无匹配课程。');
    }
    if (active === 'classrooms') {
      const rs = rows.map(x => `<tr><td><span class="cell-primary">${esc(x.name)}</span><span class="cell-sub">${esc(x.kind)}</span></td><td>${esc(x.building)}</td><td><strong>${x.capacity}</strong> 座</td><td>${esc(x.equipment || '—')}</td><td class="td-actions">${roomsEditable ? `<button class="btn btn-ghost btn-sm" data-edit="${x.room_id}">${icon('edit', 14)}编辑</button>` : ''}</td></tr>`);
      return table(['教室', '教学楼', '容量', '设施配置', ''], rs, '暂无符合条件的教室。');
    }
    if (active === 'textbooks') {
      const rs = rows.map(x => `<tr><td><span class="cell-primary">${esc(x.title)}</span><span class="cell-sub">${esc(x.author || '作者未登记')} · ${esc(x.publisher || '出版社未登记')}</span></td><td>${esc(x.course_name)}<span class="cell-sub">${esc(x.course_code)}</span></td><td class="mono">${esc(x.isbn)}</td><td>${esc(x.edition || '—')}</td><td>¥ ${Number(x.price).toFixed(2)}</td><td><span class="badge ${Number(x.stock) > 0 ? 'green' : 'amber'}">${x.stock} 册</span></td><td class="td-actions">${roomsEditable ? `<button class="btn btn-ghost btn-sm" data-edit="${x.textbook_id}">${icon('edit', 14)}编辑</button>` : ''}</td></tr>`);
      return table(['教材', '对应课程', 'ISBN', '版次', '定价', '库存', ''], rs, '教材清单暂无匹配记录。');
    }
    return '';
  }

  function programsView(data) {
    if (data.major_id) selectedMajor = String(data.major_id);
    const p = data.progress || {}; const sel = tools.querySelector('#acad-major'); if (sel && selectedMajor) sel.value = selectedMajor;
    const summary = `<section class="se-progress-strip panel"><div>${icon('cap', 24)}<div><span>专业培养方案</span><strong>${esc(data.majors?.find(m => String(m.major_id) === String(data.major_id))?.name || '当前专业')}</strong></div></div>
      <div class="se-progress-metrics"><div><span>应修学分</span><b>${p.required_credits ?? '—'}</b></div><div><span>已获学分</span><b class="green">${p.earned_credits ?? '—'}</b></div><div><span>达成进度</span><b>${p.rate ?? 0}%</b></div><div><span>通过 / 已修</span><b>${p.passed ?? '—'} / ${p.total ?? '—'}</b></div></div>
      <div class="se-meter" aria-label="培养方案达成度"><i style="width:${Math.min(100, Number(p.rate) || 0)}%"></i></div></section>`;
    const rs = rows.map(x => `<tr><td>${statusBadge(x.requirement_type, x.requirement_type === '必修' ? 'blue' : x.requirement_type === '实践' ? 'amber' : 'violet')}</td><td><span class="cell-primary">${esc(x.course_name)}</span><span class="cell-sub">${esc(x.course_code)}</span></td><td>${esc(x.category)}</td><td><strong>${x.credit}</strong> 学分</td><td>${x.min_credit} 学分</td></tr>`);
    const add = roomsEditable ? `<div class="se-section-head"><p>共 ${rows.length} 门课程纳入培养方案${p.total !== undefined ? '，学生完成情况按已发布且总分不低于 60 分的成绩统计。' : '；成绩发布后自动更新达成度。'}</p><button class="btn btn-primary btn-sm" id="add-req">${icon('plus', 14)}纳入课程</button></div>` : '';
    return `<div class="se-stack">${summary}${add}<div class="table-card">${rs.length ? table(['模块', '课程', '课程性质', '课程学分', '最低要求'], rs) : emptyState('cap', '尚无课程要求', '该专业培养方案尚未录入课程模块。')}</div></div>`;
  }

  function bindActions() {
    if (active === 'programs') { content.querySelector('#add-req')?.addEventListener('click', addRequirement); return; }
    content.querySelectorAll('[data-edit]').forEach(btn => btn.addEventListener('click', () => {
      const id = Number(btn.dataset.edit); const item = rows.find(x => Number(x.student_id ?? x.course_id ?? x.room_id ?? x.textbook_id) === id);
      if (!item) return;
      if (active === 'students') editStudent(item); else if (active === 'catalog') editCourse(item); else if (active === 'classrooms') editClassroom(item); else editTextbook(item);
    }));
  }

  const opts = (items, value, label) => items.map(x => ({ value: x[value], label: label(x) }));
  function editStudent(x) {
    const fields = [
      { name: 'student_no', label: '学号', required: true, placeholder: '如 2024001' }, { name: 'name', label: '姓名', required: true },
      { name: 'college_id', label: '所属学院', type: 'select', required: true, options: opts(meta.colleges, 'college_id', m => m.name) },
      { name: 'major_id', label: '专业', type: 'select', required: true, options: opts(meta.majors, 'major_id', m => m.name) },
      { name: 'grade', label: '年级', type: 'number', required: true, min: 2000, max: 2100 },
      { name: 'status', label: '学籍状态', type: 'select', required: true, options: Object.entries(STUDENT_STATUS).map(([value, [label]]) => ({ value, label })) },
    ];
    const initial = x; let sid = x.student_id;
    openForm({ title: `编辑学籍 · ${x.name}`, subtitle: `${x.student_no} · 修改将写入审计日志`, iconName: 'users', fields, initial, submitText: '保存学籍', onSubmit: body => api(`/api/students/${x.student_id}`, { method: 'PUT', body: { ...body, reason: '教务资源页更新学籍信息' } }), onSuccess: load });
  }
  function editCourse(x) {
    const fields = [
      { name: 'course_code', label: '课程号', required: true, placeholder: '字母、数字、横线或下划线' }, { name: 'course_name', label: '课程名称', required: true },
      { name: 'credit', label: '学分', type: 'number', required: true, min: 1, max: 12, step: 1, hint: '已有学生选课的课程不能修改学分' },
      { name: 'category', label: '课程性质', type: 'select', required: true, options: ['必修', '选修', '通识', '实践'].map(v => ({ value: v, label: v })) },
      { name: 'college_id', label: '开课学院', type: 'select', required: true, options: opts(meta.colleges, 'college_id', m => m.name) },
    ];
    openForm({ title: `编辑课程 · ${x.course_name}`, subtitle: x.course_code, iconName: 'bookOpen', fields, initial: x, submitText: '保存课程', onSubmit: body => api(`/api/catalog/courses/${x.course_id}`, { method: 'PUT', body }), onSuccess: load });
  }
  function editClassroom(x) {
    const fields = [
      { name: 'name', label: '教室名称', required: true }, { name: 'building', label: '教学楼', required: true },
      { name: 'capacity', label: '容量（座）', type: 'number', required: true, min: 1, max: 1000 }, { name: 'kind', label: '教室类型', required: true, placeholder: '普通教室 / 智慧教室 / 实验室' },
      { name: 'equipment', label: '设施配置', type: 'textarea', full: true, rows: 2 },
    ];
    openForm({ title: `编辑教室 · ${x.name}`, subtitle: '容量将作为排课参考', iconName: 'mapPin', fields, initial: x, submitText: '保存教室', onSubmit: body => api(`/api/classrooms/${x.room_id}`, { method: 'PUT', body }), onSuccess: load });
  }
  async function editTextbook(x) {
    if (!catalog.length) { try { catalog = (await api('/api/catalog/courses')).items || []; } catch (err) { return; } }
    const fields = [
      { name: 'course_id', label: '对应课程', type: 'select', required: true, options: opts(catalog, 'course_id', c => `${c.course_code} · ${c.course_name}`) },
      { name: 'title', label: '教材名称', required: true, full: true, placeholder: '教材全称' },
      { name: 'isbn', label: 'ISBN', required: true, placeholder: '978-…' }, { name: 'edition', label: '版次', placeholder: '如 第三版' },
      { name: 'author', label: '作者 / 编者' }, { name: 'publisher', label: '出版社' },
      { name: 'price', label: '单价（元）', type: 'number', required: true, min: 0, step: 0.01 }, { name: 'stock', label: '库存（册）', type: 'number', required: true, min: 0, step: 1 },
    ];
    openForm({ title: `编辑教材 · ${x.title}`, subtitle: x.course_name, iconName: 'book', fields, initial: x, submitText: '保存教材', onSubmit: body => api(`/api/textbooks/${x.textbook_id}`, { method: 'PUT', body }), onSuccess: load });
  }
  async function addRequirement() {
    if (!catalog.length) { try { catalog = (await api('/api/catalog/courses')).items || []; } catch (err) { return; } }
    const fields = [
      { name: 'major_id', label: '专业', type: 'select', required: true, options: opts(meta.majors, 'major_id', m => m.name) },
      { name: 'course_id', label: '课程', type: 'select', required: true, options: opts(catalog, 'course_id', c => `${c.course_code} · ${c.course_name}（${c.credit}学分）`) },
      { name: 'requirement_type', label: '课程模块', type: 'select', required: true, options: ['必修', '选修', '实践', '通识'].map(v => ({ value: v, label: v })), hint: '最低学分默认取课程学分，同一专业不可重复纳入同一门课' },
    ];
    openForm({ title: '纳入培养方案', subtitle: '为专业增加课程模块要求', iconName: 'cap', size: '', fields, initial: { major_id: selectedMajor || meta.majors[0]?.major_id }, submitText: '保存要求', onSubmit: body => api('/api/programs/requirements', { method: 'POST', body }), onSuccess: load });
  }

  renderTools(); load();
}
