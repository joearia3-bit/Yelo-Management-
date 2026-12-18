import { saveRecord, getAll, archiveRecord } from './db.js';
import { toToea, formatKina, todayISO, isValidDate } from './calc.js';

const $ = (sel) => document.querySelector(sel);

export const CATEGORIES = [
  ['rent', 'Rent'],
  ['transport', 'Transport and fuel'],
  ['power', 'Power and water'],
  ['wages', 'Wages and allowances'],
  ['phone', 'Phone and internet'],
  ['packaging', 'Bags and packaging'],
  ['repairs', 'Repairs and maintenance'],
  ['fees', 'Licences and fees'],
  ['bank', 'Bank charges'],
  ['other', 'Other'],
];
export const CATEGORY_LABEL = Object.fromEntries(CATEGORIES);

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function setCheck(el, text, ok) {
  el.textContent = text;
  el.className = 'check ' + (ok ? 'ok' : 'warn');
}

let shown = new Map();

const newestFirst = (a, b) =>
  (b.date || '').localeCompare(a.date || '') || (b.at || '').localeCompare(a.at || '');

// Today's card on the Today page.
export async function refreshExpenseCard() {
  const today = todayISO();
  const all = await getAll('expenses');
  const sum = all.filter((e) => e.date === today).reduce((n, e) => n + e.amountToea, 0);
  $('#home-expenses').textContent = formatKina(sum);
  $('#home-expenses-note').textContent = sum ? 'Recorded today' : 'Nothing recorded today.';
}

async function renderList() {
  const all = (await getAll('expenses')).sort(newestFirst);
  shown = new Map(all.map((e) => [e.id, e]));
  const today = todayISO();
  const todayTotal = all.filter((e) => e.date === today).reduce((n, e) => n + e.amountToea, 0);
  $('#ex-today-total').textContent = `Today's total: ${formatKina(todayTotal)}`;

  const box = $('#ex-list');
  if (!all.length) {
    box.innerHTML = '<p class="note">No expenses recorded yet.</p>';
    return;
  }
  box.innerHTML = all.slice(0, 30).map((e) => `
    <div class="row">
      <div>
        <strong>${esc(CATEGORY_LABEL[e.category] || 'Other')}</strong>
        <span>${esc(e.date)}${e.note ? ' · ' + esc(e.note) : ''}</span>
      </div>
      <div class="row-amt">
        <strong>${formatKina(e.amountToea)}</strong>
        <div><button class="tab" data-remove="${esc(e.id)}" style="flex:none;min-height:36px;padding:0 10px">Remove</button></div>
      </div>
    </div>`).join('');
}

async function onSave(e) {
  e.preventDefault();
  const msg = $('#ex-msg');
  try {
    const date = $('#ex-date').value;
    if (!isValidDate(date)) throw new Error('Choose a valid date.');
    if (date > todayISO()) throw new Error('Expenses cannot be recorded for a future date.');
    const amountToea = toToea($('#ex-amount').value.trim());
    if (amountToea <= 0) throw new Error('Enter an amount greater than zero.');

    const category = $('#ex-category').value;
    await saveRecord('expenses', {
      date,
      category,
      amountToea,
      note: $('#ex-note').value.trim(),
      at: new Date().toISOString(),
    });

    $('#ex-amount').value = '';
    $('#ex-note').value = '';
    setCheck(msg, `Saved ${formatKina(amountToea)} for ${CATEGORY_LABEL[category]}.`, true);
    await renderList();
    await refreshExpenseCard();
  } catch (err) {
    setCheck(msg, err.message, false);
  }
}

async function onListClick(e) {
  const btn = e.target.closest('[data-remove]');
  if (!btn) return;
  const item = shown.get(btn.dataset.remove);
  if (!item) return;
  const label = CATEGORY_LABEL[item.category] || 'Other';
  if (!confirm(`Remove this ${label} expense of ${formatKina(item.amountToea)}? It stays in the audit history.`)) return;
  await archiveRecord('expenses', item);
  await renderList();
  await refreshExpenseCard();
}

export function refreshExpenses() {
  $('#ex-date').value = todayISO();
  return renderList();
}

export function initExpenses() {
  $('#ex-category').innerHTML = CATEGORIES
    .map(([value, label]) => `<option value="${value}">${esc(label)}</option>`).join('');
  $('#ex-date').max = todayISO();
  $('#ex-date').value = todayISO();
  $('#ex-form').addEventListener('submit', onSave);
  $('#ex-list').addEventListener('click', onListClick);
  renderList();
  refreshExpenseCard();
}
