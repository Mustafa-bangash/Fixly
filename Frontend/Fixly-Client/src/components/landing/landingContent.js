// all the text and images of the landing page are kept in this file
// to add a real image: put it in src/assets/images, import it here and use it in the image field

import landingImage from '../../assets/images/landing image.jpeg';
import landingVideo from '../../assets/images/Video.mp4';
import customerProblemImage from '../../assets/images/Customer describing a real problem.jpeg';
import phoneOffersImage from '../../assets/images/Phone showing offers from different providers.jpeg';
import customerReviewsImage from '../../assets/images/Customer Riviewing Technician Profiles.webp';
import providerLaptopImage from '../../assets/images/Choosing a provider on laptop.webp';
import technicianDoorImage from '../../assets/images/Friendly Fixly Technician at the Door.webp';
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
  { code: 'Plumbing', label: 'Plumbing' },
  { code: 'Electrician', label: 'Electrician' },
  { code: 'Carpenter', label: 'Carpenter' },
  { code: 'Painter', label: 'Painter' },
  { code: 'Sofa Cleaning', label: 'Sofa Cleaning' },
  { code: 'Washroom Cleaning', label: 'Washroom Cleaning' },
  { code: 'Deep House Cleaning', label: 'Deep House Cleaning' },
  { code: 'Water Tank Cleaning', label: 'Water Tank Cleaning' },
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
