import { saveRecord, getRecord, countPending } from './db.js';
import { initSales, refreshDashboard } from './sales.js';
import { initStock, refreshStock, refreshStockAlerts } from './stock.js';
import { initFeedback, refreshFeedback } from './feedback.js';
import { initBackup, refreshBackup } from './backup.js';
import { initRecords, refreshRecords } from './records.js';
import { initExpenses, refreshExpenses, refreshExpenseCard } from './expenses.js';
import { initChecklist, refreshChecklist } from './checklist.js';

const $ = (sel) => document.querySelector(sel);
const PAGES = ['home', 'sales', 'stock', 'credit', 'more', 'feedback', 'records', 'expenses', 'help'];

// ---------- Page navigation ----------
function showPage(name) {
  const page = PAGES.includes(name) ? name : 'home';
  document.querySelectorAll('.page').forEach((p) =>
    p.classList.toggle('active', p.id === `page-${page}`));
  // The feedback page sits under the More tab, so keep More highlighted.
  const navPage = page === 'expenses' ? 'home'
    : ['feedback', 'records', 'help'].includes(page) ? 'more' : page;
  document.querySelectorAll('[data-target]').forEach((b) =>
    b.classList.toggle('current', b.dataset.target === navPage));
  history.replaceState(null, '', `#${page}`);
  window.scrollTo(0, 0);
  if (page === 'home') { refreshDashboard(); refreshStockAlerts(); refreshExpenseCard(); refreshChecklist(); }
  if (page === 'stock') refreshStock();
  if (page === 'feedback') refreshFeedback();
  if (page === 'more') refreshBackup();
  if (page === 'records') refreshRecords();
  if (page === 'expenses') refreshExpenses();
}
document.querySelectorAll('[data-target]').forEach((b) =>
  b.addEventListener('click', () => showPage(b.dataset.target)));
showPage(location.hash.slice(1));

// ---------- Online / offline status ----------
function updateNetStatus() {
  const pill = $('#net-status');
  pill.textContent = navigator.onLine ? 'Online' : 'Offline: saving on this phone';
  pill.className = 'pill ' + (navigator.onLine ? 'ok' : 'warn');
}
window.addEventListener('online', updateNetStatus);
window.addEventListener('offline', updateNetStatus);
updateNetStatus();

// ---------- Pending changes (sync is not built yet, so nothing is sent) ----------
async function refreshPending() {
  try {
    const n = await countPending();
    $('#pending-msg').textContent = n === 0
      ? 'No changes waiting to sync.'
      : `${n} change(s) saved on this phone and waiting to sync. Sync is not set up yet, so nothing has been sent.`;
  } catch (err) {
    $('#pending-msg').textContent = 'Could not read local storage: ' + err.message;
  }
}

// ---------- Offline support ----------
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js')
    .then(() => navigator.serviceWorker.ready)
    .then(() => { $('#sw-msg').textContent = 'Offline mode is ready. The app opens without internet.'; })
    .catch((err) => { $('#sw-msg').textContent = 'Offline mode could not start: ' + err.message; });
} else {
  $('#sw-msg').textContent = 'This browser cannot work offline. Use Chrome on Android.';
}

// Ask the browser not to clear our data automatically when space runs low.
if (navigator.storage?.persist) {
  navigator.storage.persist().then((granted) => {
    $('#persist-msg').textContent = granted
      ? 'Storage is protected from automatic clearing.'
      : 'The browser may clear storage when the phone is low on space. Backup is not set up yet.';
  });
}

// ---------- Install prompt ----------
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  $('#install-btn').hidden = false;
});
$('#install-btn').addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  const choice = await installPrompt.userChoice;
  installPrompt = null;
  $('#install-btn').hidden = true;
  $('#install-msg').textContent = choice.outcome === 'accepted'
    ? 'Installed. Open Yelo! from your home screen.'
    : 'Install was cancelled. You can try again from the Chrome menu.';
});
window.addEventListener('appinstalled', () => {
  $('#install-msg').textContent = 'Installed. Open Yelo! from your home screen.';
});

// ---------- Storage check: save a test entry and read it back ----------
$('#test-save').addEventListener('click', async () => {
  const msg = $('#test-msg');
  msg.textContent = 'Saving…';
  try {
    await saveRecord('settings', { id: 'storage-check', note: 'Phase 1 storage check' });
    const back = await getRecord('settings', 'storage-check');
    msg.textContent = back
      ? `Saved and read back successfully at ${new Date(back.updatedAt).toLocaleTimeString()}.`
      : 'Saved, but could not read it back. Please report this.';
  } catch (err) {
    msg.textContent = 'Storage error: ' + err.message;
  }
  refreshPending();
});

refreshPending();
initSales();
initStock();
initFeedback();
initBackup();
initRecords();
initExpenses();
initChecklist();
