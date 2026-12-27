import { api, icon, esc, state, busy, toast, setTheme } from './core.js';

const FALLBACK_ACCOUNTS = [
  { username: 'student_zhangsan', password: 'Demo@123', role: 'student', name: '张三' },
  { username: 'teacher_lisi', password: 'Demo@123', role: 'teacher', name: '李四' },
  { username: 'admin_wangwu', password: 'Demo@123', role: 'admin', name: '王五' },
  { username: 'sysadmin', password: 'Demo@123', role: 'sysadmin', name: '赵管理' },
];
const DEMO_ICON = { student: 'cap', teacher: 'bookOpen', admin: 'clipboard', sysadmin: 'database' };

function brandArt() {
  return `<svg viewBox="0 0 540 250" role="img" aria-label="澄江大学校园与智慧教务示意">
    <defs>
      <linearGradient id="art-roof" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#93C5FD"/><stop offset="1" stop-color="#60A5FA" stop-opacity=".4"/></linearGradient>
      <linearGradient id="art-body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3B82F6" stop-opacity=".55"/><stop offset="1" stop-color="#1E40AF" stop-opacity=".1"/></linearGradient>
      <linearGradient id="art-teal" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#2DD4BF" stop-opacity=".2"/><stop offset="1" stop-color="#5EEAD4"/></linearGradient>
    </defs>
    <circle cx="398" cy="88" r="72" fill="url(#art-roof)" opacity=".1"/>
    <circle cx="398" cy="88" r="104" fill="none" stroke="#93C5FD" stroke-opacity=".17"/>
    <circle cx="398" cy="88" r="138" fill="none" stroke="#93C5FD" stroke-opacity=".08" stroke-dasharray="3 9"/>
    <path d="M0 226 C110 196 180 212 278 214 C368 216 460 192 540 208 L540 250 L0 250Z" fill="#0B1B45" opacity=".65"/>
    <!-- 主教学楼：柱廊与穹顶 -->
    <g transform="translate(54 63)">
      <path d="M28 77 Q162 0 296 77" fill="url(#art-roof)" opacity=".94"/>
      <path d="M56 73 Q162 18 268 73" fill="none" stroke="#0B1B45" stroke-opacity=".38" stroke-width="1.5"/>
      <rect x="28" y="77" width="268" height="15" rx="2" fill="#BFDBFE"/>
      <rect x="42" y="92" width="240" height="111" fill="url(#art-body)"/>
      <g fill="#0B1B45" opacity=".38">
        <rect x="58" y="105" width="15" height="88" rx="2"/><rect x="91" y="105" width="15" height="88" rx="2"/><rect x="124" y="105" width="15" height="88" rx="2"/><rect x="185" y="105" width="15" height="88" rx="2"/><rect x="218" y="105" width="15" height="88" rx="2"/><rect x="251" y="105" width="15" height="88" rx="2"/>
      </g>
      <g fill="#E0F2FE" opacity=".76">
        <rect x="60" y="105" width="4" height="88" rx="2"/><rect x="93" y="105" width="4" height="88" rx="2"/><rect x="126" y="105" width="4" height="88" rx="2"/><rect x="187" y="105" width="4" height="88" rx="2"/><rect x="220" y="105" width="4" height="88" rx="2"/><rect x="253" y="105" width="4" height="88" rx="2"/>
      </g>
      <path d="M147 203 V141 a15 15 0 0 1 30 0 V203Z" fill="#60A5FA" opacity=".42"/>
      <circle cx="162" cy="49" r="7" fill="#FDE68A"/>
      <path d="M18 86 H306" stroke="#BFDBFE" stroke-width="2" opacity=".8"/>
    </g>
    <!-- 左侧书本塔 -->
    <g transform="translate(0 112)" opacity=".86">
      <rect x="12" y="65" width="25" height="62" fill="#1D4ED8" opacity=".5"/>
      <path d="M20 20 Q51 -6 82 20 L82 125 L20 125Z" fill="#1D4ED8" opacity=".4" stroke="#93C5FD" stroke-opacity=".38"/>
      <path d="M51 20 V125M27 43 H76M27 60 H76M27 78 H76" stroke="#BFDBFE" stroke-opacity=".3"/>
    </g>
    <!-- 右侧实验塔 -->
    <g transform="translate(414 107)">
      <rect x="6" y="39" width="64" height="110" rx="3" fill="#0EA5A4" opacity=".16" stroke="#5EEAD4" stroke-opacity=".45"/>
      <rect x="1" y="33" width="74" height="8" rx="3" fill="#5EEAD4" opacity=".55"/>
      <g fill="#5EEAD4" opacity=".24"><rect x="19" y="54" width="13" height="18" rx="2"/><rect x="43" y="54" width="13" height="18" rx="2"/><rect x="19" y="84" width="13" height="18" rx="2"/><rect x="43" y="84" width="13" height="18" rx="2"/><rect x="19" y="114" width="13" height="18" rx="2"/><rect x="43" y="114" width="13" height="18" rx="2"/></g>
    </g>
    <!-- 前景数据卡与连接节点 -->
    <g transform="translate(338 122)">
      <rect width="192" height="78" rx="13" fill="#F8FAFC" opacity=".97"/>
      <circle cx="22" cy="23" r="8" fill="#3B82F6" opacity=".18"/><circle cx="22" cy="23" r="3.5" fill="#2563EB"/>
      <rect x="38" y="17" width="63" height="6" rx="3" fill="#CBD5E1"/><rect x="38" y="28" width="36" height="4" rx="2" fill="#E2E8F0"/>
      <circle cx="171" cy="22" r="3" fill="#10B981"/>
      <g transform="translate(17 48)" fill="#93C5FD"><rect width="10" height="17" rx="2"/><rect x="17" y="-6" width="10" height="23" rx="2" fill="#60A5FA"/><rect x="34" y="-15" width="10" height="32" rx="2" fill="#3B82F6"/><rect x="51" y="-9" width="10" height="26" rx="2" fill="#60A5FA"/><rect x="68" y="-23" width="10" height="40" rx="2" fill="#2563EB"/><rect x="85" y="-12" width="10" height="29" rx="2" fill="#60A5FA"/><rect x="102" y="-30" width="10" height="47" rx="2" fill="#0F766E"/></g>
    </g>
    <g fill="url(#art-teal)"><circle cx="313" cy="170" r="4"/><circle cx="328" cy="170" r="4"/><circle cx="343" cy="170" r="4"/></g>
    <path d="M469 58 V95 M455 76 L469 95 L483 76" fill="none" stroke="#5EEAD4" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" opacity=".85"/>
    <g fill="#BFDBFE"><circle cx="135" cy="55" r="2" opacity=".7"/><circle cx="310" cy="44" r="1.7" opacity=".5"/><circle cx="192" cy="37" r="2.4" opacity=".35"/></g>
  </svg>`;
}

export async function renderLogin(root, onLogin, notice = '') {
  const year = new Date().getFullYear();
  root.innerHTML = `<main class="login-page">
    <section class="login-stage" aria-label="平台介绍">
      <div class="login-grid-lines" aria-hidden="true"></div>
      <div class="login-brand"><span class="brand-mark" aria-hidden="true"><span></span><span></span></span><div><span class="login-brand-name">澄江教务</span><span class="login-brand-en">CHENGJIANG ACADEMIC</span></div></div>
      <div class="login-story">
<span class="login-eyebrow"><i class="dot"></i>教学运行一体化平台 · 2026 秋季学期</span>
        <h1>让每一堂课，<br>都<em>有迹可循</em>。</h1>
        <p>从选课的那一刻，到成绩发布的那一天。把纷繁的教务工作，收进一个清晰、可靠的数字化工作台。</p>
      </div>
      <div class="login-art" aria-hidden="true">${brandArt()}</div>
      <footer class="login-foot"><span>${icon('shield', 14)}统一身份认证</span><span>${icon('activity', 14)}实时数据同步</span><span>${icon('history', 14)}关键操作留痕</span></footer>
    </section>
    <section class="login-panel">
      <div class="login-box">
        <div class="login-mobile-brand"><span class="brand-mark" aria-hidden="true"><span></span><span></span></span><span>澄江教务</span></div>
        <h2 class="login-welcome">欢迎回来</h2>
        <p class="login-hint">请使用校园账号登录教学运行工作台。</p>
        <div class="demo-label">演示账号 · 一键填充</div>
        <div class="demo-grid" id="demo-grid" role="group" aria-label="选择演示账号"></div>
        <p class="demo-password-tip">所有演示账号的初始密码均为 <code>Demo@123</code></p>
        <div id="login-alert" aria-live="assertive">${notice ? `<div class="form-alert" style="margin-top:18px">${icon('info', 17)}<span>${esc(notice)}</span></div>` : ''}</div>
        <form class="login-form" id="login-form" novalidate>
          <div class="field">
            <label class="field-label" for="username">校园账号</label>
            <div class="input-wrap">${icon('user', 17, 1.8, 'input-icon')}<input id="username" name="username" type="text" autocomplete="username" placeholder="请输入学号 / 工号账号" required aria-describedby="login-alert"></div>
          </div>
          <div class="field">
            <div class="label-row"><label class="field-label" for="password">登录密码</label><button type="button" class="text-link" id="forgot-btn">忘记密码？</button></div>
            <div class="input-wrap">${icon('lock', 17, 1.8, 'input-icon')}<input id="password" name="password" type="password" autocomplete="current-password" placeholder="请输入登录密码" required style="padding-right:44px"><button type="button" class="input-icon-btn" id="toggle-password" aria-label="显示密码" aria-pressed="false">${icon('eye', 17)}</button></div>
          </div>
          <div class="check-row">
            <label class="checkbox"><input type="checkbox" id="remember" checked><span>记住登录状态</span></label>
            <button type="button" class="icon-btn" id="login-theme" title="切换明暗外观" aria-label="切换明暗外观" style="width:32px;height:32px">${icon(state.theme === 'dark' ? 'sun' : 'moon', 16)}</button>
          </div>
          <button class="btn btn-primary btn-lg btn-block login-submit" type="submit" id="login-submit">进入工作台 ${icon('arrowRight', 17)}</button>
        </form>
        <p class="login-legal"><strong>澄江大学教务处</strong> · 教务管理系统 <span class="sep">/</span> v1.0<br>登录即表示您已了解演示环境数据说明，请勿录入真实敏感信息。</p>
      </div>
    </section>
  </main>`;

  const grid = root.querySelector('#demo-grid');
  const inputUsername = root.querySelector('#username');
  const inputPassword = root.querySelector('#password');
  const form = root.querySelector('#login-form');
  const alertBox = root.querySelector('#login-alert');
  const submit = root.querySelector('#login-submit');
  let demoAccounts = FALLBACK_ACCOUNTS;

  function selectAccount(account) {
    inputUsername.value = account.username; inputPassword.value = account.password;
    grid.querySelectorAll('.demo-account').forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.username === account.username)));
    alertBox.innerHTML = '';
  }
  function renderAccounts() {
    grid.innerHTML = demoAccounts.map(account => `<button type="button" class="demo-account" data-username="${esc(account.username)}" aria-pressed="false" title="${esc(account.username)} · ${esc(account.name)}">${(account.role ? `<span class="demo-icon">${icon(DEMO_ICON[account.role] || 'user', 15)}</span>` : '')}<span>${esc(account.name || account.username)}</span></button>`).join('');
    grid.querySelectorAll('.demo-account').forEach(btn => btn.addEventListener('click', () => { const a = demoAccounts.find(x => x.username === btn.dataset.username); if (a) selectAccount(a); }));
  }
  renderAccounts();
  api('/api/auth/demo-accounts', { auth: false }).then(data => {
    if (Array.isArray(data.accounts) && data.accounts.length) { demoAccounts = data.accounts; renderAccounts(); if (inputUsername.value || inputPassword.value) { /* 保留用户已输入内容 */ } }
  }).catch(() => {});

  root.querySelector('#toggle-password').addEventListener('click', e => {
    const show = inputPassword.type === 'password'; inputPassword.type = show ? 'text' : 'password';
    e.currentTarget.setAttribute('aria-pressed', String(show)); e.currentTarget.setAttribute('aria-label', show ? '隐藏密码' : '显示密码'); e.currentTarget.innerHTML = icon(show ? 'eyeOff' : 'eye', 17); inputPassword.focus();
  });
  root.querySelector('#forgot-btn').addEventListener('click', () => {
    openRecoveryHint();
  });
  function openRecoveryHint() {
    import('./core.js').then(({ openModal, closeModal }) => {
      openModal({
        title: '忘记登录密码？', iconName: 'lock', subtitle: '演示环境提供以下账号找回方式', size: 'sm',
        body: `<div class="notice">${icon('info', 17)}<span>请使用页面上的演示账号快捷按钮登录；如需重置其他校内账号密码，请联系所在学院教学秘书或信息中心服务台。</span></div><div class="rule-list" style="margin-top:14px"><div class="rule-item">${icon('checkCircle', 15)}<span>学生账号：联系辅导员或学院教务员</span></div><div class="rule-item">${icon('checkCircle', 15)}<span>教师账号：联系所在学院教学办公室</span></div><div class="rule-item">${icon('checkCircle', 15)}<span>管理账号：联系教务处系统管理员</span></div></div>`,
        footer: `<button type="button" class="btn btn-primary" data-modal-close>知道了</button>`,
      });
      document.querySelectorAll('[data-modal-close]').forEach(btn => btn.addEventListener('click', () => closeModal()));
    });
  }
  root.querySelector('#login-theme').addEventListener('click', e => {
    setTheme(state.theme === 'dark' ? 'light' : 'dark');
    e.currentTarget.innerHTML = icon(state.theme === 'dark' ? 'sun' : 'moon', 16);
  });
  [inputUsername, inputPassword].forEach(el => el.addEventListener('input', () => {
    el.removeAttribute('aria-invalid');
    grid.querySelectorAll('.demo-account').forEach(btn => btn.setAttribute('aria-pressed', 'false'));
  }));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const username = inputUsername.value.trim(); const password = inputPassword.value;
    alertBox.innerHTML = '';
    if (!username) { inputUsername.setAttribute('aria-invalid', 'true'); inputUsername.focus(); showFormAlert('请输入校园账号。'); return; }
    if (!password) { inputPassword.setAttribute('aria-invalid', 'true'); inputPassword.focus(); showFormAlert('请输入登录密码。'); return; }
    busy(submit, true, '正在验证身份…');
    try {
      const data = await api('/api/auth/login', { method: 'POST', auth: false, body: { username, password } });
      if (!data.token || !data.user) throw new Error('登录响应不完整');
      await onLogin(data, root.querySelector('#remember').checked);
    } catch (err) {
      const msg = err.code === 'AUTH_USER_NOT_FOUND' || err.code === 'AUTH_BAD_PASSWORD' ? '账号或密码不正确，请重新输入。' : err.message;
      showFormAlert(msg, err.traceId); busy(submit, false);
      if (err.code === 'AUTH_USER_NOT_FOUND' || err.code === 'AUTH_BAD_PASSWORD') { inputPassword.setAttribute('aria-invalid', 'true'); inputPassword.focus(); inputPassword.select(); }
    }
  });
  function showFormAlert(message, traceId = '') {
    alertBox.innerHTML = `<div class="form-alert" role="alert">${icon('alertCircle', 17)}<div>${esc(message)}${traceId ? `<small>追踪编号 ${esc(traceId)}</small>` : ''}</div></div>`;
  }
  setTimeout(() => { if (document.body.contains(inputUsername) && !inputUsername.value) inputUsername.focus({ preventScroll: true }); }, 50);
}
