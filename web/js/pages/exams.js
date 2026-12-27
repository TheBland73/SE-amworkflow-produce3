/* 考试安排：学生与教师只看到与本人相关的场次；教务角色查看全校并维护。 */
import { api, icon, esc, state } from '../core.js';
import { openForm, emptyState, loadingPanel, errorPanel, statusBadge, canAdmin } from './ui-kit.js';

const EXAM_STATE = { SCHEDULED: ['待举行', 'blue'], ONGOING: ['进行中', 'green'], FINISHED: ['已结束', 'gray'], CANCELLED: ['已取消', 'red'] };

export async function renderExams(root) {
  const role = state.user.role; const manager = canAdmin(role);
  let items = [], today = '', statusFilter = 'ALL', keyword = '', seq = 0;
  root.innerHTML = `<header class="page-head"><div><h1 class="page-title">${role === 'student' ? '我的考试' : role === 'teacher' ? '监考与考试安排' : '考试安排'}</h1><p class="page-desc">${role === 'student' ? '依据已选课程生成的考试日程，请提前确认时间、地点与考场规则。' : role === 'teacher' ? '本人授课课程的考试监考安排。' : '全校考试日程与考场资源，冲突检查与变更全程留痕。'}</p></div><div class="page-actions">${manager ? `<button class="btn btn-primary" id="exam-add">${icon('plus', 16)}新增考试</button>` : ''}<button class="btn btn-outline" id="exam-refresh">${icon('refresh', 16)}刷新</button></div></header><div id="exam-body">${loadingPanel('正在编排考试日程…')}</div>`;
  const body = root.querySelector('#exam-body');
  root.querySelector('#exam-refresh').addEventListener('click', load); root.querySelector('#exam-add')?.addEventListener('click', () => editExam(null));

  async function load() {
    const mine = ++seq; body.innerHTML = loadingPanel('正在编排考试日程…');
    try {
      const payload = await api('/api/exams'); if (mine !== seq || state.page !== 'exams') return;
      items = payload.items || []; today = payload.today || ''; draw();
    } catch (err) { if (mine !== seq) return; body.innerHTML = errorPanel(err, 'exam-retry'); body.querySelector('#exam-retry')?.addEventListener('click', load); }
  }
  function draw() {
    const upcoming = items.filter(x => x.status === 'SCHEDULED' || x.status === 'ONGOING').length;
    const rooms = new Set(items.filter(x => x.status !== 'CANCELLED').map(x => x.room).filter(Boolean)).size;
    const next = [...items].filter(x => x.status === 'SCHEDULED').sort((a, b) => `${a.exam_date} ${a.start_time}`.localeCompare(`${b.exam_date} ${b.start_time}`))[0];
    const k = keyword.toLowerCase();
    const filtered = items.filter(x => (statusFilter === 'ALL' || x.status === statusFilter) && (!k || `${x.course_name} ${x.course_code} ${x.name} ${x.room} ${x.invigilator} ${x.class_code}`.toLowerCase().includes(k))).sort((a, b) => `${a.exam_date} ${a.start_time}`.localeCompare(`${b.exam_date} ${b.start_time}`));
    body.innerHTML = `<div class="stats-grid se-stat-row">
      <div class="stat-card"><div class="stat-top"><span class="stat-label">${role === 'student' || role === 'teacher' ? '相关考试' : '考试总场次'}</span><span class="stat-icon blue">${icon('clipboard', 19)}</span></div><div class="stat-value">${items.length}<small> 场</small></div><div class="stat-foot">${role === 'student' ? '已选课程考试' : role === 'teacher' ? '本人教学班考试' : '含全部状态记录'}</div></div>
      <div class="stat-card"><div class="stat-top"><span class="stat-label">待举行 / 进行中</span><span class="stat-icon teal">${icon('calendarDays', 19)}</span></div><div class="stat-value">${upcoming}<small> 场</small></div><div class="stat-foot">${next ? `最近一场 ${esc(next.exam_date)} ${esc(next.start_time)}` : '暂无后续场次'}</div></div>
      <div class="stat-card"><div class="stat-top"><span class="stat-label">使用考场</span><span class="stat-icon violet">${icon('mapPin', 19)}</span></div><div class="stat-value">${rooms}<small> 间</small></div><div class="stat-foot">已取消场次不计入</div></div>
      <div class="stat-card"><div class="stat-top"><span class="stat-label">当前日期</span><span class="stat-icon amber">${icon('clock', 19)}</span></div><div class="stat-value se-date-value">${esc(today || '—')}</div><div class="stat-foot">时间冲突与考场占用由教务端校验</div></div>
    </div>
    <div class="filter-bar"><div class="se-search">${icon('search', 16)}<input type="search" id="exam-search" value="${esc(keyword)}" placeholder="搜索课程、考试名称、考场或监考教师" aria-label="搜索考试"></div>
      <div class="se-choice-row" role="group" aria-label="按考试状态筛选">${[['ALL', '全部'], ...Object.entries(EXAM_STATE).map(([v, [l]]) => [v, l])].map(([v, l]) => `<button type="button" class="se-choice${statusFilter === v ? ' active' : ''}" data-status="${v}">${l}</button>`).join('')}</div><span class="filter-count">${filtered.length} 场</span></div>
    <div class="table-card">${filtered.length ? `<div class="table-scroll"><table class="data-table se-exam-table"><thead><tr><th>日期与时间</th><th>考试 / 课程</th><th>教学班</th><th>考场</th><th>监考</th><th>状态</th>${manager ? '<th></th>' : ''}</tr></thead><tbody>${filtered.map(x => examRow(x)).join('')}</tbody></table></div>` : emptyState('calendar', '没有符合条件的考试', statusFilter === 'ALL' && !keyword ? '当前暂无与你相关的考试安排。' : '请调整状态筛选或搜索关键词。')}</div>`;
    body.querySelector('#exam-search').addEventListener('input', e => { keyword = e.target.value; const pos = e.target.selectionStart; draw(); const input = body.querySelector('#exam-search'); input.focus(); input.setSelectionRange(pos, pos); });
    body.querySelectorAll('[data-status]').forEach(b => b.addEventListener('click', () => { statusFilter = b.dataset.status; draw(); }));
    body.querySelectorAll('[data-exam-edit]').forEach(b => b.addEventListener('click', () => editExam(items.find(x => x.exam_id === Number(b.dataset.examEdit)))));
  }
  function examRow(x) {
    const [label, tone] = EXAM_STATE[x.status] || [x.status, 'gray'];
    return `<tr class="${x.exam_date === today ? 'se-today-row' : ''}"><td><span class="se-exam-date">${esc(x.exam_date)}</span><span class="cell-sub">${esc(x.start_time)}–${esc(x.end_time)}${x.exam_date === today ? ' · 今天' : ''}</span></td><td><span class="cell-primary">${esc(x.name)}</span><span class="cell-sub">${esc(x.course_code)} · ${esc(x.course_name)} · ${esc(x.exam_type)}</span></td><td>${esc(x.class_code)}</td><td><strong>${esc(x.room || '待定')}</strong></td><td>${esc(x.invigilator || '待定')}<span class="cell-sub">任课：${esc(x.teacher_name)}</span></td><td>${statusBadge(label, tone)}</td>${manager ? `<td class="td-actions"><button class="btn btn-ghost btn-sm" data-exam-edit="${x.exam_id}">${icon('edit', 14)}调整</button></td>` : ''}</tr>`;
  }
  async function editExam(x) {
    if (!manager) return;
    let classes = [], rooms = [];
    try { [classes, rooms] = await Promise.all([api('/api/teaching/classes?term=2026-fall').then(d => d.items || []), api('/api/classrooms').then(d => d.items || [])]); } catch (err) { return; }
    const fields = [
      { name: 'class_id', label: '教学班', type: 'select', required: true, options: classes.map(c => ({ value: c.class_id, label: `${c.class_code} · ${c.course_name}（${c.teacher_name}）` })) },
      { name: 'name', label: '考试名称', required: true, placeholder: '如 期末考试' },
      { name: 'exam_type', label: '考试类型', type: 'select', required: true, options: [...new Set([...(x?.exam_type ? [x.exam_type] : []), '期末考试', '期中考试', '阶段测验', '随堂测试', '上机', '考查', '模拟考试', '模考', '补考', '重修考试'])].map(v => ({ value: v, label: v })) },
      { name: 'status', label: '考试状态', type: 'select', required: true, options: Object.entries(EXAM_STATE).map(([value, [label]]) => ({ value, label })) },
      { name: 'exam_date', label: '考试日期', type: 'date', required: true }, { name: 'start_time', label: '开始时间', type: 'time', required: true }, { name: 'end_time', label: '结束时间', type: 'time', required: true },
      { name: 'room', label: '考场', required: true, options: null },
      { name: 'invigilator', label: '监考教师', hint: '填写监考人姓名；任课教师可同时监考' },
    ];
    // 考场允许任意校区教室，同时提供常用教室候选。
    fields[7] = { name: 'room', label: '考场', required: true, placeholder: '如 A101', hint: `可用教室：${rooms.map(r => r.name).join('、')}` };
    openForm({ title: x ? `调整考试 · ${x.course_name}` : '新增考试', subtitle: '同一考场或教学班在重叠时段不可重复安排', iconName: 'calendarDays', fields, initial: x || { class_id: classes[0]?.class_id, exam_type: '期末考试', status: 'SCHEDULED', exam_date: today, start_time: '09:00', end_time: '11:00' }, submitText: x ? '保存调整' : '发布考试', onSubmit: body => api(x ? `/api/exams/${x.exam_id}` : '/api/exams', { method: x ? 'PUT' : 'POST', body }), onSuccess: load });
  }
  load();
}
