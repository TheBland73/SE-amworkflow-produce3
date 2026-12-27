import { state, api, icon, esc, badge, toast, busy, openModal, closeModal, formatDateTime } from '../core.js';

const TABLE_LABELS = {
  users: '用户账号', colleges: '学院', majors: '专业', students: '学生', courses: '课程', classes: '教学班',
  class_schedule: '排课节次', enrollments: '选课记录', waitlist: '候补记录', grades: '成绩记录',
  audit_logs: '审计日志', sessions: '会话令牌', config: '系统配置',
};
const TABLE_ICONS = { users: 'users', students: 'cap', courses: 'bookOpen', classes: 'grid', grades: 'award', audit_logs: 'shield', enrollments: 'checkCircle' };
const logLine = (line) => {
  const text = String(line ?? '');
  const m = text.match(/^(\d{4}-\d{2}-\d{2}T[^\s]+)\s+([\s\S]+)$/);
  return m ? `<div><span class="log-time">${esc(m[1])}</span><span class="log-ok">${esc(m[2])}</span></div>` : `<div><span class="log-ok">${esc(text)}</span></div>`;
};

export async function renderTestdata(main, ctx) {
  const canManage = ['admin', 'sysadmin'].includes(state.user.role);
  let status = state.data.testdata, loading = !status, error = '';
  async function load() {
    loading = true; error = '';
    try { status = await api('/api/testdata/status'); state.data.testdata = status; }
    catch (err) { error = err?.message || '测试数据状态暂时未能加载。'; }
    loading = false;
  }
  function openDanger(kind) {
    const init = kind === 'init';
    const title = init ? '初始化测试数据？' : '重置全部测试数据？';
    openModal({ title, subtitle: init ? '恢复演示基线数据' : '清空业务表并重放种子', iconName: 'alert', iconTone: 'danger', size: 'sm',
      body: `<div class="notice danger" style="margin-bottom:14px">${icon('alert', 17)}<div><strong>${init ? '将清空并重新载入测试数据' : '高风险操作：全部业务数据将被清空'}</strong><br>${init ? '所有账号、课程、选课、课表与成绩将恢复到初始演示状态，当前会话会保留。' : '业务表将被清空、自增序列重置并重新装载种子数据；已有成绩、选课与审计记录都会被移除，当前会话会保留。'}</div></div><p style="font-size:13px;color:var(--text-2);line-height:1.8">${init ? '适用场景：首次启动、准备演示或恢复初始状态。' : '适用场景：多轮测试后需要干净的基线。'} 操作成功后当前数据状态会立即改变，请确认没有正在进行中的成绩或选课操作。</p><label class="checkbox" style="display:flex;align-items:flex-start;gap:8px;margin-top:14px;font-size:12.5px;line-height:1.65;color:var(--text-2)"><input type="checkbox" id="danger-check"><span>我已知晓上述影响，确认${init ? '初始化' : '重置'}测试数据。</span></label>`,
      footer: `<button class="btn btn-outline" type="button" data-modal-close>取消</button><button class="btn btn-danger" type="button" id="confirm-danger" disabled>${icon(init ? 'refresh' : 'trash', 15)}确认${init ? '初始化' : '重置'}</button>` });
    const check = document.getElementById('danger-check'), confirm = document.getElementById('confirm-danger');
    check?.addEventListener('change', () => { confirm.disabled = !check.checked; });
    confirm?.addEventListener('click', async e => {
      if (!check.checked) return;
      try {
        busy(e.currentTarget, true, init ? '正在初始化' : '正在重置');
        const res = await api(`/api/testdata/${kind}`, { method: 'POST', body: {} });
        closeModal(true);
        state.data.testdata = res; status = res;
        state.data.courses = null; state.data.mine = null; state.data.timetable = null; state.data.grades = {};
        toast(`${res.message || (init ? '测试数据初始化完成' : '测试数据已重置')} · 种子版本 ${res.seed_version || '—'}，共 ${Object.values(res.counts || {}).reduce((a, b) => a + Number(b || 0), 0)} 条记录。`, 'success', init ? '初始化完成' : '重置完成');
        await load(); if (!ctx.isStale()) paint();
      } catch (err) { closeModal(true); toast(err?.message || '操作未成功，数据状态保持不变。', 'error', init ? '初始化未成功' : '重置未成功'); }
    });
  }
  function paint() {
    if (loading) {
      main.innerHTML = `<div class="page-head"><div><div class="eyebrow">系统治理 · 数据维护</div><h1 class="page-title">测试数据管理</h1><p class="page-desc">查看演示数据基线，并在需要时恢复到干净的初始状态。</p></div></div><div class="testdata-grid"><div class="skeleton" style="height:430px;border-radius:12px"></div><div class="skeleton" style="height:320px;border-radius:12px"></div></div>`; return;
    }
    if (error) {
      main.innerHTML = `<div class="page-head"><div><div class="eyebrow">系统治理 · 数据维护</div><h1 class="page-title">测试数据管理</h1></div></div><div class="panel empty-state"><div class="empty-illustration">${icon('alertCircle', 27)}</div><strong>测试数据状态未能加载</strong><p>${esc(error)}</p><button class="btn btn-primary btn-sm" id="td-retry">${icon('refresh', 15)}重新加载</button></div>`;
      main.querySelector('#td-retry')?.addEventListener('click', async () => { await load(); if (!ctx.isStale()) paint(); }); return;
    }
    const counts = status?.counts || {};
    const totalRecords = Object.entries(counts).filter(([k]) => !['sessions', 'config', 'audit_logs'].includes(k)).reduce((s, [, v]) => s + Number(v || 0), 0);
    const tableCount = Object.keys(counts).length;
    const logs = Array.isArray(status?.last_log) ? status.last_log : [];
    main.innerHTML = `<div class="page-head"><div><div class="eyebrow">系统治理 · 数据维护</div><h1 class="page-title">测试数据管理</h1><p class="page-desc">查看演示数据基线，并在需要时恢复到干净的初始状态。所有变更集中管理，让每一次演示与验收都可复现。</p></div><div class="page-actions"><button class="btn btn-outline btn-sm" id="td-refresh">${icon('refresh', 15)}刷新状态</button></div></div>
      ${!canManage ? `<div class="notice warn" style="margin-bottom:16px">${icon('lock', 17)}<div>当前账号为只读视角：可以查看种子状态，初始化与重置仅限教务管理员和系统管理员操作。</div></div>` : ''}
      <div class="score-summary"><div class="score-stat"><small>当前种子版本</small><strong>${esc(status?.seed_version || '—')}</strong><span style="font-size:11.5px;color:var(--muted)">${badge(canManage ? '可维护' : '只读', canManage ? 'teal' : 'gray')}</span></div><div class="score-stat"><small>业务演示数据</small><strong>${totalRecords}<small>条</small></strong><span style="font-size:11.5px;color:var(--muted)">不含会话、配置与审计</span></div><div class="score-stat"><small>数据表</small><strong>${tableCount}<small>张</small></strong><span style="font-size:11.5px;color:var(--muted)">含系统表行数统计</span></div><div class="score-stat"><small>最近初始化</small><strong style="font-size:18px;margin-top:8px">${esc(status?.initialized_at ? formatDateTime(status.initialized_at, true) : '尚未初始化')}</strong><span style="font-size:11.5px;color:var(--muted)">${esc(status?.initialized_at || '—')}</span></div></div>
      <div class="testdata-grid">
        <div class="panel"><div class="panel-head"><h2 class="panel-title">${icon('database', 18)}数据表行数快照</h2><div class="panel-actions">${badge('演示基线', 'blue', true)}</div></div><div class="panel-body"><div class="count-grid">${Object.entries(counts).map(([key, value]) => `<div class="count-item"><div><span>${esc(TABLE_LABELS[key] || key)}</span><small style="display:block;font:10px var(--mono);color:var(--muted);margin-top:2px">${esc(key)}</small></div><strong>${esc(value)}</strong></div>`).join('')}</div>
          <div style="margin-top:20px"><div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px"><strong style="font-size:13px;display:inline-flex;align-items:center;gap:6px">${icon('history', 15)}最近初始化日志</strong>${badge(`${logs.length} 条`, 'gray', true)}</div><div class="console-log" aria-label="最近初始化日志">${logs.length ? logs.map(logLine).join('') : '<span style="color:#64748B">暂无初始化日志。点击右侧「初始化测试数据」可装载演示基线。</span>'}</div></div></div></div>
        <div style="display:grid;gap:16px">
          <section class="panel panel-pad"><h3 class="panel-title" style="font-size:14px;margin-bottom:12px">${icon('shield', 17)}数据基线与角色</h3><div class="rule-list"><div class="rule-item">${icon('checkCircle', 14)}<span>种子版本 <strong>${esc(status?.seed_version || '—')}</strong> 包含多角色演示账号、课程、教学班、选课、成绩与审计样本。</span></div><div class="rule-item">${icon('checkCircle', 14)}<span>当前已登录账号、课程、选课与成绩均以服务端实时数据为准，本页仅展示当前快照。</span></div><div class="rule-item">${icon('checkCircle', 14)}<span>初始化或重置后可重新进入成绩、选课与课表页面进行完整验收。</span></div></div></section>
          <section class="danger-zone"><h3>${icon('alert', 17)}危险操作区</h3><p>以下操作会立即清空并重建测试数据。请确认当前没有需要保留的录入、审核或发布结果；执行前会要求二次确认。</p><div style="display:flex;align-items:center;gap:9px;flex-wrap:wrap"><button class="btn btn-outline btn-sm" id="td-init" ${canManage ? '' : 'disabled title="仅教务管理员和系统管理员可用"'}>${icon('refresh', 15)}初始化测试数据</button><button class="btn btn-danger btn-sm" id="td-reset" ${canManage ? '' : 'disabled title="仅教务管理员和系统管理员可用"'}>${icon('trash', 15)}重置测试数据</button>${!canManage ? `<span style="font-size:11.5px;color:var(--muted)">${icon('lock', 13)} 只读账号不可操作</span>` : ''}</div></section>
        </div>
      </div>`;
    main.querySelector('#td-refresh')?.addEventListener('click', async e => { try { busy(e.currentTarget, true, '读取中'); await load(); if (!ctx.isStale()) paint(); } catch { busy(e.currentTarget, false); } });
    main.querySelector('#td-init')?.addEventListener('click', () => openDanger('init'));
    main.querySelector('#td-reset')?.addEventListener('click', () => openDanger('reset'));
  }
  paint();
  if (loading) { await load(); if (!ctx.isStale()) paint(); }
}
