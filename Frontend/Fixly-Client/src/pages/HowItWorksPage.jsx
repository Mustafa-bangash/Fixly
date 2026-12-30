import { Link } from 'react-router-dom';
import { ROUTES } from '../utils/routes.js';

const steps = [
  {
    title: 'Describe the problem',
    description: 'Choose a service, tell us what needs fixing and add your location. Include at least one photo or a video.',
    icon: 'M4 20h4L21 7l-4-4L4 16zM14 6l4 4',
  },
  {
    title: 'Compare offers',
    description: 'Standard requests accept bids for up to 48 hours. Emergency requests have a separate deadline. Compare prices, arrival estimates and available ratings and reviews.',
    icon: 'M3 4h7v16H3zM14 4h7v16h-7zM5 8h3m8 0h3',
  },
  {
    title: 'Choose your provider',
    description: 'Check the provider’s profile and message them to ask what the price covers. Select an eligible offer to book the job.',
    icon: 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2ZM7 9h10M7 13h6',
  },
  {
    title: 'Manage your repair',
    description: 'Follow progress in My Bookings. When the provider arrives, check their photo and confirm their identity before work starts.',
    icon: 'M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M9 15l2 2 4-4',
  },
  {
    title: 'Pay and leave a review',
    description: 'Pay the provider in cash. You both confirm payment in Fixly. After the job is complete, you can rate and review the provider.',
    icon: 'M5 3h14v18l-3-2-4 2-4-2-3 2ZM9 8h6m-6 4h6',
  },
];

export default function HowItWorksPage() {
  return (
    <div className="mx-auto grid max-w-[1240px] items-start gap-9 px-4 py-9 sm:px-5 md:py-12 lg:grid-cols-[2fr_3fr] lg:gap-14 lg:py-16">
      <div>
        <h1 className="text-[clamp(2.25rem,4vw,3rem)] leading-[1.1] font-bold tracking-tight text-navy">
          How Fixly works
        </h1>
        <p className="mt-4 max-w-md text-base leading-relaxed text-muted lg:text-lg">
          From your first request to the final payment, here’s how to book and manage a repair.
        </p>
        <Link to={ROUTES.createRepairRequest} className="mt-6 inline-flex rounded-lg bg-brand px-6 py-3 text-base font-semibold text-white hover:bg-navy">
          Get a service
        </Link>
      </div>
      <ol className="max-w-3xl">
        {steps.map(({ title, description, icon }, index) => (
          <li key={title} className="relative flex gap-4 pb-8 last:pb-0 sm:gap-6 before:absolute before:inset-y-0 before:left-6 before:border-l before:border-line last:before:hidden">
            <span className="relative flex size-12 shrink-0 items-center justify-center rounded-full bg-page text-brand">
              <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
                <path d={icon} />
              </svg>
            </span>
            <div>
              <h2 className="text-lg font-semibold text-navy sm:text-xl">
                <span className="mb-1 block text-sm font-semibold text-brand">Step {index + 1}</span>
                {title}
              </h2>
              <p className="mt-2 max-w-[62ch] text-base leading-relaxed text-muted">{description}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
