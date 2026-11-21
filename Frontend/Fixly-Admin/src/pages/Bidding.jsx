import React from 'react'
import AdminTable from '../components/common/AdminTable'
import { R1 } from '../data/mockAdminData'

export default function Bidding() {
  return (
    <AdminTable
      moduleKey="bids"
      breadcrumb="Bidding Management"
      notice={R1}
    />
  )
}
