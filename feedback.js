import { saveRecord, getAll, archiveRecord } from './db.js';
import { todayISO } from './calc.js';

const $ = (sel) => document.querySelector(sel);

const TYPE_LABELS = {
  suggestion: 'New feature or change',
  problem: 'Not working',
  like: 'Something I like',
  other: 'Other',
};

// Items shown on the page, keyed by id. Read synchronously on tap so that
// the browser's share menu still counts as a tap made by the user.
let shown = new Map();

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function setCheck(el, text, ok) {
  el.textContent = text;
  el.className = 'check ' + (ok ? 'ok' : 'warn');
}

async function loadList() {
  const items = await getAll('feedback');
  return items.sort((a, b) => (b.at || '').localeCompare(a.at || ''));
}

function buildText(f) {
  return [
    'Yelo! Management: feedback',
    `Type: ${TYPE_LABELS[f.type] || 'Other'}`,
    `Date: ${f.date}`,
    f.name ? `From: ${f.name}` : null,
    '',
    f.message,
  ].filter((line) => line !== null).join('\n');
}

async function renderList() {
  const items = await loadList();
  shown = new Map(items.map((f) => [f.id, f]));
  const box = $('#fb-list');
  if (!items.length) {
    box.innerHTML = '<p class="note">Nothing saved yet.</p>';
    return;
  }
  box.innerHTML = items.map((f) => `
    <div class="row" style="flex-direction:column;align-items:stretch">
      <div>
        <strong>${esc(TYPE_LABELS[f.type] || 'Other')}</strong>
        <span>${esc(f.date)}${f.name ? ' · ' + esc(f.name) : ''}</span>
      </div>
      <p class="note" style="margin:8px 0;white-space:pre-wrap">${esc(f.message)}</p>
      <div style="display:flex;gap:8px">
        <button class="tab" data-send="${esc(f.id)}">Send to developer</button>
        <button class="tab" data-remove="${esc(f.id)}">Remove</button>
      </div>
    </div>`).join('');
}

async function onSubmit(e) {
  e.preventDefault();
  const msg = $('#fb-msg');
  try {
    const message = $('#fb-message').value.trim();
    if (message.length < 5) {
      throw new Error('Please write a few words so we understand your idea or problem.');
    }
    await saveRecord('feedback', {
      type: $('#fb-type').value,
      message,
      name: $('#fb-name').value.trim(),
      date: todayISO(),
      at: new Date().toISOString(),
    });
    e.target.reset();
    setCheck(msg, 'Saved on this phone. Tap "Send to developer" below to share it.', true);
    await renderList();
  } catch (err) {
    setCheck(msg, err.message, false);
  }
}

async function onListClick(e) {
  const sendBtn = e.target.closest('[data-send]');
  const removeBtn = e.target.closest('[data-remove]');
  const msg = $('#fb-msg');

  if (sendBtn) {
    const item = shown.get(sendBtn.dataset.send);
    if (!item) return;
    const text = buildText(item);
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Yelo! feedback', text });
        setCheck(msg, 'Shared. Thank you for your feedback.', true);
      } else {
        await navigator.clipboard.writeText(text);
        setCheck(msg, 'Copied. Paste it into a message to the developer.', true);
      }
    } catch (err) {
      // Cancelling the share menu is not an error.
      if (err.name !== 'AbortError') setCheck(msg, 'Could not share: ' + err.message, false);
    }
    return;
  }

  if (removeBtn) {
    const item = shown.get(removeBtn.dataset.remove);
    if (!item) return;
    if (!confirm('Remove this feedback from your phone?')) return;
    await archiveRecord('feedback', item);
    await renderList();
  }
}

export function refreshFeedback() {
  return renderList();
}

export function initFeedback() {
  $('#fb-form').addEventListener('submit', onSubmit);
  $('#fb-list').addEventListener('click', onListClick);
  renderList();
}
