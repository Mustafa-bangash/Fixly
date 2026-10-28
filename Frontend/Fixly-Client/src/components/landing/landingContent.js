// all the text and images of the landing page are kept in this file
// to add a real image: put it in src/assets/images, import it here and use it in the image field

import landingImage from '../../assets/images/landing image.jpeg';
import landingVideo from '../../assets/images/Video.mp4';
import customerProblemImage from '../../assets/images/Customer describing a real problem.jpeg';
import phoneOffersImage from '../../assets/images/Phone showing offers from different providers.jpeg';
import customerReviewsImage from '../../assets/images/Customer Riviewing Technician Profiles.png';
import providerLaptopImage from '../../assets/images/Choosing a provider on laptop.png';
import technicianDoorImage from '../../assets/images/Friendly Fixly Technician at the Door.png';
import electricianImage from '../../assets/images/Electrician Testing Outlet Wiring.png';
import plumberImage from '../../assets/images/Fixly Plumber Repairing Kitchen Sink.png';
import painterImage from '../../assets/images/painter working on interior wall.jpg';
import cleaningTeamImage from '../../assets/images/cleaning team in an home or office.jpg';
import carpenterImage from '../../assets/images/Handyman Repairing a Door Lock.png';
import technicianRepairImage from '../../assets/images/technician completing home repair.jpg';

export const HERO = {
  title: 'Find the right professional for your repair.',
  text: 'Describe your problem, receive prices from verified service providers, compare your options, and choose the person who works best for you.',
  imageAlt: 'Technician repairing an air conditioner in a real home',
  image: landingImage,
};

export const STEPS = [
  { title: 'Tell Fixly what needs repairing', imageAlt: 'Customer describing a repair problem on a phone', image: customerProblemImage },
  { title: 'Receive prices from providers', imageAlt: 'Phone showing offers from different providers', image: phoneOffersImage },
  { title: 'Compare reliability and reviews', imageAlt: 'Customer reviewing technician profiles', image: customerReviewsImage },
  { title: 'Select your preferred provider', imageAlt: 'Customer choosing a provider on a laptop', image: providerLaptopImage },
  { title: 'Track the job and confirm who arrives', imageAlt: "Technician arriving at a customer's door", image: technicianDoorImage },
];

export const VIDEO = {
  imageAlt: 'Short demonstration video of the customer journey',
  image: landingVideo,
};

export const SERVICES = [
  { code: 'Plumbing', label: 'Plumbing', imageAlt: 'Plumber repairing a kitchen sink', image: plumberImage },
  { code: 'Electrician', label: 'Electrician', imageAlt: 'Electrician checking wiring', image: electricianImage },
  { code: 'Carpenter', label: 'Carpenter', imageAlt: 'Carpenter repairing a door', image: carpenterImage },
  { code: 'Painter', label: 'Painter', imageAlt: 'Painter working on an interior wall', image: painterImage },
  { code: 'Sofa Cleaning', label: 'Sofa Cleaning', imageAlt: 'Home cleaning service', image: cleaningTeamImage },
  { code: 'Washroom Cleaning', label: 'Washroom Cleaning', imageAlt: 'Home cleaning service', image: cleaningTeamImage },
  { code: 'Deep House Cleaning', label: 'Deep House Cleaning', imageAlt: 'Home cleaning team', image: cleaningTeamImage },
  { code: 'Water Tank Cleaning', label: 'Water Tank Cleaning', imageAlt: 'Home cleaning service', image: cleaningTeamImage },
];

export const TRUST = {
  title: 'Why customers can trust Fixly',
  imageAlt: "Technician arriving at a customer's property",
  image: technicianDoorImage,
  points: [
    'Receive and compare prices from multiple providers.',
    "See each provider's work history and reliability record.",
    'Read reviews from previous customers.',
    'Message providers before you decide.',
    'Confirm the person who arrives is the provider you selected.',
    'Pay the provider directly. Fixly tracks the payment confirmation.',
  ],
};

export const JOIN_OPTIONS = [
  {
    title: 'Join as a Customer',
    description: 'For people who need repair or maintenance services. Post a job and compare prices.',
    buttonText: 'Join as a Customer',
    to: '/signup',
    variant: 'primary',
    image: customerProblemImage,
    imageAlt: 'Customer describing a repair problem at home',
  },
  {
    title: 'Join as a Provider',
    description: 'For skilled people who want to offer services and bid on jobs.',
    buttonText: 'Join as a Provider',
    to: '/provider/signup',
    variant: 'secondary',
    image: technicianRepairImage,
    imageAlt: 'Technician preparing for a job',
  },
];

export const CTA_TITLE = 'Need help with something at home or at work?';

export const FOOTER_COLUMNS = [
  {
    heading: 'Company',
    links: [
      { label: 'About Fixly', to: 'how' },
      { label: 'How Fixly Works', to: 'how' },
      { label: 'Services', to: 'services' },
      { label: 'Become a Provider', to: 'info', slug: 'become-a-provider' },
    ],
  },
  {
    heading: 'Support',
    links: [
      { label: 'Help and Support', to: 'info', slug: 'help-and-support' },
      { label: 'Contact Us', to: 'info', slug: 'contact-us' },
      { label: 'Safety', to: 'info', slug: 'safety' },
    ],
  },
  {
    heading: 'Legal',
    links: [
      { label: 'Privacy Policy', to: 'info', slug: 'privacy-policy' },
      { label: 'Terms & Conditions', to: 'info', slug: 'terms-and-conditions' },
    ],
  },
];
