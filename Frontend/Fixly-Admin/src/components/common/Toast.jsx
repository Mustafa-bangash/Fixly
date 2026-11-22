import React from 'react'
import { useAdmin } from '../../context/AdminContext'

export default function Toast() {
  const { toastMessage } = useAdmin()

  if (!toastMessage) return null

  return (
    <div
      className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-[var(--head)] px-5 py-3 text-[14px] font-medium text-[var(--bg)] shadow-2xl transition-all"
      role="status"
    >
      {toastMessage}
    </div>
  )
}
