import React, { useState } from 'react'
import { NavLink, useNavigate, useLocation } from 'react-router-dom'
import { useAdmin } from '../../context/AdminContext'
import { NAV } from '../../data/mockAdminData'
import Icon from '../common/Icon'

export default function Sidebar({ mobileOpen, setMobileOpen }) {
  const { sidebarCollapsed, setSidebarCollapsed, tables, logout } = useAdmin()
  const [openSubMenus, setOpenSubMenus] = useState({
    providers_group: true,
    services_group: false,
    payments_group: false,
    disputes_group: false
  })

  const navigate = useNavigate()
  const location = useLocation()

  const toggleSubMenu = (key) => {
    if (sidebarCollapsed) {
      setSidebarCollapsed(false)
    }
    setOpenSubMenus((prev) => ({
      ...prev,
      [key]: !prev[key]
    }))
  }

  // Count attention badges
  const pendingVerifs = tables.verif.rows.filter((r) => r[4] === 'Pending').length
  const openCases = tables.cases.rows.filter((r) => r[6] === 'Open').length
  const unpaidCommissions = tables.commission.rows.filter((r) => r[6] === 'Unpaid').length

  const getBadgeCount = (key) => {
    if (key === 'verif') return pendingVerifs
    if (key === 'cases') return openCases
    if (key === 'commission') return unpaidCommissions
    return 0
  }

  const handleLogout = () => {
    logout()
    navigate('/login')
  }

  return (
    <>
      {/* Mobile Backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 backdrop-blur-xs md:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside
        id="side"
        className={`fixed top-0 bottom-0 left-0 z-40 flex flex-col border-r border-[var(--line)] bg-[var(--sb)] text-[var(--sbt)] transition-all duration-250 ease-in-out md:static ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        } ${sidebarCollapsed ? 'w-[76px]' : 'w-[280px]'}`}
      >
        {/* Sidebar Header with Fixly Admin Logo & Toggle Button */}
        {sidebarCollapsed ? (
          /* Collapsed Mode: Perfectly centered unclipped logo with expand trigger */
          <div className="flex h-16 w-full items-center justify-center border-b border-white/10 px-2">
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              className="group relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--ind)] font-bold text-[17px] text-[#0A1A33] shadow-xs hover:brightness-110 transition-all cursor-pointer"
              title="Expand sidebar"
              aria-label="Expand sidebar"
            >
              <span>F</span>
              {/* Mini expand chevron pill on corner */}
              <span className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-white text-[var(--sb)] shadow-xs transition-transform group-hover:scale-110">
                <Icon name="chev" size={10} />
              </span>
            </button>
          </div>
        ) : (
          /* Expanded Mode: Full Logo and Minimal Collapse Button beside it */
          <div className="flex h-16 items-center justify-between px-4 border-b border-white/10">
            <div
              onClick={() => navigate('/dashboard')}
              className="flex items-center gap-2.5 cursor-pointer select-none"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--ind)] font-bold text-[18px] text-[#0A1A33] shadow-xs">
                F
              </span>
              <span className="text-[19px] font-bold tracking-tight text-white whitespace-nowrap">
                Fix<b className="text-[var(--ind)] font-bold">ly</b> Admin
              </span>
            </div>

            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              className="hidden md:flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white/70 hover:bg-white/10 hover:text-white transition-all cursor-pointer"
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
            >
              <Icon name="chevLeft" size={17} />
            </button>
          </div>
        )}

        {/* Navigation Items */}
        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {NAV.map((item) => {
            if (item.children) {
              const isGroupActive = item.children.some((c) =>
                location.pathname.startsWith(c.path)
              )
              const isOpen = openSubMenus[item.key] || isGroupActive

              return (
                <div key={item.key} className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => toggleSubMenu(item.key)}
                    className={`group flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-[14px] font-medium transition-colors ${
                      isGroupActive
                        ? 'bg-white/10 text-white font-semibold'
                        : 'text-[var(--sbt)] hover:bg-white/5 hover:text-white'
                    } ${sidebarCollapsed ? 'justify-center' : ''}`}
                    title={item.label}
                  >
                    <Icon
                      name={item.icon}
                      size={19}
                      className={isGroupActive ? 'text-[var(--ind)]' : 'text-white/60 group-hover:text-white'}
                    />
                    {!sidebarCollapsed && (
                      <>
                        <span className="flex-1 text-left truncate">{item.label}</span>
                        <span
                          className={`transform transition-transform duration-200 text-white/40 group-hover:text-white/80 ${
                            isOpen ? 'rotate-90' : ''
                          }`}
                        >
                          <Icon name="chev" size={15} />
                        </span>
                      </>
                    )}
                  </button>

                  {/* Submenu items */}
                  {!sidebarCollapsed && isOpen && (
                    <div className="ml-4 pl-3.5 border-l border-white/15 space-y-0.5 pt-0.5 pb-1">
                      {item.children.map((sub) => {
                        const count = getBadgeCount(sub.key)
                        return (
                          <NavLink
                            key={sub.key}
                            to={sub.path}
                            onClick={() => setMobileOpen(false)}
                            className={({ isActive }) =>
                              `flex items-center justify-between rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors ${
                                isActive
                                  ? 'bg-[var(--sba)] font-semibold text-white'
                                  : 'text-[var(--sbt)] hover:bg-white/5 hover:text-white'
                              }`
                            }
                          >
                            <span className="truncate">{sub.label}</span>
                            {count > 0 && (
                              <span className="rounded-full bg-[var(--cnt)] px-2 py-0.2 text-[11px] font-bold text-[var(--oncnt)]">
                                {count}
                              </span>
                            )}
                          </NavLink>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            }

            const count = getBadgeCount(item.key)

            return (
              <NavLink
                key={item.key}
                to={item.path}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  `group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-[14px] font-medium transition-colors ${
                    isActive
                      ? 'bg-[var(--sba)] font-semibold text-white'
                      : 'text-[var(--sbt)] hover:bg-white/5 hover:text-white'
                  } ${sidebarCollapsed ? 'justify-center' : ''}`
                }
                title={item.label}
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <span className="absolute left-0 top-2 bottom-2 w-1 rounded-r-md bg-[var(--ind)]" />
                    )}
                    <Icon
                      name={item.icon}
                      size={19}
                      className={isActive ? 'text-[var(--ind)]' : 'text-white/60 group-hover:text-white'}
                    />
                    {!sidebarCollapsed && (
                      <>
                        <span className="flex-1 truncate">{item.label}</span>
                        {count > 0 && (
                          <span className="rounded-full bg-[var(--cnt)] px-2 py-0.2 text-[11px] font-bold text-[var(--oncnt)]">
                            {count}
                          </span>
                        )}
                      </>
                    )}
                  </>
                )}
              </NavLink>
            )
          })}
        </nav>

        {/* Sidebar Footer with Logout */}
        <div className="p-3 border-t border-white/10">
          <button
            type="button"
            onClick={handleLogout}
            className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-[14px] font-medium text-[var(--sbt)] hover:bg-white/5 hover:text-white transition-colors cursor-pointer ${
              sidebarCollapsed ? 'justify-center' : ''
            }`}
            title="Logout"
          >
            <Icon name="out" size={19} className="text-white/60" />
            {!sidebarCollapsed && <span>Logout</span>}
          </button>
        </div>
      </aside>
    </>
  )
}
