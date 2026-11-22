import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAdmin } from '../../context/AdminContext'
import Badge from './Badge'
import Icon from './Icon'

export default function Drawer() {
  const {
    activeDrawer,
    closeDrawer,
    tables,
    updateRecordStatus,
    openModal,
    internalNotes,
    addInternalNote,
    logs
  } = useAdmin()

  const [noteInput, setNoteInput] = useState('')
  const navigate = useNavigate()

  if (!activeDrawer) return null

  const { moduleKey, row } = activeDrawer
  const module = tables[moduleKey]
  if (!module) return null

  const id = row[0]
  const isNamed = ['customers', 'providers'].includes(moduleKey)
  const title = isNamed ? row[1] : id
  const status = row[module.st]
  const noteKey = `${moduleKey}:${id}`
  const notes = internalNotes[noteKey] || []
  const history = logs.filter((l) => l.rec === id || l.rec === row[1])

  // Filter available actions based on current record status
  const actions = (module.acts || []).filter(([label, colIdx, targetStatus]) => {
    if (colIdx === module.st && targetStatus === status) return false
    return true
  })

  const handleActionClick = (action) => {
    const [actionLabel, colIdx, targetStatus] = action
    const isDestructive = /Cancel|Reject|Suspend|Remove|Deactivate|Restrict/.test(actionLabel)

    openModal({
      title: actionLabel,
      recordId: id,
      currentStatus: status,
      targetStatus: colIdx >= 0 ? targetStatus : null,
      isDestructive,
      onConfirm: (reason) => {
        if (colIdx >= 0) {
          updateRecordStatus(moduleKey, id, targetStatus, reason)
        } else {
          // Internal note or follow up action
          addInternalNote(moduleKey, id, `${actionLabel}: ${reason}`)
        }
      }
    })
  }

  const handleAddNote = (e) => {
    e.preventDefault()
    if (noteInput.trim().length < 3) return
    addInternalNote(moduleKey, id, noteInput.trim())
    setNoteInput('')
  }

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-40 bg-black/50 backdrop-blur-xs transition-opacity"
        onClick={closeDrawer}
      />

      {/* Drawer Panel */}
      <aside
        className="fixed top-0 right-0 bottom-0 z-50 flex w-full max-w-[500px] flex-col border-l border-[var(--line)] bg-[var(--card)] shadow-2xl transition-transform duration-200"
        role="dialog"
        aria-modal="true"
        aria-label="Record details"
      >
        {/* Drawer Header */}
        <div className="sticky top-0 z-10 flex items-start justify-between border-b border-[var(--line)] bg-[var(--card)] p-6">
          <div>
            <div className="text-[13px] font-medium text-[var(--mut)]">
              {module.t} {isNamed && `· ${id}`}
            </div>
            <h2 className="mt-1 text-[20px] font-bold text-[var(--head)]">{title}</h2>
            <div className="mt-2">
              <Badge value={status} />
            </div>
          </div>
          <button
            type="button"
            onClick={closeDrawer}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--line)] text-[var(--mut)] hover:bg-[var(--bg)] hover:text-[var(--tx)] transition-colors"
            aria-label="Close details"
          >
            <Icon name="x" size={18} />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Overview */}
          <div>
            <h4 className="text-[15px] font-bold text-[var(--head)] mb-3">Overview</h4>
            <div className="divide-y divide-[var(--line)] border-y border-[var(--line)]">
              {module.cols.map((colName, idx) => (
                <div key={idx} className="flex justify-between items-center py-2.5 text-[14px]">
                  <span className="text-[var(--mut)]">{colName}</span>
                  <span className="font-medium text-right text-[var(--tx)]">
                    {idx === module.st ? <Badge value={row[idx]} /> : row[idx] || '–'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Admin Actions */}
          {actions.length > 0 && (
            <div>
              <h4 className="text-[15px] font-bold text-[var(--head)] mb-2">Admin actions</h4>
              <div className="flex flex-wrap gap-2 pt-1">
                {actions.map((act, idx) => {
                  const isDestructive = /Cancel|Reject|Suspend|Remove|Deactivate|Restrict/.test(
                    act[0]
                  )
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleActionClick(act)}
                      className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-[13.5px] font-semibold transition-colors ${
                        isDestructive
                          ? 'border border-[var(--er)] text-[var(--er)] hover:bg-[var(--erb)]'
                          : 'border border-[var(--line)] bg-[var(--card)] text-[var(--tx)] hover:bg-[var(--bg)] hover:border-[var(--mut)]'
                      }`}
                    >
                      {act[0]}
                    </button>
                  )
                })}
              </div>
              <p className="mt-2.5 text-[12.5px] text-[var(--mut)]">
                Every action requires a recorded reason and updates the activity log.
              </p>
            </div>
          )}

          {/* Internal Notes */}
          <div>
            <h4 className="text-[15px] font-bold text-[var(--head)] mb-2">Internal notes</h4>
            {notes.length > 0 ? (
              <div className="space-y-2 mb-3">
                {notes.map((n, i) => (
                  <div
                    key={i}
                    className="rounded-lg border border-[var(--line)] bg-[var(--bg2)] p-3 text-[13.5px]"
                  >
                    <p className="text-[var(--tx)]">{n.x}</p>
                    <span className="mt-1 block text-[11.5px] text-[var(--mut)]">
                      {n.t} · Admin
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[13px] text-[var(--mut)] mb-3">No internal notes yet.</p>
            )}

            <form onSubmit={handleAddNote} className="space-y-2">
              <textarea
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="Add an internal note (visible to admins only)…"
                rows={2}
                className="w-full rounded-lg border border-[var(--mut)] bg-[var(--card)] p-2.5 text-[14px] text-[var(--tx)] placeholder:text-[var(--mut)] focus:border-[var(--pri)] focus:outline-hidden"
              />
              <button
                type="submit"
                disabled={noteInput.trim().length < 3}
                className="inline-flex items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--card)] px-3.5 py-1.5 text-[13.5px] font-medium text-[var(--tx)] hover:bg-[var(--bg)] disabled:opacity-40"
              >
                Add note
              </button>
            </form>
          </div>

          {/* Activity History */}
          <div>
            <h4 className="text-[15px] font-bold text-[var(--head)] mb-2">Activity history</h4>
            {history.length > 0 ? (
              <div className="ml-2 border-l-2 border-[var(--line)] pl-4 space-y-3">
                {history.map((h, i) => (
                  <div key={i} className="relative text-[13.5px]">
                    <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-[var(--pri)]" />
                    <p className="font-semibold text-[var(--tx)]">{h.a}</p>
                    <p className="text-[12.5px] text-[var(--mut)]">{h.why}</p>
                    <span className="text-[11.5px] text-[var(--mut)]">
                      {h.t} · {h.res}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[13px] text-[var(--mut)]">No prior admin actions on this record.</p>
            )}
          </div>
        </div>
      </aside>
    </>
  )
}
