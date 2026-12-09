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

test('earnings page renders loading, error, empty and exact payment details with booking access', async () => {
  const url = code => `data:text/javascript,${encodeURIComponent(code)}`;
  let source = await readFile(new URL('../src/pages/provider/ProviderEarningsPage.jsx', import.meta.url), 'utf8');
  source = source.replace("'react'", JSON.stringify(url('export const useState=v=>globalThis.earningsUI.shift()??[v,()=>{}];export const useEffect=()=>{};')));
  source = source.replace("'react-router-dom'", JSON.stringify(url("export const Link='a';")));
  source = source.replace("'../../api/axiosInstance.js'", JSON.stringify(url('export default {};')));
  source = source.replace("'../../utils/paymentMoney.js'", JSON.stringify(import.meta.resolve('../src/utils/paymentMoney.js')));
  const transformed = await transformWithOxc(source, 'Earnings.jsx', { jsx: { runtime: 'automatic' } });
  const { default: Page } = await import(url(transformed.code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)));
  const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === 'object' ? [node, ...nodes(node.props?.children)] : [];
  const render = (result, error, loading) => {
    globalThis.earningsUI = [[{ status: 'all', from: '', to: '', page: 1 }], [result], [error], [loading], [0]];
    return nodes(Page());
  };
  assert.ok(render(null, '', true).some(node => node.props.role === 'status'));
  assert.ok(render(null, 'Unable to load', false).some(node => node.props.role === 'alert'));
  const result = { summary: { total: '0.00', monthly: '0.00', pending: '0.00', month: '2026-12' }, total: 0, payments: [], pageSize: 20 };
  assert.ok(render(result, '', false).some(node => node.props.children === 'No payments match these filters.'));
  result.payments = [{ bookingId: 'booking-1', service: 'Repair', originalAmount: '1000.00', amount: '0.00', status: 'confirmed' }];
  assert.ok(render(result, '', false).some(node => node.type === 'a' && node.props.to === '/provider/bookings/booking-1'));
  delete globalThis.earningsUI;
});

test('payment dates use Karachi midnight and month boundaries regardless of browser timezone', async () => {
  const { formatPaymentDate } = await import('../src/utils/paymentMoney.js');
  assert.equal(formatPaymentDate('2026-11-30T18:59:59.999Z'), '30 Nov 2026');
  assert.equal(formatPaymentDate('2026-11-30T19:00:00.000Z'), '1 Dec 2026');
  assert.equal(formatPaymentDate('2026-12-31T19:00:00.000Z'), '1 Jan 2027');
  assert.equal(formatPaymentDate(null), '—');
});
