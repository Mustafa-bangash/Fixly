import test from 'node:test';
import assert from 'node:assert/strict';
import { assertPreBidMessagePrivacy } from '../src/services/preBidMessagePolicy.js';

const blocked = [
  ['local and international phone numbers', ['Call 0300-123-4567', '+92 (300) 123 4567',
    '(415) 555-0132', '051 2345678', 'WhatsApp: ۰۳۰۰ ۱۲۳۴۵۶۷', '０３００\u200b１２３４５６７']],
  ['direct and written email addresses', ['Email repair@example.com', 'repair [at] example [dot] com',
    'repair @ example . com', 'mailto:repair@example.com']],
  ['external profiles, messaging links and handles', ['https://wa.me/923001234567',
    'chat.whatsapp.com/invite-code', 'https://t.me/repairer', 'https://www.instagram.com/repairer/',
    'Continue on WhatsApp', 'DM me @repairer', 'My Telegram username is repairer',
    'Contact me at https://other.example/repairer']],
  ['explicit attempts to avoid official booking', ['Let’s make a private deal',
    'We can do the repair outside Fixly', 'Skip the official booking process',
    'Hire me without booking', 'You can pay me directly', 'Book off-platform']],
  ['recognizable exact addresses and coordinates', ['House 15, Street 9, F-10',
    'Flat 4, Block C, Gulshan', 'My address is 47', 'Come to 123 Main Street',
    '33.6844, 73.0479', 'GPS: 33.68, 73.05', 'Latitude 33.6844, longitude 73.0479']],
];

for (const [label, samples] of blocked) {
  test(`blocks ${label} with a static error`, () => {
    for (const sample of samples) {
      assert.throws(() => assertPreBidMessagePrivacy(sample), {
        status: 400,
        message: 'Contact details and off-platform arrangements cannot be shared before booking. Keep the conversation on Fixly.',
      }, sample);
    }
  });
}

test('allows normal repair scope, measurements, specifications, and coordination', () => {
  for (const sample of [
    'Can you describe where the pipe is leaking?',
    'Use a 12 mm fitting, 20 feet of tubing, and 3 meters of cable.',
    'Two bearings, model 6205-2RS. The appliance is rated 220-240 V and 1500 W.',
    'The replacement pump is model AX-03001234567, part 2125550199.',
    'Replace the unit 3 block valve.',
    'The pipe is 33.6844, 73.0479 mm at the two joints.',
    'Available on 2026-11-18 around 10:30 AM for about 2 hours.',
    'The area is F-10, Islamabad, near Main Boulevard.',
    'The unit is in Clifton Block 5.',
    'I estimate PKR 3,000 for labor and Rs. 1,200 for parts.',
    'The supplier manual is at https://manufacturer.example/products/repair-pump.',
    'I will submit a bid through Fixly after checking parts.',
  ]) assert.doesNotThrow(() => assertPreBidMessagePrivacy(sample), sample);
});
