import React from 'react'
import { useNavigate } from 'react-router-dom'
import { useAdmin } from '../context/AdminContext'
import { D, ag, sum, pkr } from '../data/mockAdminData'
import BackArrow from '../components/common/BackArrow'
import Badge from '../components/common/Badge'
import Icon from '../components/common/Icon'
import { LineChart, DonutChart, StackedBarChart } from '../components/charts/Charts'

export default function Dashboard() {
  const { tables } = useAdmin()
  const navigate = useNavigate()

  const pendingVerifs = tables.verif.rows.filter((r) => r[4] === 'Pending').length
  const openCases = tables.cases.rows.filter((r) => r[6] === 'Open').length
  const rq = ag('All areas', 'req')
  const dn = ag('All areas', 'done')
  const ow = ag('All areas', 'owed')
  const cf = ag('All areas', 'conf')
  const canc = ag('All areas', 'canc')
  const dl = (((dn[5] - dn[4]) / dn[4]) * 100).toFixed(1)
  const outstandingCommission = sum(ow) - sum(cf)

  // Primary Platform KPIs
  const KPIS = [
    {
      title: 'Total customers',
      val: '2,418',
      sub: 'All areas',
      icon: 'users',
      theme: 't2',
      route: '/customers'
    },
    {
      title: 'Total providers',
      val: '312',
      sub: '31 pending approval',
      icon: 'tool',
      theme: 't1',
      route: '/providers'
    },
    {
      title: 'Active repair requests',
      val: '87',
      sub: 'Open for bidding',
      icon: 'brief',
      theme: 't2',
      route: '/bookings'
    },
    {
      title: 'Ongoing jobs',
      val: '63',
      sub: '22 assigned · 41 in progress',
      icon: 'play',
      theme: 't1',
      route: '/bookings'
    },
    {
      title: 'Completed jobs',
      val: sum(dn).toLocaleString(),
      sub: `Nov: ${dn[5]} (▲ ${dl}% vs Oct)`,
      icon: 'check',
      theme: 't1',
      route: '/bookings'
    },
    {
      title: 'Pending verifications',
      val: pendingVerifs,
      sub: 'Documents, skills, final approval',
      icon: 'clock',
      theme: 't3',
      route: '/verification'
    },
    {
      title: 'Open complaints',
      val: openCases,
      sub: 'Includes 1 safety report',
      icon: 'alert',
      theme: 't4',
      route: '/disputes'
    },
    {
      title: 'Outstanding commission',
      val: pkr(outstandingCommission * 1000),
      sub: 'Owed to Fixly, Jun–Nov',
      icon: 'wallet',
      theme: 't5',
      route: '/commissions'
    }
  ]

  // Priority attention items
  const ATTENTION_ITEMS = [
    {
      title: 'Safety complaint: Hina Raza and Zafar Plumbing',
      module: 'Complaints',
      priority: 'High',
      status: 'Open',
      route: '/disputes'
    },
    {
      title: 'Identity documents waiting: Noman Cooling',
      module: 'Provider verification',
      priority: 'Medium',
      status: 'Pending',
      route: '/verification'
    },
    {
      title: 'Delayed job J-5003 (Plumbing, G-11)',
      module: 'Bookings & jobs',
      priority: 'Medium',
      status: 'Delayed',
      route: '/bookings'
    },
    {
      title: 'Zero-bid request J-5004 (AC Repair, I-8)',
      module: 'Bidding',
      priority: 'Medium',
      status: 'Zero bids',
      route: '/bidding'
    },
    {
      title: 'Customer and provider amounts differ on J-5001',
      module: 'Service payments',
      priority: 'Medium',
      status: 'Mismatch',
      route: '/payments'
    },
    {
      title: 'Commission discrepancy: Zafar Plumbing',
      module: 'Provider commissions',
      priority: 'Low',
      status: 'Partially paid',
      route: '/commissions'
    }
  ]

  // Chart datasets
  const lineSeries = [
    { n: 'Repair requests', c: 3, v: rq },
    { n: 'Completed jobs', c: 1, v: dn },
    { n: 'Cancelled jobs', c: 2, v: canc }
  ]

  const donutItems = [
    { n: 'Open for bidding', v: 87, c: 3 },
    { n: 'Provider assigned', v: 22, c: 5 },
    { n: 'In progress', v: 41, c: 2 }
  ]

  const maxSupply = 74
  const supplies = [
    { name: 'Electrical', val: 74 },
    { name: 'Plumbing', val: 66 },
    { name: 'AC Repair', val: 48 },
    { name: 'Carpentry', val: 31 },
    { name: 'Painting', val: 27 }
  ]

  return (
    <div>
      <BackArrow />

      {/* Heading */}
      <div className="text-[13.5px] font-medium text-[var(--mut)] mb-1">Admin / Dashboard</div>
      <h1 className="text-[26px] font-bold tracking-tight text-[var(--head)] mb-1">Dashboard</h1>
      <p className="text-[15px] text-[var(--mut)] mb-6">
        Marketplace overview, June to November 2026. Start with the items that need attention.
      </p>

      {/* 8 KPI Cards Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        {KPIS.map((kpi, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => navigate(kpi.route)}
            className="flex flex-col gap-2 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 text-left transition-all hover:border-[var(--pri)] hover:shadow-md cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  kpi.theme === 't1'
                    ? 'bg-[var(--t1)] text-[var(--c1)]'
                    : kpi.theme === 't2'
                    ? 'bg-[var(--t2)] text-[var(--c3)]'
                    : kpi.theme === 't3'
                    ? 'bg-[var(--t3)] text-[var(--c2)]'
                    : kpi.theme === 't4'
                    ? 'bg-[var(--t4)] text-[var(--er)]'
                    : 'bg-[var(--t5)] text-[var(--c5)]'
                }`}
              >
                <Icon name={kpi.icon} size={20} />
              </span>
              <span className="text-[13.5px] font-medium text-[var(--mut)] truncate">
                {kpi.title}
              </span>
            </div>
            <div className="text-[28px] font-bold tracking-tight text-[var(--head)]">
              {kpi.val}
            </div>
            <div className="text-[12.5px] text-[var(--mut)] truncate">{kpi.sub}</div>
          </button>
        ))}
      </div>

      {/* Requires Attention Section */}
      <div className="mb-6 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 shadow-xs">
        <div className="mb-4 flex items-baseline justify-between">
          <h3 className="text-[17px] font-bold text-[var(--head)]">Requires attention</h3>
          <span className="text-[13px] text-[var(--mut)]">{ATTENTION_ITEMS.length} items</span>
        </div>

        <div className="space-y-2">
          {ATTENTION_ITEMS.map((item, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => navigate(item.route)}
              className="flex w-full items-center justify-between gap-4 rounded-xl border border-[var(--line)] bg-[var(--bg2)]/50 p-3.5 text-left transition-colors hover:bg-[var(--bg)] cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className={`h-9 w-1 rounded-full ${
                    item.priority === 'High'
                      ? 'bg-[var(--er)]'
                      : item.priority === 'Medium'
                      ? 'bg-[var(--cnt)]'
                      : 'bg-[var(--line)]'
                  }`}
                />
                <div className="truncate">
                  <p className="text-[14.5px] font-semibold text-[var(--head)] truncate">
                    {item.title}
                  </p>
                  <p className="text-[12.5px] text-[var(--mut)]">{item.module}</p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${
                    item.priority === 'High'
                      ? 'bg-[var(--erb)] text-[var(--er)]'
                      : 'bg-[var(--wnb)] text-[var(--wn)]'
                  }`}
                >
                  {item.priority}
                </span>
                <Badge value={item.status} />
                <span className="text-[var(--mut)] ml-1">
                  <Icon name="chev" size={16} />
                </span>
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Visual Charts Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 mb-6">
        {/* SVG Line Chart: Repair requests and jobs by month */}
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 shadow-xs lg:col-span-8">
          <div className="mb-4 flex items-baseline justify-between">
            <div>
              <h3 className="text-[16px] font-bold text-[var(--head)]">
                Repair requests and jobs by month
              </h3>
              <p className="text-[13px] text-[var(--mut)]">Number of requests</p>
            </div>
            <span className="text-[12px] text-[var(--mut)]">Jun – Nov 2026</span>
          </div>

          <LineChart series={lineSeries} months={D.m} />
        </div>

        {/* SVG Donut Chart: Open requests and jobs snapshot */}
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 shadow-xs lg:col-span-4 flex flex-col justify-between">
          <div>
            <div className="mb-4 flex items-baseline justify-between">
              <h3 className="text-[16px] font-bold text-[var(--head)]">Open requests and jobs now</h3>
              <span className="text-[13px] text-[var(--mut)]">Current snapshot</span>
            </div>

            <div className="py-2">
              <DonutChart items={donutItems} label="Open requests and jobs by status" />
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-[var(--line)] text-center text-[13px] text-[var(--mut)]">
            Active jobs in workflow: <b className="text-[var(--head)]">150</b>
          </div>
        </div>

        {/* SVG Stacked Bar Chart: Provider commission by month */}
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 shadow-xs lg:col-span-8">
          <div className="mb-4 flex items-baseline justify-between">
            <div>
              <h3 className="text-[16px] font-bold text-[var(--head)]">
                Provider commission by month
              </h3>
              <p className="text-[13px] text-[var(--mut)]">PKR thousands, owed to Fixly</p>
            </div>
            <span className="text-[12px] text-[var(--mut)]">Jun – Nov 2026</span>
          </div>

          <StackedBarChart
            confirmed={cf}
            outstanding={ow.map((o, i) => o - cf[i])}
            months={D.m}
          />
        </div>

        {/* Provider Supply by Category: Horizontal Progress Bars */}
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 shadow-xs lg:col-span-4">
          <h3 className="text-[16px] font-bold text-[var(--head)] mb-1">
            Provider supply by category
          </h3>
          <p className="text-[13px] text-[var(--mut)] mb-4">Registrations</p>

          <div className="space-y-3.5">
            {supplies.map((s, idx) => (
              <div key={idx} className="space-y-1">
                <div className="flex justify-between text-[13.5px]">
                  <span className="font-medium text-[var(--tx)]">{s.name}</span>
                  <span className="font-bold text-[var(--head)]">{s.val}</span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-[var(--nb)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--pri)] transition-all duration-300"
                    style={{ width: `${(s.val / maxSupply) * 100}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
          <p className="mt-5 text-[12px] text-[var(--mut)]">
            A provider can register for more than one category.
          </p>
        </div>
      </div>
    </div>
  )
}
