# Real-Time Data Sync via SSE

Cross-session data synchronization using Server-Sent Events (SSE). When one browser tab or device modifies data, other connected sessions automatically refresh the affected data without polling.

## Architecture

```
Browser Tab A          Backend              Browser Tab B
    |                    |                       |
    |-- POST /expenses -->|                       |
    |                    |-- activityLogService   |
    |                    |   .logEvent()          |
    |                    |-- sseService           |
    |                    |   .broadcast('expense')|
    |                    |----------------------->|
    |                    |  SSE: {entityType,     |
    |                    |        tabId}          |
    |                    |                       |-- refreshExpenses()
```

**Data flow:**
1. A mutation controller handles a write request and calls `activityLogService.logEvent()`
2. `activityLogService` calls `sseService.broadcast(entityType, tabId)` after logging. `tabId` is `metadata.tabId` if the service passed one, otherwise the request's `X-Tab-ID` header (see [Self-Update Suppression](#self-update-suppression))
3. `sseService` writes an SSE frame to every connected client
4. Each client's `useDataSync` hook receives the event, maps the backend entity type to a routing key (see below), suppresses it if `tabId` matches the current tab, then debounces and triggers the appropriate refresh

No database changes are required — SSE state is entirely in-memory.

## Entity Types

The backend broadcasts the `entity_type` of each activity-log event. `useDataSync` first normalizes it with `ENTITY_TYPE_ALIASES` (`frontend/src/hooks/useDataSync.js`), then routes it. Types that are not listed (`system`, `auth`, `anomaly`, `suppression_rule`) are ignored. `auth` events (logins, failed logins, password changes) are recorded in the activity log but never broadcast, so a burst of failed logins does not wake every open tab.

| Backend entity types | Routing key | Refresh action |
|----------------------|-------------|----------------|
| `expense` | `expense` | `refreshExpenses()` via ExpenseContext (also refreshes the Monthly Summary) |
| `budget` (budgets and planned-savings allocations) | `budget` | `refreshBudgets()` via SharedDataContext, plus a Monthly Summary refresh so planned savings and budget alerts update |
| `person` | `people` | `refreshPeople()` via SharedDataContext |
| `payment_method` | `payment_method` | Payment method queries (lists, single methods, names) and card cycle status |
| `invoice` | `invoice` | `refreshExpenses()` (receipt badges) |
| `loan`, `loan_payment`, `loan_balance`, `mortgage_payment` | `loan` | window `syncEvent` |
| `income_source` | `income` | window `syncEvent` |
| `investment`, `investment_value`, `investment_contribution` | `investment` | window `syncEvent` |
| `fixed_expense` | `fixed_expense` | window `syncEvent` |
| `credit_card_payment`, `credit_card_statement`, `billing_cycle` | `credit_card` | window `syncEvent` |
| `plaid_transaction` (sync results, inbox decisions), `plaid_account` (mapping changes), `plaid_item` (connect, disconnect, sync failure) | `plaid` | window `syncEvent` |
| `settings` (`settings_updated`: Bank Import keys, sync schedule, other settings) | `settings` | window event `plaid-settings-changed` (the one the saving tab fires itself), so the header bank icon and the balance hooks re-check Plaid's status |

Recording a card payment from the Import Inbox logs both `credit_card_payment_added` (entity `credit_card_payment`, so card balances refresh as for a payment entered by hand) and one `plaid_transaction_updated` per linked bank row (entity `plaid_transaction`, so open inboxes in other tabs drop those rows).

### Window `syncEvent` consumers

Every routed type except `settings` also invalidates the TanStack Query keys that start with that routing key, plus the queries of other domains that depend on it: an `expense` or `credit_card` change also refreshes payment method balances (`queries/refreshChangedData.js`). Data read through a query (today payment methods and `plaid.status`) therefore refreshes without any subscription. A tab ignores its own events, so a mutation calls `refreshChangedData` itself. Screens whose reads are not queries yet listen to the window `syncEvent`, which does nothing by itself: components subscribe with `useSyncEvent(entityTypes, callback)`, or `useSyncReload(entityTypes, reload)` to get one call when several types arrive together (`frontend/src/hooks/useSyncEvent.js`). Both go away as each domain's reads move to queries. Context types (`expense`, `budget`, `people`, `payment_method`, `invoice`) are announced too.

Current consumers:

| Component | Reacts to | Refreshes |
|-----------|-----------|-----------|
| `SummaryPanel` | `income`, `fixed_expense`, `loan`, `investment`, `credit_card` | Monthly Summary, reminders, auto-log suggestions, anomalies |
| `FinancialOverviewModal` loans section | `loan`, `fixed_expense`, `plaid` | Loan list and linked fixed-expense counts |
| `FinancialOverviewModal` investments section | `investment`, `plaid` | Investment list and totals |
| `FinancialOverviewModal` Overview tab | `loan`, `investment`, `credit_card` | Overview totals and items (also reloaded when the tab is selected again) |
| `ImportInbox`, `BankConnections` (Bank Import modal) | `plaid` | Inbox rows; last-synced times and bank errors |
| `CardCycleChecks` | `plaid`, `credit_card` | Bank Import statement checks |
| `InvestmentContributions` | `investment`, `plaid` | Contribution list |
| Loan and investment detail views | (through their list above) | Reload when the list passes the same record down again |
| `CreditCardDetailView` | `credit_card`, `expense`, `payment_method`, `plaid` | Card, payments, statements and billing cycles |
| `IncomeManagementModal` | `income`, `plaid` | Income sources and their bank confirmations |
| `FixedExpensesModal` | `fixed_expense`, `plaid`, `payment_method`, `loan` | Fixed expenses and their pickers |
| Budgets modal (`BudgetsModal`) | `budget`, `expense`; history tab also `income`, `fixed_expense` | Current budgets and history |
| `BudgetPlanTab` | `budget`, `expense`, `income`, `fixed_expense`, `investment` | Plan and savings |
| `AnnualSummary` | `expense`, `income`, `fixed_expense`, `investment`, `loan`, `budget` | Annual figures |
| Analytics Hub views | `expense`, `fixed_expense`, `income`, `budget`, `payment_method`, `people` (Insights also `loan`, `investment`, `credit_card`, `invoice`, `plaid`) | The open view |

A reload started by a sync event is quiet (`hooks/useReloadTracker.js`): no spinner, open forms are kept, and a failed reload leaves the data already on screen.

Add a `useSyncReload` call to any new component that holds server data for one of these entity types, or read it through a query whose key starts with the routing key.

## Self-Update Suppression

Each browser tab generates a stable `TAB_ID` via `crypto.randomUUID()` at module load time (`frontend/src/utils/tabId.js`). Every mutation request includes this ID in the `X-Tab-ID` request header (added by `apiClient` and the credit card/invoice upload helpers). On the backend, `requestContextMiddleware` (`backend/utils/requestContext.js`, an `AsyncLocalStorage`) remembers the header for the rest of the request, and `activityLogService.logEvent` uses it as the broadcast `tabId` unless the caller passed `metadata.tabId`. Services therefore do not need to thread `tabId` through. Events logged outside a request (scheduler, startup) have no tab id and reach every tab. When `useDataSync` receives an event whose `tabId` matches the current tab's `TAB_ID`, it silently discards the event — the tab that made the change already has up-to-date state.

## Reconnection and Backoff

When the SSE connection drops, `useDataSync` schedules a reconnect with exponential backoff:

```
delay = min(3000 * 2^attempt, 30000)  // ms
```

- Attempt 0: 3s
- Attempt 1: 6s
- Attempt 2: 12s
- Attempt 3: 24s
- Attempt 4+: 30s (capped)

The `connectionStatus` state cycles through `'connecting'` → `'connected'` → `'disconnected'` and back to `'connecting'` on each reconnect attempt.

## Debouncing

Each entity type has an independent 500ms debounce timer. Rapid successive events for the same entity type (e.g., bulk expense imports) coalesce into a single refresh call. Different entity types debounce independently.

## Toast Notifications

After each debounced refresh fires, a brief toast appears in the bottom-right corner confirming the update. Toasts auto-dismiss after 2000ms. The `SyncToast` component respects `prefers-reduced-motion` — animations are disabled for users who have requested reduced motion.

| Entity Type | Toast Text |
|-------------|-----------|
| `expense` | ↻ Expenses updated |
| `budget` | ↻ Budget updated |
| `people` | ↻ People updated |
| `payment_method` | ↻ Payment methods updated |
| `loan` | ↻ Loans updated |
| `income` | ↻ Income updated |
| `investment` | ↻ Investments updated |
| `fixed_expense` | ↻ Fixed expenses updated |
| `credit_card` | ↻ Credit cards updated |
| `invoice` | ↻ Receipts updated |
| `plaid` | ↻ Bank import updated |

## Visibility-Based Connection Lifecycle

The `useDataSync` hook integrates with the Page Visibility API to manage the SSE connection based on tab visibility. This eliminates idle CPU usage (~12-13% → near-zero) when the tab is in the background.

### onReconnect Callback

The hook accepts an optional `onReconnect` callback that fires when the SSE connection is re-established after a disconnection (not on the initial connect). This is used by `useContainerUpdateCheck` to detect container restarts by comparing the backend's version/startupId against the baseline captured at page load.

| Tab State | Action |
|-----------|--------|
| Hidden | Close EventSource, clear all debounce and reconnect timers, set status to `disconnected` |
| Visible (was disconnected) | Reset backoff counter, reconnect immediately |
| Visible (already connected) | No-op |

Missed events are not replayed, so every reconnection (after the tab was hidden or after a dropped stream) triggers a full data refresh (all context refreshes, then query invalidation and a window `syncEvent` for every data type). No toast notifications are shown for this bulk catch-up refresh.

The visibility handler is idempotent — repeated hidden/visible events in the same state are safely ignored.

## Keepalive Mechanism

The server sends a keepalive comment every 15 seconds:

```
: keepalive
```

This keeps the connection alive through proxies and load balancers. The 15s interval is well under Cloudflare Tunnel's 100s proxy timeout. A client whose write fails is dropped and its response ended, so the browser reconnects instead of waiting on a silent stream.

## Proxy and Cloudflare Compatibility

The SSE endpoint sets `X-Accel-Buffering: no` to disable nginx response buffering. Combined with the 15s keepalive, this ensures reliable delivery through Cloudflare Tunnel and other reverse proxies.

The SSE route is registered in `server.js` **before** the `generalLimiter` middleware so persistent SSE connections are not subject to the 200 req/min rate limit.

## Monitoring

The active SSE connection count is exposed via `GET /api/health` as `sseConnections` and displayed in the System Information modal under the About tab (System Information → About → Real-Time Sync).

Broadcasts are not written to the activity log (each used to add a `sync_broadcast` row, roughly doubling log writes); they are logged at `debug` level (`SSE: Broadcast sync event`). A one-time migration (`purge_sync_broadcast_logs_v1`) removed the old rows.

## Authentication

Open mode: the stream opens with no credentials. With a password set, `EventSource` can't send an `Authorization` header, so `useDataSync` first calls `POST /api/sync/ticket` (through `authAwareFetch`, so the normal Bearer token and silent refresh apply) and opens `GET /api/sync/events?ticket=<ticket>`. A ticket is random, works **once** and for **30 seconds** (`backend/services/sseTicketService.js`, in memory), so a URL that ends up in a proxy or access log is worthless. The access token itself is never put in a URL, and `?token=` is refused.

Every (re)connect asks for a fresh ticket. If the ticket request fails (for example the session expired), the hook reports `disconnected` and retries with the usual backoff. A connect that is overtaken while its ticket is in flight (the tab was hidden, the hook unmounted, or a newer connect started) is dropped, so at most one stream is ever open. A tab left open across an upgrade runs the old code, which sends `?token=` and gets `401` until the page is reloaded.

## Key Files

| File | Purpose |
|------|---------|
| `backend/services/sseTicketService.js` | Single-use, short-lived stream tickets |
| `backend/services/sseService.js` | Client registry, broadcast, connection count |
| `backend/controllers/syncController.js` | SSE HTTP endpoint handler and ticket issuing |
| `backend/routes/syncRoutes.js` | Routes: `GET /api/sync/events`, `POST /api/sync/ticket` |
| `frontend/src/hooks/useDataSync.js` | EventSource lifecycle, entity type aliases, routing, debounce, backoff |
| `frontend/src/hooks/useSyncEvent.js` | Subscribe a component to window `syncEvent`s for given entity types |
| `frontend/src/hooks/useReloadTracker.js` | Quiet, latest-wins background reloads |
| `frontend/src/queries/announceSyncChange.js` | Invalidate queries and notify subscribers for one routing key |
| `frontend/src/queries/refreshChangedData.js` | Which queries a change to one kind of data makes out of date |
| `backend/utils/requestContext.js` | Request-scoped `X-Tab-ID` for activity-log broadcasts |
| `frontend/src/utils/tabId.js` | Stable per-tab ID, `fetchWithTabId` wrapper |
| `frontend/src/components/shared/SyncToast.jsx` | Toast notification component |
| `frontend/src/components/shared/SyncToast.css` | Toast styles with reduced-motion support |
| `frontend/src/hooks/useContainerUpdateCheck.js` | Hook that uses `onReconnect` to detect container restarts |
| `frontend/src/components/system/UpdateBanner.jsx` | Banner shown when container update is detected |


