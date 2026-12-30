const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:;"
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS
    }
  });
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0s';
  if (seconds < 0.001) return '< 1ms';
  if (seconds < 1) return Math.round(seconds * 1000) + 'ms';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const parts = [];
  if (d > 0) parts.push(d + 'd');
  if (h > 0) parts.push(h + 'h');
  if (m > 0) parts.push(m + 'm');
  if (s > 0 || parts.length === 0) parts.push(s + 's');
  return parts.join(' ');
}

function computeBudget(input) {
  const slo = Number(input.slo);
  const windowDays = Number(input.windowDays);
  const rps = Number(input.rps || 0);
  const serialDeps = Math.max(1, Math.min(50, Math.floor(Number(input.serialDeps || 1))));
  const parallelReplicas = Math.max(1, Math.min(10, Math.floor(Number(input.parallelReplicas || 1))));

  if (!Number.isFinite(slo) || slo <= 0 || slo >= 100) {
    return { error: 'SLO must be between 0 and 100 (exclusive).' };
  }
  if (!Number.isFinite(windowDays) || windowDays <= 0 || windowDays > 3650) {
    return { error: 'Window days must be between 1 and 3650.' };
  }
  if (!Number.isFinite(rps) || rps < 0 || rps > 1e9) {
    return { error: 'RPS must be between 0 and 1,000,000,000.' };
  }

  const errorBudgetRatio = (100 - slo) / 100;
  const totalSeconds = windowDays * 86400;
  const allowedDowntimeSeconds = totalSeconds * errorBudgetRatio;
  const totalRequests = Math.round(totalSeconds * rps);
  const allowedFailedRequests = Math.floor(totalRequests * errorBudgetRatio);

  const burnConfigs = [
    { label: 'Fast Burn (2% in 1h)', burnRate: 14.4, windowLabel: '1h / 5m', severity: 'Page' },
    { label: 'Medium Burn (5% in 6h)', burnRate: 6.0, windowLabel: '6h / 30m', severity: 'Page' },
    { label: 'Slow Burn (10% in 24h)', burnRate: 3.0, windowLabel: '24h / 2h', severity: 'Ticket' },
    { label: 'Baseline (100% in window)', burnRate: 1.0, windowLabel: windowDays + 'd', severity: 'Info' }
  ];

  const burnAlerts = burnConfigs.map((cfg) => {
    const errorRatePct = errorBudgetRatio * cfg.burnRate * 100;
    const exhaustSeconds = totalSeconds / cfg.burnRate;
    return {
      label: cfg.label,
      burnRate: cfg.burnRate,
      windowLabel: cfg.windowLabel,
      severity: cfg.severity,
      errorRatePct: Number(errorRatePct.toFixed(6)),
      timeToExhaustSeconds: Math.round(exhaustSeconds),
      timeToExhaustFormatted: formatDuration(exhaustSeconds)
    };
  });

  const p = slo / 100;
  const serialSlo = Math.pow(p, serialDeps) * 100;
  const parallelSlo = (1 - Math.pow(1 - p, parallelReplicas)) * 100;

  return {
    slo,
    windowDays,
    rps,
    errorBudgetPct: Number((errorBudgetRatio * 100).toFixed(6)),
    allowedDowntimeSeconds: Number(allowedDowntimeSeconds.toFixed(3)),
    allowedDowntimeFormatted: formatDuration(allowedDowntimeSeconds),
    totalRequests,
    allowedFailedRequests,
    periods: {
      daily: formatDuration(86400 * errorBudgetRatio),
      weekly: formatDuration(7 * 86400 * errorBudgetRatio),
      monthly: formatDuration(30 * 86400 * errorBudgetRatio),
      yearly: formatDuration(365 * 86400 * errorBudgetRatio)
    },
    composite: {
      serialDeps,
      serialSlo: Number(serialSlo.toFixed(5)),
      serialDowntime: formatDuration(totalSeconds * (1 - serialSlo / 100)),
      parallelReplicas,
      parallelSlo: Number(parallelSlo.toFixed(6)),
      parallelDowntime: formatDuration(totalSeconds * (1 - parallelSlo / 100))
    },
    burnAlerts
  };
}

const HTML = `<!doctype html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>SLA &amp; Error Budget Calculator</title>
  <style>
    :root {
      --bg: #0b0f17;
      --surface: #131a26;
      --surface-2: #1a2436;
      --border: #26344d;
      --text: #e6edf7;
      --muted: #93a4be;
      --accent: #38bdf8;
      --accent-2: #818cf8;
      --danger: #f87171;
      --warn: #fbbf24;
      --ok: #34d399;
    }
    [data-theme="light"] {
      --bg: #f4f7fb;
      --surface: #ffffff;
      --surface-2: #eef3f9;
      --border: #d5dfec;
      --text: #0f172a;
      --muted: #475569;
      --accent: #0284c7;
      --accent-2: #4f46e5;
      --danger: #dc2626;
      --warn: #d97706;
      --ok: #059669;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      max-width: 100%;
      overflow-x: hidden;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      line-height: 1.5;
    }
    .wrap {
      width: 100%;
      max-width: 960px;
      margin: 0 auto;
      padding: 20px 16px 48px;
    }
    header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
      margin-bottom: 20px;
    }
    h1 {
      margin: 0;
      font-size: 1.5rem;
      letter-spacing: -0.02em;
    }
    .sub {
      margin: 4px 0 0;
      color: var(--muted);
      font-size: 0.92rem;
    }
    .theme-btn {
      background: var(--surface);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 8px 12px;
      font-size: 0.85rem;
      cursor: pointer;
      white-space: nowrap;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px;
      margin-bottom: 16px;
    }
    .presets {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 14px;
    }
    .preset-btn {
      background: var(--surface-2);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 6px 12px;
      font-size: 0.82rem;
      cursor: pointer;
    }
    .preset-btn:hover { border-color: var(--accent); }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 12px;
    }
    label {
      display: block;
      font-size: 0.8rem;
      color: var(--muted);
      margin-bottom: 4px;
    }
    input {
      width: 100%;
      padding: 9px 10px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--bg);
      color: var(--text);
      font-size: 0.95rem;
    }
    .actions {
      margin-top: 14px;
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
    }
    .primary-btn {
      background: var(--accent);
      color: #04131c;
      font-weight: 600;
      border: none;
      border-radius: 8px;
      padding: 10px 18px;
      font-size: 0.95rem;
      cursor: pointer;
    }
    .error-msg {
      color: var(--danger);
      font-size: 0.88rem;
    }
    .stats {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
      gap: 12px;
      margin-bottom: 16px;
    }
    .stat {
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px;
    }
    .stat-label {
      font-size: 0.78rem;
      color: var(--muted);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .stat-val {
      font-size: 1.25rem;
      font-weight: 700;
      margin-top: 4px;
      word-break: break-word;
    }
    .table-wrap {
      width: 100%;
      overflow-x: auto;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.88rem;
    }
    th, td {
      text-align: left;
      padding: 10px 8px;
      border-bottom: 1px solid var(--border);
    }
    th {
      color: var(--muted);
      font-weight: 600;
      font-size: 0.78rem;
      text-transform: uppercase;
    }
    .badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 0.75rem;
      font-weight: 600;
    }
    .badge-Page { background: rgba(248, 113, 113, 0.18); color: var(--danger); }
    .badge-Ticket { background: rgba(251, 191, 36, 0.18); color: var(--warn); }
    .badge-Info { background: rgba(52, 211, 153, 0.18); color: var(--ok); }
    h2 {
      margin: 0 0 10px;
      font-size: 1.05rem;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div>
        <h1>SLA &amp; Error Budget Calculator</h1>
        <p class="sub">Downtime allowances, multi-window SRE burn-rate alerts &amp; composite availability</p>
      </div>
      <button id="themeToggle" class="theme-btn" type="button">Light Mode</button>
    </header>

    <section class="card">
      <div class="presets">
        <button class="preset-btn" type="button" data-slo="99.9">99.9% (Three 9s)</button>
        <button class="preset-btn" type="button" data-slo="99.95">99.95%</button>
        <button class="preset-btn" type="button" data-slo="99.99">99.99% (Four 9s)</button>
        <button class="preset-btn" type="button" data-slo="99.999">99.999% (Five 9s)</button>
      </div>
      <form id="calcForm">
        <div class="grid">
          <div>
            <label for="slo">SLO Target (%)</label>
            <input id="slo" name="slo" type="number" step="any" value="99.95" required>
          </div>
          <div>
            <label for="windowDays">Window (Days)</label>
            <input id="windowDays" name="windowDays" type="number" min="1" max="3650" value="30" required>
          </div>
          <div>
            <label for="rps">Traffic (RPS)</label>
            <input id="rps" name="rps" type="number" min="0" step="any" value="250">
          </div>
          <div>
            <label for="serialDeps">Serial Dependencies</label>
            <input id="serialDeps" name="serialDeps" type="number" min="1" max="50" value="3">
          </div>
          <div>
            <label for="parallelReplicas">Parallel Replicas</label>
            <input id="parallelReplicas" name="parallelReplicas" type="number" min="1" max="10" value="2">
          </div>
        </div>
        <div class="actions">
          <button class="primary-btn" type="submit">Calculate Budget</button>
          <span id="errMsg" class="error-msg" role="alert"></span>
        </div>
      </form>
    </section>

    <section id="results" class="card" style="display:none">
      <h2>Error Budget Summary</h2>
      <div class="stats">
        <div class="stat"><div class="stat-label">Allowed Downtime</div><div id="resDowntime" class="stat-val">-</div></div>
        <div class="stat"><div class="stat-label">Error Budget</div><div id="resBudgetPct" class="stat-val">-</div></div>
        <div class="stat"><div class="stat-label">Allowed Failed Reqs</div><div id="resFailedReqs" class="stat-val">-</div></div>
        <div class="stat"><div class="stat-label">Serial Composite SLO</div><div id="resSerial" class="stat-val">-</div></div>
        <div class="stat"><div class="stat-label">Parallel Composite SLO</div><div id="resParallel" class="stat-val">-</div></div>
      </div>

      <h2>Standard Period Allowances</h2>
      <div class="stats">
        <div class="stat"><div class="stat-label">Daily</div><div id="pDaily" class="stat-val">-</div></div>
        <div class="stat"><div class="stat-label">Weekly</div><div id="pWeekly" class="stat-val">-</div></div>
        <div class="stat"><div class="stat-label">30-Day</div><div id="pMonthly" class="stat-val">-</div></div>
        <div class="stat"><div class="stat-label">Yearly</div><div id="pYearly" class="stat-val">-</div></div>
      </div>

      <h2>Multi-Window Burn-Rate Alerts</h2>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Alert Tier</th>
              <th>Burn Rate</th>
              <th>Window</th>
              <th>Error Rate</th>
              <th>Exhausts In</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody id="burnBody"></tbody>
        </table>
      </div>
    </section>
  </div>

  <script>
    const form = document.getElementById('calcForm');
    const errMsg = document.getElementById('errMsg');
    const results = document.getElementById('results');
    const themeBtn = document.getElementById('themeToggle');

    themeBtn.addEventListener('click', () => {
      const html = document.documentElement;
      const next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      html.setAttribute('data-theme', next);
      themeBtn.textContent = next === 'dark' ? 'Light Mode' : 'Dark Mode';
    });

    document.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('slo').value = btn.getAttribute('data-slo');
        runCalc();
      });
    });

    async function runCalc() {
      errMsg.textContent = '';
      const payload = {
        slo: Number(document.getElementById('slo').value),
        windowDays: Number(document.getElementById('windowDays').value),
        rps: Number(document.getElementById('rps').value),
        serialDeps: Number(document.getElementById('serialDeps').value),
        parallelReplicas: Number(document.getElementById('parallelReplicas').value)
      };
      try {
        const res = await fetch('/api/calculate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok || data.error) {
          errMsg.textContent = data.error || 'Calculation failed.';
          return;
        }
        results.style.display = 'block';
        document.getElementById('resDowntime').textContent = data.allowedDowntimeFormatted;
        document.getElementById('resBudgetPct').textContent = data.errorBudgetPct + '%';
        document.getElementById('resFailedReqs').textContent = data.allowedFailedRequests.toLocaleString();
        document.getElementById('resSerial').textContent = data.composite.serialSlo + '% (' + data.composite.serialDowntime + ')';
        document.getElementById('resParallel').textContent = data.composite.parallelSlo + '% (' + data.composite.parallelDowntime + ')';
        document.getElementById('pDaily').textContent = data.periods.daily;
        document.getElementById('pWeekly').textContent = data.periods.weekly;
        document.getElementById('pMonthly').textContent = data.periods.monthly;
        document.getElementById('pYearly').textContent = data.periods.yearly;

        const tbody = document.getElementById('burnBody');
        tbody.innerHTML = '';
        data.burnAlerts.forEach((b) => {
          const tr = document.createElement('tr');
          tr.innerHTML =
            '<td>' + b.label + '</td>' +
            '<td>' + b.burnRate + 'x</td>' +
            '<td>' + b.windowLabel + '</td>' +
            '<td>' + b.errorRatePct + '%</td>' +
            '<td>' + b.timeToExhaustFormatted + '</td>' +
            '<td><span class="badge badge-' + b.severity + '">' + b.severity + '</span></td>';
          tbody.appendChild(tr);
        });
      } catch (e) {
        errMsg.textContent = 'Network error contacting /api/calculate.';
      }
    }

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      runCalc();
    });

    runCalc();
  </script>
</body>
</html>`;

export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === '/health' && request.method === 'GET') {
      return jsonResponse({ ok: true }, 200);
    }

    if (url.pathname === '/api/calculate' && request.method === 'POST') {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Invalid JSON body.' }, 400);
      }
      const result = computeBudget(body || {});
      if (result.error) {
        return jsonResponse(result, 400);
      }
      return jsonResponse(result, 200);
    }

    if (url.pathname === '/' && request.method === 'GET') {
      return new Response(HTML, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          ...SECURITY_HEADERS
        }
      });
    }

    return jsonResponse({ error: 'Not Found' }, 404);
  }
};