import React, { useState, useMemo } from 'react'
import { useAdmin } from '../../context/AdminContext'
import BackArrow from './BackArrow'
import Badge from './Badge'
import Icon from './Icon'

export default function AdminTable({ moduleKey, breadcrumb, notice }) {
  const { tables, openDrawer, addRecord } = useAdmin()
  const module = tables[moduleKey]

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [sortCol, setSortCol] = useState(null)
  const [sortDir, setSortDir] = useState(1) // 1 = asc, -1 = desc
  const [page, setPage] = useState(0)
  const [addModalOpen, setAddModalOpen] = useState(false)
  const [newItemName, setNewItemName] = useState('')
  const [newReason, setNewReason] = useState('')

  if (!module) return <div>Module not found</div>

  const statusColIndex = module.st
  const allStatuses = useMemo(() => {
    return [...new Set(module.rows.map((r) => r[statusColIndex]))]
  }, [module.rows, statusColIndex])

  // Filtering & Sorting
  const filteredRows = useMemo(() => {
    let rows = module.rows.filter((r) => {
      const matchSearch =
        !search || r.join(' ').toLowerCase().includes(search.toLowerCase())
      const matchStatus = !statusFilter || r[statusColIndex] === statusFilter
      return matchSearch && matchStatus
    })

    if (sortCol !== null) {
      rows = [...rows].sort((a, b) => {
        const valA = a[sortCol]
        const valB = b[sortCol]
        return (
          String(valA).localeCompare(String(valB), undefined, { numeric: true }) * sortDir
        )
      })
    }

    return rows
  }, [module.rows, search, statusFilter, sortCol, sortDir, statusColIndex])

  // Pagination (6 items per page)
  const pageSize = 6
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize))
  const currentPage = Math.min(page, totalPages - 1)
  const paginatedRows = filteredRows.slice(
    currentPage * pageSize,
    currentPage * pageSize + pageSize
  )

  const handleSort = (colIdx) => {
    if (sortCol === colIdx) {
      setSortDir((prev) => -prev)
    } else {
      setSortCol(colIdx)
      setSortDir(1)
    }
  }

  const handleCreateRecord = (e) => {
    e.preventDefault()
    if (!newItemName.trim() || newReason.trim().length < 5) return

    const newId =
      moduleKey === 'cats'
        ? `K-${module.rows.length + 10}`
        : `A-${module.rows.length + 10}`

    const newRow =
      moduleKey === 'cats'
        ? [newId, newItemName.trim(), '–', 0, 'Active']
        : [newId, newItemName.trim(), 'Islamabad', 'Active']

    addRecord(moduleKey, newRow, newReason.trim())
    setNewItemName('')
    setNewReason('')
    setAddModalOpen(false)
  }

  return (
    <div>
      {/* Back Arrow Navigation above page heading */}
      <BackArrow />

      {/* Breadcrumb & Heading */}
      <div className="text-[13.5px] font-medium text-[var(--mut)] mb-1">
        Admin / {breadcrumb || module.t}
      </div>
      <h1 className="text-[26px] font-bold tracking-tight text-[var(--head)] mb-1">
        {module.t}
      </h1>
      <p className="text-[15px] text-[var(--mut)] mb-6">{module.d}</p>

      {/* Optional Policy Note / Rules */}
      {(notice || module.note) && (
        <div className="mb-5 flex items-start gap-3 rounded-xl border border-[var(--line)] bg-[var(--selb)] p-3.5 text-[14px] text-[var(--tx)]">
          <span className="mt-0.5 text-[var(--pri)]">
            <Icon name="info" size={18} />
          </span>
          <span className="leading-snug">{notice || module.note}</span>
        </div>
      )}

      {/* Filter Tools & Actions */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-sm">
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setPage(0)
            }}
            placeholder="Search this list…"
            aria-label={`Search ${module.t}`}
            className="h-10 w-full rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 text-[14.5px] text-[var(--tx)] placeholder:text-[var(--mut)] focus:border-[var(--pri)] focus:outline-hidden"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value)
            setPage(0)
          }}
          aria-label={`Filter ${module.t} by status`}
          className="h-10 rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 text-[14px] text-[var(--tx)] focus:border-[var(--pri)] focus:outline-hidden"
        >
          <option value="">All statuses</option>
          {allStatuses.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>

        {module.add && (
          <button
            type="button"
            onClick={() => setAddModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--pri)] px-4 py-2 text-[14px] font-semibold text-white hover:opacity-90 transition-opacity"
          >
            + Add {module.add[0].replace(' name', '')}
          </button>
        )}
      </div>

      {/* Table Container */}
      <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--card)] shadow-xs">
        <table className="w-full border-collapse text-left text-[14.5px]">
          <thead>
            <tr className="border-b border-[var(--line)] bg-[var(--bg2)] text-[13px] font-semibold text-[var(--mut)]">
              {module.cols.map((col, idx) => (
                <th key={idx} className="h-11 px-4 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleSort(idx)}
                    className="inline-flex items-center gap-1.5 font-semibold text-[var(--mut)] hover:text-[var(--tx)]"
                  >
                    <span>{col}</span>
                    <span className="text-[12px] opacity-70">
                      {sortCol === idx ? (sortDir > 0 ? '▲' : '▼') : '↕'}
                    </span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--line)]">
            {paginatedRows.length > 0 ? (
              paginatedRows.map((row, rowIdx) => (
                <tr
                  key={rowIdx}
                  onClick={() => openDrawer(moduleKey, row)}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') openDrawer(moduleKey, row)
                  }}
                  className="cursor-pointer transition-colors hover:bg-[var(--bg2)] focus:bg-[var(--selb)] focus:outline-hidden"
                >
                  {row.map((cell, cellIdx) => {
                    const isStatus = cellIdx === statusColIndex
                    const isFirst = cellIdx === 0
                    return (
                      <td
                        key={cellIdx}
                        className={`h-14 px-4 align-middle whitespace-nowrap ${
                          isFirst ? 'font-semibold text-[var(--head)]' : 'text-[var(--tx)]'
                        }`}
                      >
                        {isStatus ? <Badge value={cell} /> : cell || '–'}
                      </td>
                    )
                  })}
                </tr>
              ))
            ) : (
              <tr>
                <td
                  colSpan={module.cols.length}
                  className="h-36 text-center text-[14px] text-[var(--mut)]"
                >
                  No records match your criteria.
                  {(search || statusFilter) && (
                    <div className="mt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSearch('')
                          setStatusFilter('')
                        }}
                        className="rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 py-1.5 text-[13px] font-medium text-[var(--tx)] hover:bg-[var(--bg)]"
                      >
                        Clear filters
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[13.5px] text-[var(--mut)]">
        <div>
          Showing {filteredRows.length > 0 ? currentPage * pageSize + 1 : 0}–
          {Math.min((currentPage + 1) * pageSize, filteredRows.length)} of{' '}
          {filteredRows.length} records · Page {currentPage + 1} of {totalPages}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={currentPage <= 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="rounded-lg border border-[var(--line)] bg-[var(--card)] px-3.5 py-1.5 font-medium text-[var(--tx)] hover:bg-[var(--bg)] disabled:opacity-40"
          >
            Previous
          </button>
          <button
            type="button"
            disabled={currentPage >= totalPages - 1}
            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
            className="rounded-lg border border-[var(--line)] bg-[var(--card)] px-3.5 py-1.5 font-medium text-[var(--tx)] hover:bg-[var(--bg)] disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>

      {/* Add Record Modal (For Categories / Service Areas) */}
      {addModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-[var(--line)] bg-[var(--card)] p-6 shadow-2xl">
            <h3 className="text-[19px] font-bold text-[var(--head)]">
              Add {module.add[0].replace(' name', '')}
            </h3>
            <form onSubmit={handleCreateRecord} className="mt-4 space-y-4">
              <div>
                <label className="block text-[13.5px] font-semibold text-[var(--tx)] mb-1">
                  {module.add[0]}
                </label>
                <input
                  type="text"
                  value={newItemName}
                  onChange={(e) => setNewItemName(e.target.value)}
                  placeholder={`Enter ${module.add[0].toLowerCase()}…`}
                  className="h-10 w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-[14px] text-[var(--tx)] focus:border-[var(--pri)] focus:outline-hidden"
                  autoFocus
                />
              </div>

              <div>
                <label className="block text-[13.5px] font-semibold text-[var(--tx)] mb-1">
                  Reason (required)
                </label>
                <textarea
                  rows={2}
                  value={newReason}
                  onChange={(e) => setNewReason(e.target.value)}
                  placeholder="Reason for adding this entry…"
                  className="w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] p-3 text-[14px] text-[var(--tx)] focus:border-[var(--pri)] focus:outline-hidden"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setAddModalOpen(false)}
                  className="rounded-lg border border-[var(--line)] bg-[var(--card)] px-4 py-2 text-[14px] font-medium text-[var(--tx)] hover:bg-[var(--bg)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!newItemName.trim() || newReason.trim().length < 5}
                  className="rounded-lg bg-[var(--pri)] px-4 py-2 text-[14px] font-semibold text-white hover:opacity-90 disabled:opacity-40"
                >
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
