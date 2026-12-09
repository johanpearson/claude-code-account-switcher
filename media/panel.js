// Accounts panel: buttons and charts. Data comes from <script id="data"> written by view.ts.
(function () {
  const vscode = acquireVsCodeApi();
  const data = JSON.parse(document.getElementById('data').textContent || '{}');
  const state = Object.assign({ trend: 'weekly' }, vscode.getState() || {});
  const NS = 'http://www.w3.org/2000/svg';
  const FAMILIES = [
    ['opus', 'Opus'],
    ['sonnet', 'Sonnet'],
    ['haiku', 'Haiku'],
    ['other', 'Other'],
  ];
  const SURFACE = 'var(--vscode-sideBar-background, var(--vscode-editor-background))';
  const WARN = 'var(--vscode-editorWarning-foreground, #cca700)';

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-action]');
    if (b) {
      vscode.postMessage({ action: b.dataset.action, id: b.dataset.id });
      return;
    }
    const t = e.target.closest('[data-trend]');
    if (t) {
      if (!t.disabled) {
        state.trend = t.dataset.trend;
        vscode.setState(state);
        drawTrend();
      }
      return;
    }
    // Fold a section; the extension remembers it for the next render and other windows.
    const head = e.target.closest('[data-toggle]');
    if (head) {
      const sec = head.closest('.sec');
      const collapsed = sec.classList.toggle('closed');
      head.title = collapsed ? 'Click to show' : 'Click to hide';
      vscode.postMessage({ action: 'toggleSection', id: head.dataset.toggle, collapsed });
      if (!collapsed) drawAll(); // hidden charts were drawn at zero width
    }
  });

  // ---------- helpers ----------

  function svgEl(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }

  function text(parent, x, y, s, anchor) {
    const t = svgEl('text', { x, y, 'text-anchor': anchor || 'start' }, parent);
    t.textContent = s;
    return t;
  }

  function fmtTokens(n) {
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'k';
    return String(Math.round(n));
  }

  function niceMax(v) {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }

  const fmtWhen = (t) => new Date(t).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const parseDay = (s) => {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  };

  function tipFor(box) {
    let tip = box.querySelector('.tip');
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'tip';
      box.appendChild(tip);
    }
    return tip;
  }

  function showTip(box, tip, html, x, y) {
    tip.innerHTML = html;
    tip.style.display = 'block';
    const w = tip.offsetWidth;
    let left = x + 12;
    if (left + w > box.clientWidth) left = x - w - 12;
    tip.style.left = Math.max(0, left) + 'px';
    tip.style.top = Math.max(0, y - tip.offsetHeight - 6) + 'px';
  }

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // ---------- usage trend (one limit's window) ----------

  function drawTrend() {
    const box = document.getElementById('trend');
    if (!box) return;
    const avail = (data && data.trend) || {};
    let kind = state.trend;
    if (!avail[kind]) kind = avail.weekly ? 'weekly' : 'session';
    document.querySelectorAll('[data-trend]').forEach((b) => {
      b.classList.toggle('on', b.dataset.trend === kind);
      b.disabled = !avail[b.dataset.trend];
    });
    const caption = document.getElementById('trend-caption');
    box.innerHTML = '';
    const d = avail[kind];
    if (!d) {
      box.innerHTML = '<div class="empty">No data for this limit yet.</div>';
      if (caption) caption.textContent = '';
      return;
    }

    const W = box.clientWidth || 260;
    const H = 130;
    const m = { l: 32, r: 8, t: 8, b: 20 };
    const pw = W - m.l - m.r;
    const ph = H - m.t - m.b;
    const x = (t) => m.l + ((t - d.start) / (d.reset - d.start)) * pw;
    const y = (p) => m.t + (1 - Math.max(0, Math.min(100, p)) / 100) * ph;
    const svg = svgEl('svg', { height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${d.label} usage over the current window` }, box);

    // grid and y labels
    for (const p of [0, 50]) {
      svgEl('line', { class: 'grid', x1: m.l, x2: W - m.r, y1: y(p), y2: y(p) }, svg);
      text(svg, m.l - 5, y(p) + 3, p + '%', 'end');
    }
    svgEl('line', { class: 'limitline', x1: m.l, x2: W - m.r, y1: y(100), y2: y(100) }, svg);
    text(svg, m.l - 5, y(100) + 3, '100%', 'end');

    // x ticks: days for the week, hours for the 5h window
    const weekly = d.reset - d.start > 86400000;
    const step = weekly ? 86400000 : 3600000;
    const first = new Date(d.start);
    if (weekly) first.setHours(24, 0, 0, 0);
    else first.setMinutes(60, 0, 0);
    let lastX = -Infinity;
    for (let t = first.getTime(); t < d.reset; t += step) {
      const tx = x(t);
      svgEl('line', { class: 'grid', x1: tx, x2: tx, y1: m.t + ph, y2: m.t + ph + 3 }, svg);
      if (tx - lastX < 30 || tx > W - m.r - 10) continue;
      const label = weekly
        ? new Date(t).toLocaleDateString(undefined, { weekday: 'short' })
        : new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
      text(svg, tx, H - 5, label, 'middle');
      lastX = tx;
    }

    // now
    svgEl('line', { class: 'nowline', x1: x(d.now), x2: x(d.now), y1: m.t, y2: m.t + ph }, svg);

    const pts = d.points.slice().sort((a, b) => a[0] - b[0]);
    const firstPt = pts[0];
    const lastPt = pts[pts.length - 1];

    if (firstPt) {
      // The limit starts at 0 at the window start; dotted until the first reading we have.
      svgEl('path', { d: `M${x(d.start)},${y(0)}L${x(firstPt[0])},${y(firstPt[1])}`, fill: 'none', stroke: 'var(--c)', 'stroke-width': 1.5, 'stroke-dasharray': '1 3', opacity: 0.6 }, svg);
      const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0])},${y(p[1])}`).join('');
      if (pts.length > 1) {
        svgEl('path', { d: `${line}L${x(lastPt[0])},${y(0)}L${x(firstPt[0])},${y(0)}Z`, fill: 'var(--c)', opacity: 0.12 }, svg);
        svgEl('path', { d: line, fill: 'none', stroke: 'var(--c)', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
      }
    }

    // projection at the current pace
    let projEnd;
    if (lastPt && d.projected != null) {
      projEnd = d.runsOutAt ? [d.runsOutAt, 100] : [d.reset, d.projected];
      svgEl('path', {
        d: `M${x(lastPt[0])},${y(lastPt[1])}L${x(projEnd[0])},${y(projEnd[1])}`,
        fill: 'none',
        stroke: d.runsOutAt ? WARN : 'var(--c)',
        'stroke-width': 1.5,
        'stroke-dasharray': '4 3',
        opacity: 0.85,
      }, svg);
      svgEl('circle', { cx: x(projEnd[0]), cy: y(projEnd[1]), r: 3.5, fill: SURFACE, stroke: d.runsOutAt ? WARN : 'var(--c)', 'stroke-width': 1.5 }, svg);
    }

    if (lastPt) {
      svgEl('circle', { cx: x(lastPt[0]), cy: y(lastPt[1]), r: 4, fill: 'var(--c)', stroke: SURFACE, 'stroke-width': 2 }, svg);
      // direct label on the latest reading
      const lx = x(lastPt[0]);
      text(svg, lx + (lx > W - 50 ? -7 : 7), y(lastPt[1]) - 7, Math.round(lastPt[1]) + '%', lx > W - 50 ? 'end' : 'start').setAttribute('style', 'fill: var(--vscode-foreground); font-weight: 600');
    }

    // hover: nearest reading, or the projection's end
    const targets = pts.map((p) => ({ t: p[0], p: p[1], html: `${esc(fmtWhen(p[0]))} · <b>${Math.round(p[1])}%</b>` }));
    if (projEnd) {
      targets.push({
        t: projEnd[0],
        p: projEnd[1],
        html: d.runsOutAt ? `Runs out ${esc(fmtWhen(projEnd[0]))} at this pace` : `Reset ${esc(fmtWhen(projEnd[0]))} · ~${Math.round(projEnd[1])}% at this pace`,
      });
    }
    const cross = svgEl('line', { class: 'cross', y1: m.t, y2: m.t + ph, visibility: 'hidden' }, svg);
    const hit = svgEl('rect', { x: m.l, y: 0, width: pw, height: H, fill: 'transparent' }, svg);
    const tip = tipFor(box);
    hit.addEventListener('mousemove', (e) => {
      if (!targets.length) return;
      const r = svg.getBoundingClientRect();
      const mx = e.clientX - r.left;
      let best = targets[0];
      for (const tg of targets) if (Math.abs(x(tg.t) - mx) < Math.abs(x(best.t) - mx)) best = tg;
      cross.setAttribute('x1', x(best.t));
      cross.setAttribute('x2', x(best.t));
      cross.setAttribute('visibility', 'visible');
      showTip(box, tip, best.html, x(best.t), y(best.p));
    });
    hit.addEventListener('mouseleave', () => {
      cross.setAttribute('visibility', 'hidden');
      tip.style.display = 'none';
    });

    if (caption) {
      caption.textContent =
        pts.length < 3 ? 'Readings are saved from now on. Dashed: at the current pace.' : 'Dashed: at the current pace.';
    }
  }

  // ---------- activity: output tokens per day, stacked by model ----------

  function drawActivity() {
    const box = document.getElementById('activity');
    const legend = document.getElementById('activity-legend');
    const a = data && data.activity;
    if (!box || !a) return;
    box.innerHTML = '';

    const totals = {};
    for (const day of a.days) for (const [f] of FAMILIES) totals[f] = (totals[f] || 0) + (day.models[f] || 0);
    const fams = FAMILIES.filter(([f]) => totals[f] > 0);
    if (!fams.length) {
      box.innerHTML = '<div class="empty">No Claude activity in the last two weeks.</div>';
      if (legend) legend.innerHTML = '';
      return;
    }
    if (legend) {
      legend.innerHTML = fams
        .map(([f, name]) => `<span><span class="sw" style="background:var(--m-${f})"></span>${name}<span class="val">${fmtTokens(totals[f])}</span></span>`)
        .join('');
    }

    const W = box.clientWidth || 260;
    const H = 120;
    const m = { l: 34, r: 2, t: 6, b: 18 };
    const pw = W - m.l - m.r;
    const ph = H - m.t - m.b;
    const n = a.days.length;
    const band = pw / n;
    const barW = Math.max(2, band - 2);
    const dayTotal = (day) => fams.reduce((s, [f]) => s + (day.models[f] || 0), 0);
    const max = niceMax(Math.max(...a.days.map(dayTotal)));
    const y = (v) => m.t + ph - (v / max) * ph;
    const svg = svgEl('svg', { height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Output tokens per day by model' }, box);

    for (const v of [0, max / 2, max]) {
      svgEl('line', { class: 'grid', x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) }, svg);
      text(svg, m.l - 5, y(v) + 3, fmtTokens(v), 'end');
    }

    const tip = tipFor(box);
    // "today" is ~30px wide, day numbers ~14px: keep labels apart.
    const every = Math.max(1, Math.ceil(24 / band), band < 16 ? 2 : 1);
    a.days.forEach((day, i) => {
      const bx = m.l + i * band + (band - barW) / 2;
      let base = 0;
      const segs = fams.map(([f]) => [f, day.models[f] || 0]).filter(([, v]) => v > 0);
      segs.forEach(([f, v], k) => {
        const y0 = y(base);
        const y1 = y(base + v);
        base += v;
        // 2px surface gap between stacked segments
        const bottom = k === 0 ? y0 : y0 - 2;
        const h = bottom - y1;
        if (h <= 0.5) return;
        const top = k === segs.length - 1;
        const r = top ? Math.min(4, barW / 2, h) : 0;
        const dPath = r
          ? `M${bx},${bottom}V${y1 + r}Q${bx},${y1} ${bx + r},${y1}H${bx + barW - r}Q${bx + barW},${y1} ${bx + barW},${y1 + r}V${bottom}Z`
          : `M${bx},${bottom}V${y1}H${bx + barW}V${bottom}Z`;
        svgEl('path', { d: dPath, fill: `var(--m-${f})` }, svg);
      });

      const date = parseDay(day.date);
      const cx = bx + barW / 2;
      // "today" at the right end and the month on the first day; every k-th day between, clear of both.
      const back = n - 1 - i;
      if (back === 0) text(svg, bx + barW, H - 5, 'today', 'end');
      else if (i === 0) text(svg, bx, H - 5, date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), 'start');
      else if (back % every === 0 && back * band >= 36 && i * band >= 52) text(svg, cx, H - 5, String(date.getDate()), 'middle');

      const hit = svgEl('rect', { x: m.l + i * band, y: m.t, width: band, height: ph, fill: 'transparent' }, svg);
      hit.addEventListener('mouseenter', () => {
        const rows = segs
          .slice()
          .reverse()
          .map(([f, v]) => `<div class="row"><span><span class="sw" style="background:var(--m-${f})"></span>${FAMILIES.find((x) => x[0] === f)[1]}</span><span>${fmtTokens(v)}</span></div>`)
          .join('');
        const title = date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
        showTip(box, tip, `<b>${esc(title)}</b>${rows || '<div>No activity</div>'}${segs.length > 1 ? `<div class="row"><span>Total</span><b>${fmtTokens(dayTotal(day))}</b></div>` : ''}`, cx, y(dayTotal(day)));
        hit.setAttribute('fill', 'rgba(128,128,128,.08)');
      });
      hit.addEventListener('mouseleave', () => {
        tip.style.display = 'none';
        hit.setAttribute('fill', 'transparent');
      });
    });
  }

  // ---------- top projects ----------

  function drawProjects() {
    const box = document.getElementById('projects');
    const a = data && data.activity;
    if (!box) return;
    if (!a || !a.projects.length) {
      box.innerHTML = a ? '<div class="empty">No project activity this week.</div>' : '';
      return;
    }
    const max = a.projects[0].tokens || 1;
    box.innerHTML = a.projects
      .map(
        (p) => `<div class="proj" title="${esc(p.name)}: ${fmtTokens(p.tokens)} output tokens">
          <span class="pname">${esc(p.name)}</span>
          <span class="ptrack"><div class="pbar" style="width:${Math.max(2, (p.tokens / max) * 100)}%"></div></span>
          <span class="pval">${fmtTokens(p.tokens)}</span></div>`,
      )
      .join('');
  }

  function drawAll() {
    drawTrend();
    drawActivity();
    drawProjects();
  }

  drawAll();
  let pending;
  new ResizeObserver(() => {
    clearTimeout(pending);
    pending = setTimeout(drawAll, 60);
  }).observe(document.body);
})();
