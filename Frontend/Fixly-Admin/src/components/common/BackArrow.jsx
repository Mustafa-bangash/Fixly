import React from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import Icon from './Icon'

export default function BackArrow() {
  const navigate = useNavigate()
  const location = useLocation()

  // Do not render on the main dashboard root
  if (location.pathname === '/dashboard' || location.pathname === '/') {
    return null
  }

  const handleBack = () => {
    // If there is history, navigate back; otherwise fall back to dashboard
    if (window.history.length > 1) {
      navigate(-1)
    } else {
      navigate('/dashboard')
    }
  }

  return (
    <div className="mb-2.5 flex items-center gap-2">
      <button
        onClick={handleBack}
        className="group inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[13.5px] font-medium text-[var(--mut)] transition-colors hover:bg-[var(--line)]/30 hover:text-[var(--head)]"
        aria-label="Back to previous page"
        title="Back"
      >
        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--card)] border border-[var(--line)] shadow-xs transition-transform group-hover:-translate-x-0.5">
          <Icon name="arrowLeft" size={14} className="text-[var(--mut)] group-hover:text-[var(--pri)]" />
        </span>
        <span className="tracking-tight">Back</span>
      </button>
    </div>
  )
}
