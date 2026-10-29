import { useState } from 'react';

const MOCK_EARNINGS = [
  { id: 'J-1031', title: 'AC servicing', cat: 'AC', cust: 'Ahmed K.', amount: 4200, commission: 420, net: 3780, status: 'Paid', date: '25 Oct 2026' },
  { id: 'J-1028', title: 'Bathroom pipe repair', cat: 'Plumber', cust: 'Sara M.', amount: 2800, commission: 280, net: 2520, status: 'Paid', date: '22 Oct 2026' },
  { id: 'J-1025', title: 'Electrical wiring fix', cat: 'Electrician', cust: 'Hamza R.', amount: 3500, commission: 350, net: 3150, status: 'Paid', date: '18 Oct 2026' },
  { id: 'J-1019', title: 'Door hinge repair', cat: 'Carpenter', cust: 'Fatima B.', amount: 1800, commission: 180, net: 1620, status: 'Paid', date: '14 Oct 2026' },
  { id: 'J-1042', title: 'Kitchen sink leak', cat: 'Plumber', cust: 'Sana A.', amount: 3500, commission: 350, net: 3150, status: 'Unpaid', date: '29 Oct 2026' },
];

const SEGMENTS = ['All', 'Paid', 'Unpaid'];

const SUMMARY = {
  totalEarned: 45200,
  paid: 40700,
  commission: 4520,
  unpaid: 4500,
};

export default function ProviderEarningsPage() {
  const [segment, setSegment] = useState('All');

  const filtered = MOCK_EARNINGS.filter((e) => segment === 'All' || e.status === segment);

  return (
    <div className="space-y-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-navy">Earnings &amp; Commission</h1>
        <p className="mt-1 text-muted">Track your income, commission deductions, and payment status.</p>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-line bg-white p-5 shadow-2xs">
          <p className="text-xs font-semibold text-muted uppercase tracking-wide">Total Earned</p>
          <p className="mt-2 text-2xl font-bold text-navy">PKR {SUMMARY.totalEarned.toLocaleString()}</p>
        </div>
        <div className="rounded-xl border border-line bg-white p-5 shadow-2xs">
          <p className="text-xs font-semibold text-muted uppercase tracking-wide">Paid</p>
          <p className="mt-2 text-2xl font-bold text-green-700">PKR {SUMMARY.paid.toLocaleString()}</p>
        </div>
        <div className="rounded-xl border border-line bg-white p-5 shadow-2xs">
          <p className="text-xs font-semibold text-muted uppercase tracking-wide">Commission (10%)</p>
          <p className="mt-2 text-2xl font-bold text-danger">PKR {SUMMARY.commission.toLocaleString()}</p>
        </div>
        <div className="rounded-xl border border-line bg-white p-5 shadow-2xs">
          <p className="text-xs font-semibold text-muted uppercase tracking-wide">Unpaid</p>
          <p className="mt-2 text-2xl font-bold text-yellow-600">PKR {SUMMARY.unpaid.toLocaleString()}</p>
        </div>
      </div>

      {/* Segment Filter */}
      <div className="flex items-center gap-1 rounded-xl border border-line bg-white p-1 shadow-2xs w-fit">
        {SEGMENTS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setSegment(s)}
            className={`rounded-lg px-5 py-2 text-sm font-semibold transition-colors cursor-pointer ${
              segment === s ? 'bg-navy text-white' : 'text-navy hover:bg-navy-light'
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="rounded-xl border border-line bg-white shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line bg-page">
                <th className="px-4 py-3 text-left text-xs font-semibold text-muted uppercase tracking-wide">Job</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-muted uppercase tracking-wide">Service</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-muted uppercase tracking-wide">Customer</th>
                <th className="px-4 py-3 text-right text-xs font-semibold text-muted uppercase tracking-wide">Amount</th>
                <th className="px-4 py-3 text-right text-xs font-semibold text-muted uppercase tracking-wide">Commission</th>
                <th className="px-4 py-3 text-right text-xs font-semibold text-muted uppercase tracking-wide">Net</th>
                <th className="px-4 py-3 text-center text-xs font-semibold text-muted uppercase tracking-wide">Status</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-muted uppercase tracking-wide">Date</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-sm text-muted">
                    No earnings found for the selected filter.
                  </td>
                </tr>
              ) : (
                filtered.map((row, i) => (
                  <tr
                    key={row.id}
                    className={`border-b border-line last:border-0 ${i % 2 === 0 ? 'bg-white' : 'bg-page/50'}`}
                  >
                    <td className="px-4 py-3 font-semibold text-navy whitespace-nowrap">
                      <div className="text-xs text-muted">{row.id}</div>
                      <div className="text-sm font-semibold text-navy">{row.title}</div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="rounded-full bg-brand-light px-2.5 py-0.5 text-xs font-semibold text-brand">
                        {row.cat}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-navy whitespace-nowrap">{row.cust}</td>
                    <td className="px-4 py-3 text-right font-semibold text-navy whitespace-nowrap">
                      PKR {row.amount.toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right text-danger whitespace-nowrap">
                      − PKR {row.commission.toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-green-700 whitespace-nowrap">
                      PKR {row.net.toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-center whitespace-nowrap">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          row.status === 'Paid'
                            ? 'bg-green-100 text-green-700'
                            : 'bg-yellow-100 text-yellow-700'
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-muted whitespace-nowrap">{row.date}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Note */}
      <p className="text-xs text-muted">
        💡 Commission of 10% is deducted per completed job. Net amount is transferred to your registered account after payment confirmation.
      </p>
    </div>
  );
}
