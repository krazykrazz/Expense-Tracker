// API Configuration
const API_BASE_URL = (import.meta.env && import.meta.env.VITE_API_BASE_URL) || '';

export const API_ENDPOINTS = {
  // Expenses
  EXPENSES: `${API_BASE_URL}/api/expenses`,
  EXPENSES_SPLIT: `${API_BASE_URL}/api/expenses/split`,
  EXPENSE_BY_ID: (id) => `${API_BASE_URL}/api/expenses/${id}`,
  SUMMARY: `${API_BASE_URL}/api/expenses/summary`,
  SUGGEST_CATEGORY: `${API_BASE_URL}/api/expenses/suggest-category`,
  PLACE_NAMES_ANALYZE: `${API_BASE_URL}/api/expenses/place-names/analyze`,
  PLACE_NAMES_STANDARDIZE: `${API_BASE_URL}/api/expenses/place-names/standardize`,
  
  // Fixed Expenses
  FIXED_EXPENSES: `${API_BASE_URL}/api/fixed-expenses`,
  FIXED_EXPENSES_BY_MONTH: (year, month) => `${API_BASE_URL}/api/fixed-expenses/${year}/${month}`,
  FIXED_EXPENSES_BY_ID: (id) => `${API_BASE_URL}/api/fixed-expenses/${id}`,
  FIXED_EXPENSES_CARRY_FORWARD: `${API_BASE_URL}/api/fixed-expenses/carry-forward`,
  FIXED_EXPENSES_BY_LOAN: (loanId) => `${API_BASE_URL}/api/fixed-expenses/by-loan/${loanId}`,
  
  // Income
  INCOME: `${API_BASE_URL}/api/income`,
  INCOME_BY_MONTH: (year, month) => `${API_BASE_URL}/api/income/${year}/${month}`,
  INCOME_BY_ID: (id) => `${API_BASE_URL}/api/income/${id}`,
  INCOME_COPY_PREVIOUS: (year, month) => `${API_BASE_URL}/api/income/${year}/${month}/copy-previous`,
  
  // Loans
  LOANS: `${API_BASE_URL}/api/loans`,
  LOAN_CURRENT_DEBT_TOTAL: `${API_BASE_URL}/api/loans/current-debt-total`,
  LOAN_BY_ID: (id) => `${API_BASE_URL}/api/loans/${id}`,
  LOAN_BALANCES: `${API_BASE_URL}/api/loan-balances`,
  LOAN_AMORTIZATION: (id) => `${API_BASE_URL}/api/loans/${id}/amortization`,
  LOAN_EQUITY_HISTORY: (id) => `${API_BASE_URL}/api/loans/${id}/equity-history`,
  LOAN_PROPERTY_VALUE: (id) => `${API_BASE_URL}/api/loans/${id}/property-value`,
  LOAN_INSIGHTS: (id) => `${API_BASE_URL}/api/loans/${id}/insights`,
  LOAN_SCENARIO: (id) => `${API_BASE_URL}/api/loans/${id}/insights/scenario`,
  LOAN_RATE: (id) => `${API_BASE_URL}/api/loans/${id}/rate`,
  
  // Loan Payment Tracking (for loans and mortgages)
  LOAN_PAYMENT_ENTRIES: (loanId) => `${API_BASE_URL}/api/loans/${loanId}/loan-payments`,
  LOAN_PAYMENT_ENTRY: (loanId, paymentId) => `${API_BASE_URL}/api/loans/${loanId}/loan-payments/${paymentId}`,
  LOAN_PAYMENT_AUTO_LOG: (loanId) => `${API_BASE_URL}/api/loans/${loanId}/loan-payments/auto-log`,
  LOAN_CALCULATED_BALANCE: (loanId) => `${API_BASE_URL}/api/loans/${loanId}/calculated-balance`,
  LOAN_PAYMENT_BALANCE_HISTORY: (loanId) => `${API_BASE_URL}/api/loans/${loanId}/payment-balance-history`,
  LOAN_PAYMENT_SUGGESTION: (loanId) => `${API_BASE_URL}/api/loans/${loanId}/payment-suggestion`,
  LOAN_MIGRATE_BALANCES: (loanId) => `${API_BASE_URL}/api/loans/${loanId}/migrate-balances`,
  LOAN_MIGRATE_BALANCES_PREVIEW: (loanId) => `${API_BASE_URL}/api/loans/${loanId}/migrate-balances/preview`,
  
  // Investments
  INVESTMENTS: `${API_BASE_URL}/api/investments`,
  INVESTMENT_VALUES: `${API_BASE_URL}/api/investment-values`,
  INVESTMENT_CONTRIBUTIONS: `${API_BASE_URL}/api/investment-contributions`,
  
  // People
  PEOPLE: `${API_BASE_URL}/api/people`,
  PEOPLE_BY_ID: (id) => `${API_BASE_URL}/api/people/${id}`,
  
  // Budgets
  BUDGETS: `${API_BASE_URL}/api/budgets`,
  BUDGET_SUMMARY: `${API_BASE_URL}/api/budgets/summary`,
  BUDGET_HISTORY: `${API_BASE_URL}/api/budgets/history`,
  BUDGET_COPY: `${API_BASE_URL}/api/budgets/copy`,
  BUDGET_SUGGEST: `${API_BASE_URL}/api/budgets/suggest`,
  BUDGET_PLAN: `${API_BASE_URL}/api/budgets/plan`,
  BUDGET_ALLOCATIONS: `${API_BASE_URL}/api/budgets/allocations`,
  BUDGET_ALLOCATIONS_COPY: `${API_BASE_URL}/api/budgets/allocations/copy`,
  
  // Categories
  CATEGORIES: `${API_BASE_URL}/api/categories`,
  
  // Reminders
  REMINDER_STATUS: (year, month) => `${API_BASE_URL}/api/reminders/status/${year}/${month}`,
  AUTO_LOG_SUGGESTIONS: (year, month) => `${API_BASE_URL}/api/reminders/auto-log-suggestions/${year}/${month}`,
  
  // Backup
  BACKUP_CONFIG: `${API_BASE_URL}/api/backup/config`,
  BACKUP_LIST: `${API_BASE_URL}/api/backup/list`,
  BACKUP_MANUAL: `${API_BASE_URL}/api/backup/manual`,
  BACKUP_RESTORE: `${API_BASE_URL}/api/backup/restore`,
  BACKUP_STATS: `${API_BASE_URL}/api/backup/stats`,
  BACKUP_DOWNLOAD: `${API_BASE_URL}/api/backup`,
  
  // Version
  VERSION: `${API_BASE_URL}/api/version`,
  VERSION_CHECK_UPDATE: `${API_BASE_URL}/api/version/check-update`,
  
  // Merchant Analytics
  MERCHANT_ANALYTICS: `${API_BASE_URL}/api/analytics/merchants`,
  MERCHANT_DETAILS: (name) => `${API_BASE_URL}/api/analytics/merchants/${encodeURIComponent(name)}`,
  MERCHANT_TREND: (name) => `${API_BASE_URL}/api/analytics/merchants/${encodeURIComponent(name)}/trend`,
  MERCHANT_EXPENSES: (name) => `${API_BASE_URL}/api/analytics/merchants/${encodeURIComponent(name)}/expenses`,
  
  // Analytics Hub
  ANALYTICS_ANOMALIES: `${API_BASE_URL}/api/analytics/anomalies`,
  ANALYTICS_ANOMALY_DISMISS: (expenseId) => `${API_BASE_URL}/api/analytics/anomalies/${expenseId}/dismiss`,
  ANALYTICS_MONTHLY_SUMMARY: (year, month) => `${API_BASE_URL}/api/analytics/monthly-summary/${year}/${month}`,
  ANALYTICS_TRENDS: (year, month) => `${API_BASE_URL}/api/analytics/trends/${year}/${month}`,
  ANALYTICS_ACTIVITY_INSIGHTS: (year, month) => `${API_BASE_URL}/api/analytics/activity-insights/${year}/${month}`,
  ANALYTICS_PERIOD_SUMMARY: (start, end) => `${API_BASE_URL}/api/analytics/period-summary?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`,
  ANALYTICS_ANOMALY_MARK_EXPECTED: (expenseId) => `${API_BASE_URL}/api/analytics/anomalies/${expenseId}/mark-expected`,
  ANALYTICS_SUPPRESSION_RULES: `${API_BASE_URL}/api/analytics/anomaly-suppression-rules`,
  ANALYTICS_SUPPRESSION_RULE_BY_ID: (id) => `${API_BASE_URL}/api/analytics/anomaly-suppression-rules/${id}`,
  
  // Insurance Status
  INSURANCE_STATUS: (id) => `${API_BASE_URL}/api/expenses/${id}/insurance-status`,
  
  // Tax Deductible
  TAX_DEDUCTIBLE_SUMMARY: (year) => `${API_BASE_URL}/api/expenses/tax-deductible/summary?year=${year}`,
  
  // Payment Methods
  PAYMENT_METHODS: `${API_BASE_URL}/api/payment-methods`,
  PAYMENT_METHOD_BY_ID: (id) => `${API_BASE_URL}/api/payment-methods/${id}`,
  PAYMENT_METHOD_DISPLAY_NAMES: `${API_BASE_URL}/api/payment-methods/display-names`,
  PAYMENT_METHOD_ACTIVE: `${API_BASE_URL}/api/payment-methods/active`,
  PAYMENT_METHOD_SET_ACTIVE: (id) => `${API_BASE_URL}/api/payment-methods/${id}/active`,
  
  // Credit Card Payments
  PAYMENT_METHOD_PAYMENTS: (id) => `${API_BASE_URL}/api/payment-methods/${id}/payments`,
  PAYMENT_METHOD_PAYMENT: (id, paymentId) => `${API_BASE_URL}/api/payment-methods/${id}/payments/${paymentId}`,
  PAYMENT_METHOD_PAYMENTS_TOTAL: (id) => `${API_BASE_URL}/api/payment-methods/${id}/payments/total`,
  
  // Credit Card Statements
  PAYMENT_METHOD_STATEMENTS: (id) => `${API_BASE_URL}/api/payment-methods/${id}/statements`,
  PAYMENT_METHOD_STATEMENT: (id, statementId) => `${API_BASE_URL}/api/payment-methods/${id}/statements/${statementId}`,
  
  // Credit Card Billing Cycles
  PAYMENT_METHOD_BILLING_CYCLE_HISTORY: (id) => `${API_BASE_URL}/api/payment-methods/${id}/billing-cycles/history`,
  PAYMENT_METHOD_BILLING_CYCLE_UPDATE: (id, cycleId) => `${API_BASE_URL}/api/payment-methods/${id}/billing-cycles/${cycleId}`,
  PAYMENT_METHOD_BILLING_CYCLE_DELETE: (id, cycleId) => `${API_BASE_URL}/api/payment-methods/${id}/billing-cycles/${cycleId}`,
  PAYMENT_METHOD_BILLING_CYCLE_CURRENT: (id) => `${API_BASE_URL}/api/payment-methods/${id}/billing-cycles/current`,
  PAYMENT_METHOD_BILLING_CYCLE_PDF: (id, cycleId) => `${API_BASE_URL}/api/payment-methods/${id}/billing-cycles/${cycleId}/pdf`,
  PAYMENT_METHOD_BILLING_CYCLES: (id) => `${API_BASE_URL}/api/payment-methods/${id}/billing-cycles`,
  PAYMENT_METHOD_BILLING_CYCLE_RECALCULATE: (id) => `${API_BASE_URL}/api/payment-methods/${id}/billing-cycles/recalculate`,
  
  // Unified Billing Cycles (with auto-generation, transaction counts, and trends)
  PAYMENT_METHOD_BILLING_CYCLES_UNIFIED: (id) => `${API_BASE_URL}/api/payment-methods/${id}/billing-cycles/unified`,

  // Unified Credit Card Detail (single endpoint for all card data)
  PAYMENT_METHOD_CREDIT_CARD_DETAIL: (id) => `${API_BASE_URL}/api/payment-methods/${id}/credit-card-detail`,
  
  // Credit Card Statement Balance
  PAYMENT_METHOD_STATEMENT_BALANCE: (id) => `${API_BASE_URL}/api/payment-methods/${id}/statement-balance`,
  
  // Invoices
  INVOICES: `${API_BASE_URL}/api/invoices`,
  INVOICE_UPLOAD: `${API_BASE_URL}/api/invoices/upload`,
  INVOICE_METADATA: (expenseId) => `${API_BASE_URL}/api/invoices/${expenseId}/metadata`,
  // Multi-invoice support endpoints
  INVOICES_FOR_EXPENSE: (expenseId) => `${API_BASE_URL}/api/invoices/${expenseId}`,
  INVOICE_FILE: (expenseId, invoiceId) => `${API_BASE_URL}/api/invoices/${expenseId}/${invoiceId}`,
  INVOICE_FILE_LEGACY: (expenseId) => `${API_BASE_URL}/api/invoices/${expenseId}/file`,
  INVOICE_BY_ID: (invoiceId) => `${API_BASE_URL}/api/invoices/${invoiceId}`,
  INVOICE_DELETE_ALL: (expenseId) => `${API_BASE_URL}/api/invoices/expense/${expenseId}`,
  
  // Real-time sync (SSE)
  SYNC_EVENTS: `${API_BASE_URL}/api/sync/events`,
  SYNC_TICKET: `${API_BASE_URL}/api/sync/ticket`,

  // Health
  HEALTH: `${API_BASE_URL}/api/health`,

  // Activity Logs
  ACTIVITY_LOGS: `${API_BASE_URL}/api/activity-logs`,
  ACTIVITY_LOGS_STATS: `${API_BASE_URL}/api/activity-logs/stats`,
  ACTIVITY_LOGS_SETTINGS: `${API_BASE_URL}/api/activity-logs/settings`,

  // Billing Cycle Dismiss
  DISMISS_AUTO_GENERATED_CYCLES: `${API_BASE_URL}/api/payment-methods/billing-cycles/dismiss-auto-generated`,

  // Settings
  SETTINGS_TIMEZONE: `${API_BASE_URL}/api/settings/timezone`,
  SETTINGS_NOTIFICATIONS: `${API_BASE_URL}/api/settings/notifications`,
  SETTINGS_NOTIFICATIONS_TEST: `${API_BASE_URL}/api/settings/notifications/test`,

  // Plaid bank connections + Import Inbox
  PLAID_STATUS: `${API_BASE_URL}/api/plaid/status`,
  PLAID_SETTINGS: `${API_BASE_URL}/api/plaid/settings`,
  PLAID_SETTINGS_TEST: `${API_BASE_URL}/api/plaid/settings/test`,
  PLAID_LINK_TOKEN: `${API_BASE_URL}/api/plaid/link-token`,
  PLAID_ITEMS: `${API_BASE_URL}/api/plaid/items`,
  PLAID_ITEM_BY_ID: (id) => `${API_BASE_URL}/api/plaid/items/${id}`,
  PLAID_ITEM_RECONNECTED: (id) => `${API_BASE_URL}/api/plaid/items/${id}/reconnected`,
  PLAID_ITEM_REFRESH: (id) => `${API_BASE_URL}/api/plaid/items/${id}/refresh`,
  PLAID_ACCOUNT_BY_ID: (id) => `${API_BASE_URL}/api/plaid/accounts/${id}`,
  PLAID_ACCOUNT_IMPORT_FILE: (id) => `${API_BASE_URL}/api/plaid/accounts/${id}/import-file`,
  PLAID_PAYMENT_METHOD_IMPORT_FILE: (id) => `${API_BASE_URL}/api/plaid/payment-methods/${id}/import-file`,
  PLAID_FILE_ACCOUNTS: `${API_BASE_URL}/api/plaid/file-accounts`,
  PLAID_SYNC: `${API_BASE_URL}/api/plaid/sync`,
  PLAID_SYNC_IF_STALE: (minutes) => `${API_BASE_URL}/api/plaid/sync?ifStaleMinutes=${encodeURIComponent(minutes)}`,
  PLAID_SYNC_SETTINGS: `${API_BASE_URL}/api/plaid/sync-settings`,
  PLAID_CARD_BALANCES: `${API_BASE_URL}/api/plaid/card-balances`,
  PLAID_CARD_CYCLES: (paymentMethodId) => `${API_BASE_URL}/api/plaid/card-cycles/${paymentMethodId}`,
  PLAID_CARD_USE_BANK_LIMIT: (paymentMethodId) => `${API_BASE_URL}/api/plaid/card-balances/${paymentMethodId}/use-bank-limit`,
  PLAID_INBOX: (status = 'new', bucket = 'spending') =>
    `${API_BASE_URL}/api/plaid/inbox?status=${encodeURIComponent(status)}&bucket=${encodeURIComponent(bucket)}`,
  PLAID_INBOX_ACTION: (id, action) => `${API_BASE_URL}/api/plaid/inbox/${id}/${action}`,
  PLAID_INBOX_NOT_EXPENSES_DONE: `${API_BASE_URL}/api/plaid/inbox/not-expenses/done`,
  PLAID_TRANSACTION_UNLINK: (id) => `${API_BASE_URL}/api/plaid/transactions/${id}/unlink`,
  PLAID_INBOX_INSURANCE_CANDIDATES: (id, includePaid = false) =>
    `${API_BASE_URL}/api/plaid/inbox/${id}/insurance-candidates${includePaid ? '?includePaid=true' : ''}`,
  PLAID_INBOX_REIMBURSEMENT_CANDIDATES: (id, all = false) =>
    `${API_BASE_URL}/api/plaid/inbox/${id}/reimbursement-candidates${all ? '?all=true' : ''}`,
  PLAID_LOAN_DRAWS: (loanId) => `${API_BASE_URL}/api/plaid/loans/${loanId}/draws`,
  PLAID_TRANSACTION_SPLIT_CANDIDATES: (id) => `${API_BASE_URL}/api/plaid/transactions/${id}/split-candidates`,
  PLAID_TRANSACTION_SPLIT: (id) => `${API_BASE_URL}/api/plaid/transactions/${id}/split`,
  PLAID_TRANSACTION_SPLIT_EXPENSE: (id, expenseId) => `${API_BASE_URL}/api/plaid/transactions/${id}/split/${expenseId}`,

  // Auth
  AUTH_STATUS: `${API_BASE_URL}/api/auth/status`,
  AUTH_LOGIN: `${API_BASE_URL}/api/auth/login`,
  AUTH_REFRESH: `${API_BASE_URL}/api/auth/refresh`,
  AUTH_LOGOUT: `${API_BASE_URL}/api/auth/logout`,
  AUTH_PASSWORD: `${API_BASE_URL}/api/auth/password`
};

export default API_BASE_URL;
