import { state, api, icon, esc, badge, GRADE_STATE, toTone, toast, busy, openModal, closeModal } from '../core.js';

const REVIEW_ROLES = ['admin', 'sysadmin', 'college_admin'];
const PUBLISH_ROLES = ['admin', 'sysadmin'];
const EDITABLE = new Set(['NOT_ENTERED', 'DRAFT']);
const FLOW = ['录入草稿', '提交审核', '审核', '发布', '归档'];
const RANK = { NOT_ENTERED: -1, DRAFT: 0, SUBMITTED: 1, REVIEWED: 2, PUBLISHED: 3, ARCHIVED: 4 };
const levelOf = (score) => score == null ? '—' : score >= 90 ? '优秀' : score >= 80 ? '良好' : score >= 70 ? '中等' : score >= 60 ? '及格' : '不及格';
const levelTone = (score) => score == null ? 'gray' : score >= 90 ? 'teal' : score >= 80 ? 'blue' : score >= 60 ? 'green' : 'red';
const errMsg = (err) => {
  const fields = err?.detail?.fields;
  if (Array.isArray(fields) && fields.length) return fields.map(f => f.message || f.field).join('；');
  return err?.message || err?.code || '操作未成功，请稍后重试。';
};
const stateBadge = (name) => { const m = toTone(name); return badge(m.label, m.tone); };
const pct = (score) => score == null ? 0 : Math.max(0, Math.min(100, Math.round(score)));

async function renderReadonly(main, ctx) {
  const role = state.user.role, student = role === 'student';
  main.innerHTML = `<div class="page-head"><div><div class="eyebrow">教学运行 · ${esc(state.term)}</div><h1 class="page-title">${student ? '我的成绩' : '全校成绩总览'}</h1><p class="page-desc">${student ? '每一份成绩，都是这一学期认真投入的回响。' : '以只读视角查看各课程教学班的成绩记录与流程状态。'}</p></div><div class="page-actions"><button class="btn btn-outline btn-sm" id="grades-refresh">${icon('refresh', 15)}刷新</button></div></div><div class="table-card"><div class="skeleton" style="height:180px"></div></div>`;
  let grades = [], courses = [];
  async function load() {
    const [gr, co] = await Promise.all([api('/api/grades'), student ? api(`/api/courses?term=${encodeURIComponent(state.term)}`) : Promise.resolve({ items: [] })]);
    grades = gr?.items || []; courses = co?.items || [];
  }
  async function run() {
    try { await load(); } catch (err) {
      if (ctx.isStale()) return;
      main.querySelector('.table-card').innerHTML = `<div class="empty-state"><div class="empty-illustration">${icon('alertCircle', 27)}</div><strong>成绩数据暂时未能加载</strong><p>${esc(errMsg(err))}</p><button class="btn btn-primary btn-sm" id="gr-retry">重新加载</button></div>`;
      main.querySelector('#gr-retry')?.addEventListener('click', run); return;
    }
    if (ctx.isStale()) return;
    const cmap = new Map(courses.map(c => [Number(c.class_id), c]));
    const visible = student ? grades.filter(g => ['PUBLISHED', 'ARCHIVED'].includes(g.state)) : grades;
    const allPublished = grades.filter(g => ['PUBLISHED', 'ARCHIVED'].includes(g.state));
    const completed = visible.filter(g => g.total_score != null);
    const avg = completed.length ? Math.round(completed.reduce((s, g) => s + g.total_score, 0) / completed.length) : null;
    const weighted = student && allPublished.length ? (() => { const a = allPublished.filter(g => g.total_score != null && cmap.get(Number(g.class_id))); const w = a.reduce((s, g) => s + Number(cmap.get(Number(g.class_id)).credit), 0); return w ? Math.round(a.reduce((s, g) => s + g.total_score * Number(cmap.get(Number(g.class_id)).credit), 0) / w) : null; })() : null;
    const passedCredits = student ? allPublished.filter(g => g.total_score >= 60 && cmap.get(Number(g.class_id))).reduce((s, g) => s + Number(cmap.get(Number(g.class_id)).credit), 0) : 0;
    const highest = completed.length ? Math.max(...completed.map(g => g.total_score)) : null;
    const cats = student ? [...new Set([...new Set(allPublished.map(g => cmap.get(Number(g.class_id))?.category).filter(Boolean))])] : [];
    const pending = grades.filter(g => ['DRAFT', 'SUBMITTED', 'REVIEWED'].includes(g.state)).length;
    const enriched = visible.map(g => ({ ...g, course: cmap.get(Number(g.class_id)) || {} }));
    const stats = student ? [['加权平均分', weighted ?? '—', weighted != null ? '分' : ''], ['已获学分', passedCredits, '学分'], ['最高总评', highest ?? '—', completed.length ? '分' : ''], ['已发布课程', allPublished.length, '门']] : [['成绩记录', grades.length, '条'], ['已完成评分', completed.length, '条'], ['平均总评', avg ?? '—', completed.length ? '分' : ''], ['待处理记录', pending, '条']];
    let filter = { q: '', category: '', state: 'all', band: 'all' };
    function paint() {
      const q = filter.q.trim().toLowerCase();
      const rows = enriched.filter(g => {
        if (q && !student && ![g.course.course_name, g.course.course_code, g.course.class_code, g.student_name].some(v => String(v || '').toLowerCase().includes(q))) return false;
        if (filter.category && g.course.category !== filter.category) return false;
        if (filter.state !== 'all' && g.state !== filter.state) return false;
        if (filter.band !== 'all') { const b = g.total_score == null ? 'none' : g.total_score >= 90 ? 'excellent' : g.total_score >= 80 ? 'good' : g.total_score >= 60 ? 'pass' : 'fail'; if (b !== filter.band) return false; }
        return true;
      });
      const table = rows.length ? `<div class="table-scroll"><table class="data-table"><thead><tr><th>课程 / 教学班</th>${student ? '<th>授课教师</th><th>学分</th>' : '<th>学生</th><th>教学班</th>'}<th>平时成绩</th><th>期末成绩</th><th>总评成绩</th><th>等级</th><th>状态</th></tr></thead><tbody>${rows.map(g => `<tr><td><span class="cell-primary">${esc(g.course.course_name || (student ? '课程成绩' : `课程 #${g.class_id}`))}</span><span class="cell-sub">${esc(g.course.course_code || '—')}${student ? '' : ` · ${esc(g.course.class_code || '')}`}</span></td>${student ? `<td>${esc(g.course.teacher_name || '—')}</td><td>${esc(g.course.credit ?? '—')}</td>` : `<td><span class="cell-primary">${esc(g.student_name || `学生 #${g.student_id}`)}</span><span class="cell-sub">ID ${esc(g.student_id)}</span></td><td>${esc(g.course.class_code || `#${g.class_id}`)}</td>`}<td>${g.usual_score ?? '—'}</td><td>${g.final_score ?? '—'}</td><td><span class="total-cell"><strong>${g.total_score ?? '—'}</strong></span></td><td>${g.total_score == null ? '—' : badge(levelOf(g.total_score), levelTone(g.total_score), true)}</td><td>${stateBadge(g.state)}</td></tr>`).join('')}</tbody></table></div><div class="table-footer"><span>显示 ${rows.length} / ${enriched.length} 条成绩记录 · 总评按平时 40% + 期末 60% 计算</span><span>${student ? '仅显示已发布成绩' : '只读视图 · 不提供成绩修改入口'}</span></div>` : `<div class="empty-state"><div class="empty-illustration">${icon('award', student ? 26 : 27)}</div><strong>${enriched.length ? '没有符合筛选条件的成绩' : student ? '暂时还没有已发布的成绩' : '暂无成绩记录'}</strong><p>${enriched.length ? '换一个关键词或清除筛选条件后再试。' : student ? '成绩经教师录入、审核并正式发布后，会及时出现在这里。' : '调整筛选条件后重新查询。'}</p></div>`;
      main.innerHTML = `<div class="page-head"><div><div class="eyebrow">教学运行 · 2026 秋季学期</div><h1 class="page-title">${student ? '我的成绩' : '全校成绩总览'}</h1><p class="page-desc">${student ? '每一份成绩，都是这一学期认真投入的回响。' : '以只读视角查看各课程教学班的成绩记录与流程状态。'}</p></div><div class="page-actions"><button class="btn btn-outline btn-sm" id="grades-refresh">${icon('refresh', 15)}刷新</button></div></div>
        ${student && grades.length > allPublished.length ? `<div class="notice info" style="margin-bottom:14px">${icon('clock', 17)}<div>还有 <strong>${grades.length - allPublished.length}</strong> 门课程的成绩正在录入、审核或等待发布，发布后即可查看。</div></div>` : ''}
        <div class="score-summary">${stats.map(([label, value, unit], i) => `<div class="score-stat"><small>${label}</small><strong>${esc(value)}${unit ? `<small>${unit}</small>` : ''}</strong><span style="font-size:11.5px;color:var(--muted)">${i === 0 ? (student ? '按已发布课程学分加权' : '基于已完成评分记录') : i === 3 ? (student ? '含已归档课程' : '草稿 / 待审核 / 已审核') : '实时汇总当前可见记录'}</span></div>`).join('')}</div>
        <div class="table-card"><div class="filter-bar" style="margin:0;border:0;border-radius:0;box-shadow:none;border-bottom:1px solid var(--border)">
          ${student ? '' : `<div class="search-field">${icon('search', 16)}<input id="gr-q" type="search" placeholder="搜索课程、教学班或学生…" value="${esc(filter.q)}" aria-label="搜索成绩"></div>`}
          ${student ? `<select id="gr-category" aria-label="课程类别"><option value="">全部课程类别</option>${cats.map(c => `<option value="${esc(c)}" ${filter.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>` : `<select id="gr-state" aria-label="流程状态"><option value="all">全部流程状态</option>${Object.keys(GRADE_STATE).map(k => `<option value="${k}" ${filter.state === k ? 'selected' : ''}>${GRADE_STATE[k].label}</option>`).join('')}</select>`}
          <select id="gr-band" aria-label="成绩等级"><option value="all">全部成绩等级</option><option value="excellent" ${filter.band === 'excellent' ? 'selected' : ''}>优秀（90–100）</option><option value="good" ${filter.band === 'good' ? 'selected' : ''}>良好（80–89）</option><option value="pass" ${filter.band === 'pass' ? 'selected' : ''}>及格（60–79）</option><option value="fail" ${filter.band === 'fail' ? 'selected' : ''}>不及格（60 以下）</option><option value="none" ${filter.band === 'none' ? 'selected' : ''}>未出分</option></select>
          <span class="filter-count">共 ${rows.length} 条记录</span></div>${table}</div>`;
      main.querySelector('#grades-refresh')?.addEventListener('click', run);
      const qInput = main.querySelector('#gr-q'); qInput?.addEventListener('input', e => { filter.q = e.target.value; const v = e.target.value; paint(); const n = main.querySelector('#gr-q'); n?.focus(); n?.setSelectionRange(v.length, v.length); });
      main.querySelector('#gr-category')?.addEventListener('change', e => { filter.category = e.target.value; paint(); });
      main.querySelector('#gr-state')?.addEventListener('change', e => { filter.state = e.target.value; paint(); });
      main.querySelector('#gr-band')?.addEventListener('change', e => { filter.band = e.target.value; paint(); });
    }
    paint();
  }
  await run();
}

async function renderManage(main, ctx) {
  const role = state.user.role, teacher = role === 'teacher';
  const g = state.grades || (state.grades = { classId: null, dirty: false });
  let courses = [], rows = [], classState = null, loadError = '', loading = true;
  try {
    const co = await api(`/api/courses?term=${encodeURIComponent(state.term)}`);
    courses = (co?.items || []).filter(c => teacher ? Number(c.teacher_id) === Number(state.user.user_id) : role === 'college_admin' ? Number(c.college_id) === Number(state.user.college_id) : true);
  } catch (err) { loadError = errMsg(err); courses = []; }
  if (ctx.isStale()) return;
  if (!courses.some(c => Number(c.class_id) === Number(g.classId))) { g.classId = courses[0]?.class_id ?? null; g.dirty = false; }
  if (loadError) {
    main.innerHTML = `<div class="page-head"><div><h1 class="page-title">${teacher ? '成绩录入' : '成绩审核与发布'}</h1></div></div><div class="panel empty-state"><div class="empty-illustration">${icon('alertCircle', 27)}</div><strong>教学班列表未能加载</strong><p>${esc(loadError)}</p></div>`; return;
  }
  if (!courses.length) {
    main.innerHTML = `<div class="page-head"><div><div class="eyebrow">教学运行 · 2026 秋季学期</div><h1 class="page-title">${teacher ? '成绩录入' : '成绩审核与发布'}</h1></div></div><div class="panel empty-state"><div class="empty-illustration">${icon('clipboard', 28)}</div><strong>当前没有可管理的教学班</strong><p>${teacher ? '您名下暂时没有负责的教学班，或教学班尚未开课。' : '当前管理范围内暂时没有教学班。'}</p></div>`; return;
  }
  async function loadClass() {
    loading = true; loadError = '';
    try { const res = await api(`/api/grades?class_id=${g.classId}`); if (ctx.isStale()) return; rows = res?.items || []; classState = res?.state || null; }
    catch (err) { if (ctx.isStale()) return; rows = []; classState = null; loadError = errMsg(err); }
    loading = false; g.dirty = false;
  }
  function currentCourse() { return courses.find(c => Number(c.class_id) === Number(g.classId)); }
  function paint() {
    const cls = currentCourse() || {};
    const title = teacher ? '成绩录入' : '成绩审核与发布';
    const desc = teacher ? '认真记录每一份努力。成绩草稿仅本人可见，提交审核前可反复调整。' : '按流程审核、发布并归档成绩。已发布成绩的每次修改都会留下完整审计记录。';
    const completed = rows.filter(r => r.total_score != null);
    const avg = completed.length ? Math.round(completed.reduce((s, r) => s + r.total_score, 0) / completed.length) : null;
    const entered = rows.filter(r => !['NOT_ENTERED'].includes(r.state)).length;
    const allEditable = teacher && rows.length > 0 && rows.every(r => EDITABLE.has(r.state));
    const allDraft = teacher && rows.length > 0 && rows.every(r => r.state === 'DRAFT');
    const isReviewer = REVIEW_ROLES.includes(role), canPublish = PUBLISH_ROLES.includes(role);
    const amendable = isReviewer && classState === 'PUBLISHED';
    const rank = RANK[classState] ?? -1;
    const options = courses.map(c => `<option value="${c.class_id}" ${Number(c.class_id) === Number(g.classId) ? 'selected' : ''}>${esc(c.course_name)} · ${esc(c.class_code)} · ${esc(c.teacher_name)} · ${esc(c.class_code)}班</option>`).join('');
    let actions = '';
    if (teacher && allEditable) { actions += `<button class="btn btn-outline btn-sm" id="save-draft">${icon('save', 15)}保存草稿</button>`; if (allDraft) actions += `<button class="btn btn-primary btn-sm" id="submit-draft">${icon('send', 15)}提交审核</button>`; }
    if (isReviewer && classState === 'SUBMITTED') { actions += `<button class="btn btn-danger-soft btn-sm" id="review-reject">${icon('undo', 15)}退回修改</button><button class="btn btn-primary btn-sm" id="review-approve">${icon('checkCircle', 15)}审核通过</button>`; }
    if (canPublish && classState === 'REVIEWED') actions += `<button class="btn btn-primary btn-sm" id="publish-grade">${icon('send', 15)}发布成绩</button>`;
    if (canPublish && classState === 'PUBLISHED') actions += `<button class="btn btn-outline btn-sm" id="archive-grade">${icon('archive', 15)}归档成绩</button>`;
    const actionCol = amendable ? '<th class="th-actions">操作</th>' : '';
    const table = rows.length ? `<div class="table-scroll"><table class="data-table" id="grade-table"><thead><tr><th style="width:44px">#</th><th>学生</th><th>平时成绩 <span style="font-weight:400">(40%)</span></th><th>期末成绩 <span style="font-weight:400">(60%)</span></th><th>总评</th><th>状态</th>${actionCol}</tr></thead><tbody>${rows.map((r, i) => { const editable = teacher && EDITABLE.has(r.state); return `<tr data-row="${r.student_id}"><td class="grade-row-index">${String(i + 1).padStart(2, '0')}</td><td><span class="cell-primary">${esc(r.student_name || `学生 #${r.student_id}`)}</span><span class="cell-sub">学生 ID ${esc(r.student_id)}</span></td><td class="grade-edit-cell"><input class="score-input" type="number" inputmode="numeric" min="0" max="100" step="1" data-field="usual" data-sid="${r.student_id}" value="${editable ? (r.usual_score ?? '') : (r.usual_score ?? '—')}" ${editable ? '' : 'readonly'} aria-label="${esc(r.student_name)} 平时成绩"></td><td class="grade-edit-cell"><input class="score-input" type="number" inputmode="numeric" min="0" max="100" step="1" data-field="final" data-sid="${r.student_id}" value="${editable ? (r.final_score ?? '') : (r.final_score ?? '—')}" ${editable ? '' : 'readonly'} aria-label="${esc(r.student_name)} 期末成绩"></td><td><span class="total-cell"><strong data-total="${r.student_id}">${r.total_score ?? '—'}</strong></span></td><td>${stateBadge(r.state)}</td>${amendable ? `<td class="td-actions"><button class="btn btn-outline btn-sm" data-amend="${r.student_id}">${icon('edit', 13)}修改</button></td>` : ''}</tr>`; }).join('')}</tbody></table></div><div class="table-footer"><span>已录入 ${entered} / ${rows.length} 人${teacher && allEditable ? ' · 可编辑成绩须为 0–100 的整数' : ''}</span><span>${teacher && allEditable ? `<span><span class="dirty-dot"></span>修改后请先保存草稿，再提交审核</span>` : '当前状态为只读'}</span></div>` : `<div class="empty-state"><div class="empty-illustration">${icon('clipboard', 27)}</div><strong>该教学班暂无学生成绩记录</strong><p>${teacher ? '教务系统尚未为该教学班生成成绩名单，请联系教务管理员。' : '当前教学班没有可审核的成绩记录。'}</p></div>`;
    main.innerHTML = `<div class="page-head"><div><div class="eyebrow">教学运行 · 2026 秋季学期</div><h1 class="page-title">${title}</h1><p class="page-desc">${desc}</p></div><div class="page-actions"><button class="btn btn-outline btn-sm" id="grade-refresh">${icon('refresh', 15)}刷新</button></div></div>
      <div class="score-summary">${[['教学班学生', rows.length, '人'], ['已录入', entered, '人'], ['平均总评', avg ?? '—', avg != null ? '分' : ''], ['成绩进度', rows.length ? Math.round(entered / rows.length * 100) : 0, '%']].map(([l, v, u], i) => `<div class="score-stat"><small>${l}</small><strong>${v}${u && v !== '—' ? `<small>${u}</small>` : ''}</strong><span style="font-size:11.5px;color:var(--muted)">${i === 0 ? `教学班 ${esc(cls.class_code || '')} · ${esc(cls.credit ?? '—')} 学分` : i === 1 ? `已完成 ${Math.max(0, rows.length - entered)} 人待录入` : i === 2 ? '按当前可见总评实时计算' : '已提交或进入后续流程的比例'}</span></div>`).join('')}</div>
      <div class="table-card"><div class="grade-toolbar"><label for="class-picker">${teacher ? '我的教学班' : '选择教学班'}</label><select id="class-picker">${options}</select><span class="badge ${cls.category ? 'blue' : 'gray'} no-dot">${esc(cls.course_code || '')} · ${esc(cls.category || '')}</span><div class="spacer"></div><button class="btn btn-ghost btn-sm" id="grade-refresh-2">${icon('refresh', 15)}刷新名单</button></div>
        <div class="grade-status-bar"><div class="grade-status-info"><strong style="color:var(--text)">当前状态</strong>${loading ? badge('加载中', 'gray') : classState ? stateBadge(classState) : rows.length ? badge('混合状态', 'amber') : badge('暂无记录', 'gray')}<span>·</span><span>${rows.length} 条记录</span><div class="grade-flow" aria-label="成绩流程">${FLOW.map((label, i) => `${i ? '<span class="flow-line"></span>' : ''}<span class="flow-step ${rank > i ? 'done' : rank === i ? 'now' : ''}"><i>${rank > i ? '✓' : i + 1}</i>${label}</span>`).join('')}</div></div><div class="grade-actions">${actions}</div></div>
        ${loading ? '<div class="skeleton" style="height:320px"></div>' : loadError ? `<div class="empty-state"><div class="empty-illustration">${icon('alertCircle', 27)}</div><strong>成绩名单未能加载</strong><p>${esc(loadError)}</p><button class="btn btn-primary btn-sm" id="grade-retry">重新加载</button></div>` : table}</div>
      <div class="notice info" style="margin-top:14px">${icon('info', 17)}<div>${teacher ? '总评成绩 = 平时成绩 × 40% + 期末成绩 × 60%，由系统四舍五入为整数。草稿保存采用全量校验；存在不合法成绩时整批不写入。' : '流程：教师保存草稿 → 提交审核 → 教务/院系审核 → 教务管理员发布 → 归档。审核退回必须填写原因；修改已发布成绩必须填写原因并二次确认，系统自动记录审计日志。'}</div></div>`;
    main.querySelector('#grade-refresh')?.addEventListener('click', refresh);
    main.querySelector('#grade-refresh-2')?.addEventListener('click', refresh);
    main.querySelector('#grade-retry')?.addEventListener('click', refresh);
    main.querySelector('#class-picker')?.addEventListener('change', async e => { g.classId = Number(e.target.value); g.dirty = false; await loadClass(); if (!ctx.isStale()) paint(); });
    main.querySelectorAll('.score-input:not([readonly])').forEach(inp => inp.addEventListener('input', onScoreInput));
    main.querySelector('#save-draft')?.addEventListener('click', e => saveDraft(e.currentTarget));
    main.querySelector('#submit-draft')?.addEventListener('click', openSubmit);
    main.querySelector('#review-approve')?.addEventListener('click', openApprove);
    main.querySelector('#review-reject')?.addEventListener('click', openReject);
    main.querySelector('#publish-grade')?.addEventListener('click', openPublish);
    main.querySelector('#archive-grade')?.addEventListener('click', openArchive);
    main.querySelectorAll('[data-amend]').forEach(b => b.addEventListener('click', () => openAmend(Number(b.dataset.amend))));
  }
  async function refresh() { await loadClass(); if (!ctx.isStale()) paint(); }
  function onScoreInput(e) {
    const inp = e.currentTarget; const sid = Number(inp.dataset.sid); const row = rows.find(r => Number(r.student_id) === sid);
    inp.removeAttribute('aria-invalid'); inp.closest('tr')?.classList.remove('grade-row-error');
    const u = main.querySelector(`[data-field="usual"][data-sid="${sid}"]`).value.trim();
    const f = main.querySelector(`[data-field="final"][data-sid="${sid}"]`).value.trim();
    const valid = v => /^\d+$/.test(v) && Number(v) >= 0 && Number(v) <= 100;
    const total = valid(u) && valid(f) ? Math.floor(Number(u) * 0.4 + Number(f) * 0.6 + 0.5) : null;
    main.querySelector(`[data-total="${sid}"]`).textContent = total ?? '—';
    if (row && total != null) row.total_score = total;
    g.dirty = true;
  }
  function saveDraft(btn) {
    const invalid = [];
    const items = rows.map((r, i) => {
      const get = field => main.querySelector(`[data-field="${field}"][data-sid="${r.student_id}"]`);
      const uEl = get('usual'), fEl = get('final'); if (!uEl || uEl.readOnly) return null;
      const u = uEl.value.trim(), f = fEl.value.trim(); const ok = v => /^\d+$/.test(v) && Number(v) >= 0 && Number(v) <= 100;
      uEl.setAttribute('aria-invalid', ok(u) ? 'false' : 'true'); fEl.setAttribute('aria-invalid', ok(f) ? 'false' : 'true');
      const tr = uEl.closest('tr');
      if (!ok(u) || !ok(f)) { tr?.classList.add('grade-row-error'); invalid.push(`第 ${i + 1} 行「${r.student_name}」${!ok(u) ? '平时成绩' : '期末成绩'}须为 0–100 的整数`); if (!ok(u)) uEl.focus(); else fEl.focus(); }
      return { student_id: Number(r.student_id), usual_score: Number(u), final_score: Number(f) };
    });
    if (invalid.length) { toast(`${invalid[0]}${invalid.length > 1 ? `，另有 ${invalid.length - 1} 行待修正` : ''}。整批成绩尚未保存。`, 'error', '请检查成绩录入'); return; }
    if (!items.length || items.some(x => x === null)) return;
    (async () => {
      try { busy(btn, true, '正在保存'); const res = await api('/api/grades/draft', { method: 'POST', body: { class_id: Number(g.classId), items } }); toast(`已保存 ${res.count ?? items.length} 条成绩草稿，总评已按规则重新计算。`, 'success', '草稿已保存'); await loadClass(); if (!ctx.isStale()) paint(); }
      catch (err) { busy(btn, false); toast(errMsg(err), 'error', '保存未成功'); }
    })();
  }
  function openSubmit() {
    const cls = currentCourse();
    openModal({ title: '提交成绩审核？', subtitle: `${cls.course_name} · ${cls.class_code}`, iconName: 'send', iconTone: 'warn', size: 'sm', body: `<p style="font-size:13.5px;color:var(--text-2);line-height:1.85">共 <strong>${rows.length}</strong> 名学生的成绩草稿将提交至审核环节。提交后成绩进入只读状态，审核退回前不可再次修改。</p>${g.dirty ? `<div class="notice warn" style="margin-top:12px">${icon('alert', 16)}<div>页面有尚未保存的修改，请先关闭弹窗并保存草稿。</div></div>` : ''}`, footer: `<button class="btn btn-outline" data-modal-close type="button">再看看</button><button class="btn btn-primary" id="confirm-submit" ${g.dirty ? 'disabled' : ''} type="button">${icon('send', 15)}确认提交审核</button>` });
    document.getElementById('confirm-submit')?.addEventListener('click', async e => {
      try { busy(e.currentTarget, true, '正在提交'); const res = await api('/api/grades/submit', { method: 'POST', body: { class_id: Number(g.classId) } }); closeModal(true); toast(`已提交 ${res.count ?? rows.length} 条成绩，等待审核。`, 'success', '提交成功'); await loadClass(); if (!ctx.isStale()) paint(); }
      catch (err) { closeModal(true); toast(errMsg(err), 'error', '提交未成功'); }
    });
  }
  function openApprove() {
    const cls = currentCourse();
    openModal({ title: '审核通过成绩？', subtitle: `${cls.course_name} · ${cls.class_code} · ${rows.length} 条`, iconName: 'checkCircle', iconTone: 'success', body: `<p style="font-size:13.5px;color:var(--text-2);line-height:1.85">审核通过后，成绩将进入「已审核」状态，等待教务管理员发布。学生仍不可见未发布成绩。</p><div class="field" style="margin-top:14px"><label class="form-label" for="review-comment">审核意见（选填）</label><textarea id="review-comment" maxlength="300" placeholder="填写审核意见或备注…"></textarea></div>`, footer: `<button class="btn btn-outline" data-modal-close type="button">取消</button><button class="btn btn-primary" id="confirm-approve" type="button">${icon('checkCircle', 15)}确认审核通过</button>` });
    document.getElementById('confirm-approve')?.addEventListener('click', async e => {
      try { busy(e.currentTarget, true, '正在审核'); const res = await api('/api/grades/review', { method: 'POST', body: { class_id: Number(g.classId), action: 'approve', comment: document.getElementById('review-comment')?.value.trim() || '' } }); closeModal(true); toast(`已审核通过 ${res.count ?? rows.length} 条成绩，等待发布。`, 'success', '审核通过'); await loadClass(); if (!ctx.isStale()) paint(); }
      catch (err) { closeModal(true); toast(errMsg(err), 'error', '审核未成功'); }
    });
  }
  function openReject() {
    const cls = currentCourse();
    openModal({ title: '退回修改成绩？', subtitle: `${cls.course_name} · ${cls.class_code}`, iconName: 'undo', iconTone: 'danger', size: 'sm', body: `<p style="font-size:13.5px;color:var(--text-2);line-height:1.85">退回后成绩将回到「草稿」状态，由授课教师重新修改并提交。请填写明确的退回原因。</p><div class="field" style="margin-top:14px"><label class="form-label" for="reject-comment">退回原因 <span style="color:var(--danger)">*</span></label><textarea id="reject-comment" maxlength="300" placeholder="例如：期末成绩录入有误，请核对后重新提交…" aria-describedby="reject-err"></textarea><small id="reject-err" class="form-error" style="color:var(--danger);font-size:12px"></small></div>`, footer: `<button class="btn btn-outline" data-modal-close type="button">取消</button><button class="btn btn-danger" id="confirm-reject" type="button">${icon('undo', 15)}确认退回</button>` });
    document.getElementById('confirm-reject')?.addEventListener('click', async e => {
      const input = document.getElementById('reject-comment'), comment = input.value.trim();
      if (!comment) { input.setAttribute('aria-invalid', 'true'); document.getElementById('reject-err').textContent = '退回原因不能为空，请填写后重试。'; input.focus(); return; }
      try { busy(e.currentTarget, true, '正在退回'); const res = await api('/api/grades/review', { method: 'POST', body: { class_id: Number(g.classId), action: 'reject', comment } }); closeModal(true); toast(`已退回 ${res.count ?? rows.length} 条成绩，教师可重新编辑。`, 'success', '已退回修改'); await loadClass(); if (!ctx.isStale()) paint(); }
      catch (err) { busy(e.currentTarget, false); input.setAttribute('aria-invalid', 'true'); document.getElementById('reject-err').textContent = errMsg(err); }
    });
  }
  function openPublish() {
    const cls = currentCourse();
    openModal({ title: '发布成绩？', subtitle: `${cls.course_name} · ${cls.class_code} · ${rows.length} 条`, iconName: 'send', iconTone: 'success', body: `<p style="font-size:13.5px;color:var(--text-2);line-height:1.85">发布后，学生端将立即可以查询本次成绩；同时系统会记录发布操作与成绩快照。</p><div class="field" style="margin-top:14px"><label class="form-label" for="publish-reason">发布说明（选填）</label><input class="input" id="publish-reason" maxlength="200" placeholder="成绩发布" value="2026 秋季学期成绩发布"></div>`, footer: `<button class="btn btn-outline" data-modal-close type="button">取消</button><button class="btn btn-primary" id="confirm-publish" type="button">${icon('send', 15)}确认发布</button>` });
    document.getElementById('confirm-publish')?.addEventListener('click', async e => {
      try { busy(e.currentTarget, true, '正在发布'); const reason = document.getElementById('publish-reason')?.value.trim() || '成绩发布'; const res = await api('/api/grades/publish', { method: 'POST', body: { class_id: Number(g.classId), reason } }); closeModal(true); toast(`已发布 ${res.count ?? rows.length} 条成绩，学生端现可查询，审计日志已记录。`, 'success', '成绩发布成功'); await loadClass(); if (!ctx.isStale()) paint(); }
      catch (err) { closeModal(true); toast(errMsg(err), 'error', '发布未成功'); }
    });
  }
  function openArchive() {
    const cls = currentCourse();
    openModal({ title: '归档本学期成绩？', subtitle: `${cls.course_name} · ${cls.class_code}`, iconName: 'archive', iconTone: 'warn', size: 'sm', body: `<p style="font-size:13.5px;color:var(--text-2);line-height:1.85">归档后，本次 ${rows.length} 条成绩将进入最终归档状态，后续不可再修改。请确认所有成绩均已核对无误。</p>`, footer: `<button class="btn btn-outline" data-modal-close type="button">暂不归档</button><button class="btn btn-primary" id="confirm-archive" type="button">${icon('archive', 15)}确认归档</button>` });
    document.getElementById('confirm-archive')?.addEventListener('click', async e => {
      try { busy(e.currentTarget, true, '正在归档'); const res = await api('/api/grades/archive', { method: 'POST', body: { class_id: Number(g.classId) } }); closeModal(true); toast(`已归档 ${res.count ?? rows.length} 条成绩。`, 'success', '归档完成'); await loadClass(); if (!ctx.isStale()) paint(); }
      catch (err) { closeModal(true); toast(errMsg(err), 'error', '归档未成功'); }
    });
  }
  function openAmend(sid) {
    const r = rows.find(x => Number(x.student_id) === sid), cls = currentCourse(); if (!r) return;
    openModal({ title: `修改已发布成绩 · ${r.student_name}`, subtitle: `${cls.course_name} · ${cls.class_code}`, iconName: 'alert', iconTone: 'danger', body: `<div class="notice warn" style="margin-bottom:14px">${icon('alert', 16)}<div>正在修改已发布成绩。请核对原始成绩并填写修改原因，提交后立即生效并写入审计日志。</div></div><div class="detail-list" style="margin-bottom:14px"><div><small>学生</small><strong>${esc(r.student_name)}（ID ${esc(r.student_id)}）</strong></div><div><small>当前总评</small><strong>${r.total_score ?? '—'} 分</strong></div></div><div class="field"><label class="form-label" for="amend-usual">平时成绩（0–100 整数）</label><input class="input" id="amend-usual" type="number" min="0" max="100" step="1" value="${r.usual_score ?? ''}"></div><div class="field"><label class="form-label" for="amend-final">期末成绩（0–100 整数）</label><input class="input" id="amend-final" type="number" min="0" max="100" step="1" value="${r.final_score ?? ''}"></div><div class="field"><label class="form-label" for="amend-reason">修改原因 <span style="color:var(--danger)">*</span></label><textarea id="amend-reason" maxlength="300" placeholder="请填写具体、可追溯的修改原因…"></textarea></div><label class="checkbox" style="display:flex;align-items:flex-start;gap:8px;margin-top:14px;font-size:12.5px;color:var(--text-2);line-height:1.65"><input id="amend-confirm" type="checkbox"><span>我已核对修改内容，确认修改已发布成绩，并知悉本次操作将记入审计日志。</span></label><small id="amend-err" class="form-error" style="display:block;color:var(--danger);font-size:12px;margin-top:8px"></small>`, footer: `<button class="btn btn-outline" data-modal-close type="button">取消</button><button class="btn btn-danger" id="confirm-amend" type="button">${icon('save', 15)}确认修改并留痕</button>` });
    document.getElementById('confirm-amend')?.addEventListener('click', async e => {
      const uEl = document.getElementById('amend-usual'), fEl = document.getElementById('amend-final'), rEl = document.getElementById('amend-reason'), cEl = document.getElementById('amend-confirm'), err = document.getElementById('amend-err');
      const u = uEl.value.trim(), f = fEl.value.trim(), reason = rEl.value.trim(), ok = v => /^\d+$/.test(v) && Number(v) >= 0 && Number(v) <= 100;
      if (!ok(u) || !ok(f)) { err.textContent = '平时成绩与期末成绩均须为 0–100 的整数。'; (!ok(u) ? uEl : fEl).focus(); return; }
      if (!reason) { err.textContent = '修改原因不能为空，请说明修改依据。'; rEl.setAttribute('aria-invalid', 'true'); rEl.focus(); return; }
      if (!cEl.checked) { err.textContent = '请勾选确认项后提交。'; cEl.focus(); return; }
      try { busy(e.currentTarget, true, '正在修改'); const res = await api('/api/grades/amend', { method: 'POST', body: { class_id: Number(g.classId), student_id: sid, usual_score: Number(u), final_score: Number(f), reason, confirm: true } }); closeModal(true); toast(`已修改 ${r.student_name} 的成绩并写入审计日志（更新 ${res.updated ?? 1} 条）。`, 'success', '成绩修改成功'); await loadClass(); if (!ctx.isStale()) paint(); }
      catch (error) { err.textContent = `${errMsg(error)}${error?.code ? `（${error.code}）` : ''}`; busy(e.currentTarget, false); }
    });
  }
  paint();
  await loadClass();
  if (!ctx.isStale()) paint();
}

export async function renderGrades(main, ctx) {
  if (['student', 'leader'].includes(state.user.role)) return renderReadonly(main, ctx);
  return renderManage(main, ctx);
}
