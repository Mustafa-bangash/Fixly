import { Link } from 'react-router-dom';
import ProviderPerformancePanel from '../../components/performance/ProviderPerformancePanel.jsx';
import { ROUTES } from '../../utils/routes.js';

export default function ProviderPerformancePage() {
  return <div className="space-y-6">
    <Link to={ROUTES.providerDashboard} className="text-sm font-semibold text-brand underline">← Back to dashboard</Link>
    <div>
      <h1 className="text-2xl font-bold text-navy">Your Performance</h1>
      <p className="mt-2 text-sm text-muted">Understand your lifetime score, ratings and repair outcomes.</p>
    </div>
    <ProviderPerformancePanel detailed />
  </div>;
}
