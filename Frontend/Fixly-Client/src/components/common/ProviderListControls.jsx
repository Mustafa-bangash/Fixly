export function ProviderActions({ name, children }) {
  return <details name="provider-options" className="relative shrink-0"
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
    }}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        event.currentTarget.open = false;
        event.currentTarget.querySelector('summary').focus();
      }
    }}>
    <summary aria-label={'More actions for ' + name}
      className="grid size-11 cursor-pointer list-none place-items-center rounded-lg text-navy hover:bg-page [&::-webkit-details-marker]:hidden">
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
        <circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" />
      </svg>
    </summary>
    <div className="absolute right-0 z-10 w-56 max-w-[calc(100vw-5rem)] rounded-lg border border-line bg-white p-1 shadow-md [&_a]:flex [&_a]:min-h-11 [&_a]:rounded-md [&_a]:px-3 [&_a]:text-navy [&_a:hover]:bg-page">
      {children}
    </div>
  </details>;
}

export function ProviderTabs({ label, tabs, tab, counts, setTab, setPage }) {
  const count = Object.keys(tabs).length;
  const columns = count === 5
    ? 'grid-cols-6 max-sm:[&>button]:col-span-2 max-sm:[&>button:nth-last-child(-n+2)]:col-span-3 sm:grid-cols-[auto_auto_auto_auto_auto]'
    : count === 3
    ? 'grid-cols-[1fr_1.25fr_1fr] sm:grid-cols-[auto_auto_auto]'
    : 'grid-cols-[0.65fr_1.1fr_1.25fr_1fr] sm:grid-cols-[auto_auto_auto_auto]';
  return <div role="group" aria-label={label} className={'grid gap-1 rounded-xl bg-navy-light p-1 sm:w-fit ' + columns}>
    {Object.entries(tabs).map(([key, title]) => <button key={key} type="button" aria-pressed={key === tab}
      className="group flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-lg px-1 py-1.5 text-xs font-bold text-muted hover:text-navy aria-pressed:bg-white aria-pressed:text-navy min-[375px]:text-sm sm:flex-row sm:gap-2 sm:px-5 lg:px-6"
      onClick={() => { setTab(key); setPage?.(1); }}>
      {title}{counts && <span className="min-w-5 rounded-full bg-navy/[0.06] px-1.5 text-xs font-semibold leading-5 group-aria-pressed:bg-navy group-aria-pressed:text-white">
        {counts[key]}
      </span>}
    </button>)}
  </div>;
}
