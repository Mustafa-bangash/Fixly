import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ROUTES } from '../../utils/routes.js';

export default function CustomerHistoryPage() {
  const navigate = useNavigate();
  const [selectedJob, setSelectedJob] = useState(null);
  const [warrantyClaimModal, setWarrantyClaimModal] = useState(null); // job object or null
  const [claimReason, setClaimReason] = useState('');
  const [claimSubmitted, setClaimSubmitted] = useState(false);

  const pastRepairs = [
    {
      id: 'FX-2188',
      service: 'Appliance Repair',
      problem: 'Washing machine drum not spinning',
      description: 'Drum stopped turning during the heavy wash cycle.',
      provider: 'Bilal Ahmed',
      providerRating: 4.6,
      providerJobs: 87,
      date: '12 days ago',
      scheduledDate: 'Tuesday, Afternoon',
      price: 'PKR 2,500',
      paymentMethod: 'JazzCash',
      paymentStatus: 'Paid',
      offersReceived: ['PKR 2,500', 'PKR 2,800'],
      warrantyDays: 30,
      warrantyRemainingDays: 18,
      warrantyActive: true,
      userRating: 4,
      comment: 'Very professional, arrived on time.',
      address: 'House 12, Street 4, Satellite Town, Rawalpindi',
    },
    {
      id: 'FX-2031',
      service: 'AC Repair',
      problem: 'AC running but room stays warm',
      description: 'AC unit turns on but there is barely any cold air coming through the vent.',
      provider: 'Usman Tariq',
      providerRating: 4.8,
      providerJobs: 132,
      date: '6 months ago',
      scheduledDate: 'Saturday, Morning',
      price: 'PKR 3,200',
      paymentMethod: 'Cash',
      paymentStatus: 'Paid',
      offersReceived: ['PKR 3,200', 'PKR 3,800', 'PKR 4,100'],
      warrantyDays: 90,
      warrantyRemainingDays: 0,
      warrantyActive: false,
      userRating: 5,
      comment: 'Fixed cooling leak quickly. Good behavior.',
      address: 'House 12, Street 4, Satellite Town, Rawalpindi',
    },
  ];

  const handleClaimWarranty = (e) => {
    e.preventDefault();
    setClaimSubmitted(true);
    setTimeout(() => {
      setClaimSubmitted(false);
      setWarrantyClaimModal(null);
      setClaimReason('');
      alert('Your warranty claim has been registered. The provider has been notified to schedule a free warranty inspection.');
    }, 1500);
  };

  const handleBookAgain = (job) => {
    navigate(ROUTES.createRepairRequest);
  };

  return (
    <div className="mx-auto max-w-[960px] space-y-6">
      
      {/* Title Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-navy">Repair History</h1>
          <p className="mt-1 text-sm text-muted">View records of your completed jobs, receipts, and warranty coverages.</p>
        </div>
        <Link
          to={ROUTES.createRepairRequest}
          className="inline-block rounded-xl bg-brand px-5 py-2.5 text-center text-sm font-semibold text-white hover:bg-[#1648a0] transition-colors shadow-2xs"
        >
          Book Another Service
        </Link>
      </div>

      {/* Repairs Table / Cards */}
      <div className="rounded-xl border border-line bg-white shadow-2xs overflow-hidden">
        
        {/* Table Header for desktop */}
        <div className="hidden sm:grid grid-cols-[1.5fr_1.2fr_1fr_1fr_1.1fr_auto] gap-4 p-4 border-b border-line bg-page/50 text-xs font-bold text-muted uppercase">
          <span>Job Details</span>
          <span>Provider</span>
          <span>Date</span>
          <span>Price</span>
          <span>Status & Warranty</span>
          <span>Action</span>
        </div>

        {/* List items */}
        <div className="divide-y divide-line">
          {pastRepairs.map((job) => (
            <div
              key={job.id}
              className="p-4 sm:p-5 flex flex-col sm:grid sm:grid-cols-[1.5fr_1.2fr_1fr_1fr_1.1fr_auto] gap-3 sm:gap-4 items-start sm:items-center hover:bg-slate-50 transition-colors"
            >
              <div>
                <span className="text-xs font-bold text-muted">{job.id}</span>
                <h3 className="text-sm font-bold text-navy">{job.service}</h3>
                <p className="text-xs text-muted truncate">{job.problem}</p>
              </div>

              <div>
                <span className="text-sm font-semibold text-navy">{job.provider}</span>
                <p className="text-xs text-amber-600 font-medium">★ {job.providerRating}</p>
              </div>

              <div className="text-xs text-muted sm:text-sm">
                {job.date}
              </div>

              <div>
                <span className="text-sm font-bold text-navy">{job.price}</span>
                <p className="text-[11px] text-muted">{job.paymentMethod}</p>
              </div>

              <div>
                <span className="inline-block rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                  ✓ {job.paymentStatus}
                </span>
                <p className="mt-1 text-[11px] font-semibold text-ink">
                  {job.warrantyActive ? (
                    <span className="text-emerald-700">🛡️ {job.warrantyRemainingDays} days left</span>
                  ) : (
                    <span className="text-muted">Warranty ended</span>
                  )}
                </p>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedJob(job)}
                  className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-brand hover:bg-brand-light transition-colors cursor-pointer"
                >
                  View Details
                </button>
              </div>
            </div>
          ))}
        </div>

      </div>

      {/* Modal for Job Details & Receipt (hd view in prototype) */}
      {selectedJob && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-[650px] rounded-2xl bg-white p-6 shadow-xl space-y-5 my-8">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <h2 className="text-lg font-bold text-navy">Repair Details #{selectedJob.id}</h2>
                <p className="text-xs text-muted">{selectedJob.service} · {selectedJob.problem}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedJob(null)}
                className="text-muted hover:text-navy font-bold text-lg cursor-pointer p-1"
              >
                ✕
              </button>
            </div>

            {/* Provider Info Card */}
            <div className="rounded-xl bg-page p-4 border border-line flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-navy text-sm font-bold text-white">
                  {selectedJob.provider.charAt(0)}
                </div>
                <div>
                  <h3 className="text-sm font-bold text-navy">{selectedJob.provider}</h3>
                  <p className="text-xs text-emerald-700 font-semibold">✓ Fixly Verified</p>
                  <p className="text-xs text-muted">★ {selectedJob.providerRating} · {selectedJob.providerJobs} jobs completed</p>
                </div>
              </div>
              <div className="text-right">
                <span className="text-xs text-muted block">Amount Paid</span>
                <span className="text-base font-bold text-brand">{selectedJob.price}</span>
              </div>
            </div>

            {/* Job Details Grid */}
            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between border-b border-line pb-2">
                <span className="text-muted">Issue Description:</span>
                <span className="font-semibold text-navy text-right max-w-[320px]">{selectedJob.description}</span>
              </div>
              <div className="flex justify-between border-b border-line pb-2">
                <span className="text-muted">Location:</span>
                <span className="font-semibold text-navy text-right">{selectedJob.address}</span>
              </div>
              <div className="flex justify-between border-b border-line pb-2">
                <span className="text-muted">Completed Date:</span>
                <span className="font-semibold text-navy">{selectedJob.date}</span>
              </div>
              <div className="flex justify-between border-b border-line pb-2">
                <span className="text-muted">Payment Mode:</span>
                <span className="font-semibold text-navy">{selectedJob.paymentMethod} (Paid)</span>
              </div>
              <div className="flex justify-between border-b border-line pb-2">
                <span className="text-muted">Other Offers Received:</span>
                <span className="font-semibold text-navy">{selectedJob.offersReceived.join(', ')}</span>
              </div>
              <div className="flex justify-between border-b border-line pb-2">
                <span className="text-muted">Your Rating & Review:</span>
                <span className="font-bold text-amber-500">
                  {'★'.repeat(selectedJob.userRating)} {selectedJob.comment && `"${selectedJob.comment}"`}
                </span>
              </div>
            </div>

            {/* Warranty Coverage Card */}
            <div className={`rounded-xl p-4 border ${selectedJob.warrantyActive ? 'bg-emerald-50/60 border-emerald-200' : 'bg-slate-50 border-line'}`}>
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-navy uppercase tracking-wider">Warranty Information</h4>
                  <p className="text-xs text-ink mt-0.5">
                    {selectedJob.warrantyActive
                      ? `Active · ${selectedJob.warrantyRemainingDays} days remaining out of ${selectedJob.warrantyDays} days`
                      : `Warranty expired (${selectedJob.warrantyDays} days ended)`}
                  </p>
                </div>
                {selectedJob.warrantyActive && (
                  <button
                    type="button"
                    onClick={() => {
                      setWarrantyClaimModal(selectedJob);
                      setSelectedJob(null);
                    }}
                    className="rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 transition-colors cursor-pointer"
                  >
                    Claim Warranty
                  </button>
                )}
              </div>
            </div>

            {/* Bottom Actions */}
            <div className="pt-3 border-t border-line flex flex-col sm:flex-row justify-between gap-2">
              <button
                type="button"
                onClick={() => handleBookAgain(selectedJob)}
                className="rounded-lg border border-brand px-4 py-2 text-xs font-bold text-brand hover:bg-brand-light transition-colors cursor-pointer"
              >
                Same problem again? Book Service
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="rounded-lg border border-line px-4 py-2 text-xs font-semibold text-navy hover:bg-slate-50"
                >
                  Print Receipt
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedJob(null)}
                  className="rounded-lg bg-navy px-4 py-2 text-xs font-bold text-white hover:bg-[#16406b]"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal for Warranty Claim */}
      {warrantyClaimModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-[500px] rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h2 className="text-lg font-bold text-navy">Submit Warranty Claim</h2>
              <button
                type="button"
                onClick={() => setWarrantyClaimModal(null)}
                className="text-muted hover:text-navy font-bold text-lg cursor-pointer"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-muted">
              Job #{warrantyClaimModal.id} ({warrantyClaimModal.service}) has{' '}
              <b>{warrantyClaimModal.warrantyRemainingDays} days warranty</b> remaining with provider{' '}
              <b>{warrantyClaimModal.provider}</b>.
            </p>

            <form onSubmit={handleClaimWarranty} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-navy uppercase tracking-wider mb-1.5">
                  What issue are you facing again?
                </label>
                <textarea
                  rows={3}
                  value={claimReason}
                  onChange={(e) => setClaimReason(e.target.value)}
                  placeholder="Describe what went wrong with the repair..."
                  className="w-full rounded-xl border border-line p-3 text-xs text-ink outline-none focus:border-brand"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-navy uppercase tracking-wider mb-1.5">
                  Attach Photo / Video (Optional)
                </label>
                <div className="border border-dashed border-line rounded-xl p-4 text-center text-xs text-muted">
                  <span>📸 Tap to select proof image</span>
                </div>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setWarrantyClaimModal(null)}
                  className="flex-1 rounded-xl border border-line py-2.5 text-xs font-semibold text-muted hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={claimSubmitted}
                  className="flex-1 rounded-xl bg-brand py-2.5 text-xs font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer"
                >
                  {claimSubmitted ? 'Submitting...' : 'Submit Warranty Claim'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
