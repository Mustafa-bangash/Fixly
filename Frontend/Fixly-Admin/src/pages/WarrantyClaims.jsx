import React from 'react'
import AdminTable from '../components/common/AdminTable'

export default function WarrantyClaims() {
  return (
    <AdminTable
      moduleKey="warranty"
      breadcrumb="Complaints & Disputes / Warranty Claims"
      notice="Warranty claims can lead to verified free rework or no action after technical inspection."
    />
  )
}
