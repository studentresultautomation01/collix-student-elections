/* ==========================================================================
   app.js — Collix Student Elections: sign-in, menu and routing.
   Students:            #/my-details · #/student-elections[/<id>]
   Admin / Super User:  #/elections[/new | /<id>]
   The menu only shows these screens; the server decides what each account may do.
   ========================================================================== */

const NAV = {
  STUDENT: [
    { route: 'my-details', label: 'My Details', icon: 'user' },
    { route: 'student-elections', label: 'Student Elections', icon: 'vote' }
  ],
  ADMIN: [{ route: 'elections', label: 'Student Election Management', icon: 'vote' }],
  SUPER_USER: [{ route: 'elections', label: 'Student Election Management', icon: 'vote' }]
};

const ROUTES = {
  'login': { title: 'Sign in', fullScreen: true, page: () => LoginPage },
  'my-details': { title: 'My Details', roles: ['STUDENT'], page: () => MyDetailsPage },
  'student-elections': { title: 'Student Elections', roles: ['STUDENT'], page: () => StudentElectionsPage, param: true },
  'elections': { title: 'Student Election Management', roles: ['ADMIN', 'SUPER_USER'], page: () => ElectionAdminPage, param: true }
};

const PortalConfig = { portalOpen: true, collixUrl: null, loaded: false };

/* ---------------- sign-in ---------------- */
const LoginPage = {
  html() {
    const ic = n => Components.icon(n);
    const forgot = PortalConfig.collixUrl
      ? `<a class="cx-link" href="${Utils.escapeHtml(PortalConfig.collixUrl)}/#/forgot-password" target="_blank" rel="noopener noreferrer">Forgot Password?</a>`
      : '<span class="cx-help">Forgot your password? Reset it in Collix.</span>';
    return `
      <div class="cx-login cx-login-narrow el-login">
        <section class="cx-panel">
          <div class="cx-card">
            <div class="cx-card-head">
              <img class="el-login-logo" src="assets/collix-logo.png" alt="Collix">
              <h1>Student Elections</h1>
              <p class="el-login-sub">Sphoorthy Engineering College</p>
              <p class="el-login-sub">By Department of CSE</p>
              <span class="cx-bar" aria-hidden="true"></span>
            </div>
            ${PortalConfig.portalOpen ? '' : '<div class="el-note el-note-warn">The election portal is closed for students right now. Administrators can still sign in.</div>'}
            <form id="loginForm" class="cx-form" novalidate>
              <div id="loginErrorSlot" aria-live="assertive"></div>
              <label class="cx-label sr-only" for="userid">User ID / Hall Ticket Number</label>
              <div class="cx-input">${ic('user')}<input type="text" id="userid" placeholder="HTNumber (e.g., 24N81A05J3)" autocomplete="username" autocapitalize="off" spellcheck="false" required></div>
              <label class="cx-label sr-only" for="password">Password</label>
              <div class="cx-input">${ic('lock')}<input type="password" id="password" autocomplete="current-password" placeholder="Password" required>
                <button type="button" class="cx-eye" id="showPassword" aria-label="Show password" aria-controls="password">${ic('eyeoff')}</button></div>
              <div class="cx-row"><span class="cx-help">Use your Collix User ID and password.</span>${forgot}</div>
              <button type="submit" class="cx-btn" id="loginBtn">${ic('login')}<span>Login</span></button>
            </form>
            <div class="cx-foot">Your vote is secret: nobody can see whom you voted for.</div>
          </div>
        </section>
      </div>`;
  },
  init() {
    const form = document.getElementById('loginForm'), uid = document.getElementById('userid'), pw = document.getElementById('password');
    const slot = document.getElementById('loginErrorSlot'), btn = document.getElementById('loginBtn'), eye = document.getElementById('showPassword');
    uid.focus();
    eye.addEventListener('click', () => {
      const show = pw.type === 'password';
      pw.type = show ? 'text' : 'password';
      eye.innerHTML = Components.icon(show ? 'eye' : 'eyeoff');
      eye.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      slot.innerHTML = '';
      if (!uid.value.trim() || !pw.value) { slot.innerHTML = '<div class="login-error" role="alert">Please enter your User ID and password.</div>'; return; }
      btn.disabled = true;
      try {
        await Auth.login(uid.value.trim(), pw.value);
        pw.value = '';
        location.hash = '#/' + App.defaultRoute(Auth.getCurrentUser());
      } catch (err) {
        slot.innerHTML = `<div class="login-error" role="alert">${Utils.escapeHtml(err.message)}</div>`;
      } finally { btn.disabled = false; }
    });
  }
};

/* ---------------- my details (own record only) ---------------- */
const MyDetailsPage = {
  html() { return `${Components.pageHeader('My Details', 'Your student record, as held in Collix (read-only)', { back: false })}<div id="mdBody"><div class="card"><div class="text-muted">Loading…</div></div></div>`; },
  async init() {
    const body = document.getElementById('mdBody');
    try {
      const m = await Api.me();
      const row = (k, v) => `<div class="el-md-row"><div class="el-md-k">${Utils.escapeHtml(k)}</div><div class="el-md-v">${Utils.escapeHtml(v || '—')}</div></div>`;
      body.innerHTML = `
        <div class="card el-md">
          <div class="el-md-head"><div class="avatar el-md-avatar">${Utils.initials(m.name)}</div>
            <div><div class="el-md-name">${Utils.escapeHtml(m.name)}</div><div class="text-muted">${Utils.escapeHtml(m.htno || '')}</div></div>
            <span class="badge ${m.active ? 'badge-success' : 'badge-danger'}">${m.active ? 'Active' : 'Not active'}</span></div>
          ${row('Hall Ticket No.', m.htno)}${row('Department', m.departmentName ? `${m.departmentName} (${m.department})` : m.department)}${row('Section', m.section)}${row('Regulation', m.regulation)}
          <p class="text-muted el-md-note">If anything here is wrong, contact the college office: details are corrected in Collix, not here.</p>
          <div class="row-actions"><a class="btn btn-primary" href="#/student-elections">${Components.icon('vote')} Go to Student Elections</a></div>
        </div>`;
    } catch (err) {
      body.innerHTML = `<div class="card">${Components.emptyState({ icon: '&#9888;', title: 'Could not load your details', desc: err.message })}</div>`;
    }
  }
};

/* ---------------- shell + router ---------------- */
const App = {
  defaultRoute(user) { return !user ? 'login' : user.role === 'STUDENT' ? 'my-details' : 'elections'; },

  async init() {
    document.documentElement.setAttribute('data-theme', localStorage.getItem('theme') || 'light');
    Auth.restore();
    try { Object.assign(PortalConfig, await Api.config(), { loaded: true }); } catch (e) { /* login page still works; the error shows on sign-in */ }
    window.addEventListener('hashchange', () => this.route());
    document.addEventListener('click', e => {
      if (!e.target.closest('#pageBackBtn')) return;
      if (window.history.length > 1 && this._moved) window.history.back();
      else location.hash = '#/' + this.defaultRoute(Auth.getCurrentUser());
    });
    document.getElementById('boot-screen').classList.add('hidden');
    this.route();
  },

  parseHash() {
    const h = location.hash.replace(/^#\//, '').split('?')[0];
    const [route, param] = h.split('/');
    return { route: route || '', param: param || undefined };
  },

  route() {
    const { route, param } = this.parseHash();
    const user = Auth.getCurrentUser();
    const cfg = ROUTES[route];
    if (!cfg) { location.hash = '#/' + this.defaultRoute(user); return; }
    if (route !== 'login' && !Auth.isAuthenticated()) { location.hash = '#/login'; return; }
    if (route === 'login' && Auth.isAuthenticated()) { location.hash = '#/' + this.defaultRoute(user); return; }
    if (cfg.roles && !cfg.roles.includes(user.role)) { location.hash = '#/' + this.defaultRoute(user); return; }
    if (this._route && this._route !== route + '/' + (param || '')) this._moved = true;
    this._route = route + '/' + (param || '');
    Components.closeModal();
    const page = cfg.page();
    document.title = `${cfg.title} · Collix Elections`;
    const root = document.getElementById('app');
    if (cfg.fullScreen) { root.innerHTML = page.html(); page.init(); return; }

    root.innerHTML = `
      <div class="app-shell">
        ${this.sidebar(route, user)}
        <div class="main-wrap${localStorage.getItem('sidebarCollapsed') === 'true' ? ' sidebar-collapsed' : ''}" id="mainWrap">
          ${this.navbar(cfg.title, user)}
          <div class="page-content" id="pageContent"></div>
        </div>
      </div>`;
    this.bindShell();
    const content = document.getElementById('pageContent');
    content.innerHTML = cfg.param ? page.html(param) : page.html(user);
    page.init(content, cfg.param ? param : user);
    // landing pages have no previous screen
    if (!param) { const b = document.getElementById('pageBackBtn'); if (b) b.remove(); }
  },

  sidebar(route, user) {
    const collapsed = localStorage.getItem('sidebarCollapsed') === 'true';
    return `
      <div class="sidebar-backdrop" id="sidebarBackdrop"></div>
      <aside class="sidebar${collapsed ? ' collapsed' : ''}" id="sidebar">
        <div class="sidebar-brand">
          <img class="brand-logo" src="assets/college-seal.png" alt="">
          <span class="brand-text brand-collix">Colli<b>x</b><small>Student Elections</small></span>
        </div>
        <nav class="sidebar-nav">
          ${(NAV[user.role] || []).map(i => `<a class="nav-item${i.route === route ? ' active' : ''}" href="#/${i.route}" title="${i.label}">
            <span class="nav-icon">${Components.icon(i.icon)}</span><span class="nav-label">${i.label}</span></a>`).join('')}
        </nav>
      </aside>`;
  },

  navbar(title, user) {
    const theme = localStorage.getItem('theme') || 'light';
    return `
      <header class="navbar">
        <button class="menu-toggle" id="menuToggle" aria-label="Open or close the menu">${Components.icon('menu')}</button>
        <div class="navbar-heading">
          <div class="navbar-title">${Utils.escapeHtml(title)}</div>
          <div class="navbar-sub">Welcome, ${Utils.escapeHtml(String(user.name || '').split(' ')[0])}</div>
        </div>
        <div class="navbar-right">
          <button class="icon-btn theme-toggle" id="themeToggle" title="Toggle theme" aria-label="Toggle theme">${Components.icon(theme === 'dark' ? 'sun' : 'moon')}</button>
          <div class="user-chip"><div class="avatar">${Utils.initials(user.name)}</div>
            <div class="user-meta"><div class="name">${Utils.escapeHtml(user.name)}</div><div class="role">${ROLE_LABELS[user.role] || ''}</div></div></div>
          <button class="icon-btn danger logout-btn" id="logoutBtn" title="Log out" aria-label="Log out">${Components.icon('logout')}</button>
        </div>
      </header>`;
  },

  bindShell() {
    document.getElementById('themeToggle').onclick = () => {
      const next = (localStorage.getItem('theme') || 'light') === 'dark' ? 'light' : 'dark';
      localStorage.setItem('theme', next);
      document.documentElement.setAttribute('data-theme', next);
      this.route();
    };
    document.getElementById('logoutBtn').onclick = async () => { await Auth.logout(); location.hash = '#/login'; };
    const closeDrawer = () => document.body.classList.remove('sidebar-open');
    document.getElementById('menuToggle').onclick = () => {
      if (window.matchMedia('(max-width: 900px)').matches) { document.body.classList.toggle('sidebar-open'); return; }
      const c = localStorage.getItem('sidebarCollapsed') === 'true';
      localStorage.setItem('sidebarCollapsed', String(!c));
      document.getElementById('sidebar').classList.toggle('collapsed', !c);
      document.getElementById('mainWrap').classList.toggle('sidebar-collapsed', !c);
    };
    document.getElementById('sidebarBackdrop').onclick = closeDrawer;
    document.querySelectorAll('.sidebar .nav-item').forEach(a => a.addEventListener('click', closeDrawer));
  }
};

document.addEventListener('DOMContentLoaded', () => App.init());
