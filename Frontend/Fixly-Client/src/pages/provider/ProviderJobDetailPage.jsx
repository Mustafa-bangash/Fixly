import { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ROUTES } from '../../utils/routes.js';

const MOCK_ACTIVE_JOBS = [
  { id: 'J-1042', title: 'Kitchen sink pipe leaking', cat: 'Plumber', cust: 'Sana A.', addr: 'House 21, Street 7, Satellite Town, Rawalpindi', amount: 3500, scheduledFor: 'Tomorrow, 10:00 AM', warranty: 30, stage: 1 },
  { id: 'J-1047', title: 'AC not cooling', cat: 'AC', cust: 'Nadia S.', addr: 'House 40, Gulraiz Housing, Rawalpindi', amount: 4200, scheduledFor: 'Today, 3:00 PM', warranty: 90, stage: 0 },
];

const STEPS = [
  { label: 'Accepted', description: 'Bid accepted by customer' },
  { label: 'On the Way', description: 'Provider is heading to the location' },
  { label: 'Arrived', description: 'Provider has arrived on site' },
  { label: 'Work Started', description: 'Work is in progress' },
  { label: 'Work Completed', description: 'Job successfully completed' },
];

const STAGE_ACTIONS = [
  'I am on the Way',
  'I have Arrived',
  'Start Work',
  'Mark as Completed',
];

const CAT_ICON = {
  AC: '❄️',
  Electrician: '⚡',
  Plumber: '🔧',
  Appliance: '🏠',
  Carpenter: '🪚',
  Painter: '🎨',
  Cleaning: '🧹',
};

export default function ProviderJobDetailPage() {
  const { id } = useParams();
  const jobData = MOCK_ACTIVE_JOBS.find((j) => j.id === id);

  const [stage, setStage] = useState(jobData?.stage ?? 0);

  if (!jobData) {
    return (
      <div className="space-y-8">
        <Link
          to={ROUTES.providerRequests}
          className="inline-flex items-center gap-2 text-sm font-semibold text-brand hover:underline"
        >
          ← Back to Active Jobs
        </Link>
        <div className="rounded-xl border border-line bg-white p-10 shadow-2xs text-center">
          <p className="text-2xl mb-3">🔍</p>
          <h2 className="text-xl font-bold text-navy">Job not found</h2>
          <p className="mt-2 text-muted text-sm">The job ID "{id}" does not exist or is no longer active.</p>
        </div>
      </div>
    );
  }

  const advanceStage = () => {
    if (stage < STEPS.length - 1) setStage((s) => s + 1);
  };

  return (
    <div className="space-y-8">
      {/* Back Link */}
      <Link
        to={ROUTES.providerRequests}
        className="inline-flex items-center gap-2 text-sm font-semibold text-brand hover:underline"
      >
        ← Back to Active Jobs
      </Link>

      {/* Title */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-muted">{jobData.id}</p>
          <h1 className="mt-0.5 text-2xl font-bold text-navy">{jobData.title}</h1>
        </div>
        <span className="rounded-full bg-brand-light px-3 py-1 text-xs font-semibold text-brand">
          {CAT_ICON[jobData.cat]} {jobData.cat}
        </span>
      </div>

      {/* Main 2-column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-6 items-start">

        {/* Progress Tracker */}
        <div className="rounded-xl border border-line bg-white p-5 shadow-2xs space-y-6">
          <h2 className="text-xl font-bold text-navy">Job Progress</h2>

          <ol className="relative border-l-2 border-line ml-3 space-y-0">
            {STEPS.map((step, i) => {
              const isDone = i < stage;
              const isCurrent = i === stage;
              const isFuture = i > stage;
              return (
                <li key={step.label} className="mb-8 ml-6 last:mb-0">
                  {/* Circle */}
                  <span
                    className={`absolute -left-[13px] flex h-6 w-6 items-center justify-center rounded-full border-2 text-xs font-bold transition-colors ${
                      isDone
                        ? 'border-brand bg-brand text-white'
                        : isCurrent
                        ? 'border-navy bg-navy text-white'
                        : 'border-line bg-white text-muted'
                    }`}
                  >
                    {isDone ? '✓' : i + 1}
                  </span>

                  <div className={`pl-1 ${isFuture ? 'opacity-40' : ''}`}>
                    <p className={`text-sm font-bold ${isCurrent ? 'text-navy' : isDone ? 'text-brand' : 'text-muted'}`}>
                      {step.label}
                    </p>
                    <p className="text-xs text-muted mt-0.5">{step.description}</p>
                  </div>
                </li>
              );
            })}
          </ol>

          {/* Action Button */}
          <div className="pt-2 border-t border-line">
            {stage < STEPS.length - 1 ? (
              <button
                type="button"
                onClick={advanceStage}
                className="rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1648a0] transition-colors cursor-pointer"
              >
                {STAGE_ACTIONS[stage]}
              </button>
            ) : (
              <div className="rounded-xl border border-line bg-green-50 p-4 flex items-center gap-3">
                <span className="text-xl">🎉</span>
                <div>
                  <p className="text-sm font-bold text-green-700">Job Completed</p>
                  <p className="text-xs text-green-600 mt-0.5">Awaiting customer payment confirmation.</p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Job Details Panel */}
        <div className="rounded-xl border border-line bg-white p-5 shadow-2xs space-y-4">
          <h2 className="text-base font-bold text-navy border-b border-line pb-3">Job Details</h2>

          <div className="space-y-3">
            <div>
              <p className="text-xs font-semibold text-muted uppercase tracking-wide">Customer</p>
              <p className="mt-0.5 text-sm font-semibold text-navy flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-navy text-white text-xs font-bold">
                  {jobData.cust.charAt(0)}
                </span>
                {jobData.cust}
              </p>
            </div>

            <div>
              <p className="text-xs font-semibold text-muted uppercase tracking-wide">Address</p>
              {stage >= 0 ? (
                <p className="mt-0.5 text-sm text-navy">{jobData.addr}</p>
              ) : (
                <p className="mt-0.5 text-sm text-muted italic">Revealed after acceptance</p>
              )}
            </div>

            <div>
              <p className="text-xs font-semibold text-muted uppercase tracking-wide">Scheduled For</p>
              <p className="mt-0.5 text-sm font-semibold text-navy">📅 {jobData.scheduledFor}</p>
            </div>

            <div>
              <p className="text-xs font-semibold text-muted uppercase tracking-wide">Amount</p>
              <p className="mt-0.5 text-lg font-bold text-navy">PKR {jobData.amount.toLocaleString()}</p>
            </div>

            <div>
              <p className="text-xs font-semibold text-muted uppercase tracking-wide">Warranty</p>
              <p className="mt-0.5 text-sm text-navy">{jobData.warranty} days</p>
            </div>

            <div>
              <p className="text-xs font-semibold text-muted uppercase tracking-wide">Current Status</p>
              <span className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                stage === STEPS.length - 1
                  ? 'bg-green-100 text-green-700'
                  : 'bg-brand-light text-brand'
              }`}>
                {STEPS[stage].label}
              </span>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}
