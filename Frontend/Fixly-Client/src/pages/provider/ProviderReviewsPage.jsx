import { useSelector } from 'react-redux';
import ProviderReviewList from '../../components/reviews/ProviderReviewList.jsx';
import { selectCurrentUser } from '../../store/authSlice.js';

export default function ProviderReviewsPage() {
  const user = useSelector(selectCurrentUser);
  return (
    <section className="mx-auto max-w-3xl space-y-5 rounded-xl border border-line bg-white p-5">
      <h1 className="text-2xl font-bold text-navy">Ratings &amp; Reviews</h1>
      {user && <ProviderReviewList key={user.id} />}
    </section>
  );
}
