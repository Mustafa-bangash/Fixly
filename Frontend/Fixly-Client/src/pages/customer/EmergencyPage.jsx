import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ROUTES } from '../../utils/routes.js';

const guides = [
  {
    type: 'ELECTRICAL_SPARK',
    title: 'Electrical sparks or burning smell',
    icon: 'M14 2 4 14h7l-1 8 10-12h-7z',
    service: 'Electrician',
    action: 'Request Urgent Electrician',
    steps: [
      'Move everyone away from the sparks or burning smell. Keep children and pets away.',
      'If you see smoke or flames, get out, stay out and call 1122 from safety.',
      'Leave the power shutoff to responders if the main switch is wet, damaged or near the hazard.',
    ],
    warnings: [
      'Never use water on an electrical fire.',
      'Do not touch exposed wires, hot sockets or nearby wet surfaces.',
      'Do not use the faulty equipment again until an electrician has checked it.',
    ],
  },
  {
    type: 'GAS_LEAK',
    title: 'Gas smell or leak',
    icon: 'M12 2c1 6-8 8-8 13a8 8 0 0 0 16 0c0-3-1-6-4-8 0 2-1 3-2 4 1-4 0-7-2-9Z M12 14c0 2-3 3-3 5a3 3 0 0 0 6 0c0-2-2-3-3-5Z',
    action: 'Request Urgent Repair',
    steps: [
      'Get everyone outside into fresh air immediately. Move well away from the building.',
      'From a safe distance, call 1122 and notify your gas supplier.',
      'Stay outside until emergency responders say it is safe to return.',
    ],
    warnings: [
      'Do not use a phone, smoke or light matches or lighters near the leak.',
      'Do not switch lights or appliances on or off. A spark can ignite gas.',
      'Do not delay leaving to open windows or reach a valve. Never try to repair a pipe or cylinder yourself.',
    ],
  },
  {
    type: 'FLOODING',
    title: 'Flooding or water near wiring',
    icon: 'M12 2c-2 3-5 6-5 9a5 5 0 0 0 10 0c0-3-3-6-5-9Z M2 20q2-2 5 0t5 0 5 0 5 0',
    service: 'Plumber',
    action: 'Request Urgent Plumbing Help',
    steps: [
      'Move people and pets to higher, dry ground without crossing floodwater.',
      'For a burst pipe, shut off the water only if you can do so safely from a dry place.',
      'Ask a qualified electrician to isolate the power and check the wiring before power is restored.',
    ],
    warnings: [
      'Stay out of standing water. Submerged wires or cords can make it live.',
      'Do not touch plugs, switches or appliances with wet hands or while standing in water.',
      'Do not go back for electronics or valuables. Move belongings higher only if safe before water reaches them.',
    ],
  },
];

function icon(path, style = '') {
  return <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={'shrink-0 ' + style}>
    <path d={path} />
  </svg>;
}

function Instructions({ title, items, warning = false }) {
  return <div>
    <h3 className="text-lg font-semibold text-navy">{title}</h3>
    <ul className="mt-3 space-y-3">
      {items.map(item => <li key={item} className="flex items-start gap-2.5">
        {warning ? icon('m6 6 12 12M6 18 18 6', 'mt-0.5 size-5 text-danger')
          : icon('m4 12 5 5L20 6', 'mt-0.5 size-5 text-green-700')}
        <span>{item}</span>
      </li>)}
    </ul>
  </div>;
}

export default function EmergencyPage() {
  const navigate = useNavigate();
  // Wait for an explicit choice so an unrelated hazard never gets a default repair.
  const { state } = useLocation();
  const [selected, setSelected] = useState(guides.find(guide => guide.type === state?.emergencyType) ?? null);

  function requestRepair() {
    const params = new URLSearchParams({ emergencyType: selected.type });
    if (selected.service) params.set('service', selected.service);
    navigate(ROUTES.createRepairRequest + '?' + params);
  }

  return (
    <div className="mx-auto max-w-[900px] space-y-5 text-base leading-6 text-ink sm:space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight text-navy sm:text-4xl">Emergency assistance</h1>

      <section aria-labelledby="safety-title" className="grid items-center gap-x-6 gap-y-3 rounded-2xl border border-red-200 bg-red-50 p-4 sm:p-6 md:grid-cols-[1fr_auto]">
        <div>
          <h2 id="safety-title" className="flex items-center gap-2 text-lg font-bold text-danger">
            {icon('M10.3 4a2 2 0 0 1 3.4 0l8 14A2 2 0 0 1 20 21H4a2 2 0 0 1-1.7-3zM12 9v5m0 3v.2')}
            Your safety comes first
          </h2>
          <p className="mt-2">If there’s fire, smoke, a gas leak or danger of collapse, leave immediately if you can do so safely.
            {' '}<strong>Call 1122 from a safe place.</strong> Never use a phone near a gas leak.</p>
        </div>
        <a href="tel:1122" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-danger px-6 font-bold text-white hover:bg-red-900 focus-visible:outline-offset-4">
          {icon('M6 3H4a2 2 0 0 0-2 2c1 9 8 16 17 17a2 2 0 0 0 2-2v-3l-5-2-2 2a16 16 0 0 1-7-7l2-2-2-5Z')}
          Call 1122
        </a>
        <p className="text-sm leading-5 md:col-span-2">Fixly arranges repairs. A repair request does not contact or replace emergency services.</p>
      </section>

      <section aria-labelledby="hazard-title">
        <h2 id="hazard-title" className="mb-3 text-lg font-semibold text-navy">What’s happening?</h2>
        <div role="group" aria-labelledby="hazard-title" className="grid auto-rows-fr gap-3 sm:grid-cols-3">
          {guides.map(guide => {
            const active = selected === guide;
            return <button key={guide.type} type="button" aria-pressed={active} aria-controls="safety-guide"
              onClick={() => setSelected(guide)}
              className="flex min-h-16 items-center gap-3 rounded-xl border border-line bg-white p-3 text-left font-semibold leading-snug text-navy hover:border-navy/50 focus-visible:outline-offset-4 aria-pressed:border-navy aria-pressed:bg-navy-light aria-pressed:ring-1 aria-pressed:ring-navy sm:flex-wrap sm:justify-between sm:p-4 lg:flex-nowrap">
              {icon(guide.icon)}
              <span className="flex-1 sm:order-last sm:basis-full lg:order-none lg:basis-0">{guide.title}</span>
              <span aria-hidden="true" className={'grid size-5 shrink-0 place-items-center rounded-full ' + (active ? 'bg-navy text-white' : 'border border-slate-400')}>
                {active && icon('m4 12 5 5L20 6', 'size-4')}
              </span>
            </button>;
          })}
        </div>
      </section>

      <div id="safety-guide">
        <p className="sr-only" role="status">{selected && 'Safety guidance for ' + selected.title + ' is shown below.'}</p>
        {selected && <>
          <section aria-label={selected.title} className="grid gap-5 rounded-2xl border border-line bg-white p-4 sm:p-6 md:grid-cols-2 md:gap-8">
            <Instructions title="What to do" items={selected.steps} />
            <Instructions title="What to avoid" items={selected.warnings} warning />
          </section>
          <section className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-5">
            <div>
              <h2 className="text-lg font-semibold text-navy">Need professional repair assistance?</h2>
              <p className="mt-1 text-muted">Request an urgent repair once the situation is safe.</p>
            </div>
            <button type="button" onClick={requestRepair} className="min-h-12 rounded-lg bg-brand px-5 py-3 font-semibold text-white hover:bg-navy max-sm:w-full">
              {selected.action}
            </button>
          </section>
        </>}
      </div>
    </div>
  );
}
