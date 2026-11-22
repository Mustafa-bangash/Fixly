import React from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AdminProvider, useAdmin } from './context/AdminContext'
import AdminLayout from './components/layout/AdminLayout'

import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Customers from './pages/Customers'
import Providers from './pages/Providers'
import VerificationRequests from './pages/VerificationRequests'
import SkillTests from './pages/SkillTests'
import Categories from './pages/Categories'
import ServiceAreas from './pages/ServiceAreas'
import Bookings from './pages/Bookings'
import Bidding from './pages/Bidding'
import Payments from './pages/Payments'
import Commissions from './pages/Commissions'
import Reviews from './pages/Reviews'
import Disputes from './pages/Disputes'
import WarrantyClaims from './pages/WarrantyClaims'
import Reports from './pages/Reports'
import ActivityLog from './pages/ActivityLog'
import Settings from './pages/Settings'

function ProtectedRoutes() {
  const { isAuthenticated } = useAdmin()

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />
  }

  return <AdminLayout />
}

function PublicLoginRoute() {
  const { isAuthenticated } = useAdmin()

  if (isAuthenticated) {
    return <Navigate to="/dashboard" replace />
  }

  return <Login />
}

export default function App() {
  return (
    <AdminProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<PublicLoginRoute />} />

          <Route path="/" element={<ProtectedRoutes />}>
            <Route index element={<Dashboard />} />
            <Route path="dashboard" element={<Dashboard />} />
            <Route path="customers" element={<Customers />} />
            <Route path="providers" element={<Providers />} />
            <Route path="verification" element={<VerificationRequests />} />
            <Route path="skill-tests" element={<SkillTests />} />
            <Route path="categories" element={<Categories />} />
            <Route path="service-areas" element={<ServiceAreas />} />
            <Route path="bookings" element={<Bookings />} />
            <Route path="bidding" element={<Bidding />} />
            <Route path="payments" element={<Payments />} />
            <Route path="commissions" element={<Commissions />} />
            <Route path="reviews" element={<Reviews />} />
            <Route path="disputes" element={<Disputes />} />
            <Route path="warranty" element={<WarrantyClaims />} />
            <Route path="reports" element={<Reports />} />
            <Route path="activity-log" element={<ActivityLog />} />
            <Route path="settings" element={<Settings />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AdminProvider>
  )
}
