import { Link, useLocation } from 'react-router-dom';
import { complaintLink } from '../../utils/complaints.js';
export default function ComplaintLink({ role, type, id, returnState }) {
  const { state, pathname } = useLocation();
  const origin = role === 'customer' ? { ...state, ...returnState, tracking: pathname?.endsWith('/tracking') } : undefined;
  return <Link state={origin} to={complaintLink(role, type, id)} className="inline-flex min-h-10 items-center text-sm font-semibold text-brand underline-offset-4 hover:underline">Submit a private complaint</Link>;
}
