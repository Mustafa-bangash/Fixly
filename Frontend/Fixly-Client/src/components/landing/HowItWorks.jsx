import { Link } from 'react-router-dom';
import { ROUTES } from '../../utils/routes.js';

const steps = [
  ['Describe your problem', 'Describe the work and share your location.', 'M4 20h4L21 7l-4-4L4 16zM14 6l4 4'],
  ['Compare offers', 'Compare prices, provider profiles and customer reviews.', 'M3 4h7v16H3zM14 4h7v16h-7zM5 8h3m8 0h3'],
  ['Choose and book', 'Select a provider and track the job in My Bookings.', 'M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M9 15l2 2 4-4'],
];

export default function HowItWorks() {
  return (
    <section className="mx-auto max-w-[1240px] px-4 py-10 sm:px-5 lg:py-14">
      <h2 className="text-2xl font-semibold tracking-tight text-navy lg:text-3xl">How Fixly works</h2>
      <ol className="mt-8 mb-4 grid gap-8 md:grid-cols-3">
        {steps.map(([title, description, path], index) => (
          <li key={title}>
            <svg aria-hidden="true" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" className="mb-3 text-brand">
              <path d={path} />
            </svg>
            <h3 className="text-lg text-balance font-semibold text-navy lg:text-xl">{index + 1}. {title}</h3>
            <p className="mt-2 max-w-sm text-base leading-relaxed text-muted">{description}</p>
          </li>
        ))}
      </ol>
      <Link to={ROUTES.how} className="inline-flex items-center gap-2 py-3 text-base font-semibold text-brand underline-offset-4 hover:underline focus-visible:underline">
        See the full process
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 12h16m-7-7 7 7-7 7" />
        </svg>
      </Link>
    </section>
  );
}
