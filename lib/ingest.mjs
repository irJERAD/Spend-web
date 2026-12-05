// Turns BankSync transaction rows into the purchase rows the app rates.
// Rules are ported from the dashboard's build scripts so old and new data agree.

const EXCLUDE = ['Transfer', 'Loan Payments', 'Income', 'Government And Non Profit Tax'];
const SKIP_GROUPS = new Set(['Groceries', 'Big-box stores', 'Fees & interest']);

export function normMerchant(t) {
  let m = t.merchantName || t.description || '';
  m = m.replace(/^(ACH Transaction - |TST\*|SP |DD \*|SQ \*|PP\*|PAYPAL \*)/i, '');
  m = m.replace(/[#\d]{3,}.*$/, '').trim();
  m = m.toLowerCase().replace(/(^|[^a-z0-9'])([a-z])/g, (_, a, b) => a + b.toUpperCase()).replace(/'S/g, "'s");
  m = m.slice(0, 26).trim();
  if (m.startsWith('Apple')) m = 'Apple (App Store / iCloud)';
  if (m.startsWith('San Diego Gas')) m = 'San Diego Gas & Electric';
  if (m.startsWith('Ashley Manley')) m = 'Ashley Manley (Venmo)';
  return m || 'Unknown';
}

export function groupOf(c = '') {
  if (c.startsWith('Food And Drink Groceries')) return ['Groceries', 'Flexible'];
  if (c.startsWith('Food And Drink')) return ['Dining out', 'Discretionary'];
  if (c.endsWith('Superstores')) return ['Big-box stores', 'Flexible'];
  if (c.includes('Tobacco')) return ['Vape & tobacco', 'Discretionary'];
  if (c.startsWith('General Merchandise')) return ['Shopping', 'Discretionary'];
  if (c.startsWith('Entertainment')) return ['Entertainment', 'Discretionary'];
  if (c.startsWith('Travel')) return ['Travel', 'Discretionary'];
  if (c.startsWith('Rent And Utilities') || c.includes('Insurance') || c.startsWith('Government')) return ['Bills & utilities', 'Essential'];
  if (c.startsWith('Medical')) return ['Health', 'Essential'];
  if (c.startsWith('Transportation') || c.includes('Automotive')) return ['Transport', 'Essential'];
  if (c.startsWith('Home Improvement')) return ['Home & hardware', 'Flexible'];
  if (c.includes('Education')) return ['Education', 'Flexible'];
  if (c.startsWith('Personal Care')) return ['Personal care', 'Flexible'];
  if (c.startsWith('Bank Fees')) return ['Fees & interest', 'Discretionary'];
  if (c.includes('Consulting') || c.includes('Accounting')) return ['Professional services', 'Flexible'];
  if (c.startsWith('General Services')) return ['Services & shipping', 'Flexible'];
  return ['Other', 'Flexible'];
}

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const amountBand = (a) => (a <= 25 ? 'Under $25' : a <= 100 ? '$25 to $100' : a <= 300 ? '$100 to $300' : 'Over $300');
export const domBand = (d) => (d <= 10 ? 'Days 1-10' : d <= 20 ? 'Days 11-20' : 'Days 21-31');
export const sameDayBand = (n) => (n >= 3 ? '3+ buys that day' : n === 2 ? '2 buys that day' : 'Only buy that day');

// Is this transaction a purchase the app should ask about?
export function isRateable(t) {
  if (!(t.amount < 0)) return false;
  const cat = t.category || '';
  if (EXCLUDE.some((x) => cat.startsWith(x))) return false;
  const [g, kind] = groupOf(cat);
  return kind !== 'Essential' && !SKIP_GROUPS.has(g);
}

const monthOf = (d) => d.slice(0, 7);

// Merchant history, used for first-time, recurring/occasional/one-off and the impulse flag.
// stats = { first, items: { [id]: [date, amount] } }
export function updateMerchantStats(stats, row) {
  const s = stats || { first: row.date, items: {} };
  s.items[row.id] = [row.date, row.amount];
  s.first = Object.values(s.items).reduce((m, [d]) => (d < m ? d : m), row.date);
  return s;
}

export function removeFromStats(stats, id) {
  if (stats && stats.items[id]) delete stats.items[id];
  return stats;
}

export function aggregate(s) {
  const vals = Object.values(s.items), months = {};
  let total = 0;
  for (const [d, a] of vals) { total += a; months[monthOf(d)] = (months[monthOf(d)] || 0) + 1; }
  return { n: vals.length, total, months };
}

export function patternOf(s) {
  const mo = Object.keys(aggregate(s).months).length;
  return mo >= 4 ? 'Recurring' : mo >= 2 ? 'Occasional' : 'One-off';
}

export function isFlagged(row, s) {
  if (row.kind !== 'Discretionary' || row.group === 'Fees & interest') return 0;
  const pattern = patternOf(s), { n, total } = aggregate(s), tick = total / n;
  if (pattern === 'One-off' && total >= 40) return 1;
  if (n >= 4 && tick <= 25 && ['Dining out', 'Shopping', 'Entertainment', 'Vape & tobacco'].includes(row.group)) return 1;
  if (pattern !== 'Recurring' && total >= 40 && ['Shopping', 'Entertainment', 'Dining out', 'Travel'].includes(row.group)) return 1;
  return 0;
}

// Build the purchase row (without history-derived fields) from a BankSync transaction.
export function toRow(t) {
  const date = (t.authorizedDate || t.date || '').slice(0, 10);
  const [group, kind] = groupOf(t.category || '');
  const d = new Date(date + 'T12:00:00Z');
  const ch = String(t.type || '').toLowerCase();
  return {
    id: t.id,
    date,
    merchant: normMerchant(t),
    group, kind,
    amount: Math.round(-t.amount * 100) / 100,
    account: t.accountName || t.bank || '',
    channel: ch === 'in store' ? 'In store' : ch === 'online' ? 'Online' : 'Other / unknown',
    dow: DOW[d.getUTCDay()],
    dom_band: domBand(d.getUTCDate()),
    amount_band: amountBand(-t.amount),
    pending: !!t.pending,
    pendingId: t.pendingTransactionId || null,
  };
}
