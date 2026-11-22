import React from 'react'
import AdminTable from '../components/common/AdminTable'

export default function ServiceAreas() {
  return (
    <AdminTable
      moduleKey="areas"
      breadcrumb="Services & Categories / Service Areas"
      notice="Fixly currently operates in Islamabad and Rawalpindi. Areas can be enabled or disabled based on provider coverage."
    />
  )
}
