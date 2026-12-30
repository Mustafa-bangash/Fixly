const benefits = [
  ['Chat before booking', 'Message providers to clarify what their offer covers.', 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2ZM7 9h10M7 13h6'],
  ['Confirm your provider’s identity', 'Match the person at your door to the provider photo in your booking.', 'M12 3 3 6v6q0 6 9 10 9-4 9-10V6ZM8 12l3 3 5-6'],
  ['Track payment confirmation', 'Pay your provider directly and see when both sides have confirmed payment.', 'M5 3h14v18l-3-2-4 2-4-2-3 2ZM9 8h6m-6 4h6'],
];

export default function TrustSection() {
  return (
    <section className="bg-page">
      <div className="mx-auto max-w-[1240px] px-4 py-10 sm:px-5 lg:py-14">
        <h2 className="text-2xl font-semibold tracking-tight text-navy lg:text-3xl">Choose with confidence</h2>
        <dl className="mt-8 grid gap-8 md:grid-cols-3">
          {benefits.map(([title, text, path]) => (
            <div key={title}>
              <dt className="text-lg text-balance font-semibold text-navy lg:text-xl">
                <svg aria-hidden="true" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" className="mb-3 text-brand">
                  <path d={path} />
                </svg>
                {title}
              </dt>
              <dd className="mt-2 max-w-sm text-base leading-relaxed text-muted">{text}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
