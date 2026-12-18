import { saveRecord, getRecord, getAll } from './db.js';
import { formatKina, todayISO } from './calc.js';

const $ = (sel) => document.querySelector(sel);

let period = { from: '', to: '' };
let rows = [];            // sales in the chosen period, oldest first

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function setCheck(el, text, ok) {
  el.textContent = text;
  el.className = 'check ' + (ok ? 'ok' : 'warn');
}

const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

const RANGES = {
  thisMonth() {
    const n = new Date();
    return [iso(n.getFullYear(), n.getMonth() + 1, 1), todayISO()];
  },
  lastMonth() {
    const n = new Date();
    const start = new Date(n.getFullYear(), n.getMonth() - 1, 1);
    const end = new Date(n.getFullYear(), n.getMonth(), 0);
    return [
      iso(start.getFullYear(), start.getMonth() + 1, 1),
      iso(end.getFullYear(), end.getMonth() + 1, end.getDate()),
    ];
  },
  thisYear() {
    const n = new Date();
    return [iso(n.getFullYear(), 1, 1), todayISO()];
  },
  all() {
    return ['', ''];
  },
};

function totals(list) {
  const t = { total: 0, cash: 0, mobile: 0, credit: 0 };
  for (const s of list) {
    t.total += s.totalToea;
    t.cash += s.cashToea;
    t.mobile += s.mobileToea;
    t.credit += s.creditToea;
  }
  return t;
}

function periodText() {
  const { from, to } = period;
  if (from && to) return `${from} to ${to}`;
  if (from) return `from ${from}`;
  if (to) return `up to ${to}`;
  return 'All recorded dates';
}

// Stock on hand valued at cost, as at today (not as at the period end).
async function stockValueAtCost() {
  const [products, moves] = await Promise.all([getAll('products'), getAll('stock_movements')]);
  const onHand = new Map(products.map((p) => [p.id, 0]));
  for (const m of moves) {
    if (onHand.has(m.productId)) onHand.set(m.productId, onHand.get(m.productId) + m.quantity);
  }
  let value = 0;
  let unpriced = 0;
  for (const p of products) {
    const qty = onHand.get(p.id) ?? 0;
    if (p.cost == null) {
      if (qty > 0) unpriced++;
      continue;
    }
    if (qty > 0) value += qty * p.cost;
  }
  return { value, unpriced };
}

// ---------- Screen ----------
function renderSummary(stock) {
  const t = totals(rows);
  const days = rows.length;
  const avg = days ? Math.round(t.total / days) : 0;
  const best = rows.reduce((b, s) => (!b || s.totalToea > b.totalToea ? s : b), null);
  const stockNote = stock.unpriced
    ? `${stock.unpriced} product(s) have no cost price yet`
    : 'As at today';
  $('#rc-summary').innerHTML = `
    <div class="row"><div><strong>Total sales</strong><span>${days} day(s) recorded</span></div><strong>${formatKina(t.total)}</strong></div>
    <div class="row"><div><strong>Cash</strong></div><strong>${formatKina(t.cash)}</strong></div>
    <div class="row"><div><strong>Mobile banking</strong></div><strong>${formatKina(t.mobile)}</strong></div>
    <div class="row"><div><strong>Customer credit</strong><span>Sold on credit, not yet paid</span></div><strong>${formatKina(t.credit)}</strong></div>
    <div class="row"><div><strong>Average per day</strong></div><strong>${formatKina(avg)}</strong></div>
    <div class="row"><div><strong>Best day</strong></div><strong>${best ? `${esc(best.date)} · ${formatKina(best.totalToea)}` : '—'}</strong></div>
    <div class="row"><div><strong>Stock on hand at cost</strong><span>${esc(stockNote)}</span></div><strong>${formatKina(stock.value)}</strong></div>`;
}

function renderRegister() {
  const box = $('#rc-register');
  if (!rows.length) {
    box.innerHTML = '<p class="note">No sales recorded in this period.</p>';
    return;
  }
  box.innerHTML = rows.map((s) => `
    <div class="row">
      <div>
        <strong>${esc(s.date)}</strong>
        <span>Cash ${formatKina(s.cashToea)} · Mobile ${formatKina(s.mobileToea)} · Credit ${formatKina(s.creditToea)}${s.note ? ' · ' + esc(s.note) : ''}</span>
      </div>
      <div class="row-amt"><strong>${formatKina(s.totalToea)}</strong></div>
    </div>`).join('');
}

function setRangeButtons(active) {
  document.querySelectorAll('[data-range]').forEach((b) =>
    b.classList.toggle('current', b.dataset.range === active));
}

async function renderAll() {
  const msg = $('#rc-msg');
  if (period.from && period.to && period.from > period.to) {
    rows = [];
    setCheck(msg, 'The start date is after the end date. Please fix the dates.', false);
  } else {
    setCheck(msg, `Showing ${periodText()}.`, true);
    const all = await getAll('sales');
    rows = all
      .filter((s) => (!period.from || s.date >= period.from) && (!period.to || s.date <= period.to))
      .sort((a, b) => a.date.localeCompare(b.date));
  }
  renderSummary(await stockValueAtCost());
  renderRegister();
}

export function refreshRecords() {
  return renderAll();
}

// ---------- Files (CSV) ----------
function csvCell(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildCSV() {
  const amt = (toea) => (toea / 100).toFixed(2);
  const lines = [['Date', 'Total (K)', 'Cash (K)', 'Mobile (K)', 'Credit (K)', 'Note'].join(',')];
  for (const s of rows) {
    lines.push([s.date, amt(s.totalToea), amt(s.cashToea), amt(s.mobileToea), amt(s.creditToea), s.note]
      .map(csvCell).join(','));
  }
  const t = totals(rows);
  lines.push(['Total', amt(t.total), amt(t.cash), amt(t.mobile), amt(t.credit), ''].map(csvCell).join(','));
  // The byte-order mark makes Excel read Kina amounts and dates correctly.
  return '\uFEFF' + lines.join('\r\n');
}

function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function onCSV() {
  const msg = $('#rc-export-msg');
  try {
    const name = `yelo-sales-${period.from || 'start'}-to-${period.to || todayISO()}.csv`;
    const file = new File([buildCSV()], name, { type: 'text/csv' });

    // Android: share sheet (Google Sheets, Drive, WhatsApp, Files...).
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'Yelo! sales record' });
        setCheck(msg, 'Spreadsheet shared.', true);
        return;
      } catch (err) {
        if (err.name === 'AbortError') {
          setCheck(msg, 'Sharing cancelled.', false);
          return;
        }
      }
    }
    downloadFile(file);
    setCheck(msg, 'Spreadsheet saved to your Downloads folder.', true);
  } catch (err) {
    setCheck(msg, 'Could not create the file: ' + err.message, false);
  }
}

// ---------- Printed report (Android: print dialog, choose "Save as PDF") ----------
async function buildReport() {
  const t = totals(rows);
  const days = rows.length;
  const avg = days ? Math.round(t.total / days) : 0;
  const best = rows.reduce((b, s) => (!b || s.totalToea > b.totalToea ? s : b), null);
  const stock = await stockValueAtCost();
  const business = esc($('#rc-business').value.trim() || 'Business name not entered');
  const today = todayISO();

  const register = rows.map((s) => `
    <tr>
      <td>${esc(s.date)}</td>
      <td class="num">${formatKina(s.totalToea)}</td>
      <td class="num">${formatKina(s.cashToea)}</td>
      <td class="num">${formatKina(s.mobileToea)}</td>
      <td class="num">${formatKina(s.creditToea)}</td>
      <td>${esc(s.note)}</td>
    </tr>`).join('');

  return `
    <h1>${business}</h1>
    <p><strong>Sales record</strong> · Period: ${esc(periodText())}</p>
    <p>Prepared on ${esc(today)} from Yelo! Management daily sales entries. Amounts in Kina (K).</p>

    <h2>Summary</h2>
    <table class="print-table">
      <tr><td>Total sales</td><td class="num">${formatKina(t.total)}</td></tr>
      <tr><td>Cash</td><td class="num">${formatKina(t.cash)}</td></tr>
      <tr><td>Mobile banking</td><td class="num">${formatKina(t.mobile)}</td></tr>
      <tr><td>Customer credit (sold on credit)</td><td class="num">${formatKina(t.credit)}</td></tr>
      <tr><td>Days recorded</td><td class="num">${days}</td></tr>
      <tr><td>Average per day</td><td class="num">${formatKina(avg)}</td></tr>
      <tr><td>Best day</td><td class="num">${best ? `${esc(best.date)} · ${formatKina(best.totalToea)}` : '—'}</td></tr>
      <tr><td>Stock on hand at cost (as at ${esc(today)})</td><td class="num">${formatKina(stock.value)}</td></tr>
    </table>

    <h2>Daily sales register</h2>
    <table class="print-table">
      <thead>
        <tr><th>Date</th><th class="num">Total</th><th class="num">Cash</th><th class="num">Mobile</th><th class="num">Credit</th><th>Note</th></tr>
      </thead>
      <tbody>${register || '<tr><td colspan="6">No sales recorded in this period.</td></tr>'}</tbody>
      <tfoot>
        <tr><th>Total</th><th class="num">${formatKina(t.total)}</th><th class="num">${formatKina(t.cash)}</th><th class="num">${formatKina(t.mobile)}</th><th class="num">${formatKina(t.credit)}</th><th></th></tr>
      </tfoot>
    </table>

    <p class="print-note">Note: expenses and profit are not yet recorded in this app. This report shows sales and stock only.</p>`;
}

async function onPrint() {
  const msg = $('#rc-export-msg');
  try {
    $('#report-print').innerHTML = await buildReport();
    setCheck(msg, 'Opening the print dialog. Choose "Save as PDF" to keep a copy.', true);
    window.print();
  } catch (err) {
    setCheck(msg, 'Could not open the report: ' + err.message, false);
  }
}

// ---------- Period and business name ----------
function setPeriod(from, to, activeRange) {
  period = { from, to };
  $('#rc-from').value = from;
  $('#rc-to').value = to;
  setRangeButtons(activeRange);
  renderAll();
}

async function onBusinessChange() {
  const name = $('#rc-business').value.trim();
  await saveRecord('settings', { id: 'business-name', name });
}

export async function initRecords() {
  document.querySelectorAll('[data-range]').forEach((b) =>
    b.addEventListener('click', () => {
      const range = b.dataset.range;
      const [from, to] = RANGES[range]();
      setPeriod(from, to, range);
    }));

  $('#rc-from').addEventListener('change', () => setPeriod($('#rc-from').value, period.to, null));
  $('#rc-to').addEventListener('change', () => setPeriod(period.from, $('#rc-to').value, null));
  $('#rc-business').addEventListener('change', onBusinessChange);
  $('#rc-csv').addEventListener('click', onCSV);
  $('#rc-print').addEventListener('click', onPrint);

  const saved = await getRecord('settings', 'business-name');
  if (saved?.name) $('#rc-business').value = saved.name;

  const [from, to] = RANGES.thisMonth();
  setPeriod(from, to, 'thisMonth');
}
