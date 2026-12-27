/* 学生评教：学生对本学期已选课程进行三维量表评价，教职工查看授权范围内的反馈。 */
import { api, icon, esc, state, openModal, closeModal, toast, formatDateTime } from '../core.js';
import { emptyState, loadingPanel, errorPanel, statusBadge } from './ui-kit.js';

const DIMENSIONS = [
  { key: 'teaching_score', label: '教学态度', hint: '备课充分，认真负责，耐心答疑' },
  { key: 'content_score', label: '教学内容', hint: '内容充实，重点清晰，联系实际' },
  { key: 'workload_score', label: '作业与考核', hint: '作业量适中，考核方式合理有效' },
];
const STAR_TEXT = ['', '非常不满意', '有待改进', '基本满意', '满意', '非常满意'];

export async function renderEvaluation(root) {
  const role = state.user.role; const isStudent = role === 'student';
  let items = [], courses = [], seq = 0;
  root.innerHTML = `<header class="page-head"><div><h1 class="page-title">${isStudent ? '我的评教' : role === 'teacher' ? '学生评教反馈' : '评教数据总览'}</h1><p class="page-desc">${isStudent ? '每门已选课程可提交一次评价，真实反馈将帮助教师持续改进教学。' : role === 'teacher' ? '以下是学生对本人教学班的匿名汇总反馈（教师端不展示学生姓名）。' : '全校学生评教提交情况与课程教学质量反馈。'}</p></div><div class="page-actions"><button class="btn btn-outline" id="eval-refresh">${icon('refresh', 16)}刷新</button></div></header><div id="eval-body">${loadingPanel('正在汇总评教数据…')}</div>`;
  const body = root.querySelector('#eval-body'); root.querySelector('#eval-refresh').addEventListener('click', load);

  async function load() {
    const mine = ++seq; body.innerHTML = loadingPanel('正在汇总评教数据…');
    try { const data = await api('/api/evaluations'); if (mine !== seq || state.page !== 'evaluation') return; items = data.items || []; courses = data.courses || []; draw(); }
    catch (err) { if (mine !== seq) return; body.innerHTML = errorPanel(err, 'eval-retry'); body.querySelector('#eval-retry')?.addEventListener('click', load); }
  }
  const avg = values => values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length * 10) / 10 : 0;
  const rowAvg = x => avg([x.teaching_score, x.content_score, x.workload_score]);
  const toneFor = score => score >= 4.5 ? 'green' : score >= 3.5 ? 'blue' : score >= 2.5 ? 'amber' : 'red';
  function stars(score) { return `<span class="se-stars" aria-label="${score} 星">${[1, 2, 3, 4, 5].map(n => `<span class="${n <= Math.round(score) ? 'on' : ''}">★</span>`).join('')}</span>`; }

  function draw() {
    if (isStudent) return drawStudent();
    const means = items.map(rowAvg); const overall = avg(means); const filteredItems = items.filter(x => !x.student_name || true);
    // 教师视图由后端仅返回本人课程；不向教师展示提交者姓名。
    const byCourse = {};
    for (const x of items) { const key = x.class_code; (byCourse[key] ||= { name: x.course_name, code: x.course_code, cls: x.class_code, teacher: x.teacher_name, scores: [] }).scores.push(rowAvg(x)); }
    const cards = Object.values(byCourse).sort((a, b) => avg(b.scores) - avg(a.scores));
    body.innerHTML = `<div class="stats-grid se-stat-row"><div class="stat-card"><div class="stat-top"><span class="stat-label">已提交评教</span><span class="stat-icon blue">${icon('award', 19)}</span></div><div class="stat-value">${items.length}<small> 份</small></div><div class="stat-foot">${isStudent ? '仅本人提交' : role === 'teacher' ? '仅本人授课班级' : '覆盖全校已提交记录'}</div></div>
      <div class="stat-card"><div class="stat-top"><span class="stat-label">综合满意度</span><span class="stat-icon teal">${icon('chart', 19)}</span></div><div class="stat-value">${overall || '—'}${overall ? '<small> / 5</small>' : ''}</div><div class="stat-foot">${overall ? '三维指标等权平均' : '等待首份评教'}</div></div>
      <div class="stat-card"><div class="stat-top"><span class="stat-label">覆盖教学班</span><span class="stat-icon violet">${icon('bookOpen', 19)}</span></div><div class="stat-value">${cards.length}<small> 个</small></div><div class="stat-foot">被评课程教学班</div></div>
      <div class="stat-card"><div class="stat-top"><span class="stat-label">高满意度评价</span><span class="stat-icon amber">${icon('sparkles', 19)}</span></div><div class="stat-value">${means.filter(x => x >= 4.5).length}<small> 份</small></div><div class="stat-foot">综合评分 ≥ 4.5 星</div></div></div>
      <div class="se-eval-grid"><section class="panel"><div class="panel-head"><h2 class="panel-title">${icon('chart', 17)}按教学班汇总</h2><span class="se-muted">综合评分 / 5.0</span></div><div class="panel-body se-course-scores">${cards.length ? cards.map(c => { const s = avg(c.scores); return `<div class="se-score-row"><div class="se-score-label"><strong>${esc(c.name)}</strong><span>${esc(c.code)} · ${esc(c.cls)} · ${esc(c.teacher)}</span></div><div class="se-score-bar"><i style="width:${s / 5 * 100}%" class="${toneFor(s)}"></i></div><b>${s.toFixed(1)}</b><span class="se-count">${c.scores.length} 份</span></div>`; }).join('') : emptyState('chart', '暂无评教数据', '还没有学生提交评教。')}</div></section>
      <section class="panel"><div class="panel-head"><h2 class="panel-title">${icon('award', 17)}最新反馈明细</h2><span class="se-muted">${items.length} 条</span></div><div class="panel-body se-feedback-list">${filteredItems.slice(0, 8).map(x => `<article class="se-feedback"><header><div><strong>${esc(x.course_name)}</strong><span>${esc(x.teacher_name)} · ${esc(x.class_code)}${role !== 'teacher' ? ` · ${esc(x.student_name)}` : ''}</span></div><div>${stars(rowAvg(x))}<b>${rowAvg(x).toFixed(1)}</b></div></header><p>${esc(x.comment || '该同学未填写文字建议。')}</p><footer><span>教学态度 ${x.teaching_score} · 教学内容 ${x.content_score} · 作业与考核 ${x.workload_score}</span><time>${esc(formatDateTime(x.created_at))}</time></footer></article>`).join('') || emptyState('award', '暂无反馈', '当前还没有可查看的评教记录。')}</div></section></div>`;
  }

  function drawStudent() {
    const pending = courses.filter(c => !c.evaluation_id); const done = courses.filter(c => c.evaluation_id);
    body.innerHTML = `<div class="stats-grid se-stat-row"><div class="stat-card"><div class="stat-top"><span class="stat-label">本学期已选课程</span><span class="stat-icon blue">${icon('bookOpen', 19)}</span></div><div class="stat-value">${courses.length}<small> 门</small></div><div class="stat-foot">具备评价资格的教学班</div></div><div class="stat-card"><div class="stat-top"><span class="stat-label">已完成评教</span><span class="stat-icon teal">${icon('checkCircle', 19)}</span></div><div class="stat-value">${done.length}<small> 门</small></div><div class="stat-foot">已提交不可重复修改</div></div><div class="stat-card"><div class="stat-top"><span class="stat-label">待评价课程</span><span class="stat-icon amber">${icon('edit', 19)}</span></div><div class="stat-value">${pending.length}<small> 门</small></div><div class="stat-foot">${pending.length ? '点击课程卡片开始评价' : '本学期评教已全部完成'}</div></div><div class="stat-card"><div class="stat-top"><span class="stat-label">我的评价均分</span><span class="stat-icon violet">${icon('award', 19)}</span></div><div class="stat-value">${items.length ? avg(items.map(rowAvg)).toFixed(1) : '—'}${items.length ? '<small> / 5</small>' : ''}</div><div class="stat-foot">${items.length ? `已提交 ${items.length} 条真实反馈` : '尚未提交评教'}</div></div></div>
      <div class="se-section-title"><h2>待评价课程</h2><span>${pending.length} 门待完成</span></div><div class="se-eval-cards">${pending.length ? pending.map(c => `<article class="se-eval-card panel"><div class="se-eval-cover"><span>${icon('bookOpen', 22)}</span>${statusBadge('待评教', 'amber')}</div><h3>${esc(c.course_name)}</h3><p>${esc(c.course_code)} · ${esc(c.teacher_name)}老师</p><dl><div><dt>教学班</dt><dd>${esc(c.class_code)}</dd></div><div><dt>学期</dt><dd>2026 秋季</dd></div></dl><button class="btn btn-primary btn-block" data-eval="${c.class_id}">${icon('edit', 15)}开始评教</button></article>`).join('') : `<div class="panel panel-pad se-all-done">${icon('checkCircle', 32)}<h3>全部课程已完成评教</h3><p>感谢你的认真反馈，你的评价将帮助教师不断改进课堂教学。</p></div>`}</div>
      ${done.length ? `<div class="se-section-title"><h2>已提交评价</h2><span>${done.length} 条记录</span></div><div class="se-submitted">${items.map(x => `<article class="se-feedback panel"><header><div><strong>${esc(x.course_name)}</strong><span>${esc(x.teacher_name)}老师 · ${esc(x.class_code)}</span></div><div>${stars(rowAvg(x))}<b>${rowAvg(x).toFixed(1)}</b></div></header><p>${esc(x.comment || '未填写文字评语。')}</p><footer><span>教学态度 ${x.teaching_score} 星 · 教学内容 ${x.content_score} 星 · 作业与考核 ${x.workload_score} 星</span><time>${esc(formatDateTime(x.created_at))}</time></footer></article>`).join('')}</div>` : ''}`;
    body.querySelectorAll('[data-eval]').forEach(btn => btn.addEventListener('click', () => { const c = pending.find(x => Number(x.class_id) === Number(btn.dataset.eval)); if (c) openEvaluation(c); }));
  }

  function openEvaluation(course) {
    const inputs = DIMENSIONS.map((d, i) => `<div class="se-rate-row"><div><strong>${d.label}</strong><small>${d.hint}</small></div><div class="se-rate-stars" role="radiogroup" aria-label="${d.label}评分">${[1, 2, 3, 4, 5].map(n => `<button type="button" class="se-star-btn${n <= 4 ? ' on' : ''}" data-rate="${i}" data-value="${n}" role="radio" aria-checked="${n === 4}" aria-label="${n} 星 ${STAR_TEXT[n]}">★</button>`).join('')}</div><span class="se-rate-text" data-rate-text="${i}">${STAR_TEXT[4]}</span><input type="hidden" name="${d.key}" value="4"></div>`).join('');
    const modal = openModal({ title: `评价《${course.course_name}》`, subtitle: `${course.class_code} · ${course.teacher_name}老师 · 请根据真实课堂体验评分`, iconName: 'award', size: 'lg', body: `<div class="se-form-alert" role="alert" hidden></div><form id="eval-form" class="se-rate-form">${inputs}<div class="field"><label class="form-label" for="eval-comment">文字建议 <small class="se-muted">（选填，最多 500 字）</small></label><textarea id="eval-comment" name="comment" maxlength="500" rows="4" placeholder="可以写下对教学组织、课堂互动或作业反馈的具体建议…"></textarea></div><div class="notice">${icon('shield', 17)}<span>评教与成绩相互独立；每位学生对每门课程仅可提交一次，请确认后提交。</span></div></form>`, footer: `<span class="foot-left">${icon('lock', 13)} 匿名反馈 · 不可重复提交</span><button type="button" class="btn btn-outline" data-modal-close>稍后再评</button><button type="submit" form="eval-form" class="btn btn-primary" id="eval-submit">${icon('send', 15)}提交评教</button>` });
    modal.querySelectorAll('.se-star-btn').forEach(btn => btn.addEventListener('click', () => {
      const i = btn.dataset.rate; const val = Number(btn.dataset.value);
      modal.querySelectorAll(`[data-rate="${i}"]`).forEach(s => { const on = Number(s.dataset.value) <= val; s.classList.toggle('on', on); s.setAttribute('aria-checked', String(Number(s.dataset.value) === val)); });
      modal.querySelector(`[data-rate-text="${i}"]`).textContent = STAR_TEXT[val]; modal.querySelector(`input[name="${DIMENSIONS[i].key}"]`).value = String(val);
    }));
    const form = modal.querySelector('#eval-form'); const submit = modal.querySelector('#eval-submit'); const alertBox = modal.querySelector('.se-form-alert');
    form.addEventListener('submit', async e => {
      e.preventDefault(); if (!form.reportValidity()) return; alertBox.hidden = true; submit.disabled = true; const previous = submit.innerHTML; submit.innerHTML = `<span class="spinner sm"></span><span>正在提交…</span>`;
      try {
        const fd = new FormData(form); const payload = { class_id: course.class_id, comment: String(fd.get('comment') || '').trim() };
        for (const d of DIMENSIONS) payload[d.key] = Number(fd.get(d.key) || 4);
        const result = await api('/api/evaluations', { method: 'POST', body: payload });
        closeModal(true); toast(result.message || '评教已提交，感谢反馈。', 'success', '提交成功'); await load();
      } catch (err) { alertBox.textContent = err?.message || '提交未完成，请稍后重试。'; alertBox.hidden = false; submit.disabled = false; submit.innerHTML = previous; }
    });
  }
  load();
}
