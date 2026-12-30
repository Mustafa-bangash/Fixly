import { Link } from 'react-router-dom';
import { ROUTES } from '../../utils/routes.js';

export default function CallToAction() {
  return (
    <section className="bg-white text-navy">
      <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-5 px-4 py-10 sm:px-5 lg:py-12">
        <h2 className="text-2xl font-semibold tracking-tight lg:text-3xl">Ready to get it fixed?</h2>
        <Link to={ROUTES.createRepairRequest} className="rounded-lg bg-brand px-6 py-3 text-base font-semibold text-white hover:bg-navy">Get a service</Link>
      </div>
    </section>
  );
}
