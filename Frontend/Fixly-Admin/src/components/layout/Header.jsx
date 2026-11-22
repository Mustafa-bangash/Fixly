import React, { useState, useRef, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAdmin } from '../../context/AdminContext'
import Icon from '../common/Icon'

export default function Header({ setMobileOpen }) {
  const { theme, toggleTheme, tables } = useAdmin()
  const [globalSearch, setGlobalSearch] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const searchRef = useRef(null)
  const navigate = useNavigate()

  const pendingVerifs = tables.verif.rows.filter((r) => r[4] === 'Pending').length

  // Global search matching records across modules
  const searchResults = []
  if (globalSearch.trim().length >= 2) {
    const q = globalSearch.toLowerCase()
    Object.keys(tables).forEach((k) => {
      const module = tables[k]
      const hits = module.rows
        .filter((r) => r.join(' ').toLowerCase().includes(q))
        .slice(0, 3)
      if (hits.length > 0) {
        searchResults.push({
          moduleKey: k,
          moduleTitle: module.t,
          hits
        })
      }
    })
  }

  // Close search dropdown on outside click
  useEffect(() => {
    function handleClickOutside(event) {
      if (searchRef.current && !searchRef.current.contains(event.target)) {
        setSearchOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const handleSelectRecord = (moduleKey, row) => {
    setSearchOpen(false)
    setGlobalSearch('')
    // Route mapping
    const routeMap = {
      customers: '/customers',
      providers: '/providers',
      verif: '/verification',
      skilltests: '/skill-tests',
      cats: '/categories',
      areas: '/service-areas',
      jobs: '/bookings',
      bids: '/bidding',
      svcpay: '/payments',
      commission: '/commissions',
      reviews: '/reviews',
      cases: '/disputes',
      warranty: '/warranty'
    }
    const path = routeMap[moduleKey] || '/dashboard'
    navigate(path)
  }

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-[var(--line)] bg-[var(--card)] px-4 sm:px-7">
      {/* Mobile Hamburger Menu */}
      <button
        type="button"
        onClick={() => setMobileOpen(true)}
        className="flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--line)] text-[var(--mut)] md:hidden hover:bg-[var(--bg)]"
        aria-label="Open navigation menu"
      >
        <Icon name="menu" size={20} />
      </button>

      {/* Global Search Bar (with removed floating chevron button) */}
      <div className="relative flex-1 max-w-sm sm:max-w-md" ref={searchRef}>
        <div className="relative flex items-center">
          <input
            type="text"
            value={globalSearch}
            onChange={(e) => {
              setGlobalSearch(e.target.value)
              setSearchOpen(true)
            }}
            onFocus={() => setSearchOpen(true)}
            placeholder="Search records…"
            aria-label="Search records"
            className="h-10 w-full rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 text-[14.5px] text-[var(--tx)] placeholder:text-[var(--mut)] focus:border-[var(--pri)] focus:outline-hidden"
          />
        </div>

        {/* Search Results Dropdown */}
        {searchOpen && globalSearch.trim().length >= 2 && (
          <div className="absolute top-12 left-0 right-0 z-50 max-h-96 overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--card)] p-2 shadow-2xl">
            {searchResults.length > 0 ? (
              searchResults.map((group) => (
                <div key={group.moduleKey} className="mb-2">
                  <div className="px-3 py-1 text-[12px] font-semibold tracking-wider text-[var(--mut)] uppercase">
                    {group.moduleTitle}
                  </div>
                  {group.hits.map((r, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleSelectRecord(group.moduleKey, r)}
                      className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-[14px] text-[var(--tx)] hover:bg-[var(--bg)]"
                    >
                      <span className="font-medium">{r[0]}</span>
                      <span className="text-[13px] text-[var(--mut)] truncate max-w-[200px]">
                        {r[1] || ''}
                      </span>
                    </button>
                  ))}
                </div>
              ))
            ) : (
              <div className="px-3 py-6 text-center text-[13.5px] text-[var(--mut)]">
                No matching records found.
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex-1" />

      {/* Right Actions */}
      <div className="flex items-center gap-2 sm:gap-3">
        <span className="hidden sm:inline-flex items-center rounded-full bg-[var(--nb)] px-3 py-1 text-[13px] font-medium text-[var(--tx)]">
          Admin Console
        </span>

        {/* Pending verification badge shortcut */}
        {pendingVerifs > 0 && (
          <button
            type="button"
            onClick={() => navigate('/verification')}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-[var(--wnb)] px-3 py-1.5 text-[13px] font-semibold text-[var(--wn)] hover:brightness-95 transition-all"
          >
            <span>{pendingVerifs} pending verifications</span>
          </button>
        )}

        {/* Theme Toggle (Sun / Moon) */}
        <button
          type="button"
          onClick={toggleTheme}
          className="flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--card)] text-[var(--mut)] hover:bg-[var(--bg)] hover:text-[var(--tx)] transition-colors"
          title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={19} />
        </button>

        {/* Admin Avatar */}
        <div
          onClick={() => navigate('/settings')}
          className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-[var(--pri)] text-[13.5px] font-bold text-white shadow-xs"
          title="Admin Profile"
        >
          AD
        </div>
      </div>
    </header>
  )
}
