import { Link } from 'react-router-dom';
import ServicePhoto from '../../components/common/ServicePhoto.jsx';

const pending = {
  AWAITING_COMPLETION: 'Coverage starts after a successful repair is completed and both parties confirm payment.',
  AWAITING_PAYMENT: 'Both you and the provider must confirm payment and resolve any payment concerns before coverage starts.',
};
const format = new Intl.DateTimeFormat('en-PK', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' });

function remainingTime(ms) {
  if (!(ms > 0)) return null;
  const days = Math.floor(ms / 86400000);
  const hours = Math.floor(ms / 3600000) % 24;
  const minutes = Math.floor(ms / 60000);
  if (!days && !hours) return minutes ? `${minutes} min left` : 'Less than a minute left';
  return [days && `${days} day${days === 1 ? '' : 's'}`, hours && `${hours} hr`].filter(Boolean).join(' ') + ' left';
}

export default function CustomerWarrantySummary({ item, returnState, canClaim, expanded, toggle, empty }) {
  const { warranty, legacy, legacyWarranty, serviceName } = item;
  const { status, expiresAt } = legacy ? legacyWarranty : warranty;
  const start = legacy ? legacyWarranty.issuedAt : warranty.activatedAt;
  const active = status === 'ACTIVE';
  const tone = active ? 'text-emerald-900 bg-emerald-50' : pending[status] ? 'text-amber-900 bg-amber-50' : 'text-navy bg-page';
  const duration = !legacy && warranty.durationDays > 0 ? `${warranty.durationDays} days` : null;
  const terms = [duration, !legacy && warranty.coverage === 'WORKMANSHIP_ONLY' && 'Workmanship only'].filter(Boolean);
  const remaining = active && !legacy && remainingTime(warranty.remainingMilliseconds);
  return <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
    <div className="flex min-w-0 flex-1 items-start gap-3 sm:gap-4 [&>img]:size-16 sm:[&>img]:size-20">
      <ServicePhoto name={serviceName} />
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="text-base font-semibold sm:text-lg">{serviceName || 'Service warranty'}</h2>
          <span className={`rounded-md px-2 py-1 text-xs font-semibold ${tone}`}>{status[0] + status.slice(1).toLowerCase().replaceAll('_', ' ')}</span>
        </div>
        {terms.length > 0 && <p>{terms.join(' · ')}</p>}
        {legacy && <p>Historical warranty · New claims unavailable</p>}
        {!legacy && pending[status] && <p className="text-muted">{pending[status]}</p>}
        {start && (!active || legacy) && <p className="text-muted">{legacy ? 'Issued' : 'Activated'} {format.format(new Date(start))} PKT</p>}
        {expiresAt && <p>{status === 'EXPIRED' ? 'Expired' : 'Expires'} {format.format(new Date(expiresAt))} PKT{remaining && <span className="font-medium text-emerald-900"> · {remaining}</span>}</p>}
        {empty && <p className="text-muted">No claims submitted</p>}
      </div>
    </div>
    <div className="flex flex-wrap gap-2 sm:shrink-0 sm:flex-col-reverse lg:flex-row">
      <Link state={returnState} to={`/bookings/${item.bookingId}`} className="inline-flex min-h-11 flex-1 items-center justify-center whitespace-nowrap rounded-lg border border-navy/40 px-3 font-semibold hover:bg-page">View booking</Link>
      {canClaim && <button type="button" aria-expanded={expanded} onClick={toggle} className="min-h-11 flex-1 whitespace-nowrap rounded-lg bg-brand px-3 font-semibold text-white hover:bg-navy">Submit a claim</button>}
    </div>
  </div>;
}
