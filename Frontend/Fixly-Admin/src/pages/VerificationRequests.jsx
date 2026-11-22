import React from 'react'
import AdminTable from '../components/common/AdminTable'

export default function VerificationRequests() {
  return (
    <AdminTable
      moduleKey="verif"
      breadcrumb="Service Providers / Verification Requests"
      notice="Documents, individual skill tests, and final approval are independent decisions. Approving identity documents does not automatically approve skill tests."
    />
  )
}
