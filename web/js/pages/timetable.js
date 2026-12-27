import { state, api, icon, esc, badge, toast, formatDateTime, downloadFrom, openModal, busy } from '../core.js';

const DAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const TIMES = { 1: '08:00', 2: '08:55', 3: '10:00', 4: '10:55', 5: '14:00', 6: '14:55', 7: '16:00', 8: '16:55', 9: '19:00', 10: '19:55' };
const COLORS = ['#3B82F6', '#14B8A6', '#8B5CF6', '#F59E0B', '#EC4899'];
const toneOf = (ev) => Math.abs(Number(ev.class_id) || 0) % 5;
const when = (ev) => `周${DAYS[(Number(ev.weekday) || 1) - 1].slice(1)} 第 ${ev.period_start}-${ev.period_end} 节`;

export async function renderTimetable(main, ctx) {
  async function paint() {
    main.innerHTML = `<div class="page-head"><div><div class="eyebrow">教学运行 · ${esc(state.term)}</div><h1 class="page-title">${['student', 'teacher'].includes(state.user.role) ? '我的课表' : '课表总览'}</h1><p class="page-desc">一周课程，一目了然。提前规划每一段专注的学习时光。</p></div><div class="page-actions"><button class="btn btn-primary btn-sm" id="tt-export">${icon('download', 15)}导出 CSV</button></div></div>
      <div class="tt-layout"><div class="skeleton" style="height:120px;border-radius:12px"></div><div class="skeleton" style="height:620px;border-radius:12px"></div></div>`;
    let res;
    try { res = await api(`/api/timetable/mine?term=${encodeURIComponent(state.term)}`); }
    catch (err) {
      if (ctx.isStale()) return;
      main.innerHTML = `<div class="page-head"><div><h1 class="page-title">${['student', 'teacher'].includes(state.user.role) ? '我的课表' : '课表总览'}</h1></div></div><div class="panel empty-state"><div class="empty-illustration">${icon('alertCircle', 27)}</div><strong>课表暂时未能加载</strong><p>${esc(err.message || '请稍后重试。')}</p><button class="btn btn-primary btn-sm" id="tt-retry">${icon('refresh', 15)}重新加载</button></div>`;
      main.querySelector('#tt-retry')?.addEventListener('click', paint); return;
    }
    if (ctx.isStale()) return;
    const days = res?.days || [];
    state.data.timetable = days;
    const today = new Date().getDay() || 7;
    const unique = [...new Map(days.map(d => [d.course_code, d])).values()];
    const conflicts = days.filter(d => d.conflict);
    const totalCredits = [...new Map(days.map(d => [d.course_id, Number(d.credit) || 0])).values()].reduce((a, b) => a + b, 0);
    const sortedDays = (d) => days.filter(e => Number(e.weekday) === d).sort((a, b) => a.period_start - b.period_start);
    const isStaff = !['student', 'teacher'].includes(state.user.role);
    const termLabel = state.term === '2026-fall' ? '2026 秋季学期' : state.term;
    if (isStaff) {
      const sorted = [...days].sort((a, b) => Number(a.weekday) - Number(b.weekday) || Number(a.period_start) - Number(b.period_start) || String(a.course_code).localeCompare(String(b.course_code)));
      main.innerHTML = `<div class="page-head"><div><div class="eyebrow">教学运行 · ${esc(termLabel)}</div><h1 class="page-title">课表总览</h1><p class="page-desc">按星期与节次查看权限范围内的全部开课安排；当前视角为只读全校/学院总览。</p></div><div class="page-actions"><button class="btn btn-outline btn-sm" id="tt-refresh">${icon('refresh', 15)}刷新</button><button class="btn btn-primary btn-sm" id="tt-export">${icon('download', 15)}导出 CSV</button></div></div>
        ${conflicts.length ? `<div class="notice danger" style="margin-bottom:16px">${icon('alert', 17)}<div><strong>发现 ${conflicts.length} 个资源冲突的排课安排</strong>，请前往排课管理核验教师与教室占用。</div></div>` : ''}
        ${days.length ? `<div class="stats-grid se-stat-row cols-3"><div class="stat-card"><div class="stat-top"><span class="stat-label">开课安排</span><span class="stat-icon blue">${icon('calendarDays', 19)}</span></div><div class="stat-value">${days.length}<small>节次</small></div><div class="stat-foot">${unique.length} 门课程 · ${unique.reduce((sum, d) => sum + (Number(d.credit) || 0), 0)} 学分</div></div><div class="stat-card"><div class="stat-top"><span class="stat-label">周一至周五</span><span class="stat-icon teal">${icon('clock', 19)}</span></div><div class="stat-value">${new Set(days.map(d => d.weekday)).size}<small>个教学日</small></div><div class="stat-foot">按教学运行日历顺序展示</div></div><div class="stat-card"><div class="stat-top"><span class="stat-label">排课冲突</span><span class="stat-icon ${conflicts.length ? 'amber' : 'green'}">${icon(conflicts.length ? 'alert' : 'check', 19)}</span></div><div class="stat-value">${conflicts.length}<small>处</small></div><div class="stat-foot">${conflicts.length ? '建议在排课管理中调整' : '未发现教师或教室共用冲突'}</div></div></div>
          <div class="table-card"><div class="table-scroll"><table class="data-table"><thead><tr><th>星期</th><th>节次</th><th>课程</th><th>授课教师</th><th>教室</th><th>课程类别</th><th>状态</th></tr></thead><tbody>${sorted.map(d => `<tr><td><span class="badge blue no-dot">周${['一', '二', '三', '四', '五', '六', '日'][Number(d.weekday) - 1] || '—'}</span></td><td>第 ${esc(d.period_start)}–${esc(d.period_end)} 节</td><td><span class="cell-primary">${esc(d.course_name)}</span><span class="cell-sub">${esc(d.course_code)} · ${esc(d.credit)} 学分</span></td><td>${esc(d.teacher_name || '—')}</td><td>${icon('mapPin', 13)} ${esc(d.room || '待定')}</td><td>${esc(d.category || '—')}</td><td>${d.conflict ? badge('时间冲突', 'red') : badge('时间正常', 'green')}</td></tr>`).join('')}</tbody></table></div></div>
          <p class="se-muted" style="margin:12px 4px 0">说明：课表总览按当前账号的数据范围读取，共 ${days.length} 条排课记录。导出文件为 UTF-8 CSV。</p>`
          : `<div class="panel empty-state"><div class="empty-illustration">${icon('calendarDays', 28)}</div><strong>本学期暂无排课安排</strong><p>当前账号数据范围内没有可展示的开课记录。</p></div>`}`;
      main.querySelector('#tt-refresh')?.addEventListener('click', paint);
      main.querySelector('#tt-export')?.addEventListener('click', async e => {
        const btn = e.currentTarget; try { busy(btn, true, '正在导出'); const blob = await downloadFrom(`/api/timetable/export?term=${encodeURIComponent(state.term)}`); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `课表总览_${state.user.name}_${state.term}.csv`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500); toast('课表 CSV 已生成并开始下载。', 'success', '导出成功'); } catch (err) { toast(err.message || '导出失败，请稍后重试。', 'error'); } finally { busy(btn, false); }
      });
      return;
    }
    const eventHtml = (e) => `<button type="button" class="tt-event tone-${toneOf(e)} ${e.conflict ? 'conflict' : ''}" data-tt="${e.class_id}" style="grid-column:${Number(e.weekday) + 1};grid-row:${Number(e.period_start) + 1} / ${Number(e.period_end) + 2};text-align:left" aria-label="${esc(e.course_name)} ${when(e)} ${esc(e.room || '')}${e.conflict ? ' 时间冲突' : ''}"><strong>${esc(e.course_name)}</strong><span>${icon('mapPin', 11)}${esc(e.room || '教室待定')}</span><span>${icon('clock', 11)}第 ${esc(e.period_start)}-${esc(e.period_end)} 节</span></button>`;
    main.innerHTML = `<div class="page-head"><div><div class="eyebrow">教学运行 · 2026 秋季学期</div><h1 class="page-title">${state.user.role === 'student' || state.user.role === 'teacher' ? '我的课表' : '课表总览'}</h1><p class="page-desc">一周课程，一目了然。提前规划每一段专注的学习时光。</p></div><div class="page-actions"><button class="btn btn-outline btn-sm" id="tt-refresh">${icon('refresh', 15)}刷新</button><button class="btn btn-primary btn-sm" id="tt-export">${icon('download', 15)}导出 CSV</button></div></div>
      ${conflicts.length ? `<div class="notice danger" style="margin-bottom:16px">${icon('alert', 17)}<div><strong>发现 ${conflicts.length} 个时间冲突的课程安排</strong>，请及时与教务老师沟通调整。</div></div>` : ''}
      ${days.length ? `<div class="tt-toolbar"><div class="legend"><span class="legend-item"><strong>本学期</strong> ${unique.length} 门课程 · ${days.length} 节课 · ${totalCredits} 学分</span>${unique.slice(0, 6).map(d => `<span class="legend-item"><span class="legend-swatch" style="background:${COLORS[toneOf(d)]}"></span>${esc(d.course_name)}</span>`).join('')}</div><span class="badge blue no-dot">${icon('calendarDays', 13)} ${today <= 7 ? '今天 ' + DAYS[today - 1] : ''}</span></div>` : ''}
      <div class="tt-board">
        ${days.length ? `<div class="tt-scroll" style="overflow-x:auto"><div class="tt-grid"><div class="tt-corner">节次 / 星期</div>${DAYS.map((d, i) => `<div class="tt-day-head ${i + 1 === today ? 'is-today' : ''}" style="grid-column:${i + 2}">${d}${i + 1 === today ? '<small>今天</small>' : ''}</div>`).join('')}${Array.from({ length: 10 }, (_, i) => `<div class="tt-period" style="grid-row:${i + 2}"><strong>${i + 1}</strong><small>${TIMES[i + 1]}</small></div>`).join('')}${DAYS.flatMap((_, di) => Array.from({ length: 10 }, (_, pi) => `<div class="tt-cell" style="grid-column:${di + 2};grid-row:${pi + 2}"></div>`)).join('')}${days.map(eventHtml).join('')}</div></div>
        <div class="tt-mobile">${DAYS.map((d, i) => { const list = sortedDays(i + 1); return `<section class="tt-mobile-day"><h3>${d}${i + 1 === today ? '<span>今天</span>' : ''}<span style="margin-left:auto">${list.length} 节课</span></h3>${list.length ? list.map(e => `<div class="tt-mobile-row"><div class="tt-mobile-time">第 ${esc(e.period_start)}-${esc(e.period_end)} 节</div><button type="button" class="tt-event tone-${toneOf(e)} ${e.conflict ? 'conflict' : ''}" data-tt="${e.class_id}" style="text-align:left"><strong>${esc(e.course_name)}</strong><span>${icon('mapPin', 11)}${esc(e.room || '教室待定')} · ${esc(e.teacher_name || '')}</span></button></div>`).join('') : `<p style="font-size:12.5px;color:var(--muted)">当天没有课程安排。</p>`}</section>`; }).join('')}</div>`
        : `<div class="empty-state"><div class="empty-illustration">${icon('calendarDays', 28)}</div><strong>本学期暂无课表安排</strong><p>${state.user.role === 'student' ? '选课成功后，课程会按周次与节次自动呈现在这里。' : state.user.role === 'teacher' ? '当前未查询到您负责的教学班排课。' : '当前角色没有个人课表，可前往课程与教学班查看开课时间。'}</p>${state.user.role === 'student' ? `<button class="btn btn-primary btn-sm" onclick="location.hash='#/courses'">前往选课中心 ${icon('arrowRight', 14)}</button>` : ''}</div>`}
      </div>
      ${days.length ? `<div class="panel panel-pad" style="display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap"><div><strong style="font-size:13.5px">课表说明</strong><p style="font-size:12.5px;color:var(--muted);margin-top:4px;line-height:1.7">课表按教学班排课信息生成。带红色边框的课程表示同一时段存在多门课程冲突。导出文件为 UTF-8 CSV，可用表格软件打开。</p></div><span class="badge ${conflicts.length ? 'red' : 'green'}">${conflicts.length ? `发现 ${conflicts.length} 处冲突` : '课表时间无冲突'}</span></div>` : ''}`;
    main.querySelector('#tt-refresh')?.addEventListener('click', paint);
    main.querySelector('#tt-export')?.addEventListener('click', async e => {
      const btn = e.currentTarget; try { busy(btn, true, '正在导出'); const blob = await downloadFrom(`/api/timetable/export?term=${encodeURIComponent(state.term)}`); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `课表_${state.user.name}_${state.term}.csv`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500); toast('课表 CSV 已生成并开始下载。', 'success', '导出成功'); } catch (err) { toast(err.message || '导出失败，请稍后重试。', 'error'); } finally { busy(btn, false); }
    });
    main.querySelectorAll('[data-tt]').forEach(btn => btn.addEventListener('click', () => {
      const ev = days.find(d => Number(d.class_id) === Number(btn.dataset.tt)); if (!ev) return;
      openModal({ title: ev.course_name, subtitle: `${ev.course_code || ''} · ${ev.category || '课程'} · ${ev.credit} 学分`, iconName: 'bookOpen', size: 'sm', body: `<div class="detail-list"><div><small>上课时间</small><strong>${esc(when(ev))}</strong></div><div><small>上课教室</small><strong>${esc(ev.room || '待定')}</strong></div><div><small>授课教师</small><strong>${esc(ev.teacher_name || '—')}</strong></div><div><small>课程性质</small><strong>${esc(ev.category || '—')}</strong></div><div><small>教学班编号</small><strong>#${esc(ev.class_id)}</strong></div><div><small>时间状态</small><strong>${ev.conflict ? badge('时间冲突', 'red') : badge('时间正常', 'green')}</strong></div></div>`, footer: `<button class="btn btn-primary" data-modal-close type="button">我知道了</button>` });
    }));
  }
  await paint();
}
