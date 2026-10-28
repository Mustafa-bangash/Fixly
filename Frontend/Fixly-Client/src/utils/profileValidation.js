export function buildProfilePatch(profile, fields) {
  const fullName = fields.fullName.trim();
  const phone = fields.phone.trim();
  const savedAddressText = fields.savedAddressText.trim() || null;
  if (fullName.length < 2) throw new Error('Full name must contain at least 2 characters.');
  if (!/^\+?[0-9]{10,15}$/.test(phone)) throw new Error('Phone must contain 10–15 digits with an optional leading +.');
  if ((savedAddressText?.length || 0) > 1000) throw new Error('Saved address cannot exceed 1000 characters.');
  const patch = {};
  if (fullName !== profile.fullName) patch.fullName = fullName;
  if (phone !== profile.phone) patch.phone = phone;
  if (savedAddressText !== (profile.customerProfile?.savedAddressText ?? null)) patch.savedAddressText = savedAddressText;
  return patch;
}

export function validateProfilePhoto(file) {
  if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a JPEG, PNG, or WebP photo.');
  }
  if (!file.size) throw new Error('Choose a nonempty photo file.');
  if (file.size > 5 * 1024 * 1024) throw new Error('Photo must not exceed 5 MiB.');
}
