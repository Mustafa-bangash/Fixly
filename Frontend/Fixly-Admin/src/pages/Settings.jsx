import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAdmin } from '../context/AdminContext'
import BackArrow from '../components/common/BackArrow'

export default function Settings() {
  const { theme, setTheme, showToast, logout } = useAdmin()
  const [adminName, setAdminName] = useState('Fixly Master Admin')
  const navigate = useNavigate()

  const handleSave = (e) => {
    e.preventDefault()
    if (!adminName.trim()) {
      showToast('Please enter an admin name')
      return
    }
    showToast('Admin profile settings updated')
  }

  const handleLogout = () => {
    logout()
    navigate('/login')
  }

  return (
    <div>
      <BackArrow />

      {/* Heading */}
      <div className="text-[13.5px] font-medium text-[var(--mut)] mb-1">Admin / Settings</div>
      <h1 className="text-[26px] font-bold tracking-tight text-[var(--head)] mb-1">Settings</h1>
      <p className="text-[15px] text-[var(--mut)] mb-6">
        Administrator profile, theme preferences, and security controls.
      </p>

      {/* Settings Form Card */}
      <div className="max-w-xl rounded-2xl border border-[var(--line)] bg-[var(--card)] p-6 shadow-xs">
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-[13.5px] font-semibold text-[var(--tx)] mb-1">
              Admin Name
            </label>
            <input
              type="text"
              value={adminName}
              onChange={(e) => setAdminName(e.target.value)}
              className="h-10 w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-[14.5px] text-[var(--tx)] focus:border-[var(--pri)] focus:outline-hidden"
            />
          </div>

          <div>
            <label className="block text-[13.5px] font-semibold text-[var(--tx)] mb-1">
              Email Address
            </label>
            <input
              type="email"
              value="admin@fixly.pk"
              disabled
              className="h-10 w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-[14.5px] text-[var(--mut)] cursor-not-allowed opacity-80"
            />
            <p className="mt-1 text-[12px] text-[var(--mut)]">
              Primary administrative email cannot be modified without superadmin credentials.
            </p>
          </div>

          <div>
            <label className="block text-[13.5px] font-semibold text-[var(--tx)] mb-1">
              Interface Theme
            </label>
            <select
              value={theme}
              onChange={(e) => setTheme(e.target.value)}
              className="h-10 w-full rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 text-[14.5px] text-[var(--tx)] focus:border-[var(--pri)] focus:outline-hidden"
            >
              <option value="dark">Dark Theme (Default)</option>
              <option value="light">Light Theme</option>
            </select>
          </div>

          <div className="flex items-center gap-3 pt-4 border-t border-[var(--line)]">
            <button
              type="submit"
              className="rounded-lg bg-[var(--pri)] px-5 py-2 text-[14px] font-semibold text-white hover:opacity-90 transition-opacity"
            >
              Save changes
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-lg border border-[var(--er)] px-4 py-2 text-[14px] font-semibold text-[var(--er)] hover:bg-[var(--erb)] transition-colors"
            >
              Sign out
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
