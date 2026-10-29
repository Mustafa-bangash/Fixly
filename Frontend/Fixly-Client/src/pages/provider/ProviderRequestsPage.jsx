import { useState } from 'react';
import { ROUTES } from '../../utils/routes.js';
import { Link } from 'react-router-dom';

const MOCK_JOBS = [
  { id: 'J-1042', title: 'Kitchen sink pipe leaking', cat: 'Plumber', area: 'Satellite Town', city: 'Rawalpindi', posted: '2 hours ago', closesIn: '30 hrs', cust: 'Sana A.', media: 2, emergency: false },
  { id: 'J-1043', title: 'Bathroom water leakage', cat: 'Plumber', area: 'F-10', city: 'Islamabad', posted: '1 hour ago', closesIn: '20 hrs', cust: 'Hassan R.', media: 1, emergency: false },
  { id: 'J-1044', title: 'Sparks from electrical socket', cat: 'Electrician', area: 'Bahria Town', city: 'Rawalpindi', posted: '5 min ago', closesIn: '25 min', cust: 'Faisal M.', media: 1, emergency: true },
  { id: 'J-1045', title: 'Electrical socket not working', cat: 'Electrician', area: 'Saddar', city: 'Rawalpindi', posted: '4 hours ago', closesIn: '40 hrs', cust: 'Mariam K.', media: 0, emergency: false },
  { id: 'J-1046', title: 'Office door lock and hinge repair', cat: 'Carpenter', area: 'Commercial Market', city: 'Rawalpindi', posted: '3 hours ago', closesIn: '10 hrs', cust: 'Zeeshan T.', media: 2, emergency: false },
  { id: 'J-1047', title: 'AC not cooling', cat: 'AC', area: 'Gulraiz', city: 'Rawalpindi', posted: '2 hours ago', closesIn: '6 hrs', cust: 'Nadia S.', media: 1, emergency: false },
  { id: 'J-1048', title: 'Blocked drain in courtyard', cat: 'Plumber', area: 'Chaklala', city: 'Rawalpindi', posted: '5 hours ago', closesIn: '3 hrs', cust: 'Bilal Y.', media: 1, emergency: false },
];

const CAT_ICON = {
  AC: '❄️',
  Electrician: '⚡',
  Plumber: '🔧',
  Appliance: '🏠',
  Carpenter: '🪚',
  Painter: '🎨',
  Cleaning: '🧹',
};

const CATEGORIES = ['All', 'AC', 'Electrician', 'Plumber', 'Appliance', 'Carpenter', 'Painter', 'Cleaning'];
const CITIES = ['All', 'Islamabad', 'Rawalpindi'];

export default function ProviderRequestsPage() {
  const [catFilter, setCatFilter] = useState('All');
  const [cityFilter, setCityFilter] = useState('All');
  const [showBidModal, setShowBidModal] = useState(false);
  const [selectedJob, setSelectedJob] = useState(null);
  const [bidPrice, setBidPrice] = useState('');
  const [bidTime, setBidTime] = useState('');
  const [bidWarranty, setBidWarranty] = useState('');
  const [bidSiteVisit, setBidSiteVisit] = useState('');
  const [bidMessage, setBidMessage] = useState('');
  const [bidSuccess, setBidSuccess] = useState(false);

  const filtered = MOCK_JOBS.filter((j) => {
    const catMatch = catFilter === 'All' || j.cat === catFilter;
    const cityMatch = cityFilter === 'All' || j.city === cityFilter;
    return catMatch && cityMatch;
  });

  const openBid = (job) => {
    setSelectedJob(job);
    setBidPrice('');
    setBidTime('');
    setBidWarranty('');
    setBidSiteVisit('');
    setBidMessage('');
    setBidSuccess(false);
    setShowBidModal(true);
  };

  const closeBid = () => {
    setShowBidModal(false);
    setSelectedJob(null);
    setBidSuccess(false);
  };

  const submitBid = (e) => {
    e.preventDefault();
    setBidSuccess(true);
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-navy">Available Jobs</h1>
        <p className="mt-1 text-muted">Browse and place bids on open repair requests near you.</p>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap gap-3 items-center">
        <select
          value={catFilter}
          onChange={(e) => setCatFilter(e.target.value)}
          className="rounded-xl border border-line bg-white px-4 py-2.5 text-sm font-semibold text-navy shadow-2xs focus:outline-none focus:border-brand cursor-pointer"
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{c === 'All' ? 'All Categories' : c}</option>
          ))}
        </select>
        <select
          value={cityFilter}
          onChange={(e) => setCityFilter(e.target.value)}
          className="rounded-xl border border-line bg-white px-4 py-2.5 text-sm font-semibold text-navy shadow-2xs focus:outline-none focus:border-brand cursor-pointer"
        >
          {CITIES.map((c) => (
            <option key={c} value={c}>{c === 'All' ? 'All Cities' : c}</option>
          ))}
        </select>
        <p className="text-sm text-muted ml-auto">{filtered.length} job{filtered.length !== 1 ? 's' : ''} found</p>
      </div>

      {/* Jobs List */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-line bg-white p-10 shadow-2xs text-center">
          <p className="text-muted text-sm">No jobs available matching your filters.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((job) => (
            <div
              key={job.id}
              className="rounded-xl border border-line bg-white p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center gap-4"
            >
              {/* Icon */}
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-navy-light text-2xl">
                {CAT_ICON[job.cat] || '🔧'}
              </div>

              {/* Info */}
              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-muted">{job.id}</span>
                  <span className="rounded-full bg-brand-light px-2.5 py-0.5 text-xs font-semibold text-brand">
                    {job.cat}
                  </span>
                  {job.emergency && (
                    <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-danger">
                      Emergency
                    </span>
                  )}
                </div>
                <p className="text-base font-bold text-navy">{job.title}</p>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                  <span>📍 {job.area}, {job.city}</span>
                  <span>🕐 Posted {job.posted}</span>
                  <span>⏳ Closes in {job.closesIn}</span>
                  <span>👤 {job.cust}</span>
                  {job.media > 0 && <span>📷 {job.media} photo{job.media > 1 ? 's' : ''}</span>}
                </div>
              </div>

              {/* Action */}
              <div className="shrink-0">
                <button
                  type="button"
                  onClick={() => openBid(job)}
                  className="rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1648a0] transition-colors cursor-pointer"
                >
                  Place Bid
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Bid Modal */}
      {showBidModal && selectedJob && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white shadow-xl p-6 space-y-5">
            {bidSuccess ? (
              <div className="text-center space-y-4 py-4">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-green-100 text-2xl">
                  ✅
                </div>
                <h2 className="text-xl font-bold text-navy">Bid Submitted!</h2>
                <p className="text-muted text-sm">Bid submitted successfully! The customer will review your offer.</p>
                <button
                  type="button"
                  onClick={closeBid}
                  className="rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1648a0] transition-colors cursor-pointer"
                >
                  Done
                </button>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between border-b border-line pb-4">
                  <div>
                    <h2 className="text-xl font-bold text-navy">Place a Bid</h2>
                    <p className="text-sm text-muted mt-0.5">{selectedJob.title}</p>
                  </div>
                  <button type="button" onClick={closeBid} className="text-muted hover:text-ink text-2xl leading-none cursor-pointer">×</button>
                </div>

                <form onSubmit={submitBid} className="space-y-4">
                  {/* Price */}
                  <div>
                    <label className="block text-sm font-semibold text-navy mb-1">Your Price (PKR) <span className="text-danger">*</span></label>
                    <input
                      type="number"
                      required
                      min="1"
                      value={bidPrice}
                      onChange={(e) => setBidPrice(e.target.value)}
                      placeholder="e.g. 3500"
                      className="w-full rounded-xl border border-line px-4 py-2.5 text-sm text-navy focus:outline-none focus:border-brand"
                    />
                  </div>

                  {/* Available Time */}
                  <div>
                    <label className="block text-sm font-semibold text-navy mb-1">Available Time <span className="text-danger">*</span></label>
                    <input
                      type="text"
                      required
                      value={bidTime}
                      onChange={(e) => setBidTime(e.target.value)}
                      placeholder="e.g. Tomorrow, 10:00 AM"
                      className="w-full rounded-xl border border-line px-4 py-2.5 text-sm text-navy focus:outline-none focus:border-brand"
                    />
                  </div>

                  {/* Warranty & Site Visit */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-sm font-semibold text-navy mb-1">Warranty (days)</label>
                      <input
                        type="number"
                        min="0"
                        value={bidWarranty}
                        onChange={(e) => setBidWarranty(e.target.value)}
                        placeholder="e.g. 30"
                        className="w-full rounded-xl border border-line px-4 py-2.5 text-sm text-navy focus:outline-none focus:border-brand"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-navy mb-1">Site Visit Fee (PKR)</label>
                      <input
                        type="number"
                        min="0"
                        value={bidSiteVisit}
                        onChange={(e) => setBidSiteVisit(e.target.value)}
                        placeholder="Optional"
                        className="w-full rounded-xl border border-line px-4 py-2.5 text-sm text-navy focus:outline-none focus:border-brand"
                      />
                    </div>
                  </div>

                  {/* Message */}
                  <div>
                    <label className="block text-sm font-semibold text-navy mb-1">Message to Customer</label>
                    <textarea
                      rows={3}
                      value={bidMessage}
                      onChange={(e) => setBidMessage(e.target.value)}
                      placeholder="Introduce yourself or describe your approach..."
                      className="w-full rounded-xl border border-line px-4 py-2.5 text-sm text-navy focus:outline-none focus:border-brand resize-none"
                    />
                  </div>

                  {/* Actions */}
                  <div className="flex gap-3 pt-1">
                    <button
                      type="button"
                      onClick={closeBid}
                      className="flex-1 rounded-xl border border-line px-5 py-2.5 text-sm font-semibold text-navy hover:bg-navy-light transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="flex-1 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1648a0] transition-colors cursor-pointer"
                    >
                      Submit Bid
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
