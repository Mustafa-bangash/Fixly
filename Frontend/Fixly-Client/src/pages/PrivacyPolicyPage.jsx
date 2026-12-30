import LegalPage from '../components/legal/LegalPage.jsx';

const sections = [
  {
    id: 'information',
    title: 'Information we collect',
    content: (
      <ul className="list-disc space-y-4 pl-5 sm:pl-6 [&_li]:pl-1 marker:text-muted">
        <li><strong>Account details.</strong> We collect your name, phone number, email address and any profile photo you add.</li>
        <li><strong>Service locations.</strong> We collect your service area, address and any landmarks you enter. We also record coordinates if you place a map pin or allow Fixly to use your device’s location.</li>
        <li><strong>Repair requests.</strong> We collect the service you choose, your description and the files you upload. You must include at least one photo or a video to submit a request.</li>
        <li><strong>Provider credentials.</strong> We collect skills, service areas, experience shared in a profile, images of both sides of your CNIC and your police verification certificate. We record verification decisions.</li>
        <li><strong>Activity on Fixly.</strong> We keep records of messages, offers, bookings, job progress, payment amounts and confirmations, reviews and complaints.</li>
      </ul>
    ),
  },
  {
    id: 'location',
    title: 'Who can see your location',
    content: (
      <>
        <p><strong>Before booking.</strong> Eligible providers can see the service area, repair description and uploaded media. The request listing leaves out your street address, precise coordinates, phone number and email. Avoid including these details in your description or files.</p>
        <p><strong>After booking.</strong> The provider you hire can see your name, detailed service address, landmark and any coordinates saved with the request. Booking details do not automatically share your phone number or email with the provider.</p>
        <p><strong>Live location.</strong> If you turn on live sharing during an eligible booking, the other participant can see your location while sharing is active. You can stop sharing in the booking.</p>
      </>
    ),
  },
  {
    id: 'uses',
    title: 'How we use your information',
    content: (
      <>
        <p>We use your information to run and protect the repair service. This includes helping customers find providers with relevant skills, comparing offers, arranging visits and keeping a history of completed work.</p>
        <p>We use messages to support conversations about the job and check for attempts to exchange contact details before booking. We send account emails and notifications about requests, bookings and other activity on Fixly.</p>
        <p>We also use records to review provider credentials, investigate complaints and suspected fraud, address concerns about charges and protect accounts.</p>
      </>
    ),
  },
  {
    id: 'sharing',
    title: 'Sharing and service providers',
    content: (
      <>
        <p>Customers can see provider information such as names, profile photos, ratings and available reviews. Other customers may see reviews you leave about a provider.</p>
        <p>We use external services to deliver emails, store and display uploaded files, and load maps. These services may process your email address and message content, uploaded media or requests for the map area you view, depending on the feature you use.</p>
        <p><strong>We do not sell personal information.</strong> We do not rent, monetize or disclose your contact information or address history to marketing companies, advertisers or lead generators.</p>
      </>
    ),
  },
  {
    id: 'cookies',
    title: 'Cookies and account security',
    content: (
      <>
        <p>Fixly uses cookies to keep you signed in and help you resume provider registration. We use a digital signature to check that your sign-in token has not been altered.</p>
        <p>Browser scripts cannot read the sign-in cookie. On the live site, the cookie requires a secure connection and the browser limits when it sends the cookie from other sites. We do not use it to track you across websites.</p>
      </>
    ),
  },
  {
    id: 'account',
    title: 'Your data and account choices',
    content: (
      <>
        <p>In their profiles, customers can update their name and phone number, change or remove their photo, and edit or clear their saved address.</p>
        <p>Changing a saved address does not change earlier requests. Unsubmitted repair drafts expire after 24 hours of inactivity. Fixly keeps separate records for bookings, payment confirmations and disputes.</p>
        <p>To request permanent deletion of your account and associated repair records, contact the Fixly administrative team at support@fixly.pk.</p>
      </>
    ),
  },
];

export default function PrivacyPolicyPage({ presentation: Presentation = LegalPage }) {
  return (
    <Presentation
      title="Privacy Policy"
      introduction="This policy explains what Fixly collects, how we use it and what customers and service providers in Islamabad and Rawalpindi share with each other."
      metadata={<>Effective <time dateTime="2026-10">October 2026</time> · Fixly Technologies Pakistan</>}
      sections={sections}
    />
  );
}
