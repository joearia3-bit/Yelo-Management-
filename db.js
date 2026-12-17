// Local database for Yelo! Management (IndexedDB).
// Rules built in from the start:
// - Every saved change is queued for sync and written to the audit log in the SAME transaction,
//   so a change can never be saved without its queue entry.
// - Nothing is hard-deleted. Records are archived (deleted: true) so they can be recovered.
// - Each record has a permanent id, so a future sync can detect duplicates.

const DB_NAME = 'yelo-management';
const DB_VERSION = 2;
const STORES = [
  'products', 'sales', 'expenses', 'purchases', 'stock_movements', 'waste',
  'customers', 'credit_entries', 'repayments',
  'suppliers', 'supplier_payments', 'targets', 'settings',
  'sync_queue', 'audit_log', 'feedback',
];

let dbPromise = null;

export function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        for (const name of STORES) {
          if (!req.result.objectStoreNames.contains(name)) {
            req.result.createObjectStore(name, { keyPath: 'id' });
          }
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close(); // let future upgrades proceed
        resolve(db);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Database is open in another tab. Close other Yelo tabs and retry.'));
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

function runTransaction(db, storeNames, mode, work) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeNames, mode);
    work(t);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Save was cancelled and nothing was changed.'));
  });
}

// Save (create or update) one record. Returns the saved record.
export async function saveRecord(store, data, action) {
  const db = await openDB();
  const now = new Date().toISOString();
  const isNew = !data.id;
  const record = {
    ...data,
    createdAt: data.createdAt || now,
    id: data.id || crypto.randomUUID(),
    updatedAt: now,
    deleted: data.deleted ?? false,
    syncStatus: 'pending',
  };

  await runTransaction(db, [store, 'sync_queue', 'audit_log'], 'readwrite', (t) => {
    t.objectStore(store).put(record);
    t.objectStore('sync_queue').put({ id: crypto.randomUUID(), store, recordId: record.id, queuedAt: now });
    t.objectStore('audit_log').put({
      id: crypto.randomUUID(),
      at: now,
      store,
      recordId: record.id,
      action: action || (isNew ? 'create' : 'update'),
    });
  });
  return record;
}

// Archive instead of delete: the record stays recoverable.
export function archiveRecord(store, record) {
  return saveRecord(store, { ...record, deleted: true, deletedAt: new Date().toISOString() }, 'archive');
}

export async function getRecord(store, id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const r = db.transaction(store).objectStore(store).get(id);
    r.onsuccess = () => resolve(r.result && !r.result.deleted ? r.result : null);
    r.onerror = () => reject(r.error);
  });
}

export async function getAll(store) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const r = db.transaction(store).objectStore(store).getAll();
    r.onsuccess = () => resolve(r.result.filter((rec) => !rec.deleted));
    r.onerror = () => reject(r.error);
  });
}

export async function countPending() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const r = db.transaction('sync_queue').objectStore('sync_queue').count();
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
