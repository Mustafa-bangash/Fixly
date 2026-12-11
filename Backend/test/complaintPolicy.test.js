import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeComplaint } from '../src/services/complaintPolicy.js';
const platform = { category: 'OTHER', description: ' x ', context: { type: 'PLATFORM' } };
test('complaint limits, strict fields, context and role categories', () => {
  assert.equal(normalizeComplaint(platform, 'CUSTOMER').description, 'x');
  assert.equal(normalizeComplaint({ ...platform, description: 'x'.repeat(1000) }, 'PROVIDER').description.length, 1000);
  for (const description of ['', ' ', 'x'.repeat(1001), null, '\0']) assert.throws(() => normalizeComplaint({ ...platform, description }, 'CUSTOMER'));
  for (const extra of [{ status: 'CLOSED' }, { reportedUserId: 'bad' }, { context: { type: 'PLATFORM', id: 'bad' } }, { category: 'SERVICE_CONDUCT' }, { context: { type: 'BID' } }]) assert.throws(() => normalizeComplaint({ ...platform, ...extra }, 'CUSTOMER'));
  assert.throws(() => normalizeComplaint({ category: 'ADDITIONAL_CHARGES', description: 'x', context: { type: 'BID', id: '00000000-0000-0000-0000-000000000000' } }, 'PROVIDER'), { status: 403 });
});

test('shared validator decodes allowed formats and strips photo metadata', async () => {
  const { default: sharp } = await import('sharp');
  const { validatePhoto } = await import('../src/services/validatedPhoto.js');
  for (const format of ['jpeg', 'png', 'webp']) {
    const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).toFormat(format).withMetadata().toBuffer();
    const validated = await validatePhoto(bytes, { stripMetadata: true });
    assert.equal(validated.format, format === 'jpeg' ? 'jpg' : format);
    assert.equal((await sharp(validated.buffer).metadata()).exif, undefined);
  }
  const gif = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).gif().toBuffer();
  await assert.rejects(validatePhoto(gif), { status: 400 });
});
