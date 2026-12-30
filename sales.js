import { saveRecord, getRecord, getAll, archiveRecord } from './db.js';
import { toToea, formatKina, isValidDate, todayISO, validateSale, summarizeSales } from './calc.js';

const $ = (sel) => document.querySelector(sel);
const AMOUNT_FIELDS = ['total', 'cash', 'mobile', 'credit'];

// One sale per business date. The ID itself is built from the date, so a second
// entry for the same day cannot be created by accident; it updates the existing one.
const saleId = (date) => `sale-${date}`;

let period = 'day';

function readForm() {
  return {
    date: $('#s-date').value,
    totalToea: toToea($('#s-total').value),
    cashToea: toToea($('#s-cash').value),
    mobileToea: toToea($('#s-mobile').value),
    creditToea: toToea($('#s-credit').value),
  };
}

function setCheck(el, text, ok) {
  el.textContent = text;
  el.className = 'check ' + (ok ? 'ok' : 'warn');
}

function updateCheck() {
  try {
    const err = validateSale(readForm());
    setCheck($('#s-check'), err || '✓ Payments match the total.', !err);
  } catch (e) {
    setCheck($('#s-check'), e.message, false);
  }
}

// ---------- Dashboard ----------
export async function refreshDashboard() {
  const sale = await getRecord('sales', saleId(todayISO()));
  $('#home-sales').textContent = formatKina(sale ? sale.totalToea : 0);
  $('#home-sales-note').textContent = sale
    ? `Cash ${formatKina(sale.cashToea)} · Mobile ${formatKina(sale.mobileToea)} · Credit ${formatKina(sale.creditToea)}`
    : 'No sales recorded for today yet.';
}

// ---------- Daily Sales form ----------
async function loadDate(date) {
  const sale = isValidDate(date) ? await getRecord('sales', saleId(date)) : null;
  const show = (toea) => (toea / 100).toFixed(2);
  $('#s-total').value = sale ? show(sale.totalToea) : '';
  $('#s-cash').value = sale ? show(sale.cashToea) : '';
  $('#s-mobile').value = sale ? show(sale.mobileToea) : '';
  $('#s-credit').value = sale ? show(sale.creditToea) : '';
  $('#s-note').value = sale?.note || '';
  $('#s-status').textContent = sale
    ? 'A sale is already recorded for this date. Saving will update it, not add a second one.'
    : 'No sale recorded for this date yet.';
  $('#s-save').textContent = sale ? 'Update sale' : 'Save sale';
  updateCheck();
}

async function onSave(e) {
  e.preventDefault();
  const msg = $('#s-msg');
  try {
    const v = readForm();
    if (!isValidDate(v.date)) throw new Error('Choose a valid business date.');
    if (v.date > todayISO()) throw new Error('Sales cannot be recorded for a future date.');
    const err = validateSale(v);
    if (err) throw new Error(err);

    const existing = await getRecord('sales', saleId(v.date));
    await saveRecord('sales', {
      ...v,
      id: saleId(v.date),
      createdAt: existing?.createdAt,
      note: $('#s-note').value.trim(),
    }, existing ? 'update' : 'create');

    setCheck(msg, `Saved sale for ${v.date}: ${formatKina(v.totalToea)}.`, true);
    await loadDate(v.date);
    await refreshAll();
  } catch (err) {
    setCheck(msg, err.message, false);
  }
}

// ---------- Saved days (with delete) ----------
async function renderSavedDays() {
  const sales = (await getAll('sales')).sort((a, b) => (a.date < b.date ? 1 : -1));
  const box = $('#sales-list');
  if (sales.length === 0) {
    box.innerHTML = '<p class="note">No days saved yet.</p>';
    return;
  }
  box.innerHTML = sales.map((s) => `
    <div class="row">
      <div><strong>${s.date}</strong><span>Total ${formatKina(s.totalToea)}</span></div>
      <button class="btn" type="button" data-delete-date="${s.date}">Delete</button>
    </div>`).join('');
}

async function onDelete(e) {
  const btn = e.target.closest('[data-delete-date]');
  if (!btn) return;
  const date = btn.dataset.deleteDate;
  if (!window.confirm(`Delete the sale for ${date}?`)) return;
  try {
    // Archive, not hard delete: the record stays on the phone and can be recovered.
    const sale = await getRecord('sales', saleId(date));
    if (!sale) throw new Error('That sale was already removed. Refresh the page.');
    await archiveRecord('sales', sale);
    setCheck($('#s-msg'), `Deleted the sale for ${date}.`, true);
    if ($('#s-date').value === date) await loadDate(date);
    await refreshAll();
  } catch (err) {
    setCheck($('#s-msg'), 'Could not delete: ' + err.message, false);
  }
}

// ---------- Summaries ----------
function periodLabel(key) {
  return period === 'week' ? `Week starting ${key}` : key;
}

async function renderSummary() {
  const rows = summarizeSales(await getAll('sales'), period);
  const box = $('#summary-list');
  if (rows.length === 0) {
    box.innerHTML = '<p class="note">No sales recorded yet.</p>';
    return;
  }
  box.innerHTML = rows.map((r) => `
    <div class="row">
      <div><strong>${periodLabel(r.key)}</strong><span>${r.days} day(s) recorded</span></div>
      <div class="row-amt">
        <strong>${formatKina(r.totalToea)}</strong>
        <span>Cash ${formatKina(r.cashToea)} · Mobile ${formatKina(r.mobileToea)} · Credit ${formatKina(r.creditToea)}</span>
      </div>
    </div>`).join('');
}

async function refreshAll() {
  await Promise.all([refreshDashboard(), renderSummary(), renderSavedDays()]);
}

export function initSales() {
  $('#s-date').max = todayISO();
  $('#s-date').value = todayISO();
  AMOUNT_FIELDS.forEach((f) => $(`#s-${f}`).addEventListener('input', updateCheck));
  $('#s-date').addEventListener('change', (e) => loadDate(e.target.value));
  $('#sales-form').addEventListener('submit', onSave);
  $('#sales-list').addEventListener('click', onDelete);

  document.querySelectorAll('[data-period]').forEach((btn) => btn.addEventListener('click', () => {
    period = btn.dataset.period;
    document.querySelectorAll('[data-period]').forEach((t) => t.classList.toggle('current', t === btn));
    renderSummary();
  }));

  loadDate($('#s-date').value);
  refreshAll();
}
