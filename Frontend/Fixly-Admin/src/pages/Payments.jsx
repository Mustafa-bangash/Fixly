import React from 'react'
import AdminTable from '../components/common/AdminTable'

export default function Payments() {
  return (
    <AdminTable
      moduleKey="svcpay"
      breadcrumb="Payments & Commission / Service Payments"
      notice="Customers pay providers directly. Fixly does not hold, transfer, or escrow customer service funds. This ledger tracks payment confirmation status."
    />
  )
}
