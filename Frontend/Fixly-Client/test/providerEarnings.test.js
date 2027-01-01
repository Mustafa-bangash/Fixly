import test from 'node:test';
import assert from 'node:assert/strict';
import { formatPKR } from '../src/utils/paymentMoney.js';

test('PKR preserves exact decimal strings including zero and large amounts', () => {
  assert.equal(formatPKR('0.00'), 'PKR 0.00');
  assert.equal(formatPKR('1234.56'), 'PKR 1,234.56');
  assert.equal(formatPKR('999999999999999999999.01'), 'PKR 999,999,999,999,999,999,999.01');
});

import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { money, paymentPresentation, settlementMonth, validateEarnings } from '../src/pages/provider/earningsPresentation.js';

test('transaction labels require matching payment evidence and respect open proposals', () => {
  const row = { status: 'pending', amount: '5000.00' };
  const label = (confirmations, overrides) => paymentPresentation(row, {
    payment: { managed: true, status: 'Not Paid', amount: '5000', confirmations, ...overrides },
  }).label;
  assert.equal(label(['CUSTOMER']), 'Confirmation required');
  assert.equal(label(['PROVIDER']), 'Awaiting customer confirmation');
  assert.equal(label([], { proposal: { role: 'CUSTOMER' } }), 'Review proposed amount');
  assert.equal(label([], { proposal: { role: 'PROVIDER' } }), 'Awaiting customer response');
  assert.equal(label([], { amount: '4999' }), 'Pending');
  assert.equal(paymentPresentation(row).label, 'Pending');
  assert.equal(paymentPresentation({ status: 'confirmed' }).action, 'View payment');
  assert.equal(paymentPresentation({ status: 'disputed' }).action, 'View disagreement');
  assert.equal(paymentPresentation({ status: 'historical' }).action, 'View booking');
});

test('earnings retain fractional PKR and reject missing totals', () => {
  assert.equal(money('5000.00'), 'PKR 5,000');
  assert.equal(money('5000.50'), 'PKR 5,000.50');
  assert.equal(settlementMonth('2027-01'), 'January 2027');
  const data = { summary: { total: '0.00', monthly: '0.00', pending: '0.00', month: '2027-01' },
    page: 1, pageSize: 20, total: 0, payments: [] };
  validateEarnings(data, { page: 1 });
  data.summary.total = null;
  assert.throws(() => validateEarnings(data, { page: 1 }));
});

test('earnings page renders loading, error, distinct empty states and payment links', async t => {
  const url = code => 'data:text/javascript,' + encodeURIComponent(code);
  async function compile(file, imports = {}) {
    let source = await readFile(new URL('../src/' + file, import.meta.url), 'utf8');
    for (const [name, path] of Object.entries(imports)) source = source.replace("'" + name + "'", JSON.stringify(path));
    const { code } = await transformWithOxc(source, file, { jsx: { runtime: 'automatic' } });
    return url(code.replace('"react/jsx-runtime"', JSON.stringify(import.meta.resolve('react/jsx-runtime'))));
  }
  const { default: Page } = await import(await compile('pages/provider/ProviderEarningsPage.jsx', {
    react: url('export const useState=v=>[globalThis.earningsUI.shift()??v,()=>{}],useEffect=()=>{},useRef=()=>({});'),
    'react-router-dom': url("export const Link='a';export {generatePath} from " + JSON.stringify(import.meta.resolve('react-router-dom'))),
    'react-redux': url('export const useSelector=()=>({id:1});'),
    '../../store/authSlice.js': url('export const selectCurrentUser=()=>null;'),
    '../../api/axiosInstance.js': url('export default {};'),
    '../../components/common/ProviderListControls.jsx': await compile('components/common/ProviderListControls.jsx'),
    '../../components/common/ServicePhoto.jsx': await compile('components/common/ServicePhoto.jsx'),
    '../../utils/paymentMoney.js': import.meta.resolve('../src/utils/paymentMoney.js'),
    '../../utils/routes.js': import.meta.resolve('../src/utils/routes.js'),
    './earningsPresentation.js': import.meta.resolve('../src/pages/provider/earningsPresentation.js'),
  }));
  t.after(() => { delete globalThis.earningsUI; });
  function render(data, status = 'all') {
    const filters = { status, from: '', to: '', page: 1 };
    globalThis.earningsUI = [filters, data === undefined ? null : { filters, attempt: 0, data, error: !data }];
    return renderToStaticMarkup(createElement(Page));
  }
  assert.match(render(), /Loading payments/);
  assert.match(render(null), /Unable to load earnings/);
  assert.doesNotMatch(render(null), /PKR/);
  const data = { summary: { total: '15000.00', monthly: '0.00', pending: '0.00', month: '2026-12' },
    total: 0, payments: [], pageSize: 20, details: new Map() };
  assert.match(render(data), /No payment records yet/);
  assert.match(render(data, 'pending'), /No payments match/);
  data.total = 1;
  data.payments = [{ bookingId: 'booking-1', service: 'Repair', originalAmount: '1000.00', amount: '800.00',
    status: 'confirmed', paidAt: '2026-12-01T19:00:00Z' }];
  const html = render(data);
  assert.ok(html.includes('/provider/bookings/booking-1#cash-payment'));
  assert.match(html, /Originally PKR 1,000/);
  assert.match(html, /PKR 15,000/);
  assert.doesNotMatch(html, /Payment history pages/);
});

test('payment dates use Karachi midnight and month boundaries regardless of browser timezone', async () => {
  const { formatPaymentDate } = await import('../src/utils/paymentMoney.js');
  assert.equal(formatPaymentDate('2026-11-30T18:59:59.999Z'), '30 Nov 2026');
  assert.equal(formatPaymentDate('2026-11-30T19:00:00.000Z'), '1 Dec 2026');
  assert.equal(formatPaymentDate('2026-12-31T19:00:00.000Z'), '1 Jan 2027');
  assert.equal(formatPaymentDate(null), '—');
});
