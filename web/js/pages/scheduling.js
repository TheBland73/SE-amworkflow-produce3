/* 教学班与排课：教务角色查看/维护教学班与周课表，自动检查教师、教室和学生冲突。 */
import { api, icon, esc, state } from '../core.js';
import { openForm, emptyState, loadingPanel, errorPanel, statusBadge, canAdmin, WEEKDAYS } from './ui-kit.js';

export async function renderScheduling(root) {
  const manager = canAdmin(state.user.role);
  let active = 'classes', classes = [], schedules = [], teachers = [], rooms = [], catalog = [], seq = 0, loadedTerms = new Set();
  root.innerHTML = `<header class="page-head"><div><h1 class="page-title">教学班与排课</h1><p class="page-desc">${manager ? '维护开课教学班并编排周课表；系统在写入前校验三类冲突。' : '查看教学班运行状态与全校周课表（当前角色为只读）。'}</p></div><div class="page-actions">${manager ? `<button class="btn btn-primary" id="sch-add">${icon('plus', 16)}<span id="sch-add-label">新增教学班</span></button>` : ''}<button class="btn btn-outline" id="sch-refresh">${icon('refresh', 16)}刷新</button></div></header>
    <div class="se-tabs-wrap"><div class="tabs" role="tablist" aria-label="排课管理分类"><button type="button" class="tab active" data-sch-tab="classes">${icon('layers', 15)}教学班</button><button type="button" class="tab" data-sch-tab="schedules">${icon('calendar', 15)}周课表</button></div></div><div id="sch-body">${loadingPanel('正在读取教学运行数据…')}</div>`;
  const body = root.querySelector('#sch-body'); const addBtn = root.querySelector('#sch-add');
  root.querySelector('#sch-refresh').addEventListener('click', load);
  addBtn?.addEventListener('click', () => active === 'classes' ? editClass(null) : addSchedule());
  root.querySelectorAll('[data-sch-tab]').forEach(b => b.addEventListener('click', () => setTab(b.dataset.schTab)));
  function setTab(tab) { active = tab; root.querySelectorAll('[data-sch-tab]').forEach(b => { const on = b.dataset.schTab === tab; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); }); const label = root.querySelector('#sch-add-label'); if (label) label.textContent = tab === 'classes' ? '新增教学班' : '新增排课'; draw(); }

  async function load() {
    const mine = ++seq; body.innerHTML = loadingPanel('正在读取教学运行数据…');
    try {
      const [c, s, r] = await Promise.all([api('/api/teaching/classes?term=2026-fall'), api('/api/schedules?term=2026-fall'), api('/api/classrooms')]);
      if (mine !== seq || state.page !== 'scheduling') return;
      classes = c.items || []; teachers = c.teachers || []; schedules = s.items || []; rooms = r.items || []; draw();
    } catch (err) { if (mine !== seq) return; body.innerHTML = errorPanel(err, 'sch-retry'); body.querySelector('#sch-retry')?.addEventListener('click', load); }
  }
  function draw() {
    if (active === 'schedules') return drawSchedule();
    const totalSeats = classes.reduce((a, c) => a + Number(c.capacity), 0); const totalEnrolled = classes.reduce((a, c) => a + Number(c.student_count), 0);
    const avg = classes.filter(c => c.average_score != null); const mean = avg.length ? (avg.reduce((a, c) => a + Number(c.average_score), 0) / avg.length).toFixed(1) : '—';
    body.innerHTML = `<div class="stats-grid se-stat-row"><div class="stat-card"><div class="stat-top"><span class="stat-label">教学班总数</span><span class="stat-icon blue">${icon('layers', 19)}</span></div><div class="stat-value">${classes.length}<small> 个</small></div><div class="stat-foot">2026 秋季学期</div></div><div class="stat-card"><div class="stat-top"><span class="stat-label">选课学生人次</span><span class="stat-icon teal">${icon('users', 19)}</span></div><div class="stat-value">${totalEnrolled}<small> 人次</small></div><div class="stat-foot">容量使用率 ${totalSeats ? (totalEnrolled / totalSeats * 100).toFixed(1) : 0}%</div></div><div class="stat-card"><div class="stat-top"><span class="stat-label">待录入 / 审核成绩</span><span class="stat-icon amber">${icon('chart', 19)}</span></div><div class="stat-value">${classes.reduce((a, c) => a + Math.max(0, Number(c.student_count) - Number(c.grade_count)), 0)}<small> 份</small></div><div class="stat-foot">依据学生人数与已录成绩差估算</div></div><div class="stat-card"><div class="stat-top"><span class="stat-label">教学班平均成绩</span><span class="stat-icon violet">${icon('award', 19)}</span></div><div class="stat-value">${mean}</div><div class="stat-foot">已录入成绩的加权参考值</div></div></div>
      <div class="table-card">${classes.length ? `<div class="table-scroll"><table class="data-table"><thead><tr><th>教学班</th><th>课程</th><th>任课教师</th><th>容量</th><th>成绩概览</th><th>排课时段</th>${manager ? '<th></th>' : ''}</tr></thead><tbody>${classes.map(c => `<tr><td><span class="cell-primary mono">${esc(c.class_code)}</span><span class="cell-sub">${esc(c.term)} · 教室 ${esc(c.room || '未指定')}</span></td><td><strong>${esc(c.course_name)}</strong><span class="cell-sub">${esc(c.course_code)} · ${c.credit} 学分 · ${esc(c.category)}</span></td><td>${esc(c.teacher_name)}</td><td><strong>${c.student_count}</strong> / ${c.capacity}<div class="se-mini-progress"><i style="width:${Math.min(100, c.student_count / c.capacity * 100)}%"></i></div>${c.student_count >= c.capacity ? statusBadge('已满员', 'amber') : ''}</td><td><strong>${c.average_score ?? '—'}</strong>${c.average_score != null ? ' 均分' : ''}<span class="cell-sub">已录 ${c.grade_count} 份成绩</span></td><td>${(c.schedules || []).length ? c.schedules.slice(0, 3).map(s => `<span class="se-slot-tag">${WEEKDAYS[s.weekday]} ${s.period_start}–${s.period_end}节 · ${esc(s.room || c.room)}</span>`).join('') : '<span class="se-muted">尚未排课</span>'}</td>${manager ? `<td class="td-actions"><button class="btn btn-ghost btn-sm" data-edit-class="${c.class_id}">${icon('edit', 14)}编辑</button></td>` : ''}</tr>`).join('')}</tbody></table></div>` : emptyState('layers', '暂无教学班', '当前学期没有可查看的教学班记录。')}</div>`;
    body.querySelectorAll('[data-edit-class]').forEach(b => b.addEventListener('click', () => editClass(classes.find(c => c.class_id === Number(b.dataset.editClass)))));
  }

  function drawSchedule() {
    const items = schedules.filter(s => s.term === '2026-fall');
    body.innerHTML = `<div class="se-schedule-layout"><section class="panel se-week-panel"><div class="panel-head"><h2 class="panel-title">${icon('calendar', 17)}2026 秋季学期周课表</h2><div class="se-legend"><span><i class="dot blue"></i>已排课程</span><span><i class="dot amber"></i>注意时段重叠</span></div></div><div class="table-scroll"><div class="se-week"><div class="se-corner">节次 / 星期</div>${[1, 2, 3, 4, 5, 6, 7].map(d => `<div class="se-day-head">${WEEKDAYS[d]}</div>`).join('')}${Array.from({ length: 6 }, (_, idx) => { const p = idx * 2 + 1; return [1, 2, 3, 4, 5, 6, 7].map(d => { const slots = items.filter(s => s.weekday === d && s.period_start >= p && s.period_start < p + 2); return `<div class="se-week-cell" data-period="${p}"><span class="se-period-no">${d === 1 ? `第${p}–${p + 1}节` : ''}</span>${slots.map(s => `<div class="se-slot${s.conflict ? ' conflict' : ''}" title="${esc(s.class_code)} · 第${s.period_start}–${s.period_end}节 · ${esc(s.room || '待定')}"><strong>${esc(s.course_name)}</strong><span>${esc(s.class_code)}</span><small>${esc(s.teacher_name)} · ${esc(s.room || '待定')} · ${s.period_start}–${s.period_end}节</small></div>`).join('')}</div>`; }).join(''); }).join('')}</div></div><div class="table-footer"><span>共 ${items.length} 个排课时段 · 每格显示两节时段</span><span>教师、教室、学生三类冲突在保存时校验</span></div></section>
      <aside class="panel se-free-rooms"><div class="panel-head"><h2 class="panel-title">${icon('mapPin', 17)}教室资源</h2></div><div class="panel-body"><p class="se-muted">排课时可优先选择以下教学场地，避免同一时段教室占用。</p><div class="se-room-list">${rooms.map(r => `<div><strong>${esc(r.name)}</strong><span>${esc(r.building)} · ${r.capacity} 座 · ${esc(r.kind)}</span></div>`).join('') || '<span class="se-muted">暂无教室资源数据</span>'}</div></div></aside></div>`;
  }

  async function ensureRefs() {
    if (!catalog.length) { const a = await api('/api/catalog/courses'); catalog = a.items || []; if (!rooms.length) { const b = await api('/api/classrooms'); rooms = b.items || []; } }
  }
  async function editClass(x) {
    if (!manager) return; try { await ensureRefs(); } catch (err) { return; }
    const terms = [...new Set([...(x ? [x.term] : []), '2026-fall', '2025-spring'])];
    const fields = [
      { name: 'course_id', label: '课程', type: 'select', required: true, options: catalog.map(c => ({ value: c.course_id, label: `${c.course_code} · ${c.course_name}（${c.credit}学分）` })) },
      { name: 'class_code', label: '教学班编号', required: true, placeholder: '如 CS101-2026F-03', hint: '须全局唯一' },
      { name: 'term', label: '学期', type: 'select', required: true, options: terms.map(t => ({ value: t, label: t === '2026-fall' ? '2026-fall · 2026 秋季学期' : t })) },
      { name: 'teacher_id', label: '授课教师', type: 'select', required: true, options: teachers.map(t => ({ value: t.user_id, label: t.name })) },
      { name: 'capacity', label: '容量上限（人）', type: 'number', required: true, min: 1, max: 500, hint: x ? `当前已选 ${x.student_count} 人，容量不可低于已选人数` : '新建教学班已选人数为 0' },
      { name: 'room', label: '默认教室', required: true, placeholder: '如 C306', hint: `可用教室：${rooms.map(r => r.name).join('、')}` },
    ];
    openForm({ title: x ? `编辑教学班 · ${x.class_code}` : '新增教学班', subtitle: x ? `${x.course_name} · ${x.student_count} 名学生已选` : '完成开课信息后即可编排周课表', iconName: 'layers', fields, initial: x || { course_id: catalog[0]?.course_id, term: '2026-fall', teacher_id: teachers[0]?.user_id, capacity: 40, room: rooms[0]?.name || '' }, submitText: x ? '保存教学班' : '创建教学班', onSubmit: body => api(x ? `/api/teaching/classes/${x.class_id}` : '/api/teaching/classes', { method: x ? 'PUT' : 'POST', body }), onSuccess: load });
  }
  async function addSchedule() {
    if (!manager) return; if (!classes.length) await load();
    const fields = [
      { name: 'class_id', label: '教学班', type: 'select', required: true, full: true, options: classes.filter(c => c.term === '2026-fall').map(c => ({ value: c.class_id, label: `${c.class_code} · ${c.course_name} · ${c.teacher_name} · 当前 ${c.student_count} 人` })) },
      { name: 'weekday', label: '星期', type: 'select', required: true, options: [1, 2, 3, 4, 5, 6, 7].map(d => ({ value: d, label: WEEKDAYS[d] })) },
      { name: 'period_start', label: '开始节次', type: 'number', required: true, min: 1, max: 12, step: 1, default: 1 },
      { name: 'period_end', label: '结束节次', type: 'number', required: true, min: 1, max: 12, step: 1, default: 2 },
      { name: 'room', label: '上课教室', required: true, placeholder: '如 A101', hint: `可留空使用教学班默认教室；可用教室：${rooms.map(r => r.name).join('、')}` },
    ];
    openForm({ title: '新增排课时段', subtitle: '同一学期内，系统将阻止本班重叠、教师冲突、教室占用及学生课表冲突', iconName: 'calendarDays', fields, initial: { class_id: classes.find(c => c.term === '2026-fall')?.class_id, weekday: 1, period_start: 1, period_end: 2, room: '' }, submitText: '校验并保存', onSubmit: body => api('/api/schedules', { method: 'POST', body }), onSuccess: load });
  }
  load();
}
