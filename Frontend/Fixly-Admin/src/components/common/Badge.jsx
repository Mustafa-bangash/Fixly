import React from 'react'
import { tone } from '../../data/mockAdminData'

export default function Badge({ value }) {
  if (value === null || value === undefined || value === '–') {
    return <span className="text-[var(--mut)]">–</span>
  }

  const t = tone(value)
  const symbol = { ok: '✓', wn: '!', er: '✕', '': '•' }[t] || '•'

  let colorClasses = 'bg-[var(--nb)] text-[var(--tx)]'
  if (t === 'ok') {
    colorClasses = 'bg-[var(--okb)] text-[var(--ok)]'
  } else if (t === 'wn') {
    colorClasses = 'bg-[var(--wnb)] text-[var(--wn)]'
  } else if (t === 'er') {
    colorClasses = 'bg-[var(--erb)] text-[var(--er)]'
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12.5px] font-semibold leading-normal whitespace-nowrap ${colorClasses}`}
    >
      <i className="not-italic text-[12px] font-bold" aria-hidden="true">
        {symbol}
      </i>
      <span>{value}</span>
    </span>
  )
}
