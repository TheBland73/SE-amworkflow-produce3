import { state, api, icon, esc, badge, toast, busy, openModal, roleMeta, formatDateTime } from '../core.js';

const TYPE_META = {
  grade: { label: '成绩', cls: 'grade', iconName: 'award' },
  enrollment: { label: '选课', cls: 'enrollment', iconName: 'bookOpen' },
  course: { label: '课程', cls: '', iconName: 'book' },
  timetable: { label: '课表', cls: '', iconName: 'calendarDays' },
};
const typeMeta = (t) => TYPE_META[t] || { label: t || '其他', cls: '', iconName: 'fileText' };
const pretty = (value) => {
  if (value == null) return '—';
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
};
const summarize = (log) => {
  const a = log.after_value, b = log.before_value;
  if (log.object_type === 'grade') {
    if (a?.state) return `${b?.state && b.state !== a.state ? `${b.state} → ${a.state}` : '成绩'} · ${a.rows?.length ?? a.item_count ?? Object.keys(a).length} 项数据`;
    if (log.reason) return log.reason;
  }
  if (a && typeof a === 'object') {
    const action = a.action || a.status || a.state || a.operation;
    if (action) return String(action);
  }
  return log.reason || (log.object_type === 'enrollment' ? '选课状态变更' : '业务对象更新');
};

export async function renderAudit(main, ctx) {
  const role = state.user.role;
  if (!['admin', 'sysadmin'].includes(role)) {
    main.innerHTML = `<div class="page-head"><div><div class="eyebrow">系统治理</div><h1 class="page-title">操作审计</h1></div></div><div class="panel empty-state"><div class="empty-illustration">${icon('shield', 28)}</div><strong>当前账号没有审计查看权限</strong><p>操作审计仅向教务管理员与系统管理员开放。如因工作需要使用，请联系系统管理员。</p></div>`;
    return;
  }
  const f = state.audit || (state.audit = {});
  f.objectType ??= ''; f.objectId ??= ''; f.limit ??= 50;
  let result = { items: [], total: 0, truncated: false }, loading = true, error = '';
  async function load() {
    loading = true; error = '';
    const q = new URLSearchParams();
    if (f.objectType) q.set('object_type', f.objectType);
    if (String(f.objectId).trim() !== '') q.set('object_id', String(f.objectId).trim());
    q.set('limit', String(f.limit));
    try { result = await api(`/api/audit?${q.toString()}`); state.data.audit = result; }
    catch (err) { result = { items: [], total: 0, truncated: false }; error = err?.message || '审计日志暂时未能加载。'; }
    loading = false;
  }
  function openDetail(log) {
    const tm = typeMeta(log.object_type), roleLabel = roleMeta[log.actor_role]?.label || log.actor_role || '—';
    const hasDiff = log.before_value != null || log.after_value != null;
    openModal({ title: `${tm.label}操作审计详情`, subtitle: `${tm.label} #${log.object_id} · ${formatDateTime(log.operated_at, true)}`, iconName: 'shield', size: 'lg', body: `<div class="detail-list" style="margin-bottom:18px"><div><small>操作人</small><strong>${esc(log.actor_name || '系统')}</strong></div><div><small>操作角色</small><strong>${esc(roleLabel)}</strong></div><div><small>操作时间</small><strong>${esc(log.operated_at || '—')}</strong></div><div><small>来源 IP</small><strong style="font-family:var(--mono);font-size:12px">${esc(log.ip || '—')}</strong></div><div><small>对象类型与 ID</small><strong><span class="audit-object ${tm.cls}">${icon(tm.iconName, 13)}${esc(tm.label)} · #${esc(log.object_id)}</span></strong></div><div><small>操作概括</small><strong>${esc(summarize(log))}</strong></div><div class="full"><small>操作原因</small><strong>${esc(log.reason || '未填写原因')}</strong></div><div class="full"><small>Trace ID</small><strong style="font-family:var(--mono);font-size:12px">${esc(log.trace_id || '—')}</strong></div></div>${hasDiff ? `<div class="diff-grid"><div class="diff-box"><h4>${icon('history', 13)}变更前 BEFORE</h4><pre>${esc(pretty(log.before_value))}</pre></div><div class="diff-box after"><h4>${icon('checkCircle', 13)}变更后 AFTER</h4><pre>${esc(pretty(log.after_value))}</pre></div></div>` : `<div class="notice info">${icon('info', 16)}<div>该记录未包含对象快照，仅记录操作元信息。</div></div>`}${log.trace_id ? `<div style="margin-top:14px"><button class="btn btn-outline btn-sm" id="copy-trace">${icon('fileText', 14)}复制 Trace ID</button></div>` : ''}`, footer: `<button class="btn btn-primary" type="button" data-modal-close>关闭</button>` });
    document.getElementById('copy-trace')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(log.trace_id); toast('Trace ID 已复制到剪贴板。', 'success'); } catch { toast('复制失败，请手动选择 Trace ID。', 'error'); } });
  }
  function paint() {
    const items = result.items || [];
    const filtered = Boolean(f.objectType || String(f.objectId).trim() !== '');
    const lastAt = items[0]?.operated_at;
    main.innerHTML = `<div class="page-head"><div><div class="eyebrow">系统治理 · 全链路留痕</div><h1 class="page-title">操作审计</h1><p class="page-desc">每一次关键操作都有据可查。追踪谁在何时改动了什么，让业务运行更透明、更可信。</p></div><div class="page-actions"><button class="btn btn-outline btn-sm" id="audit-refresh">${icon('refresh', 15)}刷新日志</button></div></div>
      <div class="score-summary"><div class="score-stat"><small>匹配记录总数</small><strong>${result.total ?? 0}<small>条</small></strong><span style="font-size:11.5px;color:var(--muted)">${filtered ? '当前筛选条件下的记录' : '全部操作审计记录'}</span></div><div class="score-stat"><small>本页展示</small><strong>${items.length}<small>条</small></strong><span style="font-size:11.5px;color:var(--muted)">按操作时间倒序排列</span></div><div class="score-stat"><small>最近操作</small><strong style="font-size:18px;margin-top:8px">${esc(lastAt ? formatDateTime(lastAt, true) : '—')}</strong><span style="font-size:11.5px;color:var(--muted)">${items[0]?.actor_name ? `最近由 ${esc(items[0].actor_name)} 操作` : '等待首次业务操作'}</span></div><div class="score-stat"><small>留痕机制</small><strong style="font-size:18px;margin-top:8px">${icon('shield', 19)} 只追加</strong><span style="font-size:11.5px;color:var(--muted)">关键操作与业务同事务写入</span></div></div>
      ${result.truncated ? `<div class="notice warn" style="margin-bottom:14px">${icon('alert', 17)}<div>请求数量超过单次上限 200 条，服务端已截断结果。请使用对象类型或对象 ID 缩小查询范围。</div></div>` : ''}
      <div class="table-card"><div class="audit-filters"><label for="audit-type" style="font-size:12px;color:var(--muted)">对象类型</label><select id="audit-type" aria-label="按对象类型筛选"><option value="">全部类型</option>${Object.entries(TYPE_META).map(([k, m]) => `<option value="${k}" ${f.objectType === k ? 'selected' : ''}>${m.label}（${k}）</option>`).join('')}</select><label for="audit-id" style="font-size:12px;color:var(--muted)">对象 ID</label><input id="audit-id" type="number" inputmode="numeric" min="1" step="1" placeholder="如 5" value="${esc(f.objectId)}" aria-label="对象 ID"><label for="audit-limit" style="font-size:12px;color:var(--muted)">显示条数</label><select id="audit-limit" aria-label="每次加载条数">${[20, 50, 100, 200].map(n => `<option value="${n}" ${Number(f.limit) === n ? 'selected' : ''}>最近 ${n} 条</option>`).join('')}</select><button class="btn btn-primary btn-sm" id="audit-query">${icon('search', 14)}查询</button>${filtered ? `<button class="btn btn-ghost btn-sm" id="audit-clear">${icon('x', 14)}重置筛选</button>` : ''}<span class="filter-count" style="margin-left:auto">共 ${result.total ?? 0} 条${filtered ? '匹配记录' : '记录'}</span></div>
        ${loading ? `<div class="skeleton" style="height:360px"></div>` : error ? `<div class="empty-state"><div class="empty-illustration">${icon('alertCircle', 27)}</div><strong>审计日志未能加载</strong><p>${esc(error)}</p><button class="btn btn-primary btn-sm" id="audit-retry">${icon('refresh', 15)}重新加载</button></div>` : items.length ? `<div class="table-scroll"><table class="data-table"><thead><tr><th>操作时间</th><th>操作人</th><th>对象</th><th>操作概括</th><th>操作原因</th><th>来源 IP</th><th class="th-actions">详情</th></tr></thead><tbody>${items.map((log, i) => { const tm = typeMeta(log.object_type), roleLabel = roleMeta[log.actor_role]?.label || log.actor_role || '—'; return `<tr><td style="white-space:nowrap;font-variant-numeric:tabular-nums">${esc(formatDateTime(log.operated_at, true))}</td><td><span class="cell-primary">${esc(log.actor_name || '系统')}</span><span class="cell-sub">${esc(roleLabel)}</span></td><td><span class="audit-object ${tm.cls}">${icon(tm.iconName, 13)}${esc(tm.label)} #${esc(log.object_id)}</span></td><td><span class="cell-primary" style="font-weight:500">${esc(summarize(log))}</span></td><td style="max-width:230px"><span style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(log.reason || '')}">${esc(log.reason || '—')}</span></td><td style="font-family:var(--mono);font-size:11.5px;color:var(--muted)">${esc(log.ip || '—')}</td><td class="td-actions"><button class="btn btn-outline btn-sm" data-audit-index="${i}">${icon('eye', 14)}查看</button></td></tr>`; }).join('')}</tbody></table></div><div class="table-footer"><span>显示 ${items.length} 条 · 服务端按 operated_at 倒序返回</span><span>每条记录包含完整前后快照与 Trace ID</span></div>` : `<div class="empty-state"><div class="empty-illustration">${icon('history', 28)}</div><strong>${filtered ? '没有符合筛选条件的审计记录' : '暂时还没有操作审计记录'}</strong><p>${filtered ? '请调整对象类型或对象 ID 后重新查询，也可以重置全部筛选条件。' : '发布成绩、修改已发布成绩等关键操作完成后，会自动记录在这里。'}</p></div>`}</div>`;
    main.querySelector('#audit-refresh')?.addEventListener('click', async () => { await load(); if (!ctx.isStale()) paint(); });
    main.querySelector('#audit-retry')?.addEventListener('click', async () => { await load(); if (!ctx.isStale()) paint(); });
    main.querySelector('#audit-type')?.addEventListener('change', e => { f.objectType = e.target.value; });
    main.querySelector('#audit-id')?.addEventListener('input', e => { f.objectId = e.target.value; });
    main.querySelector('#audit-limit')?.addEventListener('change', e => { f.limit = Number(e.target.value); });
    const query = async () => { if (String(f.objectId).trim() !== '' && !/^[1-9]\d*$/.test(String(f.objectId).trim())) { toast('对象 ID 须为正整数。', 'error', '筛选条件有误'); main.querySelector('#audit-id')?.focus(); return; } loading = true; await load(); if (!ctx.isStale()) paint(); };
    main.querySelector('#audit-query')?.addEventListener('click', query);
    main.querySelector('#audit-id')?.addEventListener('keydown', e => { if (e.key === 'Enter') query(); });
    main.querySelector('#audit-clear')?.addEventListener('click', async () => { f.objectType = ''; f.objectId = ''; f.limit = 50; await load(); if (!ctx.isStale()) paint(); });
    main.querySelectorAll('[data-audit-index]').forEach(b => b.addEventListener('click', () => openDetail(items[Number(b.dataset.auditIndex)])));
  }
  paint();
  await load();
  if (!ctx.isStale()) paint();
}
