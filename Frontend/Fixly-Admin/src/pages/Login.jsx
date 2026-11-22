import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAdmin } from '../context/AdminContext'
import Icon from '../components/common/Icon'

export default function Login() {
  const { theme, toggleTheme, login, showToast } = useAdmin()
  const [email, setEmail] = useState('admin@fixly.pk')
  const [password, setPassword] = useState('admin123')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()

  const handleLogin = (e) => {
    e.preventDefault()
    setError('')

    if (!email.trim() || !password) {
      setError('Please provide both email and password.')
      return
    }

    setLoading(true)
    setTimeout(() => {
      setLoading(false)
      const success = login(email, password)
      if (success) {
        showToast('Welcome to Fixly Admin')
        navigate('/dashboard')
      } else {
        setError('Invalid administrator email or password.')
      }
    }, 400)
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4 bg-[var(--bg)] text-[var(--tx)]">
      <div className="w-full max-w-[420px] rounded-2xl border border-[var(--line)] bg-[var(--card)] p-8 shadow-xl">
        {/* Top Header */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--pri)] text-[18px] font-bold text-white shadow-xs">
              F
            </span>
            <span className="text-[20px] font-bold tracking-tight text-[var(--head)]">
              Fix<b className="text-[var(--pri)] font-bold">ly</b> Admin
            </span>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--bg)] text-[var(--mut)] hover:text-[var(--tx)] transition-colors"
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={17} />
          </button>
        </div>

        <h1 className="text-[24px] font-bold text-[var(--head)] mb-1">Sign in</h1>
        <p className="text-[14px] text-[var(--mut)] mb-6">
          Access the Fixly Administration & Moderation Console.
        </p>

        {error && (
          <div className="mb-4 rounded-lg bg-[var(--erb)] p-3 text-[13px] font-medium text-[var(--er)]">
            {error}
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <label className="block text-[13.5px] font-semibold text-[var(--tx)] mb-1">
              Email Address
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-10 w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-[14.5px] text-[var(--tx)] focus:border-[var(--pri)] focus:outline-hidden"
              autoFocus
            />
          </div>

          <div>
            <label className="block text-[13.5px] font-semibold text-[var(--tx)] mb-1">
              Password
            </label>
            <div className="relative flex items-center">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-10 w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 pr-16 text-[14.5px] text-[var(--tx)] focus:border-[var(--pri)] focus:outline-hidden"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-2 px-2 py-1 text-[12.5px] font-semibold text-[var(--mut)] hover:text-[var(--tx)]"
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-[var(--pri)] py-2.5 text-[14.5px] font-semibold text-white shadow-xs hover:opacity-90 disabled:opacity-50 transition-opacity"
          >
            {loading ? 'Authenticating…' : 'Sign in'}
          </button>

          <p className="pt-2 text-center text-[12.5px] text-[var(--mut)]">
            Default credentials: <span className="font-mono text-[var(--head)] font-medium">admin@fixly.pk</span> /{' '}
            <span className="font-mono text-[var(--head)] font-medium">admin123</span>
          </p>
        </form>
      </div>
    </div>
  )
}
