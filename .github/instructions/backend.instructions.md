---
description: "Use when editing backend Express code: routes, controllers, services, repositories, middleware, auth, logging, error handling."
applyTo: "backend/**/*.js"
---
# Backend Conventions

## Error Handling

- Current state: most controllers still wrap their body in `try/catch` and send `res.status(...).json({ error })` themselves. `plaidController`, `budgetPlanController`, `notificationController` and `peopleController` use `asyncHandler`; migrating the rest is tracked as P1-E in `specs/architecture-modernization/spec.md` (one controller per PR). `billingCycleController`, `settingsController`, `reminderController`, `placeNameController`, `syncController`, `investmentController`, `merchantAnalyticsController`, `activityLogController`, `investmentValueController`, `incomeController`, `fixedExpenseController`, `backupController`, `creditCardStatementController` and `creditCardPaymentController` are migrated too (the two card controllers share `controllers/creditCardRouteSupport.js`). `budgetController` is migrated with its own wrapper, because its routes answer `{ error: { code, message } }`; `budgetService` sets the `code`. Auth uses `asyncHandler` with a route-local compatibility handler and retains best-effort logout catches; its exception is recorded in the P1-E Slice Log.
- A controller's own catch-all must answer with `sendServerError(req, res, error)` from `backend/middleware/errorHandler.js`, never `res.status(500).json({ error: error.message })` (ESLint `no-restricted-syntax` makes that an error in `backend/`). It logs the real error and sends the client the same message `errorHandler` would.
- `loanBalanceController` is migrated: all six routes use `asyncHandler` once. Four routes retain forced-500 service failures via route-local status compatibility middleware, then use central logging/formatting; local 400/404 responses stay inline and create/update retain the existing service `fail()` statuses. This parity exception is recorded in the P1-E Slice Log.
- When editing an existing controller, follow its existing pattern unless the change is that controller's P1-E migration. New controllers use `asyncHandler` from `backend/middleware/errorHandler.js` and let errors reach `errorHandler` (registered last in `server.js`).
- Services throw errors with `error.statusCode` set (400 validation, 404 not found, 409 conflict): use `fail(message, statusCode)` from `backend/utils/httpError.js`. Honour `error.statusCode` instead of hard-coding 500.
- What `errorHandler` tells the client: a 4xx always gets the specific message. A 5xx gets `Internal server error` outside development, unless the error is marked `expose: true`, which `fail()` does (use it for a 5xx the user can act on, e.g. a missing encryption key or Plaid's "log in again"). A bare `Error` or an unexpected throw is therefore a generic 500; the full error and stack are always logged.
- SQLite constraint violations need no controller code: an error with `code: 'SQLITE_CONSTRAINT'` and no status becomes 409 (UNIQUE, or FOREIGN KEY on a `DELETE`) or 400 (FOREIGN KEY otherwise, CHECK, NOT NULL) with a generic message. When the user needs a specific message ("A person named Ann already exists"), catch it in the service and throw `fail(message, status)`. Never match `'UNIQUE constraint failed'` in a controller.
- Never send stack traces to clients outside `NODE_ENV=development`.

```javascript
const { asyncHandler } = require('../middleware/errorHandler');

router.get('/items', asyncHandler(async (req, res) => {
  res.json(await itemService.getAll());
}));
```

## Logging

- `const logger = require('../config/logger');` then `logger.debug|info|warn|error(message, context)`. Include IDs/values in the context object.
- `LOG_LEVEL` (`debug`, `info` default, `warn`, `error`) controls output.

## Auth

- `authMiddleware` is applied to all of `/api` in `server.js`. Public endpoints are listed in `PUBLIC_ENDPOINTS` in `backend/middleware/authMiddleware.js` (`GET /api/health`, `GET /api/auth/status`, `POST /api/auth/login`, `POST /api/auth/refresh`); add new public endpoints there.
- Open mode (no password) lets everything through; password gate requires `Authorization: Bearer <accessToken>`. The SSE stream (`/api/sync/events`) takes a single-use ticket (`?ticket=`) from `POST /api/sync/ticket` (`sseAuthMiddleware`); the access token is never put in a URL.
- `PUBLIC_ENDPOINTS` entries are full paths (`/api/...`). The middleware is mounted with `app.use('/api', ...)`, where `req.path` has the mount stripped, so it compares `req.baseUrl + req.path`. Test auth wiring against the real app (`backend/server.smoke.integration.test.js`), not a hand-built one.

## Data Access

- `getDatabase()` returns a memoised, process-wide connection. Never `db.close()` it in request code; only backup restore uses `closeDatabase()`.
- Use parameterized SQL (`?` placeholders) in repositories.
- Money: round to cents (`Math.round(x * 100) / 100`). Credit card calculations use `COALESCE(posted_date, date)` and `COALESCE(original_cost, amount)`.

## Activity Log

Log user-visible mutations with `activityLogService.logEvent(eventType, entityType, entityId, userAction, metadata)` (`<entity>_added|_updated|_deleted`). It never throws. The originating tab's `X-Tab-ID` is picked up automatically from the request (`backend/utils/requestContext.js`) so that tab ignores the SSE broadcast; pass `tabId` in `metadata` only to override it. The `entityType` is the SSE sync key: if it is new, add it to `ENTITY_TYPE_ALIASES` / the routing sets in `frontend/src/hooks/useDataSync.js` or other tabs will not refresh (see `docs/features/REAL_TIME_SYNC.md`).
