import React, { useState } from 'react'
import { useAdmin } from '../../context/AdminContext'
import Badge from './Badge'

export default function Modal() {
  const { modalConfig, closeModal } = useAdmin()
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')

  if (!modalConfig) return null

  const { title, recordId, currentStatus, targetStatus, isDestructive, onConfirm } = modalConfig

  const handleSubmit = (e) => {
    e.preventDefault()
    if (reason.trim().length < 5) {
      setError('Please provide a reason of at least 5 characters.')
      return
    }
    onConfirm(reason.trim())
    closeModal()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-2xl border border-[var(--line)] bg-[var(--card)] p-6 shadow-2xl">
        <h3 className="text-[19px] font-bold text-[var(--head)]">{title}</h3>
        <p className="mt-1 text-[13.5px] text-[var(--mut)]">Record ID: {recordId}</p>

        {targetStatus && (
          <div className="my-4 flex items-center gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg2)] p-3 text-[14px]">
            <Badge value={currentStatus} />
            <span className="text-[var(--mut)]">→</span>
            <Badge value={targetStatus} />
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label className="block text-[13.5px] font-semibold text-[var(--tx)] mb-1.5">
              Reason (required)
            </label>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value)
                setError('')
              }}
              placeholder="State the administrative reason for this action…"
              className="w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] p-3 text-[14px] text-[var(--tx)] placeholder:text-[var(--mut)] focus:border-[var(--pri)] focus:outline-hidden"
              autoFocus
            />
            {error && <p className="mt-1 text-[12.5px] font-medium text-[var(--er)]">{error}</p>}
            <p className="mt-1 text-[12px] text-[var(--mut)]">
              This reason will be logged in the immutable audit trail.
            </p>
          </div>

          <div className="flex justify-end gap-2.5 pt-3">
            <button
              type="button"
              onClick={closeModal}
              className="rounded-lg border border-[var(--line)] bg-[var(--card)] px-4 py-2 text-[14px] font-medium text-[var(--tx)] hover:bg-[var(--bg)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className={`rounded-lg px-4 py-2 text-[14px] font-semibold transition-colors ${
                isDestructive
                  ? 'border border-[var(--er)] bg-[var(--er)] text-white hover:opacity-90'
                  : 'bg-[var(--pri)] text-white hover:opacity-90'
              }`}
            >
              Confirm
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
