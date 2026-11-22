import { MAX_PAGE, PAGE_SIZE, parsePage } from "./pagination.js";

export const CUSTOMER_READ_PERMISSION = "customers:read";

export function parseSearch({ q, page, ...extra }) {
  const term = typeof q === "string" ? q.trim() : "";
  const pageNumber = parsePage(page);
  if (Object.keys(extra).length || term.length < 2 || term.length > 100 ||
      /[\u0000-\u001f\u007f]/.test(q) || pageNumber === null) {
    return null;
  }
  return { term, page: pageNumber };
}

export async function searchCustomers(db, { term, page }) {
  const { rows } = await db.query(`
    SELECT "id", "fullName", "email", "phone"
    FROM public.fixly_admin_customer_search
    WHERE strpos(lower("fullName"), lower($1::text)) > 0
       OR strpos(lower("email"), lower($1::text)) > 0
       OR strpos("phone", $1::text) > 0
    ORDER BY lower("fullName"), "id"
    LIMIT $2 OFFSET $3
  `, [term, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]);

  return {
    customers: rows.slice(0, PAGE_SIZE),
    pagination: { page, pageSize: PAGE_SIZE, hasNext: page < MAX_PAGE && rows.length > PAGE_SIZE },
  };
}
