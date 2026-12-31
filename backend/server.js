const express = require('express');
const crypto = require('crypto');
const bodyParser = require('body-parser');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const cron = require('node-cron');
const { initializeDatabase, closeDatabase } = require('./database/db');
const expenseRoutes = require('./routes/expenseRoutes');
const backupRoutes = require('./routes/backupRoutes');
const incomeRoutes = require('./routes/incomeRoutes');
const fixedExpenseRoutes = require('./routes/fixedExpenseRoutes');
const loanRoutes = require('./routes/loanRoutes');
const loanBalanceRoutes = require('./routes/loanBalanceRoutes');
const loanPaymentRoutes = require('./routes/loanPaymentRoutes');
const budgetRoutes = require('./routes/budgetRoutes');
const healthRoutes = require('./routes/healthRoutes');
const placeNameRoutes = require('./routes/placeNameRoutes');
const categoryRoutes = require('./routes/categoryRoutes');
const investmentRoutes = require('./routes/investmentRoutes');
const investmentValueRoutes = require('./routes/investmentValueRoutes');
const investmentContributionRoutes = require('./routes/investmentContributionRoutes');
const reminderRoutes = require('./routes/reminderRoutes');
const peopleRoutes = require('./routes/peopleRoutes');
const merchantAnalyticsRoutes = require('./routes/merchantAnalyticsRoutes');
const analyticsRoutes = require('./routes/analyticsRoutes');
const invoiceRoutes = require('./routes/invoiceRoutes');
const paymentMethodRoutes = require('./routes/paymentMethodRoutes');
const billingCycleRoutes = require('./routes/billingCycleRoutes');
const activityLogRoutes = require('./routes/activityLogRoutes');
const settingsRoutes = require('./routes/settingsRoutes');
const syncRoutes = require('./routes/syncRoutes');
const authRoutes = require('./routes/authRoutes');
const plaidRoutes = require('./routes/plaidRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const { logPlaidStatus } = require('./config/plaid');
const plaidSettingsService = require('./services/plaidSettingsService');
const backupService = require('./services/backupService');
const backupFileService = require('./services/backupFileService');
const authService = require('./services/authService');
const activityLogService = require('./services/activityLogService');
const sseService = require('./services/sseService');
const billingCycleSchedulerService = require('./services/billingCycleSchedulerService');
const plaidSyncSchedulerService = require('./services/plaidSyncSchedulerService');
const loanPaymentBankCheckService = require('./services/loanPaymentBankCheckService');
const plaidRetentionService = require('./services/plaidRetentionService');
const versionCheckService = require('./services/versionCheckService');
const logger = require('./config/logger');
const { parseTrustProxy, RATE_LIMIT_VALIDATION } = require('./config/trustProxy');
const { BANK_FILE_IMPORT_PATH, BANK_FILE_IMPORT_LIMIT } = require('./config/requestLimits');
const { errorHandler } = require('./middleware/errorHandler');
const { requestContextMiddleware } = require('./utils/requestContext');
const { createGracefulShutdown } = require('./utils/gracefulShutdown');
const { authMiddleware } = require('./middleware/authMiddleware');
const hostGuard = require('./middleware/hostGuard');
const crossSiteGuard = require('./middleware/crossSiteGuard');

// Wire SSE service into activityLogService (avoids circular dependency)
activityLogService.setSseService(sseService);

const app = express();
const PORT = process.env.PORT || 2626;
const shouldStartRuntime = process.env.NODE_ENV !== 'test';

// Generate a unique startup ID that changes on every process restart
// Used by the frontend to detect container updates/restarts
try {
  app.locals.startupId = crypto.randomUUID();
} catch {
  app.locals.startupId = Date.now().toString(36) + Math.random().toString(36).slice(2);
  logger.warn('crypto.randomUUID() unavailable, using fallback startupId');
}
logger.info(`Startup ID generated: ${app.locals.startupId}`);

// Whose X-Forwarded-* headers to believe: decides the client IP for rate limits and whether a request counts as HTTPS
app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));

// Security middleware - Helmet sets various HTTP headers for security
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      // Plaid Link loads its script and iframe from Plaid's CDN
      scriptSrc: ["'self'", "'unsafe-inline'", "https://cdn.plaid.com"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:"],
      connectSrc: ["'self'", "https://*.plaid.com"],
      fontSrc: ["'self'"],
      objectSrc: ["'self'", "blob:"], // Allow PDF objects from blob URLs
      frameSrc: ["'self'", "blob:", "https://cdn.plaid.com"], // Allow iframes with blob URLs for PDF viewing
      upgradeInsecureRequests: null // Disable for local network use
    }
  },
  crossOriginEmbedderPolicy: false, // Allow embedding for local network
  crossOriginResourcePolicy: { policy: "cross-origin" } // Allow cross-origin for local network
}));

// Rate limiting configuration. The limits are named once and also used for the startup log line below.
const RATE_LIMITS = {
  general: 1000, // per minute
  upload: 30, // per 15 minutes
  backup: 5, // per hour
  authFailures: 10, // per 15 minutes
  authFailuresTotal: 100 // per 15 minutes, all clients together
};

// General API rate limit: per minute per IP
// Note: The app fires ~8 parallel requests on page load/month change,
// so rapid navigation needs headroom. This is a local network app.
const generalLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: RATE_LIMITS.general,
  message: { error: 'Too many requests, please try again later' },
  validate: RATE_LIMIT_VALIDATION,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path === '/api/health' // Skip health checks
});

// Rate limit for file uploads
const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: RATE_LIMITS.upload,
  message: { error: 'Too many file uploads, please try again later' },
  validate: RATE_LIMIT_VALIDATION,
  standardHeaders: true,
  legacyHeaders: false
});

// Strict rate limit for backup/restore
const backupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: RATE_LIMITS.backup,
  message: { error: 'Too many backup operations, please try again later' },
  validate: RATE_LIMIT_VALIDATION,
  standardHeaders: true,
  legacyHeaders: false
});

// Brute-force guard for the password routes: failed attempts per IP.
// Successful requests are not counted, so signing in normally never uses up the allowance.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: RATE_LIMITS.authFailures,
  skipSuccessfulRequests: true,
  message: { error: 'Too many failed attempts, please try again in 15 minutes' },
  validate: RATE_LIMIT_VALIDATION,
  standardHeaders: true,
  legacyHeaders: false
});

// The same guard across all clients, so guessing from many addresses does not multiply the allowance
const authTotalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: RATE_LIMITS.authFailuresTotal,
  keyGenerator: () => 'all',
  skipSuccessfulRequests: true,
  message: { error: 'Too many failed attempts, please try again in 15 minutes' },
  standardHeaders: false,
  legacyHeaders: false
});

// Refuse unknown host names in open mode. First, so it also covers the sync routes below.
app.use('/api', hostGuard);

// SSE sync route — registered BEFORE generalLimiter so persistent connections
// are not counted against the per-IP rate limit.
// The routes carry their own auth (see routes/syncRoutes.js): a single-use ticket for the stream when Password_Gate
// is active, and the normal Bearer token to obtain one.
app.use('/api/sync', syncRoutes);

// Apply general rate limiting to all API routes
app.use('/api', generalLimiter);

// CORS — restricted to configured origin or same-origin (no explicit origin header)
if (!process.env.CORS_ORIGIN && process.env.NODE_ENV === 'production') {
  logger.warn(
    'CORS_ORIGIN is not set in production. Cross-origin requests will be rejected ' +
    '(same-origin only). Set CORS_ORIGIN explicitly if browsers on other origins must connect.'
  );
}
const corsOptions = {
  origin: process.env.CORS_ORIGIN || false,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization']
};
app.use(cors(corsOptions));

// Cookie parser — required for refresh token cookie handling
app.use(cookieParser());

// Body parsers
// Bank file import posts a whole CSV export as JSON; allow more than the 100 kB default on those routes only
app.use(BANK_FILE_IMPORT_PATH, bodyParser.json({ limit: BANK_FILE_IMPORT_LIMIT }));
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// Remember the originating tab (X-Tab-ID) so activity-log events can skip the sender on SSE broadcast
app.use('/api', requestContextMiddleware);

// Refuse state-changing requests sent by a page on another site (open mode accepts them without credentials)
app.use('/api', crossSiteGuard);

// Auth routes — registered BEFORE authMiddleware (public endpoints)
app.post('/api/auth/login', authTotalLimiter, authLimiter);
app.put('/api/auth/password', authTotalLimiter, authLimiter);
app.delete('/api/auth/password', authTotalLimiter, authLimiter);
app.use('/api/auth', authRoutes);

// Auth middleware — enforces JWT auth when Password_Gate is active
app.use('/api', authMiddleware);

// API routes
// Health check endpoint (no rate limiting)
app.use('/api', healthRoutes);

// Expense API routes
app.use('/api', expenseRoutes);

// Backup API routes - apply strict backup rate limiting only to write operations
// Download (GET /api/backup) and list (GET /api/backup/list) are excluded from rate limiting
app.use('/api/backup/manual', backupLimiter);
app.use('/api/backup/restore', backupLimiter);
app.use('/api/backup/restore-archive', backupLimiter);
app.use('/api', backupRoutes);

// Income API routes
app.use('/api/income', incomeRoutes);

// Fixed expense API routes
app.use('/api/fixed-expenses', fixedExpenseRoutes);

// Loan API routes
app.use('/api/loans', loanRoutes);

// Loan balance API routes
app.use('/api/loan-balances', loanBalanceRoutes);

// Loan payment API routes (payment-based tracking for loans and mortgages)
app.use('/api/loans', loanPaymentRoutes);

// Budget API routes
app.use('/api/budgets', budgetRoutes);

// Place name API routes
app.use('/api/expenses/place-names', placeNameRoutes);

// Category API routes
app.use('/api/categories', categoryRoutes);

// Investment API routes
app.use('/api/investments', investmentRoutes);

// Investment value API routes
app.use('/api/investment-values', investmentValueRoutes);

// Investment contribution API routes (spec 3.3)
app.use('/api/investment-contributions', investmentContributionRoutes);

// Reminder API routes
app.use('/api/reminders', reminderRoutes);

// People API routes
app.use('/api/people', peopleRoutes);

// Merchant Analytics API routes
app.use('/api', merchantAnalyticsRoutes);

// Spending Patterns & Predictions Analytics API routes
app.use('/api/analytics', analyticsRoutes);

// Invoice API routes - apply upload rate limiting for POST requests
app.post('/api/invoices/upload', uploadLimiter);
app.use('/api/invoices', invoiceRoutes);

// Payment Method API routes - apply upload rate limiting for statement uploads
app.post('/api/payment-methods/:id/statements', uploadLimiter);
app.use('/api/payment-methods', paymentMethodRoutes);

// Billing Cycle History API routes (nested under payment-methods)
app.use('/api/payment-methods', billingCycleRoutes);

// Activity Log API routes
app.use('/api/activity-logs', activityLogRoutes);

// Settings API routes
app.use('/api/settings/timezone', settingsRoutes);
app.use('/api/settings/notifications', notificationRoutes);

// Plaid bank connections and Import Inbox (503 unless PLAID_* env vars are configured)
app.use('/api/plaid', plaidRoutes);

// Serve static files from the React app (after build)
// In container (production/staging): /app/frontend/dist, in development: ../frontend/dist
const isContainerEnv = process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'staging';
const frontendPath = isContainerEnv
  ? path.join('/app', 'frontend', 'dist')
  : path.join(__dirname, '..', 'frontend', 'dist');

app.use(express.static(frontendPath));

// Catch-all handler: send back React's index.html for any non-API routes
app.get('/{*splat}', (req, res) => {
  res.sendFile(path.join(frontendPath, 'index.html'));
});

// Error handling middleware (must be last)
app.use(errorHandler);

// Captured at startup so the shutdown handler can stop them. Anything registered
// here keeps the event loop alive and must be torn down before the process exits.
let httpServer = null;
const scheduledTasks = [];
let initialBillingCycleTimer = null;

// Importing the Express app is safe for Supertest: production startup side effects
// only run when this module is loaded by the real server process.
if (shouldStartRuntime) {
  initializeDatabase()
  .then(async () => {
    // Connection settings (foreign keys, busy timeout, WAL) are applied when the connection opens (db.js)

    // Initialize default admin user for auth infrastructure
    try {
      await authService.initializeDefaultUser();
    } catch (error) {
      logger.error('Auth initialization failed during startup (non-blocking):', error);
    }

    // Check for version upgrades and log to activity log (fire-and-forget)
    try {
      await versionCheckService.checkAndLogVersionUpgrade();
    } catch (error) {
      logger.error('Version check failed during startup (non-blocking):', error);
    }

    // Plaid keys saved in Settings (environment variables, when set, take precedence)
    try {
      await plaidSettingsService.load();
    } catch (error) {
      logger.error('Loading Plaid settings failed during startup (non-blocking):', error);
    }

    try {
      await backupFileService.removeAbandonedDownloads();
    } catch (error) {
      logger.error('Removing abandoned backup downloads failed during startup (non-blocking):', error);
    }

    httpServer = app.listen(PORT, '0.0.0.0', () => {
      logger.info('=== Expense Tracker Server Started ===');
      logger.info(`Environment Configuration:`);
      logger.info(`  - LOG_LEVEL: ${logger.getLogLevel()}`);
      logger.info(`  - TZ: Etc/UTC`);
      logger.info(`  - PORT: ${PORT}`);
      logger.info(`  - NODE_ENV: ${process.env.NODE_ENV || 'development'}`);
      logger.info('');
      logger.info('Security features enabled:');
      logger.info('  - Helmet security headers');
      logger.info(`  - Rate limiting (${RATE_LIMITS.general} req/min general, ${RATE_LIMITS.upload} uploads/15min, ${RATE_LIMITS.backup} backups/hr, ${RATE_LIMITS.authFailures} failed logins/15min)`);
      logger.info('  - CORS restricted (origin: ' + (process.env.CORS_ORIGIN || 'same-origin') + ')');
      logger.info('  - Auth middleware (Password_Gate: ' + (authService.isPasswordGateActive() ? 'active' : 'Open_Mode') + ')');
      logger.info('');
      logger.info(`Server is running on port ${PORT}`);
      logPlaidStatus();
      logger.info(`API available at http://localhost:${PORT}/api`);
      logger.info(`Frontend available at http://localhost:${PORT}`);
      logger.info('');
      logger.info('To access from other devices on your network:');
      logger.info('Find your local IP address and use: http://YOUR_LOCAL_IP:' + PORT);
      
      // Start backup scheduler
      backupService.startScheduler();
      const config = backupService.getConfig();
      if (config.enabled) {
        const nextBackup = backupService.getNextBackupTime();
        logger.info('');
        logger.info('Automatic backups enabled');
        logger.info(`Next backup: ${nextBackup ? nextBackup.toLocaleString() : 'Not scheduled'}`);
      }
      
      // Start activity log cleanup scheduler
      // Runs daily at 2:00 AM UTC (equivalent to 9:00 PM EST / 10:00 PM EDT)
      scheduledTasks.push(cron.schedule('0 2 * * *', async () => {
        try {
          logger.debug('Starting scheduled activity log cleanup...');
          await activityLogService.cleanupOldEvents();
        } catch (error) {
          logger.error('Activity log cleanup failed:', error);
        }
      }, { timezone: 'Etc/UTC' }));
      logger.info('');
      logger.info('Activity log cleanup scheduled (daily at 2:00 AM UTC)');
      
      // Start billing cycle auto-generation scheduler
      // Runs hourly at :00 UTC — date-driven model checks business date transitions
      scheduledTasks.push(cron.schedule('0 * * * *', async () => {
        await billingCycleSchedulerService.runAutoGeneration();
      }, { timezone: 'Etc/UTC' }));
      logger.info('');
      logger.info('Billing cycle auto-generation scheduled (hourly UTC)');
      
      // Initial run after startup to catch missed cycles during downtime (Req 5.3)
      initialBillingCycleTimer = setTimeout(async () => {
        logger.info('Running initial billing cycle auto-generation check...');
        await billingCycleSchedulerService.runAutoGeneration();
      }, 60000);

      // Automatic Plaid sync: the tick is cheap (no-op unless Plaid is configured, auto sync is on, it is
      // within active hours and a bank is due); also catches up after downtime
      scheduledTasks.push(cron.schedule(plaidSyncSchedulerService.TICK_CRON, async () => {
        await plaidSyncSchedulerService.tick();
      }, { timezone: 'Etc/UTC' }));
      logger.info('Bank auto sync check scheduled (every 5 minutes; syncs per Bank Import settings)');

      // Ignored bank transactions older than the retention period are deleted (no-op without Plaid)
      scheduledTasks.push(cron.schedule('30 2 * * *', async () => {
        await plaidRetentionService.run();
      }, { timezone: 'Etc/UTC' }));
      logger.info('Bank import retention cleanup scheduled (daily at 2:30 AM UTC)');

      // Loan payments from a bank account still not recorded 5 days after their due date (Discord; no-op without
      // Plaid, outside 8 am to 10 pm business time, or when the notification is off)
      scheduledTasks.push(cron.schedule('20 * * * *', async () => {
        try {
          await loanPaymentBankCheckService.check();
        } catch (err) {
          logger.warn('Loan payment bank check failed', { error: err.message });
        }
      }, { timezone: 'Etc/UTC' }));
      logger.info('Loan payment bank check scheduled (hourly)');
    });
  })
  .catch((err) => {
    logger.error('Failed to initialize database:', err);
    process.exit(1);
  });
}

const shutdown = createGracefulShutdown({ logger, closeDatabase, sseService, backupService });

// Resources are read at signal time, not registration time — they are assigned once
// the database has initialised and the listener is up.
const onSignal = (signal) =>
  shutdown(signal, {
    httpServer,
    scheduledTasks,
    timers: [initialBillingCycleTimer]
  });

if (shouldStartRuntime) {
  process.on('SIGTERM', () => onSignal('SIGTERM'));
  process.on('SIGINT', () => onSignal('SIGINT'));
}

module.exports = app;
