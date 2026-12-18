import { saveRecord, getRecord, getAll } from './db.js';
import { formatKina, todayISO } from './calc.js';
import { CATEGORY_LABEL } from './expenses.js';

const $ = (sel) => document.querySelector(sel);

let period = { from: '', to: '' };
let view = null;   // everything the page shows, rebuilt on each refresh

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

const inPeriod = (date) =>
  (!period.from || date >= period.from) && (!period.to || date <= period.to);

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

// Reads every record the report needs and works out the figures once.
async function loadAll() {
  const [sales, expenses, moves, products] = await Promise.all([
    getAll('sales'), getAll('expenses'), getAll('stock_movements'), getAll('products'),
  ]);

  const costOf = new Map(products.map((p) => [p.id, p.cost]));
  const onHand = new Map(products.map((p) => [p.id, 0]));
  for (const m of moves) {
    if (onHand.has(m.productId)) onHand.set(m.productId, onHand.get(m.productId) + m.quantity);
  }

  // Stock on hand at cost, as at today.
  let stockValue = 0;
  let unpricedItems = 0;
  for (const p of products) {
    const qty = onHand.get(p.id) ?? 0;
    if (p.cost == null) {
      if (qty > 0) unpricedItems++;
      continue;
    }
    if (qty > 0) stockValue += qty * p.cost;
  }

  // Figures for the chosen period.
  const rows = sales.filter((s) => inPeriod(s.date)).sort((a, b) => a.date.localeCompare(b.date));
  const exp = expenses.filter((e) => inPeriod(e.date)).sort((a, b) => a.date.localeCompare(b.date));

  const byCat = new Map();
  for (const e of exp) byCat.set(e.category, (byCat.get(e.category) || 0) + e.amountToea);
  const expenseTotal = exp.reduce((n, e) => n + e.amountToea, 0);

  // Cost of stock sold: stock marked as Sold on the Stock page, at each product's cost price.
  let costOfSold = 0;
  let unpricedSold = 0;
  for (const m of moves) {
    if (m.type !== 'reduce' || m.reason !== 'sold' || !inPeriod(m.date)) continue;
    const cost = costOf.get(m.productId);
    if (cost == null) {
      unpricedSold += Math.abs(m.quantity);
      continue;
    }
    costOfSold += Math.abs(m.quantity) * cost;
  }

  view = {
    rows,
    expenses: exp,
    byCat,
    expenseTotal,
    costOfSold,
    unpricedSold,
    stock: { value: stockValue, unpricedItems },
  };
}

// ---------- Screen ----------
function renderSummary() {
  const { rows, expenseTotal, costOfSold, unpricedSold, stock } = view;
  const t = totals(rows);
  const days = rows.length;
  const avg = days ? Math.round(t.total / days) : 0;
  const best = rows.reduce((b, s) => (!b || s.totalToea > b.totalToea ? s : b), null);
  const gross = t.total - costOfSold;
  const operating = gross - expenseTotal;
  const warn = unpricedSold || stock.unpricedItems
    ? '<p class="check warn">Some items have no cost price, so profit may be overstated. Add cost prices on the Stock page.</p>'
    : '';

  $('#rc-summary').innerHTML = `
    <div class="row"><div><strong>Total sales</strong><span>${days} day(s) recorded</span></div><strong>${formatKina(t.total)}</strong></div>
    <div class="row"><div><strong>Cash</strong></div><strong>${formatKina(t.cash)}</strong></div>
    <div class="row"><div><strong>Mobile banking</strong></div><strong>${formatKina(t.mobile)}</strong></div>
    <div class="row"><div><strong>Customer credit</strong><span>Sold on credit, not yet paid</span></div><strong>${formatKina(t.credit)}</strong></div>
    <div class="row"><div><strong>Average per day</strong></div><strong>${formatKina(avg)}</strong></div>
    <div class="row"><div><strong>Best day</strong></div><strong>${best ? `${esc(best.date)} · ${formatKina(best.totalToea)}` : '—'}</strong></div>
    <h3 style="margin-top:14px">Profit</h3>
    <div class="row"><div><strong>Cost of stock sold</strong><span>Stock marked as Sold</span></div><strong>${formatKina(costOfSold)}</strong></div>
    <div class="row"><div><strong>Gross profit</strong><span>Sales less cost of stock sold</span></div><strong>${formatKina(gross)}</strong></div>
    <div class="row"><div><strong>Expenses</strong><span>${view.expenses.length} entr${view.expenses.length === 1 ? 'y' : 'ies'}</span></div><strong>${formatKina(expenseTotal)}</strong></div>
    <div class="row"><div><strong>Operating profit</strong><span>Gross profit less expenses</span></div><strong>${formatKina(operating)}</strong></div>
    <div class="row"><div><strong>Stock on hand at cost</strong><span>As at today</span></div><strong>${formatKina(stock.value)}</strong></div>
    ${warn}`;
}

function renderExpenseCats() {
  const box = $('#rc-expenses');
  const entries = [...view.byCat.entries()].sort((a, b) => b[1] - a[1]);
  if (!entries.length) {
    box.innerHTML = '<p class="note">No expenses recorded in this period.</p>';
    return;
  }
  box.innerHTML = entries.map(([cat, amt]) => `
    <div class="row"><div><strong>${esc(CATEGORY_LABEL[cat] || 'Other')}</strong></div><strong>${formatKina(amt)}</strong></div>`).join('');
}

function renderRegister() {
  const box = $('#rc-register');
  if (!view.rows.length) {
    box.innerHTML = '<p class="note">No sales recorded in this period.</p>';
    return;
  }
  box.innerHTML = view.rows.map((s) => `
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
  const reversed = period.from && period.to && period.from > period.to;
  setCheck(msg,
    reversed ? 'The start date is after the end date. Please fix the dates.' : `Showing ${periodText()}.`,
    !reversed);
  await loadAll();
  renderSummary();
  renderExpenseCats();
  renderRegister();
}

export function refreshRecords() {
  return renderAll();
}

// ---------- Spreadsheets (CSV) ----------
const amt = (toea) => (toea / 100).toFixed(2);

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function stamp() {
  return `${period.from || 'start'}-to-${period.to || todayISO()}`;
}

function buildSalesCSV() {
  const lines = [['Date', 'Total (K)', 'Cash (K)', 'Mobile (K)', 'Credit (K)', 'Note'].join(',')];
  for (const s of view.rows) {
    lines.push([s.date, amt(s.totalToea), amt(s.cashToea), amt(s.mobileToea), amt(s.creditToea), s.note]
      .map(csvCell).join(','));
  }
  const t = totals(view.rows);
  lines.push(['Total', amt(t.total), amt(t.cash), amt(t.mobile), amt(t.credit), ''].map(csvCell).join(','));
  // The byte-order mark makes Excel read Kina amounts and dates correctly.
  return '\uFEFF' + lines.join('\r\n');
}

function buildExpensesCSV() {
  const lines = [['Date', 'Category', 'Description', 'Amount (K)'].join(',')];
  for (const e of view.expenses) {
    lines.push([e.date, CATEGORY_LABEL[e.category] || 'Other', e.note, amt(e.amountToea)]
      .map(csvCell).join(','));
  }
  lines.push(['Total', '', '', amt(view.expenseTotal)].map(csvCell).join(','));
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

// Android: share sheet first. If that is not possible, save to Downloads.
async function shareOrSave(file, msgEl, sharedText, savedText) {
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      setCheck(msgEl, sharedText, true);
      return;
    } catch (err) {
      if (err.name === 'AbortError') {
        setCheck(msgEl, 'Sharing cancelled.', false);
        return;
      }
    }
  }
  downloadFile(file);
  setCheck(msgEl, savedText, true);
}

async function onSalesCSV() {
  const msg = $('#rc-export-msg');
  try {
    await loadAll();
    const file = new File([buildSalesCSV()], `yelo-sales-${stamp()}.csv`, { type: 'text/csv' });
    await shareOrSave(file, msg, 'Sales spreadsheet shared.', 'Sales spreadsheet saved to your Downloads folder.');
  } catch (err) {
    setCheck(msg, 'Could not create the file: ' + err.message, false);
  }
}

async function onExpensesCSV() {
  const msg = $('#rc-export-msg');
  try {
    await loadAll();
    const file = new File([buildExpensesCSV()], `yelo-expenses-${stamp()}.csv`, { type: 'text/csv' });
    await shareOrSave(file, msg, 'Expenses spreadsheet shared.', 'Expenses spreadsheet saved to your Downloads folder.');
  } catch (err) {
    setCheck(msg, 'Could not create the file: ' + err.message, false);
  }
}

// ---------- Printed report (Android: print dialog, choose "Save as PDF") ----------
function buildReport() {
  const { rows, expenses, byCat, expenseTotal, costOfSold, unpricedSold, stock } = view;
  const t = totals(rows);
  const days = rows.length;
  const avg = days ? Math.round(t.total / days) : 0;
  const best = rows.reduce((b, s) => (!b || s.totalToea > b.totalToea ? s : b), null);
  const gross = t.total - costOfSold;
  const operating = gross - expenseTotal;
  const business = esc($('#rc-business').value.trim() || 'Business name not entered');
  const today = todayISO();

  const expenseRows = [...byCat.entries()].sort((a, b) => b[1] - a[1])
    .map(([c, a]) => `<tr><td>${esc(CATEGORY_LABEL[c] || 'Other')}</td><td class="num">${formatKina(a)}</td></tr>`)
    .join('') || '<tr><td colspan="2">No expenses recorded in this period.</td></tr>';

  const register = rows.map((s) => `
    <tr>
      <td>${esc(s.date)}</td>
      <td class="num">${formatKina(s.totalToea)}</td>
      <td class="num">${formatKina(s.cashToea)}</td>
      <td class="num">${formatKina(s.mobileToea)}</td>
      <td class="num">${formatKina(s.creditToea)}</td>
      <td>${esc(s.note)}</td>
    </tr>`).join('');

  const costWarn = unpricedSold || stock.unpricedItems
    ? '<p class="print-note">Some items have no cost price, so profit may be overstated.</p>'
    : '';

  return `
    <h1>${business}</h1>
    <p><strong>Sales and profit record</strong> · Period: ${esc(periodText())}</p>
    <p>Prepared on ${esc(today)} from Yelo! Management records. Amounts in Kina (K).</p>

    <h2>Sales summary</h2>
    <table class="print-table">
      <tr><td>Total sales</td><td class="num">${formatKina(t.total)}</td></tr>
      <tr><td>Cash</td><td class="num">${formatKina(t.cash)}</td></tr>
      <tr><td>Mobile banking</td><td class="num">${formatKina(t.mobile)}</td></tr>
      <tr><td>Customer credit (sold on credit)</td><td class="num">${formatKina(t.credit)}</td></tr>
      <tr><td>Days recorded</td><td class="num">${days}</td></tr>
      <tr><td>Average per day</td><td class="num">${formatKina(avg)}</td></tr>
      <tr><td>Best day</td><td class="num">${best ? `${esc(best.date)} · ${formatKina(best.totalToea)}` : '—'}</td></tr>
    </table>

    <h2>Profit</h2>
    <table class="print-table">
      <tr><td>Total sales</td><td class="num">${formatKina(t.total)}</td></tr>
      <tr><td>Less: cost of stock sold</td><td class="num">${formatKina(costOfSold)}</td></tr>
      <tr><td><strong>Gross profit</strong></td><td class="num"><strong>${formatKina(gross)}</strong></td></tr>
      <tr><td>Less: expenses</td><td class="num">${formatKina(expenseTotal)}</td></tr>
      <tr><td><strong>Operating profit</strong></td><td class="num"><strong>${formatKina(operating)}</strong></td></tr>
      <tr><td>Stock on hand at cost (as at ${esc(today)})</td><td class="num">${formatKina(stock.value)}</td></tr>
    </table>

    <h2>Expenses by category</h2>
    <table class="print-table">
      <tbody>${expenseRows}</tbody>
      <tfoot><tr><th>Total expenses</th><th class="num">${formatKina(expenseTotal)}</th></tr></tfoot>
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

    ${costWarn}
    <p class="print-note">Profit is calculated from the sales, expenses and stock records entered in Yelo! Management. Cost of stock sold counts only stock marked as Sold on the Stock page.</p>`;
}

async function onPrint() {
  const msg = $('#rc-export-msg');
  try {
    await loadAll();
    $('#report-print').innerHTML = buildReport();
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
  $('#rc-csv').addEventListener('click', onSalesCSV);
  $('#rc-csv-exp').addEventListener('click', onExpensesCSV);
  $('#rc-print').addEventListener('click', onPrint);

  const saved = await getRecord('settings', 'business-name');
  if (saved?.name) $('#rc-business').value = saved.name;

  const [from, to] = RANGES.thisMonth();
  setPeriod(from, to, 'thisMonth');
}
