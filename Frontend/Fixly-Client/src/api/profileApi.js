import api from './axiosInstance.js';

export async function getMyProfile(signal) {
  const response = await api.get('/profile/me', { signal });
  return response.data;
}

export async function updateMyProfile(patch, signal) {
  const response = await api.patch('/profile/me', patch, { signal });
  return response.data;
}

export async function uploadMyProfilePhoto(file, signal) {
  const body = new FormData();
  body.append('photo', file);
  const response = await api.patch('/profile/me/photo', body, {
    signal,
    // Override the shared JSON default; the browser supplies the boundary.
    headers: { 'Content-Type': undefined },
  });
  return response.data;
}

export async function removeMyProfilePhoto(signal) {
  const response = await api.delete('/profile/me/photo', { signal });
  return response.data;
}
