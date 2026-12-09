# PostgreSQL and Prisma migration recovery

## Final verification

Recovery completed on PostgreSQL 18.7 with UTF-8 and Prisma 7.10.0. PostgreSQL 14 remained stopped and available for recovery. The final checks used read-only connections to the recovered database.

| Check | Result |
| --- | --- |
| Migration history | All 42 migration directories had exactly one successful record. All 44 history checksums matched the corresponding migration files. The two extra records were the rolled-back service category and Admin service catalog attempts. Zero failures remained unresolved. Prisma reported the schema up to date and schema validation passed. |
| Existing data | The pre-upgrade custom-format archive passed its checksum check. A comparison of all 47 original application tables matched every original column of all 112 rows, including duplicate multiplicity. The 48th original table was Prisma history, verified separately. |
| Migration backfills | Every legacy category had ACTIVE status, revision 1 and the expected normalized seed key or NULL. Existing requests retained NULL in the new subcategory and snapshot fields. Historical payments remained unmanaged. The new subcategory, catalog audit and cash action tables were empty. |
| Catalog privileges | Neither audit parameter had an explicit ACL. The migration owner had neither SET nor ALTER SYSTEM privilege on either parameter. The four catalog staff, read, write and audit routines retained owner-only execution, SECURITY DEFINER and their expected search paths. The writer retained both empty function-scoped audit settings. PUBLIC lacked direct catalog and audit table write privileges. All catalog guard, audit and marketplace triggers were enabled. |
| Cash payment schema | Payment amounts and action amounts use exact numeric(65,30). The non-null managed flag defaults to false. Verified the unique job-to-payment and payment-to-commission indexes, payment and action foreign keys, composite action primary key, nonnegative version check, five permitted action names, timestamp default and both payment concern enum labels. The inspected payment and action constraints were validated. |
| Backend smoke test | The normal marketplace server entry point started on a temporary loopback listener. GET `/api/repair-requests/categories` returned HTTP 200 with all eight active categories and subcategory arrays, matching an independent database query. The process was stopped after verification. |

Startup workers emitted cleanup diagnostics under the intentional read-only restriction. This check verifies startup and database reads. Write-capable workers and new live payment transactions were outside its scope. The optional restricted Admin catalog login was absent. Authorized Admin writes and audit attribution had been verified in the disposable rehearsal after revocation of both temporary grants.

## Why recovery was needed

1. Migration `20261204000000_service_category_management` requires PostgreSQL 18+ for Unicode case folding. Its version guard failed on PostgreSQL 14.24 even though the database already used UTF-8. The transaction rolled back before creating catalog objects. Prisma retained an unfinished record and blocked deployment with P3009.
2. After the upgrade, the service category migration succeeded. Migration `20261205000000_admin_service_catalog` then failed while defining the writer's function-level SET clauses. PostgreSQL requires explicit permission for a non-superuser to persist these custom placeholder settings in a function definition. Database ownership alone was insufficient. The failure left none of the three new routines or final revocations in place.
3. A disposable PostgreSQL 18.7 rehearsal reproduced the actor error and then the reason error when only the actor grant was present. Temporary SET grants on both exact parameters let the ordinary migration owner deploy the unchanged SQL. After revocation, the restricted runtime wrote through the authorized routine, the audit recorded the expected staff identity and reason, and the prior session context was restored.

## Reusable setup and recovery procedure

Use PostgreSQL 18+ with UTF-8, the repository's pinned Prisma packages and the configured migration owner. Run Prisma commands from `Backend/`. Keep backup locations, connection strings, role dumps and checksums in the operator's private recovery record.

1. **Establish the baseline.** Verify the target database, server version, encoding, owner and intended role. For an existing installation, pause writers during cutover. Create a private custom-format database dump and a privileged globals or full-cluster backup covering roles, memberships, tablespaces and grants. Validate checksums, rehearse an isolated restore and record application counts or content comparisons.
2. **Upgrade incompatible servers before retrying.** Install the compatible server and extensions alongside the source. Use a separate target data directory and a copy-based upgrade or verified logical restore. Retain the original cluster. Verify data, ownership and effective grants on the target. A NULL database ACL uses PostgreSQL's default database privileges. Compare expanded privileges and inspect the public schema ACL separately.
3. **Investigate unfinished migrations.** Inspect the database server log, the original SQL, checksums and the actual objects and privileges. An unfinished record with zero steps alone cannot establish rollback. Only after confirming rollback and addressing the cause, use `prisma migrate resolve --rolled-back <failed-migration-name> --config prisma7.config.ts`. A successful historical recovery remains visible as a rolled-back attempt and a subsequent successful record.
4. **Allow the Admin catalog function definition during deployment.** For a non-superuser owner, first confirm both parameter ACLs are absent for that role. A database administrator can use the following commands in psql with the variable `migration_owner` set to the trusted deployment role. These ACLs are cluster-wide. Keep the window short. Grant only SET on the two named parameters, without a grant option.

   ```sql
   GRANT SET ON PARAMETER "fixly.catalog_actor", "fixly.catalog_reason" TO :"migration_owner";
   ```

   Run the approved recovery step, if needed, and `npx prisma migrate deploy --config prisma7.config.ts` as the ordinary migration owner. Arrange for the administrator to revoke both temporary grants on success, failure or interruption.

   ```sql
   REVOKE SET ON PARAMETER "fixly.catalog_actor", "fixly.catalog_reason" FROM :"migration_owner";
   SELECT name, has_parameter_privilege(:'migration_owner', name, 'SET') AS can_set
   FROM unnest(ARRAY['fixly.catalog_actor', 'fixly.catalog_reason']) AS p(name);
   ```

   Both results should be false for this starting state. Provision optional restricted Admin runtime roles separately using the documented scoped grants.
5. **Verify deployment.** Generate the client, check migration status and validate the schema. Compare existing application data using the original column lists, verify new columns against each migration's backfill rules, and inspect database constraints and effective privileges. For a non-mutating startup smoke test, enforce read-only database sessions, suppress outbound delivery, start the server on loopback and compare the categories endpoint with an independent database read.

   ```sh
   npx prisma generate --config prisma7.config.ts
   npx prisma migrate status --config prisma7.config.ts
   npx prisma validate --config prisma7.config.ts
   ```

See the [project setup](../../README.md) and [cash payment schema and API](cash-payment-management.md) for application-specific instructions.
