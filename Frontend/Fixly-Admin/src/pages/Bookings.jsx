import React from 'react'
import AdminTable from '../components/common/AdminTable'
import { R1 } from '../data/mockAdminData'

export default function Bookings() {
  return (
    <AdminTable
      moduleKey="jobs"
      breadcrumb="Bookings & Jobs"
      notice={R1}
    />
  )
}
