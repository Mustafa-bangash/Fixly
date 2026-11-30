# Service Category and Subcategory Management

Module 4.3 · Feature 01

## Scope and lifecycle

Staff manage the two-level service catalog. The public catalog supplies choices for repair requests and provider skills. Categories keep their existing IDs and references. A subcategory belongs permanently to one category. Requests require a category and may have one child. Provider skills, verification and matching operate at category level.

Entries start **ACTIVE** with revision 1. Disable moves **ACTIVE → DISABLED**, enable moves **DISABLED → ACTIVE**, and archive moves **DISABLED → ARCHIVED**. Archived entries are read-only. There is no delete, restore or reparent operation. A disabled parent can receive children. An archived parent cannot. Parent lifecycle changes leave child states intact. A child is available only while both it and its parent are active.

Category names are unique globally and child names within each parent. Comparison applies Unicode NFKC, full case folding and whitespace folding. Disabled and archived names remain reserved. A substantive rename, description change or lifecycle transition advances the entry revision. Identical edits leave the revision and audit history intact.

## Admin API

Use collection `/api/admin/categories` for categories and `/api/admin/categories/:parentId/subcategories` for children. Every call requires a staff session cookie and `admin:access`, plus the permission below. Writes require the configured Admin origin and the session's `X-CSRF-Token`. Browser requests carry credentials. The cookie is `fixly_admin_session` on HTTP and `__Host-fixly_admin_session` for an HTTPS Admin origin. The database independently verifies session expiry, staff eligibility and permissions.

| Method and path relative to collection | Permission | Contract |
| --- | --- | --- |
| GET collection | `categories:read` | Optional `q` for normalized substring search, `status` and `page`. Returns `{ items, page, pageSize, hasMore }`. |
| GET `/:entryId` | `categories:read` | Returns `{ item }`. |
| POST collection | `categories:create` | `{ name, description? }` → 201 `{ item }`. |
| PATCH `/:entryId` | `categories:update` | `{ revision, name?, description? }` with at least one editable field → `{ item }`. |
| PATCH `/:entryId/disable` | `categories:disable` | `{ revision, reason }` → `{ item }`. |
| PATCH `/:entryId/enable` | `categories:enable` | `{ revision, reason }` → `{ item }`. |
| PATCH `/:entryId/archive` | `categories:archive` | `{ revision, reason }` → `{ item }`. |
| GET `/:entryId/audit` | `categories:audit:read` | Newest first. Returns `{ items, pageSize, nextCursor }`. Pass a non-null cursor as `beforeId` on the next call. |

Names and search terms are nonblank, up to 120 characters. Descriptions are nullable and limited to 2,000 characters. Lifecycle reasons are nonblank, up to 500 characters. IDs accept 1–128 ASCII letters, digits, underscores and hyphens. Revisions are positive PostgreSQL integers. Status filters accept `ACTIVE`, `DISABLED` or `ARCHIVED`. Page size is 20 and pages range from 1 to 1000. Audit IDs and cursors are positive decimal strings. Unknown query or body fields are rejected. Use a null description to clear it. Child detail and mutation paths must use the owning parent ID.

Create a child with `POST /api/admin/categories/plumbing-id/subcategories` and `{"name":"Leak repair","description":null}`. A 201 response has this shape, with timestamps shown as examples.

```json
{
  "item": {
    "id": "leak-id",
    "categoryId": "plumbing-id",
    "name": "Leak repair",
    "description": null,
    "status": "ACTIVE",
    "revision": 1,
    "createdAt": "2026-12-06T10:00:00",
    "updatedAt": "2026-12-06T10:00:00",
    "isAvailable": true
  }
}
```

Disable it with `PATCH /api/admin/categories/plumbing-id/subcategories/leak-id/disable` and `{"revision":1,"reason":"Temporarily withdrawn"}`. The item returns revision 2 and `isAvailable: false`. Audit events include `id`, `actor`, `action`, `reason`, `before`, `after`, `createdAt` and `displayName`. Creation has a null before snapshot. Actions are `CREATE`, `UPDATE` or the destination status. The display name comes from the recorded label when present.

| HTTP status | Admin error codes in `{ error: { code, message } }` |
| --- | --- |
| 400 | `INVALID_INPUT` |
| 401 | `SESSION_REQUIRED` |
| 403 | `FORBIDDEN`, `ORIGIN_DENIED`, `CSRF_DENIED` |
| 404 | `NOT_FOUND` |
| 409 | `NAME_RESERVED`, `STALE_REVISION`, `INVALID_TRANSITION` |
| 503 | `CATALOG_UNAVAILABLE` for unavailable scoped catalog access |

After a stale revision, refetch the current item before retrying. Preserve the user's edits and show the changed revision or state.

## Marketplace API

| Route | Contract |
| --- | --- |
| GET `/api/repair-requests/categories` | Public. Returns active categories with active children in name order. Each category has `id`, `name`, `description`, `subcategories`. Each child has `id`, `categoryId`, `name`, `description`. |
| POST `/api/repair-requests/drafts` | Customer. Existing draft fields plus required `categoryId` and optional nullable `subcategoryId`. Category-only payloads remain valid. Responses include draft classification. |
| PATCH `/api/repair-requests/:requestId/classification` | Customer. Replaces classification on an owned, unexpired draft with `{ categoryId, subcategoryId? }`. Omit the child or send null to clear it. Returns `{ draft }`. |
| POST `/api/repair-requests/:requestId/submit` | Customer. Revalidates selection before opening the draft. Repeating a successful submission while the request is OPEN remains idempotent after retirement. |
| PATCH `/api/profile/me` | Provider skill selection accepts either legacy exact-name `skills` or `skillCategoryIds`. These are full selections. Responses include `category.id` on selected skills. |

Example public response

```json
{
  "categories": [
    {
      "id": "plumbing-id",
      "name": "Plumbing",
      "description": null,
      "subcategories": [
        {"id":"leak-id","categoryId":"plumbing-id","name":"Leak repair","description":null}
      ]
    }
  ]
}
```

Example classification PATCH body and draft response

```json
{"categoryId":"plumbing-id","subcategoryId":"leak-id"}
```

```json
{
  "draft": {
    "id": "draft-id",
    "status": "DRAFT",
    "categoryId": "plumbing-id",
    "subcategoryId": "leak-id",
    "categoryNameSnapshot": "Plumbing",
    "subcategoryNameSnapshot": "Leak repair",
    "category": {"id":"plumbing-id","name":"Plumbing"},
    "subcategory": {"id":"leak-id","name":"Leak repair"}
  }
}
```

A malformed classification or mismatched child returns 400. An unknown category with no child or a draft outside the customer's ownership returns 404. Draft expiry returns 410. An unavailable selection or conflicting draft state returns 409. Marketplace errors use the existing `{ message }` response. An unavailable selection can still be read on an existing draft so the customer can replace it.

## Historical labels and provider eligibility

Classification writes capture both labels as nullable snapshots. Renames preserve these labels and published classifications are immutable. Legacy requests retain null snapshots and display current labels as fallback. Request list and detail, completed history, provider discovery and My Bids, bookings and conversation lists expose classification. Descriptions where included remain current metadata.

New or reactivated skills require an active category. Retained skills can remain selected after retirement, and explicit removal follows the existing workflow. Newly scheduled Admin skill assessments require an active category and return 409 `SKILL_CATEGORY_UNAVAILABLE` when blocked. Existing assessments retain their normal operations. Discovery, conversation authorization, bids and acceptance continue to match and verify providers by category. Catalog retirement does not end existing OPEN requests or bookings or change the emergency deadline rules.

## Frontend rollout

- Load the public catalog in landing, dashboard and intake screens. Replace fixed name filters and name-based preselection with persisted IDs. Clear an incompatible child when the parent changes.
- Render saved labels on existing drafts and history. Keep retired IDs visible in saved state. On submission conflict, refresh the catalog, let the customer replace the classification, then resubmit.
- Load provider choices from the catalog and send `skillCategoryIds`, for example `{"skillCategoryIds":["plumbing-id"]}`. Retain unavailable selected IDs unless users explicitly remove them. Omit skill fields on unrelated profile edits.
- The Admin UI needs action-level controls, revision handling, lifecycle reasons, audit pagination and visible effective child availability. Roll out these client changes before staff activate, rename or retire services.

[Deployment and developer notes](../../developer-notes/admin-service-category-management.txt)
