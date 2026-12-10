import { useEffect, useState } from 'react';
import { warrantyPresentation } from '../utils/warranty.js';

export default function WarrantyDetails({ warranty }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const view = warrantyPresentation(warranty, now);
  return <section aria-label="Workmanship warranty" className="space-y-1 rounded-xl border border-line p-4 text-sm">
    <h3 className="font-semibold text-navy">Workmanship warranty</h3>
    <p role="status">{view.status}</p>
    <p>Duration: {warranty?.durationDays ?? 0} days</p>
    <p>Coverage: {warranty?.durationDays ? 'Workmanship only' : 'No Warranty'}</p>
    <p>Activation: {view.activation}</p><p>Expiry: {view.expiry}</p>
    <p>Remaining: {view.remaining}</p>
  </section>;
}
