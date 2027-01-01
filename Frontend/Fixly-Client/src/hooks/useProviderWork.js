import { useEffect, useState } from 'react';
import api from '../api/axiosInstance.js';
import { getMyProfile } from '../api/profileApi.js';
import { getTechnicianVerificationStatus } from '../api/technicianDocumentApi.js';
import { listBookings } from '../api/bookingApi.js';
import { listProviderBids } from '../api/providerBidApi.js';
import { claimActions } from '../utils/warrantyClaims.js';
import { formatPKR } from '../utils/paymentMoney.js';

async function providerSettings(owner, signal) {
  const { profile } = await getMyProfile(signal);
  const settings = profile?.providerProfile;
  if (profile?.id !== owner || profile.role !== 'PROVIDER' || !Array.isArray(settings?.skills)) throw new Error('Profile unavailable');
  const skills = settings.skills.map(skill => skill.verificationStatus);
  const eligible = profile.isVerified && settings.isVerified && skills.includes('APPROVED') &&
    ['Islamabad', 'Rawalpindi'].includes(settings.serviceCity);
  return { skills, verified: settings.isVerified, emergency: eligible ? settings.emergencyAvailable : null };
}

async function verification(profile) {
  const { skills, verified } = profile;
  if (!skills.length) return { label: 'Add your service skills', section: 'skills' };
  if (skills.includes('REJECTED')) return { label: 'Review rejected skills', section: 'skills' };
  if (verified) return null;
  const { verification: { documents, interview, verificationState } } = await getTechnicianVerificationStatus();
  if (interview?.status === 'SCHEDULED' && Date.parse(interview.scheduledAt) > Date.now()) return { label: 'Review scheduled interview', section: 'interview' };
  if (verificationState?.documentUploadsBlocked) return null;
  if (documents.some(d => d.status === 'CORRECTION_REQUIRED')) return { label: 'Correct verification documents', section: 'verification' };
  if (['CNIC_FRONT', 'CNIC_BACK', 'POLICE_VERIFICATION_CERTIFICATE'].some(type =>
    !documents.some(d => d.documentType === type))) return { label: 'Upload missing documents', section: 'verification' };
  return null;
}

// These list endpoints have no aggregate for pending bids or actionable jobs.
async function collect(load, key) {
  const first = await load(1);
  const rows = [...first[key]];
  for (let page = 2; page <= first.pagination.totalPages; page++) {
    const next = await load(page);
    if (next.pagination.total !== first.pagination.total) throw new Error('List changed');
    rows.push(...next[key]);
  }
  if (new Set(rows.map(row => row.id)).size !== first.pagination.total) throw new Error('Incomplete list');
  return rows;
}

async function activeBookings(signal) {
  const groups = await Promise.all(['IN_PROGRESS', 'CONFIRMED'].map(status =>
    collect(page => listBookings('provider', { page, status, signal }), 'bookings')));
  const jobs = groups.flat();
  if (new Set(jobs.map(job => job.id)).size !== jobs.length) throw new Error('Booking changed');
  return jobs;
}

async function pendingBids(signal) {
  const bids = await collect(page => listProviderBids(page, signal), 'bids');
  return bids.filter(b => b.status === 'PENDING' && ['OPEN', 'BIDDING_CLOSED'].includes(b.request.status)).length;
}

async function earnings(signal) {
  const { data } = await api.get('/provider/bookings/earnings', { params: { status: 'pending', page: 1 }, signal });
  if (typeof data?.summary?.total !== 'string' || !/^\d+\.\d{2}$/.test(data.summary.total)) throw new Error('Invalid earnings');
  return data;
}

async function paymentActions(data, signal) {
  // Pending can mean either party. Check the most recent settlements individually.
  const actions = await Promise.all(data.payments.slice(0, 5).map(async row => {
    const { data: { payment } } = await api.get('/provider/bookings/' + encodeURIComponent(row.bookingId) + '/payment', { signal });
    if (!payment.managed || payment.status !== 'Not Paid') return;
    if (payment.proposal ? payment.proposal.role !== 'CUSTOMER' : payment.confirmations.includes('PROVIDER')) return;
    return { ...row, label: payment.proposal ? 'Review revised amount' : 'Review cash settlement' };
  }));
  return actions.filter(Boolean);
}

async function warrantyActions(signal) {
  // The destination paginates by booking and cannot deep-link to a provider claim.
  for (let page = 1; ; page++) {
    const { data } = await api.get('/provider/warranty-claims', { params: { page }, signal });
    if (data.warranties.some(w => w.claims.some(c => claimActions('provider', c).length))) return page;
    if (!Number.isSafeInteger(data.pagination?.totalPages) || data.pagination.page !== page) throw new Error('Invalid warranty pagination');
    if (page >= data.pagination.totalPages) return null;
  }
}

export function useProviderWork(owner) {
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!owner) return;
    let controller;
    function load() {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      function save(fields) {
        if (!signal.aborted) setResult(old => old?.owner === owner && !old.blocked ? { ...old, ...fields } : old);
      }
      setResult(old => old?.owner === owner && !old.blocked ? { ...old, failed: false } : { owner });
      async function read(key, request, followUp) {
        try {
          const value = await request();
          if (signal.aborted) return;
          save({ [key]: value });
          followUp?.(value);
        } catch (error) {
          const status = error.response?.status;
          if (status === 401 || (key === 'profile' && status === 403)) {
            if (!signal.aborted) setResult({ owner, blocked: true });
          } else {
            const related = key === 'profile' ? { verification: null } : key === 'earnings' ? { payments: null } : {};
            save({ [key]: null, ...related, failed: true });
          }
        }
      }
      void read('profile', () => providerSettings(owner, signal), profile =>
        read('verification', () => verification(profile)));
      void read('jobs', () => activeBookings(signal));
      void read('completed', async () => (await listBookings('provider', { page: 1, status: 'COMPLETED', signal })).pagination.total);
      void read('bids', () => pendingBids(signal));
      void read('earnings', () => earnings(signal), data =>
        read('payments', () => paymentActions(data, signal)));
      void read('warranty', () => warrantyActions(signal));
    }
    const refresh = () => { if (document.visibilityState === 'visible') load(); };
    load();
    window.addEventListener('focus', refresh);
    const timer = setInterval(refresh, 60000);
    return () => {
      controller.abort();
      window.removeEventListener('focus', refresh);
      clearInterval(timer);
    };
  }, [owner, attempt]);
  if (!owner || result?.owner !== owner) return null;
  return { ...result, revenue: result.earnings && formatPKR(result.earnings.summary.total).replace(/\.00$/, ''),
    retry: () => setAttempt(n => n + 1) };
}
