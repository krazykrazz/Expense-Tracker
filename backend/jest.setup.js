/**
 * Jest Setup File for Backend Tests
 * 
 * This file runs before each test file.
 * It configures the test environment to use an in-memory SQLite database
 * instead of the production database.
 * 
 * IMPORTANT: Tests that need to work with real files (like backup tests)
 * should set process.env.SKIP_TEST_DB = 'true' before importing the database module.
 * 
 * NOTE: Database cleanup is handled by individual tests in their afterEach hooks.
 * This setup only initializes the test database once.
 * 
 * CI RELIABILITY FEATURES:
 * - Increased timeouts for CI environments
 * - Console suppression to reduce noise
 * - Directory initialization for file-based tests
 */

const fs = require('fs');
const path = require('path');
const { getConfigDir } = require('./config/paths');
const { getTestDatabase, closeTestDatabase, closeDatabase } = require('./database/db');

// Detect CI environment
const isCI = process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true';

// Global test timeout - longer in CI due to slower runners. A property-based test runs FAST_CHECK_NUM_RUNS cases inside
// one jest test, so its runtime grows with that number: the nightly deep run (200 cases) timed out suites that pass at
// CI's 15. Allow 2 s per case; at 15 cases or fewer this is below the base value and nothing changes.
const baseTimeout = isCI ? 45000 : 30000;
const pbtRuns = parseInt(process.env.FAST_CHECK_NUM_RUNS, 10) || 0;
jest.setTimeout(Math.max(baseTimeout, pbtRuns * 2000));

// Ensure required directories exist for file-based tests
const ensureTestDirectories = () => {
  const configDir = getConfigDir();
  const directories = [
    path.join(configDir, 'database'),
    path.join(configDir, 'backups'),
    path.join(configDir, 'invoices'),
    path.join(configDir, 'invoices', 'temp'),
    path.join(configDir, 'config')
  ];

  for (const dir of directories) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
};

// Initialize directories before any tests run
ensureTestDirectories();

// Track if we've initialized the test database
let testDbInitialized = false;

// Before all tests in a file, ensure test database is ready
beforeAll(async () => {
  // Skip test database setup for tests that need real files
  if (process.env.SKIP_TEST_DB === 'true') {
    return;
  }
  
  try {
    await getTestDatabase();
    testDbInitialized = true;
  } catch (err) {
    console.error('Failed to initialize test database:', err);
    throw err;
  }
});

// NOTE: We do NOT reset the database in beforeEach anymore.
// Each test is responsible for its own cleanup in afterEach.
// This prevents race conditions with tests that store db references.

// After all tests complete, close the database connection
afterAll(async () => {
  if (process.env.SKIP_TEST_DB === 'true') {
    // Suites that use the real database file leave its connection open. The files of a run share one process, and
    // the database is in WAL mode, so a connection leaked by one file would hold locks on the file the next
    // file restores over.
    await closeDatabase();
    return;
  }
  
  // Close the per-worker database connection and clean up the file.
  // Must be awaited: the next test file in this worker reuses the same path.
  if (typeof closeTestDatabase === 'function') {
    await closeTestDatabase();
  }
  testDbInitialized = false;
});

// Suppress console output during tests unless explicitly needed
const originalConsole = { ...console };
beforeAll(() => {
  // Only suppress in CI or when NODE_ENV is test
  if (isCI || process.env.NODE_ENV === 'test') {
    console.log = jest.fn();
    console.warn = jest.fn();
    // Keep console.error for debugging test failures
    // console.error = jest.fn();
  }
});

afterAll(() => {
  // Restore console
  if (isCI || process.env.NODE_ENV === 'test') {
    Object.assign(console, originalConsole);
  }
});

// Export CI detection for use in tests
global.isCI = isCI;
