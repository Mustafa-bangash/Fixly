import { Link } from 'react-router-dom';
import { complaintLink } from '../../utils/complaints.js';
export default function ComplaintLink({ role, type, id }) {
  return <Link to={complaintLink(role, type, id)} className="inline-flex min-h-10 items-center text-sm font-semibold text-brand underline-offset-4 hover:underline">Submit a private complaint</Link>;
}
