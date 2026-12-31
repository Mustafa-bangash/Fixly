import { approvedServiceCategories } from './serviceCategories.js';

export const MAX_IMAGES = 10;
export const MAX_FILE_SIZE = 100 * 1024 * 1024;
export const MAX_VIDEO_DURATION = 5 * 60;
export const EMERGENCY_TYPES = [
  { value: 'GAS_LEAK', label: 'Gas leak' },
  { value: 'ELECTRICAL_SPARK', label: 'Electrical sparks' },
  { value: 'FLOODING', label: 'Flooding' },
];

const normalize = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const serviceNames = [
  ['Plumbing', 'Plumber', 'Plumbing Repair'],
  ['Electrician', 'Electrical work', 'Electrical Repair'],
  ['Carpenter', 'Carpentry'],
  ['Painter', 'Painting'],
  ['Sofa Cleaning'], ['Washroom Cleaning'], ['Deep House Cleaning'], ['Water Tank Cleaning'],
];
export function categoryFromContext(categories, search) {
  categories = approvedServiceCategories(categories);
  const params = new URLSearchParams(search);
  const id = params.get('categoryId');
  if (id) return categories.find(category => category.id === id)?.id || '';
  const service = normalize(params.get('service'));
  if (!service) return '';
  const aliases = serviceNames.find(group => group.some(name => normalize(name) === service)) || [service];
  const matches = categories.filter(category => aliases.some(name => normalize(name) === normalize(category.name)));
  return matches.length === 1 ? matches[0].id : '';
}
export function emergencyFromContext(search) {
  const value = new URLSearchParams(search).get('emergencyType');
  return EMERGENCY_TYPES.some(type => type.value === value) ? value : '';
}
export function validateDraft(fields, categories) {
  if (!categories.some(category => category.id === fields.categoryId)) throw new Error('Please select an available service category.');
  if (!fields.description.trim() || fields.description.trim().length > 5000) throw new Error('Describe the repair using 1–5000 characters.');
  if (!['Islamabad', 'Rawalpindi'].includes(fields.serviceArea)) throw new Error('Select Islamabad or Rawalpindi as your service area.');
  if (!fields.detailedAddress.trim() || fields.detailedAddress.trim().length > 500) throw new Error('Enter a detailed address using 1–500 characters.');
  if (fields.isEmergency && !EMERGENCY_TYPES.some(type => type.value === fields.emergencyType)) throw new Error('Please select a valid emergency type.');
}
// Use the same 1024-based scale as the upload limit.
export function formatMediaSize(bytes) {
  if (bytes < 1024) return bytes + (bytes === 1 ? ' byte' : ' bytes');
  const mb = 1024 * 1024;
  const inMB = bytes >= mb;
  const value = bytes / (inMB ? mb : 1024);
  return Number(value.toFixed(2)) + (inMB ? ' MB' : ' KB');
}

export function validateMedia(images, video) {
  if (!images.length && !video) throw new Error('Select at least one image or one video.');
  if (images.length > MAX_IMAGES) throw new Error('You can upload a maximum of 10 images.');
  for (const item of [...images, ...(video ? [video] : [])]) {
    const file = item.file ?? item;
    if (!file.size || file.size > MAX_FILE_SIZE) throw new Error(`Each file must be nonempty and no larger than ${formatMediaSize(MAX_FILE_SIZE)}.`);
    const extension = file.name.split('.').pop().toLowerCase();
    const isVideo = item === video;
    if (isVideo ? extension !== 'mp4' || file.type !== 'video/mp4' : !['jpg', 'jpeg', 'png'].includes(extension) || !['image/jpeg', 'image/png'].includes(file.type)) {
      throw new Error(isVideo ? 'Only MP4 videos are allowed.' : 'Only JPG, JPEG, and PNG images are allowed.');
    }
  }
}
export function confirmedMedia(result, requestId, imageCount, hasVideo) {
  return result?.success === true && result.data?.requestId === requestId &&
    Array.isArray(result.data.images) && result.data.images.length === imageCount &&
    result.data.images.every(image => typeof image.mediaUrl === 'string' && !!image.mediaUrl) &&
    (hasVideo ? !!result.data.video?.mediaUrl : !result.data.video);
}
export function confirmedSubmission(result, requestId) {
  const request = result?.request;
  return request?.id === requestId && request.status === 'OPEN' &&
    Number.isInteger(request.biddingDurationMinutes) && request.biddingDurationMinutes > 0 &&
    Number.isFinite(Date.parse(request.submittedAt)) && Date.parse(request.biddingDeadline) > Date.parse(request.submittedAt);
}

// Store only an interruption marker, never form contents or file data.
export function readDraftMarker(userId) {
  try { return JSON.parse(sessionStorage.getItem(`fixly_repair_${userId}`)); } catch { return null; }
}
export function writeDraftMarker(userId, marker) {
  try {
    if (marker) sessionStorage.setItem(`fixly_repair_${userId}`, JSON.stringify(marker));
    else sessionStorage.removeItem(`fixly_repair_${userId}`);
  } catch { /* The page also displays a general interruption warning. */ }
}

export function emergencyTypeLabel(type) {
  return EMERGENCY_TYPES.find(item => item.value === type)?.label || 'Emergency';
}
