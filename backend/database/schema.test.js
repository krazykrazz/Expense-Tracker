/**
 * Unit tests for the consolidated database schema.
 *
 * Verifies table creation, seed data, migration tracking,
 * PRAGMA settings, column defaults, idempotency, and triggers.
 *
 * Requirements: 1.1, 1.4, 2.1, 2.4, 2.5, 3.2, 3.3, 7.2, 7.3, 8.2, 8.3
 */
const { createIsolatedTestDb, cleanupIsolatedTestDb } = require('../test/dbIsolation');
const { ALL_STATEMENTS } = require('./schema');
const { runMigrations, checkMigrationApplied } = require('./migrations');

// Helper: promisify db.all
function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });
}

// Helper: promisify db.get
function dbGet(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
  });
}

// Helper: promisify db.run
function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) return reject(err);
      resolve(this);
    });
  });
}

describe('Consolidated Schema – Unit Tests', () => {
  let db;

  beforeAll(async () => {
    db = await createIsolatedTestDb();
  });

  afterAll(() => {
    cleanupIsolatedTestDb(db);
  });

  // ── Requirement 1.1, 2.1, 7.2: All 25 tables created ──

  const EXPECTED_TABLES = [
    'schema_migrations', 'expenses', 'monthly_gross', 'income_sources',
    'fixed_expenses', 'loans', 'loan_balances',
    'loan_payments', 'budgets', 'budget_allocations', 'investments', 'investment_values', 'investment_contributions',
    'people', 'expense_people', 'expense_invoices', 'place_names',
    'reminders', 'dismissed_anomalies', 'anomaly_suppression_rules',
    'payment_methods', 'credit_card_payments', 'credit_card_statements',
    'credit_card_billing_cycles', 'activity_logs', 'settings', 'users',
    'plaid_items', 'plaid_accounts', 'plaid_transactions', 'plaid_fixed_expense_links', 'plaid_income_links',
    'plaid_card_payment_links', 'plaid_insurance_links', 'plaid_reimbursement_links', 'plaid_split_links',
    'plaid_contribution_links', 'plaid_loan_balance_links'
  ];

  test('creates exactly 38 tables', async () => {
    const rows = await dbAll(
      db,
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    );
    const tableNames = rows.map(r => r.name).sort();
    expect(tableNames).toEqual([...EXPECTED_TABLES].sort());
    expect(tableNames).toHaveLength(38);
  });

  test('plaid_transactions allows one bank transaction per expense', async () => {
    await dbRun(db, "INSERT INTO expenses (date, amount, type, week, method) VALUES ('2026-01-05', 10, 'Other', 1, 'Cash')");
    const expense = await dbGet(db, 'SELECT id FROM expenses ORDER BY id DESC LIMIT 1');
    await dbRun(db, "INSERT INTO plaid_transactions (transaction_id, amount, date, status, expense_id) VALUES ('t1', 10, '2026-01-05', 'matched', ?)", [expense.id]);
    // Unlinked rows (NULL expense_id) are not constrained
    await dbRun(db, "INSERT INTO plaid_transactions (transaction_id, amount, date) VALUES ('t2', 10, '2026-01-05')");
    await dbRun(db, "INSERT INTO plaid_transactions (transaction_id, amount, date) VALUES ('t3', 10, '2026-01-05')");
    await expect(
      dbRun(db, "INSERT INTO plaid_transactions (transaction_id, amount, date, status, expense_id) VALUES ('t4', 10, '2026-01-05', 'added', ?)", [expense.id])
    ).rejects.toThrow(/UNIQUE constraint failed/);
  });

  // ── Requirement 1.4: Default payment methods seeded ──

  test('seeds 4 default payment methods (Cash, Debit, Cheque, Credit Card)', async () => {
    const rows = await dbAll(db, 'SELECT display_name FROM payment_methods ORDER BY id');
    const names = rows.map(r => r.display_name);
    expect(names).toEqual(['Cash', 'Debit', 'Cheque', 'Credit Card']);
  });

  // ── Requirement 2.4, 3.2, 3.3: consolidated_schema_v1 migration recorded ──

  test('records consolidated_schema_v1 migration entry after runMigrations', async () => {
    await runMigrations(db);
    const applied = await checkMigrationApplied(db, 'consolidated_schema_v1');
    expect(applied).toBe(true);
  });

  // ── Requirement 2.1: PRAGMA foreign_keys ON ──

  test('has PRAGMA foreign_keys enabled', async () => {
    const row = await dbGet(db, 'PRAGMA foreign_keys');
    expect(row.foreign_keys).toBe(1);
  });

  // ── Requirement 8.2: effective_balance defaults to NULL ──

  test('effective_balance defaults to NULL on credit_card_billing_cycles', async () => {
    // Insert a minimal billing cycle row
    await dbRun(db, `
      INSERT INTO payment_methods (type, display_name, full_name, is_active)
      VALUES ('credit_card', 'Test CC', 'Test Credit Card', 1)
    `);
    const pm = await dbGet(db, "SELECT id FROM payment_methods WHERE display_name = 'Test CC'");

    await dbRun(db, `
      INSERT INTO credit_card_billing_cycles
        (payment_method_id, cycle_start_date, cycle_end_date,
         actual_statement_balance, calculated_statement_balance)
      VALUES (?, '2024-01-01', '2024-01-31', 100.0, 95.0)
    `, [pm.id]);

    const row = await dbGet(db, `
      SELECT effective_balance FROM credit_card_billing_cycles
      WHERE payment_method_id = ?
    `, [pm.id]);

    expect(row.effective_balance).toBeNull();
  });

  // ── Requirement 8.3: balance_type defaults to 'calculated' ──

  test("balance_type defaults to 'calculated' on credit_card_billing_cycles", async () => {
    const row = await dbGet(db, `
      SELECT balance_type FROM credit_card_billing_cycles LIMIT 1
    `);
    expect(row.balance_type).toBe('calculated');
  });

  // ── Requirement 2.5, 3.2: runMigrations no-ops when already applied ──

  test('runMigrations is a no-op when consolidated_schema_v1 already exists', async () => {
    // Ensure it's applied
    await runMigrations(db);

    // Count entries before
    const before = await dbGet(
      db,
      "SELECT COUNT(*) as cnt FROM schema_migrations WHERE migration_name = 'consolidated_schema_v1'"
    );

    // Run again
    await runMigrations(db);

    // Count entries after — should be the same (INSERT OR IGNORE)
    const after = await dbGet(
      db,
      "SELECT COUNT(*) as cnt FROM schema_migrations WHERE migration_name = 'consolidated_schema_v1'"
    );

    expect(after.cnt).toBe(before.cnt);
    expect(after.cnt).toBe(1);
  });

  test('plaid_transactions_pfc_v1 adds the category columns to a database created before them', async () => {
    await runMigrations(db);
    const pfcColumns = async () => (await dbAll(db, 'PRAGMA table_info(plaid_transactions)'))
      .map(c => c.name).filter(name => name.startsWith('pfc_'));
    for (const column of await pfcColumns()) {
      await dbRun(db, `ALTER TABLE plaid_transactions DROP COLUMN ${column}`);
    }
    await dbRun(db, "DELETE FROM schema_migrations WHERE migration_name = 'plaid_transactions_pfc_v1'");
    expect(await pfcColumns()).toEqual([]);

    await runMigrations(db);

    expect(await pfcColumns()).toEqual(['pfc_primary', 'pfc_detailed', 'pfc_confidence']);
    expect(await checkMigrationApplied(db, 'plaid_transactions_pfc_v1')).toBe(true);
  });

  test('plaid_capture_v1 adds the capture and bucket columns and sorts categorised rows into Not expenses', async () => {
    const ADDED = ['merchant_entity_id', 'logo_url', 'website', 'original_description', 'payment_channel', 'review_bucket', 'bucket_overridden'];
    const columns = async () => (await dbAll(db, 'PRAGMA table_info(plaid_transactions)')).map(c => c.name).filter(name => ADDED.includes(name));
    await runMigrations(db);
    await dbRun(db, 'DROP INDEX IF EXISTS idx_plaid_transactions_merchant_entity');
    for (const column of await columns()) {
      await dbRun(db, `ALTER TABLE plaid_transactions DROP COLUMN ${column}`);
    }
    await dbRun(db, "DELETE FROM schema_migrations WHERE migration_name = 'plaid_capture_v1'");
    expect(await columns()).toEqual([]);

    await dbRun(db, "INSERT INTO plaid_items (item_id, institution_name, access_token_enc, environment) VALUES ('mig-item', 'Bank', 'v1:x:y:z', 'sandbox')");
    const item = await dbGet(db, "SELECT id FROM plaid_items WHERE item_id = 'mig-item'");
    await dbRun(db, "INSERT INTO plaid_accounts (plaid_item_id, account_id, name, payment_method_id) VALUES (?, 'mig-chq', 'Chequing', 2)", [item.id]);
    await dbRun(db, "INSERT INTO plaid_accounts (plaid_item_id, account_id, name, payment_method_id) VALUES (?, 'mig-card', 'Visa', 4)", [item.id]);
    const chq = (await dbGet(db, "SELECT id FROM plaid_accounts WHERE account_id = 'mig-chq'")).id;
    const card = (await dbGet(db, "SELECT id FROM plaid_accounts WHERE account_id = 'mig-card'")).id;
    const stage = (tid, account, amount, status, primary, detailed = null, name = 'X') => dbRun(db,
      'INSERT INTO plaid_transactions (transaction_id, plaid_account_id, amount, date, name, status, pfc_primary, pfc_detailed) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [tid, account, amount, '2026-10-01', name, status, primary, detailed]);
    await stage('mig-xfer', chq, 300, 'new', 'TRANSFER_OUT');
    await stage('mig-etransfer', chq, 12, 'new', 'TRANSFER_OUT', 'TRANSFER_OUT_ACCOUNT_TRANSFER', 'Joliet Cutler - INTERAC e-Transfer®');
    await stage('mig-xfer-ignored', chq, 75, 'ignored', 'TRANSFER_OUT', null, 'Transfer out');
    await stage('mig-loan', chq, 900, 'new', 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_CAR_PAYMENT');
    await stage('mig-card-pay', card, -500, 'new', 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT');
    await stage('mig-insurer', chq, -105.3, 'new', 'TRANSFER_IN');
    await stage('mig-refund', card, -20, 'new', 'GENERAL_MERCHANDISE', null, 'AMAZON REFUND');
    await stage('mig-no-pfc', chq, 300, 'new', null);
    await stage('mig-added', chq, 300, 'added', 'TRANSFER_OUT');

    await runMigrations(db);

    expect(await columns()).toEqual(ADDED);
    expect(await checkMigrationApplied(db, 'plaid_capture_v1')).toBe(true);
    expect(await dbGet(db, "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_plaid_transactions_merchant_entity'")).toBeDefined();
    const rows = await dbAll(db, "SELECT transaction_id, review_bucket FROM plaid_transactions WHERE transaction_id LIKE 'mig-%' ORDER BY transaction_id");
    expect(Object.fromEntries(rows.map(r => [r.transaction_id, r.review_bucket]))).toEqual({
      'mig-added': 'spending', 'mig-card-pay': 'spending', 'mig-etransfer': 'spending', 'mig-insurer': 'spending',
      'mig-loan': 'spending', 'mig-no-pfc': 'spending', 'mig-refund': 'spending', 'mig-xfer': 'not_expense',
      'mig-xfer-ignored': 'not_expense'
    });
  });

  test('plaid_accounts_investment_v1 adds investment_id (unlinked when the investment is deleted) to a database created before it', async () => {
    await runMigrations(db);
    await dbRun(db, 'PRAGMA foreign_keys = OFF');
    try {
      await dbRun(db, 'DROP TABLE plaid_accounts');
      await dbRun(db, `CREATE TABLE plaid_accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT, plaid_item_id INTEGER NOT NULL, account_id TEXT NOT NULL UNIQUE, name TEXT, mask TEXT,
        type TEXT, subtype TEXT, payment_method_id INTEGER, current_balance REAL, available_balance REAL, credit_limit REAL,
        balance_currency TEXT, balance_as_of TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
    } finally {
      await dbRun(db, 'PRAGMA foreign_keys = ON');
    }
    await dbRun(db, "DELETE FROM schema_migrations WHERE migration_name = 'plaid_accounts_investment_v1'");
    await dbRun(db, "INSERT INTO plaid_items (item_id, institution_name, access_token_enc, environment) VALUES ('inv-item', 'Bank', 'v1:x:y:z', 'sandbox')");
    const item = await dbGet(db, "SELECT id FROM plaid_items WHERE item_id = 'inv-item'");
    await dbRun(db, "INSERT INTO plaid_accounts (plaid_item_id, account_id, name, type) VALUES (?, 'inv-rrsp', 'RRSP', 'investment')", [item.id]);
    const columns = async () => (await dbAll(db, 'PRAGMA table_info(plaid_accounts)')).map(c => c.name);
    expect(await columns()).not.toContain('investment_id');

    await runMigrations(db);
    await runMigrations(db);

    expect(await columns()).toContain('investment_id');
    expect(await checkMigrationApplied(db, 'plaid_accounts_investment_v1')).toBe(true);
    const investment = await dbRun(db, "INSERT INTO investments (name, type, initial_value) VALUES ('Mig RRSP', 'RRSP', 100)");
    await dbRun(db, "UPDATE plaid_accounts SET investment_id = ? WHERE account_id = 'inv-rrsp'", [investment.lastID]);
    await dbRun(db, 'DELETE FROM investments WHERE id = ?', [investment.lastID]);
    expect((await dbGet(db, "SELECT investment_id FROM plaid_accounts WHERE account_id = 'inv-rrsp'")).investment_id).toBeNull();
  });

  test('plaid_accounts_file_source_v1 lets a payment method imported from files have an account without a Plaid item, keeping every staged row linked', async () => {
    await runMigrations(db);
    await dbRun(db, 'PRAGMA foreign_keys = OFF');
    try {
      await dbRun(db, 'DROP TABLE plaid_accounts');
      await dbRun(db, `CREATE TABLE plaid_accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT, plaid_item_id INTEGER NOT NULL, account_id TEXT NOT NULL UNIQUE, name TEXT, mask TEXT,
        type TEXT, subtype TEXT, payment_method_id INTEGER, current_balance REAL, available_balance REAL, credit_limit REAL,
        balance_currency TEXT, balance_as_of TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, investment_id INTEGER,
        FOREIGN KEY (plaid_item_id) REFERENCES plaid_items(id) ON DELETE CASCADE,
        FOREIGN KEY (payment_method_id) REFERENCES payment_methods(id) ON DELETE SET NULL,
        FOREIGN KEY (investment_id) REFERENCES investments(id) ON DELETE SET NULL)`);
    } finally {
      await dbRun(db, 'PRAGMA foreign_keys = ON');
    }
    await dbRun(db, "DELETE FROM schema_migrations WHERE migration_name = 'plaid_accounts_file_source_v1'");
    await dbRun(db, "INSERT INTO plaid_items (item_id, institution_name, access_token_enc, environment) VALUES ('file-item', 'Bank', 'v1:x:y:z', 'sandbox')");
    const item = await dbGet(db, "SELECT id FROM plaid_items WHERE item_id = 'file-item'");
    await dbRun(db, "INSERT INTO plaid_accounts (plaid_item_id, account_id, name, mask, type, payment_method_id, current_balance) VALUES (?, 'file-acc', 'Visa', '1234', 'credit', 4, 55.5)", [item.id]);
    const account = await dbGet(db, "SELECT id FROM plaid_accounts WHERE account_id = 'file-acc'");
    await dbRun(db, "INSERT INTO plaid_transactions (transaction_id, plaid_account_id, amount, date, name) VALUES ('file-txn', ?, 10, '2026-11-01', 'X')", [account.id]);
    const columns = async () => (await dbAll(db, 'PRAGMA table_info(plaid_accounts)')).map(c => c.name);
    expect(await columns()).not.toContain('source');

    await runMigrations(db);
    await runMigrations(db);

    expect(await columns()).toContain('source');
    expect(await checkMigrationApplied(db, 'plaid_accounts_file_source_v1')).toBe(true);
    expect(await dbGet(db, "SELECT id, plaid_item_id, mask, current_balance, source FROM plaid_accounts WHERE account_id = 'file-acc'"))
      .toEqual({ id: account.id, plaid_item_id: item.id, mask: '1234', current_balance: 55.5, source: 'plaid' });
    expect((await dbGet(db, "SELECT plaid_account_id FROM plaid_transactions WHERE transaction_id = 'file-txn'")).plaid_account_id).toBe(account.id);
    expect(await dbGet(db, "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_plaid_accounts_item'")).toBeDefined();
    expect(await dbGet(db, "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'update_plaid_accounts_timestamp'")).toBeDefined();

    await dbRun(db, "INSERT INTO plaid_accounts (plaid_item_id, account_id, name, type, payment_method_id, source) VALUES (NULL, 'file:pm:4', 'RBC VISA', 'credit', 4, 'file')");
    await expect(dbRun(db, "INSERT INTO plaid_accounts (plaid_item_id, account_id, name) VALUES (NULL, 'no-item', 'Bad')")).rejects.toThrow(/CHECK constraint failed/);
    // Deleting the item still removes its own accounts but not a file account
    await dbRun(db, 'DELETE FROM plaid_items WHERE id = ?', [item.id]);
    expect((await dbAll(db, 'SELECT account_id FROM plaid_accounts')).map(r => r.account_id)).toEqual(['file:pm:4']);
  });

  test('investments_resp_type_v1 accepts RESP and keeps every value, allocation and bank link of the existing investments', async () => {
    await runMigrations(db);
    await dbRun(db, 'PRAGMA foreign_keys = OFF');
    try {
      await dbRun(db, 'DROP TABLE investments');
      await dbRun(db, `CREATE TABLE investments (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
        type TEXT NOT NULL CHECK(type IN ('TFSA', 'RRSP')), initial_value REAL NOT NULL CHECK(initial_value >= 0),
        created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
    } finally {
      await dbRun(db, 'PRAGMA foreign_keys = ON');
    }
    await dbRun(db, "DELETE FROM schema_migrations WHERE migration_name = 'investments_resp_type_v1'");
    await expect(dbRun(db, "INSERT INTO investments (name, type, initial_value) VALUES ('Kids', 'RESP', 0)")).rejects.toThrow(/CHECK constraint failed/);

    const investment = (await dbRun(db, "INSERT INTO investments (name, type, initial_value) VALUES ('Old RRSP', 'RRSP', 500)")).lastID;
    await dbRun(db, 'INSERT INTO investment_values (investment_id, year, month, value) VALUES (?, 2026, 10, 650)', [investment]);
    await dbRun(db, "INSERT INTO budget_allocations (year, month, name, amount, investment_id) VALUES (2026, 11, 'RRSP top-up', 100, ?)", [investment]);
    await dbRun(db, "INSERT INTO plaid_items (item_id, institution_name, access_token_enc, environment) VALUES ('resp-item', 'Bank', 'v1:x:y:z', 'sandbox')");
    const item = await dbGet(db, "SELECT id FROM plaid_items WHERE item_id = 'resp-item'");
    await dbRun(db, "INSERT INTO plaid_accounts (plaid_item_id, account_id, name, type, investment_id) VALUES (?, 'resp-rrsp', 'RRSP', 'investment', ?)", [item.id, investment]);

    await runMigrations(db);
    await runMigrations(db);

    expect(await checkMigrationApplied(db, 'investments_resp_type_v1')).toBe(true);
    expect(await dbGet(db, 'SELECT name, type, initial_value FROM investments WHERE id = ?', [investment]))
      .toEqual({ name: 'Old RRSP', type: 'RRSP', initial_value: 500 });
    expect((await dbGet(db, 'SELECT value FROM investment_values WHERE investment_id = ?', [investment])).value).toBe(650);
    expect((await dbGet(db, "SELECT investment_id FROM budget_allocations WHERE name = 'RRSP top-up'")).investment_id).toBe(investment);
    expect((await dbGet(db, "SELECT investment_id FROM plaid_accounts WHERE account_id = 'resp-rrsp'")).investment_id).toBe(investment);
    expect(await dbGet(db, "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_investments_type'")).toBeDefined();

    const resp = (await dbRun(db, "INSERT INTO investments (name, type, initial_value) VALUES ('Kids RESP', 'RESP', 0)")).lastID;
    await dbRun(db, 'DELETE FROM investments WHERE id = ?', [resp]);
    await expect(dbRun(db, "INSERT INTO investments (name, type, initial_value) VALUES ('Bad', 'RDSP', 0)")).rejects.toThrow(/CHECK constraint failed/);
    // The children still point at the rebuilt table: deleting the investment cascades and unlinks
    await dbRun(db, 'DELETE FROM investments WHERE id = ?', [investment]);
    expect(await dbGet(db, 'SELECT id FROM investment_values WHERE investment_id = ?', [investment])).toBeUndefined();
    expect((await dbGet(db, "SELECT investment_id FROM plaid_accounts WHERE account_id = 'resp-rrsp'")).investment_id).toBeNull();
  });

  test('plaid_transactions_split_links_v1 replaces the expense-delete trigger so a split charge stays linked', async () => {
    const TRIGGER = 'plaid_transactions_unlink_on_expense_delete';
    const triggerSql = async () => (await dbGet(db, "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?", [TRIGGER])).sql;
    await runMigrations(db);
    // A database from before the migration has the older trigger, which returned the row to the Inbox at once
    await dbRun(db, `DROP TRIGGER ${TRIGGER}`);
    await dbRun(db, `CREATE TRIGGER ${TRIGGER} BEFORE DELETE ON expenses BEGIN
      UPDATE plaid_transactions SET status = 'new', expense_id = NULL WHERE expense_id = OLD.id; END`);
    await dbRun(db, "DELETE FROM schema_migrations WHERE migration_name = 'plaid_transactions_split_links_v1'");
    expect(await triggerSql()).not.toContain('plaid_split_links');

    await runMigrations(db);
    await runMigrations(db);

    expect(await triggerSql()).toContain('plaid_split_links');
    expect(await checkMigrationApplied(db, 'plaid_transactions_split_links_v1')).toBe(true);

    await dbRun(db, "INSERT INTO plaid_items (item_id, institution_name, access_token_enc, environment) VALUES ('split-item', 'Bank', 'v1:x:y:z', 'sandbox')");
    const item = await dbGet(db, "SELECT id FROM plaid_items WHERE item_id = 'split-item'");
    const expense = async (amount) => (await dbRun(db, "INSERT INTO expenses (date, place, amount, type, week, method) VALUES ('2026-11-20', 'Brio', ?, 'Gifts', 3, 'Cash')", [amount])).lastID;
    const primary = await expense(244.02);
    const part = await expense(82.47);
    const txn = (await dbRun(db, "INSERT INTO plaid_transactions (transaction_id, amount, date, name, status, expense_id) VALUES ('split-t', 326.49, '2026-11-20', 'Brio', 'matched', ?)", [primary])).lastID;
    await dbRun(db, 'INSERT INTO plaid_split_links (plaid_transaction_id, expense_id) VALUES (?, ?)', [txn, part]);

    await dbRun(db, 'DELETE FROM expenses WHERE id = ?', [primary]);

    expect(await dbGet(db, 'SELECT status, expense_id AS expenseId FROM plaid_transactions WHERE id = ?', [txn])).toEqual({ status: 'matched', expenseId: part });
    expect(await dbAll(db, 'SELECT * FROM plaid_split_links')).toEqual([]);
    await dbRun(db, 'DELETE FROM plaid_transactions WHERE id = ?', [txn]);
    await dbRun(db, 'DELETE FROM expenses WHERE id = ?', [part]);
    await dbRun(db, 'DELETE FROM plaid_items WHERE id = ?', [item.id]);
  });

  test('plaid_fixed_expense_links_loan_payment_v1 adds loan_payment_id and links only a month with exactly one unclaimed payment', async () => {
    await runMigrations(db);
    await dbRun(db, 'DROP TABLE plaid_fixed_expense_links');
    await dbRun(db, `CREATE TABLE plaid_fixed_expense_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT, plaid_transaction_id INTEGER NOT NULL UNIQUE, fixed_expense_id INTEGER NOT NULL UNIQUE,
      landed_date TEXT NOT NULL, planned_amount REAL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (plaid_transaction_id) REFERENCES plaid_transactions(id) ON DELETE CASCADE,
      FOREIGN KEY (fixed_expense_id) REFERENCES fixed_expenses(id) ON DELETE CASCADE)`);
    await dbRun(db, "DELETE FROM schema_migrations WHERE migration_name = 'plaid_fixed_expense_links_loan_payment_v1'");

    const loan = (await dbRun(db, "INSERT INTO loans (name, initial_balance, start_date) VALUES ('Mig loan', 10000, '2025-01-01')")).lastID;
    const payment = async (date) => (await dbRun(db, 'INSERT INTO loan_payments (loan_id, amount, payment_date) VALUES (?, 500, ?)', [loan, date])).lastID;
    const confirm = async (key, { year, month, loanId }) => {
      const fixed = (await dbRun(db, 'INSERT INTO fixed_expenses (year, month, name, amount, linked_loan_id) VALUES (?, ?, ?, 500, ?)', [year, month, key, loanId])).lastID;
      const txn = (await dbRun(db, "INSERT INTO plaid_transactions (transaction_id, amount, date, name, status) VALUES (?, 500, ?, 'LOAN', 'matched')", [key, `${year}-${String(month).padStart(2, '0')}-02`])).lastID;
      await dbRun(db, "INSERT INTO plaid_fixed_expense_links (plaid_transaction_id, fixed_expense_id, landed_date) VALUES (?, ?, ?)", [txn, fixed, `${year}-${String(month).padStart(2, '0')}-02`]);
      return fixed;
    };
    const onlyPayment = await payment('2026-09-01');
    await payment('2026-10-01');
    await payment('2026-10-15');
    const september = await confirm('lpm-sep', { year: 2026, month: 9, loanId: loan });
    const october = await confirm('lpm-oct', { year: 2026, month: 10, loanId: loan });
    const november = await confirm('lpm-nov', { year: 2026, month: 11, loanId: loan });
    const plain = await confirm('lpm-plain', { year: 2026, month: 9, loanId: null });
    const linkOf = async (fixed) => (await dbGet(db, 'SELECT loan_payment_id AS id FROM plaid_fixed_expense_links WHERE fixed_expense_id = ?', [fixed])).id;

    await runMigrations(db);
    await runMigrations(db);

    expect(await checkMigrationApplied(db, 'plaid_fixed_expense_links_loan_payment_v1')).toBe(true);
    expect(await linkOf(september)).toBe(onlyPayment);
    expect(await linkOf(october)).toBeNull();     // two payments that month: not certain
    expect(await linkOf(november)).toBeNull();    // none
    expect(await linkOf(plain)).toBeNull();
    // One payment is named by one confirmation, and deleting it leaves the confirmation
    await expect(dbRun(db, 'UPDATE plaid_fixed_expense_links SET loan_payment_id = ? WHERE fixed_expense_id = ?', [onlyPayment, october])).rejects.toThrow(/UNIQUE/);
    await dbRun(db, 'DELETE FROM loan_payments WHERE id = ?', [onlyPayment]);
    expect(await linkOf(september)).toBeNull();
    expect(await dbGet(db, 'SELECT COUNT(*) AS n FROM plaid_fixed_expense_links')).toEqual({ n: 4 });

    await dbRun(db, "DELETE FROM plaid_transactions WHERE transaction_id LIKE 'lpm-%'");
    await dbRun(db, "DELETE FROM fixed_expenses WHERE name LIKE 'lpm-%'");
    await dbRun(db, 'DELETE FROM loans WHERE id = ?', [loan]);
  });

  // ── Requirement 7.3: update_budgets_timestamp trigger exists and fires ──

  test('update_budgets_timestamp trigger exists', async () => {
    const row = await dbGet(
      db,
      "SELECT name FROM sqlite_master WHERE type='trigger' AND name='update_budgets_timestamp'"
    );
    expect(row).toBeTruthy();
    expect(row.name).toBe('update_budgets_timestamp');
  });

  test('update_budgets_timestamp trigger fires on budget update', async () => {
    // Insert a budget row with a known updated_at
    await dbRun(db, `
      INSERT INTO budgets (year, month, category, "limit", created_at, updated_at)
      VALUES (2024, 1, 'TestTrigger', 500.0, '2020-01-01 00:00:00', '2020-01-01 00:00:00')
    `);

    const before = await dbGet(
      db,
      "SELECT updated_at FROM budgets WHERE category = 'TestTrigger'"
    );
    expect(before.updated_at).toBe('2020-01-01 00:00:00');

    // Update the row — trigger should change updated_at
    await dbRun(db, `
      UPDATE budgets SET "limit" = 600.0 WHERE category = 'TestTrigger'
    `);

    const after = await dbGet(
      db,
      "SELECT updated_at FROM budgets WHERE category = 'TestTrigger'"
    );

    // updated_at should have changed from the old value
    expect(after.updated_at).not.toBe('2020-01-01 00:00:00');
  });
});
