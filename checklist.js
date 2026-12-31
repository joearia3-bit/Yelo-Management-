import { saveRecord, getRecord } from './db.js';
import { todayISO } from './calc.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>\"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' })[c]);

// Sample items, as approved. Ticks are saved on this phone for each day.
const LISTS = {
  open: {
    items: [
      ['count-cash', 'Count the cash in the till and note the amount.'],
      ['check-stock-alerts', 'Check the Today page for any Stock alerts and note what is low.'],
      ['check-yesterday', "Check yesterday's sale is saved on the Sales page."],
      ['note-expenses', 'Note any expenses you paid before opening.'],
    ],
  },
  close: {
    items: [
      ['count-takings', 'Count cash, and note the cash, mobile banking and customer credit amounts.'],
      ['enter-sales', "Enter the day's figures on the Sales page and save."],
      ['count-stock', 'Count the main products. Use Set exact count on the Stock page where the count differs.'],
      ['record-expenses', 'Record any expenses paid during the day.'],
      ['weekly-backup', 'If it is the end of the week, save a backup.'],
    ],
  },
};

const recordId = (kind, date) => `checklist-${kind}-${date}`;

async function render(kind) {
  const date = todayISO();
  const rec = await getRecord('settings', recordId(kind, date));
  const done = rec?.done || {};
  const list = LISTS[kind];
  $(`#ck-${kind}`).innerHTML = list.items.map(([key, text]) => `
    <label style="display:flex;align-items:flex-start;gap:10px;min-height:44px;font-size:17px;padding:6px 0">
      <input type="checkbox" data-kind="${kind}" data-key="${key}" ${done[key] ? 'checked' : ''} style="width:22px;height:22px;margin-top:3px;flex:none">
      <span>${esc(text)}</span>
    </label>`).join('');
  const n = list.items.filter(([key]) => done[key]).length;
  $(`#ck-${kind}-status`).textContent = `${n} of ${list.items.length} done today.`;
}

async function onChange(e) {
  const box = e.target.closest('input[type="checkbox"][data-key]');
  if (!box) return;
  const kind = box.dataset.kind;
  const date = todayISO();
  const id = recordId(kind, date);
  const rec = await getRecord('settings', id);
  const done = { ...(rec?.done || {}), [box.dataset.key]: box.checked };
  await saveRecord('settings', { id, kind, date, done, createdAt: rec?.createdAt });
  await render(kind);
}

export async function refreshChecklist() {
  await render('open');
  await render('close');
}

export function initChecklist() {
  $('#page-home').addEventListener('change', onChange);
  refreshChecklist();
}
