export const PAGE_SIZE = 20;
export const MAX_PAGE = 1000;

export function parsePage(page) {
  if (page === undefined) return 1;
  if (typeof page !== "string" || !/^[1-9][0-9]{0,3}$/.test(page)) return null;
  const number = Number(page);
  return number <= MAX_PAGE ? number : null;
}
