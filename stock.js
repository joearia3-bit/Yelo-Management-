import { saveRecord, archiveRecord, getAll } from './db.js';
import { toToea, formatKina, todayISO } from './calc.js';

const $ = (sel) => document.querySelector(sel);

// Suggestions only. Nothing is added until the owner ticks them.
const STARTER_ITEMS = [
  'Snax biscuits',
  'Coffee sachets',
  'Lollies assorted',
  'Creamed biscuits',
  'Betelnut',
  'Assorted cigarettes',
  'Assorted drinks',
];

const REASONS = { sold: 'Sold', wasted: 'Wasted / damaged', given: 'Given away', other: 'Other' };

const HINTS = {
  add: 'Adds stock that came in.',
  reduce: 'Takes stock out. You cannot take out more than is on hand.',
  count: 'Type what you counted. The app records the difference.',
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function setCheck(el, text, ok) {
  el.textContent = text;
  el.className = 'check ' + (ok ? 'ok' : 'warn');
}

function parseQty(text) {
  const s = String(text ?? '').trim();
  if (!/^\d+$/.test(s)) throw new Error('Quantity must be a whole number, like 5 or 12.');
  return Number(s);
}

function parseOptionalQty(text) {
  return String(text ?? '').trim() === '' ? null : parseQty(text);
}

function parseOptionalAmount(text) {
  return String(text ?? '').trim() === '' ? null : toToea(String(text).trim());
}

// Everything the page needs, read from the phone's storage.
async function loadState() {
  const [products, movements] = await Promise.all([getAll('products'), getAll('stock_movements')]);
  const onHand = new Map(products.map((p) => [p.id, 0]));
  for (const m of movements) {
    if (onHand.has(m.productId)) onHand.set(m.productId, onHand.get(m.productId) + m.quantity);
  }
  products.sort((a, b) => a.name.localeCompare(b.name));
  movements.sort((a, b) => (b.at || '').localeCompare(a.at || ''));
  return { products, movements, onHand };
}

const isLow = (p, onHand) => p.lowLevel != null && (onHand.get(p.id) ?? 0) <= p.lowLevel;

// ---------- Rendering ----------
function renderProductSelect({ products }) {
  const sel = $('#m-product');
  const previous = sel.value;
  sel.innerHTML = products.length
    ? products.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')
    : '<option value="">Add a product first</option>';
  if (products.some((p) => p.id === previous)) sel.value = previous;
}

function renderStockList(state) {
  const { products, onHand } = state;
  const box = $('#stock-list');
  if (!products.length) {
    box.innerHTML = '<p class="note">No products yet. Add some below.</p>';
    return;
  }
  box.innerHTML = products.map((p) => {
    const qty = onHand.get(p.id) ?? 0;
    const details = [
      p.category,
      p.sellPrice != null ? `Sells ${formatKina(p.sellPrice)}` : '',
      p.lowLevel != null ? `Warn at ${p.lowLevel}` : '',
    ].filter(Boolean).join(' · ') || 'No details yet';
    return `
      <div class="row">
        <div><strong>${esc(p.name)}</strong><span>${esc(details)}</span></div>
        <div class="row-amt">
          <strong>${qty} on hand</strong>
          ${isLow(p, onHand) ? '<span class="check warn" style="margin:0">Low stock</span>' : ''}
          <div><button class="tab" data-remove="${esc(p.id)}" style="flex:none;min-height:36px;padding:0 10px">Remove</button></div>
        </div>
      </div>`;
  }).join('');
}

function renderMoves({ products, movements }) {
  const names = new Map(products.map((p) => [p.id, p.name]));
  const box = $('#move-list');
  if (!movements.length) {
    box.innerHTML = '<p class="note">No changes yet.</p>';
    return;
  }
  box.innerHTML = movements.slice(0, 15).map((m) => {
    const name = names.get(m.productId) || 'Removed product';
    const what = m.type === 'count' ? 'Count set'
      : m.type === 'add' ? 'Added'
      : `Reduced (${REASONS[m.reason] || 'Other'})`;
    const sign = m.quantity > 0 ? `+${m.quantity}` : `${m.quantity}`;
    return `
      <div class="row">
        <div><strong>${esc(name)}</strong><span>${esc(what)}${m.note ? ' · ' + esc(m.note) : ''}</span></div>
        <div class="row-amt"><strong>${sign}</strong><span>${esc(m.date)}</span></div>
      </div>`;
  }).join('');
}

function renderStarters({ products }) {
  const existing = new Set(products.map((p) => p.name.trim().toLowerCase()));
  const missing = STARTER_ITEMS.filter((n) => !existing.has(n.toLowerCase()));
  const box = $('#starter-box');
  if (!missing.length) {
    box.innerHTML = '<p class="note">Your starter list is all added.</p>';
    return;
  }
  box.innerHTML = '<p class="note">Tick the items you sell, then tap Add ticked items.</p>'
    + missing.map((n) => `
      <label style="display:flex;align-items:center;gap:10px;min-height:44px;font-size:17px">
        <input type="checkbox" value="${esc(n)}" style="width:22px;height:22px"> ${esc(n)}
      </label>`).join('')
    + '<button class="btn" id="starter-add" type="button">Add ticked items</button>'
    + '<p id="starter-msg" class="check"></p>';
}

function renderAlerts(state) {
  const { products } = state;
  const low = products.filter((p) => isLow(p, state.onHand));
  $('#home-stock-alerts').textContent = String(low.length);
  $('#home-stock-note').textContent = !products.length ? 'No products added yet.'
    : low.length ? low.map((p) => p.name).join(', ')
    : 'Nothing is low right now.';
}

// ---------- Public: called from app.js ----------
export async function refreshStock() {
  const state = await loadState();
  renderProductSelect(state);
  renderStockList(state);
  renderMoves(state);
  renderStarters(state);
  renderAlerts(state);
}

export async function refreshStockAlerts() {
  renderAlerts(await loadState());
}

// ---------- Actions ----------
function syncFormFields() {
  const action = $('#m-action').value;
  $('#m-reason-wrap').hidden = action !== 'reduce';
  $('#m-qty').placeholder = action === 'count' ? 'What you counted' : 'How many';
  $('#m-status').textContent = HINTS[action];
}

async function onMove(e) {
  e.preventDefault();
  const msg = $('#m-msg');
  try {
    const productId = $('#m-product').value;
    if (!productId) throw new Error('Add a product first.');

    const { products, onHand } = await loadState();
    const product = products.find((p) => p.id === productId);
    if (!product) throw new Error('That product is no longer in your list. Choose another.');

    const current = onHand.get(productId) ?? 0;
    const action = $('#m-action').value;
    const note = $('#m-note').value.trim();
    let type;
    let quantity;
    let reason = null;

    if (action === 'count') {
      const counted = parseQty($('#m-qty').value);
      quantity = counted - current;
      if (quantity === 0) throw new Error(`${product.name} is already at ${current}. Nothing to change.`);
      type = 'count';
    } else {
      const amount = parseQty($('#m-qty').value);
      if (amount === 0) throw new Error('Quantity must be more than zero.');
      if (action === 'add') {
        type = 'add';
        quantity = amount;
      } else {
        if (amount > current) {
          throw new Error(`Only ${current} ${product.name} on hand. To correct the number, use "Set exact count".`);
        }
        type = 'reduce';
        quantity = -amount;
        reason = $('#m-reason').value;
      }
    }

    await saveRecord('stock_movements', {
      productId, type, quantity, reason, note,
      date: todayISO(),
      at: new Date().toISOString(),
    });

    $('#m-qty').value = '';
    $('#m-note').value = '';
    setCheck(msg, `Saved. ${product.name} is now at ${current + quantity} on hand.`, true);
    await refreshStock();
  } catch (err) {
    setCheck(msg, err.message, false);
  }
}

async function onProductAdd(e) {
  e.preventDefault();
  const msg = $('#p-msg');
  try {
    const name = $('#p-name').value.trim();
    if (!name) throw new Error('Enter a product name.');

    const { products } = await loadState();
    if (products.some((p) => p.name.trim().toLowerCase() === name.toLowerCase())) {
      throw new Error(`"${name}" is already in your list.`);
    }

    await saveRecord('products', {
      name,
      category: $('#p-cat').value.trim(),
      sellPrice: parseOptionalAmount($('#p-price').value),
      cost: parseOptionalAmount($('#p-cost').value),
      lowLevel: parseOptionalQty($('#p-low').value),
    });

    e.target.reset();
    setCheck(msg, `Added ${name}.`, true);
    await refreshStock();
  } catch (err) {
    setCheck(msg, err.message, false);
  }
}

async function onStarterAdd() {
  const ticked = [...document.querySelectorAll('#starter-box input[type="checkbox"]:checked')]
    .map((c) => c.value);
  if (!ticked.length) {
    setCheck($('#starter-msg'), 'Tick at least one item first.', false);
    return;
  }
  for (const name of ticked) {
    await saveRecord('products', { name, category: '', sellPrice: null, cost: null, lowLevel: null });
  }
  await refreshStock();
  setCheck($('#p-msg'), `Added ${ticked.length} item(s) from the starter list.`, true);
}

async function onListClick(e) {
  const btn = e.target.closest('[data-remove]');
  if (!btn) return;
  const { products } = await loadState();
  const product = products.find((p) => p.id === btn.dataset.remove);
  if (!product) return;
  if (!confirm(`Remove ${product.name} from your list? Its past changes stay in Recent changes.`)) return;
  await archiveRecord('products', product);
  await refreshStock();
}

export function initStock() {
  $('#m-action').addEventListener('change', syncFormFields);
  $('#move-form').addEventListener('submit', onMove);
  $('#product-form').addEventListener('submit', onProductAdd);
  $('#starter-box').addEventListener('click', (e) => {
    if (e.target.id === 'starter-add') onStarterAdd();
  });
  $('#stock-list').addEventListener('click', onListClick);
  syncFormFields();
  refreshStock();
}
