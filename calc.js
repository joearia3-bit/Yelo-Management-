// Pure calculation functions. No browser APIs, so they can be tested outside the app.
// Money is stored as whole toea (1 kina = 100 toea) to avoid decimal rounding errors.

export function toToea(kinaText) {
  const s = String(kinaText ?? '').trim();
  if (s === '') return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) {
    throw new Error(`"${s}" is not a valid amount. Use numbers like 120 or 120.50 (no commas).`);
  }
  return Math.round(Number(s) * 100);
}

export function formatKina(toea) {
  const sign = toea < 0 ? '-' : '';
  const abs = Math.abs(toea);
  const kina = Math.floor(abs / 100).toLocaleString('en-US');
  return `${sign}K${kina}.${String(abs % 100).padStart(2, '0')}`;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDate(s) {
  if (!DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// Today's date on the phone's clock, as YYYY-MM-DD (local time, not UTC).
export function todayISO(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// Which summary bucket a date belongs to. Weeks start on Monday.
export function periodKey(dateStr, period) {
  if (period === 'day') return dateStr;
  if (period === 'month') return dateStr.slice(0, 7);
  if (period === 'year') return dateStr.slice(0, 4);
  if (period === 'week') {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    const offset = (dt.getUTCDay() + 6) % 7; // Monday = 0, Sunday = 6
    dt.setUTCDate(dt.getUTCDate() - offset);
    return dt.toISOString().slice(0, 10);
  }
  throw new Error('Unknown period: ' + period);
}

// Returns an error message, or null if the sale is valid.
export function validateSale({ totalToea, cashToea, mobileToea, creditToea }) {
  const values = [totalToea, cashToea, mobileToea, creditToea];
  if (values.some((v) => !Number.isInteger(v) || v < 0)) {
    return 'Amounts cannot be negative.';
  }
  const paid = cashToea + mobileToea + creditToea;
  if (paid !== totalToea) {
    return `Cash, mobile and credit add up to ${formatKina(paid)}, but the total is ${formatKina(totalToea)}. They must match.`;
  }
  return null;
}

// Groups sales by period. Deleted (archived) records are ignored.
export function summarizeSales(sales, period) {
  const groups = new Map();
  for (const s of sales) {
    if (s.deleted) continue;
    const key = periodKey(s.date, period);
    const g = groups.get(key) || { key, days: 0, totalToea: 0, cashToea: 0, mobileToea: 0, creditToea: 0 };
    g.days += 1;
    g.totalToea += s.totalToea;
    g.cashToea += s.cashToea;
    g.mobileToea += s.mobileToea;
    g.creditToea += s.creditToea;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.key.localeCompare(a.key));
}
