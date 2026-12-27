import { state, api, icon, esc, badge, ENROLL_STATE, busy, toast, openModal, closeModal, formatDateTime } from '../core.js';

const WEEK = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const COLLEGE = { 1: '计算机学院', 2: '数学学院', 3: '外国语学院', 4: '教务处' };
const fmtSchedule = (s) => `${WEEK[s.weekday] || ''} ${s.period_start}-${s.period_end}节${s.room ? ` · ${s.room}` : ''}`;
const errText = (err) => {
  const d = err?.detail || {};
  if (err?.code === 'CREDIT_LIMIT_EXCEEDED') return `选课后将超过学分上限：当前 ${d.current_credit ?? '—'} 学分，本课 ${d.course_credit ?? '—'} 学分，上限 ${d.max_credit ?? '—'} 学分。`;
  if (err?.code === 'CLASS_FULL') return '该教学班名额已满，可尝试加入候补队列。';
  if (err?.code === 'ALREADY_ENROLLED') return '你已选修该教学班，无需重复操作。';
  return err?.message || '操作未成功，请稍后重试。';
};

export async function renderEnrollment(main, ctx) {
  const role = state.user.role;
  const student = role === 'student';
  const en = state.enrollment;
  if (en.view == null) en.view = 'grid';
  if (!en.tab) en.tab = 'all';
  let courses = [], mine = null, error = '';

  async function load() {
    error = '';
    try {
      const [c, m] = await Promise.all([
        api(`/api/courses?term=${encodeURIComponent(state.term)}`),
        student ? api('/api/enrollments/mine') : Promise.resolve(null),
      ]);
      courses = c?.items || []; mine = m;
      state.data.courses = courses; state.data.mine = m;
    } catch (err) { error = errText(err); }
  }
  await load();
  if (ctx.isStale()) return;

  function staffRows() {
    let rows = courses;
    if (role === 'teacher') rows = rows.filter(c => Number(c.teacher_id) === Number(state.user.user_id));
    const q = (en.filter || '').trim().toLowerCase();
    return rows.filter(c => !q || [c.course_name, c.course_code, c.class_code, c.teacher_name].some(v => String(v || '').toLowerCase().includes(q)));
  }
  function filtered() {
    const q = (en.filter || '').trim().toLowerCase();
    const waitIds = new Set((mine?.waitlist || []).map(w => Number(w.class_id)));
    return courses.filter(c => {
      if (q && ![c.course_name, c.course_code, c.class_code, c.teacher_name].some(v => String(v || '').toLowerCase().includes(q))) return false;
      if (en.college && Number(c.college_id) !== Number(en.college)) return false;
      if (en.credit && Number(c.credit) !== Number(en.credit)) return false;
      if (en.status !== 'all' && c.status !== en.status) return false;
      if (en.tab === 'available' && c.status !== 'available') return false;
      if (en.tab === 'enrolled' && c.status !== 'enrolled') return false;
      if (en.tab === 'waitlist' && !waitIds.has(Number(c.class_id))) return false;
      return true;
    });
  }
  function courseCard(c) {
    const st = ENROLL_STATE[c.status] || { label: c.status || '未知', tone: 'gray' };
    const pct = Math.min(100, Math.round((Number(c.enrolled) / Math.max(1, Number(c.capacity))) * 100));
    const tone = ['blue', 'teal', 'amber', 'violet', 'rose'][(Number(c.course_code ? c.course_code.charCodeAt(0) : 0) + Number(c.credit)) % 5];
    let action = '';
    if (student) {
      if (c.status === 'available') action = `<button class="btn btn-primary btn-sm" data-act="enroll" data-id="${c.class_id}">${icon('plus', 14)}选课</button>`;
      else if (c.status === 'enrolled') action = `<button class="btn btn-outline btn-sm" data-act="drop" data-id="${c.class_id}">${icon('undo', 14)}退课</button>`;
      else if (c.status === 'full') action = `<button class="btn btn-soft btn-sm" data-act="waitlist" data-id="${c.class_id}">${icon('clock', 14)}加入候补</button>`;
      else if (c.status === 'waitlist') action = `<button class="btn btn-soft btn-sm" disabled>${icon('clock', 14)}候补中</button>`;
      else action = `<button class="btn btn-outline btn-sm" disabled>${c.status === 'time_conflict' ? '时间冲突' : '暂不可选'}</button>`;
    }
    return `<article class="course-card ${c.status === 'enrolled' ? 'is-enrolled' : ''}">
      <div class="cc-top"><div><div class="cc-code ${tone}"><span class="cat-dot"></span>${esc(c.course_code)} · ${esc(c.class_code)}</div><div class="cc-title">${esc(c.course_name)}</div></div>${badge(st.label, st.tone)}</div>
      <div class="cc-meta"><span>${icon('user', 14)}${esc(c.teacher_name)}</span><span>${icon('layers', 14)}${esc(c.category)} · ${esc(c.credit)} 学分</span><span>${icon('home', 14)}${esc(COLLEGE[c.college_id] || '教学单位')}</span></div>
      <div class="cc-schedule">${(c.schedule || []).map(s => `<span class="slot-chip">${icon('clock', 12)}${esc(fmtSchedule(s))}</span>`).join('') || '<span class="slot-chip">时间待定</span>'}</div>
      <div class="cc-spacer"></div>
      <div class="cc-seats"><div class="cc-seats-row"><span>教学班容量</span><span><strong>${esc(c.enrolled)}</strong> / ${esc(c.capacity)} 人 · 余 <span class="left">${Math.max(0, Number(c.capacity) - Number(c.enrolled))}</span> 席</span></div><div class="cap-bar"><span class="${pct >= 100 ? 'full' : pct >= 85 ? 'warn' : ''}" style="width:${pct}%"></span></div></div>
      <div class="cc-foot"><span class="cc-credit"><strong>${esc(c.credit)}</strong>学分 · ${esc(c.room || '教室待定')}</span>${action}</div>
    </article>`;
  }
  function rowsTable(list) {
    if (!list.length) return `<div class="table-card"><div class="empty-state"><div class="empty-illustration">${icon('bookOpen', 26)}</div><strong>没有符合条件的课程</strong><p>调整搜索关键词或筛选条件后再试。</p></div></div>`;
    return `<div class="table-card"><div class="table-scroll"><table class="data-table"><thead><tr><th>课程 / 教学班</th><th>教师</th><th>时间与地点</th><th>学分</th><th>容量</th><th>状态</th>${student ? '<th class="th-actions">操作</th>' : ''}</tr></thead><tbody>${list.map(c => {
      const st = ENROLL_STATE[c.status] || { label: c.status, tone: 'gray' };
      const pct = Math.min(100, Math.round(Number(c.enrolled) / Math.max(1, Number(c.capacity)) * 100));
      const action = !student ? '' : c.status === 'available' ? `<button class="btn btn-primary btn-sm" data-act="enroll" data-id="${c.class_id}">选课</button>` : c.status === 'enrolled' ? `<button class="btn btn-outline btn-sm" data-act="drop" data-id="${c.class_id}">退课</button>` : c.status === 'full' ? `<button class="btn btn-soft btn-sm" data-act="waitlist" data-id="${c.class_id}">加入候补</button>` : `<button class="btn btn-outline btn-sm" disabled>${c.status === 'waitlist' ? '候补中' : c.status === 'time_conflict' ? '时间冲突' : '不可选'}</button>`;
      return `<tr><td><span class="cell-primary">${esc(c.course_name)}</span><span class="cell-sub">${esc(c.course_code)} · ${esc(c.class_code)} · ${esc(c.category)}</span></td><td>${esc(c.teacher_name)}</td><td>${(c.schedule || []).map(s => `<span class="cell-sub" style="margin-top:0">${esc(fmtSchedule(s))}</span>`).join('') || '—'}</td><td>${esc(c.credit)}</td><td><div style="min-width:95px"><span style="font-size:12px">${esc(c.enrolled)} / ${esc(c.capacity)}</span><div class="cap-bar" style="margin-top:5px"><span class="${pct >= 100 ? 'full' : pct >= 85 ? 'warn' : ''}" style="width:${pct}%"></span></div></div></td><td>${badge(st.label, st.tone)}</td>${student ? `<td class="td-actions">${action}</td>` : ''}</tr>`;
    }).join('')}</tbody></table></div><div class="table-footer"><span>共 ${list.length} 个教学班 · 2026 秋季学期</span><span>数据来自教务服务实时查询</span></div></div>`;
  }

  function paint() {
    const title = student ? '选课中心' : role === 'teacher' ? '教学班级' : '课程与教学班';
    const desc = student ? '在感兴趣的课程与合适的课堂之间，做出从容的选择。' : '查看 2026 秋季学期开课安排、授课教师与教学班容量。';
    let body = '';
    if (error) {
      body = `<div class="panel empty-state"><div class="empty-illustration">${icon('alertCircle', 27)}</div><strong>课程数据暂时未能加载</strong><p>${esc(error)}</p><button class="btn btn-primary btn-sm" id="enroll-retry">${icon('refresh', 15)}重新加载</button></div>`;
      main.innerHTML = `<div class="page-head"><div><div class="eyebrow">教学运行 · 2026 秋季学期</div><h1 class="page-title">${title}</h1><p class="page-desc">${desc}</p></div></div>${body}`;
      main.querySelector('#enroll-retry')?.addEventListener('click', async () => { await load(); if (!ctx.isStale()) paint(); });
      return;
    }
    if (!student) {
      const rows = staffRows();
      main.innerHTML = `<div class="page-head"><div><div class="eyebrow">教学运行 · 2026 秋季学期</div><h1 class="page-title">${title}</h1><p class="page-desc">${desc}</p></div><div class="page-actions"><button class="btn btn-outline btn-sm" id="staff-refresh">${icon('refresh', 15)}刷新</button></div></div>
        <div class="filter-bar"><div class="search-field">${icon('search', 16)}<input id="staff-search" type="search" placeholder="搜索课程名称、代码、教师或教学班…" value="${esc(en.filter || '')}" aria-label="搜索课程"></div><span class="filter-count">显示 ${rows.length} 个教学班</span></div>${rowsTable(rows)}`;
      main.querySelector('#staff-search')?.addEventListener('input', e => { en.filter = e.target.value; paint(); const inp = main.querySelector('#staff-search'); inp?.focus(); inp?.setSelectionRange(inp.value.length, inp.value.length); });
      main.querySelector('#staff-refresh')?.addEventListener('click', async () => { await load(); if (!ctx.isStale()) paint(); });
      return;
    }
    const credits = Number(mine?.credit_total || 0), max = Number(mine?.max_credit || 20), pct = Math.min(100, Math.round(credits / Math.max(1, max) * 100));
    const circ = 2 * Math.PI * 42, dash = circ * (1 - pct / 100);
    const list = filtered();
    const waitCount = (mine?.waitlist || []).length;
    const tabs = [['all', '全部课程', courses.length], ['available', '可选课程', courses.filter(c => c.status === 'available').length], ['enrolled', '已选课程', (mine?.items || []).length], ['waitlist', '候补队列', waitCount]];
    const creditsOpts = [...new Set(courses.map(c => Number(c.credit)))].sort((a, b) => a - b);
    const selected = mine?.items || [];
    main.innerHTML = `<div class="page-head"><div><div class="eyebrow">教学运行 · 2026 秋季学期</div><h1 class="page-title">选课中心</h1><p class="page-desc">${desc}</p></div><div class="page-actions"><button class="btn btn-outline btn-sm" id="course-refresh">${icon('refresh', 15)}刷新课程</button></div></div>
      <div class="filter-bar">
        <div class="search-field">${icon('search', 16)}<input id="course-search" type="search" placeholder="搜索课程名称、课程代码或教师…" value="${esc(en.filter || '')}" aria-label="搜索课程"></div>
        <select id="f-college" aria-label="按开课院系筛选"><option value="">全部院系</option>${Object.entries(COLLEGE).filter(([id]) => courses.some(c => Number(c.college_id) === Number(id))).map(([id, name]) => `<option value="${id}" ${String(en.college) === id ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select>
        <select id="f-credit" aria-label="按学分筛选"><option value="">全部学分</option>${creditsOpts.map(v => `<option value="${v}" ${String(en.credit) === String(v) ? 'selected' : ''}>${v} 学分</option>`).join('')}</select>
        <select id="f-status" aria-label="按选课状态筛选"><option value="all">全部状态</option>${['available', 'enrolled', 'full', 'time_conflict', 'waitlist'].map(k => `<option value="${k}" ${en.status === k ? 'selected' : ''}>${ENROLL_STATE[k].label}</option>`).join('')}</select>
        ${(en.filter || en.college || en.credit || en.status !== 'all') ? `<button class="btn btn-ghost btn-sm" id="clear-filter">${icon('x', 14)}清除筛选</button>` : ''}
        <span class="filter-count">找到 <strong>${list.length}</strong> 个教学班</span>
      </div>
      <div class="enroll-layout"><div class="enroll-main">
        <div class="tab-row"><div class="tabs" role="tablist" aria-label="课程分类">${tabs.map(([k, label, count]) => `<button type="button" role="tab" aria-selected="${en.tab === k}" class="tab ${en.tab === k ? 'active' : ''}" data-tab="${k}">${label}<span class="count">${count}</span></button>`).join('')}</div>
          <div class="btn-group" aria-label="切换显示方式"><button type="button" data-view="grid" class="${en.view === 'grid' ? 'active' : ''}" aria-label="卡片视图" title="卡片视图">${icon('layoutGrid', 15)}</button><button type="button" data-view="list" class="${en.view === 'list' ? 'active' : ''}" aria-label="列表视图" title="列表视图">${icon('list', 15)}</button></div>
        </div>
        ${list.length ? (en.view === 'grid' ? `<div class="course-grid">${list.map(courseCard).join('')}</div>` : rowsTable(list)) : `<div class="table-card"><div class="empty-state"><div class="empty-illustration">${icon('search', 26)}</div><strong>${en.tab === 'waitlist' ? '候补队列为空' : '暂时没有匹配的课程'}</strong><p>${en.tab === 'waitlist' ? '当心仪教学班名额已满时，可以加入候补，等待退课释放名额。' : '试试更换关键词、院系或清除筛选条件，发现更多课程。'}</p>${(en.filter || en.college || en.credit || en.status !== 'all') ? '<button class="btn btn-soft btn-sm" id="empty-clear">清除全部筛选</button>' : ''}</div></div>`}
        <div class="table-footer" style="margin-top:12px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface)"><span>显示 ${list.length} / ${courses.length} 个教学班</span><span>选课结果以服务端实时校验为准</span></div>
      </div>
      <aside class="enroll-side">
        <section class="panel panel-pad"><div class="credit-ring-row"><div class="ring" aria-label="已选 ${credits} 学分，上限 ${max} 学分"><svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="42"></circle><circle class="bar" cx="50" cy="50" r="42" stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${dash.toFixed(2)}"></circle></svg><div class="ring-label"><strong>${credits}</strong><small>/ ${max} 学分</small></div></div><div class="credit-copy"><strong>本学期学分</strong><p>还可选修 <b>${Math.max(0, max - credits)}</b> 学分<br>${pct >= 90 ? '已接近学分上限' : '规划好每一门课，收获扎实成长'}</p></div></div></section>
        <section class="panel"><div class="panel-head"><h2 class="panel-title">${icon('bookOpen', 17)}已选课程 <span class="badge blue no-dot">${selected.length}</span></h2></div><div class="panel-body" style="padding:12px 16px">${selected.length ? `<div class="side-list">${selected.map((c, i) => `<div class="side-course"><span class="color-bar" style="background:${['var(--primary)', 'var(--secondary)', '#8B5CF6', '#F59E0B', '#EC4899'][i % 5]}"></span><div class="sc-main"><strong>${esc(c.course_name)}</strong><small>${esc(c.course_code)} · ${esc(c.teacher_name)} · ${esc(c.credit)} 学分</small></div><button class="btn-remove" type="button" data-act="drop" data-id="${c.class_id}" aria-label="退选 ${esc(c.course_name)}" title="退选">${icon('x', 14)}</button></div>`).join('')}</div>` : `<div class="side-empty">还没有已选课程。<br>浏览左侧课程，添加你的第一门课。</div>`}</div></section>
        ${waitCount ? `<section class="panel"><div class="panel-head"><h2 class="panel-title">${icon('clock', 17)}候补队列 <span class="badge blue no-dot">${waitCount}</span></h2></div><div class="panel-body" style="padding:12px 16px"><div class="side-list">${mine.waitlist.map(w => `<div class="side-course"><span class="color-bar" style="background:var(--warning)"></span><div class="sc-main"><strong>${esc(w.course_name)}</strong><small>${esc(w.course_code)} · ${esc(formatDateTime(w.queued_at))} 入队</small></div>${badge('候补中', 'amber')}</div>`).join('')}</div></div></section>` : ''}
        <section class="panel panel-pad"><h3 class="panel-title" style="font-size:13px;margin-bottom:12px">${icon('info', 16)}选课提示</h3><div class="rule-list"><div class="rule-item">${icon('checkCircle', 14)}<span>同一课程仅可选择其中一个教学班，重复修读会被拦截。</span></div><div class="rule-item">${icon('checkCircle', 14)}<span>上课时间冲突的课程不可同时选修，换班前请先退选原班。</span></div><div class="rule-item">${icon('checkCircle', 14)}<span>总学分不得超过每学期 ${max} 学分上限。</span></div><div class="rule-item">${icon('checkCircle', 14)}<span>教学班满员后可加入候补；退课释放的名额按入队顺序转正。</span></div></div></section>
      </aside></div>`;

    const search = main.querySelector('#course-search');
    search?.addEventListener('input', e => { en.filter = e.target.value; paint(); const next = main.querySelector('#course-search'); next?.focus(); next?.setSelectionRange(next.value.length, next.value.length); });
    main.querySelector('#f-college')?.addEventListener('change', e => { en.college = e.target.value; paint(); });
    main.querySelector('#f-credit')?.addEventListener('change', e => { en.credit = e.target.value; paint(); });
    main.querySelector('#f-status')?.addEventListener('change', e => { en.status = e.target.value; paint(); });
    main.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { en.tab = b.dataset.tab; paint(); }));
    main.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => { en.view = b.dataset.view; paint(); }));
    const clear = () => { en.filter = ''; en.college = ''; en.credit = ''; en.status = 'all'; en.tab = 'all'; paint(); };
    main.querySelector('#clear-filter')?.addEventListener('click', clear);
    main.querySelector('#empty-clear')?.addEventListener('click', clear);
    main.querySelector('#course-refresh')?.addEventListener('click', async () => { await load(); if (!ctx.isStale()) paint(); });
    main.querySelectorAll('[data-act]').forEach(btn => btn.addEventListener('click', () => act(btn.dataset.act, Number(btn.dataset.id), btn)));
  }

  async function doAction(actName, classId, button) {
    const c = courses.find(x => Number(x.class_id) === classId);
    if (!c) return;
    if (actName === 'drop') {
      openModal({ title: '确认退选这门课程？', subtitle: `${c.course_name} · ${c.class_code}`, iconName: 'alert', iconTone: 'danger', size: 'sm',
        body: `<p style="font-size:13.5px;color:var(--text-2);line-height:1.85">退课后，你的已选学分将减少 <strong>${esc(c.credit)} 学分</strong>。若该教学班有候补学生，空出的名额将按入队顺序立即转正，此操作将记录审计日志。</p>`,
        footer: `<button class="btn btn-outline" type="button" data-modal-close>保留课程</button><button class="btn btn-danger" type="button" id="confirm-drop">${icon('undo', 15)}确认退课</button>` });
      document.getElementById('confirm-drop')?.addEventListener('click', async e => {
        try { busy(e.currentTarget, true, '正在退课'); const res = await api('/api/drop', { method: 'POST', body: { class_id: classId } }); closeModal(true); toast(`已退选「${c.course_name}」，当前已选 ${res.credit_total ?? Math.max(0, Number(mine?.credit_total || 0) - Number(c.credit))} 学分。`, 'success', '退课成功'); await load(); if (!ctx.isStale()) paint(); }
        catch (err) { closeModal(true); toast(errText(err), 'error'); }
      });
      return;
    }
    try {
      busy(button, true, actName === 'enroll' ? '选课中' : '加入中');
      const res = await api(actName === 'enroll' ? '/api/enroll' : '/api/waitlist', { method: 'POST', body: { class_id: classId } });
      toast(actName === 'waitlist' ? `已加入「${c.course_name}」候补队列，有学生退课时将按顺序释放名额。` : `已成功选修「${c.course_name}」${res.idempotent_replay ? '（重复请求已安全重放）' : ''}，当前共 ${res.credit_total ?? '—'} 学分。`, 'success', actName === 'waitlist' ? '已加入候补' : '选课成功');
      await load(); if (!ctx.isStale()) paint();
    } catch (err) {
      busy(button, false);
      toast(errText(err), 'error');
      if (['CLASS_FULL', 'ALREADY_ENROLLED', 'TIME_CONFLICT'].includes(err?.code)) { await load(); if (!ctx.isStale()) paint(); }
    }
  }
  function act(actName, classId, btn) { doAction(actName, classId, btn); }
  paint();
}
