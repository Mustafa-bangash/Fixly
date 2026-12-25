import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCaseSession } from '../src/services/complaintService.js';
import { runMaintenanceEmailBatch } from '../src/services/maintenanceEmailService.js';

test('case sessions select only authorization fields and enforce account state', async () => {
  const actor = { userId: 'fixture', role: 'PROVIDER', session: { tokenVersion: 1 } };
  const user = { role: actor.role, tokenVersion: 1, isVerified: true, providerModerationState: 'ACTIVE' };
  const tx = { $queryRaw: async () => [], user: { findUnique: async ({ select }) => {
    assert.deepEqual(select, { role: true, isVerified: true, tokenVersion: true, customerSuspended: true, providerModerationState: true });
    return user;
  } } };
  await validateCaseSession(tx, actor);
  user.providerModerationState = 'SUSPENDED';
  await assert.rejects(validateCaseSession(tx, actor), { status: 401 });
  actor.role = user.role = 'CUSTOMER';
  user.customerSuspended = true;
  await assert.rejects(validateCaseSession(tx, actor), { status: 401 });
});

test('maintenance dispatch reads only consent eligibility fields and recipient email', async () => {
  let queried = false;
  const client = {
    $transaction: fn => fn({ $queryRaw: async () => [{ acquired: true }] }),
    maintenanceDelivery: { findMany: async () => [] },
    maintenanceEmailDispatch: {
      updateMany: async () => ({}),
      findFirst: async ({ include }) => {
        if (include) {
          queried = true;
          assert.deepEqual(include.delivery.include.cycle.include.customer, {
            select: { role: true, isVerified: true, customerSuspended: true, customerRestricted: true, email: true },
          });
        }
        return null;
      },
    },
  };
  assert.deepEqual(await runMaintenanceEmailBatch({ client, config: { enabled: true }, request: assert.fail }), { state: 'IDLE' });
  assert.ok(queried);
});
