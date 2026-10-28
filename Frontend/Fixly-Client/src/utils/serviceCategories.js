// Customer-facing requirements, never database IDs. Available IDs come from API data.
export const APPROVED_SERVICE_NAMES = [
  'Plumbing', 'Electrician', 'Carpenter', 'Painter',
  'Sofa Cleaning', 'Washroom Cleaning', 'Deep House Cleaning', 'Water Tank Cleaning',
];
const key = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
export function approvedServiceCategories(categories) {
  return categories.flatMap(category => {
    const name = APPROVED_SERVICE_NAMES.find(approved => key(approved) === key(category.name));
    return name ? [{ ...category, name }] : [];
  });
}
