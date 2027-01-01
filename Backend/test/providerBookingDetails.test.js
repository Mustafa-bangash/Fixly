import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { prisma } from '../src/config/prisma.js';
import { readBookingAttachment } from '../src/controllers/bookingAttachmentController.js';

test('provider attachments require an aligned booking and an original request upload', async t => {
  const bookingId = randomUUID(), mediaId = randomUUID(), providerId = randomUUID();
  const customerId = randomUUID(), requestId = randomUUID();
  const media = { mediaType: 'PHOTO', publicId: 'fixly/uploads/images/example',
    fileUrl: 'https://res.cloudinary.com/demo/image/upload/v123/fixly/uploads/images/example.jpg' };
  const job = { customerId, requestId, providerId, request: { customerId, media: [media] },
    acceptedBid: { requestId, providerId, status: 'ACCEPTED' } };
  const find = prisma.job.findFirst;
  const cloud = process.env.CLOUDINARY_CLOUD_NAME;
  t.after(() => {
    prisma.job.findFirst = find;
    if (cloud === undefined) delete process.env.CLOUDINARY_CLOUD_NAME;
    else process.env.CLOUDINARY_CLOUD_NAME = cloud;
  });
  process.env.CLOUDINARY_CLOUD_NAME = 'demo';
  let row, query;
  prisma.job.findFirst = async args => { query = args; return row; };
  const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
    new Response('image bytes', { headers: { 'Content-Type': 'image/jpeg' } }));
  async function read() {
    let body = '';
    const res = new Writable({ write(chunk, encoding, done) { body += chunk; done(); } });
    res.status = status => { res.statusCode = status; return res; };
    res.json = value => { body = JSON.stringify(value); };
    res.set = headers => { res.headers = headers; };
    await readBookingAttachment({ params: { bookingId, mediaId }, user: { id: providerId } }, res);
    return { body, status: res.statusCode, headers: res.headers };
  }
  for (row of [null, { ...job, acceptedBid: { ...job.acceptedBid, providerId: randomUUID() } },
    { ...job, request: { customerId, media: [] } },
    { ...job, request: { customerId, media: [{ ...media, fileUrl: 'https://example.org/private' }] } }]) {
    const result = await read();
    assert.equal(result.status, 404);
    assert.doesNotMatch(result.body, /https|uploads/);
  }
  assert.equal(fetchMock.mock.callCount(), 0);
  row = job;
  const result = await read();
  assert.deepEqual(query.where, { id: bookingId, providerId });
  assert.deepEqual(query.select.request.select.media.where, {
    id: mediaId, stage: 'BEFORE', cleanupStatus: 'NOT_REQUIRED', mediaType: { in: ['PHOTO', 'VIDEO'] },
  });
  assert.equal(result.body, 'image bytes');
  assert.equal(result.headers['Content-Type'], 'image/jpeg');
  assert.equal(fetchMock.mock.calls[0].arguments[1].redirect, 'error');
});
