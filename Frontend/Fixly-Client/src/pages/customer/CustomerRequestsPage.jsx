import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ROUTES } from '../../utils/routes.js';

// Realistic provider bid data matching the Fixly prototype
const INITIAL_PROVIDERS = [
  {
    id: 'p1',
    name: 'Usman Tariq',
    rating: 4.8,
    reviewsCount: 96,
    skills: ['AC repair', 'Gas refilling', 'AC installation'],
    reliability: 'Usually arrives at the agreed time.',
    reviews: [
      { name: 'Sara K.', stars: 5, date: '2 months ago', service: 'AC not cooling', text: 'Fixed the cooling problem the same day and explained everything clearly.' },
      { name: 'Hamza R.', stars: 5, date: '4 months ago', service: 'AC gas refilling', text: 'On time and polite.' },
      { name: 'Ayesha M.', stars: 4, date: '6 months ago', service: 'AC installation', text: 'Good work, a little late.' },
      { name: 'Imran S.', stars: 5, date: '7 months ago', service: 'AC servicing', text: 'Clean work and a fair price.' },
      { name: 'Farah N.', stars: 5, date: '9 months ago', service: 'AC not cooling', text: 'Very professional.' },
      { name: 'Zain A.', stars: 4, date: '10 months ago', service: 'AC leaking water', text: 'Solved the leak quickly.' }
    ],
    workHistory: ['AC not cooling', 'AC gas refilling', 'AC installation'],
    trade: 'AC Technician',
    verifiedService: 'AC repair',
    jobsCompleted: 132,
    price: 3500,
    distance: 'About 3 km away',
    timeSlot: 'Tomorrow, 10:00 AM',
    hoursAhead: 20,
    warrantyDays: 30,
    workSummary: 'Cooling checked, filters cleaned and gas topped up.',
    message: 'I can fix this. Please keep the AC off until I arrive.'
  },
  {
    id: 'p2',
    name: 'Bilal Ahmed',
    rating: 4.6,
    reviewsCount: 61,
    skills: ['AC repair', 'Compressor repair'],
    reliability: 'Usually calls before arriving.',
    reviews: [
      { name: 'Omar F.', stars: 5, date: '1 month ago', service: 'AC not cooling', text: 'Found the fault quickly.' },
      { name: 'Mehwish T.', stars: 4, date: '3 months ago', service: 'Compressor repair', text: 'Fair price and neat work.' },
      { name: 'Adeel H.', stars: 4, date: '5 months ago', service: 'AC repair', text: 'Good communication.' }
    ],
    workHistory: ['AC not cooling', 'Compressor repair'],
    trade: 'AC Technician',
    verifiedService: 'AC repair',
    jobsCompleted: 87,
    price: 3000,
    distance: 'About 5 km away',
    timeSlot: 'Tomorrow, 12:00 PM',
    hoursAhead: 22,
    warrantyDays: 14,
    siteVisitFee: 500,
    hasSiteVisit: true,
    siteVisitAccepted: null, // null | 'accepted' | 'declined'
    workSummary: 'Compressor checked and capacitor replaced.',
    message: 'I need to see the problem before giving the final price.'
  },
  {
    id: 'p3',
    name: 'Kashif Raza',
    rating: 4.7,
    reviewsCount: 150,
    skills: ['AC and cooling', 'AC servicing', 'Gas leak repair'],
    reliability: 'Usually arrives on time.',
    reviews: [
      { name: 'Nida S.', stars: 5, date: '3 weeks ago', service: 'AC servicing', text: 'Very professional. The AC works well now.' },
      { name: 'Bilquis A.', stars: 5, date: '2 months ago', service: 'Gas leak repair', text: 'Cleaned everything after the work.' },
      { name: 'Tariq M.', stars: 4, date: '5 months ago', service: 'AC not cooling', text: 'Good service.' },
      { name: 'Rabia Z.', stars: 5, date: '6 months ago', service: 'AC servicing', text: 'Polite and punctual.' },
      { name: 'Saad I.', stars: 4, date: '8 months ago', service: 'AC repair', text: 'Did the job properly.' }
    ],
    workHistory: ['AC servicing', 'Gas leak repair', 'AC not cooling'],
    trade: 'AC and Cooling Specialist',
    verifiedService: 'AC and cooling',
    jobsCompleted: 204,
    price: 4200,
    distance: 'About 2 km away',
    timeSlot: 'Today, 6:00 PM',
    hoursAhead: 8,
    warrantyDays: 30,
    workSummary: 'Full service and gas leak repair.',
    message: 'Available today evening. All tools and R-22 gas cylinder available.'
  }
];

export default function CustomerRequestsPage() {
  const navigate = useNavigate();

  // Navigation / View states matching prototype: 'list' | 'offers' | 'offer_detail' | 'job_tracking' | 'payment' | 'rating' | 'thank_you'
  const [currentView, setCurrentView] = useState('list');
  const [activeTab, setActiveTab] = useState('active'); // 'active' or 'completed'
  
  // Selected request & provider state
  const [providers, setProviders] = useState(INITIAL_PROVIDERS);
  const [selectedProvider, setSelectedProvider] = useState(null);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [showProblemModal, setShowProblemModal] = useState(false);
  const [reportFlagged, setReportFlagged] = useState(false);

  // Active Job tracking stage (0 to 4)
  // 0: Provider confirmed
  // 1: Provider is on the way
  // 2: Provider arrived (Identity check)
  // 3: Work in progress
  // 4: Work completed
  const [jobStage, setJobStage] = useState(0);

  // Payment states
  const [paymentAmount, setPaymentAmount] = useState(3500);
  const [paymentMethod, setPaymentMethod] = useState('JazzCash');
  const [isPaid, setIsPaid] = useState(false);
  const [paymentConfirmed, setPaymentConfirmed] = useState(false);

  // Rating states
  const [userRating, setUserRating] = useState(5);
  const [userComment, setUserComment] = useState('');

  // Sample Request Data
  const currentRequest = {
    id: 'FX-2188',
    service: 'AC Repair & Gas Refilling',
    problem: 'AC running but not cooling properly',
    area: 'Satellite Town, Rawalpindi',
    status: 'Waiting for prices',
    offersCount: providers.length,
    time: 'Posted 2 hours ago',
    urgent: false,
    biddingClosesIn: '1 hour 45 min',
    pricesUntil: 'Today, 6:30 PM',
    photosCount: 2,
    preferredSchedule: 'Today, Afternoon'
  };

  // Badges calculation from prototype: Lowest price, Earliest, Top rated
  const minPrice = Math.min(...providers.map(p => p.price));
  const minHours = Math.min(...providers.map(p => p.hoursAhead));
  const maxRating = Math.max(...providers.map(p => p.rating));

  const getProviderBadges = (p) => {
    const badges = [];
    if (providers.length > 1 && p.price === minPrice) badges.push({ text: 'Lowest price', color: 'bg-emerald-50 text-emerald-700 border-emerald-200' });
    if (providers.length > 1 && p.hoursAhead === minHours) badges.push({ text: 'Earliest', color: 'bg-blue-50 text-blue-700 border-blue-200' });
    if (providers.length > 1 && p.rating === maxRating) badges.push({ text: 'Top rated', color: 'bg-amber-50 text-amber-700 border-amber-200' });
    return badges;
  };

  // Handle Site Visit Response
  const handleSiteVisit = (providerId, accepted) => {
    setProviders(prev => prev.map(p => {
      if (p.id === providerId) {
        return { ...p, siteVisitAccepted: accepted ? 'accepted' : 'declined' };
      }
      return p;
    }));
  };

  // Confirm Provider Choice
  const handleConfirmProvider = () => {
    setShowConfirmModal(false);
    setPaymentAmount(selectedProvider.price);
    setJobStage(0);
    setCurrentView('job_tracking');
  };

  // Payment Confirmation
  const handlePaySubmit = (e) => {
    e.preventDefault();
    setIsPaid(true);
    setPaymentConfirmed(true);
  };

  // Rating Submission
  const handleRatingSubmit = (e) => {
    e.preventDefault();
    setCurrentView('thank_you');
  };

  return (
    <div className="mx-auto max-w-[960px] space-y-6">

      {/* ========================================================================= */}
      {/* VIEW 1: REQUESTS LIST (DEFAULT)                                          */}
      {/* ========================================================================= */}
      {currentView === 'list' && (
        <>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold text-navy">My Service Requests</h1>
              <p className="mt-1 text-sm text-muted">Track your active repair jobs, compare provider bids, and view progress.</p>
            </div>
            <Link
              to={ROUTES.createRepairRequest}
              className="inline-block rounded-xl bg-brand px-5 py-2.5 text-center text-sm font-semibold text-white hover:bg-[#1648a0] transition-colors shadow-2xs"
            >
              + Request New Service
            </Link>
          </div>

          {/* Filter Tabs */}
          <div className="flex border-b border-line gap-4">
            <button
              type="button"
              onClick={() => setActiveTab('active')}
              className={`pb-3 text-sm font-bold transition-all cursor-pointer ${
                activeTab === 'active'
                  ? 'border-b-2 border-brand text-brand'
                  : 'text-muted hover:text-navy'
              }`}
            >
              Active Requests (1)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('completed')}
              className={`pb-3 text-sm font-bold transition-all cursor-pointer ${
                activeTab === 'completed'
                  ? 'border-b-2 border-brand text-brand'
                  : 'text-muted hover:text-navy'
              }`}
            >
              Completed / Closed
            </button>
          </div>

          {/* List Content */}
          {activeTab === 'active' ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-line bg-white p-5 sm:p-6 shadow-2xs hover:border-brand transition-all">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-line pb-3.5">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-navy text-sm">{currentRequest.id}</span>
                    {currentRequest.urgent && (
                      <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-danger">
                        Emergency
                      </span>
                    )}
                  </div>
                  <span className="rounded-full bg-brand-light px-3 py-1 text-xs font-semibold text-brand">
                    {providers.length} Offers Received
                  </span>
                </div>

                <div className="mt-3.5 space-y-1">
                  <h3 className="text-lg font-bold text-navy">{currentRequest.service}</h3>
                  <p className="text-sm text-muted">{currentRequest.problem}</p>
                  <p className="text-xs text-muted">📍 Location: {currentRequest.area} · {currentRequest.time}</p>
                </div>

                <div className="mt-4 pt-3.5 border-t border-line flex items-center justify-between flex-wrap gap-3">
                  <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-md border border-emerald-200">
                    ⚡ {providers.length} Providers sent bids · Bidding closes in {currentRequest.biddingClosesIn}
                  </span>
                  <div className="flex gap-2">
                    <Link
                      to={ROUTES.messages}
                      className="rounded-lg border border-line px-4 py-2 text-xs font-semibold text-navy hover:bg-slate-50 transition-colors"
                    >
                      Chat
                    </Link>
                    <button
                      type="button"
                      onClick={() => setCurrentView('offers')}
                      className="rounded-lg bg-brand px-5 py-2 text-xs font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer shadow-2xs"
                    >
                      Compare Offers ({providers.length}) →
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-line bg-white p-8 text-center text-sm text-muted">
              <p>No closed requests in this session.</p>
              <Link to={ROUTES.history} className="mt-2 inline-block font-semibold text-brand hover:underline">
                View Past Completed Jobs in Repair History →
              </Link>
            </div>
          )}
        </>
      )}

      {/* ========================================================================= */}
      {/* VIEW 2: OFFERS COMPARISON VIEW (reqview in prototype)                     */}
      {/* ========================================================================= */}
      {currentView === 'offers' && (
        <div className="space-y-6">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCurrentView('list')}
              className="text-xs font-semibold text-brand hover:underline flex items-center gap-1 cursor-pointer"
            >
              ← Back to My Requests
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-line pb-4">
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold text-navy">Received Offers</h1>
              <p className="mt-1 text-sm text-muted">
                {currentRequest.id} · Providers can send offers until {currentRequest.pricesUntil}
              </p>
            </div>
            <div className="text-xs font-bold text-brand bg-brand-light px-3.5 py-2 rounded-lg border border-brand/20">
              ⏱ Bidding closes in: <span>{currentRequest.biddingClosesIn}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6 items-start">
            
            {/* Left Column: Offers List */}
            <div className="space-y-4">
              
              {/* Site Visit alerts if any */}
              {providers.filter(p => p.hasSiteVisit).map(p => (
                <div key={`sv-${p.id}`} className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-amber-900">🔍 Site Visit Suggested</span>
                    <span className="text-xs font-bold text-navy">Visit Fee: PKR {p.siteVisitFee}</span>
                  </div>
                  <p className="text-xs text-ink">
                    <b>{p.name}:</b> "{p.message}"
                  </p>
                  {!p.siteVisitAccepted ? (
                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleSiteVisit(p.id, true)}
                        className="rounded-lg bg-navy px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#16406b] cursor-pointer"
                      >
                        Accept Visit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSiteVisit(p.id, false)}
                        className="rounded-lg border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-muted hover:bg-slate-50 cursor-pointer"
                      >
                        Decline
                      </button>
                    </div>
                  ) : p.siteVisitAccepted === 'accepted' ? (
                    <p className="text-xs font-semibold text-emerald-700">✓ You accepted site visit. {p.name.split(' ')[0]} will contact you shortly.</p>
                  ) : (
                    <p className="text-xs text-muted">Site visit declined.</p>
                  )}
                </div>
              ))}

              {/* Providers Offers Cards */}
              <div className="space-y-3">
                {providers.map((p) => {
                  const badges = getProviderBadges(p);
                  return (
                    <div
                      key={p.id}
                      className="rounded-xl border border-line bg-white p-5 shadow-2xs hover:border-brand transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="flex items-start gap-4">
                        <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-full bg-navy text-base font-bold text-white shadow-2xs">
                          {p.name.charAt(0)}
                        </div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-base font-bold text-navy">{p.name}</h3>
                            <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                              ✓ Fixly Verified
                            </span>
                            <span className="text-xs text-muted">· {p.trade}</span>
                          </div>

                          <div className="mt-1 flex items-center gap-3 text-xs text-muted flex-wrap">
                            <span className="font-bold text-amber-600">★ {p.rating}</span>
                            <span>({p.reviewsCount} reviews)</span>
                            <span>· {p.jobsCompleted} jobs completed</span>
                            <span>· {p.distance}</span>
                          </div>

                          {/* Comparison Badges */}
                          {badges.length > 0 && (
                            <div className="mt-2 flex gap-1.5 flex-wrap">
                              {badges.map((b, i) => (
                                <span key={i} className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${b.color}`}>
                                  {b.text}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-center border-t sm:border-t-0 border-line pt-3 sm:pt-0 shrink-0 gap-2">
                        <div className="text-left sm:text-right">
                          <span className="text-xs text-muted block">Quoted Price</span>
                          <span className="text-lg font-black text-brand">PKR {p.price.toLocaleString()}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedProvider(p);
                            setCurrentView('offer_detail');
                          }}
                          className="rounded-xl bg-brand px-5 py-2 text-xs font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer shadow-2xs"
                        >
                          View Details & Hire →
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setShowCancelModal(true)}
                  className="text-xs text-muted hover:text-danger underline cursor-pointer"
                >
                  Cancel this service request
                </button>
              </div>

            </div>

            {/* Right Column: Request Details Sidebar */}
            <div className="rounded-xl border border-line bg-white p-5 shadow-2xs space-y-4">
              <h3 className="font-bold text-navy text-sm uppercase tracking-wider border-b border-line pb-2.5">
                Your Service Request
              </h3>
              
              <div className="space-y-3 text-xs">
                <div>
                  <span className="text-muted block">Service:</span>
                  <span className="font-semibold text-navy">{currentRequest.service}</span>
                </div>
                <div>
                  <span className="text-muted block">Problem Description:</span>
                  <span className="text-ink">{currentRequest.problem}</span>
                </div>
                <div>
                  <span className="text-muted block">Area:</span>
                  <span className="font-semibold text-navy">{currentRequest.area}</span>
                </div>
                <div>
                  <span className="text-muted block">Preferred Schedule:</span>
                  <span className="font-semibold text-navy">{currentRequest.preferredSchedule}</span>
                </div>
                <div>
                  <span className="text-muted block">Uploaded Media:</span>
                  <span className="font-semibold text-navy">{currentRequest.photosCount} photos attached</span>
                </div>
              </div>

              <div className="rounded-lg bg-navy-light/50 p-3 text-[11px] text-muted border border-line">
                🔒 <b>Privacy Notice:</b> Providers can only see your general area. Your exact street address and phone number are only revealed after you choose a provider.
              </div>
            </div>

          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 3: OFFER DETAIL & RELIABILITY PROFILE (offer in prototype)           */}
      {/* ========================================================================= */}
      {currentView === 'offer_detail' && selectedProvider && (
        <div className="space-y-6">
          <div>
            <button
              type="button"
              onClick={() => setCurrentView('offers')}
              className="text-xs font-semibold text-brand hover:underline flex items-center gap-1 cursor-pointer"
            >
              ← Back to All Offers
            </button>
          </div>

          {/* Provider Profile Header */}
          <div className="rounded-xl border border-line bg-white p-6 shadow-2xs space-y-6">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-line pb-6">
              <div className="flex items-center gap-4">
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-navy text-2xl font-bold text-white shadow-xs">
                  {selectedProvider.name.charAt(0)}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-xl font-bold text-navy">{selectedProvider.name}</h2>
                    <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                      ✓ Fixly Verified
                    </span>
                  </div>
                  <p className="text-xs text-muted mt-0.5">
                    {selectedProvider.trade} · ★ {selectedProvider.rating} ({selectedProvider.reviewsCount} reviews) · {selectedProvider.jobsCompleted} jobs completed
                  </p>
                </div>
              </div>

              <div className="flex gap-2 w-full sm:w-auto">
                <Link
                  to={ROUTES.messages}
                  className="flex-1 sm:flex-none rounded-xl border border-line px-5 py-2.5 text-center text-xs font-bold text-navy hover:bg-slate-50 transition-colors"
                >
                  💬 Chat
                </Link>
                <button
                  type="button"
                  onClick={() => setShowConfirmModal(true)}
                  className="flex-1 sm:flex-none rounded-xl bg-brand px-6 py-2.5 text-center text-xs font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer shadow-xs"
                >
                  Choose This Provider
                </button>
              </div>
            </div>

            {/* Offer Key Metrics Pills */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="rounded-xl bg-page p-3.5 border border-line">
                <span className="text-xs text-muted block">Quoted Price</span>
                <span className="text-lg font-black text-brand">PKR {selectedProvider.price.toLocaleString()}</span>
              </div>
              <div className="rounded-xl bg-page p-3.5 border border-line">
                <span className="text-xs text-muted block">Estimated Arrival</span>
                <span className="text-sm font-bold text-navy">{selectedProvider.timeSlot}</span>
              </div>
              <div className="rounded-xl bg-page p-3.5 border border-line col-span-2 sm:col-span-1">
                <span className="text-xs text-muted block">Repair Warranty</span>
                <span className="text-sm font-bold text-emerald-700">🛡️ {selectedProvider.warrantyDays} Days Coverage</span>
              </div>
            </div>

            {/* Provider Message */}
            {selectedProvider.message && (
              <div className="rounded-xl bg-blue-50/60 border border-blue-200 p-4">
                <span className="text-xs font-bold text-brand uppercase tracking-wider block mb-1">
                  Provider Message:
                </span>
                <p className="text-sm text-ink italic">"{selectedProvider.message}"</p>
              </div>
            )}

            {/* Provider Reliability Profile Table */}
            <div>
              <h3 className="text-base font-bold text-navy mb-3">Provider Reliability Profile</h3>
              <div className="overflow-x-auto rounded-xl border border-line">
                <table className="w-full text-left text-xs">
                  <thead className="bg-page border-b border-line text-muted font-bold uppercase">
                    <tr>
                      <th className="p-3 w-1/3">Reliability Metric</th>
                      <th className="p-3">Verified Record</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line text-ink">
                    <tr>
                      <td className="p-3 font-semibold text-navy">Completed Jobs</td>
                      <td className="p-3">{selectedProvider.jobsCompleted} successful repairs</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-semibold text-navy">Customer Rating</td>
                      <td className="p-3 text-amber-600 font-bold">★ {selectedProvider.rating} average from {selectedProvider.reviewsCount} customer reviews</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-semibold text-navy">Punctuality</td>
                      <td className="p-3">{selectedProvider.reliability}</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-semibold text-navy">Verified Skills</td>
                      <td className="p-3">{selectedProvider.skills.join(', ')}</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-semibold text-navy">Work History</td>
                      <td className="p-3">{selectedProvider.workHistory.join(' · ')}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* Customer Reviews Section */}
            <div>
              <h3 className="text-base font-bold text-navy mb-3">Recent Customer Reviews</h3>
              <div className="space-y-3">
                {selectedProvider.reviews.map((rev, idx) => (
                  <div key={idx} className="rounded-xl border border-line p-3.5 space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-navy">{rev.name}</span>
                      <span className="text-amber-500 font-bold">{'★'.repeat(rev.stars)}</span>
                    </div>
                    <p className="text-xs text-muted">{rev.service} · {rev.date}</p>
                    <p className="text-xs text-ink pt-1">{rev.text}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Bottom Hire Bar */}
            <div className="pt-4 border-t border-line flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setCurrentView('offers')}
                className="rounded-xl border border-line px-5 py-2.5 text-xs font-bold text-muted hover:bg-slate-50 cursor-pointer"
              >
                Back to Offers
              </button>
              <button
                type="button"
                onClick={() => setShowConfirmModal(true)}
                className="rounded-xl bg-brand px-6 py-2.5 text-xs font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer shadow-xs"
              >
                Hire {selectedProvider.name} (PKR {selectedProvider.price.toLocaleString()})
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 4: ACTIVE JOB TRACKING (5 STAGES) (job in prototype)                 */}
      {/* ========================================================================= */}
      {currentView === 'job_tracking' && selectedProvider && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold text-navy">Live Job Tracking</h1>
              <p className="mt-1 text-sm text-muted">Request #{currentRequest.id} · {currentRequest.service}</p>
            </div>
            <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">
              Active Job
            </span>
          </div>

          {/* 5-Stage Stepper */}
          <div className="rounded-xl border border-line bg-white p-5 shadow-2xs">
            <h3 className="text-xs font-bold text-muted uppercase tracking-wider mb-4">Job Status Progress</h3>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-center text-xs">
              {[
                '1. Provider Confirmed',
                '2. On The Way',
                '3. Provider Arrived',
                '4. Work in Progress',
                '5. Work Completed'
              ].map((stName, idx) => (
                <div
                  key={idx}
                  className={`p-2.5 rounded-lg border font-semibold transition-all ${
                    idx < jobStage
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                      : idx === jobStage
                      ? 'border-brand bg-brand-light text-brand shadow-xs ring-2 ring-brand/20'
                      : 'border-line bg-page text-muted'
                  }`}
                >
                  {idx < jobStage ? `✓ ${stName}` : stName}
                </div>
              ))}
            </div>

            {/* Prototype Stage Simulation Control Pill */}
            <div className="mt-4 pt-3 border-t border-line flex items-center justify-between flex-wrap gap-2 text-xs">
              <span className="text-muted">Interactive Demo Stage Control:</span>
              <div className="flex gap-1.5">
                {[0, 1, 2, 3, 4].map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setJobStage(s)}
                    className={`px-2.5 py-1 rounded text-xs font-bold cursor-pointer transition-colors ${
                      jobStage === s ? 'bg-navy text-white' : 'bg-slate-100 text-ink hover:bg-slate-200'
                    }`}
                  >
                    Stage {s + 1}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6 items-start">
            
            {/* Left: Current Stage Card */}
            <div className="space-y-4">
              
              {/* STAGE 0: Provider Confirmed */}
              {jobStage === 0 && (
                <div className="rounded-xl border border-line bg-white p-6 shadow-2xs space-y-4">
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 font-bold text-lg">
                      ✓
                    </span>
                    <div>
                      <h2 className="text-lg font-bold text-navy">You Selected {selectedProvider.name}</h2>
                      <p className="text-xs text-muted">The provider has confirmed your booking and is preparing equipment.</p>
                    </div>
                  </div>
                  <div className="rounded-lg bg-page p-4 border border-line space-y-2 text-xs">
                    <p className="font-semibold text-navy">Next Step:</p>
                    <p className="text-muted">The provider will leave shortly to reach your location in {currentRequest.area}.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setJobStage(1)}
                    className="rounded-xl bg-brand px-5 py-2.5 text-xs font-bold text-white hover:bg-[#1648a0] cursor-pointer"
                  >
                    Simulate: Provider Leaves & Travels →
                  </button>
                </div>
              )}

              {/* STAGE 1: Provider is On The Way (Map View) */}
              {jobStage === 1 && (
                <div className="rounded-xl border border-line bg-white p-6 shadow-2xs space-y-4">
                  <div>
                    <h2 className="text-lg font-bold text-navy">{selectedProvider.name} is on the way!</h2>
                    <p className="text-xs text-muted">Estimated arrival in approximately 18 minutes.</p>
                  </div>

                  {/* SVG Route Map from Fixly Prototype */}
                  <div className="overflow-hidden rounded-xl border border-line bg-slate-100">
                    <svg className="w-full h-[220px]" viewBox="0 0 400 220" role="img" aria-label={`Map showing ${selectedProvider.name} on the way`}>
                      <rect width="400" height="220" fill="#E8EEF4"/>
                      <path d="M0 70h400M0 150h400M90 0v220M250 0v220M330 0v220" stroke="#fff" strokeWidth="10"/>
                      <path d="M60 190 L90 150 L250 150 L250 70 L330 70" fill="none" stroke="#1D5DC8" strokeWidth="4" strokeDasharray="8 6"/>
                      <circle cx="60" cy="190" r="14" fill="#0B2A4A"/>
                      <text x="60" y="195" textAnchor="middle" fontSize="12" fontFamily="Arial" fill="#fff" fontWeight="bold">
                        {selectedProvider.name.charAt(0)}
                      </text>
                      <path d="M330 70m-9 0a9 9 0 1 1 18 0c0 9-9 20-9 20s-9-11-9-20z" fill="#B42318"/>
                      <text x="330" y="58" textAnchor="middle" fontSize="12" fontFamily="Arial" fill="#1B2433" fontWeight="bold">
                        {currentRequest.area}
                      </text>
                    </svg>
                  </div>
                  <p className="text-xs text-muted">
                    Live GPS simulation: technician is driving along Murree Road toward your sector.
                  </p>

                  <button
                    type="button"
                    onClick={() => setJobStage(2)}
                    className="rounded-xl bg-brand px-5 py-2.5 text-xs font-bold text-white hover:bg-[#1648a0] cursor-pointer"
                  >
                    Simulate: Provider Arrives at Door →
                  </button>
                </div>
              )}

              {/* STAGE 2: Provider Arrived & Identity Check */}
              {jobStage === 2 && (
                <div className="rounded-xl border border-line bg-white p-6 shadow-2xs space-y-4">
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-100 text-brand font-bold text-lg">
                      📍
                    </span>
                    <div>
                      <h2 className="text-lg font-bold text-navy">Provider Has Arrived!</h2>
                      <p className="text-xs text-muted">Please verify the technician's identity before inviting them inside.</p>
                    </div>
                  </div>

                  {reportFlagged && (
                    <div className="rounded-xl border border-red-300 bg-red-50 p-4 text-xs font-semibold text-danger">
                      ⚠️ Your safety report was sent to Fixly Dispatch. Do not allow work to start if you feel unsafe.
                    </div>
                  )}

                  {/* Safety Identity Card */}
                  <div className="rounded-xl border-2 border-brand/30 bg-brand-light/30 p-5 space-y-3">
                    <h3 className="text-xs font-bold text-navy uppercase tracking-wider">
                      Identity Verification Checklist
                    </h3>
                    <div className="flex items-center gap-4">
                      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-navy text-xl font-bold text-white">
                        {selectedProvider.name.charAt(0)}
                      </div>
                      <div className="text-xs space-y-1">
                        <p className="text-sm font-bold text-navy">{selectedProvider.name}</p>
                        <p className="text-muted">Fixly ID: <b className="text-ink">FX-P8821</b></p>
                        <p className="text-emerald-700 font-semibold">✓ Verified CNIC & Background Check on File</p>
                      </div>
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setJobStage(3)}
                      className="rounded-xl bg-brand px-5 py-2.5 text-xs font-bold text-white hover:bg-[#1648a0] cursor-pointer"
                    >
                      ✓ Verify & Allow Work to Start
                    </button>
                    <button
                      type="button"
                      onClick={() => setReportFlagged(true)}
                      className="rounded-xl border border-red-300 bg-white px-4 py-2.5 text-xs font-bold text-danger hover:bg-red-50 cursor-pointer"
                    >
                      Report Identity Mismatch
                    </button>
                  </div>
                </div>
              )}

              {/* STAGE 3: Work in Progress */}
              {jobStage === 3 && (
                <div className="rounded-xl border border-line bg-white p-6 shadow-2xs space-y-4">
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-100 text-amber-700 font-bold text-lg animate-pulse">
                      ⚙️
                    </span>
                    <div>
                      <h2 className="text-lg font-bold text-navy">Work in Progress</h2>
                      <p className="text-xs text-muted">Identity verified. {selectedProvider.name} is currently working on your repair.</p>
                    </div>
                  </div>

                  <div className="rounded-xl border border-line bg-page p-4 space-y-3">
                    <h3 className="text-xs font-bold text-navy uppercase">Initial Diagnosis & Photos</h3>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-lg bg-white border border-line p-3 text-center">
                        <span className="text-2xl">📸</span>
                        <p className="text-xs font-semibold text-navy mt-1">Before Repair Photo</p>
                        <p className="text-[11px] text-muted">Uploaded by technician</p>
                      </div>
                      <div className="rounded-lg bg-white border border-line p-3 text-center">
                        <span className="text-2xl">🔍</span>
                        <p className="text-xs font-semibold text-navy mt-1">Inspection Note</p>
                        <p className="text-[11px] text-muted">Refrigerant low; coils cleaned</p>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setJobStage(4)}
                    className="rounded-xl bg-brand px-5 py-2.5 text-xs font-bold text-white hover:bg-[#1648a0] cursor-pointer"
                  >
                    Simulate: Provider Marks Completed →
                  </button>
                </div>
              )}

              {/* STAGE 4: Work Completed */}
              {jobStage === 4 && (
                <div className="rounded-xl border border-line bg-white p-6 shadow-2xs space-y-5">
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 font-bold text-lg">
                      ✓
                    </span>
                    <div>
                      <h2 className="text-lg font-bold text-navy">Your Provider Marked the Job as Completed</h2>
                      <p className="text-xs text-muted">Please inspect the repair before approving final payment.</p>
                    </div>
                  </div>

                  {/* Summary & Proof Cards */}
                  <div className="rounded-xl border border-line bg-page p-4 space-y-3 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted">Work Summary:</span>
                      <span className="font-semibold text-navy text-right">{selectedProvider.workSummary}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted">Final Amount:</span>
                      <span className="font-black text-brand text-sm">PKR {selectedProvider.price.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted">Warranty Included:</span>
                      <span className="font-bold text-emerald-700">{selectedProvider.warrantyDays} Days Fixly Warranty</span>
                    </div>
                  </div>

                  {/* Before / After Photo Proof */}
                  <div>
                    <h3 className="text-xs font-bold text-navy uppercase mb-2">Repair Proof Photos</h3>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-lg border border-line bg-white p-3 text-center">
                        <div className="h-24 bg-slate-100 rounded flex items-center justify-center text-xs text-muted font-medium">
                          [ Before Photo ]
                        </div>
                        <span className="text-xs font-semibold text-navy mt-1.5 block">Before Repair</span>
                      </div>
                      <div className="rounded-lg border border-line bg-white p-3 text-center">
                        <div className="h-24 bg-emerald-50 rounded flex items-center justify-center text-xs text-emerald-700 font-medium">
                          [ After Photo - Repaired ]
                        </div>
                        <span className="text-xs font-semibold text-emerald-700 mt-1.5 block">After Repair</span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 flex flex-col sm:flex-row gap-3">
                    <button
                      type="button"
                      onClick={() => setCurrentView('payment')}
                      className="flex-1 rounded-xl bg-brand py-3 text-center text-xs font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer shadow-xs"
                    >
                      Yes, Job is Complete (Proceed to Payment) →
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowProblemModal(true)}
                      className="rounded-xl border border-red-300 px-4 py-3 text-xs font-bold text-danger hover:bg-red-50 cursor-pointer"
                    >
                      There is a problem
                    </button>
                  </div>
                </div>
              )}

            </div>

            {/* Right: Selected Provider Sidebar */}
            <div className="rounded-xl border border-line bg-white p-5 shadow-2xs space-y-4">
              <div className="flex items-center gap-3 border-b border-line pb-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-navy text-sm font-bold text-white">
                  {selectedProvider.name.charAt(0)}
                </div>
                <div>
                  <h3 className="text-sm font-bold text-navy">{selectedProvider.name}</h3>
                  <p className="text-xs text-emerald-700 font-semibold">✓ Fixly Verified</p>
                  <p className="text-xs text-muted">★ {selectedProvider.rating} · {selectedProvider.jobsCompleted} jobs</p>
                </div>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted">Agreed Price:</span>
                  <span className="font-bold text-brand">PKR {selectedProvider.price.toLocaleString()}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Time Slot:</span>
                  <span className="font-semibold text-navy">{selectedProvider.timeSlot}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Location:</span>
                  <span className="font-semibold text-navy text-right">{currentRequest.area}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Warranty:</span>
                  <span className="font-semibold text-emerald-700">{selectedProvider.warrantyDays} Days</span>
                </div>
              </div>

              <div className="pt-2 border-t border-line flex gap-2">
                <Link
                  to={ROUTES.messages}
                  className="flex-1 rounded-lg border border-line py-2 text-center text-xs font-bold text-navy hover:bg-slate-50"
                >
                  💬 Chat
                </Link>
                <button
                  type="button"
                  onClick={() => alert(`Calling ${selectedProvider.name} at 0300-1234567...`)}
                  className="flex-1 rounded-lg bg-navy py-2 text-center text-xs font-bold text-white hover:bg-[#16406b] cursor-pointer"
                >
                  📞 Call
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 5: PAYMENT RECORDING (pay in prototype)                              */}
      {/* ========================================================================= */}
      {currentView === 'payment' && selectedProvider && (
        <div className="space-y-6">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCurrentView('job_tracking')}
              className="text-xs font-semibold text-brand hover:underline flex items-center gap-1 cursor-pointer"
            >
              ← Back to Job Tracking
            </button>
          </div>

          <div className="rounded-xl border border-line bg-white p-6 shadow-2xs space-y-6 max-w-[650px] mx-auto">
            <div className="border-b border-line pb-4">
              <h1 className="text-2xl font-bold text-navy">Payment Recording</h1>
              <p className="mt-1 text-xs text-muted">
                Fixly tracks payment directly between you and {selectedProvider.name}.
              </p>
            </div>

            {/* Job Summary */}
            <div className="rounded-xl bg-page p-4 border border-line space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-muted">Service Completed:</span>
                <span className="font-semibold text-navy">{currentRequest.service}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Provider:</span>
                <span className="font-semibold text-navy">{selectedProvider.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Final Amount:</span>
                <span className="font-bold text-brand text-sm">PKR {selectedProvider.price.toLocaleString()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Payment Status:</span>
                <span className={`font-bold ${isPaid ? 'text-emerald-700' : 'text-amber-600'}`}>
                  {isPaid ? '✓ Paid & Confirmed' : 'Pending Payment'}
                </span>
              </div>
            </div>

            <form onSubmit={handlePaySubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-navy uppercase tracking-wider">
                  Amount Paid (PKR)
                </label>
                <input
                  type="number"
                  value={paymentAmount}
                  onChange={(e) => setPaymentAmount(Number(e.target.value))}
                  disabled={isPaid}
                  className="mt-1.5 w-full rounded-lg border border-line px-3.5 py-2.5 text-sm font-bold text-ink outline-none focus:border-brand disabled:bg-slate-50"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-navy uppercase tracking-wider mb-2">
                  Select Payment Method
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {['Cash', 'JazzCash', 'Easypaisa', 'Bank Transfer'].map((m) => (
                    <button
                      key={m}
                      type="button"
                      disabled={isPaid}
                      onClick={() => setPaymentMethod(m)}
                      className={`p-3 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                        paymentMethod === m
                          ? 'border-brand bg-brand-light text-brand shadow-xs'
                          : 'border-line bg-white text-muted hover:border-slate-400'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              {!isPaid ? (
                <button
                  type="submit"
                  className="w-full rounded-xl bg-brand py-3 text-center text-sm font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer shadow-xs"
                >
                  I Paid PKR {Number(paymentAmount).toLocaleString()} via {paymentMethod}
                </button>
              ) : (
                <div className="space-y-4">
                  <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-center">
                    <span className="text-emerald-800 font-bold text-sm">✓ Payment Recorded Successfully!</span>
                    <p className="text-xs text-muted mt-1">Receipt generated. Now leave a review for {selectedProvider.name}.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCurrentView('rating')}
                    className="w-full rounded-xl bg-brand py-3 text-center text-sm font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer shadow-xs"
                  >
                    Rate Your Service Provider →
                  </button>
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 6: SERVICE RATING & REVIEW (rate in prototype)                       */}
      {/* ========================================================================= */}
      {currentView === 'rating' && selectedProvider && (
        <div className="space-y-6 max-w-[600px] mx-auto">
          <div className="rounded-xl border border-line bg-white p-6 shadow-2xs space-y-6">
            <div className="text-center space-y-1">
              <h1 className="text-2xl font-bold text-navy">How was your service?</h1>
              <p className="text-xs text-muted">
                Rate your experience with <b>{selectedProvider.name}</b> for {currentRequest.service}
              </p>
            </div>

            {/* Interactive Star Rating */}
            <div className="flex justify-center gap-2 pt-2">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  onClick={() => setUserRating(star)}
                  className="text-4xl transition-transform hover:scale-110 cursor-pointer focus:outline-none"
                >
                  {star <= userRating ? '★' : '☆'}
                </button>
              ))}
            </div>
            <p className="text-center text-xs font-bold text-amber-600">
              {userRating === 5 && 'Outstanding Service!'}
              {userRating === 4 && 'Very Good Service'}
              {userRating === 3 && 'Average Experience'}
              {userRating === 2 && 'Below Expectations'}
              {userRating === 1 && 'Unsatisfactory'}
            </p>

            {/* Review Comment Textarea */}
            <div>
              <label className="block text-xs font-bold text-navy uppercase tracking-wider mb-1.5">
                Feedback Comments (Optional)
              </label>
              <textarea
                rows={3}
                value={userComment}
                onChange={(e) => setUserComment(e.target.value)}
                placeholder="What did you like about the technician's work, punctuality, and behavior?"
                className="w-full rounded-xl border border-line p-3 text-xs text-ink outline-none focus:border-brand"
              />
            </div>

            <button
              type="button"
              onClick={handleRatingSubmit}
              className="w-full rounded-xl bg-brand py-3 text-center text-sm font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer shadow-xs"
            >
              Submit Rating & Complete
            </button>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 7: THANK YOU & COMPLETED CONFIRMATION (thanks in prototype)          */}
      {/* ========================================================================= */}
      {currentView === 'thank_you' && (
        <div className="space-y-6 max-w-[550px] mx-auto text-center py-8">
          <div className="rounded-2xl border border-line bg-white p-8 shadow-md space-y-4">
            <span className="flex h-16 w-16 mx-auto items-center justify-center rounded-full bg-emerald-100 text-3xl font-bold text-emerald-700">
              ✓
            </span>
            <h1 className="text-2xl font-bold text-navy">Thank You!</h1>
            <p className="text-sm text-muted">
              Your rating and payment confirmation have been recorded. Your job warranty is now active.
            </p>

            <div className="pt-4 flex flex-col sm:flex-row gap-3">
              <Link
                to={ROUTES.history}
                className="flex-1 rounded-xl bg-brand py-3 text-center text-xs font-bold text-white hover:bg-[#1648a0] transition-colors"
              >
                View in Repair History →
              </Link>
              <button
                type="button"
                onClick={() => {
                  setCurrentView('list');
                  setSelectedProvider(null);
                }}
                className="flex-1 rounded-xl border border-line py-3 text-center text-xs font-bold text-navy hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Back to Requests
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 1: CONFIRM PROVIDER SELECTION                                      */}
      {/* ========================================================================= */}
      {showConfirmModal && selectedProvider && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-[460px] rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <h2 className="text-lg font-bold text-navy border-b border-line pb-3">
              Confirm Provider Selection
            </h2>
            <p className="text-xs text-muted">
              You are about to hire <b>{selectedProvider.name}</b> for this job.
            </p>

            <div className="rounded-xl bg-page p-4 border border-line space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-muted">Selected Provider:</span>
                <span className="font-bold text-navy">{selectedProvider.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Quoted Price:</span>
                <span className="font-bold text-brand">PKR {selectedProvider.price.toLocaleString()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Arrival Time:</span>
                <span className="font-semibold text-navy">{selectedProvider.timeSlot}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Warranty:</span>
                <span className="font-bold text-emerald-700">{selectedProvider.warrantyDays} Days</span>
              </div>
            </div>

            <p className="text-[11px] text-muted">
              Once confirmed, your contact number and exact address will be shared with the provider so they can travel to you.
            </p>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="flex-1 rounded-xl border border-line py-2.5 text-xs font-semibold text-muted hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmProvider}
                className="flex-1 rounded-xl bg-brand py-2.5 text-xs font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer"
              >
                Confirm Booking
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: REPORT A PROBLEM                                                 */}
      {/* ========================================================================= */}
      {showProblemModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-[460px] rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <h2 className="text-lg font-bold text-navy border-b border-line pb-3">
              Report an Issue with this Job
            </h2>
            <p className="text-xs text-muted">
              Fixly Support will step in to help resolve any dispute or quality issue.
            </p>

            <div className="space-y-2">
              {[
                'Work is incomplete or unsatisfactory',
                'Technician asked for extra unquoted money',
                'Damaged item or property',
                'Other reason'
              ].map((reason, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    alert('Your complaint has been submitted to Fixly Customer Protection.');
                    setShowProblemModal(false);
                  }}
                  className="w-full p-3 rounded-xl border border-line text-left text-xs font-semibold text-ink hover:border-danger hover:bg-red-50/50 transition-colors cursor-pointer"
                >
                  ⚠️ {reason}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowProblemModal(false)}
              className="w-full rounded-xl border border-line py-2 text-xs font-semibold text-muted hover:bg-slate-50 cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 3: CANCEL REQUEST                                                   */}
      {/* ========================================================================= */}
      {showCancelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-[420px] rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <h2 className="text-lg font-bold text-navy border-b border-line pb-3">
              Cancel Service Request
            </h2>
            <p className="text-xs text-muted">
              Are you sure you want to cancel this request? All received provider bids will be discarded.
            </p>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                className="flex-1 rounded-xl border border-line py-2.5 text-xs font-semibold text-muted hover:bg-slate-50 cursor-pointer"
              >
                Keep Request
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowCancelModal(false);
                  setCurrentView('list');
                }}
                className="flex-1 rounded-xl bg-danger py-2.5 text-xs font-bold text-white hover:bg-red-700 cursor-pointer"
              >
                Yes, Cancel Request
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
