import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api/axiosInstance.js';

import { formatPKR, formatPaymentDate } from '../../utils/paymentMoney.js';

export default function ProviderEarningsPage() {
  const [filters, setFilters] = useState({ status: 'all', from: '', to: '', page: 1 });
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError('');
      try {
        const params = Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== ''));
        const { data } = await api.get('/provider/bookings/earnings', { params, signal: controller.signal });
        if (!controller.signal.aborted) setResult(data);
      } catch {
        if (!controller.signal.aborted) setError('Unable to load earnings. Please retry.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    const timer = setInterval(load, 30000);
    const foreground = () => { if (document.visibilityState === 'visible') void load(); };
    window.addEventListener('focus', foreground);
    document.addEventListener('visibilitychange', foreground);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener('focus', foreground);
      document.removeEventListener('visibilitychange', foreground);
    };
  }, [filters, attempt]);
  const change = event => setFilters(old => ({ ...old, [event.target.name]: event.target.value, page: 1 }));
  return <section className="space-y-6">
    <h1 className="text-2xl font-bold text-navy">Earnings &amp; Payments</h1>
    <p>Confirmed earnings include mutually confirmed cash settlements without payment disagreements. Monthly earnings use the settlement month in Asia/Karachi. All dates use Pakistan time (UTC+05:00).</p>
    {result && <div className="grid gap-4 sm:grid-cols-3">
      {[['Confirmed cash earnings', result.summary.total], [`This month (${result.summary.month})`, result.summary.monthly], ['Pending cash payments', result.summary.pending]].map(([label, amount]) =>
        <div key={label} className="rounded-xl border border-line bg-white p-5"><h2>{label}</h2><p className="text-xl font-bold">{formatPKR(amount)}</p></div>)}
    </div>}
    <div className="flex flex-wrap gap-4">
      <label>Status <select name="status" value={filters.status} onChange={change}>
        {['all', 'confirmed', 'pending', 'disputed', 'historical'].map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label>Service outcome from <input type="date" name="from" value={filters.from} onChange={change} /></label>
      <label>Through <input type="date" name="to" value={filters.to} onChange={change} /></label>
      <button type="button" onClick={() => setAttempt(old => old + 1)}>Refresh</button>
    </div>
    {loading && <p role="status">Loading payments…</p>}
    {error && <p role="alert">{error} <button type="button" onClick={() => setAttempt(old => old + 1)}>Retry</button></p>}
    {!loading && !error && result && <>
      <div className="overflow-x-auto rounded-xl border border-line bg-white">
        <table className="w-full text-left text-sm"><caption className="p-3 text-left">Payment history · {result.total} bookings</caption>
          <thead><tr>{['Service / booking', 'Original agreed price', 'Final agreed amount', 'Status', 'Booked', 'Service outcome', 'Completed', 'Settled'].map(label => <th className="p-3" scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{result.payments.map(row => <tr key={row.bookingId} className="border-t border-line">
            <td className="p-3"><Link className="underline" to={`/provider/bookings/${row.bookingId}`}>{row.service}<span className="block">{row.bookingId}</span></Link></td>
            <td className="p-3">{formatPKR(row.originalAmount)}</td><td className="p-3">{formatPKR(row.amount)}</td><td className="p-3">{row.status}</td>
            {[row.bookedAt, row.outcomeAt, row.completedAt, row.paidAt].map((value, index) => <td className="p-3" key={index}>{formatPaymentDate(value)}</td>)}
          </tr>)}</tbody>
        </table>
        {result.payments.length === 0 && <p className="p-6">No payments match these filters.</p>}
      </div>
      <nav aria-label="Payment history pages" className="flex gap-4">
        <button disabled={filters.page === 1} onClick={() => setFilters(old => ({ ...old, page: old.page - 1 }))}>Previous</button>
        <span>Page {filters.page}</span>
        <button disabled={filters.page * result.pageSize >= result.total} onClick={() => setFilters(old => ({ ...old, page: old.page + 1 }))}>Next</button>
      </nav>
    </>}
  </section>;
}
