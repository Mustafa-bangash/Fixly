import React, { useState } from 'react'

export function LineChart({ series, months, ariaLabel = 'Line chart by month' }) {
  const [tooltip, setTooltip] = useState(null)

  const mo = series[0]?.v?.length || 0
  const lb = months.slice(-mo)
  const allVals = series.flatMap((s) => s.v)
  const maxVal = Math.max(...allVals, 10)
  const mx = Math.ceil(maxVal / 80) * 80 || 80

  const w = 680
  const h = 250
  const L = 48
  const B = 32
  const T = 14
  const R = 16

  const x = (i) => L + (i * (w - L - R)) / Math.max(mo - 1, 1)
  const y = (v) => T + (h - T - B) * (1 - v / mx)

  // Grid lines
  const gridSteps = [0, 1, 2, 3, 4]

  // Area path for primary series (series[0])
  const areaPoints = series[0]?.v.map((v, i) => `${x(i)},${y(v)}`).join(' L ')
  const areaPath = `M${areaPoints} L${x(mo - 1)},${h - B} L${x(0)},${h - B}Z`

  return (
    <div className="relative w-full">
      {tooltip && (
        <div
          className="pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-full rounded-md bg-[var(--head)] px-2.5 py-1 text-[12px] font-medium text-[var(--bg)] shadow-md transition-all"
          style={{ left: `${tooltip.x}px`, top: `${tooltip.y - 8}px` }}
        >
          {tooltip.text}
        </div>
      )}

      <svg
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label={ariaLabel}
        className="w-full h-auto overflow-visible select-none"
      >
        {/* Y Grid lines and labels */}
        {gridSteps.map((k) => {
          const val = (mx * k) / 4
          const yPos = T + (h - T - B) * (1 - val / mx)
          return (
            <g key={k}>
              <line
                x1={L}
                x2={w - R}
                y1={yPos}
                y2={yPos}
                stroke="var(--line)"
                strokeDasharray="2 2"
                strokeWidth="1"
              />
              <text
                x={L - 8}
                y={yPos + 4}
                textAnchor="end"
                className="fill-[var(--mut)] text-[12px]"
              >
                {Math.round(val)}
              </text>
            </g>
          )
        })}

        {/* X Axis month labels */}
        {lb.map((m, i) => (
          <text
            key={i}
            x={x(i)}
            y={h - 9}
            textAnchor="middle"
            className="fill-[var(--mut)] text-[12px] font-medium"
          >
            {m}
          </text>
        ))}

        {/* Shaded Area */}
        <path d={areaPath} fill={`var(--c${series[0]?.c || 3})`} opacity="0.12" />

        {/* Polylines and Data Points */}
        {series.map((s, sIdx) => {
          const pts = s.v.map((v, i) => `${x(i)},${y(v)}`).join(' ')
          return (
            <g key={sIdx}>
              <polyline
                fill="none"
                stroke={`var(--c${s.c})`}
                strokeWidth="2.5"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={pts}
              />
              {s.v.map((v, i) => {
                const cx = x(i)
                const cy = y(v)
                return (
                  <circle
                    key={i}
                    cx={cx}
                    cy={cy}
                    r="5"
                    className="cursor-pointer transition-all hover:scale-125"
                    fill="var(--card)"
                    stroke={`var(--c${s.c})`}
                    strokeWidth="2.5"
                    onMouseEnter={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect()
                      const parent = e.currentTarget.closest('svg').getBoundingClientRect()
                      setTooltip({
                        text: `${s.n} (${lb[i]}): ${v.toLocaleString()}`,
                        x: (cx / w) * parent.width,
                        y: (cy / h) * parent.height
                      })
                    }}
                    onMouseLeave={() => setTooltip(null)}
                  />
                )
              })}
            </g>
          )
        })}
      </svg>

      {/* Legend */}
      <div className="mt-3 flex flex-wrap items-center justify-center gap-4 text-[13px] text-[var(--mut)]">
        {series.map((s, idx) => (
          <span key={idx} className="flex items-center gap-2">
            <span
              className="inline-block h-3 w-3 rounded-xs"
              style={{ backgroundColor: `var(--c${s.c})` }}
            />
            <span>{s.n}</span>
          </span>
        ))}
      </div>
    </div>
  )
}

export function StackedBarChart({ confirmed, outstanding, months }) {
  const [tooltip, setTooltip] = useState(null)

  const mo = confirmed.length
  const lb = months.slice(-mo)
  const totals = confirmed.map((c, i) => c + outstanding[i])
  const maxTotal = Math.max(...totals, 10)
  const mx = Math.ceil(maxTotal / 40) * 40 || 40

  const w = 680
  const h = 250
  const L = 56
  const B = 32
  const T = 14
  const R = 16

  const bw = (w - L - R) / mo

  return (
    <div className="relative w-full">
      {tooltip && (
        <div
          className="pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-full rounded-md bg-[var(--head)] px-2.5 py-1 text-[12px] font-medium text-[var(--bg)] shadow-md transition-all"
          style={{ left: `${tooltip.x}px`, top: `${tooltip.y - 8}px` }}
        >
          {tooltip.text}
        </div>
      )}

      <svg
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label="Commission confirmed and outstanding by month"
        className="w-full h-auto overflow-visible select-none"
      >
        {/* Y Grid lines */}
        {[0, 1, 2, 3, 4].map((k) => {
          const val = (mx * k) / 4
          const yPos = T + (h - T - B) * (1 - val / mx)
          return (
            <g key={k}>
              <line
                x1={L}
                x2={w - R}
                y1={yPos}
                y2={yPos}
                stroke="var(--line)"
                strokeDasharray="2 2"
                strokeWidth="1"
              />
              <text
                x={L - 8}
                y={yPos + 4}
                textAnchor="end"
                className="fill-[var(--mut)] text-[12px]"
              >
                {Math.round(val)}k
              </text>
            </g>
          )
        })}

        {/* Stacked bars */}
        {lb.map((m, i) => {
          const x = L + i * bw + bw * 0.22
          const ww = bw * 0.56
          const hc = (h - T - B) * (confirmed[i] / mx)
          const ho = (h - T - B) * (outstanding[i] / mx)

          return (
            <g key={i}>
              {/* Confirmed portion (bottom) */}
              <rect
                x={x}
                y={h - B - hc}
                width={ww}
                height={hc}
                fill="var(--c1)"
                className="cursor-pointer hover:opacity-90"
                onMouseEnter={(e) => {
                  const parent = e.currentTarget.closest('svg').getBoundingClientRect()
                  setTooltip({
                    text: `${m} Confirmed: PKR ${(confirmed[i] * 1000).toLocaleString()}`,
                    x: ((x + ww / 2) / w) * parent.width,
                    y: ((h - B - hc / 2) / h) * parent.height
                  })
                }}
                onMouseLeave={() => setTooltip(null)}
              />
              {/* Outstanding portion (top) */}
              <rect
                x={x}
                y={h - B - hc - ho}
                width={ww}
                height={ho}
                rx="3"
                fill="var(--c2)"
                className="cursor-pointer hover:opacity-90"
                onMouseEnter={(e) => {
                  const parent = e.currentTarget.closest('svg').getBoundingClientRect()
                  setTooltip({
                    text: `${m} Outstanding: PKR ${(outstanding[i] * 1000).toLocaleString()}`,
                    x: ((x + ww / 2) / w) * parent.width,
                    y: ((h - B - hc - ho) / h) * parent.height
                  })
                }}
                onMouseLeave={() => setTooltip(null)}
              />
              {/* Month label */}
              <text
                x={x + ww / 2}
                y={h - 9}
                textAnchor="middle"
                className="fill-[var(--mut)] text-[12px] font-medium"
              >
                {m}
              </text>
            </g>
          )
        })}
      </svg>

      <div className="mt-3 flex items-center justify-center gap-4 text-[13px] text-[var(--mut)]">
        <span className="flex items-center gap-2">
          <span className="inline-block h-3 w-3 rounded-xs bg-[var(--c1)]" />
          <span>Confirmed (Paid)</span>
        </span>
        <span className="flex items-center gap-2">
          <span className="inline-block h-3 w-3 rounded-xs bg-[var(--c2)]" />
          <span>Outstanding (Owed)</span>
        </span>
      </div>
    </div>
  )
}

export function DonutChart({ items, label = 'Distribution snapshot' }) {
  const [tooltip, setTooltip] = useState(null)

  const total = items.reduce((acc, curr) => acc + curr.v, 0)
  if (!total) return <div className="text-center text-[13px] text-[var(--mut)]">No data</div>

  const r = 52
  const C = 2 * Math.PI * r
  let accumulated = 0

  return (
    <div className="relative flex flex-col sm:flex-row items-center gap-6">
      {tooltip && (
        <div
          className="pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-full rounded-md bg-[var(--head)] px-2.5 py-1 text-[12px] font-medium text-[var(--bg)] shadow-md transition-all"
          style={{ left: `${tooltip.x}px`, top: `${tooltip.y - 8}px` }}
        >
          {tooltip.text}
        </div>
      )}

      {/* Circular SVG Donut */}
      <svg
        viewBox="0 0 140 140"
        role="img"
        aria-label={label}
        className="w-36 h-36 shrink-0 overflow-visible"
      >
        {items.map((item, idx) => {
          const dash = (C * item.v) / total
          const dashoffset = -accumulated
          accumulated += dash

          return (
            <circle
              key={idx}
              r={r}
              cx="70"
              cy="70"
              fill="none"
              strokeWidth="18"
              stroke={`var(--c${item.c})`}
              strokeDasharray={`${dash} ${C - dash}`}
              strokeDashoffset={dashoffset}
              transform="rotate(-90 70 70)"
              className="cursor-pointer transition-all hover:opacity-90"
              onMouseEnter={(e) => {
                const parent = e.currentTarget.closest('svg').getBoundingClientRect()
                setTooltip({
                  text: `${item.n}: ${item.v.toLocaleString()} (${Math.round((item.v / total) * 100)}%)`,
                  x: parent.width / 2,
                  y: parent.height / 2 - 20
                })
              }}
              onMouseLeave={() => setTooltip(null)}
            />
          )
        })}

        <text
          x="70"
          y="72"
          textAnchor="middle"
          className="fill-[var(--head)] text-[22px] font-bold"
        >
          {total.toLocaleString()}
        </text>
        <text
          x="70"
          y="88"
          textAnchor="middle"
          className="fill-[var(--mut)] text-[12px] font-medium"
        >
          total
        </text>
      </svg>

      {/* Legend list */}
      <div className="space-y-2.5 text-[13.5px]">
        {items.map((item, idx) => {
          const pct = Math.round((item.v / total) * 100)
          return (
            <div key={idx} className="flex items-center gap-2.5 text-[var(--tx)]">
              <span
                className="h-3 w-3 shrink-0 rounded-xs"
                style={{ backgroundColor: `var(--c${item.c})` }}
              />
              <span className="text-[var(--mut)]">{item.n}:</span>
              <b className="font-semibold text-[var(--head)]">{item.v.toLocaleString()}</b>
              <span className="text-[12px] text-[var(--mut)]">({pct}%)</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
