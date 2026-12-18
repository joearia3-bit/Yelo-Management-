import { openDB, saveRecord, getRecord } from './db.js';
import { todayISO } from './calc.js';

const $ = (sel) => document.querySelector(sel);
const APP_ID = 'yelo-management';
const FORMAT = 1;
// Temporary sync bookkeeping is rebuilt by the app, so it is not backed up.
const SKIP = ['sync_queue'];

function setCheck(el, text, ok) {
  el.textContent = text;
  el.className = 'check ' + (ok ? 'ok' : 'warn');
}

// ---------- Save ----------
async function buildBackup() {
  const db = await openDB();
  const names = Array.from(db.objectStoreNames).filter((n) => !SKIP.includes(n));
  const tx = db.transaction(names, 'readonly');
  const data = {};
  await Promise.all(names.map((name) => new Promise((resolve, reject) => {
    const req = tx.objectStore(name).getAll();
    req.onsuccess = () => { data[name] = req.result; resolve(); };
    req.onerror = () => reject(req.error);
  })));
  return { app: APP_ID, format: FORMAT, exportedAt: new Date().toISOString(), data };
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

async function markBackup() {
  await saveRecord('settings', { id: 'last-backup', at: new Date().toISOString() });
  await showLast();
}

async function onSave() {
  const msg = $('#bk-msg');
  try {
    setCheck(msg, 'Preparing backup…', true);
    const backup = await buildBackup();
    const count = Object.values(backup.data).reduce((n, rows) => n + rows.length, 0);
    const file = new File([JSON.stringify(backup)], `yelo-backup-${todayISO()}.json`,
      { type: 'application/json' });

    // Android: opens the share sheet (Google Drive, WhatsApp, Files, email...).
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'Yelo! backup' });
        await markBackup();
        setCheck(msg, `Backup shared (${count} records). Keep it somewhere safe, such as Google Drive.`, true);
        return;
      } catch (err) {
        if (err.name === 'AbortError') {
          setCheck(msg, 'Backup cancelled. Nothing was lost.', false);
          return;
        }
        // Any other sharing problem: fall through to the Downloads folder.
      }
    }

    downloadFile(file);
    await markBackup();
    setCheck(msg, `Backup saved to your Downloads folder (${count} records).`, true);
  } catch (err) {
    setCheck(msg, 'Backup failed: ' + err.message, false);
  }
}

// ---------- Restore ----------
const isNewer = (incoming, current) =>
  !current || (incoming.updatedAt || '') > (current.updatedAt || '');

// Work out which records would be added or updated. Nothing is written yet.
async function planRestore(data) {
  const db = await openDB();
  const names = Array.from(db.objectStoreNames)
    .filter((n) => !SKIP.includes(n) && Array.isArray(data[n]));
  const plan = { writes: {}, total: 0 };
  const tx = db.transaction(names, 'readonly');
  await Promise.all(names.map((name) => new Promise((resolve, reject) => {
    const req = tx.objectStore(name).getAll();
    req.onsuccess = () => {
      const existing = new Map(req.result.map((rec) => [rec.id, rec]));
      const todo = data[name].filter((rec) => rec && rec.id && isNewer(rec, existing.get(rec.id)));
      if (todo.length) {
        plan.writes[name] = todo;
        plan.total += todo.length;
      }
      resolve();
    };
    req.onerror = () => reject(req.error);
  })));
  return plan;
}

async function applyRestore(plan) {
  const names = Object.keys(plan.writes);
  if (!names.length) return;
  const db = await openDB();
  const tx = db.transaction(names, 'readwrite');
  for (const name of names) {
    const store = tx.objectStore(name);
    for (const rec of plan.writes[name]) store.put(rec);
  }
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Restore was cancelled and nothing was changed.'));
  });
}

async function onFilePicked(e) {
  const msg = $('#bk-msg');
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    let backup;
    try {
      backup = JSON.parse(await file.text());
    } catch {
      throw new Error('This file is not a Yelo backup.');
    }
    if (!backup || backup.app !== APP_ID || !backup.data || typeof backup.data !== 'object') {
      throw new Error('This file is not a Yelo backup.');
    }

    const plan = await planRestore(backup.data);
    if (!plan.total) {
      setCheck(msg, 'Nothing new to restore. This phone already has everything in that backup.', true);
      return;
    }

    const ok = confirm(
      `Restore ${plan.total} records from this backup?\n\n` +
      'Nothing will be deleted. If a record exists on this phone and the backup copy is newer, the newer copy is kept.'
    );
    if (!ok) {
      setCheck(msg, 'Restore cancelled. Nothing was changed.', false);
      return;
    }

    await applyRestore(plan);
    setCheck(msg, `Restored ${plan.total} records. Close the app and reopen it to see them.`, true);
  } catch (err) {
    setCheck(msg, err.message, false);
  }
}

// ---------- Last backup status ----------
async function showLast() {
  const el = $('#bk-last');
  const rec = await getRecord('settings', 'last-backup');
  if (!rec) {
    setCheck(el, 'No backup yet. Save one now.', false);
    return;
  }
  const days = (Date.now() - new Date(rec.at).getTime()) / 86400000;
  const stale = days > 7;
  setCheck(el,
    `Last backup: ${new Date(rec.at).toLocaleString()}` +
    (stale ? ' (more than a week ago. Save a new one.)' : ''),
    !stale);
}

export function refreshBackup() {
  return showLast();
}

export function initBackup() {
  $('#bk-export').addEventListener('click', onSave);
  $('#bk-choose').addEventListener('click', () => $('#bk-file').click());
  $('#bk-file').addEventListener('change', onFilePicked);
  showLast();
}
