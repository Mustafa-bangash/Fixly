import React, { useState } from 'react'
import { Outlet } from 'react-router-dom'
import Sidebar from './Sidebar'
import Header from './Header'
import Drawer from '../common/Drawer'
import Modal from '../common/Modal'
import Toast from '../common/Toast'

export default function AdminLayout() {
  const [mobileOpen, setMobileOpen] = useState(false)

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[var(--bg)] text-[var(--tx)]">
      {/* Sidebar with collapse toggle beside logo */}
      <Sidebar mobileOpen={mobileOpen} setMobileOpen={setMobileOpen} />

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Header setMobileOpen={setMobileOpen} />

        <main id="pg" className="flex-1 overflow-y-auto px-4 py-7 sm:px-8 sm:py-8">
          <div className="mx-auto max-w-[1360px]">
            <Outlet />
          </div>
        </main>
      </div>

      {/* Global Overlays */}
      <Drawer />
      <Modal />
      <Toast />
    </div>
  )
}
