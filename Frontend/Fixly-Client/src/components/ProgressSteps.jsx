const stateLabels = {
  completed: 'Completed',
  current: 'Current step',
  recorded: 'Recorded',
  upcoming: 'Upcoming',
  unavailable: 'Unavailable',
};

function reached(state) {
  return state === 'completed' || state === 'current' || state === 'recorded';
}

export default function ProgressSteps({ label, steps, wrap = false }) {
  return (
    <nav aria-label={label} className={`rounded-xl border border-line bg-white px-3 py-4 sm:px-6 ${wrap ? '@container' : ''}`}>
      <ol className={wrap
        ? 'grid grid-cols-2 gap-y-4 @lg:grid-cols-4 @3xl:grid-cols-7'
        : 'flex items-start'}>
        {steps.map(({ label: stepLabel, state }, index) => (
          <li key={stepLabel} aria-current={state === 'current' ? 'step' : undefined}
            className={`relative flex flex-1 flex-col items-center gap-2 text-center ${wrap ? 'min-w-0' : ''}`}>
            {index > 0 && (
              <span aria-hidden="true" className={`absolute right-1/2 top-4 h-px w-full
                ${wrap && index % 2 === 0 ? 'hidden @lg:block' : ''}
                ${wrap && index % 4 === 0 ? '@lg:hidden @3xl:block' : ''}
                ${!wrap && reached(steps[index - 1].state) && reached(state) ? 'bg-brand' : 'bg-line'}`}>
                {wrap && reached(steps[index - 1].state) && reached(state) &&
                  <span className="tracking-progress-fill block h-full w-full bg-brand" />}
              </span>
            )}
            <span aria-hidden="true" className={`relative z-10 flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold ${reached(state) ? 'bg-brand text-white' : 'bg-page text-muted ring-1 ring-line'}
              ${wrap && state === 'current' ? 'ring-4 ring-brand-light tracking-current-step' : ''}`}>
              {state === 'completed' ? (wrap ? <span className="tracking-checkmark">✓</span> : '✓') : index + 1}
            </span>
            <span className={`text-[11px] font-semibold sm:text-sm ${reached(state) ? 'text-navy' : 'text-muted'} ${wrap ? 'max-w-full wrap-break-word px-1' : ''}`}>
              {stepLabel}<span className={wrap ? 'block font-normal' : 'sr-only'}>{wrap ? stateLabels[state] : ` — ${stateLabels[state].toLowerCase()}`}</span>
            </span>
          </li>
        ))}
      </ol>
    </nav>
  );
}
