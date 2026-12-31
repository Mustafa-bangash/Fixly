import { useSelector } from 'react-redux';
import { selectCurrentUser, selectIsAuthenticated } from '../store/authSlice.js';
import { useSearchParams } from 'react-router-dom';
import LegalPage from '../components/legal/LegalPage.jsx';

const customerTerms = [
  {
    id: 'customer-account',
    title: 'Registration and accurate information',
    content: (
      <p>To request a service, register a customer account with a valid Pakistani mobile number and accurate contact information. Keep your property address and repair descriptions truthful and up to date.</p>
    ),
  },
  {
    id: 'customer-requests',
    title: 'Requests and choosing a provider',
    content: (
      <>
        <p>Choose a service, describe the problem and give the service location in Islamabad or Rawalpindi. Include at least one photo or a video when you submit your request.</p>
        <p>Eligible providers can send offers with a price, an estimated arrival time and any workmanship warranty they offer. Arrival times are estimates. You decide which eligible offer to accept after comparing prices, available reviews and job history. Accepting an offer creates a booking.</p>
      </>
    ),
  },
  {
    id: 'customer-identity',
    title: 'Safety and identity checks',
    content: (
      <p>Before granting entry, confirm that the person who arrives matches the assigned provider’s name and photo in Fixly. If they do not match, refuse entry and immediately report the identity mismatch to Fixly through your booking.</p>
    ),
  },
  {
    id: 'customer-payment',
    title: 'Direct payments and receipts',
    content: (
      <>
        <p>Once the work is completed to your satisfaction, pay the provider directly. Fixly records cash payments. You and the provider each confirm the amount in the booking.</p>
        <p>Fixly does not deduct hidden convenience charges from customers. Any replacement parts or hardware bought on your behalf must be supported by an authentic merchant receipt.</p>
      </>
    ),
  },
  {
    id: 'customer-cancellation',
    title: 'Cancellation and site visit fees',
    content: (
      <>
        <p>You can cancel a standard request while it is open and before the bidding deadline. Emergency requests can also be cancelled after bidding closes. In both cases, cancellation through the request is available only before you accept an offer or a booking is created.</p>
        <p>The terms allow cancellation without penalty before dispatch. This does not give you an in-app cancellation option for a confirmed booking.</p>
        <p>For an agreed inspection to diagnose a complex fault, a travel fee may apply only if clearly stated in the accepted bid. The standard amount in these terms is PKR 500. Fixly does not automatically arrange a separate site visit or apply this fee.</p>
      </>
    ),
  },
  {
    id: 'customer-reviews',
    title: 'Reviews and complaints',
    content: (
      <>
        <p>After the job is marked complete, please rate the provider from 1 to 5 stars and give honest feedback. Defamatory, abusive or fraudulent reviews are prohibited and may result in account termination.</p>
        <p>You can submit a complaint about an offer or booking and follow its progress in Complaints &amp; Disputes.</p>
      </>
    ),
  },
];

const providerTerms = [
  {
    id: 'provider-verification',
    title: 'Identity and skill verification',
    content: (
      <>
        <p>Provide authentic Pakistani CNIC details, a working Pakistani phone number and evidence of your trade or skills. Verification includes both sides of your CNIC and a police verification certificate.</p>
        <p>Falsified identity documents or registration on someone else’s behalf will result in an immediate permanent ban and legal reporting.</p>
      </>
    ),
  },
  {
    id: 'provider-pricing',
    title: 'Bids, pricing and payment',
    content: (
      <>
        <p>Your bid is a binding price proposal for the stated work. Do not demand arbitrary surcharges or raise the price without authorization. If you discover another fault on site, explain it and obtain the customer’s approval before doing additional billable work.</p>
        <p>Customers pay you directly. For cash payments, you and the customer each confirm the amount in Fixly.</p>
      </>
    ),
  },
  {
    id: 'provider-conduct',
    title: 'Arrival and professional conduct',
    content: (
      <>
        <p>Arrival estimates are optional for standard bids and required for emergency bids. You must arrive at the agreed time.</p>
        <p>Maintain high standards of safety, respect and cleanliness in the customer’s home or office. Fixly does not tolerate harassment, unprofessional conduct or damage to customer property.</p>
      </>
    ),
  },
  {
    id: 'provider-warranty',
    title: 'Workmanship warranties',
    content: (
      <p>You may offer a workmanship warranty with your bid. If you do, you must honor covered claims. If the same repair fails during the warranty period, you must inspect it again and correct the problem without charging additional labor fees.</p>
    ),
  },
  {
    id: 'provider-delegation',
    title: 'No subcontracting',
    content: (
      <p>As the verified provider whose offer the customer accepted, you must personally perform or supervise the job. You must not send unverified third parties or unregistered workers in your place.</p>
    ),
  },
  {
    id: 'provider-restrictions',
    title: 'Account restrictions and disputes',
    content: (
      <>
        <p>Fixly reserves the right to suspend or permanently deactivate provider accounts for repeated cancellations, overcharging, harassment of customers, poor completion records or attempts to bypass Fixly’s safety procedures.</p>
        <p>You can review cases involving your account in Complaints &amp; Disputes.</p>
      </>
    ),
  },
];

const signedInCustomerTerms = [...customerTerms, {
  id: 'service-photography',
  title: 'Service photography',
  content: (
    <p className="[&_a]:underline [&_a]:underline-offset-4">
      The Water Tank Cleaning photograph is adapted from{' '}
      <a href="https://commons.wikimedia.org/wiki/File:Abdul_cleaning_up_the_water_tank_(12541119054).jpg">“Abdul cleaning up the water tank”</a>{' '}
      by Julien Harneis. The original and the cropped, resized version are licensed under{' '}
      <a href="https://creativecommons.org/licenses/by-sa/2.0/">CC BY-SA 2.0</a>. No endorsement is implied.
    </p>
  ),
}];

export default function TermsAndConditionsPage({ presentation: Presentation = LegalPage, role }) {
  const customer = useSelector(state => selectIsAuthenticated(state) && selectCurrentUser(state)?.role === 'CUSTOMER');
  const [params, setParams] = useSearchParams();
  const provider = (role ?? params.get('role')) === 'provider';

  function selectRole(role) {
    const next = new URLSearchParams(params);
    if (role === 'provider') next.set('role', role);
    else next.delete('role');
    setParams(next);
  }

  return (
    <Presentation
      title="Terms & Conditions"
      introduction={provider
        ? 'These terms apply to verified tradespeople, technicians and specialist contractors offering services through Fixly.'
        : 'These terms apply to individuals, households and businesses hiring repair and maintenance services through Fixly.'}
      metadata={<>Last updated <time dateTime="2026-10">October 2026</time> · Islamabad &amp; Rawalpindi, Pakistan</>}
      sections={provider ? providerTerms : customer && !role ? signedInCustomerTerms : customerTerms}
    >
      <fieldset className="mt-6">
        <legend className="sr-only">Choose whose terms to read</legend>
        <div className="inline-grid max-w-full grid-cols-2 rounded-xl bg-page p-1 sm:grid-cols-[auto_auto]">
          {['customer', 'provider'].map(role => (
            <label key={role} className="flex min-h-11 cursor-pointer items-center justify-center rounded-lg px-2 py-2 text-center text-[15px] leading-snug font-semibold text-muted hover:text-navy has-checked:bg-navy has-checked:text-white has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-navy sm:px-5 sm:text-base">
              <input type="radio" name="terms-role" value={role} className="sr-only"
                checked={provider === (role === 'provider')} onChange={() => selectRole(role)} />
              {role === 'provider' ? 'Service provider terms' : 'Customer terms'}
            </label>
          ))}
        </div>
      </fieldset>
    </Presentation>
  );
}
