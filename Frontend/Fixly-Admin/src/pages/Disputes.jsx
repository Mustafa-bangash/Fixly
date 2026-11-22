import React from 'react'
import AdminTable from '../components/common/AdminTable'

export default function Disputes() {
  return (
    <AdminTable
      moduleKey="cases"
      breadcrumb="Complaints & Disputes / All Cases"
      notice="Arbitration actions: Warning, Account restriction, Job cancellation, Review moderation, or Valid warranty repair. Fixly does not issue cash refunds."
    />
  )
}
