/* ============================================================================
   election-pages.js — Student Election Management
     ElectionAdminPage    #/elections            list           (SUPER_USER, ADMIN)
                          #/elections/new        create
                          #/elections/<id>       Details · Positions & Candidates · Preview · Results · Audit log
     StudentElectionsPage #/student-elections        eligible elections        (STUDENT)
                          #/student-elections/<id>   vote → review → confirm  /  results
   Every rule is enforced by the server (/api/elections, /api/student/elections); these pages only reflect it.
   ============================================================================ */

const ElUi = {
  e: s => Utils.escapeHtml(s === undefined || s === null ? '' : String(s)),
  spinner: '<div class="card"><div class="text-muted" style="padding:24px;text-align:center;">Loading…</div></div>',
  phaseBadge(phase, label) {
    const cls = { DRAFT: 'badge-neutral', UPCOMING: 'badge-info', ONGOING: 'badge-success', CLOSED: 'badge-warning', RESULTS_PUBLISHED: 'badge-success', CANCELLED: 'badge-danger' }[phase] || 'badge-neutral';
    return `<span class="badge ${cls}">${ElUi.e(label || phase)}</span>`;
  },
  errorCard(err) {
    return `<div class="card">${Components.emptyState({ icon: '&#9888;', title: 'Could not load this page', desc: err && err.message ? err.message : 'Please try again.' })}</div>`;
  },
  /** student-style ballot: one card per position, radio buttons (one choice per position) */
  ballotHtml(el, { selections = {}, disabled = false, name = 'ballot' } = {}) {
    const e = ElUi.e;
    if (!el.positions || !el.positions.length) return `<div class="card">${Components.emptyState({ icon: '&#128499;', title: 'No positions', desc: 'This election has no positions yet.' })}</div>`;
    return el.positions.map(p => `
      <div class="card el-pos" data-pos="${p.id}">
        <div class="card-title">${e(p.name)} ${p.required ? '<span class="badge badge-info">Required</span>' : '<span class="badge badge-neutral">Optional</span>'}
          <div class="card-subtitle">${p.description ? e(p.description) + ' · ' : ''}Select <strong>one</strong> candidate${p.required ? '' : ' (or leave it empty)'}</div></div>
        <div class="el-cands">
          ${p.candidates.map(c => `
            <label class="el-cand ${String(selections[p.id]) === String(c.id) ? 'selected' : ''}">
              <input type="radio" name="${name}-${p.id}" value="${c.id}" ${String(selections[p.id]) === String(c.id) ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
              <span class="el-avatar">${e((c.name || '?').trim().charAt(0).toUpperCase())}</span>
              <span class="el-cand-body"><strong>${e(c.name)}</strong>
                <small class="text-muted">${[c.htno, c.department, c.section && 'Sec ' + c.section, c.yearSemester].filter(Boolean).map(e).join(' · ')}</small>
                ${c.manifesto ? `<small class="el-manifesto">${e(c.manifesto)}</small>` : ''}</span>
              <span class="el-tick">&#10003;</span>
            </label>`).join('')}
          ${!p.required && !disabled ? `<button class="btn btn-sm btn-outline el-clear" data-clear="${p.id}" type="button">Leave ${e(p.name)} empty</button>` : ''}
        </div>
      </div>`).join('');
  },
  infoHeader(el) {
    const e = ElUi.e;
    return `<div class="card el-head">
      <div class="el-head-top"><div><div class="el-club">${e(el.clubName)}</div><h2 class="el-title">${e(el.title)}</h2></div>${ElUi.phaseBadge(el.phase, el.phaseLabel)}</div>
      ${el.description ? `<p>${e(el.description)}</p>` : ''}
      <div class="el-dates"><span>&#128197; Voting opens <strong>${e(el.startsLabel)}</strong></span><span>&#9201; Closes <strong>${e(el.endsLabel)}</strong></span></div>
      ${el.instructions ? `<div class="el-instructions"><strong>Instructions</strong><div>${e(el.instructions).replace(/\n/g, '<br>')}</div></div>` : ''}
    </div>`;
  },
  resultsTables(r, { admin = false } = {}) {
    const e = ElUi.e;
    return r.positions.map(p => `
      <div class="card"><div class="card-title">${e(p.name)}
        <div class="card-subtitle">${p.validVotes} valid vote${p.validVotes === 1 ? '' : 's'}${admin && p.abstained ? ` · ${p.abstained} left empty` : ''} ·
          ${p.outcome === 'TIE' ? `<span class="badge badge-warning">Tie</span> ${p.tiedCandidates.map(e).join(', ')} — follow the institution's tie-resolution process` : p.outcome === 'LEADING' ? `Leading: <strong>${e(p.leader)}</strong>` : 'No votes'}</div></div>
        <div class="table-wrap"><table class="table"><thead><tr><th>Candidate</th><th>Department</th><th style="text-align:right">Votes</th><th style="width:40%">Vote share</th></tr></thead><tbody>
          ${p.candidates.map(c => `<tr><td><strong>${e(c.name)}</strong> ${c.leading ? '<span class="badge badge-success">Leading</span>' : c.tie ? '<span class="badge badge-warning">Tie</span>' : ''}</td><td>${e(c.department || '—')}</td>
            <td style="text-align:right">${c.votes}</td><td><div class="el-bar"><span style="width:${c.share}%"></span></div><small>${c.share}%</small></td></tr>`).join('')}
        </tbody></table></div></div>`).join('');
  }
};

/* =============================================================== ADMIN */
const ElectionAdminPage = {
  _id: null, _tab: 'details', _el: null, _opts: null,
  html(param) {
    this._id = param || null;
    if (!param) return `${Components.pageHeader('Student Election Management', 'Create club elections, add positions and candidates, choose eligible departments, publish and view results')}<div id="elBody">${ElUi.spinner}</div>`;
    return `${Components.pageHeader(param === 'new' ? 'Create Election' : 'Election', param === 'new' ? 'Election details and eligible departments' : 'Configure, preview, publish and view results')}<div id="elBody">${ElUi.spinner}</div>`;
  },
  async init(root, param) {
    const back = document.getElementById('pageBackBtn');
    if (back) back.onclick = () => { location.hash = '#/elections'; };
    try {
      this._opts = this._opts || await Api.electionOptions();
      if (!param) return this.renderList();
      if (param === 'new') return this.renderDetailsForm(null);
      this._tab = this._tab || 'details';
      await this.load();
    } catch (err) { document.getElementById('elBody').innerHTML = ElUi.errorCard(err); }
  },
  async load() { this._el = await Api.getElection(this._id); this.renderElection(); },

  /* ---------------- list ---------------- */
  async renderList(filters = {}) {
    const e = ElUi.e, body = document.getElementById('elBody');
    const rows = await Api.listElections(filters);
    body.innerHTML = `
      <div class="filter-bar">
        <div class="field"><label for="elSearch">Search</label><input class="input" id="elSearch" placeholder="Title or club" value="${e(filters.search || '')}"></div>
        <div class="field"><label for="elPhase">Status</label><select class="select" id="elPhase">
          ${[['', 'All'], ['DRAFT', 'Draft'], ['UPCOMING', 'Upcoming'], ['ONGOING', 'Ongoing'], ['CLOSED', 'Closed'], ['RESULTS_PUBLISHED', 'Results Published'], ['CANCELLED', 'Cancelled']].map(([v, l]) => `<option value="${v}" ${filters.phase === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="field"><label>&nbsp;</label><button class="btn btn-outline" id="elFilter">Apply</button></div>
        <div class="field" style="margin-left:auto"><label>&nbsp;</label><button class="btn btn-primary" id="elCreate">+ Create Election</button></div>
      </div>
      ${rows.length ? `<div class="card"><div class="table-wrap"><table class="table"><thead><tr><th>Election</th><th>Eligible departments</th><th>Voting window</th><th>Positions</th><th>Candidates</th><th>Ballots</th><th>Status</th><th></th></tr></thead><tbody>
        ${rows.map(r => `<tr><td><strong>${e(r.title)}</strong><br><small class="text-muted">${e(r.clubName)}</small></td>
          <td>${r.allDepartments ? '<span class="badge badge-info">All departments</span>' : r.departments.map(d => `<span class="badge badge-neutral">${e(d.code || d.name)}</span>`).join(' ')}</td>
          <td><small>${e(r.startsLabel)}<br>to ${e(r.endsLabel)}</small></td><td>${r.positions}</td><td>${r.candidates}</td><td>${r.ballots}</td>
          <td>${ElUi.phaseBadge(r.phase, r.phaseLabel)}</td><td><a class="btn btn-sm btn-outline" href="#/elections/${r.id}">Open</a></td></tr>`).join('')}
      </tbody></table></div></div>` : `<div class="card">${Components.emptyState({ icon: '&#128499;', title: 'No elections yet', desc: 'Press + Create Election to set up the first club election.' })}</div>`}`;
    document.getElementById('elCreate').onclick = () => { location.hash = '#/elections/new'; };
    document.getElementById('elFilter').onclick = () => this.renderList({ search: document.getElementById('elSearch').value.trim(), phase: document.getElementById('elPhase').value });
  },

  /* ---------------- details form (create / edit) ---------------- */
  renderDetailsForm(el, host) {
    const e = ElUi.e, o = this._opts, v = el || { allDepartments: false, departmentIds: [], resultsVisible: true };
    const locked = el && !el.editable;
    const html = `
      <div class="card">
        <div class="card-title">Election details<div class="card-subtitle">Times are in ${e(o.timezone)} (server time). ${locked ? '<strong>Voting has started or the election has ended — details can no longer be changed.</strong>' : ''}</div></div>
        <div class="form-grid">
          <div class="field"><label for="efTitle">Election Title <span class="req">*</span></label><input class="input" id="efTitle" maxlength="150" value="${e(v.title)}" placeholder="e.g. Student Club Election 2026" ${locked ? 'disabled' : ''}></div>
          <div class="field"><label for="efClub">Club Name <span class="req">*</span></label><input class="input" id="efClub" maxlength="150" value="${e(v.clubName)}" placeholder="e.g. Tech Club" ${locked ? 'disabled' : ''}></div>
          <div class="field"><label for="efStart">Start Date &amp; Time <span class="req">*</span></label><input class="input" type="datetime-local" id="efStart" value="${e(v.startsLocal)}" ${locked ? 'disabled' : ''}></div>
          <div class="field"><label for="efEnd">End Date &amp; Time <span class="req">*</span></label><input class="input" type="datetime-local" id="efEnd" value="${e(v.endsLocal)}" ${locked ? 'disabled' : ''}></div>
        </div>
        <div class="field" style="margin-bottom:12px"><label for="efDesc">Description</label><textarea class="input" id="efDesc" rows="2" maxlength="4000" ${locked ? 'disabled' : ''}>${e(v.description)}</textarea></div>
        <div class="field" style="margin-bottom:12px"><label for="efInstr">Instructions for students</label><textarea class="input" id="efInstr" rows="3" maxlength="4000" placeholder="e.g. Select one candidate for each position. Votes cannot be changed after submission." ${locked ? 'disabled' : ''}>${e(v.instructions)}</textarea></div>
        <div class="field"><label>Eligible Departments <span class="req">*</span></label>
          <label class="el-check"><input type="checkbox" id="efAll" ${v.allDepartments ? 'checked' : ''} ${locked ? 'disabled' : ''}> <strong>All departments</strong> <small class="text-muted">(every department in the department master: ${o.departments.map(d => e(d.code || d.name)).join(', ')})</small></label>
          <div class="el-deps" id="efDeps">${o.departments.map(d => `<label class="el-check"><input type="checkbox" class="efDep" value="${d.id}" ${(v.departmentIds || []).includes(d.id) ? 'checked' : ''} ${locked || v.allDepartments ? 'disabled' : ''}> ${e(d.code)} <small class="text-muted">${d.name !== d.code ? e(d.name) : ''}</small></label>`).join('')}</div>
          <small class="text-muted" id="efDepNote"></small>
        </div>
        <label class="el-check" style="margin-top:12px"><input type="checkbox" id="efVisible" ${v.resultsVisible ? 'checked' : ''} ${locked ? 'disabled' : ''}> Students may see the results after I publish them</label>
        <div class="el-note">Secret ballot: the website records <em>that</em> a student voted separately from <em>what</em> they chose. Nobody — including administrators — can see an individual student's choices.</div>
        ${locked ? '' : `<div class="row-actions" style="margin-top:14px"><button class="btn btn-primary" id="efSave">${el ? 'Save changes' : 'Create election (as draft)'}</button>${el ? '' : '<button class="btn btn-outline" id="efCancel">Cancel</button>'}</div>`}
      </div>`;
    (host || document.getElementById('elBody')).innerHTML = html;
    const all = document.getElementById('efAll');
    const note = () => {
      const sel = [...document.querySelectorAll('.efDep:checked')].map(x => o.departments.find(d => String(d.id) === x.value)).filter(Boolean);
      document.getElementById('efDepNote').textContent = all.checked ? `Included: all ${o.departments.length} departments.` : sel.length ? `Included: ${sel.map(d => d.code || d.name).join(', ')}.` : 'No department selected yet.';
    };
    if (!locked) {
      all.onchange = () => { document.querySelectorAll('.efDep').forEach(c => { c.disabled = all.checked; }); note(); };
      document.querySelectorAll('.efDep').forEach(c => c.addEventListener('change', note));
    }
    note();
    const save = document.getElementById('efSave');
    if (save) save.onclick = async () => {
      const body = { title: document.getElementById('efTitle').value, clubName: document.getElementById('efClub').value, startsLocal: document.getElementById('efStart').value, endsLocal: document.getElementById('efEnd').value,
        description: document.getElementById('efDesc').value, instructions: document.getElementById('efInstr').value, allDepartments: all.checked,
        departmentIds: [...document.querySelectorAll('.efDep:checked')].map(x => Number(x.value)), resultsVisible: document.getElementById('efVisible').checked };
      save.disabled = true;
      try {
        if (el) { await Api.updateElection(el.id, body); Components.showToast({ message: 'Election details saved.', type: 'success' }); await this.load(); }
        else { const r = await Api.createElection(body); Components.showToast({ message: 'Election created as a draft. Now add the positions and candidates.', type: 'success' }); this._tab = 'positions'; location.hash = `#/elections/${r.id}`; }
      } catch (err) { save.disabled = false; Components.showToast({ message: err.fields && !err.fields.problems ? Object.values(err.fields).join(' ') : err.message, type: 'error', duration: 6000 }); }
    };
    const cancel = document.getElementById('efCancel'); if (cancel) cancel.onclick = () => { location.hash = '#/elections'; };
  },

  /* ---------------- one election ---------------- */
  renderElection() {
    const e = ElUi.e, el = this._el, body = document.getElementById('elBody');
    const tabs = [['details', 'Details'], ['positions', `Positions & Candidates (${el.positions.length})`], ['preview', 'Preview'], ['results', 'Results'], ['audit', 'Audit log']];
    const actions = [];
    if (el.status === 'DRAFT') actions.push('<button class="btn btn-primary" id="eaPublish">Publish election</button>', '<button class="btn btn-outline" id="eaDelete">Delete draft</button>');
    if (el.status === 'PUBLISHED' && el.phase !== 'CLOSED') actions.push('<button class="btn btn-outline" id="eaClose">Close voting now</button>');
    if ((el.phase === 'CLOSED') && !el.resultsPublished) actions.push('<button class="btn btn-primary" id="eaResults">Publish results</button>');
    if (['DRAFT', 'UPCOMING', 'ONGOING'].includes(el.phase)) actions.push('<button class="btn btn-outline el-danger" id="eaCancel">Cancel election</button>');
    body.innerHTML = `
      <div class="card el-head"><div class="el-head-top"><div><div class="el-club">${e(el.clubName)}</div><h2 class="el-title">${e(el.title)}</h2>
        <div class="text-muted">${e(el.startsLabel)} → ${e(el.endsLabel)} · ${el.allDepartments ? 'All departments' : el.departments.map(d => e(d.code)).join(', ')} · ${el.eligibleStudents} eligible student${el.eligibleStudents === 1 ? '' : 's'} · ${el.ballots} ballot${el.ballots === 1 ? '' : 's'} submitted</div></div>
        ${ElUi.phaseBadge(el.phase, el.phaseLabel)}</div>
        ${el.cancelReason ? `<div class="el-note el-note-danger">Cancelled: ${e(el.cancelReason)} — submitted ballots are kept and results are not shown.</div>` : ''}
        ${actions.length ? `<div class="row-actions" style="margin-top:12px">${actions.join('')}</div>` : ''}</div>
      <div class="tabs" style="margin-bottom:14px">${tabs.map(([k, l]) => `<button class="tab-btn ${this._tab === k ? 'active' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>
      <div id="elTab"></div>`;
    body.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => { this._tab = b.dataset.tab; this.renderElection(); }; });
    const act = (id, fn) => { const b = document.getElementById(id); if (b) b.onclick = fn; };
    act('eaPublish', () => this.confirmAction('Publish election', `<p>Publish <strong>${e(el.title)}</strong>?</p><p>It becomes visible to students of the eligible departments. Voting opens on <strong>${e(el.startsLabel)}</strong>. Positions and candidates can still be changed until then; after that only “Close voting now” or “Cancel” are possible.</p>`, 'Publish', () => Api.electionAction(el.id, 'publish'), 'Election published.'));
    act('eaClose', () => this.confirmAction('Close voting now', `<p>Close voting for <strong>${e(el.title)}</strong> now (scheduled end ${e(el.endsLabel)})?</p><p>No more ballots will be accepted and the election cannot be reopened.</p>`, 'Close voting', () => Api.electionAction(el.id, 'close'), 'Voting closed.'));
    act('eaResults', () => this.confirmAction('Publish results', `<p>Publish the results of <strong>${e(el.title)}</strong>?</p><p>${el.resultsVisible ? 'Students of the eligible departments will be able to see them.' : 'Student result visibility is OFF for this election — results stay visible to administrators only.'}</p>`, 'Publish results', () => Api.electionAction(el.id, 'publish-results'), 'Results published.'));
    act('eaDelete', () => this.confirmAction('Delete draft', `<p>Delete the draft <strong>${e(el.title)}</strong> with its positions and candidates? This is recorded in the audit log.</p>`, 'Delete', async () => { await Api.deleteElection(el.id); location.hash = '#/elections'; }, 'Draft deleted.', true));
    act('eaCancel', () => {
      const m = Components.showModal({ title: 'Cancel election', bodyHtml: `<p>Cancel <strong>${e(el.title)}</strong>? Voting stops and results are never shown. ${el.ballots ? `The ${el.ballots} ballot(s) already submitted are <strong>kept</strong>, not deleted.` : ''}</p><div class="field"><label for="ecReason">Reason <span class="req">*</span></label><textarea class="input" id="ecReason" rows="2" maxlength="500"></textarea></div>`,
        footerHtml: '<button class="btn btn-outline" id="ecNo">Keep election</button><button class="btn btn-primary el-danger-fill" id="ecYes">Cancel election</button>' });
      m.querySelector('#ecNo').onclick = () => Components.closeModal();
      m.querySelector('#ecYes').onclick = async () => {
        try { await Api.electionAction(el.id, 'cancel', { reason: m.querySelector('#ecReason').value }); Components.closeModal(); Components.showToast({ message: 'Election cancelled.', type: 'success' }); await this.load(); }
        catch (err) { Components.showToast({ message: err.message, type: 'error' }); }
      };
    });
    const host = document.getElementById('elTab');
    if (this._tab === 'details') this.renderDetailsForm(el, host);
    else if (this._tab === 'positions') this.renderPositions(host);
    else if (this._tab === 'preview') this.renderPreview(host);
    else if (this._tab === 'results') this.renderResults(host);
    else this.renderAudit(host);
  },
  confirmAction(title, bodyHtml, label, fn, okMsg, danger = false) {
    const m = Components.showModal({ title, bodyHtml, footerHtml: `<button class="btn btn-outline" id="caNo">Go back</button><button class="btn btn-primary ${danger ? 'el-danger-fill' : ''}" id="caYes">${label}</button>` });
    m.querySelector('#caNo').onclick = () => Components.closeModal();
    m.querySelector('#caYes').onclick = async () => {
      m.querySelector('#caYes').disabled = true;
      try { await fn(); Components.closeModal(); Components.showToast({ message: okMsg, type: 'success' }); if (this._id && location.hash.includes(String(this._id))) await this.load(); }
      catch (err) { m.querySelector('#caYes').disabled = false; Components.closeModal(); Components.showToast({ message: err.message, type: 'error', duration: 7000 }); }
    };
  },

  /* ---------------- positions & candidates ---------------- */
  renderPositions(host) {
    const e = ElUi.e, el = this._el, can = el.editable;
    host.innerHTML = `
      ${can ? '' : '<div class="el-note">Voting has started or the election has ended, so positions and candidates are locked.</div>'}
      ${el.positions.map(p => `
        <div class="card" data-p="${p.id}">
          <div class="card-title row-actions" style="justify-content:space-between">
            <div>${p.displayOrder}. ${e(p.name)} ${p.required ? '<span class="badge badge-info">Required</span>' : '<span class="badge badge-neutral">Optional</span>'} <span class="badge badge-neutral">1 selection</span>
              ${p.description ? `<div class="card-subtitle">${e(p.description)}</div>` : ''}${!p.candidates.length ? '<div class="card-subtitle" style="color:#b45309">No candidates yet — add at least one before publishing.</div>' : ''}</div>
            ${can ? `<div class="row-actions"><button class="btn btn-sm btn-outline" data-editp="${p.id}">Edit position</button><button class="btn btn-sm btn-outline el-danger" data-delp="${p.id}">Remove</button></div>` : ''}
          </div>
          <div class="table-wrap"><table class="table"><thead><tr><th>#</th><th>Candidate</th><th>HTNO</th><th>Department</th><th>Section / Year</th><th>Profile</th>${can ? '<th></th>' : ''}</tr></thead><tbody>
            ${p.candidates.length ? p.candidates.map(c => `<tr><td>${c.displayOrder}</td><td><strong>${e(c.name)}</strong>${c.studentId ? '' : ' <span class="badge badge-warning" title="Not linked to a student record">Not linked</span>'}</td><td class="mono">${e(c.htno || '—')}</td><td>${e(c.department || '—')}</td>
              <td>${e([c.section && 'Sec ' + c.section, c.yearSemester].filter(Boolean).join(' · ') || '—')}</td><td><small>${e(c.manifesto || '')}</small></td>
              ${can ? `<td class="row-actions"><button class="btn btn-sm btn-outline" data-editc="${c.id}" data-pp="${p.id}">Edit</button><button class="btn btn-sm btn-outline el-danger" data-delc="${c.id}">Remove</button></td>` : ''}</tr>`).join('')
              : `<tr><td colspan="7" class="text-muted">No candidates.</td></tr>`}
          </tbody></table></div>
          ${can ? `<div class="row-actions" style="margin-top:10px"><button class="btn btn-sm btn-primary" data-addc="${p.id}">+ Add candidate to ${e(p.name)}</button></div>` : ''}
        </div>`).join('')}
      ${!el.positions.length ? `<div class="card">${Components.emptyState({ icon: '&#128499;', title: 'No positions yet', desc: 'Add the positions to be elected, e.g. President, Vice President, Secretary, Committee Member.' })}</div>` : ''}
      ${can ? '<div class="row-actions"><button class="btn btn-primary" id="epAdd">+ Add position</button></div>' : ''}`;
    const find = id => el.positions.find(p => String(p.id) === String(id));
    const addBtn = document.getElementById('epAdd'); if (addBtn) addBtn.onclick = () => this.positionDialog(null);
    host.querySelectorAll('[data-editp]').forEach(b => { b.onclick = () => this.positionDialog(find(b.dataset.editp)); });
    host.querySelectorAll('[data-delp]').forEach(b => { b.onclick = () => { const p = find(b.dataset.delp); this.confirmAction('Remove position', `<p>Remove <strong>${e(p.name)}</strong>${p.candidates.length ? ` and its ${p.candidates.length} candidate(s)` : ''}?</p>`, 'Remove', () => Api.removeElectionPosition(el.id, p.id), 'Position removed.', true); }; });
    host.querySelectorAll('[data-addc]').forEach(b => { b.onclick = () => this.candidateDialog(find(b.dataset.addc), null); });
    host.querySelectorAll('[data-editc]').forEach(b => { b.onclick = () => { const p = find(b.dataset.pp); this.candidateDialog(p, p.candidates.find(c => String(c.id) === b.dataset.editc)); }; });
    host.querySelectorAll('[data-delc]').forEach(b => { b.onclick = () => { const c = el.positions.flatMap(p => p.candidates.map(x => ({ ...x, pos: p.name }))).find(x => String(x.id) === b.dataset.delc); this.confirmAction('Remove candidate', `<p>Remove <strong>${e(c.name)}</strong> from ${e(c.pos)}?</p>`, 'Remove', () => Api.removeElectionCandidate(el.id, c.id), 'Candidate removed.', true); }; });
  },
  positionDialog(p) {
    const e = ElUi.e, el = this._el;
    const m = Components.showModal({ title: p ? 'Edit position' : 'Add position', bodyHtml: `
      <div class="field" style="margin-bottom:10px"><label for="pfName">Position Name <span class="req">*</span></label><input class="input" id="pfName" maxlength="100" value="${e(p ? p.name : '')}" placeholder="e.g. President"></div>
      <div class="field" style="margin-bottom:10px"><label for="pfDesc">Description</label><input class="input" id="pfDesc" maxlength="500" value="${e(p ? p.description : '')}"></div>
      <div class="form-grid"><div class="field"><label for="pfOrder">Display Order</label><input class="input" type="number" min="1" id="pfOrder" value="${p ? p.displayOrder : el.positions.length + 1}"></div>
        <div class="field"><label for="pfMax">Maximum Selections</label><input class="input" id="pfMax" value="1" disabled></div></div>
      <label class="el-check"><input type="checkbox" id="pfReq" ${!p || p.required ? 'checked' : ''}> Required — a student must choose a candidate for this position</label>`,
      footerHtml: `<button class="btn btn-outline" id="pfNo">Cancel</button><button class="btn btn-primary" id="pfYes">${p ? 'Save' : 'Add position'}</button>` });
    m.querySelector('#pfNo').onclick = () => Components.closeModal();
    m.querySelector('#pfYes').onclick = async () => {
      const body = { name: m.querySelector('#pfName').value, description: m.querySelector('#pfDesc').value, displayOrder: Number(m.querySelector('#pfOrder').value), required: m.querySelector('#pfReq').checked };
      try { p ? await Api.updateElectionPosition(el.id, p.id, body) : await Api.addElectionPosition(el.id, body); Components.closeModal(); Components.showToast({ message: p ? 'Position saved.' : 'Position added.', type: 'success' }); await this.load(); }
      catch (err) { Components.showToast({ message: err.message, type: 'error' }); }
    };
  },
  candidateDialog(p, c) {
    const e = ElUi.e, el = this._el;
    const m = Components.showModal({ title: c ? `Edit candidate — ${p.name}` : `Add candidate — ${p.name}`, bodyHtml: `
      <div class="form-grid"><div class="field"><label for="cfHtno">Hall Ticket No. / Roll No.</label><input class="input mono" id="cfHtno" maxlength="30" value="${e(c ? c.htno : '')}" placeholder="e.g. 24J41A0501"></div>
        <div class="field"><label>&nbsp;</label><button class="btn btn-outline" id="cfFind" type="button">Find student</button></div></div>
      <div id="cfFound" class="el-note" style="display:none"></div>
      <div class="field" style="margin-bottom:10px"><label for="cfName">Display Name</label><input class="input" id="cfName" maxlength="150" value="${e(c ? c.name : '')}" placeholder="Filled from the student record"></div>
      <div class="form-grid"><div class="field"><label for="cfYear">Year / Semester</label><input class="input" id="cfYear" maxlength="20" value="${e(c ? c.yearSemester : '')}" placeholder="e.g. III-I"></div>
        <div class="field"><label for="cfOrder">Display Order</label><input class="input" type="number" min="1" id="cfOrder" value="${c ? c.displayOrder : p.candidates.length + 1}"></div></div>
      <div class="field"><label for="cfMan">Short profile / manifesto (optional)</label><textarea class="input" id="cfMan" rows="2" maxlength="1000">${e(c ? c.manifesto : '')}</textarea></div>
      <small class="text-muted">The Hall Ticket No. is checked against the student records (must be an active student; the same student cannot be added twice to one position).</small>`,
      footerHtml: `<button class="btn btn-outline" id="cfNo">Cancel</button><button class="btn btn-primary" id="cfYes">${c ? 'Save' : 'Add candidate'}</button>` });
    const found = m.querySelector('#cfFound');
    m.querySelector('#cfFind').onclick = async () => {
      try {
        const s = await Api.electionLookupStudent(m.querySelector('#cfHtno').value);
        found.style.display = ''; found.innerHTML = `<strong>${e(s.name)}</strong> · ${e(s.htno)} · ${e(s.department)}${s.section ? ' · Sec ' + e(s.section) : ''} ${s.active ? '<span class="badge badge-success">Active</span>' : '<span class="badge badge-danger">Not active</span>'}`;
        if (!m.querySelector('#cfName').value) m.querySelector('#cfName').value = s.name;
      } catch (err) { found.style.display = ''; found.textContent = err.message; }
    };
    m.querySelector('#cfNo').onclick = () => Components.closeModal();
    m.querySelector('#cfYes').onclick = async () => {
      const body = { htno: m.querySelector('#cfHtno').value, name: m.querySelector('#cfName').value, yearSemester: m.querySelector('#cfYear').value, displayOrder: Number(m.querySelector('#cfOrder').value), manifesto: m.querySelector('#cfMan').value };
      try {
        const r = c ? await Api.updateElectionCandidate(el.id, c.id, body) : await Api.addElectionCandidate(el.id, p.id, body);
        Components.closeModal(); Components.showToast({ message: (c ? 'Candidate saved.' : 'Candidate added.') + (r && r.warning ? ' ' + r.warning : ''), type: r && r.warning ? 'warning' : 'success' }); await this.load();
      } catch (err) { Components.showToast({ message: err.message, type: 'error' }); }
    };
  },

  /* ---------------- preview ---------------- */
  renderPreview(host) {
    host.innerHTML = `<div class="el-note">Preview — this is exactly what an eligible student sees. Nothing can be submitted from here.</div>${ElUi.infoHeader(this._el)}<div class="el-preview">${ElUi.ballotHtml(this._el, { disabled: true, name: 'preview' })}</div>`;
  },

  /* ---------------- results ---------------- */
  async renderResults(host) {
    const e = ElUi.e;
    host.innerHTML = ElUi.spinner;
    try {
      const r = await Api.electionResults(this._el.id);
      const stat = (label, value, sub) => `<div class="card el-stat"><div class="text-muted">${label}</div><div class="el-stat-v">${value}</div>${sub ? `<small class="text-muted">${sub}</small>` : ''}</div>`;
      host.innerHTML = `
        <div class="el-stats">${stat('Eligible students', r.eligible)}${stat('Voted', r.voted)}${stat('Did not vote', r.notVoted)}${stat('Participation', r.participation + '%')}${stat('Rejected submissions', r.rejectedSubmissions, 'refused by the server, not counted')}</div>
        <div class="card"><div class="card-title">Participation by department<div class="card-subtitle">Who took part — never what they chose</div></div>
          <div class="table-wrap"><table class="table"><thead><tr><th>Department</th><th style="text-align:right">Eligible</th><th style="text-align:right">Voted</th><th style="width:40%">Participation</th></tr></thead><tbody>
          ${r.byDepartment.map(d => `<tr><td>${e(d.department)}</td><td style="text-align:right">${d.eligible}</td><td style="text-align:right">${d.voted}</td><td><div class="el-bar"><span style="width:${d.participation}%"></span></div><small>${d.participation}%</small></td></tr>`).join('')}</tbody></table></div></div>
        ${r.available ? `<div class="row-actions" style="margin-bottom:12px"><button class="btn btn-outline" id="erXlsx">Download Excel</button><button class="btn btn-outline" id="erPdf">Download PDF</button>
            ${r.election.resultsPublished ? `<span class="badge badge-success">Results published${r.election.resultsVisible ? ' — visible to students' : ' — administrators only'}</span>` : '<span class="badge badge-warning">Not yet published to students</span>'}</div>${ElUi.resultsTables(r, { admin: true })}`
          : `<div class="card">${Components.emptyState({ icon: '&#128274;', title: 'Candidate results not available yet', desc: r.reason })}</div>`}`;
      if (r.available) {
        const rows = r.positions.flatMap(p => p.candidates.map(c => ({ position: p.name, candidate: c.name, department: c.department || '', votes: c.votes, share: c.share + '%', outcome: c.leading ? 'Leading' : c.tie ? 'Tie' : '' })));
        const cols = [{ key: 'position', label: 'Position' }, { key: 'candidate', label: 'Candidate' }, { key: 'department', label: 'Department' }, { key: 'votes', label: 'Votes' }, { key: 'share', label: 'Vote Share' }, { key: 'outcome', label: 'Outcome' }];
        const meta = [{ label: 'Club', value: r.election.clubName }, { label: 'Voting', value: `${r.election.startsLabel} – ${r.election.endsLabel}` }, { label: 'Eligible', value: r.eligible }, { label: 'Voted', value: `${r.voted} (${r.participation}%)` }];
        const fname = `Election_Results_${r.election.title.replace(/[^A-Za-z0-9]+/g, '_')}`;
        document.getElementById('erXlsx').onclick = () => Utils.exportToExcel({ filename: fname + '.xlsx', title: `${r.election.title} — Results`, subtitle: r.election.clubName, meta, columns: cols, rows, sheetName: 'Results' }).catch(err => Components.showToast({ message: err.message, type: 'error' }));
        document.getElementById('erPdf').onclick = () => Utils.exportToPDF({ filename: fname + '.pdf', title: `${r.election.title} — Results`, subtitle: r.election.clubName, meta, summary: [{ label: 'Eligible', value: r.eligible }, { label: 'Voted', value: r.voted }, { label: 'Participation', value: r.participation + '%' }], summaryTitle: 'Participation', columns: cols, rows, orientation: 'portrait' }).catch(err => Components.showToast({ message: err.message, type: 'error' }));
      }
    } catch (err) { host.innerHTML = ElUi.errorCard(err); }
  },

  /* ---------------- audit ---------------- */
  async renderAudit(host) {
    const e = ElUi.e;
    host.innerHTML = ElUi.spinner;
    try {
      const rows = await Api.electionAudit(this._el.id);
      const fmt = o => o ? Object.entries(o).filter(([k]) => !k.startsWith('_')).map(([k, v]) => `<div><span class="text-muted">${e(k)}:</span> ${e(Array.isArray(v) ? v.join(', ') : typeof v === 'object' && v !== null ? JSON.stringify(v) : v)}</div>`).join('') : '—';
      host.innerHTML = `<div class="card"><div class="card-title">Audit log<div class="card-subtitle">Every administrative change to this election. Votes are never recorded here.</div></div>
        <div class="table-wrap"><table class="table"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Before</th><th>After</th></tr></thead><tbody>
        ${rows.length ? rows.map(a => `<tr><td><small>${AuditLogPage.when ? AuditLogPage.when(a.at) : e(a.at)}</small></td><td>${e(a.actorName || '—')}</td><td>${AuditLogPage.actionBadge(a.action)}</td><td><small>${fmt(a.before)}</small></td><td><small>${fmt(a.after)}</small></td></tr>`).join('') : '<tr><td colspan="5" class="text-muted">No entries.</td></tr>'}
        </tbody></table></div></div>`;
    } catch (err) { host.innerHTML = ElUi.errorCard(err); }
  }
};

/* =============================================================== STUDENT */
const StudentElectionsPage = {
  _id: null, _el: null, _sel: {}, _step: 'vote',
  html(param) {
    this._id = param || null; this._sel = {}; this._step = 'vote';
    return `${Components.pageHeader('Student Elections', param ? '' : 'Club elections you are eligible to vote in')}<div id="seBody">${ElUi.spinner}</div>`;
  },
  async init(root, param) {
    const back = document.getElementById('pageBackBtn');
    if (back) back.onclick = () => { location.hash = param ? '#/student-elections' : '#/my-details'; };
    try { if (!param) await this.renderList(); else await this.load(); }
    catch (err) { document.getElementById('seBody').innerHTML = ElUi.errorCard(err); }
  },
  async renderList() {
    const e = ElUi.e, r = await Api.studentElections(), body = document.getElementById('seBody');
    if (!r.elections.length) { body.innerHTML = `<div class="card">${Components.emptyState({ icon: '&#128499;', title: 'No elections right now', desc: r.note || 'When an election is published for your department it will appear here.' })}</div>`; return; }
    body.innerHTML = `<div class="el-grid">${r.elections.map(el => `
      <div class="card el-card">
        <div class="el-head-top"><div><div class="el-club">${e(el.clubName)}</div><div class="el-card-title">${e(el.title)}</div></div>${ElUi.phaseBadge(el.phase, el.phaseLabel)}</div>
        <div class="el-dates"><span>Opens <strong>${e(el.startsLabel)}</strong></span><span>Closes <strong>${e(el.endsLabel)}</strong></span></div>
        <div class="row-actions" style="margin-top:10px">
          ${el.voted ? `<span class="badge badge-success">&#10003; You have voted</span>` : ''}
          ${el.canVote ? `<a class="btn btn-primary" href="#/student-elections/${el.id}">Vote now</a>` : el.resultsAvailable ? `<a class="btn btn-primary" href="#/student-elections/${el.id}">View results</a>` : `<a class="btn btn-outline" href="#/student-elections/${el.id}">View details</a>`}
        </div>
      </div>`).join('')}</div>`;
  },
  async load() { this._el = await Api.studentElection(this._id); this.render(); },
  render() {
    const e = ElUi.e, el = this._el, body = document.getElementById('seBody');
    if (el.resultsAvailable) return this.renderResults();
    let main = '';
    if (el.phase === 'CANCELLED') main = `<div class="card">${Components.emptyState({ icon: '&#10060;', title: 'This election was cancelled', desc: el.cancelReason || '' })}</div>`;
    else if (el.voted) main = `<div class="card el-done">${Components.emptyState({ icon: '&#10003;', title: 'You have already submitted your vote', desc: `Submitted on ${el.votedAt}. Your choices are secret and cannot be changed.` })}</div>`;
    else if (el.phase === 'UPCOMING') main = `<div class="el-note">Voting opens on <strong>${e(el.startsLabel)}</strong>. You can look at the positions and candidates now.</div><div class="el-preview">${ElUi.ballotHtml(el, { disabled: true, name: 'upcoming' })}</div>`;
    else if (el.phase === 'CLOSED' || el.phase === 'RESULTS_PUBLISHED') main = `<div class="card">${Components.emptyState({ icon: '&#128274;', title: 'Voting has closed', desc: 'Results will appear here if the administrator publishes them for students.' })}</div>`;
    else if (this._step === 'review') main = this.reviewHtml();
    else main = `${ElUi.ballotHtml(el, { selections: this._sel })}
      <div class="el-actionbar"><span class="text-muted" id="seCount"></span><button class="btn btn-primary btn-lg" id="seReview">Review my vote</button></div>`;
    body.innerHTML = ElUi.infoHeader(el) + main;
    if (el.canVote && this._step === 'vote') this.bindBallot();
    if (el.canVote && this._step === 'review') this.bindReview();
  },
  bindBallot() {
    const el = this._el, count = () => {
      const req = el.positions.filter(p => p.required), done = req.filter(p => this._sel[p.id]).length;
      document.getElementById('seCount').textContent = `${Object.values(this._sel).filter(Boolean).length} of ${el.positions.length} positions chosen · ${done}/${req.length} required`;
    };
    document.querySelectorAll('.el-pos input[type=radio]').forEach(r => r.addEventListener('change', () => {
      const pid = r.closest('.el-pos').dataset.pos; this._sel[pid] = r.value;
      r.closest('.el-cands').querySelectorAll('.el-cand').forEach(l => l.classList.toggle('selected', l.contains(r)));
      count();
    }));
    document.querySelectorAll('.el-clear').forEach(b => { b.onclick = () => { delete this._sel[b.dataset.clear]; this.render(); }; });
    count();
    document.getElementById('seReview').onclick = () => {
      const missing = el.positions.filter(p => p.required && !this._sel[p.id]).map(p => p.name);
      if (missing.length) return Components.showToast({ message: `Please select a candidate for: ${missing.join(', ')}.`, type: 'warning', duration: 6000 });
      this._step = 'review'; this.render(); window.scrollTo(0, 0);
    };
  },
  reviewHtml() {
    const e = ElUi.e, el = this._el;
    return `<div class="card"><div class="card-title">Review your vote<div class="card-subtitle">Check your choice for every position. You can go back and change it now — <strong>not after you submit</strong>.</div></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>Position</th><th>Your choice</th></tr></thead><tbody>
      ${el.positions.map(p => { const c = p.candidates.find(x => String(x.id) === String(this._sel[p.id])); return `<tr><td><strong>${e(p.name)}</strong></td><td>${c ? `${e(c.name)} <small class="text-muted">${e([c.htno, c.department].filter(Boolean).join(' · '))}</small>` : '<span class="text-muted">Left empty (optional)</span>'}</td></tr>`; }).join('')}
      </tbody></table></div>
      <div class="el-note el-note-warn">&#9888; Once you submit, your vote is final and cannot be changed. It is secret: nobody can see whom you chose.</div>
      <div class="el-actionbar"><button class="btn btn-outline" id="seBack">&#8592; Change my choices</button><button class="btn btn-primary btn-lg" id="seSubmit">Submit my vote</button></div></div>`;
  },
  bindReview() {
    const el = this._el;
    document.getElementById('seBack').onclick = () => { this._step = 'vote'; this.render(); };
    document.getElementById('seSubmit').onclick = () => {
      const m = Components.showModal({ title: 'Submit your vote?', bodyHtml: `<p>You are submitting your ballot for <strong>${ElUi.e(el.title)}</strong>.</p><p><strong>Votes cannot be changed after final submission.</strong></p>`,
        footerHtml: '<button class="btn btn-outline" id="smNo">Go back</button><button class="btn btn-primary" id="smYes">Yes, submit my vote</button>' });
      m.querySelector('#smNo').onclick = () => Components.closeModal();
      const yes = m.querySelector('#smYes');
      yes.onclick = async () => {
        if (yes.disabled) return; yes.disabled = true; yes.textContent = 'Submitting…';   // one click = one request
        const selections = {}; el.positions.forEach(p => { selections[p.id] = this._sel[p.id] ? Number(this._sel[p.id]) : null; });
        try {
          const r = await Api.submitElectionBallot(el.id, selections);
          Components.closeModal(); this._sel = {};
          document.getElementById('seBody').innerHTML = ElUi.infoHeader({ ...el, phaseLabel: el.phaseLabel }) + `<div class="card el-done">${Components.emptyState({ icon: '&#127881;', title: r.message, desc: 'Your choices are secret and have not been shown again. You can close this page.' })}<div class="row-actions" style="justify-content:center"><a class="btn btn-outline" href="#/student-elections">Back to Student Elections</a></div></div>`;
          window.scrollTo(0, 0);
        } catch (err) {
          Components.closeModal();
          Components.showToast({ message: err.message, type: 'error', duration: 8000 });
          if (err.status === 409 || /already submitted|closed|cancelled/i.test(err.message)) { this._step = 'vote'; await this.load(); }
        }
      };
    };
  },
  async renderResults() {
    const e = ElUi.e, el = this._el, body = document.getElementById('seBody');
    body.innerHTML = ElUi.infoHeader(el) + ElUi.spinner;
    const r = await Api.studentElectionResults(el.id);
    body.innerHTML = ElUi.infoHeader(el) + `${el.voted ? '<div class="el-note">&#10003; You voted in this election.</div>' : ''}
      <div class="el-stats"><div class="card el-stat"><div class="text-muted">Students who voted</div><div class="el-stat-v">${r.voted}</div></div><div class="card el-stat"><div class="text-muted">Participation</div><div class="el-stat-v">${r.participation}%</div></div></div>
      ${ElUi.resultsTables(r)}`;
  }
};
