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
  add: 'Adds stock that came in. The purchase details are optional.',
  reduce: 'Takes stock out. You cannot take out more than is on hand. Stock comes out of the oldest purchase first.',
  count: 'Type what you counted. The app records the difference.',
};

const esc = (s) => String(s ?? '').replace(/[&<>\"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' })[c]);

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
  const [products, movements, purchases] = await Promise.all([
    getAll('products'), getAll('stock_movements'), getAll('purchases'),
  ]);
  const onHand = new Map(products.map((p) => [p.id, 0]));
  for (const m of movements) {
    if (onHand.has(m.productId)) onHand.set(m.productId, onHand.get(m.productId) + m.quantity);
  }
  products.sort((a, b) => a.name.localeCompare(b.name));
  movements.sort((a, b) => (b.at || '').localeCompare(a.at || ''));
  // Oldest first. Stock is taken from this order.
  purchases.sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.at || '').localeCompare(b.at || ''));
  const purchasesById = new Map(purchases.map((p) => [p.id, p]));
  return { products, movements, purchases, purchasesById, onHand };
}

// Unit cost including supplier charges, in toea. null when no unit cost was entered.
function effectiveUnitCost(p) {
  if (p.unitCost == null) return null;
  return p.unitCost + Math.round((p.supplierCharges || 0) / p.quantity);
}

// How much of each purchase has already been taken out.
function usedFromPurchases(movements) {
  const used = new Map();
  for (const m of movements) {
    for (const a of m.allocations || []) {
      if (a.purchaseId) used.set(a.purchaseId, (used.get(a.purchaseId) || 0) + a.quantity);
    }
  }
  return used;
}

// Stock on hand that has no purchase record (entered before purchases were recorded,
// or counted in). It is treated as the oldest stock.
function openingQty(productId, state) {
  const used = usedFromPurchases(state.movements);
  let inPurchases = 0;
  for (const p of state.purchases) {
    if (p.productId === productId) inPurchases += p.quantity - (used.get(p.id) || 0);
  }
  return Math.max(0, (state.onHand.get(productId) ?? 0) - inPurchases);
}

// Work out which stock a reduction comes from, oldest first.
function allocateOldestFirst(productId, amount, state) {
  let left = amount;
  const allocations = [];
  const opening = openingQty(productId, state);
  if (opening > 0 && left > 0) {
    const take = Math.min(opening, left);
    allocations.push({ purchaseId: null, quantity: take, unitCost: null });
    left -= take;
  }
  const used = usedFromPurchases(state.movements);
  for (const p of state.purchases) {
    if (left <= 0) break;
    if (p.productId !== productId) continue;
    const remaining = p.quantity - (used.get(p.id) || 0);
    if (remaining <= 0) continue;
    const take = Math.min(remaining, left);
    allocations.push({ purchaseId: p.id, quantity: take, unitCost: effectiveUnitCost(p) });
    left -= take;
  }
  if (left > 0) throw new Error('Not enough stock to take out. Check the stock list.');
  return allocations;
}

// Profit on a sold entry: (selling price - unit cost) for each unit taken out.
// Null when no selling price was typed in. missingCost is true if any unit has no cost.
// Unit cost used for one allocation. Sales saved before cost snapshots have no unitCost,
// so they use the purchase's current cost until the cost is changed.
function unitOfAllocation(a, purchasesById) {
  if (a.unitCost !== undefined) return a.unitCost;
  const lot = a.purchaseId ? purchasesById.get(a.purchaseId) : null;
  return lot ? effectiveUnitCost(lot) : null;
}

function profitOf(m, purchasesById) {
  if (m.type !== 'reduce' || m.reason !== 'sold' || m.sellPrice == null) return null;
  let total = 0;
  for (const a of m.allocations || []) {
    const unit = unitOfAllocation(a, purchasesById);
    if (unit == null) return { missingCost: true, amount: null };
    total += (m.sellPrice - unit) * a.quantity;
  }
  return { missingCost: false, amount: total };
}

// Total profit over a list of sales, using a function that gives the unit cost of each allocation.
function sumProfit(moves, unitOf) {
  let total = 0;
  let counted = 0;
  let missing = 0;
  for (const m of moves) {
    let t = 0;
    let ok = true;
    for (const a of m.allocations || []) {
      const u = unitOf(a);
      if (u == null) { ok = false; break; }
      t += (m.sellPrice - u) * a.quantity;
    }
    if (ok) { total += t; counted++; } else { missing++; }
  }
  return { total, counted, missing };
}

function purchaseUsed(purchaseId, movements) {
  let used = 0;
  for (const m of movements) {
    for (const a of m.allocations || []) {
      if (a.purchaseId === purchaseId) used += a.quantity;
    }
  }
  return used;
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

function purchaseDetail(p) {
  const parts = [];
  if (p.supplier) parts.push(`From ${p.supplier}`);
  if (p.unitCost != null) parts.push(`unit cost ${formatKina(p.unitCost)}`);
  if (p.supplierCharges != null) parts.push(`charges ${formatKina(p.supplierCharges)}`);
  const unit = effectiveUnitCost(p);
  if (unit != null) parts.push(`cost per unit ${formatKina(unit)}`);
  if (p.sellPrice != null && unit != null) parts.push(`profit per unit ${formatKina(p.sellPrice - unit)}`);
  return parts.join(' · ');
}

function saleDetail(m, purchasesById) {
  const sold = `Sold at ${formatKina(m.sellPrice)} each`;
  const profit = profitOf(m, purchasesById);
  if (!profit) return sold;
  return profit.missingCost
    ? `${sold} · profit: cost not entered`
    : `${sold} · profit ${formatKina(profit.amount)}`;
}

function renderMoves({ products, movements, purchases }) {
  const names = new Map(products.map((p) => [p.id, p.name]));
  const purchasesById = new Map(purchases.map((p) => [p.id, p]));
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
    let detail = '';
    if (m.type === 'add' && purchasesById.has(m.purchaseId)) detail = purchaseDetail(purchasesById.get(m.purchaseId));
    if (m.type === 'reduce' && m.reason === 'sold' && m.sellPrice != null) detail = saleDetail(m, purchasesById);
    return `
      <div class="row">
        <div><strong>${esc(name)}</strong><span>${esc(what)}${m.note ? ' · ' + esc(m.note) : ''}${detail ? '<br>' + esc(detail) : ''}</span></div>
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

function renderPurchases({ products, purchases }) {
  const names = new Map(products.map((p) => [p.id, p.name]));
  const box = $('#purchase-list');
  if (!purchases.length) {
    box.innerHTML = '<p class="note">No purchases recorded yet.</p>';
    return;
  }
  box.innerHTML = [...purchases].reverse().slice(0, 15).map((p) => `
      <div class="row">
        <div><strong>${esc(names.get(p.productId) || 'Removed product')}</strong><span>${esc(p.date)}<br>${esc(purchaseDetail(p) || 'No details yet')}</span></div>
        <div class="row-amt">
          <strong>${p.quantity} bought</strong>
          <div><button class="tab" data-edit-purchase="${esc(p.id)}" style="flex:none;min-height:36px;padding:0 10px">Edit</button></div>
        </div>
      </div>`).join('');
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
  renderPurchases(state);
  renderStarters(state);
  renderAlerts(state);
}

export async function refreshStockAlerts() {
  renderAlerts(await loadState());
}

// ---------- Actions ----------
const PURCHASE_FIELDS = ['#pu-date', '#pu-supplier', '#pu-cost', '#pu-charges', '#pu-price'];

function syncFormFields() {
  const action = $('#m-action').value;
  $('#m-reason-wrap').hidden = action !== 'reduce';
  $('#m-sellprice-wrap').hidden = !(action === 'reduce' && $('#m-reason').value === 'sold');
  $('#pu-wrap').hidden = action !== 'add';
  $('#m-qty').placeholder = action === 'count' ? 'What you counted' : 'How many';
  $('#m-status').textContent = HINTS[action];
}

async function onMove(e) {
  e.preventDefault();
  const msg = $('#m-msg');
  try {
    const productId = $('#m-product').value;
    if (!productId) throw new Error('Add a product first.');

    const state = await loadState();
    const { products, onHand } = state;
    const product = products.find((p) => p.id === productId);
    if (!product) throw new Error('That product is no longer in your list. Choose another.');

    const current = onHand.get(productId) ?? 0;
    const action = $('#m-action').value;
    const movement = {
      productId,
      note: $('#m-note').value.trim(),
      date: todayISO(),
      at: new Date().toISOString(),
      reason: null,
    };

    if (action === 'count') {
      const counted = parseQty($('#m-qty').value);
      const quantity = counted - current;
      if (quantity === 0) throw new Error(`${product.name} is already at ${current}. Nothing to change.`);
      movement.type = 'count';
      movement.quantity = quantity;
      if (quantity < 0) movement.allocations = allocateOldestFirst(productId, -quantity, state);
    } else {
      const amount = parseQty($('#m-qty').value);
      if (amount === 0) throw new Error('Quantity must be more than zero.');

      if (action === 'add') {
        const purchaseId = crypto.randomUUID();
        await saveRecord('purchases', {
          id: purchaseId,
          productId,
          quantity: amount,
          date: $('#pu-date').value || movement.date,
          supplier: $('#pu-supplier').value.trim(),
          unitCost: parseOptionalAmount($('#pu-cost').value),
          supplierCharges: parseOptionalAmount($('#pu-charges').value),
          sellPrice: parseOptionalAmount($('#pu-price').value),
          at: movement.at,
        });
        movement.type = 'add';
        movement.quantity = amount;
        movement.purchaseId = purchaseId;
      } else {
        if (amount > current) {
          throw new Error(`Only ${current} ${product.name} on hand. To correct the number, use "Set exact count".`);
        }
        movement.type = 'reduce';
        movement.quantity = -amount;
        movement.reason = $('#m-reason').value;
        movement.allocations = allocateOldestFirst(productId, amount, state);
        if (movement.reason === 'sold') movement.sellPrice = parseOptionalAmount($('#m-sellprice').value);
      }
    }

    await saveRecord('stock_movements', movement);

    $('#m-qty').value = '';
    $('#m-note').value = '';
    $('#m-sellprice').value = '';
    for (const sel of PURCHASE_FIELDS) $(sel).value = '';
    setCheck(msg, `Saved. ${product.name} is now at ${current + movement.quantity} on hand.`, true);
    await refreshStock();
  } catch (err) {
    setCheck(msg, err.message, false);
  }
}

// ---------- Editing a purchase ----------
let editingId = null;
let pendingPlan = null;

const kinaText = (toea) => (toea == null ? '' : (toea / 100).toFixed(2));
const kinaOrNone = (toea) => (toea == null ? 'not entered' : formatKina(toea));

function closeEdit() {
  editingId = null;
  pendingPlan = null;
  $('#pe-wrap').hidden = true;
  $('#pe-summary').innerHTML = '';
  $('#pe-confirm').hidden = true;
  $('#pe-msg').textContent = '';
}

function openEdit(id, state) {
  const p = state.purchases.find((x) => x.id === id);
  if (!p) return;
  const product = state.products.find((x) => x.id === p.productId);
  editingId = id;
  pendingPlan = null;
  $('#pe-title').textContent = `Edit purchase of ${product ? product.name : 'a removed product'}`;
  $('#pe-qty').value = String(p.quantity);
  $('#pe-date').value = p.date || '';
  $('#pe-supplier').value = p.supplier || '';
  $('#pe-cost').value = kinaText(p.unitCost);
  $('#pe-charges').value = kinaText(p.supplierCharges);
  $('#pe-price').value = kinaText(p.sellPrice);
  $('#pe-summary').innerHTML = '';
  $('#pe-confirm').hidden = true;
  $('#pe-wrap').hidden = false;
  setCheck($('#pe-msg'), '', true);
  $('#pe-wrap').scrollIntoView({ block: 'start' });
}

// Works out every change before anything is saved, and shows it as a summary.
async function onReview() {
  const msg = $('#pe-msg');
  try {
    const state = await loadState();
    const p = state.purchasesById.get(editingId);
    if (!p) throw new Error('That purchase is no longer there. Close this edit and try again.');
    const product = state.products.find((x) => x.id === p.productId);
    const name = product ? product.name : 'this product';

    const newQty = parseQty($('#pe-qty').value);
    if (newQty === 0) throw new Error('Quantity must be more than zero.');
    const used = purchaseUsed(p.id, state.movements);
    if (newQty < used) {
      throw new Error(`${used} of this purchase have already been sold or used, so the quantity cannot go below ${used}.`);
    }

    const next = {
      ...p,
      quantity: newQty,
      date: $('#pe-date').value || p.date,
      supplier: $('#pe-supplier').value.trim(),
      unitCost: parseOptionalAmount($('#pe-cost').value),
      supplierCharges: parseOptionalAmount($('#pe-charges').value),
      sellPrice: parseOptionalAmount($('#pe-price').value),
    };

    const qtyChanged = newQty !== p.quantity;
    const oldUnit = effectiveUnitCost(p);
    const newUnit = effectiveUnitCost(next);
    const costChanged = oldUnit !== newUnit || p.unitCost !== next.unitCost || (p.supplierCharges ?? null) !== (next.supplierCharges ?? null);
    const otherChanged = p.date !== next.date || (p.supplier || '') !== next.supplier || (p.sellPrice ?? null) !== (next.sellPrice ?? null);
    if (!qtyChanged && !costChanged && !otherChanged) throw new Error('Nothing has changed.');

    const addMove = state.movements.find((m) => m.type === 'add' && m.purchaseId === p.id);
    if (qtyChanged && !addMove) throw new Error('This purchase has no stock-in record, so its quantity cannot be changed.');

    const oldUnitOf = (a) => unitOfAllocation(a, state.purchasesById);
    const newUnitOf = (a) => (a.purchaseId === p.id ? newUnit : oldUnitOf(a));
    const reduceMoves = state.movements.filter((m) => m.type === 'reduce'
      && (m.allocations || []).some((a) => a.purchaseId === p.id));
    const soldWithPrice = reduceMoves.filter((m) => m.reason === 'sold' && m.sellPrice != null);
    const before = sumProfit(soldWithPrice, oldUnitOf);
    const after = sumProfit(soldWithPrice, newUnitOf);

    const onHandBefore = state.onHand.get(p.productId) ?? 0;
    const onHandAfter = onHandBefore + (newQty - p.quantity);

    const lines = [`<strong>${esc(name)}</strong>`];
    if (qtyChanged) lines.push(`Quantity bought: ${p.quantity} → ${newQty}`);
    lines.push(`Stock on hand: ${onHandBefore} → ${onHandAfter}`);
    if (costChanged) {
      lines.push(`Unit cost: ${kinaOrNone(p.unitCost)} → ${kinaOrNone(next.unitCost)}`);
      lines.push(`Cost per unit (with supplier charges): ${kinaOrNone(oldUnit)} → ${kinaOrNone(newUnit)}`);
    }
    if ((p.sellPrice ?? null) !== (next.sellPrice ?? null)) {
      lines.push(`Selling price per unit on this buy: ${kinaOrNone(p.sellPrice)} → ${kinaOrNone(next.sellPrice)}`);
    }
    if ((p.supplier || '') !== next.supplier) {
      lines.push(`Supplier: ${p.supplier || 'not entered'} → ${next.supplier || 'not entered'}`);
    }
    if (p.date !== next.date) {
      lines.push(`Date bought: ${p.date} → ${next.date}`);
      lines.push('A different date can change which stock is sold first.');
    }
    if (soldWithPrice.length) {
      lines.push(`Past sales that used this buy: ${soldWithPrice.length}`);
      lines.push(`Their profit now: ${formatKina(before.total)} (${before.counted} counted)`);
      lines.push(`Their profit if you apply the change: ${formatKina(after.total)} (${after.counted} counted)`);
      if (after.missing) lines.push(`${after.missing} past sale(s) still show "cost not entered".`);
    } else {
      lines.push('No past sales with a selling price use this buy.');
    }
    lines.push('<em>"Apply to past sales" updates those sales. "Only future sales" keeps their old cost.</em>');
    $('#pe-summary').innerHTML = lines.join('<br>');
    $('#pe-confirm').hidden = false;

    pendingPlan = {
      p, next, newQty, qtyChanged, addMove, newUnit, oldUnit,
      reduceMoves, oldUnitOf, productName: name,
    };
    setCheck(msg, 'Check the summary, then choose Apply or Only future sales. Nothing is saved yet.', true);
  } catch (err) {
    pendingPlan = null;
    $('#pe-confirm').hidden = true;
    setCheck(msg, err.message, false);
  }
}

// mode: 'apply' changes past sales to the new cost. 'future' keeps their old cost.
async function onConfirm(mode) {
  const msg = $('#pe-msg');
  if (!pendingPlan) return;
  const plan = pendingPlan;
  try {
    // 1. Past sales from this buy. Each sale first gets its old cost saved, so 'future' keeps it.
    for (const m of plan.reduceMoves) {
      const allocations = m.allocations.map((a) => {
        if (a.purchaseId === plan.p.id) {
          if (mode === 'apply') return { ...a, unitCost: plan.newUnit };
          return a.unitCost === undefined ? { ...a, unitCost: plan.oldUnit } : a;
        }
        return a.unitCost === undefined ? { ...a, unitCost: plan.oldUnitOf(a) } : a;
      });
      await saveRecord('stock_movements', { ...m, allocations });
    }
    // 2. The purchase itself.
    await saveRecord('purchases', plan.next);
    // 3. Quantity changes also change the stock-in record, so stock on hand moves by the same amount.
    if (plan.qtyChanged) {
      await saveRecord('stock_movements', { ...plan.addMove, quantity: plan.newQty });
    }
    const name = plan.productName;
    closeEdit();
    await refreshStock();
    setCheck($('#p-msg'), `Saved the changes to ${name}.`, true);
  } catch (err) {
    setCheck(msg, 'Could not save: ' + err.message, false);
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
  $('#m-reason').addEventListener('change', syncFormFields);
  $('#move-form').addEventListener('submit', onMove);
  $('#product-form').addEventListener('submit', onProductAdd);
  $('#starter-box').addEventListener('click', (e) => {
    if (e.target.id === 'starter-add') onStarterAdd();
  });
  $('#stock-list').addEventListener('click', onListClick);
  $('#purchase-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-edit-purchase]');
    if (btn) openEdit(btn.dataset.editPurchase, await loadState());
  });
  $('#pe-review').addEventListener('click', onReview);
  const staleIfChanged = () => {
    if (!pendingPlan) return;
    pendingPlan = null;
    $('#pe-summary').innerHTML = '';
    $('#pe-confirm').hidden = true;
    setCheck($('#pe-msg'), 'You changed a box. Tap Review changes again before saving.', false);
  };
  $('#pe-wrap').addEventListener('input', staleIfChanged);
  $('#pe-wrap').addEventListener('change', staleIfChanged);
  $('#pe-cancel-edit').addEventListener('click', closeEdit);
  $('#pe-apply').addEventListener('click', () => onConfirm('apply'));
  $('#pe-future').addEventListener('click', () => onConfirm('future'));
  $('#pe-cancel').addEventListener('click', () => {
    pendingPlan = null;
    $('#pe-summary').innerHTML = '';
    $('#pe-confirm').hidden = true;
    setCheck($('#pe-msg'), 'Cancelled. Nothing was saved.', true);
  });
  syncFormFields();
  refreshStock();
}
