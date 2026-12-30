import { useEffect, useState } from 'react';
import { getServiceCategories } from '../../api/repairRequestApi.js';
import { approvedServiceCategories } from '../../utils/serviceCategories.js';
import { useNavigate } from 'react-router-dom';
import ServicePhoto from '../common/ServicePhoto.jsx';
import { SERVICES } from './landingContent.js';
import { ROUTES } from '../../utils/routes.js';

// The 8 service tiles on the landing page
export default function Services() {
  const navigate = useNavigate();

  const [categories, setCategories] = useState(null);
  useEffect(() => {
    let active = true;
    getServiceCategories().then(result => {
      if (active) setCategories(approvedServiceCategories(result.categories));
    }).catch(() => {
      // Request creation can resolve an approved service name if the catalog is offline.
      if (active) setCategories(null);
    });
    return () => { active = false; };
  }, []);

  const services = SERVICES.flatMap(service => {
    const category = categories?.find(item => item.name === service.code);
    if (categories && !category) return [];
    return [{ ...service, query: category ? { categoryId: category.id } : { service: service.code } }];
  });

  return (
    <section id="services" className="bg-page">
      <div className="mx-auto max-w-[1240px] px-4 py-9 sm:px-5 lg:py-12">
        <h2 className="text-2xl font-semibold tracking-tight text-navy lg:text-3xl">What can we help you with?</h2>
        <p className="mt-2 mb-6 text-base text-muted">
          {services.length ? 'Choose the service you need to get started.' : 'No service categories are currently available.'}
        </p>
        <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:gap-6 md:grid-cols-4">
          {services.map(service => (
            <button key={service.code} type="button"
              onClick={() => navigate(`${ROUTES.createRepairRequest}?${new URLSearchParams(service.query)}`)}
              className="group flex cursor-pointer flex-col rounded-xl text-left text-base leading-snug font-semibold text-navy hover:text-brand focus-visible:text-brand focus-visible:outline-offset-4 lg:text-lg [&_img]:aspect-[5/3]">
              {service.code === 'Water Tank Cleaning' ? (
                <img src="/services/rooftop-tank.webp" alt="Stainless steel water storage tank on a rooftop"
                  loading="lazy" decoding="async" width="600" height="400" className="block w-full rounded-xl object-cover" />
              ) : (
                <ServicePhoto name={service.code} size="tile" />
              )}
              <span className="mt-3 flex w-full items-start justify-between gap-1 group-hover:underline underline-offset-4">
                {service.label}
                <svg aria-hidden="true" className="shrink-0 lg:mt-0.5" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 12h16m-7-7 7 7-7 7" />
                </svg>
              </span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
