/**
 * @invariant Broadcast Delivery: broadcast() writes exactly one SSE frame per connected client
 * @invariant Event Structure: Every SSE frame contains entityType, tabId, and a valid ISO 8601 timestamp
 * @invariant Activity Log: a broadcast never writes an activity-log entry, whatever the number of clients
 *
 * Feature: real-time-data-sync
 */

const fc = require('fast-check');
const { pbtOptions } = require('../test/pbtArbitraries');

const ENTITY_TYPES = ['expense', 'loan', 'budget', 'income', 'investment', 'fixed_expense', 'payment_method', 'people'];
const entityTypeArb = fc.constantFrom(...ENTITY_TYPES);
const tabIdArb = fc.option(fc.uuid(), { nil: null });

function makeMockClients(n) {
  return Array.from({ length: n }, () => {
    const writes = [];
    return { writes, res: { write: (data) => writes.push(data) } };
  });
}

// ─── Property 2: Broadcast delivers to all connected clients ─────────────────
// **Validates: Requirements 2.1**
describe('Property 2: Broadcast delivers to all connected clients', () => {
  it('writes exactly one SSE frame per connected client for any entity type', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 20 }),
        entityTypeArb,
        tabIdArb,
        async (clientCount, entityType, tabId) => {
          jest.resetModules();
          jest.mock('../repositories/activityLogRepository', () => ({
            insert: jest.fn().mockResolvedValue(1)
          }));
          const sseService = require('./sseService');

          const mockClients = makeMockClients(clientCount);
          mockClients.forEach(({ res }, i) => sseService.addClient(`client-${i}`, res));

          await sseService.broadcast(entityType, tabId);

          for (const { writes } of mockClients) {
            expect(writes).toHaveLength(1);
          }
        }
      ),
      pbtOptions()
    );
  });
});

// ─── Property 3: Broadcast event structure invariant ─────────────────────────
// **Validates: Requirements 2.2, 2.3**
describe('Property 3: Broadcast event structure invariant', () => {
  it('SSE frame is valid JSON with entityType, tabId, and ISO 8601 timestamp', async () => {
    await fc.assert(
      fc.asyncProperty(
        entityTypeArb,
        tabIdArb,
        async (entityType, tabId) => {
          jest.resetModules();
          jest.mock('../repositories/activityLogRepository', () => ({
            insert: jest.fn().mockResolvedValue(1)
          }));
          const sseService = require('./sseService');

          const writes = [];
          sseService.addClient('test-client', { write: (d) => writes.push(d) });

          await sseService.broadcast(entityType, tabId);

          expect(writes).toHaveLength(1);
          const frame = writes[0];

          expect(frame).toMatch(/^data: .+\n\n$/);

          const jsonStr = frame.replace(/^data: /, '').replace(/\n\n$/, '');
          const parsed = JSON.parse(jsonStr);

          expect(parsed).toHaveProperty('entityType', entityType);
          expect(parsed).toHaveProperty('tabId', tabId);
          expect(parsed).toHaveProperty('timestamp');

          const ts = new Date(parsed.timestamp);
          expect(ts.toISOString()).toBe(parsed.timestamp);
        }
      ),
      pbtOptions()
    );
  });
});

// ─── Property 11: Broadcast writes no activity log entry ─────────────────────
// Each broadcast used to insert a `sync_broadcast` row, which roughly doubled activity-log writes and crowded real
// events out of the retention window; it is now a debug log line.
describe('Property 11: Broadcast never writes an activity log entry', () => {
  it('inserts nothing for any number of connected clients, including none', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 20 }),
        entityTypeArb,
        tabIdArb,
        async (clientCount, entityType, tabId) => {
          jest.resetModules();
          const mockInsert = jest.fn().mockResolvedValue(1);
          jest.mock('../repositories/activityLogRepository', () => ({
            insert: mockInsert
          }));
          const sseService = require('./sseService');

          const mockClients = makeMockClients(clientCount);
          mockClients.forEach(({ res }, i) => sseService.addClient(`client-${i}`, res));

          await sseService.broadcast(entityType, tabId);

          expect(mockInsert).not.toHaveBeenCalled();
          for (const { writes } of mockClients) {
            expect(writes).toHaveLength(1);
          }
        }
      ),
      pbtOptions()
    );
  });
});
