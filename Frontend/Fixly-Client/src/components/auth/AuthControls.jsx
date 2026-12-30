export const inputStyle = 'min-h-12 w-full rounded-lg border border-muted bg-white px-3.5 py-3 text-base text-ink placeholder:text-muted focus:outline-2 focus:outline-offset-2 focus:outline-brand aria-invalid:border-danger aria-invalid:focus:outline-danger';
export const secondaryLink = 'inline-flex min-h-11 items-center font-semibold text-navy underline underline-offset-4 hover:text-brand';

export const submitStyle = 'mt-3 min-h-12 w-full cursor-pointer rounded-lg bg-brand px-4 py-3 font-semibold text-white hover:bg-navy active:bg-navy/90 disabled:cursor-wait disabled:bg-navy';

export function PasswordToggle({ visible, onToggle, label = 'password' }) {
  return (
    <button type="button" aria-label={`${visible ? 'Hide' : 'Show'} ${label}`} onClick={onToggle}
      className="absolute top-1/2 right-1 flex size-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-page hover:text-navy focus-visible:outline-offset-[-2px]">
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {visible ? (
          <path d="M3 3l18 18M9 5.5a10 10 0 0 1 3-.5c6.5 0 10 7 10 7a17 17 0 0 1-3 4M6 7C3.5 9 2 12 2 12s3.5 7 10 7a10 10 0 0 0 5-1.4M10 10a3 3 0 0 0 4 4" />
        ) : (
          <>
            <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
            <circle cx="12" cy="12" r="3" />
          </>
        )}
      </svg>
    </button>
  );
}
