import { Link } from 'react-router-dom';

export default function CustomerBack({ to, children, className = '', ...props }) {
  const Control = to ? Link : 'button';
  return (
    <Control {...(to ? { to } : { type: 'button' })} {...props}
      className={`inline-flex min-h-11 w-fit max-w-full shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-line bg-white px-3 py-2 text-left text-sm font-medium leading-5 text-navy no-underline hover:border-navy/40 hover:bg-page active:bg-navy-light focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy disabled:cursor-not-allowed disabled:opacity-50 print:hidden ${className}`}>
      <svg aria-hidden="true" className="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 12H4m7-7-7 7 7 7" />
      </svg>
      {children}
    </Control>
  );
}
