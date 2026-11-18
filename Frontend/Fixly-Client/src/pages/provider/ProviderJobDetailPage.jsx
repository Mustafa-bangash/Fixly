import { Link } from 'react-router-dom';
import { ROUTES } from '../../utils/routes.js';

export default function ProviderJobDetailPage() {
  return (
    <div className="space-y-8">
      <Link to={ROUTES.providerRequests} className="inline-flex items-center gap-2 text-sm font-semibold text-brand hover:underline">
        ← Back to Available Jobs
      </Link>
      <div className="rounded-xl border border-line bg-white p-10 text-center shadow-2xs">
        <h1 className="text-xl font-bold text-navy">Request details</h1>
        <p className="mt-2 text-sm text-muted">Request details aren’t available here yet.</p>
      </div>
    </div>
  );
}
