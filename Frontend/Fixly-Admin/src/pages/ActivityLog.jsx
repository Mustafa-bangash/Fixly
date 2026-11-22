import React, { useState, useMemo } from 'react'
import { useAdmin } from '../context/AdminContext'
import BackArrow from '../components/common/BackArrow'

export default function ActivityLog() {
  const { logs } = useAdmin()
  const [search, setSearch] = useState('')
  const [moduleFilter, setModuleFilter] = useState('')

  const modules = useMemo(() => {
    return [...new Set(logs.map((l) => l.m))]
  }, [logs])

  const filteredLogs = useMemo(() => {
    return logs.filter((l) => {
      const matchModule = !moduleFilter || l.m === moduleFilter
      const matchSearch =
        !search ||
        Object.values(l).join(' ').toLowerCase().includes(search.toLowerCase())
      return matchModule && matchSearch
    })
  }, [logs, search, moduleFilter])

  return (
    <div>
      <BackArrow />

      {/* Heading */}
      <div className="text-[13.5px] font-medium text-[var(--mut)] mb-1">
        Admin / Admin Activity Log
      </div>
      <h1 className="text-[26px] font-bold tracking-tight text-[var(--head)] mb-1">
        Admin Activity Log
      </h1>
      <p className="text-[15px] text-[var(--mut)] mb-6">
        Immutable audit trail of all staff and system operations. Records cannot be edited or deleted.
      </p>

      {/* Filter Tools */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-sm">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search actions, records, reasons…"
            aria-label="Search log"
            className="h-10 w-full rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 text-[14.5px] text-[var(--tx)] placeholder:text-[var(--mut)] focus:border-[var(--pri)] focus:outline-hidden"
          />
        </div>

        <select
          value={moduleFilter}
          onChange={(e) => setModuleFilter(e.target.value)}
          aria-label="Filter by module"
          className="h-10 rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 text-[14px] text-[var(--tx)] focus:border-[var(--pri)] focus:outline-hidden"
        >
          <option value="">All modules</option>
          {modules.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </div>

      {/* Audit Log Table */}
      <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--card)] shadow-xs">
        <table className="w-full border-collapse text-left text-[14px]">
          <thead>
            <tr className="border-b border-[var(--line)] bg-[var(--bg2)] text-[13px] font-semibold text-[var(--mut)]">
              <th className="h-11 px-4 whitespace-nowrap">Date/Time</th>
              <th className="h-11 px-4 whitespace-nowrap">Admin</th>
              <th className="h-11 px-4 whitespace-nowrap">Action</th>
              <th className="h-11 px-4 whitespace-nowrap">Module</th>
              <th className="h-11 px-4 whitespace-nowrap">Record</th>
              <th className="h-11 px-4 whitespace-nowrap">Reason</th>
              <th className="h-11 px-4 whitespace-nowrap">Result</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--line)]">
            {filteredLogs.length > 0 ? (
              filteredLogs.map((log, idx) => (
                <tr key={idx} className="hover:bg-[var(--bg2)]/50 transition-colors">
                  <td className="h-13 px-4 font-mono text-[13px] text-[var(--mut)] whitespace-nowrap">
                    {log.t}
                  </td>
                  <td className="h-13 px-4 font-medium text-[var(--head)] whitespace-nowrap">
                    Admin
                  </td>
                  <td className="h-13 px-4 font-semibold text-[var(--tx)] whitespace-nowrap">
                    {log.a}
                  </td>
                  <td className="h-13 px-4 text-[var(--mut)] whitespace-nowrap">{log.m}</td>
                  <td className="h-13 px-4 font-mono text-[13px] font-medium text-[var(--pri)] whitespace-nowrap">
                    {log.rec}
                  </td>
                  <td className="h-13 px-4 text-[var(--tx)] min-w-[200px]">{log.why}</td>
                  <td className="h-13 px-4 text-[var(--ok)] font-medium whitespace-nowrap">
                    {log.res}
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={7} className="h-28 text-center text-[14px] text-[var(--mut)]">
                  No log entries match your search.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
