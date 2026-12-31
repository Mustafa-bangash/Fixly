import { useLayoutEffect, useRef } from 'react';
import CustomerBack from '../common/CustomerBack.jsx';
import { ROUTES } from '../../utils/routes.js';
import { useLocation, useNavigate } from 'react-router-dom';
import PrivacyPolicyPage from '../../pages/PrivacyPolicyPage.jsx';
import TermsAndConditionsPage from '../../pages/TermsAndConditionsPage.jsx';
import { LegalSections } from './LegalPage.jsx';

function PolicyDialog({ title, introduction, metadata, sections }) {
  const dialog = useRef(null);
  const navigate = useNavigate();
  const { pathname, search, hash } = useLocation();
  const customer = pathname === ROUTES.signup;
  const dismiss = () => customer ? navigate({ pathname, search, hash }, { replace: true }) : navigate(-1);

  function wrapFocus(event) {
    if (event.key !== 'Tab') return;
    const controls = event.currentTarget.querySelectorAll('button, a[href], [tabindex="0"]');
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey ? event.target === first : event.target === last) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }

  useLayoutEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    const top = window.scrollY;
    root.style.overflow = 'hidden';
    element.showModal();
    return () => {
      element.close();
      root.style.overflow = previousOverflow;
      trigger?.focus({ preventScroll: true });
      window.scrollTo(0, top);
    };
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby="policy-title" onKeyDown={wrapFocus} onCancel={event => {
      event.preventDefault();
      dismiss();
    }} className="fixed inset-0 m-auto max-h-[calc(100dvh-1rem)] w-[min(46rem,calc(100%-1rem))] max-w-none flex-col overflow-hidden rounded-2xl border border-line bg-white text-ink backdrop:bg-navy/50 open:flex sm:max-h-[88dvh]">
      {customer && <CustomerBack className="ml-4 mt-4 sm:ml-8" onClick={dismiss}>Back to registration</CustomerBack>}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line py-3 pr-2 pl-4 sm:py-4 sm:pr-5 sm:pl-8">
        <h2 id="policy-title" className="text-xl font-semibold tracking-tight text-navy sm:text-2xl">{title}</h2>
        {!customer && <button type="button" onClick={dismiss} aria-label="Close" className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-navy hover:bg-page">
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" strokeLinecap="round" strokeWidth="2">
            <path d="M5 5l14 14M19 5 5 19" />
          </svg>
        </button>}
      </div>
      <article tabIndex={0} aria-label={title} className="overflow-y-auto overscroll-contain px-4 py-5 text-base leading-[1.7] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-navy sm:px-8 sm:py-7">
        <p>{introduction}</p>
        <p className="mt-3 text-[15px] text-muted">{metadata}</p>
        <LegalSections sections={sections} />
      </article>
      {!customer && <div className="flex shrink-0 justify-end border-t border-line px-4 py-3 sm:px-8 sm:py-4">
        <button type="button" onClick={dismiss} className="min-h-12 w-full cursor-pointer rounded-lg bg-navy px-5 py-3 font-semibold text-white hover:underline sm:w-auto">
          Back to registration
        </button>
      </div>}
    </dialog>
  );
}

export default function RegistrationPolicy({ policy, role }) {
  return policy === 'terms'
    ? <TermsAndConditionsPage role={role} presentation={PolicyDialog} />
    : <PrivacyPolicyPage presentation={PolicyDialog} />;
}
