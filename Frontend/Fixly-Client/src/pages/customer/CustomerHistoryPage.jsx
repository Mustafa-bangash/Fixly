import ServicePhoto from '../../components/common/ServicePhoto.jsx';
import { useState } from 'react';
import BookingReviewActions from '../../components/reviews/BookingReviewActions.jsx';
import { Link, useNavigate } from 'react-router-dom';
import useCompletedHistory from '../../hooks/useCompletedHistory.js';
import { completedRepairPresentation } from '../../utils/completedHistory.js';
import { ROUTES } from '../../utils/routes.js';

export default function CustomerHistoryPage() {
  const navigate = useNavigate();
  const { userId, records, loading, error, showDetails, detailRecord, detailLoading, detailError, openDetails, closeDetails, refreshReviews } = useCompletedHistory();
  const selectedJob = detailRecord ? completedRepairPresentation(detailRecord) : null;
  const pastRepairs = records.map(record => completedRepairPresentation(record));
  const [claimSelection, setClaimSelection] = useState(null);
  const [claimReason, setClaimReason] = useState('');
  const warrantyClaimModal = claimSelection?.ownerId === userId ? completedRepairPresentation(claimSelection.record) : null;
  const setWarrantyClaimModal = job => setClaimSelection(job && detailRecord ? { ownerId: userId, record: detailRecord } : null);
  const handleClaimWarranty = event => event.preventDefault(); // Submission is not implemented.
  const handleBookAgain = job => navigate(job?.categoryId
    ? `${ROUTES.createRepairRequest}?categoryId=${encodeURIComponent(job.categoryId)}` : ROUTES.createRepairRequest);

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
        <div className="hidden lg:grid grid-cols-[1.5fr_1.2fr_1fr_1fr_1.1fr_auto] gap-4 p-4 border-b border-line bg-page/50 text-xs font-bold text-muted uppercase">
          <span>Job Details</span>
          <span>Provider</span>
          <span>Date</span>
          <span>Price</span>
          <span>Status & Warranty</span>
          <span>Action</span>
        </div>

        {/* List items */}
        <div className="divide-y divide-line">
          {(loading || error || pastRepairs.length === 0) && <p className="text-xs text-muted" role={error ? 'alert' : 'status'}>{loading ? 'Loading repair history...' : error || 'No completed repairs yet.'}</p>}
          {pastRepairs.map((job) => (
            <div
              key={job.id}
              className="p-4 sm:p-5 flex flex-col lg:grid lg:grid-cols-[1.5fr_1.2fr_1fr_1fr_1.1fr_auto] gap-3 sm:gap-4 items-start lg:items-center [overflow-wrap:anywhere] [&>div]:min-w-0 hover:bg-slate-50 transition-colors"
            >
              <div>
                <ServicePhoto name={job.service} />
                <h3 className="text-sm font-bold text-navy">{job.service}</h3>
                <p className="text-xs text-muted truncate">{job.problem}</p>
              </div>

              <div>
                <span className="text-sm font-semibold text-navy">{job.provider}</span>
                <p className="text-xs text-amber-600 font-medium">{job.providerRatingText}</p>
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
                  {job.paymentIsPaid ? '✓ ' : ''}{job.paymentStatus}
                </span>
                <p className="mt-1 text-[11px] font-semibold text-ink">
                  {job.warrantyActive ? (
                    <span className="text-emerald-700">🛡️ {job.warrantyShort}</span>
                  ) : (
                    <span className="text-muted">{job.warrantyShort}</span>
                  )}
                </p>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => openDetails(job.id)}
                  className="min-h-11 rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-brand hover:bg-brand-light transition-colors cursor-pointer"
                >
                  View Details
                </button>
              </div>
            </div>
          ))}
        </div>

      </div>

      {/* Modal for Job Details & Receipt (hd view in prototype) */}
      {showDetails && (
        <dialog ref={openDialog} aria-labelledby="repair-details" onCancel={event => { event.preventDefault(); closeDetails(); }}
          className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] [&_button]:min-h-11 max-w-[650px] space-y-5 overflow-y-auto rounded-2xl bg-white p-4 text-ink shadow-xl [overflow-wrap:anywhere] backdrop:bg-black/50 sm:p-6 print:max-h-none print:overflow-visible">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <ServicePhoto name={selectedJob?.service} />
                <h2 id="repair-details" className="text-lg font-bold text-navy">Repair Details</h2>
                <p className="text-xs text-muted" role={detailError ? 'alert' : 'status'}>{detailLoading ? 'Loading repair details...' : detailError || selectedJob?.service || 'Unavailable'}</p>
              </div>
              <button
                type="button"
                onClick={closeDetails}
                aria-label="Close" className="size-11 shrink-0 text-muted hover:text-navy font-bold text-lg cursor-pointer p-1"
              >
                ✕
              </button>
            </div>

            {/* Provider Info Card */}
            <div className="rounded-xl bg-page p-4 border border-line flex flex-wrap gap-3 items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-navy text-sm font-bold text-white">
                  {selectedJob?.providerInitial || ''}
                </div>
                <div>
                  <h3 className="text-sm font-bold text-navy">{selectedJob?.provider || 'Unavailable'}</h3>
                  <p className="text-xs text-emerald-700 font-semibold">{selectedJob?.verificationText || 'Verification unavailable'}</p>
                  <p className="text-xs text-muted">{selectedJob?.providerRatingText || 'No Reviews Yet'} · {selectedJob?.providerJobs ?? 'Unavailable'} jobs completed</p>
                </div>
              </div>
              <div className="text-right">
                <span className="text-xs text-muted block">{selectedJob?.amountLabel || 'Payment'}</span>
                <span className="text-base font-bold text-brand">{selectedJob?.price || 'Not recorded'}</span>
              </div>
            </div>

            {/* Job Details Grid */}
            <div className="space-y-3 text-sm">
              <div className="flex flex-wrap gap-2 justify-between border-b border-line pb-2">
                <span className="text-muted">Issue Description:</span>
                <span className="font-semibold text-navy text-right max-w-[320px]">{selectedJob?.description || 'Unavailable'}</span>
              </div>
              <div className="flex flex-wrap gap-2 justify-between border-b border-line pb-2">
                <span className="text-muted">Location:</span>
                <span className="font-semibold text-navy text-right">{selectedJob?.address || 'Not recorded'}</span>
              </div>
              <div className="flex flex-wrap gap-2 justify-between border-b border-line pb-2">
                <span className="text-muted">Completed Date:</span>
                <span className="font-semibold text-navy">{selectedJob?.date || 'Not recorded'}</span>
              </div>
              <div className="flex flex-wrap gap-2 justify-between border-b border-line pb-2">
                <span className="text-muted">Payment Mode:</span>
                <span className="font-semibold text-navy">{selectedJob?.paymentMethod || 'Not recorded'} ({selectedJob?.paymentStatus || 'Not recorded'})</span>
              </div>
              <div className="flex flex-wrap gap-2 justify-between border-b border-line pb-2">
                <span className="text-muted">Other Offers Received:</span>
                <span className="font-semibold text-navy">{selectedJob?.offersReceived.length ? selectedJob.offersReceived.join(', ') : 'No other offers recorded'}</span>
              </div>
              <div className="space-y-3 border-b border-line pb-3">
                <h3 className="font-semibold text-navy">Your Rating &amp; Review</h3>
                {selectedJob?.bookingId && <BookingReviewActions key={`${userId}-${selectedJob.bookingId}`}
                  bookingId={selectedJob.bookingId} onSaved={refreshReviews} />}
              </div>
            </div>

            {/* Warranty Coverage Card */}
            <div className={`rounded-xl p-4 border ${selectedJob?.warrantyActive ? 'bg-emerald-50/60 border-emerald-200' : 'bg-slate-50 border-line'}`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h4 className="text-xs font-bold text-navy uppercase tracking-wider">Warranty Information</h4>
                  <p className="text-xs text-ink mt-0.5">
                    {selectedJob?.warrantySummary || 'Warranty information unavailable'}
                  </p>
                </div>
                {selectedJob?.warrantyActive && (
                  <button
                    type="button"
                    onClick={() => {
                      setClaimReason('');
                      setWarrantyClaimModal(selectedJob);
                      closeDetails();
                    }}
                    className="min-h-11 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 transition-colors cursor-pointer"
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
                  disabled={!selectedJob?.receiptAvailable || detailLoading || Boolean(detailError)}
                  onClick={() => { if (selectedJob?.receiptAvailable && !detailLoading && !detailError) window.print(); }}
                  className="rounded-lg border border-line px-4 py-2 text-xs font-semibold text-navy hover:bg-slate-50"
                >
                  Print Receipt
                </button>
                <button
                  type="button"
                  onClick={closeDetails}
                  className="rounded-lg bg-navy px-4 py-2 text-xs font-bold text-white hover:bg-[#16406b]"
                >
                  Close
                </button>
              </div>
            </div>
        </dialog>
      )}

      {/* Modal for Warranty Claim */}
      {warrantyClaimModal && (
        <dialog ref={openDialog} aria-labelledby="warranty-claim" onCancel={event => { event.preventDefault(); setWarrantyClaimModal(null); }}
          className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] [&_button]:min-h-11 max-w-[500px] space-y-5 overflow-y-auto rounded-2xl bg-white p-4 text-ink shadow-xl [overflow-wrap:anywhere] backdrop:bg-black/50 sm:p-6 print:max-h-none print:overflow-visible">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h2 id="warranty-claim" className="text-lg font-bold text-navy">Submit Warranty Claim</h2>
              <button
                type="button"
                onClick={() => setWarrantyClaimModal(null)}
                aria-label="Close" className="size-11 shrink-0 text-muted hover:text-navy font-bold text-lg cursor-pointer"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-muted">
              {warrantyClaimModal.service} has{' '}
              <b>{warrantyClaimModal.warrantyRemainingDays} days warranty</b> remaining with provider{' '}
              <b>{warrantyClaimModal.provider}</b>.
            </p>

            <form onSubmit={handleClaimWarranty} className="space-y-4">
              <div>
                <label htmlFor="claim-reason" className="block text-sm font-bold text-navy mb-1.5">
                  What issue are you facing again?
                </label>
                <textarea
                  rows={3}
                  id="claim-reason" value={claimReason}
                  onChange={(e) => setClaimReason(e.target.value)}
                  placeholder="Describe what went wrong with the repair..."
                  className="w-full rounded-xl border border-line p-3 text-xs text-ink outline-none focus:border-brand"
                  required
                />
              </div>

              <p className="text-sm text-muted">Attachments and claim submission are unavailable here. Use My Warranties to check your coverage and submit an eligible claim.</p>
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
                  disabled
                  className="flex-1 rounded-xl bg-brand py-2.5 text-xs font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer"
                >
                  Submit Warranty Claim
                </button>
              </div>
            </form>
        </dialog>
      )}

    </div>
  );
}

function openDialog(element) {
  element.showModal();
  return () => element.close();
}
