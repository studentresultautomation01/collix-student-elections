/* ==========================================================================
   core.js — shared helpers for the Collix Elections frontend: API client, sign-in state, page components,
   Excel / PDF export. The session token is kept in sessionStorage (cleared when the tab closes).
   ========================================================================== */

const ICON_PATHS = {
  dashboard: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  clipboard: '<rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>',
  chart: '<path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  award: '<circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/>',
  login: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" x2="3" y1="12" y2="12"/>',
  calendar: '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',
  book: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
  cap: '<path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  settings: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  menu: '<line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/>',
  panel: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  trend: '<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
  check: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/>',
  vote: '<path d="m9 12 2 2 4-4"/><path d="M5 7c0-1.1.9-2 2-2h10a2 2 0 0 1 2 2v12H5V7Z"/><path d="M22 19H2"/>'
};


const ROLE_LABELS = { SUPER_USER: 'Super User', ADMIN: 'Administrator', STUDENT: 'Student' };
window.APP_DATA = { college: { name: 'Sphoorthy Engineering College', subtitle: 'Collix — Student Elections' } };

const Utils = {
  BRAND: { name: 'Collix', navy: [6, 27, 92], violet: [91, 43, 196], navyHex: '061B5C', violetHex: '5B2BC4', tagline: 'Student Elections' },
  brandFileName(filename) { const f = String(filename || 'export'); return /^collix[_-]/i.test(f) ? f : 'Collix_' + f; },
  escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  },
  initials(name) { if (!name) return '?'; return String(name).split(' ').filter(Boolean).slice(0, 2).map(p => p[0].toUpperCase()).join(''); },

  _xlsxStyle: null,
  loadExcelWriter() {
    if (this._xlsxStyle) return Promise.resolve(this._xlsxStyle);
    return new Promise((resolve, reject) => {
      const saved = window.XLSX;
      const sc = document.createElement('script');
      sc.src = 'vendor/xlsx-js-style.min.js';
      sc.onload = () => {
        this._xlsxStyle = window.XLSX;
        if (saved) window.XLSX = saved; else { try { delete window.XLSX; } catch (e) { window.XLSX = undefined; } }
        resolve(this._xlsxStyle);
      };
      sc.onerror = () => { if (saved) window.XLSX = saved; reject(new Error('The Excel export library could not be loaded. Reload the page and try again.')); };
      document.head.appendChild(sc);
    });
  },

  /**
   * exportToExcel({ filename, title, subtitle, meta, columns, rows, sheetName })
   * Row 1: "Collix" in the brand navy; row 2: college name; row 3: report title; row 4: generated time / records;
   * then the table with a brand-violet header row and an auto-filter.
   */
  async exportToExcel({ filename, title, subtitle = '', meta = [], columns = [], rows = [], sheetName = 'Report' }) {
    const X = await this.loadExcelWriter();
    const college = (window.APP_DATA && APP_DATA.college) || { name: 'Sphoorthy Engineering College' };
    const B = this.BRAND;
    const nCols = Math.max(columns.length, 1);
    const val = (row, c) => { const v = typeof c.value === 'function' ? c.value(row) : row[c.key]; return v === null || v === undefined ? '' : v; };
    const aoa = [
      [B.name], [college.name || ''], [title || 'Report'],
      [`Generated: ${new Date().toLocaleString('en-IN')}   ·   Records: ${rows.length}${subtitle ? '   ·   ' + subtitle : ''}`]
    ];
    const metaStart = aoa.length;
    (meta || []).forEach(m => aoa.push([m.label, m.value ?? '—']));
    aoa.push([]);
    const headerRow = aoa.length;
    aoa.push(columns.map(c => c.label));
    rows.forEach(r => aoa.push(columns.map(c => val(r, c))));
    const ws = X.utils.aoa_to_sheet(aoa);
    const font = 'Calibri';
    const set = (r, c, st) => { const a = X.utils.encode_cell({ r, c }); if (!ws[a]) ws[a] = { t: 's', v: '' }; ws[a].s = st; };
    set(0, 0, { font: { name: font, sz: 20, bold: true, color: { rgb: B.navyHex } } });
    set(1, 0, { font: { name: font, sz: 12, bold: true, color: { rgb: '1E293B' } } });
    set(2, 0, { font: { name: font, sz: 12, bold: true, color: { rgb: B.violetHex } } });
    set(3, 0, { font: { name: font, sz: 10, color: { rgb: '64748B' } } });
    for (let r = metaStart; r < metaStart + (meta || []).length; r++) {   // identity block: label grey, value bold
      set(r, 0, { font: { name: font, sz: 10, bold: true, color: { rgb: '64748B' } } });
      set(r, 1, { font: { name: font, sz: 11, bold: true, color: { rgb: '0F172A' } } });
    }
    const thin = { style: 'thin', color: { rgb: 'D7DCEB' } };
    for (let c = 0; c < nCols; c++) {
      set(headerRow, c, { font: { name: font, sz: 11, bold: true, color: { rgb: 'FFFFFF' } }, fill: { patternType: 'solid', fgColor: { rgb: B.violetHex } }, alignment: { vertical: 'center', wrapText: true }, border: { top: thin, bottom: thin, left: thin, right: thin } });
      for (let r = headerRow + 1; r <= headerRow + rows.length; r++) {
        set(r, c, { font: { name: font, sz: 10 }, alignment: { vertical: 'top', wrapText: true }, border: { bottom: thin, left: thin, right: thin },
          ...(((r - headerRow) % 2 === 0) ? { fill: { patternType: 'solid', fgColor: { rgb: 'F4F5FB' } } } : {}) });
      }
    }
    ws['!merges'] = [0, 1, 2, 3].map(r => ({ s: { r, c: 0 }, e: { r, c: Math.max(nCols - 1, 0) } }));
    ws['!cols'] = columns.map(c => {
      const longest = Math.max(String(c.label).length, ...rows.slice(0, 500).map(r => String(val(r, c)).length));
      return { wch: Math.min(Math.max(longest + 2, 10), 60) };
    });
    if ((meta || []).length) {   // room for the identity block labels / values
      ws['!cols'][0] = { wch: Math.max((ws['!cols'][0] || {}).wch || 10, 22) };
      ws['!cols'][1] = { wch: Math.max((ws['!cols'][1] || {}).wch || 10, 30) };
    }
    ws['!rows'] = [{ hpt: 28 }];
    ws['!autofilter'] = { ref: X.utils.encode_range({ s: { r: headerRow, c: 0 }, e: { r: headerRow + rows.length, c: nCols - 1 } }) };
    const wb = X.utils.book_new();
    wb.Props = { Title: title || 'Report', Author: B.name, Company: college.name || '' };
    X.utils.book_append_sheet(wb, ws, String(sheetName).replace(/[\\/?*\[\]:]/g, ' ').slice(0, 31) || 'Report');
    X.writeFile(wb, this.brandFileName(filename.replace(/\.(csv|xls)$/i, '.xlsx')));
  },

  /** Cached logo data URL. `false` once we know there is no logo file. */
  _logoData: undefined,

  /**
   * Loads frontend/assets/logo.png for the PDF header, if present.
   * Missing logo is a normal case, not an error — the header falls back to
   * a drawn monogram so reports still generate on a clean checkout.
   */
  loadLogo() {
    if (this._logoData !== undefined) return Promise.resolve(this._logoData);
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          canvas.getContext('2d').drawImage(img, 0, 0);
          this._logoData = canvas.toDataURL('image/png');
          this._logoRatio = img.naturalWidth / img.naturalHeight;
        } catch (e) {
          this._logoData = false;
        }
        resolve(this._logoData);
      };
      img.onerror = () => { this._logoData = false; resolve(false); };
      img.src = 'assets/collix-logo.png';
    });
  },

  pdfAvailable() {
    return !!(window.jspdf && window.jspdf.jsPDF);
  },

  /**
   * exportToPDF({ filename, title, subtitle, meta, summary, columns, rows, orientation })
   *   meta:    [{ label, value }]        — profile block under the header
   *   summary: [{ label, value }]        — achievement-summary chips
   *   columns: [{ key, label, value? }]  — same column shape as exportToCSV
   */
  async exportToPDF({ filename, title, subtitle, meta = [], summary = [], summaryTitle = 'Achievement Summary', columns = [], rows = [], orientation = 'landscape' }) {
    if (!this.pdfAvailable()) {
      throw new Error('PDF library not loaded. Check your internet connection and reload the page.');
    }
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation, unit: 'pt', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const margin = 32;

    const college = (window.APP_DATA && APP_DATA.college) || { name: '', subtitle: '' };
    const logo = await this.loadLogo();

    /* ---- Header (v24): Collix logo, college name, department / subtitle line, report title ---- */
    const headerBottom = 74;
    const B = this.BRAND;
    let textX = margin;
    if (logo) {
      const h = 34, w = Math.round(h * (this._logoRatio || 2.83));
      try { doc.addImage(logo, 'PNG', margin, 24, w, h); textX = margin + w + 14; } catch (e) { /* ignore bad image */ }
    } else {
      doc.setFont('helvetica', 'bold').setFontSize(22).setTextColor(...B.navy);
      doc.text('COLLI', margin, 50);
      doc.setTextColor(...B.violet);
      doc.text('X', margin + doc.getTextWidth('COLLI'), 50);
      textX = margin + doc.getTextWidth('COLLIX') + 14;
    }
    doc.setDrawColor(215, 220, 238).setLineWidth(1);
    doc.line(textX - 7, 24, textX - 7, 66);
    doc.setFont('helvetica', 'bold').setFontSize(14).setTextColor(...B.navy);
    doc.text(college.name || 'Sphoorthy Engineering College', textX, 36);
    doc.setFont('helvetica', 'normal').setFontSize(9.5).setTextColor(100, 116, 139);
    doc.text(college.subtitle || 'Collix — Intelligent Campus Management System', textX, 50);
    doc.setFont('helvetica', 'bold').setFontSize(11).setTextColor(15, 23, 42);
    doc.text(String(title || 'Report').slice(0, 110), textX, 65);

    doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(100, 116, 139);
    doc.text(`Generated: ${new Date().toLocaleString('en-IN')}`, pageWidth - margin, 38, { align: 'right' });
    if (subtitle) doc.text(String(subtitle).slice(0, 60), pageWidth - margin, 52, { align: 'right' });
    doc.text(`Records: ${rows.length}`, pageWidth - margin, subtitle ? 66 : 52, { align: 'right' });

    doc.setDrawColor(...B.violet).setLineWidth(1.5);
    doc.line(margin, headerBottom + 4, pageWidth - margin, headerBottom + 4);

    let cursorY = headerBottom + 22;

    /* ---- Profile / filter block ------------------------------------ */
    if (meta.length) {
      const colWidth = (pageWidth - margin * 2) / 3;
      meta.forEach((m, i) => {
        const x = margin + (i % 3) * colWidth;
        const y = cursorY + Math.floor(i / 3) * 30;
        doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(100, 116, 139);
        doc.text(String(m.label).toUpperCase(), x, y);
        doc.setFont('helvetica', 'bold').setFontSize(10).setTextColor(15, 23, 42);
        doc.text(String(m.value ?? '—').slice(0, 60), x, y + 13);
      });
      cursorY += Math.ceil(meta.length / 3) * 30 + 8;
    }

    /* ---- Achievement summary chips --------------------------------- */
    if (summary.length) {
      doc.setFont('helvetica', 'bold').setFontSize(10).setTextColor(15, 23, 42);
      doc.text(summaryTitle, margin, cursorY);
      cursorY += 10;
      let x = margin;
      const chipH = 24;
      summary.forEach(s => {
        const label = `${s.label}: ${s.value}`;
        const w = doc.getTextWidth(label) + 14;
        if (x + w > pageWidth - margin) { x = margin; cursorY += chipH + 6; }
        doc.setFillColor(241, 245, 249);
        doc.roundedRect(x, cursorY, w, chipH, 4, 4, 'F');
        doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(30, 41, 59);
        doc.text(label, x + 7, cursorY + 16);
        x += w + 6;
      });
      cursorY += chipH + 16;
    }

    /* ---- Table ------------------------------------------------------ */
    if (columns.length) {
      doc.autoTable({
        startY: cursorY,
        margin: { left: margin, right: margin },
        head: [columns.map(c => c.label)],
        body: rows.map(row => columns.map(c => {
          const val = typeof c.value === 'function' ? c.value(row) : row[c.key];
          return val === null || val === undefined || val === '' ? '—' : String(val);
        })),
        styles: { fontSize: 8.5, cellPadding: 5, overflow: 'linebreak', textColor: [30, 41, 59] },
        headStyles: { fillColor: B.violet, textColor: 255, fontStyle: 'bold', fontSize: 9 },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        didDrawPage: (data) => {
          const page = doc.internal.getNumberOfPages();
          doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(148, 163, 184);
          doc.text(`Page ${page}`, pageWidth - margin, doc.internal.pageSize.getHeight() - 16, { align: 'right' });
          doc.text('Generated by Collix — Intelligent Campus Management System', margin, doc.internal.pageSize.getHeight() - 16);
        }
      });
    }

    doc.save(this.brandFileName(filename));
  },

};

const Api = {
  BASE_URL: String((window.ELECTION_CONFIG && window.ELECTION_CONFIG.apiBase) || '').replace(/\/+$/, ''),
  token: null,
  async _request(method, pathname, body) {
    const opts = { method, headers: {} };
    if (this.token) opts.headers.Authorization = 'Bearer ' + this.token;
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    let res;
    try { res = await fetch(this.BASE_URL + '/api' + pathname, opts); }
    catch (e) { const err = new Error('Cannot reach the election server. Check your connection and try again.'); err.status = 0; throw err; }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && pathname !== '/login') { Auth.clear(); if (location.hash !== '#/login') location.hash = '#/login'; }
    if (!res.ok) { const err = new Error(data.error || 'Request failed (' + res.status + ')'); err.status = res.status; err.fields = data.fields; err.portalClosed = !!data.portalClosed; throw err; }
    return data;
  },
  _get(p) { return this._request('GET', p); },
  _post(p, b) { return this._request('POST', p, b === undefined ? {} : b); },
  _put(p, b) { return this._request('PUT', p, b || {}); },
  _delete(p) { return this._request('DELETE', p); },
  _qs(filters = {}) {
    const qs = Object.entries(filters).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
    return qs ? '?' + qs : '';
  },
  config() { return this._get('/config'); },
  login(userId, password) { return this._post('/login', { userId, password }); },
  logout() { return this._post('/logout'); },
  me() { return this._get('/me'); },
  electionOptions() { return this._get('/elections/options'); },
  listElections(f = {}) { return this._get('/elections' + this._qs(f)); },
  createElection(body) { return this._post('/elections', body); },
  getElection(id) { return this._get(`/elections/${encodeURIComponent(id)}`); },
  updateElection(id, body) { return this._put(`/elections/${encodeURIComponent(id)}`, body); },
  deleteElection(id) { return this._delete(`/elections/${encodeURIComponent(id)}`); },
  electionAction(id, action, body) { return this._post(`/elections/${encodeURIComponent(id)}/${action}`, body || {}); },
  addElectionPosition(id, body) { return this._post(`/elections/${encodeURIComponent(id)}/positions`, body); },
  updateElectionPosition(id, pid, body) { return this._put(`/elections/${encodeURIComponent(id)}/positions/${encodeURIComponent(pid)}`, body); },
  removeElectionPosition(id, pid) { return this._delete(`/elections/${encodeURIComponent(id)}/positions/${encodeURIComponent(pid)}`); },
  addElectionCandidate(id, pid, body) { return this._post(`/elections/${encodeURIComponent(id)}/positions/${encodeURIComponent(pid)}/candidates`, body); },
  updateElectionCandidate(id, cid, body) { return this._put(`/elections/${encodeURIComponent(id)}/candidates/${encodeURIComponent(cid)}`, body); },
  removeElectionCandidate(id, cid) { return this._delete(`/elections/${encodeURIComponent(id)}/candidates/${encodeURIComponent(cid)}`); },
  electionLookupStudent(htno) { return this._get('/elections/lookup-student' + this._qs({ htno })); },
  electionResults(id) { return this._get(`/elections/${encodeURIComponent(id)}/results`); },
  electionAudit(id) { return this._get(`/elections/${encodeURIComponent(id)}/audit`); },
  studentElections() { return this._get('/student/elections'); },
  studentElection(id) { return this._get(`/student/elections/${encodeURIComponent(id)}`); },
  submitElectionBallot(id, selections) { return this._post(`/student/elections/${encodeURIComponent(id)}/ballot`, { selections }); },
  studentElectionResults(id) { return this._get(`/student/elections/${encodeURIComponent(id)}/results`); },
};

const Auth = {
  KEY: 'collix_elections_session',
  user: null,
  restore() {
    try { const s = JSON.parse(sessionStorage.getItem(this.KEY) || 'null');
      if (s && s.token && s.user && new Date(s.expiresAt).getTime() > Date.now()) { Api.token = s.token; this.user = s.user; } else this.clear();
    } catch (e) { this.clear(); }
  },
  async login(userId, password) {
    const r = await Api.login(userId, password);
    Api.token = r.token; this.user = r.user;
    try { sessionStorage.setItem(this.KEY, JSON.stringify({ token: r.token, user: r.user, expiresAt: r.expiresAt })); } catch (e) { /* private mode: session lasts until reload */ }
    return r.user;
  },
  async logout() { try { await Api.logout(); } catch (e) { /* ignore */ } this.clear(); },
  clear() { Api.token = null; this.user = null; try { sessionStorage.removeItem(this.KEY); } catch (e) { /* ignore */ } },
  isAuthenticated() { return !!(Api.token && this.user); },
  getCurrentUser() { return this.user; }
};

const Components = {
  icon(name, cls = '') { return '<svg class="icon ' + cls + '" viewBox="0 0 24 24" aria-hidden="true">' + (ICON_PATHS[name] || ICON_PATHS.chart) + '</svg>'; },
  pageHeader(title, subtitle, opts = {}) {
    const showBack = opts.back !== false;
    return '<div class="page-header">' + (showBack ? '<button class="btn btn-sm btn-outline back-btn" id="pageBackBtn">&#8592; Back</button>' : '') +
      '<div class="page-title">' + Utils.escapeHtml(title) + '</div>' + (subtitle ? '<div class="page-subtitle">' + Utils.escapeHtml(subtitle) + '</div>' : '') + '</div>';
  },
  emptyState({ icon = '&#128203;', title = 'No data available', desc = '' } = {}) {
    return '<div class="empty-state"><div class="empty-icon">' + icon + '</div><div class="empty-title">' + Utils.escapeHtml(title) + '</div><div class="empty-desc">' + Utils.escapeHtml(desc) + '</div></div>';
  },
  showModal({ title, bodyHtml, footerHtml, onClose }) {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = '<div class="modal-box" role="dialog" aria-modal="true"><div class="modal-header"><h3>' + Utils.escapeHtml(title) + '</h3><button class="modal-close" aria-label="Close">&times;</button></div>' +
      '<div class="modal-body">' + bodyHtml + '</div>' + (footerHtml ? '<div class="modal-footer">' + footerHtml + '</div>' : '') + '</div>';
    document.body.appendChild(overlay);
    const escHandler = e => { if (e.key === 'Escape') close(); };
    const close = () => { overlay.remove(); document.removeEventListener('keydown', escHandler); if (onClose) onClose(); };
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    overlay.querySelector('.modal-close').addEventListener('click', close);
    document.addEventListener('keydown', escHandler);
    return overlay;
  },
  closeModal() { document.querySelectorAll('.modal-overlay').forEach(m => m.remove()); },
  showToast({ message, type = 'info', duration = 3500 }) {
    const c = document.getElementById('toast-container');
    const icons = { success: '&#10003;', error: '&#10005;', warning: '&#9888;', info: '&#8505;' };
    const t = document.createElement('div');
    t.className = 'toast ' + type;
    t.innerHTML = '<span>' + (icons[type] || icons.info) + '</span><span>' + Utils.escapeHtml(message) + '</span>';
    c.appendChild(t);
    setTimeout(() => t.remove(), duration);
  }
};

/* used by the election audit-log tab */
const AuditLogPage = {
  esc: s => Utils.escapeHtml(s === undefined || s === null ? '' : String(s)),
  actionLabel(a) { return a ? String(a).replace(/[_-]+/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) : '—'; },
  actionBadge(a) {
    const u = String(a || '').toUpperCase();
    const cls = /DELETE|REMOVE|CANCEL/.test(u) ? 'badge-danger' : /ADD|CREATE|PUBLISH/.test(u) ? 'badge-success' : /UPDATE|CHANGE|EDIT/.test(u) ? 'badge-warning' : 'badge-neutral';
    return '<span class="badge ' + cls + '">' + this.esc(this.actionLabel(a)) + '</span>';
  },
  when(v) {
    if (!v) return '—';
    const d = new Date(v);
    return isNaN(d) ? this.esc(v) : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) + ' <span class="text-muted">' + d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + '</span>';
  }
};
