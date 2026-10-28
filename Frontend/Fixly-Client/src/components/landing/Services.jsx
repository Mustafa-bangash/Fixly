import { useEffect, useState } from 'react';
import { getServiceCategories } from '../../api/repairRequestApi.js';
import { approvedServiceCategories } from '../../utils/serviceCategories.js';
import { useNavigate } from 'react-router-dom';
import ImagePlaceholder from '../common/ImagePlaceholder.jsx';
import { SERVICES } from './landingContent.js';
import { ROUTES } from '../../utils/routes.js';

// The 8 service tiles on the landing page
export default function Services() {
  const navigate = useNavigate();

  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    getServiceCategories().then(result => {
      if (!Array.isArray(result.categories)) throw new Error('Invalid categories');
      if (active) setCategories(approvedServiceCategories(result.categories));
    }).catch(() => { if (active) setError('Unable to load services. Please try again.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [attempt]);
  const availableServices = SERVICES.flatMap(service => {
    const category = categories.find(item => item.name === service.code);
    return category ? [{ ...service, categoryId: category.id }] : [];
  });
  const startService = categoryId => {
    navigate(`${ROUTES.createRepairRequest}?categoryId=${encodeURIComponent(categoryId)}`);
  };

  return (
    <section>
      <h2
        id="services"
        className="mt-7 mb-4 scroll-mt-20 text-[20px] font-bold text-navy"
      >
        Services
      </h2>
      {loading && <p role="status" className="mb-4 text-sm text-muted">Loading services...</p>}
      {error && <div role="alert" className="mb-4 text-sm text-danger">{error} <button type="button" className="font-semibold text-brand hover:underline" onClick={() => { setError(''); setLoading(true); setAttempt(value => value + 1); }}>Try again</button></div>}
      {!loading && !error && !availableServices.length && <p className="mb-4 text-sm text-muted">No service categories are currently available.</p>}
      <div className="grid grid-cols-2 gap-5 tablet:grid-cols-4">
        {availableServices.map((service) => (
          <button
            key={service.code}
            type="button"
            onClick={() => startService(service.categoryId)}
            className="cursor-pointer text-left transition-transform hover:-translate-y-1 focus-visible:outline-2 focus-visible:outline-navy"
          >
            <ImagePlaceholder
              src={service.image}
              alt={service.imageAlt}
              ratio="3/2"
              label={service.imageAlt}
            />
            <b className="mt-2 block text-[17px] text-navy font-semibold">
              {service.label}
            </b>
          </button>
        ))}
      </div>
    </section>
  );
}
