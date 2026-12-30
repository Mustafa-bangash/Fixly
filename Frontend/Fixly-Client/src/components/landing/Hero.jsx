import { Link } from 'react-router-dom';
import { ROUTES } from '../../utils/routes.js';
import arrival from '../../assets/images/Friendly Fixly Technician at the Door.webp';

export default function Hero() {
  return (
    <section className="mx-auto grid max-w-[1240px] items-center gap-7 px-4 py-8 sm:px-5 md:grid-cols-2 md:py-12 lg:gap-14">
      <div>
        <h1 className="text-[clamp(2.25rem,5vw,3.5rem)] leading-[1.1] font-bold tracking-tight text-navy">
          Home repairs,<br />made simple.
        </h1>
        <p className="mt-5 max-w-[29rem] text-base leading-relaxed text-muted lg:text-lg">
          Tell us what needs fixing. Compare offers from local professionals and choose who to hire.
        </p>
        <Link to={ROUTES.createRepairRequest} className="mt-6 inline-flex items-center gap-4 rounded-lg bg-brand px-6 py-3 text-base font-semibold text-white hover:bg-navy">
          Get a service
        </Link>
        <p className="mt-4 flex items-center gap-2 text-sm text-muted sm:text-base">
          <svg aria-hidden="true" className="shrink-0" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" />
            <circle cx="12" cy="10" r="2.5" />
          </svg>
          Serving Islamabad and Rawalpindi
        </p>
      </div>
      <img src={arrival} alt="A Fixly technician greeting a customer at the front door" fetchPriority="high"
        className="aspect-[3/2] w-full rounded-2xl object-cover object-top md:aspect-[6/5] lg:aspect-[3/2]" />
    </section>
  );
}
