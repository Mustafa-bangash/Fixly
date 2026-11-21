import React from 'react'
import AdminTable from '../components/common/AdminTable'
import { RV } from '../data/mockAdminData'

export default function Reviews() {
  return (
    <AdminTable
      moduleKey="reviews"
      breadcrumb="Reviews & Ratings"
      notice={RV}
    />
  )
}
