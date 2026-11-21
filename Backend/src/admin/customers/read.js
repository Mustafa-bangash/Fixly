import { MAX_PAGE, PAGE_SIZE } from "./pagination.js";

export async function getCustomerDetails(db, customerId) {
  const { rows } = await db.query(`
    SELECT "id", "fullName", "email", "phone", "isVerified", "profilePhotoUrl", "createdAt"
    FROM public.fixly_admin_customer_details
    WHERE "id" = $1
  `, [customerId]);
  return rows[0] ? { customer: rows[0] } : null;
}

export async function getCustomerActivity(db, customerId, page) {
  // The left join distinguishes a missing customer from an empty page in one snapshot.
  const { rows } = await db.query(`
    SELECT activity."type", activity."recordId", activity."requestId",
           activity."status", activity."timestamp"
    FROM public.fixly_admin_customer_details AS customer
    LEFT JOIN LATERAL (
      SELECT "type", "recordId", "requestId", "status", "timestamp"
      FROM public.fixly_admin_customer_activity
      WHERE "customerId" = $1
      ORDER BY "timestamp" DESC, "type", "recordId"
      LIMIT $2 OFFSET $3
    ) AS activity ON true
    WHERE customer."id" = $1
    ORDER BY activity."timestamp" DESC, activity."type", activity."recordId"
  `, [customerId, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]);

  if (!rows.length) return null;
  const hasActivity = rows[0].recordId !== null;
  return {
    activity: hasActivity ? rows.slice(0, PAGE_SIZE) : [],
    pagination: { page, pageSize: PAGE_SIZE, hasNext: page < MAX_PAGE && rows.length > PAGE_SIZE },
  };
}
