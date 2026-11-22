import React from 'react'
import AdminTable from '../components/common/AdminTable'

export default function Commissions() {
  return (
    <AdminTable
      moduleKey="commission"
      breadcrumb="Payments & Commission / Provider Commissions"
      notice="Platform commissions owed by service providers to Fixly. Monitored separately from direct customer-to-provider service payments."
    />
  )
}
