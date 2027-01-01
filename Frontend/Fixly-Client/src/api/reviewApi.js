import api from './axiosInstance.js';

const bookingReviewPath = id => `/customer/bookings/${encodeURIComponent(id)}/review`;

export async function getBookingReview(bookingId, signal) {
  const { data } = await api.get(bookingReviewPath(bookingId), { signal });
  return data;
}

export async function submitBookingReview(bookingId, { stars, writtenReview, tags, photos }, key, signal, onUploadProgress) {
  const headers = { 'Idempotency-Key': key };
  let body = { stars, writtenReview, tags };
  if (photos.length) {
    body = new FormData();
    body.append('stars', String(stars));
    body.append('writtenReview', writtenReview);
    body.append('tags', JSON.stringify(tags));
    photos.forEach(photo => body.append('photos', photo));
    headers['Content-Type'] = undefined;
  }
  const { data } = await api.post(bookingReviewPath(bookingId), body, { headers, signal, onUploadProgress: photos.length ? onUploadProgress : undefined });
  return data;
}

export async function getProviderReviews(providerId, page, signal, stars) {
  const path = providerId ? `/providers/${encodeURIComponent(providerId)}/reviews` : '/provider/reviews';
  const { data } = await api.get(path, { params: { page, ...(!providerId && stars && { stars }) }, signal });
  return data;
}
