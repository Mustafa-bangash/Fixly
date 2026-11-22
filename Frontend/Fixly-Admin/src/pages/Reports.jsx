import React, { useState } from 'react'
import { useAdmin } from '../context/AdminContext'
import { D, ag, sum, pkr } from '../data/mockAdminData'
import BackArrow from '../components/common/BackArrow'
import Icon from '../components/common/Icon'
import { LineChart, DonutChart, StackedBarChart } from '../components/charts/Charts'

export default function Reports() {
  const { showToast } = useAdmin()
  const [range, setRange] = useState('Last 6 months')
  const [area, setArea] = useState('All areas')

  const n = range === 'Last 3 months' ? 3 : 6
  const rq = sum(ag(area, 'req', n))
  const dn = sum(ag(area, 'done', n))
  const cl = sum(ag(area, 'canc', n))
  const zb = sum(ag(area, 'zb', n))
  const pay = sum(ag(area, 'pay', n)) * 1000
  const pc = sum(ag(area, 'pc', n))
  const ow = sum(ag(area, 'owed', n)) * 1000
  const cf = sum(ag(area, 'conf', n)) * 1000
  const period = `${D.m.slice(-n)[0]}–Nov 2026`
  const avgBids = '3.3'
  const mm = Math.round(pc * 0.65)

  const lineSeries = [
    { n: 'Repair requests', c: 3, v: ag(area, 'req', n) },
    { n: 'Completed', c: 1, v: ag(area, 'done', n) },
    { n: 'Cancelled', c: 2, v: ag(area, 'canc', n) }
  ]

  const paymentDonutItems = [
    { n: 'Confirmed by both sides', v: Math.max(dn - pc, 0), c: 1 },
    { n: 'Amounts differ', v: mm, c: 2 },
    { n: 'Missing confirmation', v: Math.max(pc - mm, 0), c: 3 }
  ]

  const handleExportCSV = () => {
    const rows = [
      ['Metric', `Value (${range}, ${area})`],
      ['Repair requests', rq],
      ['Completed jobs', dn],
      ['Cancelled jobs', cl],
      ['Zero-bid requests', zb],
      ['Average bids per request', avgBids],
      ['Service payments recorded', pkr(pay)],
      ['Payment confirmation issues', pc],
      ['Commission owed to Fixly', pkr(ow)],
      ['Commission confirmed', pkr(cf)],
      ['Commission outstanding', pkr(ow - cf)]
    ]

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      rows.map((e) => e.map((x) => `"${x}"`).join(',')).join('\n')
    const encodedUri = encodeURI(csvContent)
    const link = document.createElement('a')
    link.setAttribute('href', encodedUri)
    link.setAttribute('download', `fixly-report-${range}-${area}.csv`)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    showToast('Report CSV exported successfully')
  }

  return (
    <div>
      <BackArrow />

      {/* Heading */}
      <div className="text-[13.5px] font-medium text-[var(--mut)] mb-1">
        Admin / Reports & Analytics
      </div>
      <h1 className="text-[26px] font-bold tracking-tight text-[var(--head)] mb-1">
        Reports & Analytics
      </h1>
      <p className="text-[15px] text-[var(--mut)] mb-6">
        Platform performance analytics, transaction summaries, and audit reports.
      </p>

      {/* Filters & Export */}
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <select
          value={range}
          onChange={(e) => setRange(e.target.value)}
          aria-label="Date range"
          className="h-10 rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 text-[14px] text-[var(--tx)] focus:border-[var(--pri)] focus:outline-hidden"
        >
          <option value="Last 3 months">Last 3 months</option>
          <option value="Last 6 months">Last 6 months</option>
        </select>

        <select
          value={area}
          onChange={(e) => setArea(e.target.value)}
          aria-label="Service area"
          className="h-10 rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 text-[14px] text-[var(--tx)] focus:border-[var(--pri)] focus:outline-hidden"
        >
          <option value="All areas">All areas</option>
          <option value="Islamabad">Islamabad</option>
          <option value="Rawalpindi">Rawalpindi</option>
        </select>

        <button
          type="button"
          onClick={handleExportCSV}
          className="inline-flex items-center gap-2 rounded-lg bg-[var(--pri)] px-4 py-2 text-[14px] font-semibold text-white hover:opacity-90 transition-opacity cursor-pointer"
        >
          <span>Export CSV</span>
        </button>
      </div>

      {/* Marketplace Activity Section */}
      <h2 className="text-[18px] font-bold text-[var(--head)] mb-3">
        Marketplace activity · {period} · {area}
      </h2>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5">
          <div className="flex items-center gap-2.5 text-[13.5px] text-[var(--mut)]">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--t2)] text-[var(--c3)]">
              <Icon name="brief" size={16} />
            </span>
            Repair requests
          </div>
          <div className="mt-2 text-[26px] font-bold text-[var(--head)]">{rq}</div>
        </div>

        <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5">
          <div className="flex items-center gap-2.5 text-[13.5px] text-[var(--mut)]">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--t1)] text-[var(--c1)]">
              <Icon name="check" size={16} />
            </span>
            Completed jobs
          </div>
          <div className="mt-2 text-[26px] font-bold text-[var(--head)]">{dn}</div>
        </div>

        <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5">
          <div className="flex items-center gap-2.5 text-[13.5px] text-[var(--mut)]">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--t4)] text-[var(--er)]">
              <Icon name="x" size={16} />
            </span>
            Cancelled jobs
          </div>
          <div className="mt-2 text-[26px] font-bold text-[var(--head)]">{cl}</div>
        </div>

        <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5">
          <div className="flex items-center gap-2.5 text-[13.5px] text-[var(--mut)]">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--t3)] text-[var(--c2)]">
              <Icon name="alert" size={16} />
            </span>
            Zero-bid requests
          </div>
          <div className="mt-2 text-[26px] font-bold text-[var(--head)]">{zb}</div>
          <p className="mt-1 text-[12px] text-[var(--mut)]">Avg bids/request: {avgBids}</p>
        </div>
      </div>

      {/* SVG Line Chart for Reports */}
      <div className="mb-6 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5">
        <div className="mb-4 flex items-baseline justify-between">
          <h3 className="text-[16px] font-bold text-[var(--head)]">
            Requests, completed and cancelled jobs
          </h3>
          <span className="text-[13px] text-[var(--mut)]">Per month ({area})</span>
        </div>
        <LineChart
          series={lineSeries}
          months={D.m.slice(-n)}
          ariaLabel="Requests, completed and cancelled jobs"
        />
      </div>

      {/* Service Payments Section with SVG Donut */}
      <h2 className="text-[18px] font-bold text-[var(--head)] mb-2">
        Service payments · direct customer-to-provider ledger
      </h2>
      <div className="mb-4 flex items-start gap-3 rounded-xl border border-[var(--line)] bg-[var(--selb)] p-3.5 text-[14px] text-[var(--tx)]">
        <span className="mt-0.5 text-[var(--pri)]">
          <Icon name="info" size={18} />
        </span>
        <span>
          These payments are direct settlements between customer and provider. Fixly does not hold
          escrow or transfer service payments. The figures monitor confirmation status accuracy.
        </span>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 mb-6">
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 lg:col-span-7">
          <h3 className="text-[16px] font-bold text-[var(--head)] mb-1">
            Payment confirmation status
          </h3>
          <p className="text-[13px] text-[var(--mut)] mb-4">Completed jobs in period</p>
          <DonutChart items={paymentDonutItems} label="Service payment confirmation status" />
        </div>

        <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-6 lg:col-span-5 flex flex-col justify-center">
          <span className="text-[13.5px] font-medium text-[var(--mut)]">
            Total service payments recorded
          </span>
          <div className="mt-1 text-[32px] font-bold text-[var(--head)]">{pkr(pay)}</div>
          <p className="mt-1 text-[13px] text-[var(--mut)]">Paid directly to providers</p>
          <div className="mt-6 pt-4 border-t border-[var(--line)] text-[13.5px] text-[var(--wn)] font-medium">
            {pc} cases require administrative follow-up
          </div>
        </div>
      </div>

      {/* Commission Breakdown with Stacked Bar Chart */}
      <h2 className="text-[18px] font-bold text-[var(--head)] mb-3">
        Fixly platform commission
      </h2>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 mb-6">
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 lg:col-span-8">
          <div className="mb-4 flex items-baseline justify-between">
            <h3 className="text-[16px] font-bold text-[var(--head)]">Commission by month</h3>
            <span className="text-[13px] text-[var(--mut)]">PKR thousands</span>
          </div>
          <StackedBarChart
            confirmed={ag(area, 'conf', n)}
            outstanding={ag(area, 'owed', n).map((o, i) => o - ag(area, 'conf', n)[i])}
            months={D.m.slice(-n)}
          />
        </div>

        <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-6 lg:col-span-4 flex flex-col justify-between">
          <div>
            <h3 className="text-[16px] font-bold text-[var(--head)] mb-4">Commission summary</h3>
            <div className="space-y-4">
              <div className="flex justify-between items-center pb-2 border-b border-[var(--line)]">
                <span className="text-[14px] text-[var(--mut)]">Total Owed:</span>
                <b className="text-[16px] font-bold text-[var(--head)]">{pkr(ow)}</b>
              </div>
              <div className="flex justify-between items-center pb-2 border-b border-[var(--line)]">
                <span className="text-[14px] text-[var(--mut)]">Confirmed:</span>
                <b className="text-[16px] font-bold text-[var(--ok)]">{pkr(cf)}</b>
              </div>
              <div className="flex justify-between items-center pb-2 border-b border-[var(--line)]">
                <span className="text-[14px] text-[var(--mut)]">Outstanding:</span>
                <b className="text-[16px] font-bold text-[var(--er)]">{pkr(ow - cf)}</b>
              </div>
            </div>
          </div>
          <div className="mt-4 pt-3 text-[12.5px] text-[var(--mut)] border-t border-[var(--line)]">
            Commission rates and fee schedules applied for {area}.
          </div>
        </div>
      </div>
    </div>
  )
}
